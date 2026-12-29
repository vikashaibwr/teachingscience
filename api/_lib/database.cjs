const { MongoClient, GridFSBucket } = require('mongodb')
const { HttpError } = require('./http.cjs')

const globalForMongo = globalThis

async function getDatabase() {
  if (!process.env.MONGODB_URI) {
    throw new HttpError(503, 'MongoDB is not configured.')
  }

  if (!globalForMongo.scienceMongoClientPromise) {
    const client = new MongoClient(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
    })
    globalForMongo.scienceMongoClientPromise = client.connect()
  }

  let client
  try {
    client = await globalForMongo.scienceMongoClientPromise
  } catch (error) {
    globalForMongo.scienceMongoClientPromise = null
    globalForMongo.scienceMongoIndexesPromise = null
    throw error
  }
  const database = client.db(process.env.MONGODB_DB || 'science_x')

  if (!globalForMongo.scienceMongoIndexesPromise) {
    globalForMongo.scienceMongoIndexesPromise = Promise.all([
      database.collection('learn_pages').createIndex(
        { chapterId: 1, pageIndex: 1 },
        { unique: true },
      ),
      database.collection('upload_sessions').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('upload_chunks').createIndex(
        { uploadId: 1, index: 1 },
        { unique: true },
      ),
      database.collection('upload_chunks').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('lesson_drafts').createIndex({ chapterId: 1, createdAt: -1 }),
      database.collection('users').createIndex({ email: 1 }, { unique: true }),
      database.collection('registration_attempts').createIndex({ email: 1 }, { unique: true }),
      database.collection('registration_attempts').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      database.collection('registration_rate_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      database.collection('orders').createIndex({ providerOrderId: 1 }, { unique: true, sparse: true }),
      database.collection('orders').createIndex({ userId: 1, createdAt: -1 }),
      database.collection('payments').createIndex({ cfPaymentId: 1 }, { unique: true }),
      database.collection('payments').createIndex({ orderId: 1, createdAt: -1 }),
      database.collection('webhook_events').createIndex({ receivedAt: 1 }, { expireAfterSeconds: 7776000 }),
      database.collection('payment_audit_logs').createIndex({ orderId: 1, createdAt: -1 }),
      database.collection('user_reset_tokens').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('user_reset_tokens').createIndex({ userId: 1 }),
      database.collection('content_items').createIndex({ section: 1, subjectId: 1, status: 1, createdAt: -1 }),
      database.collection('content_items').createIndex(
        { resourceKey: 1 },
        { unique: true, partialFilterExpression: { resourceKey: 'faster-english' } },
      ),
      database.collection('content_upload_sessions').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('content_upload_chunks').createIndex(
        { uploadId: 1, index: 1 },
        { unique: true },
      ),
      database.collection('content_upload_chunks').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('notifications').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('notifications').createIndex({ createdAt: -1 }),
      database.collection('notification_reads').createIndex(
        { userId: 1, notificationId: 1 },
        { unique: true },
      ),
      database.collection('push_subscriptions').createIndex({ userId: 1 }),
      database.collection('community_questions').createIndex({ createdAt: -1 }),
      database.collection('community_questions').createIndex({ authorId: 1, createdAt: -1 }),
      database.collection('community_questions').createIndex({ verifiedAt: -1 }),
      database.collection('community_questions').createIndex({ status: 1, createdAt: -1 }),
      database.collection('community_questions').createIndex({ status: 1, verifiedAt: -1 }),
      database.collection('community_answers').createIndex({ questionId: 1, createdAt: 1 }),
      database.collection('community_answers').createIndex({ status: 1, createdAt: -1 }),
      database.collection('community_answers').createIndex({ authorId: 1, createdAt: -1 }),
      database.collection('community_answers').createIndex({ questionId: 1, status: 1, verifiedAt: -1 }),
      database.collection('exams').createIndex({ published: 1, createdAt: -1 }),
      database.collection('exams').createIndex({ published: 1, startsAt: 1, startNotificationSentAt: 1 }),
      database.collection('exams').createIndex({ createdById: 1, createdAt: -1 }),
      database.collection('exam_attempts').createIndex({ studentId: 1, submittedAt: -1 }),
      database.collection('exam_attempts').createIndex({ examId: 1, status: 1, submittedAt: -1 }),
      database.collection('exam_recordings').createIndex({ attemptId: 1 }),
      database.collection('exam_recordings').createIndex({ expiresAt: 1 }),
      database.collection('recording_upload_sessions').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('recording_upload_chunks').createIndex(
        { uploadId: 1, index: 1 },
        { unique: true },
      ),
      database.collection('recording_upload_chunks').createIndex(
        { expiresAt: 1 },
        { expireAfterSeconds: 0 },
      ),
      database.collection('homework_submissions').createIndex({ studentId: 1, createdAt: -1 }),
      database.collection('homework_submissions').createIndex({ documentType: 1, createdAt: -1 }),
      database.collection('homework_destinations').createIndex({ nameKey: 1 }, { unique: true }),
      database.collection('homework_destinations').createIndex({ folderId: 1 }, { unique: true }),
      database.collection('homework_destinations').createIndex({ createdAt: 1 }),
    ])
  }

  try {
    await globalForMongo.scienceMongoIndexesPromise
  } catch (error) {
    globalForMongo.scienceMongoIndexesPromise = null
    throw error
  }
  return {
    client,
    database,
    bucket: new GridFSBucket(database, { bucketName: 'lesson_pdfs' }),
    contentBucket: new GridFSBucket(database, { bucketName: 'course_content_pdfs' }),
    communityBucket: new GridFSBucket(database, { bucketName: 'community_media' }),
  }
}

module.exports = { getDatabase }
