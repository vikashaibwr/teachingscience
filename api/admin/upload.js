const { randomUUID } = require('node:crypto')
const { requireAdmin } = require('../_lib/auth.cjs')
const { getChapter } = require('../_lib/chapters.cjs')
const { getDatabase } = require('../_lib/database.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, readRawBody, requireMethod, sendJson } = require('../_lib/http.cjs')

const CHUNK_SIZE = 1024 * 1024
const MAX_FILE_SIZE = 25 * 1024 * 1024
const MAX_PDF_PAGES = 100
const MAX_EXTRACTED_TEXT = 700_000

function uploadUrl(req) {
  return new URL(req.url, 'http://localhost')
}

async function startUpload(req, res, database) {
  assertSameOrigin(req)
  const { chapterId, fileName, fileSize } = await readJson(req)
  if (!getChapter(chapterId)) throw new HttpError(400, 'Choose a valid chapter.')
  if (typeof fileName !== 'string' || !/\.pdf$/i.test(fileName) || fileName.length > 180) {
    throw new HttpError(400, 'Choose a PDF file with a valid file name.')
  }
  if (!Number.isSafeInteger(fileSize) || fileSize < 8 || fileSize > MAX_FILE_SIZE) {
    throw new HttpError(413, 'PDF files must be 25 MB or smaller.')
  }

  const id = randomUUID()
  const expectedChunks = Math.ceil(fileSize / CHUNK_SIZE)
  await database.collection('upload_sessions').insertOne({
    _id: id,
    chapterId,
    fileName: fileName.replace(/[\\/\0]/g, '_'),
    fileSize,
    expectedChunks,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })
  sendJson(res, 200, { uploadId: id, chunkSize: CHUNK_SIZE })
}

async function saveChunk(req, res, database, url) {
  assertSameOrigin(req)
  const uploadId = url.searchParams.get('uploadId')
  const index = Number(url.searchParams.get('index'))
  if (!uploadId || uploadId.length > 64 || !Number.isInteger(index) || index < 0) {
    throw new HttpError(400, 'Invalid upload chunk details.')
  }

  const uploads = database.collection('upload_sessions')
  const upload = await uploads.findOne({ _id: uploadId })
  if (!upload || upload.expiresAt < new Date()) throw new HttpError(404, 'Upload session expired. Start again.')
  if (index >= upload.expectedChunks) throw new HttpError(400, 'Chunk index is outside this upload.')

  const expectedSize = index === upload.expectedChunks - 1
    ? upload.fileSize - index * CHUNK_SIZE
    : CHUNK_SIZE
  const data = await readRawBody(req, CHUNK_SIZE)
  if (data.length !== expectedSize) throw new HttpError(400, 'Upload chunk size did not match the expected size.')

  await database.collection('upload_chunks').updateOne(
    { uploadId, index },
    { $set: { uploadId, index, data, updatedAt: new Date(), expiresAt: upload.expiresAt } },
    { upsert: true },
  )
  sendJson(res, 200, { received: index })
}

async function extractPdf(data) {
  let pdf
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false })
    pdf = await loadingTask.promise
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new HttpError(413, `PDFs may contain up to ${MAX_PDF_PAGES} pages.`)
    }

    const pages = []
    let totalCharacters = 0
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const text = content.items
        .map(item => `${item.str}${item.hasEOL ? '\n' : ' '}`)
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()

      totalCharacters += text.length
      if (text.length > 100000 || totalCharacters > MAX_EXTRACTED_TEXT) {
        throw new HttpError(413, 'The extracted PDF text is too large to review in the admin panel.')
      }
      pages.push({ pdfPage: pageNumber, text })
      page.cleanup()
    }
    if (!pages.some(page => page.text)) {
      throw new HttpError(422, 'No selectable text was found. Upload a text-based PDF export; scanned images need OCR first.')
    }
    return pages
  } finally {
    await pdf?.cleanup?.()
  }
}

async function completeUpload(req, res, database, bucket) {
  assertSameOrigin(req)
  const { uploadId } = await readJson(req)
  if (typeof uploadId !== 'string' || uploadId.length > 64) throw new HttpError(400, 'Invalid upload session.')

  const uploads = database.collection('upload_sessions')
  const upload = await uploads.findOne({ _id: uploadId })
  if (!upload || upload.expiresAt < new Date()) throw new HttpError(404, 'Upload session expired. Start again.')
  const chunks = await database.collection('upload_chunks')
    .find({ uploadId })
    .sort({ index: 1 })
    .toArray()
  if (chunks.length !== upload.expectedChunks || chunks.some((chunk, index) => chunk.index !== index)) {
    throw new HttpError(400, 'Some upload chunks are missing. Please retry the upload.')
  }

  const data = Buffer.concat(
    chunks.map(chunk => Buffer.isBuffer(chunk.data) ? chunk.data : chunk.data.value(true)),
    upload.fileSize,
  )
  if (data.length !== upload.fileSize || !data.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    throw new HttpError(400, 'The uploaded file is not a valid PDF.')
  }

  const pages = await extractPdf(data)
  const fileStream = bucket.openUploadStream(upload.fileName, {
    metadata: { chapterId: upload.chapterId, uploadedAt: new Date() },
  })
  await new Promise((resolve, reject) => {
    fileStream.once('finish', resolve)
    fileStream.once('error', reject)
    fileStream.end(data)
  })

  const draftId = randomUUID()
  const createdAt = new Date()
  const chapter = getChapter(upload.chapterId)
  const draftPages = pages.map(page => ({
    ...page,
    pageIndex: page.pdfPage - 1 < chapter.pages.length ? page.pdfPage - 1 : null,
  }))

  try {
    await database.collection('lesson_drafts').insertOne({
      _id: draftId,
      chapterId: upload.chapterId,
      fileName: upload.fileName,
      pdfFileId: fileStream.id,
      pages: draftPages,
      status: 'draft',
      createdAt,
    })
  } catch (error) {
    await bucket.delete(fileStream.id)
    throw error
  }

  await database.collection('upload_chunks').deleteMany({ uploadId })
  await uploads.deleteOne({ _id: uploadId })
  sendJson(res, 200, {
    draft: { id: draftId, fileName: upload.fileName, createdAt, pages: draftPages },
  })
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }
  if (!requireAdmin(req, res)) return

  try {
    const { database, bucket } = await getDatabase()
    const url = uploadUrl(req)
    const action = url.searchParams.get('action')
    if (action === 'start') {
      await startUpload(req, res, database)
    } else if (action === 'chunk') {
      await saveChunk(req, res, database, url)
    } else if (action === 'complete') {
      await completeUpload(req, res, database, bucket)
    } else {
      throw new HttpError(400, 'Unknown upload action.')
    }
  } catch (error) {
    handleError(res, error)
  }
}

module.exports.config = { api: { bodyParser: false, responseLimit: false } }
