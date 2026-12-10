const { getCurrentAccount } = require('../_lib/auth.cjs')
const { getDatabase } = require('../_lib/database.cjs')
const { handleError, requireMethod, sendJson } = require('../_lib/http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return
  try {
    const { database } = await getDatabase()
    const account = await getCurrentAccount(req, database)
    sendJson(res, 200, { authenticated: Boolean(account), account })
  } catch (error) {
    handleError(res, error)
  }
}
