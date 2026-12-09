class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sendJson(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

function requireMethod(req, res, method) {
  if (req.method === method) return true
  res.setHeader('Allow', method)
  sendJson(res, 405, { error: 'Method not allowed.' })
  return false
}

function assertSameOrigin(req) {
  const origin = req.headers.origin
  const host = req.headers['x-forwarded-host'] || req.headers.host
  if (!origin || !host) throw new HttpError(403, 'Request origin could not be verified.')

  let originHost
  try {
    originHost = new URL(origin).host
  } catch {
    throw new HttpError(403, 'Request origin could not be verified.')
  }

  if (originHost !== host) throw new HttpError(403, 'Request origin could not be verified.')
}

async function readJson(req, maxBytes = 32 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body

  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, 'Request body is too large.')
    chunks.push(chunk)
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'A valid JSON request body is required.')
  }
}

async function readRawBody(req, maxBytes) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, 'Upload chunk is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function handleError(res, error) {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { error: error.message })
    return
  }

  console.error('API request failed:', error?.name || 'UnknownError')
  sendJson(res, 500, { error: 'The request could not be completed. Please try again.' })
}

module.exports = { HttpError, assertSameOrigin, handleError, readJson, readRawBody, requireMethod, sendJson }
