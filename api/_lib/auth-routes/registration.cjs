const { createHash, randomUUID } = require('node:crypto')
const { getDatabase } = require('../database.cjs')
const { HttpError, assertSameOrigin, handleError, readJson, requireMethod, sendJson } = require('../http.cjs')
const { createCashfreeOrder, fetchCashfreeOrder, getCashfreeConfig, getCashfreeCredentials, moneyToPaise } = require('../cashfree-payments.cjs')
const { hashPassword, validatePassword, verifyPassword } = require('../passwords.cjs')

const REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000
const REGISTRATION_LIMIT = 6
const STATUS_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000
const STATUS_RATE_LIMIT = 120

function hashValue(value) {
  return createHash('sha256').update(value).digest('hex')
}

function getSecureRequestOrigin(req) {
  const requestOrigin = new URL(req.headers.origin)
  if (process.env.NODE_ENV === 'production' && requestOrigin.protocol !== 'https:') {
    throw new HttpError(403, 'Registration requires a secure connection.')
  }
  return requestOrigin.origin
}

async function insertAuditLog(database, entry, session) {
  const document = {
    ...entry,
    _id: `${entry.orderId}:${entry.type}:${entry.cfPaymentId || 'event'}`,
  }
  try {
    await database.collection('payment_audit_logs').insertOne(document, session ? { session } : undefined)
  } catch (error) {
    if (error?.code !== 11000) throw error
  }
}

function cleanRegistration(body) {
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const phone = typeof body.phone === 'string' ? body.phone.replace(/[\s()-]/g, '') : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const registrationToken = typeof body.registrationToken === 'string' ? body.registrationToken : ''

  if (name.length < 2 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new HttpError(400, 'Enter a valid name (2 to 100 characters).')
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new HttpError(400, 'Enter a valid email address.')
  }
  if (!/^[6-9]\d{9}$/.test(phone)) {
    throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.')
  }
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(registrationToken)) {
    throw new HttpError(400, 'Registration could not be started. Please refresh and try again.')
  }
  return { name, email, phone, password, registrationToken }
}

function getClientAddress(req) {
  const address = req.headers['x-real-ip'] ||
    (req.headers['x-forwarded-for'] || '').split(',').pop()?.trim() ||
    req.socket?.remoteAddress ||
    'unknown'
  return String(address).slice(0, 100)
}

async function applyRateLimit(database, req, scope, windowMs, maxRequests) {
  const now = Date.now()
  const windowStart = Math.floor(now / windowMs) * windowMs
  const id = hashValue(`${scope}:${getClientAddress(req)}:${windowStart}`)
  const limits = database.collection('registration_rate_limits')
  try {
    await limits.updateOne(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowStart + windowMs) } },
      { upsert: true },
    )
  } catch (error) {
    if (error?.code !== 11000) throw error
    await limits.updateOne({ _id: id }, { $inc: { count: 1 } })
  }
  const limit = await limits.findOne({ _id: id })
  if (limit?.count > maxRequests) {
    throw new HttpError(429, 'Too many requests. Please try again later.')
  }
}

function registrationResponse(res, order, config) {
  sendJson(res, 200, {
    orderId: order._id,
    paymentSessionId: order.paymentSessionId,
    checkoutMode: order.cashfreeEnvironment || config.environment,
    amount: (order.amountPaise / 100).toFixed(2),
    currency: 'INR',
    status: order.status,
  })
}

