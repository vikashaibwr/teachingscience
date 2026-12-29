const { handleError, sendJson } = require('./_lib/http.cjs')

const registration = require('./_lib/auth-routes/registration.cjs')
const handlers = {
  login: require('./_lib/auth-routes/login.cjs'),
  logout: require('./_lib/auth-routes/logout.cjs'),
  presence: require('./_lib/auth-routes/presence.cjs'),
  register: registration.startRegistration,
  'registration-fee': registration.registrationFee,
  'registration-status': registration.checkRegistrationStatus,
  'payment-webhook': registration.paymentWebhook,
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
  try {
    await routeHandler(req, res)
  } catch (error) {
    handleError(res, error)
  }
}

module.exports.config = { api: { bodyParser: false } }
