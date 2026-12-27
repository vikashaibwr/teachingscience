const { after, before, test } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../api/_lib/auth.cjs')
const databaseModule = require('../api/_lib/database.cjs')
const JSZip = require('jszip')
const { normalizeMcqPayload, validateMcqPayload, validateResourceKey } = require('../api/_lib/course-content.cjs')

const originalEnvironment = {
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: process.env.VAPID_SUBJECT,
}
const originalGetDatabase = databaseModule.getDatabase
const savedItems = []
const savedLessonPages = []
const savedNotifications = []
const savedUploadSessions = []
const accounts = new Map()
let nextAccount

const itemCollection = {
  async insertOne(item) {
    savedItems.push(item)
  },
  async findOne(filter) {
    return savedItems.find(item => Object.entries(filter).every(([key, value]) => item[key] === value)) || null
  },
  find(filter = {}) {
    return {
      sort() { return this },
      async toArray() {
        return savedItems.filter(item => Object.entries(filter).every(([key, value]) => item[key] === value))
      },
    }
  },
}
const lessonPageCollection = {
  find() {
    return {
      async toArray() { return savedLessonPages },
    }
  },
}
const notificationCollection = {
  async insertOne(notification) {
    savedNotifications.push(notification)
  },
}
const uploadSessionCollection = {
  async insertOne(session) {
    savedUploadSessions.push(session)
  },
  async findOne(filter) {
    return savedUploadSessions.find(session => Object.entries(filter).every(([key, value]) => session[key] === value)) || null
  },
}
const pushSubscriptionCollection = {
  find() {
    return { async toArray() { return [] } }
  },
}
const usersCollection = {
  async findOne(filter) {
    return accounts.get(filter._id) || null
  },
}

const client = {
  startSession() {
    return {
      async withTransaction(operation) { await operation() },
      async endSession() {},
    }
  },
}
databaseModule.getDatabase = async () => ({
  client,
  database: {
    collection(name) {
      if (name === 'users') return usersCollection
      if (name === 'content_items') return itemCollection
      if (name === 'learn_pages') return lessonPageCollection
      if (name === 'content_upload_sessions') return uploadSessionCollection
      if (name === 'notifications') return notificationCollection
      if (name === 'push_subscriptions') return pushSubscriptionCollection
      throw new Error(`Unexpected collection: ${name}`)
    },
  },
})
const handler = require('../api/course-content.js')
const uploadHandler = require('../api/_lib/course-content/upload.cjs')
const { validateDocx } = uploadHandler
let adminCookie

before(() => {
  process.env.ADMIN_USERNAME = 'course-admin'
  process.env.ADMIN_SESSION_SECRET = 'course-test-secret-that-is-long-enough'
  adminCookie = auth.createSessionCookie('course-admin').split(';')[0]
  delete process.env.VAPID_PUBLIC_KEY
  delete process.env.VAPID_PRIVATE_KEY
  delete process.env.VAPID_SUBJECT
})

