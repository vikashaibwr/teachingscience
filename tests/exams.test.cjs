const { after, before, beforeEach, test } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../api/_lib/auth.cjs')
const databaseModule = require('../api/_lib/database.cjs')

const originalDatabase = databaseModule.getDatabase
const originalEnvironment = {
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
  GOOGLE_SERVICE_ACCOUNT_EMAIL: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
  GOOGLE_DRIVE_RECORDINGS_ROOT_FOLDER_ID: process.env.GOOGLE_DRIVE_RECORDINGS_ROOT_FOLDER_ID,
}
const collections = {
  users: [],
  content_items: [],
  exams: [],
  exam_attempts: [],
  exam_recordings: [],
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = document[key]
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$in' in expected) return expected.$in.includes(actual)
      if ('$lte' in expected) return actual <= expected.$lte
      return false
    }
    return actual === expected
  })
}

const database = {
  collection(name) {
    const documents = collections[name]
    if (!documents) throw new Error(`Unexpected collection: ${name}`)
    return {
      async findOne(filter) { return documents.find(document => matches(document, filter)) || null },
      async insertOne(document) { documents.push(document); return { insertedId: document._id } },
      async updateOne(filter, update) {
        const document = documents.find(item => matches(item, filter))
        if (!document) return { matchedCount: 0 }
        Object.assign(document, update.$set)
        return { matchedCount: 1 }
      },
      find(filter = {}) {
        let results = documents.filter(document => matches(document, filter))
        const cursor = {
          sort(specification) {
            const [[key, direction]] = Object.entries(specification)
            results = [...results].sort((left, right) => direction * (new Date(left[key]) - new Date(right[key])))
            return cursor
          },
          limit(count) {
            results = results.slice(0, count)
            return cursor
          },
          async toArray() { return results },
        }
        return cursor
      },
    }
  },
}

databaseModule.getDatabase = async () => ({ database })
const handler = require('../api/_lib/course-content/exams.cjs')
const subjects = require('../src/subjects.json')
const teacher = { _id: 'teacher-1', name: 'Teacher One', email: 'teacher@example.test', role: 'teacher', status: 'active', sessionVersion: 0 }
const student = { _id: 'student-1', name: 'Student One', email: 'student@example.test', role: 'student', status: 'active', sessionVersion: 0 }
const otherStudent = { _id: 'student-2', name: 'Student Two', email: 'other@example.test', role: 'student', status: 'active', sessionVersion: 0 }
let teacherCookie
let studentCookie
let otherStudentCookie

before(() => {
  process.env.ADMIN_SESSION_SECRET = 'exam-test-session-secret-with-more-than-32-bytes'
  collections.users.push(teacher, student, otherStudent)
  teacherCookie = auth.createUserSessionCookie(teacher).split(';')[0]
  studentCookie = auth.createUserSessionCookie(student).split(';')[0]
  otherStudentCookie = auth.createUserSessionCookie(otherStudent).split(';')[0]
})

beforeEach(() => {
  collections.exams.length = 0
  collections.exam_attempts.length = 0
  collections.exam_recordings.length = 0
  collections.content_items.length = 0
})

after(() => {
  databaseModule.getDatabase = originalDatabase
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

async function call({ method = 'GET', operation, body, cookie } = {}) {
  const req = {
    method,
    url: `/api/course-content?action=exams${operation ? `&operation=${operation}` : ''}`,
    headers: {
      host: 'science.test',
      origin: 'https://science.test',
      ...(cookie ? { cookie } : {}),
    },
    body,
  }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await handler(req, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

test('only signed-in staff can generate exams and student exam payloads omit answer keys', async () => {
  const anonymous = await call({ method: 'POST', operation: 'create', body: { subjectId: 'english' } })
  assert.equal(anonymous.status, 401)

  const forbidden = await call({
    method: 'POST',
    operation: 'create',
    cookie: studentCookie,
    body: { subjectId: 'english' },
  })
  assert.equal(forbidden.status, 403)

  const generated = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: {
      subjectId: 'english',
      questionCount: 1,
      timerMode: 'per-question',
      timeLimitSeconds: 60,
    },
  })
  assert.equal(generated.status, 201)
  assert.equal(generated.body.exam.questionCount, 1)
  assert.equal('correctIndex' in generated.body.exam.questions[0], false)

  const dashboard = await call({ cookie: studentCookie })
  assert.equal(dashboard.status, 200)
  assert.equal(dashboard.body.exams.length, 1)
  assert.equal('correctIndex' in dashboard.body.exams[0].questions[0], false)
  assert.ok(dashboard.body.subjects.some(subject => subject.id === 'english'))
})

test('exam scores are calculated on the server and result visibility follows account ownership', async () => {
  const created = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: { subjectId: 'english', questionCount: 1, timerMode: 'none' },
  })
  const exam = collections.exams[0]
  const studentDashboard = await call({ cookie: studentCookie })
  assert.equal(studentDashboard.body.exams[0].subjectId, 'english')

  const started = await call({
    method: 'POST',
    operation: 'start',
    cookie: studentCookie,
    body: { examId: created.body.exam.id, videoConsent: false },
  })
  assert.equal(started.status, 201)

  const submitted = await call({
    method: 'POST',
    operation: 'submit',
    cookie: studentCookie,
    body: {
      attemptId: started.body.attemptId,
      answers: [{ questionId: exam.questions[0].id, selectedIndex: exam.questions[0].correctIndex }],
    },
  })
  assert.equal(submitted.status, 200)
  assert.equal(submitted.body.result.score, 1)
  assert.equal(submitted.body.result.total, 1)

  const studentResults = await call({ cookie: studentCookie })
  assert.equal(studentResults.body.results.length, 1)
  assert.equal(studentResults.body.results[0].studentName, undefined)
  assert.equal(studentResults.body.results[0].review[0].selectedIndex, exam.questions[0].correctIndex)

  const otherStudentResults = await call({ cookie: otherStudentCookie })
  assert.equal(otherStudentResults.body.results.length, 0)

  const teacherResults = await call({ cookie: teacherCookie })
  assert.equal(teacherResults.body.results.length, 1)
  assert.equal(teacherResults.body.results[0].studentName, student.name)
})

test('exam generation rejects unsupported subjects and invalid timer limits', async () => {
  const missingSubject = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: { subjectId: 'not-a-subject' },
  })
  assert.equal(missingSubject.status, 400)

  const invalidTimer = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: {
      subjectId: 'english',
      questionCount: 1,
      timerMode: 'total-test',
      timeLimitSeconds: 3601,
    },
  })
  assert.equal(invalidTimer.status, 400)
  assert.ok(subjects.some(subject => subject.id === 'english'))
})

test('late total-test submissions are marked timed out and receive no score', async () => {
  const created = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: { subjectId: 'english', questionCount: 1, timerMode: 'total-test', timeLimitSeconds: 1 },
  })
  const exam = collections.exams[0]
  const started = await call({
    method: 'POST',
    operation: 'start',
    cookie: studentCookie,
    body: { examId: created.body.exam.id },
  })
  collections.exam_attempts[0].startedAt = new Date(Date.now() - 17_000)

  const submitted = await call({
    method: 'POST',
    operation: 'submit',
    cookie: studentCookie,
    body: {
      attemptId: started.body.attemptId,
      answers: [{ questionId: exam.questions[0].id, selectedIndex: exam.questions[0].correctIndex }],
    },
  })

  assert.equal(submitted.body.result.timedOut, true)
  assert.equal(submitted.body.result.score, 0)
})
