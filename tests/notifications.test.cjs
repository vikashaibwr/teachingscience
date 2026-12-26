const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../api/_lib/auth.cjs')
const databaseModule = require('../api/_lib/database.cjs')

const originalEnvironment = {
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: process.env.VAPID_SUBJECT,
}
const originalGetDatabase = databaseModule.getDatabase
const student = { _id: 'student-notifications', name: 'Student', email: 'student@example.test', role: 'student', status: 'active', sessionVersion: 0 }
const users = new Map([[student._id, student]])
const reads = new Map()
const records = [{
  _id: 'notice-1',
  type: 'course-content',
  title: 'New practice',
  body: 'New MCQ practice is available.',
  section: 'question-bank',
  subjectId: 'science1',
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 60_000),
}]
const userCollection = {
  async findOne(filter) { return users.get(filter._id) || null },
}
const notificationCollection = {
  find() {
    return { sort() { return this }, limit() { return this }, async toArray() { return records } }
  },
}
const examCollection = {
  find() {
    return { sort() { return this }, limit() { return this }, async toArray() { return [] } }
  },
}
const notificationReadCollection = {
  find(filter) {
    return {
      async toArray() {
        return [...reads.values()].filter(record => filter.notificationId.$in.includes(record.notificationId))
      },
    }
  },
  async updateOne(filter, update) {
    reads.set(filter.notificationId, update.$setOnInsert)
  },
}

databaseModule.getDatabase = async () => ({
  database: {
    collection(name) {
      if (name === 'users') return userCollection
      if (name === 'notifications') return notificationCollection
      if (name === 'notification_reads') return notificationReadCollection
      if (name === 'exams') return examCollection
      throw new Error(`Unexpected collection: ${name}`)
    },
  },
})
const {
  createStudentNotification,
  sendStudentPushNotifications,
  validatePushEndpoint,
  validatePushSubscription,
} = require('../api/_lib/notifications.cjs')
const courseContentHandler = require('../api/course-content.js')
let studentCookie

before(() => {
  process.env.ADMIN_SESSION_SECRET = 'notification-test-secret-that-is-long-enough'
  delete process.env.VAPID_PUBLIC_KEY
  delete process.env.VAPID_PRIVATE_KEY
  delete process.env.VAPID_SUBJECT
  studentCookie = auth.createUserSessionCookie(student).split(';')[0]
})

after(() => {
  databaseModule.getDatabase = originalGetDatabase
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

async function callApi({ body, method = 'GET', cookie = studentCookie, operation = 'notifications' } = {}) {
  const req = {
    method,
    url: `/api/course-content?action=notifications&operation=${operation}`,
    headers: { host: 'science.test', origin: 'https://science.test', cookie },
    body,
  }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await courseContentHandler(req, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

test('student notification records keep the publication target and expiry', () => {
  const now = Date.now()
  const notification = createStudentNotification({
    type: 'course-content',
    title: '  Gravity practice  ',
    body: 'New MCQ practice is available.',
    section: 'question-bank',
    subjectId: 'science1',
  })

  assert.equal(notification.title, 'Gravity practice')
  assert.equal(notification.section, 'question-bank')
  assert.equal(notification.subjectId, 'science1')
  assert.ok(notification.expiresAt.getTime() > now)
  assert.equal(notification.expiresAt.getTime() - notification.createdAt.getTime(), 90 * 24 * 60 * 60 * 1000)
})

test('browser push subscriptions accept known HTTPS push services only', () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/subscription-token'
  assert.equal(validatePushEndpoint(endpoint), endpoint)
  assert.throws(() => validatePushEndpoint('http://fcm.googleapis.com/fcm/send/token'), { status: 400 })
  assert.throws(() => validatePushEndpoint('https://127.0.0.1/internal'), { status: 400 })
  assert.throws(() => validatePushEndpoint('https://attacker.example/push'), { status: 400 })
})

test('browser push subscription keys are validated before storage', () => {
  const subscription = {
    endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/subscription-token',
    keys: { p256dh: 'B'.repeat(86), auth: 'A'.repeat(22) },
  }
  assert.deepEqual(validatePushSubscription(subscription), subscription)
  assert.throws(() => validatePushSubscription({
    ...subscription,
    keys: { ...subscription.keys, auth: 'not valid!' },
  }), { status: 400 })
})

test('students can read and mark in-app notifications as read', async () => {
  reads.clear()
  const listed = await callApi()
  assert.equal(listed.status, 200, JSON.stringify(listed.body))
  assert.equal(listed.body.notifications[0].read, false)

  const marked = await callApi({ method: 'POST', body: { notificationIds: ['notice-1'] } })
  assert.equal(marked.status, 200)
  const listedAgain = await callApi()
  assert.equal(listedAgain.body.notifications[0].read, true)
})

test('browser push key endpoint reports when VAPID is not configured', async () => {
  const result = await callApi({ operation: 'key' })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.equal(result.body.enabled, false)
  assert.equal(result.body.publicKey, null)
})

test('push subscription lookup failures are reported without failing publication', async () => {
  process.env.VAPID_PUBLIC_KEY = 'configured-public-key'
  process.env.VAPID_PRIVATE_KEY = 'configured-private-key'
  process.env.VAPID_SUBJECT = 'mailto:admin@example.test'
  const result = await sendStudentPushNotifications({
    collection() {
      return { find() { throw new Error('database unavailable') } }
    },
  }, records[0])

  assert.equal(result.configured, true)
  assert.equal(result.failed, 1)
  assert.equal(result.error, 'Could not load browser push subscriptions.')
})
