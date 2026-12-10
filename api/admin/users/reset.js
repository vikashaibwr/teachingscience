const { requireAdmin } = require('../../_lib/auth.cjs')
const { getDatabase } = require('../../_lib/database.cjs')
const { assertSameOrigin, handleError, readJson, requireMethod, sendJson } = require('../../_lib/http.cjs')
const { createSetupLink } = require('../../_lib/user-management.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    if (!requireAdmin(req, res)) return
    const body = await readJson(req, 16 * 1024)
    if (typeof body.userId !== 'string' || !body.userId) {
      sendJson(res, 400, { error: 'Choose an account to reset.' })
      return
    }
    const { database } = await getDatabase()
    const user = await database.collection('users').findOne({
      _id: body.userId,
      role: { $in: ['student', 'teacher'] },
    })
    if (!user) {
      sendJson(res, 404, { error: 'Account not found.' })
      return
    }
    const resetPath = await createSetupLink(database, user._id, 'reset')
    sendJson(res, 200, { resetPath })
  } catch (error) {
    handleError(res, error)
  }
}
