const { sendJson } = require('./_lib/http.cjs')

const handlers = {
  login: require('./_lib/auth-routes/login.cjs'),
  logout: require('./_lib/auth-routes/logout.cjs'),
  presence: require('./_lib/auth-routes/presence.cjs'),
  reset: require('./_lib/auth-routes/reset.cjs'),
  session: require('./_lib/auth-routes/session.cjs'),
}

module.exports = async function handler(req, res) {
  const action = new URL(req.url, 'http://localhost').searchParams.get('action')
  const routeHandler = handlers[action]
  if (!routeHandler) {
    sendJson(res, 404, { error: 'Auth endpoint was not found.' })
    return
  }
  await routeHandler(req, res)
}
