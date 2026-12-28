const {
  clearSessionCookie,
  clearUserSessionCookie,
  createSessionCookie,
  createUserSessionCookie,
  verifyCredentials,
} = require('../auth.cjs')
const { getDatabase } = require('../database.cjs')
const { assertSameOrigin, handleError, readJson, requireMethod, sendJson } = require('../http.cjs')
const { verifyPassword } = require('../passwords.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    const body = await readJson(req, 16 * 1024)
    const identifier = typeof body.identifier === 'string'
      ? body.identifier.trim()
      : typeof body.username === 'string'
        ? body.username.trim()
        : typeof body.email === 'string'
          ? body.email.trim()
          : ''
    const password = typeof body.password === 'string' ? body.password : ''
    if (!identifier || identifier.length > 254 || !password || password.length > 128) {
      sendJson(res, 400, { error: 'Enter your email or administrator username and password.' })
      return
    }

    if (identifier === process.env.ADMIN_USERNAME && verifyCredentials(identifier, password)) {
      const { database } = await getDatabase()
      const now = new Date()
      await database.collection('admin_presence').updateOne(
        { _id: process.env.ADMIN_USERNAME },
        {
          $set: {
            name: 'Administrator',
            email: process.env.ADMIN_USERNAME,
            role: 'admin',
            status: 'active',
            lastLoginAt: now,
          },
          $setOnInsert: { createdAt: now },
        },
        { upsert: true },
      )
      res.setHeader('Set-Cookie', [
        clearUserSessionCookie(),
        createSessionCookie(process.env.ADMIN_USERNAME),
      ])
      sendJson(res, 200, {
        authenticated: true,
        account: {
          id: 'environment-admin',
          name: 'Administrator',
          email: process.env.ADMIN_USERNAME,
          role: 'admin',
        },
      })
      return
    }

    const { database } = await getDatabase()
    const email = identifier.toLowerCase()
    const user = await database.collection('users').findOne({ email })
    if (!user || !verifyPassword(password, user.passwordHash || '')) {
      sendJson(res, 401, { error: 'Email/username or password is incorrect.' })
      return
    }
    if (user.status === 'suspended') {
      sendJson(res, 403, { error: 'This account is suspended. Contact an administrator.' })
      return
    }
    if (user.status !== 'active') {
      sendJson(res, 403, { error: 'This account has not been set up yet. Ask an administrator for a setup link.' })
      return
    }

    await database.collection('users').updateOne(
      { _id: user._id },
      { $set: { lastLoginAt: new Date(), sessionVersion: user.sessionVersion || 0 } },
    )
    res.setHeader('Set-Cookie', [
      clearSessionCookie(),
      createUserSessionCookie(user),
    ])
    sendJson(res, 200, {
      account: { id: String(user._id), name: user.name, email: user.email, role: user.role },
    })
  } catch (error) {
    handleError(res, error)
  }
}