async function startRegistration(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  assertSameOrigin(req)
  const origin = getSecureRequestOrigin(req)
  const body = await readJson(req, 16 * 1024)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'A registration form is required.')
  }
  const input = cleanRegistration(body)
  validatePassword(input.password)
  const config = getCashfreeConfig()
  const registrationTokenHash = hashValue(input.registrationToken)
  const { database } = await getDatabase()

  await applyRateLimit(database, req, 'register', RATE_LIMIT_WINDOW_MS, REGISTRATION_LIMIT)
  const users = database.collection('users')
  if (await users.findOne({ email: input.email })) {
    throw new HttpError(409, 'An account already exists for this email. Please sign in instead.')
  }

  const registrations = database.collection('registration_attempts')
  let registration = await registrations.findOne({ _id: registrationTokenHash })
  let order
  if (registration) {
    const sameApplicant = registration.email === input.email &&
      registration.name === input.name &&
      registration.phone === input.phone &&
      verifyPassword(input.password, registration.passwordHash)
    if (!sameApplicant) throw new HttpError(409, 'This registration session cannot be reused.')
    order = await database.collection('orders').findOne({ _id: registration.orderId })
    if (order?.cashfreeEnvironment && order.cashfreeEnvironment !== config.environment) {
      throw new HttpError(409, 'This checkout belongs to a different Cashfree environment. Contact support to continue.')
    }
    if (order?.paymentSessionId) {
      registrationResponse(res, order, config)
      return
    }
    if (!order) {
      const now = new Date()
      order = {
        _id: registration.orderId,
        registrationId: registration._id,
        email: registration.email,
        amountPaise: config.amountPaise,
        currency: 'INR',
        cashfreeEnvironment: config.environment,
        status: 'CREATED',
        paymentSessionId: null,
        userId: null,
        createdAt: now,
        updatedAt: now,
      }
      await database.collection('orders').insertOne(order)
    }
  } else {
    const now = new Date()
    registration = {
      _id: registrationTokenHash,
      email: input.email,
      name: input.name,
      phone: input.phone,
      passwordHash: hashPassword(input.password),
      orderId: `sx_${randomUUID().replace(/-/g, '')}`,
      cashfreeIdempotencyKey: randomUUID(),
      status: 'CREATED',
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + REGISTRATION_TTL_MS),
    }
    try {
      await registrations.insertOne(registration)
    } catch (error) {
      if (error?.code === 11000) {
        throw new HttpError(409, 'A registration is already in progress for this email. Return to the browser session that started it or try again after it expires.')
      }
      throw error
    }
    order = {
      _id: registration.orderId,
      registrationId: registration._id,
      email: registration.email,
      amountPaise: config.amountPaise,
      currency: 'INR',
      cashfreeEnvironment: config.environment,
      status: 'CREATED',
      paymentSessionId: null,
      userId: null,
      createdAt: now,
      updatedAt: now,
    }
    await database.collection('orders').insertOne(order)
  }

  const returnUrl = new URL('/register', origin)
  returnUrl.searchParams.set('payment_order_id', registration.orderId)
  const notifyUrl = new URL('/api/auth/payment-webhook', origin).toString()
  const providerOrder = await createCashfreeOrder({
    orderId: registration.orderId,
    name: registration.name,
    email: registration.email,
    phone: registration.phone,
    returnUrl: returnUrl.toString(),
    notifyUrl,
    amountPaise: order.amountPaise,
    idempotencyKey: registration.cashfreeIdempotencyKey,
  })
  const now = new Date()
  await Promise.all([
    database.collection('orders').updateOne(
      { _id: registration.orderId },
      {
        $set: {
          providerOrderId: providerOrder.order_id,
          paymentSessionId: providerOrder.payment_session_id,
          status: 'PENDING',
          expiresAt: providerOrder.order_expiry_time ? new Date(providerOrder.order_expiry_time) : registration.expiresAt,
          updatedAt: now,
        },
      },
    ),
    registrations.updateOne(
      { _id: registration._id },
      { $set: { status: 'PENDING', updatedAt: now } },
    ),
    insertAuditLog(database, {
      orderId: registration.orderId,
      type: 'ORDER_CREATED',
      amountPaise: order.amountPaise,
      currency: 'INR',
      createdAt: now,
    }),
  ])
  order = await database.collection('orders').findOne({ _id: registration.orderId })
  registrationResponse(res, order, config)
}

