const { clearUserSessionCookie } = require('../auth.cjs')
const { assertSameOrigin, handleError, requireMethod, sendJson } = require('../http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    res.setHeader('Set-Cookie', clearUserSessionCookie())
    sendJson(res, 200, { success: true })
  } catch (error) {
    handleError(res, error)
  }
}
