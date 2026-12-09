const { isAdminSession } = require('../_lib/auth.cjs')
const { handleError, requireMethod, sendJson } = require('../_lib/http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return
  try {
    sendJson(res, 200, { authenticated: isAdminSession(req) })
  } catch (error) {
    handleError(res, error)
  }
}
