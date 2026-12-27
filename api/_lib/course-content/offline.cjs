const { getDatabase } = require('../database.cjs')
const { getCurrentAccount } = require('../auth.cjs')
const { getChapter } = require('../chapters.cjs')
const subjects = require('../../../src/subjects.json')
const sections = require('../../../src/contentSections.json')
const { handleError, requireMethod, sendJson } = require('../http.cjs')

module.exports = async function handler(req, res) {
  if (!requireMethod(req, res, 'GET')) return
  try {
    const { database } = await getDatabase()
    const account = await getCurrentAccount(req, database)
    const records = await database.collection('content_items')
      .find({ status: 'published' })
      .sort({ createdAt: -1 })
      .toArray()
    const lessonRecords = await database.collection('learn_pages').find({}).toArray()
    const lessonPages = lessonRecords
      .filter(page => {
        const chapter = getChapter(page.chapterId)
        return chapter && (account || chapter.number === 1)
      })
      .map(page => ({
        chapterId: page.chapterId,
        pageIndex: page.pageIndex,
        bookPage: page.bookPage,
        pdfPage: page.pdfPage,
        title: page.title,
        text: page.text,
        ...(page.updatedAt ? { updatedAt: page.updatedAt } : {}),
      }))
    const items = records.map(item => ({
      id: String(item._id),
      title: item.title,
      type: item.type,
      section: item.section,
      subjectId: item.subjectId,
      ...(item.type === 'mcq' ? { payload: item.payload } : {}),
      ...(item.fileId && ['pdf', 'docx'].includes(item.type)
        ? { fileUrl: `/api/content/file?id=${encodeURIComponent(item._id)}&v=${encodeURIComponent(item.updatedAt?.getTime?.() || '')}` }
        : {}),
      ...(item.fileSize ? { fileSize: item.fileSize } : {}),
      fileName: item.fileName,
      resourceKey: item.resourceKey || '',
      updatedAt: item.updatedAt,
    }))
    sendJson(res, 200, {
      subjects: subjects.map(({ id, name }) => ({ id, name })),
      sections: sections.map(({ id }) => id),
      items,
      lessonPages,
    })
  } catch (error) {
    handleError(res, error)
  }
}
