const { randomUUID } = require('node:crypto')
const { createResetToken } = require('./passwords.cjs')

const TOKEN_LIFETIME_MS = 30 * 60 * 1000

async function createSetupLink(database, userId, purpose) {
  const { token, tokenHash } = createResetToken()
  await database.collection('user_reset_tokens').deleteMany({ userId })
  await database.collection('user_reset_tokens').insertOne({
    _id: tokenHash,
    userId,
    purpose,
    expiresAt: new Date(Date.now() + TOKEN_LIFETIME_MS),
    createdAt: new Date(),
  })
  return `/reset-password?token=${encodeURIComponent(token)}`
}

function createUserRecord({ name, email, role, createdBy }) {
  const now = new Date()
  return {
    _id: randomUUID(),
    name,
    email,
    role,
    status: 'pending',
    sessionVersion: 0,
    createdBy,
    createdAt: now,
    updatedAt: now,
  }
}

module.exports = { createSetupLink, createUserRecord }