async function recordPaymentFailure(database, order, payment) {
  const status = payment.payment_status
  const paymentStatus = ['FAILED', 'USER_DROPPED', 'CANCELLED', 'PENDING'].includes(status) ? status : 'PENDING'
  const now = new Date()
  if (payment.cf_payment_id) {
    await database.collection('payments').updateOne(
      { cfPaymentId: String(payment.cf_payment_id), orderId: order._id },
      {
        $setOnInsert: {
          cfPaymentId: String(payment.cf_payment_id),
          orderId: order._id,
          amountPaise: moneyToPaise(payment.payment_amount),
          currency: payment.payment_currency || null,
          status: paymentStatus,
          createdAt: now,
        },
        $set: { updatedAt: now },
      },
      { upsert: true },
    )
  }
  await Promise.all([
    database.collection('orders').updateOne(
      { _id: order._id, status: { $ne: 'SUCCESS' } },
      { $set: { status: 'PENDING', lastPaymentStatus: paymentStatus, updatedAt: now } },
    ),
    insertAuditLog(database, {
      orderId: order._id,
      type: `PAYMENT_${paymentStatus}`,
      cfPaymentId: payment.cf_payment_id ? String(payment.cf_payment_id) : null,
      createdAt: now,
    }),
  ])
  return paymentStatus
}

async function finalizeSuccessfulPayment(client, database, order, payment) {
  const session = client.startSession()
  const now = new Date()
  let account
  try {
    await session.withTransaction(async () => {
      const currentOrder = await database.collection('orders').findOne(
        { _id: order._id },
        { session },
      )
      if (!currentOrder) throw new HttpError(404, 'Payment order was not found.')
      const paymentId = String(payment.cf_payment_id)
      const existingPayment = await database.collection('payments').findOne(
        { cfPaymentId: paymentId, orderId: order._id },
        { session },
      )
      await database.collection('payments').updateOne(
        { cfPaymentId: paymentId, orderId: order._id },
        {
          $setOnInsert: {
            cfPaymentId: paymentId,
            orderId: order._id,
            amountPaise: moneyToPaise(payment.payment_amount),
            currency: payment.payment_currency,
            paymentTime: payment.payment_completion_time || payment.payment_time || now,
            createdAt: now,
          },
          $set: { status: 'SUCCESS', updatedAt: now },
        },
        { upsert: true, session },
      )
      if (currentOrder.status === 'SUCCESS') {
        account = await database.collection('users').findOne({ _id: currentOrder.userId }, { session })
        if (!account || account.role !== 'student' || account.status !== 'active') {
          throw new HttpError(409, 'The paid student account is not available.')
        }
        if (!existingPayment || existingPayment.status !== 'SUCCESS') {
          await insertAuditLog(database, {
            orderId: order._id,
            type: 'PAYMENT_VERIFIED',
            cfPaymentId: paymentId,
            createdAt: now,
          }, session)
        }
        return
      }

      const users = database.collection('users')
      account = await users.findOne({ email: currentOrder.email }, { session })
      if (account && (account.role !== 'student' || account.status !== 'active')) {
        throw new HttpError(409, 'This email is already associated with an account that cannot be activated by registration.')
      }
      if (!account) {
        const registration = await database.collection('registration_attempts').findOne(
          { _id: currentOrder.registrationId },
          { session },
        )
        if (!registration?.passwordHash) throw new HttpError(409, 'Paid registration details could not be completed.')
        const newUser = {
          _id: randomUUID(),
          name: registration.name,
          email: currentOrder.email,
          role: 'student',
          status: 'active',
          passwordHash: registration.passwordHash,
          sessionVersion: 0,
          createdBy: 'cashfree-registration',
          paidOrderId: currentOrder._id,
          registrationPaidAt: now,
          createdAt: now,
          updatedAt: now,
        }
        await users.insertOne(newUser, { session })
        account = newUser
      }

      await database.collection('orders').updateOne(
        { _id: order._id, status: { $ne: 'SUCCESS' } },
        { $set: { status: 'SUCCESS', userId: String(account._id), paidAt: now, updatedAt: now } },
        { session },
      )
      await database.collection('registration_attempts').updateOne(
        { _id: currentOrder.registrationId },
        {
          $set: { status: 'SUCCESS', userId: String(account._id), updatedAt: now },
          $unset: { passwordHash: '', name: '', phone: '', cashfreeIdempotencyKey: '' },
        },
        { session },
      )
      await insertAuditLog(database, {
        orderId: order._id,
        type: 'PAYMENT_VERIFIED',
        cfPaymentId: paymentId,
        createdAt: now,
      }, session)
    })
  } finally {
    await session.endSession()
  }
  return account
}

