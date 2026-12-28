const { getCurrentAccount, getUserSession } = require('../auth.cjs')
const { getDatabase } = require('../database.cjs')
const { assertSameOrigin, handleError, requireMethod, sendJson } = require('../http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    const session = getUserSession(req)
    if (!session) {
      sendJson(res, 401, { error: 'Sign-in is required.' })
      return
    }

    const { database } = await getDatabase()
    const account = await getCurrentAccount(req, database)
    if (!account) {
      sendJson(res, 401, { error: 'Sign-in is required.' })
      return
    }

    const lastActiveAt = new Date()
    const result = await database.collection('users').updateOne(
      {
        _id: session.userId,
        role: session.role,
        status: 'active',
      },
      { $set: { lastActiveAt } },
    )
    if (!result.matchedCount) {
      sendJson(res, 401, { error: 'Sign-in is required.' })
      return
    }
    sendJson(res, 200, { success: true })
  } catch (error) {
    handleError(res, error)
  }
}
