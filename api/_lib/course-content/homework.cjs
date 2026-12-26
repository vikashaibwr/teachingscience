const { randomUUID } = require('node:crypto')
const { getDatabase } = require('../database.cjs')
const { requireAccount } = require('../auth.cjs')
const { deleteFile, findOrCreateFolder, isConfigured, requiredEnvironment, uploadFile } = require('../google-drive.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, sendJson } = require('../http.cjs')

const MAX_IMAGE_SIZE = 3 * 1024 * 1024
const DOCUMENT_TYPES = new Set(['Homework', 'Assignment', 'Project', 'Other'])
const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}
const dailySubmissionLimit = 20
const dailyWindowMs = 24 * 60 * 60 * 1000

function safeFilePart(value) {
  return value
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'Student'
}

function decodeImage(contentType, encodedData) {
  if (!Object.hasOwn(EXTENSIONS, contentType) || typeof encodedData !== 'string' ||
    encodedData.length > Math.ceil(MAX_IMAGE_SIZE * 4 / 3) + 8 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedData)) {
    throw new HttpError(400, 'Upload a JPEG, PNG, or WebP image up to 3 MB.')
  }
  const data = Buffer.from(encodedData, 'base64')
  if (!data.length || data.length > MAX_IMAGE_SIZE || data.toString('base64') !== encodedData) {
    throw new HttpError(413, 'The homework image must be 3 MB or smaller.')
  }
  const validSignature = contentType === 'image/jpeg'
    ? data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
    : contentType === 'image/png'
      ? data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' &&
        data.toString('ascii', 8, 12) === 'WEBP'
  if (!validSignature) throw new HttpError(400, 'The image data does not match its file type.')
  return data
}

function publicSubmission(submission, includeDriveLink) {
  return {
    id: String(submission._id),
    studentName: submission.studentName,
    documentType: submission.documentType,
    fileName: submission.fileName,
    submittedAt: submission.createdAt,
    ...(includeDriveLink
      ? { driveUrl: `https://drive.google.com/file/d/${encodeURIComponent(submission.driveFileId)}/view` }
      : {}),
  }
}

async function listSubmissions(req, res, database) {
  const account = await requireAccount(req, res, database, ['student', 'teacher', 'admin'])
  if (!account) return
  const filter = account.role === 'student' ? { studentId: account.id } : {}
  const submissions = await database.collection('homework_submissions')
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray()
  sendJson(res, 200, {
    submissions: submissions.map(submission => publicSubmission(submission, account.role !== 'student')),
    driveConfigured: isConfigured('GOOGLE_DRIVE_HOMEWORK_ROOT_FOLDER_ID'),
  })
}

async function submitHomework(req, res, database, account) {
  const body = await readJson(req, 4_300_000)
  const studentName = typeof body.studentName === 'string' ? body.studentName.trim() : ''
  if (!studentName || studentName.length > 100) {
    throw new HttpError(400, 'Enter a student name between 1 and 100 characters.')
  }
  if (!DOCUMENT_TYPES.has(body.documentType)) throw new HttpError(400, 'Choose a valid document type.')
  const data = decodeImage(body.contentType, body.data)

  const recentCount = await database.collection('homework_submissions').countDocuments({
    studentId: account.id,
    createdAt: { $gte: new Date(Date.now() - dailyWindowMs) },
  })
  if (recentCount >= dailySubmissionLimit) {
    throw new HttpError(429, 'The daily homework image upload limit has been reached.')
  }

  const parentFolderId = requiredEnvironment('GOOGLE_DRIVE_HOMEWORK_ROOT_FOLDER_ID')
  const folderId = await findOrCreateFolder(body.documentType, parentFolderId)
  const extension = EXTENSIONS[body.contentType]
  const createdAt = new Date()
  const fileName = `${safeFilePart(studentName)}_${createdAt.toISOString().replace(/[:.]/g, '-')}_${randomUUID().slice(0, 8)}.${extension}`
  const driveFile = await uploadFile({
    name: fileName,
    mimeType: body.contentType,
    data,
    parentId: folderId,
  })
  const submission = {
    _id: randomUUID(),
    studentId: account.id,
    studentName,
    documentType: body.documentType,
    fileName: driveFile.name,
    driveFileId: driveFile.id,
    createdAt,
  }
  try {
    await database.collection('homework_submissions').insertOne(submission)
  } catch (error) {
    try {
      await deleteFile(driveFile.id)
    } catch (cleanupError) {
      console.error('Could not remove a Drive homework file after its submission metadata could not be saved.', cleanupError?.name)
    }
    throw error
  }
  sendJson(res, 201, { submission: publicSubmission(submission, false) })
}

module.exports = async function handler(req, res) {
  try {
    const { database } = await getDatabase()
    if (req.method === 'GET') {
      await listSubmissions(req, res, database)
      return
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      sendJson(res, 405, { error: 'Method not allowed.' })
      return
    }
    assertSameOrigin(req)
    const account = await requireAccount(req, res, database, ['student'])
    if (!account) return
    await submitHomework(req, res, database, account)
  } catch (error) {
    handleError(res, error)
  }
}

module.exports.DOCUMENT_TYPES = [...DOCUMENT_TYPES]
module.exports.MAX_IMAGE_SIZE = MAX_IMAGE_SIZE
module.exports.decodeImage = decodeImage
