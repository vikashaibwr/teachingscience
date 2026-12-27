const { randomUUID } = require('node:crypto')
const { ObjectId } = require('mongodb')
const { getDatabase } = require('../database.cjs')
const { getCurrentAccount, requireAccount } = require('../auth.cjs')
const {
  normalizeMcqPayload,
  validateContentTitle,
  validateCourseTarget,
  validateResourceKey,
  validateSubjectId,
} = require('../course-content.cjs')
const { assertSameOrigin, handleError, HttpError, readJson, sendJson } = require('../http.cjs')
const { createStudentNotification, sendStudentPushNotifications } = require('../notifications.cjs')

function requestUrl(req) {
  return new URL(req.url, 'http://localhost')
}

function publicItem(item, account) {
  return {
    id: String(item._id),
    title: item.title,
    type: item.type,
    section: item.section,
    subjectId: item.subjectId,
    payload: item.type === 'mcq' ? item.payload : undefined,
    fileUrl: ['pdf', 'docx'].includes(item.type) ? `/api/content/file?id=${encodeURIComponent(item._id)}&v=${encodeURIComponent(item.updatedAt?.getTime?.() || '')}` : undefined,
    fileName: item.fileName,
    resourceKey: item.resourceKey || '',
    authorName: item.authorName,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    canEdit: account?.role === 'admin' || (item.type === 'docx' && account?.id === item.authorId),
  }
}

module.exports = async function handler(req, res) {
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PUT, DELETE')
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }

  try {
    if (req.method !== 'GET') assertSameOrigin(req)
    const { client, database, contentBucket } = await getDatabase()
    const items = database.collection('content_items')

    if (req.method === 'GET') {
      const url = requestUrl(req)
      const section = url.searchParams.get('section') || ''
      const subjectId = url.searchParams.get('subjectId') || ''
      const resourceKey = url.searchParams.get('resourceKey')
      const allSections = section === 'all'
      if (allSections) {
        if (subjectId) validateSubjectId(subjectId)
      } else {
        validateCourseTarget(section, subjectId)
      }
      if (resourceKey !== null) validateResourceKey(resourceKey, section, subjectId)
      const includeAll = url.searchParams.get('all') === '1'
      const account = includeAll
        ? await requireAccount(req, res, database, ['admin'])
        : await getCurrentAccount(req, database)
      if (!account && includeAll) return
      const filter = {}
      if (subjectId) filter.subjectId = subjectId
      if (allSections) filter.type = 'mcq'
      else filter.section = section
      if (resourceKey) filter.resourceKey = resourceKey
      if (!includeAll) filter.status = 'published'
      const records = await items.find(filter).sort({ createdAt: -1 }).toArray()
      sendJson(res, 200, { items: records.map(item => publicItem(item, account)) })
      return
    }

    if (req.method === 'POST') {
      const author = await requireAccount(req, res, database, ['teacher', 'admin'])
      if (!author) return
      const body = await readJson(req, 2 * 1024 * 1024)
      validateCourseTarget(body.section, body.subjectId)
      const title = validateContentTitle(body.title)
      if (body.type !== 'mcq') throw new HttpError(400, 'Upload PDF or DOCX files using the file upload form.')
      const payload = normalizeMcqPayload(body.payload)
      const item = {
        _id: randomUUID(),
        title,
        type: 'mcq',
        section: body.section,
        subjectId: body.subjectId,
        payload,
        status: 'published',
        authorId: author.id,
        authorName: author.name,
        createdAt: new Date(),
        updatedAt: new Date(),
      }
      const notification = createStudentNotification({
        type: 'course-content',
        title: `New course content: ${title}`,
        body: `New MCQ practice is available for ${item.subjectId}. Refresh offline resources from your Dashboard to download it.`,
        section: item.section,
        subjectId: item.subjectId,
        contentId: item._id,
      })
      const session = client.startSession()
      try {
        await session.withTransaction(async () => {
          await items.insertOne(item, { session })
          await database.collection('notifications').insertOne(notification, { session })
        })
      } finally {
        await session.endSession()
      }
      const push = await sendStudentPushNotifications(database, notification)
      sendJson(res, 201, { item: publicItem(item, author), notificationDelivery: { inApp: true, push } })
      return
    }

    const author = await requireAccount(req, res, database, ['teacher', 'admin'])
    if (!author) return
    const body = await readJson(req, 2 * 1024 * 1024)
    if (typeof body.id !== 'string' || body.id.length > 64) throw new HttpError(400, 'Choose valid content.')
    const existing = await items.findOne({ _id: body.id })
    if (!existing) throw new HttpError(404, 'Content was not found.')
    const canEdit = author.role === 'admin' || (existing.type === 'docx' && existing.authorId === author.id)
    if (!canEdit) throw new HttpError(403, 'Only the uploading teacher or an admin can manage this DOCX.')

    if (req.method === 'PUT') {
      const update = { updatedAt: new Date() }
      if (body.title !== undefined) update.title = validateContentTitle(body.title)
      if (body.section !== undefined || body.subjectId !== undefined) {
        const section = body.section ?? existing.section
        const subjectId = body.subjectId ?? existing.subjectId
        validateCourseTarget(section, subjectId)
        update.section = section
        update.subjectId = subjectId
      }
      if (body.payload !== undefined) {
        if (existing.type !== 'mcq') throw new HttpError(400, 'Only MCQ items can include question payloads.')
        update.payload = normalizeMcqPayload(body.payload)
      }
      if (body.resourceKey !== undefined) {
        if (existing.type !== 'docx') throw new HttpError(400, 'Only DOCX resources have a resource placement.')
        const resourceKey = validateResourceKey(body.resourceKey, update.section || existing.section, update.subjectId || existing.subjectId)
        if (resourceKey) {
          const resourceItem = await items.findOne({ resourceKey })
          if (resourceItem && String(resourceItem._id) !== String(existing._id)) {
            throw new HttpError(409, 'A Faster English master document already exists.')
          }
        }
        update.resourceKey = resourceKey
      }
      const filter = { _id: existing._id }
      if (author.role !== 'admin') filter.authorId = author.id
      const result = await items.updateOne(filter, { $set: update })
      if (result.matchedCount !== 1) throw new HttpError(404, 'Content was not found.')
      sendJson(res, 200, { item: publicItem({ ...existing, ...update }, author) })
      return
    }

    const filter = { _id: existing._id }
    if (author.role !== 'admin') filter.authorId = author.id
    const result = await items.deleteOne(filter)
    if (result.deletedCount !== 1) throw new HttpError(404, 'Content was not found.')
    let warning
    if (['pdf', 'docx'].includes(existing.type) && existing.fileId) {
      try {
        await contentBucket.delete(new ObjectId(existing.fileId))
      } catch (error) {
        console.error('Could not delete the file for removed course content.', error)
        warning = 'The resource was removed, but its file could not be deleted.'
      }
    }
    sendJson(res, 200, { success: true, warning })
  } catch (error) {
    if (error?.code === 11000) error = new HttpError(409, 'A Faster English master document already exists.')
    handleError(res, error)
  }
}
