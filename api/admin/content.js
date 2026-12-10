const { requireAdmin } = require('../_lib/auth.cjs')
const { getChapter } = require('../_lib/chapters.cjs')
const { getDatabase } = require('../_lib/database.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, sendJson } = require('../_lib/http.cjs')

function getPageDetails(chapterId, pageIndex) {
  const chapter = getChapter(chapterId)
  if (!chapter) throw new HttpError(400, 'Choose a valid chapter.')
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= chapter.pages.length) {
    throw new HttpError(400, 'Choose a valid chapter page.')
  }
  return chapter
}

module.exports = async function handler(req, res) {
  if (!['GET', 'PUT', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, PUT, DELETE')
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }
  if (!requireAdmin(req, res)) return

  try {
    const url = new URL(req.url, 'http://localhost')
    const { database } = await getDatabase()
    const pages = database.collection('learn_pages')

    if (req.method === 'GET') {
      const chapterId = url.searchParams.get('chapterId')
      if (!getChapter(chapterId)) throw new HttpError(400, 'Choose a valid chapter.')
      const documents = await pages.find(
        { chapterId },
        { projection: { _id: 0, chapterId: 0, pdfFileId: 0, createdAt: 0 } },
      ).sort({ pageIndex: 1 }).toArray()
      sendJson(res, 200, { pages: documents })
      return
    }

    assertSameOrigin(req)
    if (req.method === 'PUT') {
      const body = await readJson(req, 110_000)
      const { chapterId, pageIndex, text } = body
      const chapter = getPageDetails(chapterId, pageIndex)
      if (typeof text !== 'string' || !text.trim() || text.trim().length > 100_000) {
        throw new HttpError(400, 'Page text must contain 1 to 100,000 characters.')
      }

      const updatedAt = new Date()
      const result = await pages.updateOne(
        { chapterId, pageIndex },
        { $set: { text: text.trim(), updatedAt } },
      )
      if (!result.matchedCount) throw new HttpError(404, 'Published page not found.')
      sendJson(res, 200, {
        page: {
          chapterId,
          pageIndex,
          bookPage: chapter.pages[pageIndex].bookPage,
          text: text.trim(),
          updatedAt,
        },
      })
      return
    }

    const chapterId = url.searchParams.get('chapterId')
    const rawPageIndex = url.searchParams.get('pageIndex')
    if (rawPageIndex === null || rawPageIndex.trim() === '') {
      throw new HttpError(400, 'Choose a valid chapter page.')
    }
    const pageIndex = Number(rawPageIndex)
    getPageDetails(chapterId, pageIndex)
    const result = await pages.deleteOne({ chapterId, pageIndex })
    if (!result.deletedCount) throw new HttpError(404, 'Published page not found.')
    sendJson(res, 200, { deleted: true })
  } catch (error) {
    handleError(res, error)
  }
}
