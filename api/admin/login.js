const { createSessionCookie, verifyCredentials } = require('../_lib/auth.cjs')
const { assertSameOrigin, handleError, readJson, requireMethod, sendJson } = require('../_lib/http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    const { username, password } = await readJson(req)
    if (!verifyCredentials(username, password)) {
      sendJson(res, 401, { error: 'The username or password is incorrect.' })
      return
    }

    res.setHeader('Set-Cookie', createSessionCookie(process.env.ADMIN_USERNAME))
    sendJson(res, 200, { authenticated: true })
  } catch (error) {
    handleError(res, error)
  }
}