after(() => {
  databaseModule.getDatabase = originalGetDatabase
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

async function callApi({ body, cookie, method = 'POST', url = '/api/course-content?action=items' } = {}) {
  const headers = { host: 'science.test', origin: 'https://science.test' }
  if (cookie) headers.cookie = cookie
  const req = { method, url, headers, body }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await handler(req, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

async function callUploadApi({ body, cookie, url = '/api/course-content?action=start' } = {}) {
  const headers = { host: 'science.test', origin: 'https://science.test' }
  if (cookie) headers.cookie = cookie
  const req = { method: 'POST', url, headers, body }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await uploadHandler(req, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

test('MCQ validation rejects incorrect answer indexes and empty question sets', () => {
  assert.throws(() => validateMcqPayload({ questions: [] }), /1 to 100 questions/)
  assert.throws(() => validateMcqPayload({
    questions: [{ question: 'Question?', options: ['A', 'B'], correctIndex: 2 }],
  }), /invalid correctIndex/)
})

test('MCQ normalization keeps only validated fields and trims answer text', () => {
  const normalized = normalizeMcqPayload({
    unrelated: 'discarded',
    questions: [{
      question: '  Question?  ',
      options: [' A ', ' B '],
      correctIndex: 1,
      explanation: ' Why. ',
      ignored: 'discarded',
    }],
  })
  assert.deepEqual(normalized, {
    questions: [{
      question: 'Question?',
      options: ['A', 'B'],
      correctIndex: 1,
      explanation: 'Why.',
    }],
  })
})

test('AI Teacher can load published course MCQs across subjects without a subject filter', async () => {
  savedItems.length = 0
  savedItems.push(
    {
      _id: 'science-question',
      title: 'Science practice',
      type: 'mcq',
      section: 'question-bank',
      subjectId: 'science1',
      payload: { questions: [{ question: 'What is gravity?', options: ['A force', 'A colour'], correctIndex: 0 }] },
      status: 'published',
      createdAt: new Date(),
    },
    {
      _id: 'hindi-question',
      title: 'Hindi practice',
      type: 'mcq',
      section: 'question-bank',
      subjectId: 'hindi',
      payload: { questions: [{ question: 'सूर्य का पर्यायवाची चुनिए।', options: ['रवि', 'पवन'], correctIndex: 0 }] },
      status: 'published',
      createdAt: new Date(),
    },
  )

  const allSubjects = await callApi({
    method: 'GET',
    url: '/api/course-content?action=items&section=all',
  })
  assert.equal(allSubjects.status, 200)
  assert.deepEqual(
    allSubjects.body.items.map(item => item.subjectId).sort(),
    ['hindi', 'science1'],
  )

  const oneSubject = await callApi({
    method: 'GET',
    url: '/api/course-content?action=items&section=all&subjectId=hindi',
  })
  assert.equal(oneSubject.status, 200)
  assert.equal(oneSubject.body.items.length, 1)
  assert.equal(oneSubject.body.items[0].subjectId, 'hindi')
})

test('teachers can publish validated MCQs and students cannot author content', async () => {
  savedItems.length = 0
  savedNotifications.length = 0
  accounts.clear()
  const teacher = { _id: 'teacher-1', name: 'Teacher', email: 'teacher@example.test', role: 'teacher', status: 'active', sessionVersion: 0 }
  accounts.set(teacher._id, teacher)
  const teacherCookie = auth.createUserSessionCookie(teacher).split(';')[0]
  const content = {
    title: 'Gravity practice',
    section: 'question-bank',
    subjectId: 'science1',
    type: 'mcq',
    payload: {
      questions: [{
        question: 'Which force attracts objects toward Earth?',
        options: ['Gravity', 'Friction'],
        correctIndex: 0,
        explanation: 'Gravity attracts masses.',
      }],
    },
  }
  const created = await callApi({ body: content, cookie: teacherCookie })
  assert.equal(created.status, 201)
  assert.equal(savedItems[0].status, 'published')
  assert.equal(created.body.item.payload.questions[0].correctIndex, 0)
  assert.equal(savedNotifications.length, 1)
  assert.equal(savedNotifications[0].section, 'question-bank')
  assert.match(savedNotifications[0].body, /Refresh offline resources/)
  assert.equal(created.body.notificationDelivery.inApp, true)
  assert.equal(created.body.notificationDelivery.push.configured, false)
  const teacherContext = await callApi({
    method: 'GET',
    url: '/api/course-content?action=items&section=all&subjectId=science1',
  })
  assert.equal(teacherContext.status, 200)
  assert.equal(teacherContext.body.items.length, 1)
  assert.equal(teacherContext.body.items[0].payload.questions[0].question, 'Which force attracts objects toward Earth?')

  const student = { ...teacher, _id: 'student-1', role: 'student' }
  accounts.set(student._id, student)
  const studentCookie = auth.createUserSessionCookie(student).split(';')[0]
  const forbidden = await callApi({ body: content, cookie: studentCookie })
  assert.equal(forbidden.status, 403)
  assert.equal(savedItems.length, 1)
})

test('DOCX uploads are limited to staff and Faster English placement is subject-specific', async () => {
  savedItems.length = 0
  savedUploadSessions.length = 0
  accounts.clear()
  const teacher = { _id: 'docx-teacher', name: 'Teacher', email: 'docx-teacher@example.test', role: 'teacher', status: 'active', sessionVersion: 0 }
  const student = { ...teacher, _id: 'docx-student', role: 'student' }
  accounts.set(teacher._id, teacher)
  accounts.set(student._id, student)
  const teacherCookie = auth.createUserSessionCookie(teacher).split(';')[0]
  const studentCookie = auth.createUserSessionCookie(student).split(';')[0]
  const upload = {
    title: 'Faster English',
    section: 'resources',
    subjectId: 'english',
    resourceKey: 'faster-english',
    fileName: 'faster.docx',
    fileSize: 512,
  }

  const created = await callUploadApi({ body: upload, cookie: teacherCookie })
  assert.equal(created.status, 200)
  assert.equal(savedUploadSessions[0].resourceKey, 'faster-english')

  const denied = await callUploadApi({ body: upload, cookie: studentCookie })
  assert.equal(denied.status, 403)
  assert.throws(() => validateResourceKey('faster-english', 'resources', 'science1'), /valid resource placement/)

  savedItems.push({
    _id: 'teachers-faster-document',
    type: 'docx',
    resourceKey: 'faster-english',
    authorId: teacher._id,
  })
  const ownerReplacement = await callUploadApi({ body: upload, cookie: teacherCookie })
  assert.equal(ownerReplacement.status, 200)
  assert.equal(savedUploadSessions.at(-1).replaceItemId, 'teachers-faster-document')

  savedItems.push({
    _id: 'another-teachers-docx',
    type: 'docx',
    authorId: 'different-teacher',
  })
  const deniedReplacement = await callUploadApi({
    body: { ...upload, replaceItemId: 'another-teachers-docx' },
    cookie: teacherCookie,
  })
  assert.equal(deniedReplacement.status, 403)

  const adminCookie = auth.createSessionCookie('course-admin').split(';')[0]
  const adminReplacement = await callUploadApi({
    body: {
      title: 'Science resource',
      section: 'resources',
      subjectId: 'science1',
      fileName: 'science.docx',
      fileSize: 512,
      replaceItemId: 'another-teachers-docx',
    },
    cookie: adminCookie,
  })
  assert.equal(adminReplacement.status, 200)
})

test('DOCX validation accepts a document package and rejects one missing its document body', async () => {
  const valid = new JSZip()
  valid.file('[Content_Types].xml', '<Types/>')
  valid.file('word/document.xml', '<w:document xmlns:w="urn:test"><w:body/></w:document>')
  await assert.doesNotReject(() => valid.generateAsync({ type: 'nodebuffer' }).then(validateDocx))

  const invalid = new JSZip()
  invalid.file('[Content_Types].xml', '<Types/>')
  await assert.rejects(() => invalid.generateAsync({ type: 'nodebuffer' }).then(validateDocx), /missing its document body/)
})

test('Faster English document lookup only returns the managed Faster English DOCX', async () => {
  savedItems.length = 0
  savedItems.push(
    {
      _id: 'managed-faster-docx',
      title: 'Faster English',
      type: 'docx',
      section: 'resources',
      subjectId: 'english',
      resourceKey: 'faster-english',
      status: 'published',
      fileId: 'file-id',
      createdAt: new Date(),
    },
    {
      _id: 'general-english-docx',
      title: 'Other English resource',
      type: 'docx',
      section: 'resources',
      subjectId: 'english',
      resourceKey: '',
      status: 'published',
      fileId: 'other-file-id',
      createdAt: new Date(),
    },
  )

  const result = await callApi({
    method: 'GET',
    url: '/api/course-content?action=items&section=resources&subjectId=english&resourceKey=faster-english',
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.body.items.map(item => item.id), ['managed-faster-docx'])
})

test('offline manifest includes published course resources across subjects without author controls', async () => {
  savedItems.length = 0
  savedLessonPages.length = 0
  savedLessonPages.push({
    chapterId: 'gravitation',
    pageIndex: 0,
    bookPage: 1,
    pdfPage: 11,
    title: 'Page 1',
    text: 'Published lesson text',
    pdfFileId: 'private-storage-id',
  })
  savedItems.push(
    {
      _id: 'offline-mcq',
      title: 'Hindi practice',
      type: 'mcq',
      section: 'question-bank',
      subjectId: 'hindi',
      payload: { questions: [{ question: 'Sample?', options: ['A', 'B'], correctIndex: 0 }] },
      status: 'published',
      updatedAt: new Date('2026-12-27T12:00:00Z'),
    },
    {
      _id: 'offline-pdf',
      title: 'Geography resource',
      type: 'pdf',
      section: 'resources',
      subjectId: 'geography',
      fileId: 'grid-file-id',
      fileName: 'geography.pdf',
      fileSize: 1024,
      status: 'published',
      updatedAt: new Date('2026-12-27T12:00:00Z'),
    },
    {
      _id: 'unpublished',
      title: 'Draft resource',
      type: 'mcq',
      section: 'question-bank',
      subjectId: 'history',
      status: 'draft',
    },
  )

  const result = await callApi({
    method: 'GET',
    url: '/api/course-content?action=offline',
    cookie: adminCookie,
  })

  assert.equal(result.status, 200)
  assert.ok(result.body.subjects.some(subject => subject.id === 'history'))
  assert.ok(result.body.sections.includes('question-bank'))
  assert.deepEqual(result.body.items.map(item => item.id), ['offline-mcq', 'offline-pdf'])
  assert.equal(result.body.items[1].fileSize, 1024)
  assert.match(result.body.items[1].fileUrl, /id=offline-pdf/)
  assert.equal('authorName' in result.body.items[1], false)
  assert.equal('canEdit' in result.body.items[1], false)
  assert.deepEqual(result.body.lessonPages, [{
    chapterId: 'gravitation',
    pageIndex: 0,
    bookPage: 1,
    pdfPage: 11,
    title: 'Page 1',
    text: 'Published lesson text',
  }])
})
