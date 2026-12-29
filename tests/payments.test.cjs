const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')
const { createHmac } = require('node:crypto')
const databaseModule = require('../api/_lib/database.cjs')

const originalGetDatabase = databaseModule.getDatabase
const originalFetch = global.fetch
const originalEnvironment = Object.fromEntries([
  'CASHFREE_ENVIRONMENT',
  'CASHFREE_CLIENT_ID',
  'CASHFREE_CLIENT_SECRET',
  'CASHFREE_API_VERSION',
  'REGISTRATION_FEE_INR',
  'ADMIN_SESSION_SECRET',
].map(key => [key, process.env[key]]))
const collections = new Map()
const users = () => collection('users')
let apiOrder
let apiPayments
let apiCalls
let autoId = 0
let failTransactions = false
let orderStatusOverride = null

function matches(document, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object' && '$ne' in value) return document[key] !== value.$ne
    return document[key] === value
  })
}

function collection(name) {
  if (collections.has(name)) return collections.get(name)
  const records = new Map()
  const result = {
    records,
    async findOne(filter) {
      return [...records.values()].find(record => matches(record, filter)) || null
    },
    async insertOne(document) {
      const id = document._id || `${name}-${++autoId}`
      if (records.has(id)) {
        const error = new Error('Duplicate key')
        error.code = 11000
        throw error
      }
      if (name === 'registration_attempts' && [...records.values()].some(record => record.email === document.email)) {
        const error = new Error('Duplicate email')
        error.code = 11000
        throw error
      }
      if (name === 'users' && [...records.values()].some(record => record.email === document.email)) {
        const error = new Error('Duplicate email')
        error.code = 11000
        throw error
      }
      records.set(id, structuredClone({ ...document, _id: id }))
      return { insertedId: id }
    },
    async updateOne(filter, update, options = {}) {
      let document = [...records.values()].find(record => matches(record, filter))
      if (!document && options.upsert) {
        document = { _id: filter._id || `${name}-${++autoId}` }
        records.set(document._id, document)
        Object.assign(document, update.$setOnInsert || {})
      }
      if (!document) return { matchedCount: 0 }
      Object.assign(document, update.$setOnInsert || {}, update.$set || {})
      for (const field of Object.keys(update.$unset || {})) delete document[field]
      for (const [field, amount] of Object.entries(update.$inc || {})) document[field] = (document[field] || 0) + amount
      return { matchedCount: 1 }
    },
  }
  collections.set(name, result)
  return result
}

const fakeDatabase = {
  collection,
}
const fakeClient = {
  startSession() {
    return {
      async withTransaction(callback) {
        if (failTransactions) throw new Error('Simulated MongoDB transaction failure.')
        await callback()
      },
      async endSession() {},
    }
  },
}
databaseModule.getDatabase = async () => ({ client: fakeClient, database: fakeDatabase })
const authHandler = require('../api/auth.js')
const {
  getCashfreeConfig,
  moneyToPaise,
  verifyWebhookSignature,
} = require('../api/_lib/cashfree-payments.cjs')

before(() => {
  process.env.CASHFREE_ENVIRONMENT = 'sandbox'
  process.env.CASHFREE_CLIENT_ID = 'sandbox-client-id'
  process.env.CASHFREE_CLIENT_SECRET = 'sandbox-client-secret'
  process.env.CASHFREE_API_VERSION = '2026-01-01'
  process.env.REGISTRATION_FEE_INR = '25.50'
  process.env.ADMIN_SESSION_SECRET = 'a-test-secret-long-enough-for-cookie-signing'
  apiOrder = null
  apiPayments = []
  apiCalls = []
  failTransactions = false
  orderStatusOverride = null
  global.fetch = async (url, options) => {
    apiCalls.push({ url: String(url), options })
    const parsedUrl = new URL(url)
    if (options.method === 'POST' && parsedUrl.pathname === '/pg/orders') {
      const body = JSON.parse(options.body)
      apiOrder = {
        order_id: body.order_id,
        order_amount: body.order_amount,
        order_currency: body.order_currency,
        order_status: 'ACTIVE',
        order_expiry_time: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }
      return jsonResponse({ ...apiOrder, payment_session_id: 'cf-session-for-testing' })
    }
    if (parsedUrl.pathname.endsWith('/payments')) return jsonResponse(apiPayments)
    if (parsedUrl.pathname.startsWith('/pg/orders/')) {
      return jsonResponse({
        ...apiOrder,
        order_status: orderStatusOverride || (apiPayments.some(payment => payment.payment_status === 'SUCCESS') ? 'PAID' : 'ACTIVE'),
      })
    }
    throw new Error(`Unexpected Cashfree request: ${options.method} ${parsedUrl.pathname}`)
  }
})