async function reconcileOrder(client, database, order, requestedPaymentId) {
  if (order.status === 'SUCCESS' && !requestedPaymentId) {
    const account = await database.collection('users').findOne({ _id: order.userId })
    if (!account || account.role !== 'student' || account.status !== 'active') {
      throw new HttpError(409, 'The paid student account is not available.')
    }
    return { status: 'SUCCESS', account }
  }
  const { order: providerOrder, payments } = await fetchCashfreeOrder(order.providerOrderId)
  if (providerOrder.order_id !== order.providerOrderId ||
    providerOrder.order_currency !== order.currency ||
    moneyToPaise(providerOrder.order_amount) !== order.amountPaise) {
    await insertAuditLog(database, {
      orderId: order._id,
      type: 'ORDER_VALIDATION_FAILED',
      createdAt: new Date(),
    })
    throw new HttpError(502, 'The payment details could not be verified.')
  }

  const candidates = requestedPaymentId
    ? payments.filter(item => String(item.cf_payment_id) === String(requestedPaymentId))
    : payments
  for (const payment of candidates) {
    if (String(payment.order_id) !== order.providerOrderId) continue
    const paymentStatus = payment.payment_status
    if (paymentStatus !== 'SUCCESS') {
      await recordPaymentFailure(database, order, payment)
      continue
    }
    if (providerOrder.order_status !== 'PAID') {
      await insertAuditLog(database, {
        orderId: order._id,
        type: 'ORDER_STATUS_PENDING',
        cfPaymentId: String(payment.cf_payment_id),
        createdAt: new Date(),
      })
      continue
    }
    if (payment.payment_currency !== order.currency ||
      moneyToPaise(payment.payment_amount) !== order.amountPaise ||
      moneyToPaise(payment.order_amount) !== order.amountPaise ||
      !payment.cf_payment_id) {
      await insertAuditLog(database, {
        orderId: order._id,
        type: 'PAYMENT_VALIDATION_FAILED',
        cfPaymentId: payment.cf_payment_id ? String(payment.cf_payment_id) : null,
        createdAt: new Date(),
      })
      throw new HttpError(502, 'The payment details could not be verified.')
    }
    const account = await finalizeSuccessfulPayment(client, database, order, payment)
    return { status: 'SUCCESS', account }
  }

  return { status: providerOrder.order_status === 'EXPIRED' ? 'FAILED' : 'PENDING', account: null }
}

async function checkRegistrationStatus(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  assertSameOrigin(req)
  getSecureRequestOrigin(req)
  const body = await readJson(req, 16 * 1024)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Registration could not be verified.')
  }
  const orderId = typeof body.orderId === 'string' ? body.orderId : ''
  const registrationToken = typeof body.registrationToken === 'string' ? body.registrationToken : ''
  if (!/^sx_[a-f0-9]{32}$/.test(orderId) || !/^[A-Za-z0-9_-]{32,64}$/.test(registrationToken)) {
    throw new HttpError(400, 'Registration could not be verified.')
  }
  const credentials = getCashfreeCredentials()
  const { client, database } = await getDatabase()
  const order = await database.collection('orders').findOne({
    _id: orderId,
    registrationId: hashValue(registrationToken),
  })
  if (!order) throw new HttpError(404, 'Registration could not be verified.')
  if (order.cashfreeEnvironment && order.cashfreeEnvironment !== credentials.environment) {
    throw new HttpError(409, 'This checkout belongs to a different Cashfree environment. Contact support to continue.')
  }
  await applyRateLimit(database, req, 'status', STATUS_RATE_LIMIT_WINDOW_MS, STATUS_RATE_LIMIT)

  const result = await reconcileOrder(client, database, order, null)
  if (result.status === 'SUCCESS' && result.account) {
    res.setHeader('Set-Cookie', require('../auth.cjs').createUserSessionCookie(result.account))
  }
  sendJson(res, 200, {
    status: result.status,
    account: result.account
      ? { id: String(result.account._id), name: result.account.name, email: result.account.email, role: result.account.role }
      : null,
    paymentSessionId: result.status === 'SUCCESS' ? null : order.paymentSessionId,
    checkoutMode: credentials.environment,
    amount: (order.amountPaise / 100).toFixed(2),
    currency: 'INR',
  })
}

