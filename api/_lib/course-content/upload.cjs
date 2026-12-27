const { randomUUID } = require('node:crypto')
const JSZip = require('jszip')
const { requireAccount } = require('../auth.cjs')
const { getDatabase } = require('../database.cjs')
const { validateContentTitle, validateCourseTarget, validateResourceKey } = require('../course-content.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, readRawBody, requireMethod, sendJson } = require('../http.cjs')
const { createStudentNotification, sendStudentPushNotifications } = require('../notifications.cjs')

const CHUNK_SIZE = 1024 * 1024
const MAX_FILE_SIZE = 25 * 1024 * 1024
const MAX_PDF_PAGES = 100
const MAX_DOCX_ENTRIES = 5000
const MAX_DOCX_UNCOMPRESSED_SIZE = 100 * 1024 * 1024
const MAX_DOCX_DOCUMENT_SIZE = 20 * 1024 * 1024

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

async function validateDocx(data) {
  if (data.length < 4 || data.readUInt32LE(0) !== 0x04034b50) {
    throw new HttpError(400, 'The uploaded file is not a valid DOCX document.')
  }
  let archive
  try {
    archive = await JSZip.loadAsync(data)
  } catch {
    throw new HttpError(400, 'The uploaded DOCX archive could not be opened.')
  }
  const entries = Object.values(archive.files)
  if (entries.length > MAX_DOCX_ENTRIES) throw new HttpError(413, 'DOCX files may contain up to 5,000 archive entries.')
  let expandedSize = 0
  for (const entry of entries) {
    if (entry.dir) continue
    const size = entry._data?.uncompressedSize
    if (!Number.isSafeInteger(size) || size < 0) throw new HttpError(400, 'The uploaded DOCX archive is invalid.')
    expandedSize += size
    if (expandedSize > MAX_DOCX_UNCOMPRESSED_SIZE) {
      throw new HttpError(413, 'The uncompressed DOCX contents may not exceed 100 MB.')
    }
  }
  const document = archive.file('word/document.xml')
  const contentTypes = archive.file('[Content_Types].xml')
  if (!document || !contentTypes || document._data?.uncompressedSize > MAX_DOCX_DOCUMENT_SIZE) {
    throw new HttpError(400, 'The DOCX file is missing its document body or exceeds the document size limit.')
  }
  const documentXml = await document.async('string')
  if (!/<(?:[A-Za-z0-9_]+:)?document(?:\s|>)/.test(documentXml)) {
    throw new HttpError(400, 'The uploaded DOCX document body is invalid.')
  }
}

async function startUpload(req, res, database, author) {
  const body = await readJson(req)
  validateCourseTarget(body.section, body.subjectId)
  const title = validateContentTitle(body.title)
  if (typeof body.fileName !== 'string' || !/\.(pdf|docx)$/i.test(body.fileName) || body.fileName.length > 180) {
    throw new HttpError(400, 'Choose a PDF or DOCX file with a valid file name.')
  }
  if (!Number.isSafeInteger(body.fileSize) || body.fileSize < 8 || body.fileSize > MAX_FILE_SIZE) {
    throw new HttpError(413, 'PDF and DOCX files must be 25 MB or smaller.')
  }
  const fileType = /\.docx$/i.test(body.fileName) ? 'docx' : 'pdf'
  const resourceKey = validateResourceKey(body.resourceKey, body.section, body.subjectId)
  if (resourceKey && fileType !== 'docx') throw new HttpError(400, 'The Faster English resource must be a DOCX file.')
  let replaceItem
  if (body.replaceItemId !== undefined) {
    if (fileType !== 'docx' || typeof body.replaceItemId !== 'string' || body.replaceItemId.length > 64) {
      throw new HttpError(400, 'Only DOCX resources can be replaced this way.')
    }
    replaceItem = await database.collection('content_items').findOne({ _id: body.replaceItemId })
    if (!replaceItem || replaceItem.type !== 'docx') throw new HttpError(404, 'DOCX resource was not found.')
    if (author.role !== 'admin' && replaceItem.authorId !== author.id) {
      throw new HttpError(403, 'Only the uploading teacher or an admin can update this DOCX.')
    }
  }
  if (resourceKey) {
    const resourceItem = await database.collection('content_items').findOne({ resourceKey })
    if (resourceItem) {
      if (resourceItem.type !== 'docx') throw new HttpError(409, 'The Faster English resource entry is invalid.')
      if (replaceItem && String(replaceItem._id) !== String(resourceItem._id)) {
        throw new HttpError(409, 'A Faster English master document already exists.')
      }
      if (!replaceItem) {
        if (author.role !== 'admin' && resourceItem.authorId !== author.id) {
          throw new HttpError(403, 'Only the uploading teacher or an admin can update this DOCX.')
        }
        replaceItem = resourceItem
      }
    }
  }

  const id = randomUUID()
  const expectedChunks = Math.ceil(body.fileSize / CHUNK_SIZE)
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
  await database.collection('content_upload_sessions').insertOne({
    _id: id,
    title,
    section: body.section,
    subjectId: body.subjectId,
    resourceKey,
    fileType,
    replaceItemId: replaceItem?._id,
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
  if (upload.fileType === 'pdf') await validatePdf(data)
  else if (upload.fileType === 'docx') await validateDocx(data)
  else throw new HttpError(400, 'Unsupported course resource file type.')

  let existing
  if (upload.replaceItemId) {
    existing = await database.collection('content_items').findOne({ _id: upload.replaceItemId, type: 'docx' })
    if (!existing) throw new HttpError(404, 'DOCX resource was not found.')
    if (author.role !== 'admin' && existing.authorId !== author.id) {
      throw new HttpError(403, 'Only the uploading teacher or an admin can update this DOCX.')
    }
  }

  const fileStream = contentBucket.openUploadStream(upload.fileName, {
    metadata: { section: upload.section, subjectId: upload.subjectId, type: upload.fileType, uploadedAt: new Date() },
  })
  await new Promise((resolve, reject) => {
    fileStream.once('finish', resolve)
    fileStream.once('error', reject)
    fileStream.end(data)
  })

  const item = {
    ...(existing || { _id: randomUUID(), authorId: upload.authorId, authorName: upload.authorName, createdAt: new Date() }),
    title: upload.title,
    type: upload.fileType,
    section: upload.section,
    subjectId: upload.subjectId,
    resourceKey: upload.resourceKey,
    fileId: fileStream.id,
    fileName: upload.fileName,
    status: 'published',
    updatedAt: new Date(),
    updatedById: author.id,
    updatedByName: author.name,
  }
  const isReplacement = Boolean(existing)
  const fileLabel = upload.fileType.toUpperCase()
  const notification = createStudentNotification({
    type: 'course-content',
    title: `${isReplacement ? 'Updated' : 'New'} course content: ${item.title}`,
    body: `${isReplacement ? 'An updated' : 'A new'} ${fileLabel} resource is available for ${item.subjectId}. Refresh offline resources from your Dashboard to download it.`,
    section: item.section,
    subjectId: item.subjectId,
    contentId: item._id,
  })
  const session = client.startSession()
  try {
    await session.withTransaction(async () => {
      if (existing) {
        const filter = { _id: existing._id, type: 'docx' }
        if (author.role !== 'admin') filter.authorId = author.id
        const result = await database.collection('content_items').updateOne(filter, {
          $set: {
            title: item.title,
            section: item.section,
            subjectId: item.subjectId,
            resourceKey: item.resourceKey,
            fileId: item.fileId,
            fileName: item.fileName,
            updatedAt: item.updatedAt,
            updatedById: item.updatedById,
            updatedByName: item.updatedByName,
          },
        }, { session })
        if (result.matchedCount !== 1) throw new HttpError(409, 'DOCX resource changed during the update. Reload and try again.')
      } else {
        await database.collection('content_items').insertOne(item, { session })
      }
      await database.collection('notifications').insertOne(notification, { session })
    })
  } catch (error) {
    try {
      await contentBucket.delete(fileStream.id)
    } catch (cleanupError) {
      console.error('Could not remove an uploaded course file after its publish transaction failed.', cleanupError)
    }
    if (error?.code === 11000) throw new HttpError(409, 'A Faster English master document already exists.')
    throw error
  } finally {
    await session.endSession()
  }
  await database.collection('content_upload_chunks').deleteMany({ uploadId: upload._id })
  await database.collection('content_upload_sessions').deleteOne({ _id: upload._id })
  let warning
  if (existing?.fileId) {
    try {
      await contentBucket.delete(existing.fileId)
    } catch (error) {
      console.error('Could not delete the previous DOCX after a successful replacement.', error)
      warning = 'The resource was updated, but its previous file could not be removed.'
    }
  }
  const push = await sendStudentPushNotifications(database, notification)
  sendJson(res, isReplacement ? 200 : 201, {
    item: {
      id: item._id,
      title: item.title,
      type: item.type,
      section: item.section,
      subjectId: item.subjectId,
      resourceKey: item.resourceKey || '',
      fileName: item.fileName,
      fileUrl: `/api/content/file?id=${encodeURIComponent(item._id)}`,
      authorName: item.authorName,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      canEdit: author.role === 'admin' || (item.type === 'docx' && item.authorId === author.id),
    },
    notificationDelivery: { inApp: true, push },
    warning,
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

module.exports.validateDocx = validateDocx
module.exports.config = { api: { bodyParser: false, responseLimit: false } }
