const { after, before, beforeEach, test } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../api/_lib/auth.cjs')
const databaseModule = require('../api/_lib/database.cjs')

const originalGetDatabase = databaseModule.getDatabase
const originalSecret = process.env.ADMIN_SESSION_SECRET
const cookies = {}
const users = new Map([
  ['student-1', { _id: 'student-1', name: 'Student One', role: 'student', status: 'active', sessionVersion: 0 }],
  ['student-2', { _id: 'student-2', name: 'Student Two', role: 'student', status: 'active', sessionVersion: 0 }],
  ['teacher-1', { _id: 'teacher-1', name: 'Teacher One', role: 'teacher', status: 'active', sessionVersion: 0 }],
])
const records = new Map()
const usersCollection = {
  async findOne(filter) {
    const user = users.get(filter._id)
    if (!user || (filter.status && user.status !== filter.status) ||
      (filter.role && user.role !== filter.role)) return null
    return user
  },
}
const progressCollection = {
  async findOne(filter) {
    const record = records.get(filter._id)
    return record && (!filter.sharing || record.sharing) ? record : null
  },
  find(filter) {
    return {
      async toArray() {
        return [...records.values()].filter(record => record.sharing === filter.sharing)
      },
    }
  },
  async updateOne(filter, update) {
    records.set(filter._id, { _id: filter._id, ...update.$set })
  },
  async deleteOne(filter) {
    const deletedCount = records.delete(filter._id) ? 1 : 0
    return { deletedCount }
  },
}

databaseModule.getDatabase = async () => ({
  database: {
    collection(name) {
      if (name === 'users') return usersCollection
      if (name === 'learning_progress') return progressCollection
      throw new Error(`Unexpected collection: ${name}`)
    },
  },
})
const handler = require('../api/course-content.js')

before(() => {
  process.env.ADMIN_SESSION_SECRET = 'progress-sharing-test-secret-long-enough'
  for (const [id, user] of users) {
    cookies[id] = auth.createUserSessionCookie(user).split(';')[0]
  }
})

after(() => {
  databaseModule.getDatabase = originalGetDatabase
  if (originalSecret === undefined) delete process.env.ADMIN_SESSION_SECRET
  else process.env.ADMIN_SESSION_SECRET = originalSecret
})

async function callApi({ method = 'GET', user = 'student-1', body, origin = 'https://science.test' } = {}) {
  const headers = { host: 'science.test', cookie: cookies[user] }
  if (origin) headers.origin = origin
  const req = { method, url: '/api/course-content?action=progress', headers, body }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await handler(req, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

beforeEach(() => records.clear())

test('student can opt in and save only validated learning progress', async () => {
  const result = await callApi({
    method: 'PUT',
    body: {
      sharing: true,
      progress: { gravitation: true },
      quizHistory: {
        gravitation: {
          attempts: [{ score: 4, total: 5, at: '2026-12-27T12:00:00.000Z' }],
        },
      },
    },
  })

  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { sharing: true })
  assert.equal(records.get('student-1').progress.gravitation, true)
  assert.equal(records.get('student-1').quizHistory.gravitation.bestScore, 4)
})

test('teachers can see only students who opted in and no student email', async () => {
  records.set('student-1', { _id: 'student-1', sharing: true, progress: { gravitation: true }, quizHistory: {} })
  records.set('student-2', { _id: 'student-2', sharing: false, progress: {}, quizHistory: {} })

  const result = await callApi({ user: 'teacher-1' })

  assert.equal(result.status, 200)
  assert.deepEqual(result.body.students.map(student => student.name), ['Student One'])
  assert.equal('email' in result.body.students[0], false)
})

test('student can revoke sharing and remove teacher-visible progress', async () => {
  records.set('student-1', { _id: 'student-1', sharing: true, progress: {}, quizHistory: {} })
  const result = await callApi({ method: 'PUT', body: { sharing: false } })
  const teacherView = await callApi({ user: 'teacher-1' })

  assert.equal(result.status, 200)
  assert.equal(records.has('student-1'), false)
  assert.deepEqual(teacherView.body.students, [])
})

test('progress sharing rejects invalid data, non-student writes, and cross-origin updates', async () => {
  const invalid = await callApi({
    method: 'PUT',
    body: { sharing: true, progress: { gravitation: 'done' }, quizHistory: {} },
  })
  const teacherWrite = await callApi({
    method: 'PUT',
    user: 'teacher-1',
    body: { sharing: true, progress: {}, quizHistory: {} },
  })
  const crossOrigin = await callApi({
    method: 'PUT',
    origin: 'https://attacker.test',
    body: { sharing: true, progress: {}, quizHistory: {} },
  })

  assert.equal(invalid.status, 400)
  assert.equal(teacherWrite.status, 403)
  assert.equal(crossOrigin.status, 403)
  assert.equal(records.size, 0)
})
