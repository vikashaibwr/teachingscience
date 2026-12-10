const { randomUUID } = require('node:crypto')
const { requireAccount } = require('../auth.cjs')
const { getDatabase } = require('../database.cjs')
const { validateContentTitle, validateCourseTarget } = require('../course-content.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, readRawBody, requireMethod, sendJson } = require('../http.cjs')
const { createStudentNotification, sendStudentPushNotifications } = require('../notifications.cjs')

const CHUNK_SIZE = 1024 * 1024
const MAX_FILE_SIZE = 25 * 1024 * 1024
const MAX_PDF_PAGES = 100

function uploadUrl(req) {
  return new URL(req.url, 'http://localhost')
}

async function validatePdf(data) {
  if (!data.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    throw new HttpError(400, 'The uploaded file is not a valid PDF.')
  }
  let pdf
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    pdf = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new HttpError(413, `PDFs may contain up to ${MAX_PDF_PAGES} pages.`)
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, 'The uploaded file could not be read as a PDF.')
  } finally {
    await pdf?.cleanup?.()
  }
}

async function startUpload(req, res, database, author) {
  const body = await readJson(req)
  validateCourseTarget(body.section, body.subjectId)
  const title = validateContentTitle(body.title)
  if (typeof body.fileName !== 'string' || !/\.pdf$/i.test(body.fileName) || body.fileName.length > 180) {
    throw new HttpError(400, 'Choose a PDF file with a valid file name.')
  }
  if (!Number.isSafeInteger(body.fileSize) || body.fileSize < 8 || body.fileSize > MAX_FILE_SIZE) {
    throw new HttpError(413, 'PDF files must be 25 MB or smaller.')
  }

  const id = randomUUID()
  const expectedChunks = Math.ceil(body.fileSize / CHUNK_SIZE)
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
  await database.collection('content_upload_sessions').insertOne({
    _id: id,
    title,
    section: body.section,
    subjectId: body.subjectId,
    fileName: body.fileName.replace(/[\\/\0]/g, '_'),
    fileSize: body.fileSize,
    expectedChunks,
    authorId: author.id,
    authorName: author.name,
    createdAt: new Date(),
    expiresAt,
  })
  sendJson(res, 200, { uploadId: id, chunkSize: CHUNK_SIZE })
}

async function findAuthorizedUpload(database, uploadId, author) {
  if (!uploadId || uploadId.length > 64) throw new HttpError(400, 'Invalid upload session.')
  const upload = await database.collection('content_upload_sessions').findOne({ _id: uploadId })
  if (!upload || upload.expiresAt < new Date()) throw new HttpError(404, 'Upload session expired. Start again.')
  if (author.role !== 'admin' && upload.authorId !== author.id) {
    throw new HttpError(403, 'This upload belongs to another account.')
  }
  return upload
}

async function saveChunk(req, res, database, url, author) {
  const uploadId = url.searchParams.get('uploadId')
  const index = Number(url.searchParams.get('index'))
  if (!Number.isInteger(index) || index < 0) throw new HttpError(400, 'Invalid upload chunk details.')
  const upload = await findAuthorizedUpload(database, uploadId, author)
  if (index >= upload.expectedChunks) throw new HttpError(400, 'Chunk index is outside this upload.')

  const expectedSize = index === upload.expectedChunks - 1
    ? upload.fileSize - index * CHUNK_SIZE
    : CHUNK_SIZE
  const data = await readRawBody(req, CHUNK_SIZE)
  if (data.length !== expectedSize) throw new HttpError(400, 'Upload chunk size did not match the expected size.')

  await database.collection('content_upload_chunks').updateOne(
    { uploadId, index },
    { $set: { uploadId, index, data, updatedAt: new Date(), expiresAt: upload.expiresAt } },
    { upsert: true },
  )
  sendJson(res, 200, { received: index })
}

async function completeUpload(req, res, client, database, contentBucket, author) {
  const body = await readJson(req)
  const upload = await findAuthorizedUpload(database, body.uploadId, author)
  const chunks = await database.collection('content_upload_chunks')
    .find({ uploadId: upload._id })
    .sort({ index: 1 })
    .toArray()
  if (chunks.length !== upload.expectedChunks || chunks.some((chunk, index) => chunk.index !== index)) {
    throw new HttpError(400, 'Some upload chunks are missing. Please retry the upload.')
  }
  const data = Buffer.concat(
    chunks.map(chunk => Buffer.isBuffer(chunk.data) ? chunk.data : chunk.data.value(true)),
    upload.fileSize,
  )
  if (data.length !== upload.fileSize) throw new HttpError(400, 'Upload size did not match the expected size.')
  await validatePdf(data)

  const fileStream = contentBucket.openUploadStream(upload.fileName, {
    metadata: { section: upload.section, subjectId: upload.subjectId, uploadedAt: new Date() },
  })
  await new Promise((resolve, reject) => {
    fileStream.once('finish', resolve)
    fileStream.once('error', reject)
    fileStream.end(data)
  })

  const item = {
    _id: randomUUID(),
    title: upload.title,
    type: 'pdf',
    section: upload.section,
    subjectId: upload.subjectId,
    fileId: fileStream.id,
    fileName: upload.fileName,
    status: 'published',
    authorId: upload.authorId,
    authorName: upload.authorName,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  const notification = createStudentNotification({
    type: 'course-content',
    title: `New course content: ${item.title}`,
    body: `New PDF resource is available for ${item.subjectId}.`,
    section: item.section,
    subjectId: item.subjectId,
    contentId: item._id,
  })
  const session = client.startSession()
  try {
    await session.withTransaction(async () => {
      await database.collection('content_items').insertOne(item, { session })
      await database.collection('notifications').insertOne(notification, { session })
    })
  } catch (error) {
    try {
      await contentBucket.delete(fileStream.id)
    } catch {
      console.error('Could not remove a PDF after its publish transaction failed.')
    }
    throw error
  } finally {
    await session.endSession()
  }
  await database.collection('content_upload_chunks').deleteMany({ uploadId: upload._id })
  await database.collection('content_upload_sessions').deleteOne({ _id: upload._id })
  const push = await sendStudentPushNotifications(database, notification)
  sendJson(res, 201, {
    item: {
      id: item._id,
      title: item.title,
      type: item.type,
      section: item.section,
      subjectId: item.subjectId,
      fileUrl: `/api/content/file?id=${encodeURIComponent(item._id)}`,
      authorName: item.authorName,
      createdAt: item.createdAt,
    },
    notificationDelivery: { inApp: true, push },
  })
}

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  try {
    assertSameOrigin(req)
    const { client, database, contentBucket } = await getDatabase()
    const author = await requireAccount(req, res, database, ['teacher', 'admin'])
    if (!author) return
    const url = uploadUrl(req)
    switch (url.searchParams.get('action')) {
      case 'start':
        await startUpload(req, res, database, author)
        break
      case 'chunk':
        await saveChunk(req, res, database, url, author)
        break
      case 'complete':
        await completeUpload(req, res, client, database, contentBucket, author)
        break
      default:
        throw new HttpError(400, 'Unknown upload action.')
    }
  } catch (error) {
    handleError(res, error)
  }
}

module.exports.config = { api: { bodyParser: false, responseLimit: false } }