async function registrationFee(req, res) {
  if (!requireMethod(req, res, 'GET')) return
  const config = getCashfreeConfig()
  sendJson(res, 200, { amount: config.amountInRupees, currency: 'INR' })
}

async function paymentWebhook(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  const { readRawBody } = require('../http.cjs')
  const rawBody = Buffer.isBuffer(req.rawBody)
    ? req.rawBody
    : typeof req.rawBody === 'string'
      ? Buffer.from(req.rawBody)
      : await readRawBody(req, 64 * 1024)
  const timestamp = req.headers['x-webhook-timestamp']
  const signature = req.headers['x-webhook-signature']
  const idempotencyKey = req.headers['x-idempotency-key'] || req.headers['x-idempotency-header']
  const { verifyWebhookSignature, webhookEventKey } = require('../cashfree-payments.cjs')
  verifyWebhookSignature(rawBody, timestamp, signature)

  let payload
  try {
    payload = JSON.parse(rawBody.toString('utf8'))
  } catch {
    throw new HttpError(400, 'Webhook body is invalid.')
  }
  const type = typeof payload.type === 'string' ? payload.type : ''
  const providerOrderId = payload.data?.order?.order_id
  const requestedPaymentId = payload.data?.payment?.cf_payment_id
  if (!providerOrderId || !type.startsWith('PAYMENT_')) {
    sendJson(res, 200, { received: true })
    return
  }

  const { client, database } = await getDatabase()
  const eventKey = webhookEventKey(idempotencyKey, timestamp, rawBody)
  const events = database.collection('webhook_events')
  const priorEvent = await events.findOne({ _id: eventKey })
  if (priorEvent?.status === 'PROCESSED') {
    sendJson(res, 200, { received: true, duplicate: true })
    return
  }
  if (priorEvent?.status === 'PROCESSING' && Date.now() - new Date(priorEvent.updatedAt).getTime() < 60_000) {
    res.setHeader('Retry-After', '30')
    sendJson(res, 503, { error: 'Webhook processing is in progress.' })
    return
  }
  if (priorEvent) {
    await events.updateOne(
      { _id: eventKey },
      { $set: { status: 'PROCESSING', updatedAt: new Date() } },
    )
  } else {
    try {
      await events.insertOne({
        _id: eventKey,
        type,
        providerOrderId: String(providerOrderId),
        cfPaymentId: requestedPaymentId ? String(requestedPaymentId) : null,
        status: 'PROCESSING',
        receivedAt: new Date(),
        updatedAt: new Date(),
      })
    } catch (error) {
      if (error?.code !== 11000) throw error
      res.setHeader('Retry-After', '30')
      sendJson(res, 503, { error: 'Webhook processing is in progress.' })
      return
    }
  }

  try {
    const order = await database.collection('orders').findOne({ providerOrderId: String(providerOrderId) })
    if (!order) {
      await events.updateOne({ _id: eventKey }, { $set: { status: 'IGNORED', updatedAt: new Date() } })
      sendJson(res, 200, { received: true })
      return
    }
    const result = await reconcileOrder(client, database, order, requestedPaymentId)
    if (type === 'PAYMENT_SUCCESS_WEBHOOK' && result.status !== 'SUCCESS') {
      await events.updateOne(
        { _id: eventKey },
        { $set: { status: 'RETRYABLE', updatedAt: new Date() } },
      )
      res.setHeader('Retry-After', '30')
      sendJson(res, 503, { error: 'Payment confirmation is not available yet.' })
      return
    }
    await events.updateOne(
      { _id: eventKey },
      { $set: { status: 'PROCESSED', updatedAt: new Date() } },
    )
    sendJson(res, 200, { received: true })
  } catch (error) {
    await events.updateOne(
      { _id: eventKey },
      { $set: { status: 'RETRYABLE', updatedAt: new Date() } },
    )
    handleError(res, error)
  }
}

module.exports = {
  checkRegistrationStatus,
  paymentWebhook,
  registrationFee,
  startRegistration,
}
