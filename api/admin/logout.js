const { clearLegacyAdminCookie, clearSessionCookie } = require('../_lib/auth.cjs')
const { assertSameOrigin, handleError, requireMethod, sendJson } = require('../_lib/http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    res.setHeader('Set-Cookie', [clearSessionCookie(), clearLegacyAdminCookie()])
    sendJson(res, 200, { authenticated: false })
  } catch (error) {
    handleError(res, error)
  }
}
