const { createHmac, timingSafeEqual } = require('node:crypto')
const { HttpError, sendJson } = require('./http.cjs')

const COOKIE_NAME = 'science_admin'
const USER_COOKIE_NAME = 'science_account'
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
  return `${COOKIE_NAME}=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
}

function userCookieOptions(maxAge) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${USER_COOKIE_NAME}=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
}

function createSessionCookie(username) {
  const secret = getSecret()
  const payload = Buffer.from(JSON.stringify({
    username,
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
  })).toString('base64url')
  const token = `${payload}.${sign(payload, secret)}`
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${COOKIE_NAME}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`
}

function createUserSessionCookie(user) {
  const secret = getSecret()
  const payload = Buffer.from(JSON.stringify({
    userId: String(user._id),
    role: user.role,
    sessionVersion: user.sessionVersion || 0,
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
  })).toString('base64url')
  const token = `${payload}.${sign(payload, secret)}`
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${USER_COOKIE_NAME}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secure}`
}

function clearSessionCookie() {
  return cookieOptions(0)
}

function clearLegacyAdminCookie() {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${COOKIE_NAME}=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
}

function clearUserSessionCookie() {
  return userCookieOptions(0)
}

function readSignedCookie(req, cookieName) {
  const secret = getSecret()
  const cookies = (req.headers.cookie || '').split(';').map(part => part.trim())
  const token = cookies.find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  if (!token) return null

  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra || !safeEqual(signature, sign(payload, secret))) return null

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (!Number.isInteger(session.expiresAt) || session.expiresAt <= Math.floor(Date.now() / 1000)) return null
    return session
  } catch {
    return null
  }
}

function isAdminSession(req) {
  const session = readSignedCookie(req, COOKIE_NAME)
  return Boolean(session && session.username === process.env.ADMIN_USERNAME)
}

function getUserSession(req) {
  const session = readSignedCookie(req, USER_COOKIE_NAME)
  if (!session || typeof session.userId !== 'string' ||
    !['student', 'teacher'].includes(session.role) ||
    !Number.isInteger(session.sessionVersion)) return null
  return session
}

async function getCurrentAccount(req, database) {
  if (isAdminSession(req)) {
    return { id: 'environment-admin', name: 'Administrator', role: 'admin', email: process.env.ADMIN_USERNAME || '' }
  }

  const session = getUserSession(req)
  if (!session) return null

  const user = await database.collection('users').findOne({
    _id: session.userId,
    status: 'active',
    role: session.role,
  })
  if (!user || (user.sessionVersion || 0) !== session.sessionVersion) return null

  return { id: String(user._id), name: user.name, role: user.role, email: user.email }
}

async function requireAccount(req, res, database, allowedRoles) {
  const account = await getCurrentAccount(req, database)
  if (!account) {
    sendJson(res, 401, { error: 'Sign-in is required.' })
    return null
  }
  if (!allowedRoles.includes(account.role)) {
    sendJson(res, 403, { error: 'You do not have permission to perform this action.' })
    return null
  }
  return account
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

module.exports = {
  clearSessionCookie,
  clearLegacyAdminCookie,
  clearUserSessionCookie,
  createSessionCookie,
  createUserSessionCookie,
  getCurrentAccount,
  getUserSession,
  isAdminSession,
  requireAccount,
  requireAdmin,
  verifyCredentials,
}
