const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../api/_lib/auth.cjs')
const databaseModule = require('../api/_lib/database.cjs')

const originalEnvironment = {
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
}
const originalGetDatabase = databaseModule.getDatabase
const users = new Map()
const resetTokens = new Map()
let databaseUnavailable = false

const userCollection = {
  async findOne(filter) {
    if (filter.email) return [...users.values()].find(user => user.email === filter.email) || null
    return users.get(filter._id) || null
  },
  async insertOne(user) {
    users.set(user._id, user)
    return { insertedId: user._id }
  },
  async updateOne(filter, update) {
    const user = users.get(filter._id)
    if (!user || (filter.status && user.status !== filter.status) ||
      (typeof filter.role === 'string' && user.role !== filter.role) ||
      (filter.role?.$in && !filter.role.$in.includes(user.role))) return { matchedCount: 0 }
    Object.assign(user, update.$set || {})
    if (update.$inc) {
      for (const [field, amount] of Object.entries(update.$inc)) user[field] = (user[field] || 0) + amount
    }
    return { matchedCount: 1 }
  },
}

const tokenCollection = {
  async deleteMany(filter) {
    for (const [id, token] of resetTokens) if (token.userId === filter.userId) resetTokens.delete(id)
    return { deletedCount: 0 }
  },
  async insertOne(token) {
    resetTokens.set(token._id, token)
    return { insertedId: token._id }
  },
  async findOneAndDelete(filter) {
    const token = resetTokens.get(filter._id)
    if (!token || token.expiresAt <= filter.expiresAt.$gt) return null
    resetTokens.delete(filter._id)
    return token
  },
}

databaseModule.getDatabase = async () => {
  if (databaseUnavailable) throw new Error('Database unavailable in this test.')
  return {
    database: {
      collection(name) {
        if (name === 'users') return userCollection
        if (name === 'user_reset_tokens') return tokenCollection
        throw new Error(`Unexpected collection: ${name}`)
      },
    },
  }
}

const createUserHandler = require('../api/admin/users.js')
const resetAccountHandler = createUserHandler
const authHandler = require('../api/auth.js')
let adminCookie

before(() => {
  process.env.ADMIN_USERNAME = 'account-admin'
  process.env.ADMIN_PASSWORD = 'admin-password'
  process.env.ADMIN_SESSION_SECRET = 'account-test-secret-that-is-long-enough'
  adminCookie = auth.createSessionCookie('account-admin').split(';')[0]
})

after(() => {
  databaseModule.getDatabase = originalGetDatabase
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

test('anonymous and environment-admin session checks do not require MongoDB', async () => {
  databaseUnavailable = true
  const result = await call(authHandler, { method: 'GET', url: '/api/auth?action=session', cookie: null })
  const adminResult = await call(authHandler, { method: 'GET', url: '/api/auth?action=session', cookie: adminCookie })
  databaseUnavailable = false
  assert.equal(result.status, 200)
  assert.equal(result.body.authenticated, false)
  assert.equal(adminResult.status, 200)
  assert.equal(adminResult.body.account.role, 'admin')
})

async function call(handler, { method = 'POST', url = '/', body, cookie, origin = 'https://science.test' } = {}) {
  const headers = { host: 'science.test', origin }
  if (cookie) headers.cookie = cookie
  const req = { method, url, headers, body }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await handler(req, res)
  return { status: res.statusCode, headers: res.headers, body: JSON.parse(res.body) }
}

test('admin setup link activates an account once, then the user can sign in', async () => {
  users.clear()
  resetTokens.clear()
  const created = await call(createUserHandler, {
    body: { name: 'Student Example', email: 'student@example.test', role: 'student' },
    cookie: adminCookie,
  })
  assert.equal(created.status, 201)
  assert.equal(created.body.user.status, 'pending')
  assert.equal(created.body.user.role, 'student')

  const setupUrl = new URL(created.body.setupPath, 'https://science.test')
  const token = setupUrl.searchParams.get('token')
  assert.ok(token)
  const storedToken = [...resetTokens.values()][0]
  assert.notEqual(storedToken._id, token)
  assert.equal(storedToken.purpose, 'setup')
  assert.ok(storedToken.expiresAt.getTime() > Date.now())

  const password = 'a-long-private-password'
  const activated = await call(authHandler, {
    url: '/api/auth?action=reset',
    body: { token, password },
  })
  assert.equal(activated.status, 200)
  assert.equal(users.get(created.body.user.id).status, 'active')
  assert.equal(users.get(created.body.user.id).passwordHash.includes(password), false)

  const reused = await call(authHandler, {
    url: '/api/auth?action=reset',
    body: { token, password },
  })
  assert.equal(reused.status, 400)

  const signedIn = await call(authHandler, {
    url: '/api/auth?action=login',
    body: { email: 'student@example.test', password },
  })
  assert.equal(signedIn.status, 200)
  assert.match(signedIn.headers['Set-Cookie'], /^science_account=/)

  const cookie = signedIn.headers['Set-Cookie'].split(';')[0]
  const session = await call(authHandler, {
    method: 'GET',
    url: '/api/auth?action=session',
    origin: undefined,
    cookie,
  })
  assert.equal(session.status, 200)
  assert.equal(session.body.account.role, 'student')

  const resetLinkResult = await call(resetAccountHandler, {
    url: '/api/admin/users?action=reset',
    body: { userId: created.body.user.id },
    cookie: adminCookie,
  })
  assert.equal(resetLinkResult.status, 200)
  const resetToken = new URL(resetLinkResult.body.resetPath, 'https://science.test').searchParams.get('token')
  const reset = await call(authHandler, {
    url: '/api/auth?action=reset',
    body: { token: resetToken, password: 'a-different-long-password' },
  })
  assert.equal(reset.status, 200)
  const invalidatedSession = await call(authHandler, {
    method: 'GET',
    url: '/api/auth?action=session',
    cookie,
  })
  assert.equal(invalidatedSession.body.authenticated, false)

  const expiredLinkResult = await call(resetAccountHandler, {
    url: '/api/admin/users?action=reset',
    body: { userId: created.body.user.id },
    cookie: adminCookie,
  })
  const expiredToken = new URL(expiredLinkResult.body.resetPath, 'https://science.test').searchParams.get('token')
  const expiredRecord = [...resetTokens.values()][0]
  expiredRecord.expiresAt = new Date(Date.now() - 1000)
  const expired = await call(authHandler, {
    url: '/api/auth?action=reset',
    body: { token: expiredToken, password: 'another-long-password' },
  })
  assert.equal(expired.status, 400)
})
