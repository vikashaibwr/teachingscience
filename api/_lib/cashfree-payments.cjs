const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto')
const { HttpError } = require('./http.cjs')

const API_VERSION = process.env.CASHFREE_API_VERSION || '2026-01-01'
const WEBHOOK_MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000

function getCashfreeCredentials() {
  const environment = process.env.CASHFREE_ENVIRONMENT
  const clientId = process.env.CASHFREE_CLIENT_ID
  const clientSecret = process.env.CASHFREE_CLIENT_SECRET
  if (!['sandbox', 'production'].includes(environment) || !clientId || !clientSecret) {
    throw new HttpError(503, 'Cashfree is not configured.')
  }
  return {
    environment,
    baseUrl: environment === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg',
    clientId,
    clientSecret,
  }
}

function getCashfreeConfig() {
  const credentials = getCashfreeCredentials()
  const fee = process.env.REGISTRATION_FEE_INR
  if (typeof fee !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(fee)) {
    throw new HttpError(503, 'The registration fee is not configured correctly.')
  }
  const amountPaise = Math.round(Number(fee) * 100)
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 100 || amountPaise > 999999999) {
    throw new HttpError(503, 'The registration fee is not configured correctly.')
  }
  return {
    ...credentials,
    amountPaise,
    amountInRupees: (amountPaise / 100).toFixed(2),
  }
}

function moneyToPaise(amount) {
  if (typeof amount !== 'number' && typeof amount !== 'string') return null
  const value = String(amount)
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(paise) ? paise : null
}

async function cashfreeRequest(path, { method = 'GET', body, idempotencyKey } = {}) {
  const config = getCashfreeCredentials()
  const headers = {
    'x-client-id': config.clientId,
    'x-client-secret': config.clientSecret,
    'x-api-version': API_VERSION,
    'x-request-id': randomUUID(),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
  if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey

  let response
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers,
      signal: AbortSignal.timeout(10_000),
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  } catch {
    throw new HttpError(502, 'The payment service could not be reached. Please try again.')
  }

  let result
  try {
    result = await response.json()
  } catch {
    result = null
  }
  if (!response.ok) {
    console.error('Cashfree API request failed:', response.status)
    throw new HttpError(502, 'The payment service could not complete the request. Please try again.')
  }
  if (!result || typeof result !== 'object') {
    throw new HttpError(502, 'The payment service returned an invalid response.')
  }
  return result
}

async function createCashfreeOrder({ orderId, name, email, phone, returnUrl, notifyUrl, amountPaise, idempotencyKey }) {
  const result = await cashfreeRequest('/orders', {
    method: 'POST',
    idempotencyKey,
    body: {
      order_id: orderId,
      order_amount: Number((amountPaise / 100).toFixed(2)),
      order_currency: 'INR',
      customer_details: {
        customer_id: `student_${createHash('sha256').update(email).digest('hex').slice(0, 24)}`,
        customer_name: name,
        customer_email: email,
        customer_phone: phone,
      },
      order_note: 'Science X student registration',
      order_meta: { return_url: returnUrl, notify_url: notifyUrl },
    },
  })
  if (result.order_id !== orderId || typeof result.payment_session_id !== 'string' || !result.payment_session_id) {
    throw new HttpError(502, 'The payment service returned an incomplete order.')
  }
  return result
}

async function fetchCashfreeOrder(orderId) {
  const encodedOrderId = encodeURIComponent(orderId)
  const [order, payments] = await Promise.all([
    cashfreeRequest(`/orders/${encodedOrderId}`),
    cashfreeRequest(`/orders/${encodedOrderId}/payments`),
  ])
  return { order, payments: Array.isArray(payments) ? payments : [] }
}

function verifyWebhookSignature(rawBody, timestamp, signature) {
  const { clientSecret } = getCashfreeCredentials()
  if (!/^\d{13}$/.test(timestamp || '') || typeof signature !== 'string' || !signature) {
    throw new HttpError(400, 'Webhook signature headers are invalid.')
  }
  const timestampMs = Number(timestamp)
  const now = Date.now()
  if (timestampMs > now + MAX_FUTURE_SKEW_MS || now - timestampMs > WEBHOOK_MAX_AGE_MS) {
    throw new HttpError(400, 'Webhook timestamp is outside the accepted window.')
  }
  const expected = createHmac('sha256', clientSecret)
    .update(timestamp)
    .update(rawBody)
    .digest()
  let received
  try {
    received = Buffer.from(signature, 'base64')
  } catch {
    throw new HttpError(401, 'Webhook signature is invalid.')
  }
  if (received.toString('base64') !== signature ||
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)) {
    throw new HttpError(401, 'Webhook signature is invalid.')
  }
}

function webhookEventKey(idempotencyKey, timestamp, rawBody) {
  const key = typeof idempotencyKey === 'string' && idempotencyKey.length <= 256
    ? idempotencyKey
    : `${timestamp}:${createHash('sha256').update(rawBody).digest('hex')}`
  return createHash('sha256').update(key).digest('hex')
}

module.exports = {
  createCashfreeOrder,
  fetchCashfreeOrder,
  getCashfreeCredentials,
  getCashfreeConfig,
  moneyToPaise,
  verifyWebhookSignature,
  webhookEventKey,
}
