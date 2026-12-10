const { createHash, randomBytes, scryptSync, timingSafeEqual } = require('node:crypto')
const { HttpError } = require('./http.cjs')

const PASSWORD_MIN_LENGTH = 12
const PASSWORD_MAX_LENGTH = 128
const KEY_LENGTH = 64
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new HttpError(400, `Password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters.`)
  }
}

function hashPassword(password) {
  validatePassword(password)
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, KEY_LENGTH, SCRYPT_OPTIONS)
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || typeof encoded !== 'string') return false
  const [algorithm, n, r, p, saltValue, hashValue, extra] = encoded.split('$')
  if (algorithm !== 'scrypt' || n !== '16384' || r !== '8' || p !== '1' || !saltValue || !hashValue || extra) return false
  try {
    const salt = Buffer.from(saltValue, 'base64url')
    const expected = Buffer.from(hashValue, 'base64url')
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false
    const actual = scryptSync(password, salt, KEY_LENGTH, SCRYPT_OPTIONS)
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

function createResetToken() {
  const token = randomBytes(32).toString('base64url')
  return { token, tokenHash: hashResetToken(token) }
}

function hashResetToken(token) {
  return createHash('sha256').update(String(token)).digest('hex')
}

module.exports = { createResetToken, hashPassword, hashResetToken, validatePassword, verifyPassword }