after(() => {
  databaseModule.getDatabase = originalGetDatabase
  global.fetch = originalFetch
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

test('registration fee is fixed in server configuration and money uses paise precision', () => {
  assert.equal(getCashfreeConfig().amountPaise, 2550)
  assert.equal(moneyToPaise('25.50'), 2550)
  assert.equal(moneyToPaise(25.5), 2550)
  assert.equal(moneyToPaise('25.501'), null)
  assert.equal(moneyToPaise(-1), null)
})

test('Cashfree webhook signatures use the timestamp and exact raw request bytes', () => {
  const timestamp = String(Date.now())
  const rawBody = Buffer.from('{"data":{"payment_amount":25.50}}')
  const signature = createHmac('sha256', process.env.CASHFREE_CLIENT_SECRET)
    .update(timestamp)
    .update(rawBody)
    .digest('base64')
  assert.doesNotThrow(() => verifyWebhookSignature(rawBody, timestamp, signature))
  assert.throws(() => verifyWebhookSignature(Buffer.from(`${rawBody.toString()} `), timestamp, signature), /signature/i)
  assert.throws(() => verifyWebhookSignature(rawBody, String(Date.now() - 25 * 60 * 60 * 1000), signature), /timestamp/i)
})

test('student accounts remain uncreated until Cashfree confirms the full server-priced payment; webhook retries are idempotent', async () => {
  collections.clear()
  apiPayments = []
  apiCalls = []
  const registrationToken = 'a'.repeat(32)
  const created = await callAuth('register', {
    body: {
      name: 'Student Example',
      email: 'paid-student@example.test',
      phone: '9876543210',
      password: 'a-private-registration-password',
      registrationToken,
      amount: 0.01,
    },
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.currency, 'INR')
  assert.equal(created.body.amount, '25.50')
  assert.equal(users().records.size, 0)
  const orderRequest = apiCalls.find(call => call.options.method === 'POST')
  assert.equal(JSON.parse(orderRequest.options.body).order_amount, 25.5)
  assert.equal(orderRequest.options.headers['x-api-version'], '2026-01-01')
  assert.equal(orderRequest.options.headers['x-client-secret'], process.env.CASHFREE_CLIENT_SECRET)
  assert.equal(JSON.stringify(created.body).includes(process.env.CASHFREE_CLIENT_SECRET), false)

  const unpaid = await callAuth('registration-status', {
    body: { orderId: created.body.orderId, registrationToken },
  })
  assert.equal(unpaid.status, 200)
  assert.equal(unpaid.body.status, 'PENDING')
  assert.equal(users().records.size, 0)

  const invalidToken = await callAuth('registration-status', {
    body: { orderId: created.body.orderId, registrationToken: 'b'.repeat(32) },
  })
  assert.equal(invalidToken.status, 404)
  assert.equal(users().records.size, 0)

  apiPayments = [{
    order_id: apiOrder.order_id,
    cf_payment_id: 'cf-payment-101',
    payment_status: 'SUCCESS',
    payment_amount: 25.49,
    order_amount: 25.5,
    payment_currency: 'INR',
  }]
  const timestamp = String(Date.now())
  const payload = JSON.stringify({
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    data: {
      order: { order_id: apiOrder.order_id },
      payment: { cf_payment_id: 'cf-payment-101', payment_status: 'SUCCESS' },
    },
  })
  const signature = createHmac('sha256', process.env.CASHFREE_CLIENT_SECRET)
    .update(timestamp)
    .update(payload)
    .digest('base64')
  const webhook = await callAuth('payment-webhook', {
    rawBody: Buffer.from(payload),
    headers: {
      'x-webhook-timestamp': timestamp,
      'x-webhook-signature': signature,
      'x-idempotency-key': 'cashfree-event-101',
    },
  })
  assert.equal(webhook.status, 502)
  assert.equal(users().records.size, 0)

  apiPayments[0].payment_amount = 25.5
  orderStatusOverride = 'ACTIVE'
  const delayedOrderUpdate = await callAuth('payment-webhook', {
    rawBody: Buffer.from(payload),
    headers: {
      'x-webhook-timestamp': timestamp,
      'x-webhook-signature': signature,
      'x-idempotency-key': 'cashfree-event-101',
    },
  })
  assert.equal(delayedOrderUpdate.status, 503)
  assert.equal(users().records.size, 0)
  orderStatusOverride = null

  failTransactions = true
  const failedTransaction = await callAuth('payment-webhook', {
    rawBody: Buffer.from(payload),
    headers: {
      'x-webhook-timestamp': timestamp,
      'x-webhook-signature': signature,
      'x-idempotency-key': 'cashfree-event-101',
    },
  })
  assert.equal(failedTransaction.status, 500)
  assert.equal(users().records.size, 0)
  failTransactions = false

  const retriedWebhook = await callAuth('payment-webhook', {
    rawBody: Buffer.from(payload),
    headers: {
      'x-webhook-timestamp': timestamp,
      'x-webhook-signature': signature,
      'x-idempotency-key': 'cashfree-event-101',
    },
  })
  assert.equal(retriedWebhook.status, 200)
  assert.equal(users().records.size, 1)
  const user = [...users().records.values()][0]
  assert.equal(user.role, 'student')
  assert.equal(user.status, 'active')
  assert.equal(user.email, 'paid-student@example.test')
  assert.equal(user.passwordHash.includes('a-private-registration-password'), false)
  assert.equal(collection('orders').records.get(created.body.orderId).status, 'SUCCESS')
  assert.equal([...collection('payments').records.values()][0].status, 'SUCCESS')
  assert.equal(retriedWebhook.headers['Set-Cookie'], undefined)

  const callsAfterSuccess = apiCalls.length
  const duplicateWebhook = await callAuth('payment-webhook', {
    rawBody: Buffer.from(payload),
    headers: {
      'x-webhook-timestamp': timestamp,
      'x-webhook-signature': signature,
      'x-idempotency-key': 'cashfree-event-101',
    },
  })
  assert.equal(duplicateWebhook.status, 200)
  assert.equal(duplicateWebhook.body.duplicate, true)
  assert.equal(apiCalls.length, callsAfterSuccess)

  const verified = await callAuth('registration-status', {
    body: { orderId: created.body.orderId, registrationToken },
  })
  assert.equal(verified.status, 200)
  assert.equal(verified.body.status, 'SUCCESS')
  assert.equal(verified.body.account.email, 'paid-student@example.test')
  assert.match(verified.headers['Set-Cookie'], /^science_account=/)
  const signedIn = await callAuth('login', {
    body: { identifier: 'paid-student@example.test', password: 'a-private-registration-password' },
  })
  assert.equal(signedIn.status, 200)
  assert.equal(signedIn.body.account.role, 'student')
})

test('invalid webhook signatures and cross-origin registration requests are rejected', async () => {
  const rejectedRegistration = await callAuth('register', {
    body: {
      name: 'Attacker',
      email: 'attacker@example.test',
      phone: '9876543210',
      password: 'a-private-registration-password',
      registrationToken: 'c'.repeat(32),
    },
    origin: 'https://other.example.test',
  })
  assert.equal(rejectedRegistration.status, 403)
  assert.equal(users().records.has('attacker@example.test'), false)

  const timestamp = String(Date.now())
  const invalidWebhook = await callAuth('payment-webhook', {
    rawBody: Buffer.from('{}'),
    headers: { 'x-webhook-timestamp': timestamp, 'x-webhook-signature': 'invalid' },
  })
  assert.equal(invalidWebhook.status, 401)
})

async function callAuth(action, {
  body,
  rawBody,
  headers = {},
  origin = 'https://science.test',
} = {}) {
  const req = {
    method: action === 'registration-fee' ? 'GET' : 'POST',
    url: `/api/auth?action=${action}`,
    headers: {
      host: 'science.test',
      origin: action === 'payment-webhook' ? undefined : origin,
      ...headers,
    },
    body,
    rawBody,
  }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await authHandler(req, res)
  return {
    status: res.statusCode,
    headers: res.headers,
    body: JSON.parse(res.body),
  }
}

function jsonResponse(body) {
  return {
    ok: true,
    async json() { return body },
  }
}
