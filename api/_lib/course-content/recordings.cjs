const { randomUUID, timingSafeEqual } = require('node:crypto')
const { requireAccount } = require('../auth.cjs')
const { getDatabase } = require('../database.cjs')
const { deleteFile, findOrCreateFolder, requiredEnvironment, uploadFile } = require('../google-drive.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, readRawBody, sendJson } = require('../http.cjs')
const { publishDueExamNotifications } = require('../notifications.cjs')

const CHUNK_SIZE = 1024 * 1024
const MAX_RECORDING_SIZE = 20 * 1024 * 1024
const RECORDING_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const UPLOAD_LIFETIME_MS = 2 * 60 * 60 * 1000

function requestUrl(req) {
  return new URL(req.url, 'http://localhost')
}

function safeFilePart(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'Student'
}

async function findUpload(database, uploadId, account) {
  if (!uploadId || uploadId.length > 64) throw new HttpError(400, 'Invalid recording upload session.')
  const upload = await database.collection('recording_upload_sessions').findOne({ _id: uploadId })
  if (!upload || upload.expiresAt < new Date()) throw new HttpError(404, 'Recording upload session expired.')
  if (upload.studentId !== account.id) throw new HttpError(403, 'This recording upload belongs to another account.')
  return upload
}

async function startUpload(req, res, database, account) {
  const body = await readJson(req, 16 * 1024)
  if (typeof body.attemptId !== 'string' || body.attemptId.length > 64 ||
    !['front', 'rear'].includes(body.camera) ||
    !['video/webm', 'video/mp4'].includes(body.contentType) ||
    !Number.isSafeInteger(body.fileSize) || body.fileSize < 1 || body.fileSize > MAX_RECORDING_SIZE) {
    throw new HttpError(400, 'Choose a supported camera recording under 20 MB.')
  }
  const attempt = await database.collection('exam_attempts').findOne({
    _id: body.attemptId,
    studentId: account.id,
    status: 'submitted',
    videoConsent: true,
  })
  if (!attempt) throw new HttpError(403, 'A submitted test with camera consent is required to upload a recording.')

  const uploadId = randomUUID()
  const now = new Date()
  await database.collection('recording_upload_sessions').insertOne({
    _id: uploadId,
    attemptId: attempt._id,
    examId: attempt.examId,
    studentId: account.id,
    camera: body.camera,
    contentType: body.contentType,
    fileSize: body.fileSize,
    expectedChunks: Math.ceil(body.fileSize / CHUNK_SIZE),
    createdAt: now,
    expiresAt: new Date(now.getTime() + UPLOAD_LIFETIME_MS),
  })
  sendJson(res, 201, { uploadId, chunkSize: CHUNK_SIZE })
}

async function saveChunk(req, res, database, url, account) {
  const uploadId = url.searchParams.get('uploadId')
  const index = Number(url.searchParams.get('index'))
  if (!Number.isInteger(index) || index < 0) throw new HttpError(400, 'Invalid recording chunk details.')
  const upload = await findUpload(database, uploadId, account)
  if (index >= upload.expectedChunks) throw new HttpError(400, 'Recording chunk index is outside this upload.')
  const expectedSize = index === upload.expectedChunks - 1
    ? upload.fileSize - index * CHUNK_SIZE
    : CHUNK_SIZE
  const data = await readRawBody(req, CHUNK_SIZE)
  if (data.length !== expectedSize) throw new HttpError(400, 'Recording chunk size did not match the expected size.')
  await database.collection('recording_upload_chunks').updateOne(
    { uploadId, index },
    { $set: { uploadId, index, data, expiresAt: upload.expiresAt } },
    { upsert: true },
  )
  sendJson(res, 200, { received: index })
}

async function completeUpload(req, res, database, account) {
  const body = await readJson(req, 16 * 1024)
  const upload = await findUpload(database, body.uploadId, account)
  const chunks = await database.collection('recording_upload_chunks')
    .find({ uploadId: upload._id })
    .sort({ index: 1 })
    .toArray()
  if (chunks.length !== upload.expectedChunks || chunks.some((chunk, index) => chunk.index !== index)) {
    throw new HttpError(400, 'Some recording chunks are missing. Please retry the upload.')
  }
  const data = Buffer.concat(
    chunks.map(chunk => Buffer.isBuffer(chunk.data) ? chunk.data : chunk.data.value(true)),
    upload.fileSize,
  )
  if (data.length !== upload.fileSize) throw new HttpError(400, 'Recording size did not match the expected size.')
  const rootFolderId = requiredEnvironment('GOOGLE_DRIVE_RECORDINGS_ROOT_FOLDER_ID')
  const exam = await database.collection('exams').findOne({ _id: upload.examId })
  const attempt = await database.collection('exam_attempts').findOne({ _id: upload.attemptId })
  if (!exam || !attempt) throw new HttpError(404, 'The related test or attempt was not found.')
  const subjectFolderId = await findOrCreateFolder(exam.subjectName, rootFolderId)
  const examFolderId = await findOrCreateFolder(exam.title, subjectFolderId)
  const extension = upload.contentType === 'video/mp4' ? 'mp4' : 'webm'
  const fileName = `${safeFilePart(attempt.studentName)}_${upload.attemptId}_${upload.camera}.${extension}`
  const driveFile = await uploadFile({
    name: fileName,
    mimeType: upload.contentType,
    data,
    parentId: examFolderId,
  })
  const createdAt = new Date()
  const recording = {
    _id: randomUUID(),
    attemptId: upload.attemptId,
    examId: upload.examId,
    studentId: account.id,
    studentName: attempt.studentName,
    camera: upload.camera,
    fileName: driveFile.name,
    driveFileId: driveFile.id,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + RECORDING_RETENTION_MS),
  }
  try {
    await database.collection('exam_recordings').insertOne(recording)
  } catch (error) {
    try {
      await deleteFile(driveFile.id)
    } catch (cleanupError) {
      console.error('Could not remove a Drive recording after its metadata could not be saved.', cleanupError?.name)
    }
    throw error
  }
  await database.collection('recording_upload_chunks').deleteMany({ uploadId: upload._id })
  await database.collection('recording_upload_sessions').deleteOne({ _id: upload._id })
  sendJson(res, 201, { uploaded: true, camera: recording.camera })
}

