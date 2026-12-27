const { requireAdmin } = require('../_lib/auth.cjs')
const { getChapter } = require('../_lib/chapters.cjs')
const { getDatabase } = require('../_lib/database.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, requireMethod, sendJson } = require('../_lib/http.cjs')
const { createStudentNotification, sendStudentPushNotifications } = require('../_lib/notifications.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'POST')) return
  if (!requireAdmin(req, res)) return

  try {
    assertSameOrigin(req)
    const body = await readJson(req, 2 * 1024 * 1024)
    const { draftId, pages } = body
    if (typeof draftId !== 'string' || draftId.length > 64 || !Array.isArray(pages) || pages.length === 0) {
      throw new HttpError(400, 'Choose at least one reviewed page to publish.')
    }

    const { client, database } = await getDatabase()
    const drafts = database.collection('lesson_drafts')
    const draft = await drafts.findOne({ _id: draftId, status: 'draft' })
    if (!draft) throw new HttpError(404, 'Draft not found.')
    const chapter = getChapter(draft.chapterId)
    if (!chapter) throw new HttpError(400, 'The draft is linked to an unknown chapter.')

    const allowedPdfPages = new Set(draft.pages.map(page => page.pdfPage))
    const seenBookPages = new Set()
    const now = new Date()
    const documents = pages.map(page => {
      const pageIndex = Number(page.pageIndex)
      const pdfPage = Number(page.pdfPage)
      const text = typeof page.text === 'string' ? page.text.trim() : ''
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= chapter.pages.length) {
        throw new HttpError(400, 'A page is mapped to an invalid chapter page.')
      }
      if (!Number.isInteger(pdfPage) || !allowedPdfPages.has(pdfPage)) {
        throw new HttpError(400, 'A PDF page does not belong to this draft.')
      }
      if (seenBookPages.has(pageIndex)) throw new HttpError(400, 'Each chapter page can only be mapped once.')
      if (!text || text.length > 100000) throw new HttpError(400, 'Each published page must contain text under 100,000 characters.')
      seenBookPages.add(pageIndex)
      return {
        updateOne: {
          filter: { chapterId: draft.chapterId, pageIndex },
          update: {
            $set: {
              chapterId: draft.chapterId,
              pageIndex,
              bookPage: chapter.pages[pageIndex].bookPage,
              title: `Page ${chapter.pages[pageIndex].bookPage}`,
              text,
              pdfPage,
              pdfFileId: draft.pdfFileId,
              updatedAt: now,
            },
            $setOnInsert: { createdAt: now },
          },
          upsert: true,
        },
      }
    })
    const notification = createStudentNotification({
      type: 'lesson',
      title: `New lesson content: ${chapter.title}`,
      body: `${documents.length} lesson page${documents.length === 1 ? '' : 's'} are now available. Refresh offline resources from your Dashboard to download them.`,
      section: 'library',
      subjectId: 'science1',
      chapterId: draft.chapterId,
    })

    const session = client.startSession()
    try {
      await session.withTransaction(async () => {
        await database.collection('learn_pages').bulkWrite(documents, { session })
        await database.collection('notifications').insertOne(notification, { session })
        await drafts.updateOne(
          { _id: draftId, status: 'draft' },
          { $set: { status: 'published', publishedAt: now, publishedPageCount: documents.length } },
          { session },
        )
      })
    } finally {
      await session.endSession()
    }

    const push = await sendStudentPushNotifications(database, notification)
    sendJson(res, 200, {
      published: documents.length,
      notificationDelivery: { inApp: true, push },
    })
  } catch (error) {
    handleError(res, error)
  }
}
