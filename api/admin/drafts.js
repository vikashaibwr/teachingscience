const { ObjectId } = require('mongodb')
const { requireAdmin } = require('../_lib/auth.cjs')
const { getChapter } = require('../_lib/chapters.cjs')
const { getDatabase } = require('../_lib/database.cjs')
const { assertSameOrigin, handleError, requireMethod, sendJson, HttpError } = require('../_lib/http.cjs')

module.exports = async function handler(req, res) {
  const method = req.method
  if (method !== 'GET' && method !== 'DELETE') {
    res.setHeader('Allow', 'GET, DELETE')
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }
  if (!requireAdmin(req, res)) return

  try {
    const { database, bucket } = await getDatabase()
    const collection = database.collection('lesson_drafts')
    const url = new URL(req.url, 'http://localhost')

    if (method === 'GET') {
      const chapterId = url.searchParams.get('chapterId')
      if (!getChapter(chapterId)) throw new HttpError(400, 'Choose a valid chapter.')
      const documents = await collection.find({ chapterId, status: 'draft' })
        .sort({ createdAt: -1 })
        .limit(10)
        .toArray()
      sendJson(res, 200, {
        drafts: documents.map(draft => ({
          id: draft._id,
          fileName: draft.fileName,
          createdAt: draft.createdAt,
          pages: draft.pages,
        })),
      })
      return
    }

    assertSameOrigin(req)
    const draftId = url.searchParams.get('draftId')
    if (!draftId || draftId.length > 64) throw new HttpError(400, 'A valid draft is required.')
    const draft = await collection.findOne({ _id: draftId, status: 'draft' })
    if (!draft) throw new HttpError(404, 'Draft not found.')

    if (draft.pdfFileId instanceof ObjectId) {
      await bucket.delete(draft.pdfFileId)
    }
    await collection.deleteOne({ _id: draftId, status: 'draft' })
    sendJson(res, 200, { deleted: true })
  } catch (error) {
    handleError(res, error)
  }
}