module.exports = async function handler(req, res) {
  try {
    const url = requestUrl(req)
    const operation = url.searchParams.get('operation')
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      sendJson(res, 405, { error: 'Method not allowed.' })
      return
    }
    assertSameOrigin(req)
    const { database } = await getDatabase()
    const account = await requireAccount(req, res, database, ['student'])
    if (!account) return
    if (operation === 'start') {
      await startUpload(req, res, database, account)
      return
    }
    if (operation === 'chunk') {
      await saveChunk(req, res, database, url, account)
      return
    }
    if (operation === 'complete') {
      await completeUpload(req, res, database, account)
      return
    }
    throw new HttpError(400, 'Choose a valid recording upload operation.')
  } catch (error) {
    handleError(res, error)
  }
}

function validCronSecret(req) {
  const expected = process.env.CRON_SECRET
  const authorization = req.headers.authorization || ''
  if (!expected || !authorization.startsWith('Bearer ')) return false
  const supplied = Buffer.from(authorization.slice(7))
  const expectedBuffer = Buffer.from(expected)
  return supplied.length === expectedBuffer.length && timingSafeEqual(supplied, expectedBuffer)
}

module.exports.cleanupExpired = async function cleanupExpired(req, res) {
  try {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      sendJson(res, 405, { error: 'Method not allowed.' })
      return
    }
    if (!validCronSecret(req)) {
      sendJson(res, 401, { error: 'Scheduled cleanup authorization failed.' })
      return
    }
    const { database } = await getDatabase()
    await publishDueExamNotifications(database)
    const expired = await database.collection('exam_recordings')
      .find({ expiresAt: { $lte: new Date() } })
      .toArray()
    let deleted = 0
    for (const recording of expired) {
      await deleteFile(recording.driveFileId)
      await database.collection('exam_recordings').deleteOne({ _id: recording._id })
      deleted += 1
    }
    sendJson(res, 200, { deleted })
  } catch (error) {
    handleError(res, error)
  }
}

module.exports.MAX_RECORDING_SIZE = MAX_RECORDING_SIZE
module.exports.RECORDING_RETENTION_MS = RECORDING_RETENTION_MS
