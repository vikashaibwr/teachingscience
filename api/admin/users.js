const { requireAdmin } = require('../_lib/auth.cjs')
const { getDatabase } = require('../_lib/database.cjs')
const { assertSameOrigin, handleError, readJson, requireMethod, sendJson } = require('../_lib/http.cjs')
const { createSetupLink, createUserRecord } = require('../_lib/user-management.cjs')

function accountSummary(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
  }
}

module.exports = async function handler(req, res) {
  const action = new URL(req.url, 'http://localhost').searchParams.get('action')
  if (action === 'reset') {
    return require('../_lib/admin-user-reset.cjs')(req, res)
  }

  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST')
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }

  try {
    if (req.method === 'POST') assertSameOrigin(req)
    if (!requireAdmin(req, res)) return
    const { database } = await getDatabase()

    if (req.method === 'GET') {
      const users = await database.collection('users')
        .find({}, { projection: { passwordHash: 0 } })
        .sort({ createdAt: -1 })
        .toArray()
      sendJson(res, 200, { users: users.map(accountSummary) })
      return
    }

    const body = await readJson(req, 16 * 1024)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const role = body.role
    if (!name || name.length > 100) {
      sendJson(res, 400, { error: 'Name must contain 1 to 100 characters.' })
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      sendJson(res, 400, { error: 'Enter a valid email address.' })
      return
    }
    if (!['student', 'teacher'].includes(role)) {
      sendJson(res, 400, { error: 'Choose student or teacher for the account role.' })
      return
    }

    const user = createUserRecord({ name, email, role, createdBy: process.env.ADMIN_USERNAME || 'admin' })
    try {
      await database.collection('users').insertOne(user)
    } catch (error) {
      if (error.code === 11000) {
        sendJson(res, 409, { error: 'An account with that email already exists.' })
        return
      }
      throw error
    }
    const setupPath = await createSetupLink(database, user._id, 'setup')
    sendJson(res, 201, { user: accountSummary(user), setupPath })
  } catch (error) {
    handleError(res, error)
  }
}
