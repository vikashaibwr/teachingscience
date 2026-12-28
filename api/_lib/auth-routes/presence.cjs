const { getCurrentAccount, getUserSession, isAdminSession } = require('../auth.cjs')
const { getDatabase } = require('../database.cjs')
const { assertSameOrigin, handleError, requireMethod, sendJson } = require('../http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    if (isAdminSession(req)) {
      const { database } = await getDatabase()
      const lastActiveAt = new Date()
      await database.collection('admin_presence').updateOne(
        { _id: process.env.ADMIN_USERNAME },
        {
          $set: {
            name: 'Administrator',
            email: process.env.ADMIN_USERNAME || '',
            role: 'admin',
            status: 'active',
            lastActiveAt,
          },
          $setOnInsert: { createdAt: lastActiveAt },
        },
        { upsert: true },
      )
      sendJson(res, 200, { success: true })
      return
    }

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
