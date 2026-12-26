const { randomUUID } = require('node:crypto')
const subjects = require('../../../src/subjects.json')
const { requireAccount } = require('../auth.cjs')
const { getDatabase } = require('../database.cjs')
const { getAvailableSubjectIds, getQuestionPool, selectRandomQuestions, validQuestion } = require('../exam-banks.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, sendJson } = require('../http.cjs')
const { validateSubjectId } = require('../course-content.cjs')
const { isConfigured } = require('../google-drive.cjs')
const { createStudentNotification, publishDueExamNotifications, sendStudentPushNotifications } = require('../notifications.cjs')

const MAX_EXAM_QUESTIONS = 100
const MAX_TIME_SECONDS = 3600

function requestUrl(req) {
  return new URL(req.url, 'http://localhost')
}

function publicExam(exam, includeQuestions = true) {
  return {
    id: String(exam._id),
    title: exam.title,
    subjectId: exam.subjectId,
    subjectName: exam.subjectName,
    questionCount: exam.questions.length,
    questions: includeQuestions
      ? exam.questions.map(({ correctIndex, ...question }) => question)
      : [],
    timerMode: exam.timerMode,
    questionTimeSeconds: exam.questionTimeSeconds || null,
    totalTimeLimitSeconds: exam.totalTimeLimitSeconds || null,
    startsAt: exam.startsAt || null,
    createdByName: exam.createdByName,
    createdAt: exam.createdAt,
  }
}

function publicAttempt(attempt, exam, account, recordings = []) {
  const result = {
    id: String(attempt._id),
    examId: String(attempt.examId),
    title: exam?.title || 'Removed exam',
    subjectId: exam?.subjectId || attempt.subjectId,
    subjectName: exam?.subjectName || attempt.subjectName,
    score: attempt.score,
    total: attempt.total,
    startedAt: attempt.startedAt,
    submittedAt: attempt.submittedAt,
    timedOut: Boolean(attempt.timedOut),
  }
  if (account.role !== 'student') {
    result.studentName = attempt.studentName
    result.recordings = recordings.map(recording => ({
      camera: recording.camera,
      fileName: recording.fileName,
      expiresAt: recording.expiresAt,
      driveUrl: `https://drive.google.com/file/d/${encodeURIComponent(recording.driveFileId)}/view`,
    }))
  }
  if (exam) {
    const answers = new Map((attempt.answers || []).map(answer => [answer.questionId, answer.selectedIndex]))
    result.review = exam.questions.map(question => ({
      question: question.question,
      options: question.options,
      selectedIndex: answers.has(question.id) ? answers.get(question.id) : null,
      correctIndex: question.correctIndex,
      explanation: question.explanation,
    }))
  }
  return result
}

async function getExamDashboard(req, res, database) {
  const account = await requireAccount(req, res, database, ['student', 'teacher', 'admin'])
  if (!account) return
  await publishDueExamNotifications(database)
  const examFilter = account.role === 'teacher' ? { createdById: account.id } : { published: true }
  const exams = await database.collection('exams')
    .find(examFilter)
    .sort({ createdAt: -1 })
    .toArray()
  const attempts = await database.collection('exam_attempts')
    .find(account.role === 'student'
      ? { studentId: account.id, status: 'submitted' }
      : {
        examId: { $in: exams.map(exam => exam._id) },
        status: 'submitted',
      })
    .sort({ submittedAt: -1 })
    .toArray()
  const examById = new Map(exams.map(exam => [String(exam._id), exam]))
  const recordings = attempts.length
    ? await database.collection('exam_recordings')
      .find({ attemptId: { $in: attempts.map(attempt => attempt._id) } })
      .toArray()
    : []
  const recordingsByAttempt = new Map()
  for (const recording of recordings) {
    const entries = recordingsByAttempt.get(String(recording.attemptId)) || []
    entries.push(recording)
    recordingsByAttempt.set(String(recording.attemptId), entries)
  }
  const results = attempts.map(attempt => publicAttempt(
    attempt,
    examById.get(String(attempt.examId)),
    account,
    recordingsByAttempt.get(String(attempt._id)) || [],
  ))
  const availableSubjectIds = new Set(await getAvailableSubjectIds(database))
  const now = new Date()
  sendJson(res, 200, {
    exams: exams.map(exam => publicExam(
      exam,
      account.role !== 'student' || !exam.startsAt || new Date(exam.startsAt) <= now,
    )),
    results,
    subjects: subjects
      .map(({ id, name }) => ({ id, name, hasQuestions: availableSubjectIds.has(id) })),
    recordingConfigured: isConfigured('GOOGLE_DRIVE_RECORDINGS_ROOT_FOLDER_ID'),
  })
}

function getCustomQuestions(value) {
  if (value === undefined || value === '') return null
  if (typeof value !== 'string') throw new HttpError(400, 'Custom questions must be supplied as JSON text.')
  if (!value.trim()) return null

  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new HttpError(400, 'Custom questions must be valid JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.questions)) {
    throw new HttpError(400, 'Custom question JSON must contain a questions array.')
  }
  if (parsed.questions.length < 1 || parsed.questions.length > MAX_EXAM_QUESTIONS) {
    throw new HttpError(400, `Custom question JSON must contain between 1 and ${MAX_EXAM_QUESTIONS} questions.`)
  }
  const invalidIndex = parsed.questions.findIndex(question => !validQuestion(question))
  if (invalidIndex !== -1) {
    throw new HttpError(400, `Question ${invalidIndex + 1} in the JSON is invalid. Each question needs text, 2–8 options, and a valid correctIndex.`)
  }
  return parsed.questions
}

async function createExam(req, res, database, account, client) {
  const body = await readJson(req, 256 * 1024)
  const subjectId = typeof body.subjectId === 'string' ? body.subjectId : ''
  validateSubjectId(subjectId)
  const subject = subjects.find(item => item.id === subjectId)
  const title = typeof body.title === 'string' && body.title.trim()
    ? body.title.trim()
    : `${subject.name} test`
  if (title.length > 160) throw new HttpError(400, 'Test title must be 160 characters or fewer.')
  const questionCount = body.questionCount === undefined ? 15 : body.questionCount
  if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > MAX_EXAM_QUESTIONS) {
    throw new HttpError(400, `Choose between 1 and ${MAX_EXAM_QUESTIONS} questions.`)
  }
  const timerMode = body.timerMode || 'per-question'
  if (!['per-question', 'total-test', 'none'].includes(timerMode)) {
    throw new HttpError(400, 'Choose a valid exam timer mode.')
  }
  const timeLimit = body.timeLimitSeconds === undefined ? 60 : body.timeLimitSeconds
  if (timerMode !== 'none' && (!Number.isInteger(timeLimit) || timeLimit < 1 || timeLimit > MAX_TIME_SECONDS)) {
    throw new HttpError(400, `Time limits must be between 1 and ${MAX_TIME_SECONDS} seconds.`)
  }
  let startsAt = null
  if (body.startsAt !== undefined && body.startsAt !== null && body.startsAt !== '') {
    if (typeof body.startsAt !== 'string' || Number.isNaN(Date.parse(body.startsAt))) {
      throw new HttpError(400, 'Choose a valid exam start date and time.')
    }
    startsAt = new Date(body.startsAt)
    if (startsAt <= new Date()) throw new HttpError(400, 'The exam start date and time must be in the future.')
  }

  const customQuestions = getCustomQuestions(body.questionsJson)
  const questionPool = customQuestions || await getQuestionPool(database, subjectId)
  if (!questionPool.length) {
    throw new HttpError(409, `No questions are available for ${subject.name}. Paste valid custom question JSON or publish question-bank content first.`)
  }
  const now = new Date()
  const exam = {
    _id: randomUUID(),
    title,
    subjectId,
    subjectName: subject.name,
    questions: selectRandomQuestions(questionPool, Math.min(questionCount, questionPool.length))
      .map(question => ({ ...question, id: randomUUID() })),
    timerMode,
    ...(timerMode === 'per-question' ? { questionTimeSeconds: timeLimit } : {}),
    ...(timerMode === 'total-test' ? { totalTimeLimitSeconds: timeLimit } : {}),
    ...(startsAt ? { startsAt } : {}),
    createdById: account.id,
    createdByName: account.name,
    published: true,
    createdAt: now,
    updatedAt: now,
  }
  const notification = createStudentNotification({
    type: 'exam',
    title: startsAt ? `Upcoming test: ${title}` : `New test available: ${title}`,
    body: startsAt
      ? `${subject.name} test opens ${startsAt.toISOString()} (UTC). It will become available automatically.`
      : `${subject.name} test is available now. Open Test to begin.`,
    section: 'tests',
  })
  const session = client.startSession()
  try {
    await session.withTransaction(async () => {
      await database.collection('exams').insertOne(exam, { session })
      await database.collection('notifications').insertOne(notification, { session })
    })
  } finally {
    await session.endSession()
  }
  const push = await sendStudentPushNotifications(database, notification)
  sendJson(res, 201, {
    exam: publicExam(exam),
    notificationDelivery: { inApp: true, push },
  })
}

