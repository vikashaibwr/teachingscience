const { getDatabase } = require('../database.cjs')
const { requireAccount } = require('../auth.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, sendJson } = require('../http.cjs')

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function normalizeProgress(value) {
  if (!isRecord(value) || Object.keys(value).length > 200) {
    throw new HttpError(400, 'Learning progress must be a valid chapter map.')
  }
  const progress = {}
  for (const [chapterId, completed] of Object.entries(value)) {
    if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(chapterId) || typeof completed !== 'boolean') {
      throw new HttpError(400, 'Learning progress contains an invalid chapter entry.')
    }
    if (completed) progress[chapterId] = true
  }
  return progress
}

function normalizeQuizHistory(value) {
  if (!isRecord(value) || Object.keys(value).length > 200) {
    throw new HttpError(400, 'Quiz history must be a valid chapter map.')
  }

  const history = {}
  for (const [chapterId, entry] of Object.entries(value)) {
    if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(chapterId) ||
      !isRecord(entry) || !Array.isArray(entry.attempts) || entry.attempts.length > 12) {
      throw new HttpError(400, 'Quiz history contains an invalid chapter entry.')
    }
    const attempts = entry.attempts.map(attempt => {
      if (!isRecord(attempt) || !Number.isInteger(attempt.score) ||
        !Number.isInteger(attempt.total) || attempt.total < 1 ||
        attempt.total > 300 || attempt.score < 0 || attempt.score > attempt.total ||
        typeof attempt.at !== 'string' || !Number.isFinite(Date.parse(attempt.at)) ||
        (attempt.dueAt !== undefined && (typeof attempt.dueAt !== 'string' || !Number.isFinite(Date.parse(attempt.dueAt))))) {
        throw new HttpError(400, 'Quiz history contains an invalid attempt.')
      }
      return {
        score: attempt.score,
        total: attempt.total,
        at: attempt.at,
        ...(attempt.dueAt ? { dueAt: attempt.dueAt } : {}),
      }
    })
    if (!attempts.length) continue
    const best = attempts.reduce((highest, attempt) =>
      attempt.score / attempt.total > highest.score / highest.total ? attempt : highest,
    )
    history[chapterId] = { attempts, bestScore: best.score, total: best.total }
  }
  return history
}

module.exports = async function handler(req, res) {
  if (!['GET', 'PUT'].includes(req.method)) {
    res.setHeader('Allow', 'GET, PUT')
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }

  try {
    if (req.method === 'PUT') assertSameOrigin(req)
    const { database } = await getDatabase()
    const account = await requireAccount(req, res, database, ['student', 'teacher', 'admin'])
    if (!account) return
    const progressCollection = database.collection('learning_progress')

    if (req.method === 'GET') {
      if (account.role === 'student') {
        const record = await progressCollection.findOne({ _id: account.id, sharing: true })
        sendJson(res, 200, { sharing: Boolean(record) })
        return
      }
      const records = await progressCollection.find({ sharing: true }).toArray()
      const students = await Promise.all(records.map(async record => {
        const student = await database.collection('users').findOne({
          _id: record._id,
          status: 'active',
          role: 'student',
        })
        if (!student) return null
        return {
          id: String(student._id),
          name: student.name,
          progress: record.progress,
          quizHistory: record.quizHistory,
          updatedAt: record.updatedAt,
        }
      }))
      sendJson(res, 200, { students: students.filter(Boolean) })
      return
    }

    if (account.role !== 'student') {
      throw new HttpError(403, 'Only students can change progress-sharing preferences.')
    }
    const body = await readJson(req, 256 * 1024)
    if (typeof body.sharing !== 'boolean') {
      throw new HttpError(400, 'Choose whether to share learning progress.')
    }
    if (!body.sharing) {
      await progressCollection.deleteOne({ _id: account.id })
      sendJson(res, 200, { sharing: false })
      return
    }

    const progress = normalizeProgress(body.progress)
    const quizHistory = normalizeQuizHistory(body.quizHistory)
    await progressCollection.updateOne(
      { _id: account.id },
      { $set: { sharing: true, progress, quizHistory, updatedAt: new Date() } },
      { upsert: true },
    )
    sendJson(res, 200, { sharing: true })
  } catch (error) {
    handleError(res, error)
  }
}
