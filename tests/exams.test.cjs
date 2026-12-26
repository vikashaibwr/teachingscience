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
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: process.env.VAPID_SUBJECT,
}
const collections = {
  users: [],
  content_items: [],
  exams: [],
  exam_attempts: [],
  exam_recordings: [],
  notifications: [],
  push_subscriptions: [],
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = document[key]
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$in' in expected) return expected.$in.includes(actual)
      if ('$lte' in expected) return actual <= expected.$lte
      if ('$exists' in expected) return expected.$exists ? actual !== undefined : actual === undefined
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

const client = {
  startSession() {
    return {
      async withTransaction(callback) { return callback() },
      async endSession() {},
    }
  },
}
databaseModule.getDatabase = async () => ({ client, database })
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
  delete process.env.VAPID_PUBLIC_KEY
  delete process.env.VAPID_PRIVATE_KEY
  delete process.env.VAPID_SUBJECT
  collections.users.push(teacher, student, otherStudent)
  teacherCookie = auth.createUserSessionCookie(teacher).split(';')[0]
  studentCookie = auth.createUserSessionCookie(student).split(';')[0]
  otherStudentCookie = auth.createUserSessionCookie(otherStudent).split(';')[0]
})

beforeEach(() => {
  collections.exams.length = 0
  collections.exam_attempts.length = 0
  collections.exam_recordings.length = 0
  collections.notifications.length = 0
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

test('all subjects are listed and custom JSON creates an exam without a saved question bank', async () => {
  const dashboard = await call({ cookie: teacherCookie })
  assert.deepEqual(
    dashboard.body.subjects.map(subject => subject.id),
    subjects.map(subject => subject.id),
  )

  const generated = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: {
      subjectId: 'civics',
      questionCount: 1,
      timerMode: 'none',
      questionsJson: JSON.stringify({
        questions: [{
          question: 'What is a constitution?',
          options: ['A set of fundamental laws', 'A weather report'],
          correctIndex: 0,
          explanation: 'It establishes fundamental rules and principles.',
        }],
      }),
    },
  })

  assert.equal(generated.status, 201)
  assert.equal(generated.body.exam.subjectId, 'civics')
  assert.equal(generated.body.exam.questionCount, 1)
  assert.equal(generated.body.exam.questions[0].question, 'What is a constitution?')
  assert.equal('correctIndex' in generated.body.exam.questions[0], false)
  assert.equal(collections.notifications.length, 1)
})

test('custom question JSON is validated before publishing', async () => {
  const malformedJson = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: { subjectId: 'civics', questionsJson: '{bad json' },
  })
  assert.equal(malformedJson.status, 400)
  assert.match(malformedJson.body.error, /valid JSON/)

  const invalidQuestion = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: {
      subjectId: 'civics',
      questionsJson: JSON.stringify({
        questions: [{ question: 'Question?', options: ['A', 'B'], correctIndex: 5 }],
      }),
    },
  })
  assert.equal(invalidQuestion.status, 400)
  assert.equal(collections.exams.length, 0)
})

test('scheduled exams notify staff and students and remain locked until their start time', async () => {
  const startsAt = new Date(Date.now() + 60_000)
  const generated = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: {
      subjectId: 'english',
      questionCount: 1,
      timerMode: 'none',
      startsAt: startsAt.toISOString(),
    },
  })
  assert.equal(generated.status, 201)
  assert.equal(generated.body.exam.startsAt, startsAt.toISOString())
  assert.match(collections.notifications[0].body, /opens .* \(UTC\)/)

  const studentDashboard = await call({ cookie: studentCookie })
  const scheduledExam = studentDashboard.body.exams[0]
  assert.equal(scheduledExam.questions.length, 0)

  const started = await call({
    method: 'POST',
    operation: 'start',
    cookie: studentCookie,
    body: { examId: scheduledExam.id },
  })
  assert.equal(started.status, 409)
})

test('opening a scheduled exam releases its questions and sends one start notification', async () => {
  const created = await call({
    method: 'POST',
    operation: 'create',
    cookie: teacherCookie,
    body: {
      subjectId: 'english',
      questionCount: 1,
      timerMode: 'none',
      startsAt: new Date(Date.now() + 60_000).toISOString(),
    },
  })
  const exam = collections.exams[0]
  exam.startsAt = new Date(Date.now() - 1_000)

  const firstDashboard = await call({ cookie: studentCookie })
  assert.equal(firstDashboard.body.exams[0].questions.length, 1)
  assert.ok(exam.startNotificationSentAt)

  await call({ cookie: teacherCookie })
  const startNotifications = collections.notifications.filter(notification => notification._id === `exam-start-${exam._id}`)
  assert.equal(startNotifications.length, 1)
  assert.match(startNotifications[0].title, /now open/)
  assert.equal(created.status, 201)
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
