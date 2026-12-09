const { createHmac, timingSafeEqual } = require('node:crypto')
const { HttpError, sendJson } = require('./http.cjs')

const COOKIE_NAME = 'science_admin'
const SESSION_SECONDS = 8 * 60 * 60

function getSecret() {
  const secret = process.env.ADMIN_SESSION_SECRET
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new HttpError(503, 'Admin authentication is not configured.')
  }
  return secret
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left)
  const rightBuffer = Buffer.from(right)
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
}

function sign(value, secret) {
  return createHmac('sha256', secret).update(value).digest('base64url')
}

function cookieOptions(maxAge) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${COOKIE_NAME}=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
}

function createSessionCookie(username) {
  const secret = getSecret()
  const payload = Buffer.from(JSON.stringify({
    username,
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
  })).toString('base64url')
  const token = `${payload}.${sign(payload, secret)}`
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${COOKIE_NAME}=${token}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`
}

function clearSessionCookie() {
  return cookieOptions(0)
}

function isAdminSession(req) {
  const secret = getSecret()
  const cookies = (req.headers.cookie || '').split(';').map(part => part.trim())
  const token = cookies.find(part => part.startsWith(`${COOKIE_NAME}=`))?.slice(COOKIE_NAME.length + 1)
  if (!token) return false

  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra) return false
  if (!safeEqual(signature, sign(payload, secret))) return false

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return session.username === process.env.ADMIN_USERNAME &&
      Number.isInteger(session.expiresAt) &&
      session.expiresAt > Math.floor(Date.now() / 1000)
  } catch {
    return false
  }
}

function requireAdmin(req, res) {
  try {
    if (isAdminSession(req)) return true
  } catch (error) {
    sendJson(res, error.status || 503, { error: error.message || 'Admin authentication is not configured.' })
    return false
  }

  sendJson(res, 401, { error: 'Admin sign-in is required.' })
  return false
}

function verifyCredentials(username, password) {
  getSecret()
  const expectedUsername = process.env.ADMIN_USERNAME
  const expectedPassword = process.env.ADMIN_PASSWORD
  if (!expectedUsername || !expectedPassword) {
    throw new HttpError(503, 'Admin credentials are not configured.')
  }
  return safeEqual(String(username || ''), expectedUsername) &&
    safeEqual(String(password || ''), expectedPassword)
}

module.exports = { clearSessionCookie, createSessionCookie, isAdminSession, requireAdmin, verifyCredentials }
