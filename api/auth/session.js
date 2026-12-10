const { getCurrentAccount, getUserSession, isAdminSession } = require('../_lib/auth.cjs')
const { getDatabase } = require('../_lib/database.cjs')
const { handleError, requireMethod, sendJson } = require('../_lib/http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return
  try {
    if (isAdminSession(req)) {
      sendJson(res, 200, { authenticated: true, account: await getCurrentAccount(req, null) })
      return
    }
    if (!getUserSession(req)) {
      sendJson(res, 200, { authenticated: false, account: null })
      return
    }
    const { database } = await getDatabase()
    const account = await getCurrentAccount(req, database)
    sendJson(res, 200, { authenticated: Boolean(account), account })
  } catch (error) {
    handleError(res, error)
  }
}
