const { sendJson } = require('./_lib/http.cjs')

const handlers = {
  file: require('./_lib/course-content/file.cjs'),
  items: require('./_lib/course-content/items.cjs'),
  offline: require('./_lib/course-content/offline.cjs'),
  progress: require('./_lib/course-content/progress.cjs'),
  community: require('./_lib/community.cjs').handler,
  'community-media': require('./_lib/community.cjs').mediaHandler,
  notifications: require('./_lib/notifications.cjs').handler,
  upload: require('./_lib/course-content/upload.cjs'),
  exams: require('./_lib/course-content/exams.cjs'),
  homework: require('./_lib/course-content/homework.cjs'),
  recordings: require('./_lib/course-content/recordings.cjs'),
  'recording-retention': require('./_lib/course-content/recordings.cjs').cleanupExpired,
}

module.exports = async function handler(req, res) {
  const action = new URL(req.url, 'http://localhost').searchParams.get('action')
  const routeHandler = handlers[action]
  if (!routeHandler) {
    sendJson(res, 404, { error: 'Course content endpoint was not found.' })
    return
  }
  await routeHandler(req, res)
}

module.exports.config = { api: { bodyParser: false, responseLimit: false } }