async function startAttempt(req, res, database, account) {
  const body = await readJson(req, 16 * 1024)
  if (typeof body.examId !== 'string' || body.examId.length > 64) {
    throw new HttpError(400, 'Choose a valid test.')
  }
  if (body.videoConsent !== undefined && typeof body.videoConsent !== 'boolean') {
    throw new HttpError(400, 'Video consent must be confirmed explicitly.')
  }
  const exam = await database.collection('exams').findOne({ _id: body.examId, published: true })
  if (!exam) throw new HttpError(404, 'This test is no longer available.')
  if (exam.startsAt && new Date(exam.startsAt) > new Date()) {
    throw new HttpError(409, `This test opens ${new Date(exam.startsAt).toISOString()} (UTC).`)
  }
  const attempt = {
    _id: randomUUID(),
    examId: exam._id,
    subjectId: exam.subjectId,
    subjectName: exam.subjectName,
    studentId: account.id,
    studentName: account.name,
    videoConsent: body.videoConsent === true,
    startedAt: new Date(),
    status: 'in-progress',
  }
  await database.collection('exam_attempts').insertOne(attempt)
  sendJson(res, 201, { attemptId: attempt._id, startedAt: attempt.startedAt })
}

async function submitAttempt(req, res, database, account) {
  const body = await readJson(req, 128 * 1024)
  if (typeof body.attemptId !== 'string' || body.attemptId.length > 64 || !Array.isArray(body.answers)) {
    throw new HttpError(400, 'A valid test attempt and answer list are required.')
  }
  const attempts = database.collection('exam_attempts')
  const attempt = await attempts.findOne({
    _id: body.attemptId,
    studentId: account.id,
    status: 'in-progress',
  })
  if (!attempt) throw new HttpError(404, 'The test attempt is no longer active.')
  const exam = await database.collection('exams').findOne({ _id: attempt.examId, published: true })
  if (!exam) throw new HttpError(404, 'The test is no longer available.')

  const answersByQuestion = new Map()
  for (const answer of body.answers) {
    if (!answer || typeof answer.questionId !== 'string' || !Number.isInteger(answer.selectedIndex) ||
      answersByQuestion.has(answer.questionId)) {
      throw new HttpError(400, 'The submitted answers are invalid.')
    }
    answersByQuestion.set(answer.questionId, answer.selectedIndex)
  }
  const questionIds = new Set(exam.questions.map(question => question.id))
  if ([...answersByQuestion.keys()].some(questionId => !questionIds.has(questionId))) {
    throw new HttpError(400, 'The submitted answers do not match this test.')
  }
  for (const [questionId, selectedIndex] of answersByQuestion) {
    const question = exam.questions.find(item => item.id === questionId)
    if (selectedIndex < 0 || selectedIndex >= question.options.length) {
      throw new HttpError(400, 'An answer option is outside the available choices.')
    }
  }

  const submittedAt = new Date()
  const timeLimitSeconds = exam.timerMode === 'total-test' ? exam.totalTimeLimitSeconds : null
  const timedOut = Number.isInteger(timeLimitSeconds) &&
    submittedAt.getTime() - new Date(attempt.startedAt).getTime() > timeLimitSeconds * 1000 + 15_000
  const score = timedOut ? 0 : exam.questions.reduce(
    (total, question) => total + Number(answersByQuestion.get(question.id) === question.correctIndex),
    0,
  )
  const result = await attempts.updateOne(
    { _id: attempt._id, studentId: account.id, status: 'in-progress' },
    {
      $set: {
        answers: [...answersByQuestion].map(([questionId, selectedIndex]) => ({ questionId, selectedIndex })),
        score,
        total: exam.questions.length,
        submittedAt,
        timedOut,
        status: 'submitted',
      },
    },
  )
  if (result.matchedCount !== 1) throw new HttpError(409, 'This test attempt was already submitted.')
  const savedAttempt = {
    ...attempt,
    answers: [...answersByQuestion].map(([questionId, selectedIndex]) => ({ questionId, selectedIndex })),
    score,
    total: exam.questions.length,
    submittedAt,
    timedOut,
    status: 'submitted',
  }
  sendJson(res, 200, {
    result: publicAttempt(savedAttempt, exam, account),
  })
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const { database } = await getDatabase()
      await getExamDashboard(req, res, database)
      return
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      sendJson(res, 405, { error: 'Method not allowed.' })
      return
    }
    assertSameOrigin(req)
    const { client, database } = await getDatabase()
    const operation = requestUrl(req).searchParams.get('operation')
    if (operation === 'create') {
      const account = await requireAccount(req, res, database, ['teacher', 'admin'])
      if (!account) return
      await createExam(req, res, database, account, client)
      return
    }
    if (operation === 'start') {
      const account = await requireAccount(req, res, database, ['student'])
      if (!account) return
      await startAttempt(req, res, database, account)
      return
    }
    if (operation === 'submit') {
      const account = await requireAccount(req, res, database, ['student'])
      if (!account) return
      await submitAttempt(req, res, database, account)
      return
    }
    throw new HttpError(400, 'Choose a valid exam operation.')
  } catch (error) {
    handleError(res, error)
  }
}

module.exports.publicExam = publicExam
module.exports.publicAttempt = publicAttempt
