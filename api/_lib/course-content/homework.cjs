const { randomUUID } = require('node:crypto')
const { getDatabase } = require('../database.cjs')
const { requireAccount } = require('../auth.cjs')
const {
  deleteFile,
  findOrCreateFolder,
  getSharedDriveFolder,
  isConfigured,
  requiredEnvironment,
  uploadFile,
} = require('../google-drive.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, sendJson } = require('../http.cjs')

const MAX_IMAGE_SIZE = 3 * 1024 * 1024
const DEFAULT_DESTINATIONS = [
  { id: 'default-essay-writing', name: 'Essay Writing' },
  { id: 'default-letter-writing', name: 'Letter Writing' },
  { id: 'default-notes-study-material', name: 'Notes & Study Material' },
  { id: 'default-question-papers-practice-sets', name: 'Question Papers & Practice Sets' },
  { id: 'default-report-news-writing', name: 'Report & News Writing' },
  { id: 'default-speech-dialogue-writing', name: 'Speech & Dialogue Writing' },
  { id: 'default-story-writing-expansion-ideas', name: 'Story Writing & Expansion of Ideas' },
  { id: 'default-summary-writing', name: 'Summary Writing' },
]
const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}
const dailySubmissionLimit = 20
const dailyWindowMs = 24 * 60 * 60 * 1000

function parseFolderId(value) {
  if (typeof value !== 'string' || value.length > 2048) {
    throw new HttpError(400, 'Enter a valid Google Drive folder URL or folder ID.')
  }
  const input = value.trim()
  let folderId = input
  if (input.includes('://')) {
    let url
    try {
      url = new URL(input)
    } catch {
      throw new HttpError(400, 'Enter a valid Google Drive folder URL or folder ID.')
    }
    if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com') {
      throw new HttpError(400, 'Use an https://drive.google.com folder link.')
    }
    folderId = url.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1] ||
      url.searchParams.get('id') ||
      ''
  }
  if (folderId.length < 1 || folderId.length > 200 || !/^[A-Za-z0-9_-]+$/.test(folderId)) {
    throw new HttpError(400, 'The Google Drive folder link or ID is invalid.')
  }
  return folderId
}

function publicDestination(destination) {
  return {
    id: String(destination._id || destination.id),
    name: destination.name,
    isDefault: Boolean(destination.isDefault),
  }
}

async function getDestinations(database) {
  const customDestinations = await database.collection('homework_destinations')
    .find({})
    .sort({ createdAt: 1 })
    .toArray()
  return [
    ...DEFAULT_DESTINATIONS.map(destination => ({ ...destination, isDefault: true })),
    ...customDestinations,
  ].map(publicDestination)
}

async function addDestination(req, res, database, account) {
  const body = await readJson(req, 16 * 1024)
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 100) throw new HttpError(400, 'Enter a destination name up to 100 characters.')
  const nameKey = name.normalize('NFKC').toLowerCase()
  if (DEFAULT_DESTINATIONS.some(destination => destination.name.toLowerCase() === nameKey)) {
    throw new HttpError(409, 'That destination is already in the homework list.')
  }
  const folderId = parseFolderId(body.folderUrl)
  const existingName = await database.collection('homework_destinations').findOne({ nameKey })
  if (existingName) throw new HttpError(409, 'A homework destination with that name already exists.')
  const existingFolder = await database.collection('homework_destinations').findOne({ folderId })
  if (existingFolder) throw new HttpError(409, 'That Drive folder is already in the homework list.')
  await getSharedDriveFolder(folderId)

  const destination = {
    _id: randomUUID(),
    name,
    nameKey,
    folderId,
    createdById: account.id,
    createdAt: new Date(),
  }
  await database.collection('homework_destinations').insertOne(destination)
  sendJson(res, 201, { destination: publicDestination(destination) })
}

async function removeDestination(req, res, database) {
  const body = await readJson(req, 16 * 1024)
  if (typeof body.destinationId !== 'string' || body.destinationId.length > 64) {
    throw new HttpError(400, 'Choose a valid homework destination.')
  }
  const result = await database.collection('homework_destinations').deleteOne({ _id: body.destinationId })
  if (result.deletedCount !== 1) throw new HttpError(404, 'The custom homework destination was not found.')
  sendJson(res, 200, { success: true })
}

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
    destinations: await getDestinations(database),
    driveConfigured: isConfigured('GOOGLE_DRIVE_HOMEWORK_ROOT_FOLDER_ID'),
  })
}

async function submitHomework(req, res, database, account) {
  const body = await readJson(req, 4_300_000)
  const studentName = typeof body.studentName === 'string' ? body.studentName.trim() : ''
  if (!studentName || studentName.length > 100) {
    throw new HttpError(400, 'Enter a student name between 1 and 100 characters.')
  }
  if (typeof body.destinationId !== 'string' || body.destinationId.length > 64) {
    throw new HttpError(400, 'Choose a valid homework destination.')
  }
  const data = decodeImage(body.contentType, body.data)

  const recentCount = await database.collection('homework_submissions').countDocuments({
    studentId: account.id,
    createdAt: { $gte: new Date(Date.now() - dailyWindowMs) },
  })
  if (recentCount >= dailySubmissionLimit) {
    throw new HttpError(429, 'The daily homework image upload limit has been reached.')
  }

  const defaultDestination = DEFAULT_DESTINATIONS.find(destination => destination.id === body.destinationId)
  let destination
  if (defaultDestination) {
    const rootFolderId = requiredEnvironment('GOOGLE_DRIVE_HOMEWORK_ROOT_FOLDER_ID')
    destination = {
      name: defaultDestination.name,
      folderId: await findOrCreateFolder(defaultDestination.name, rootFolderId),
    }
  } else {
    const storedDestination = await database.collection('homework_destinations')
      .findOne({ _id: body.destinationId })
    if (!storedDestination) throw new HttpError(400, 'Choose a current homework destination.')
    destination = { name: storedDestination.name, folderId: storedDestination.folderId }
  }
  const extension = EXTENSIONS[body.contentType]
  const createdAt = new Date()
  const fileName = `${safeFilePart(studentName)}_${createdAt.toISOString().replace(/[:.]/g, '-')}_${randomUUID().slice(0, 8)}.${extension}`
  const driveFile = await uploadFile({
    name: fileName,
    mimeType: body.contentType,
    data,
    parentId: destination.folderId,
  })
  const submission = {
    _id: randomUUID(),
    studentId: account.id,
    studentName,
    documentType: destination.name,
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
    if (!['POST', 'DELETE'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST, DELETE')
      sendJson(res, 405, { error: 'Method not allowed.' })
      return
    }
    assertSameOrigin(req)
    const url = new URL(req.url, 'http://localhost')
    if (url.searchParams.get('operation') === 'destinations') {
      const account = await requireAccount(req, res, database, ['admin'])
      if (!account) return
      if (req.method === 'POST') {
        await addDestination(req, res, database, account)
        return
      }
      await removeDestination(req, res, database)
      return
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      sendJson(res, 405, { error: 'Method not allowed.' })
      return
    }
    const account = await requireAccount(req, res, database, ['student'])
    if (!account) return
    await submitHomework(req, res, database, account)
  } catch (error) {
    handleError(res, error)
  }
}

module.exports.DEFAULT_DESTINATIONS = DEFAULT_DESTINATIONS.map(({ id, name }) => ({ id, name }))
module.exports.MAX_IMAGE_SIZE = MAX_IMAGE_SIZE
module.exports.decodeImage = decodeImage
module.exports.parseFolderId = parseFolderId
