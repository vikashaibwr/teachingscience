const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')
const {
  createSessionCookie,
  isAdminSession,
  verifyCredentials,
} = require('../api/_lib/auth.cjs')

const originalEnvironment = {
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
}

before(() => {
  process.env.ADMIN_USERNAME = 'science-admin'
  process.env.ADMIN_PASSWORD = 'a-strong-test-password'
  process.env.ADMIN_SESSION_SECRET = 'test-secret-with-more-than-thirty-two-bytes'
})

after(() => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

test('admin credentials require an exact username and password', () => {
  assert.equal(verifyCredentials('science-admin', 'a-strong-test-password'), true)
  assert.equal(verifyCredentials('Science-admin', 'a-strong-test-password'), false)
  assert.equal(verifyCredentials('science-admin', 'incorrect-password'), false)
})

test('signed admin sessions accept an unchanged cookie and reject a tampered one', () => {
  const cookie = createSessionCookie('science-admin').split(';')[0]
  assert.equal(isAdminSession({ headers: { cookie } }), true)

  const [name, value] = cookie.split('=')
  const [payload, signature] = value.split('.')
  const replacement = signature.endsWith('x') ? 'y' : 'x'
  const tampered = `${name}=${payload}.${signature.slice(0, -1)}${replacement}`
  assert.equal(isAdminSession({ headers: { cookie: tampered } }), false)
  assert.equal(isAdminSession({ headers: { cookie: 'science_admin=invalid' } }), false)
})
