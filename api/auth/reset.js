const { getDatabase } = require('../_lib/database.cjs')
const { assertSameOrigin, handleError, readJson, requireMethod, sendJson } = require('../_lib/http.cjs')
const { hashPassword, hashResetToken } = require('../_lib/passwords.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    const body = await readJson(req, 16 * 1024)
    if (typeof body.token !== 'string' || body.token.length < 32 || body.token.length > 128) {
      sendJson(res, 400, { error: 'This setup link is invalid or has expired.' })
      return
    }
    const passwordHash = hashPassword(body.password)
    const { database } = await getDatabase()
    const token = await database.collection('user_reset_tokens').findOneAndDelete({
      _id: hashResetToken(body.token),
      expiresAt: { $gt: new Date() },
    })
    if (!token || !['setup', 'reset'].includes(token.purpose)) {
      sendJson(res, 400, { error: 'This setup link is invalid or has expired.' })
      return
    }

    const result = await database.collection('users').updateOne(
      { _id: token.userId, role: { $in: ['student', 'teacher'] } },
      {
        $set: { passwordHash, status: 'active', passwordChangedAt: new Date(), updatedAt: new Date() },
        $inc: { sessionVersion: 1 },
      },
    )
    if (!result.matchedCount) {
      sendJson(res, 400, { error: 'This setup link is invalid or has expired.' })
      return
    }
    await database.collection('user_reset_tokens').deleteMany({ userId: token.userId })
    sendJson(res, 200, { success: true })
  } catch (error) {
    handleError(res, error)
  }
}
