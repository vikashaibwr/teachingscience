const { after, before, beforeEach, test } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../api/_lib/auth.cjs')
const databaseModule = require('../api/_lib/database.cjs')
const googleDrive = require('../api/_lib/google-drive.cjs')

const originalGetDatabase = databaseModule.getDatabase
const originalDriveFunctions = {
  deleteFile: googleDrive.deleteFile,
  findOrCreateFolder: googleDrive.findOrCreateFolder,
  getSharedDriveFolder: googleDrive.getSharedDriveFolder,
  isConfigured: googleDrive.isConfigured,
  requiredEnvironment: googleDrive.requiredEnvironment,
  uploadFile: googleDrive.uploadFile,
}
const originalEnvironment = {
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
}
const student = { _id: 'homework-student', name: 'Student One', email: 'student@example.test', role: 'student', status: 'active', sessionVersion: 0 }
const admin = { _id: 'homework-admin', name: 'Admin One', email: 'admin@example.test', role: 'admin', status: 'active', sessionVersion: 0 }
const users = [student, admin]
const submissions = []
const destinations = []
const driveLookups = []
const createdFolders = []
const uploadedFiles = []

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = document[key]
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$gte' in expected) return actual >= expected.$gte
      return false
    }
    return actual === expected
  })
}

function collection(records) {
  return {
    find(filter = {}) {
      let found = records.filter(record => matches(record, filter))
      const cursor = {
        sort(fields) {
          const [[field, direction]] = Object.entries(fields)
          found = [...found].sort((left, right) =>
            direction * (new Date(left[field]).getTime() - new Date(right[field]).getTime()))
          return cursor
        },
        limit(count) {
          found = found.slice(0, count)
          return cursor
        },
        async toArray() { return found },
      }
      return cursor
    },
    async findOne(filter) { return records.find(record => matches(record, filter)) || null },
    async countDocuments(filter) { return records.filter(record => matches(record, filter)).length },
    async insertOne(record) {
      records.push(record)
      return { insertedId: record._id }
    },
    async deleteOne(filter) {
      const index = records.findIndex(record => matches(record, filter))
      if (index < 0) return { deletedCount: 0 }
      records.splice(index, 1)
      return { deletedCount: 1 }
    },
  }
}

const usersCollection = collection(users)
const submissionsCollection = collection(submissions)
const destinationsCollection = collection(destinations)
const database = {
  collection(name) {
    if (name === 'users') return usersCollection
    if (name === 'homework_submissions') return submissionsCollection
    if (name === 'homework_destinations') return destinationsCollection
    throw new Error(`Unexpected collection: ${name}`)
  },
}

databaseModule.getDatabase = async () => ({ database })
googleDrive.deleteFile = async () => null
googleDrive.findOrCreateFolder = async (name, parentId) => {
  createdFolders.push({ name, parentId })
  return `default-folder-${createdFolders.length}`
}
googleDrive.getSharedDriveFolder = async folderId => {
  driveLookups.push(folderId)
  return { id: folderId, name: 'Drive folder', driveId: 'shared-drive-id', capabilities: { canAddChildren: true } }
}
googleDrive.isConfigured = () => true
googleDrive.requiredEnvironment = () => 'science-x-root'
googleDrive.uploadFile = async file => {
  uploadedFiles.push(file)
  return { id: `drive-file-${uploadedFiles.length}`, name: file.name }
}

const handler = require('../api/_lib/course-content/homework.cjs')
let studentCookie
let adminCookie

before(() => {
  process.env.ADMIN_SESSION_SECRET = 'homework-test-session-secret-with-more-than-32-bytes'
  process.env.ADMIN_USERNAME = 'test-admin'
  studentCookie = auth.createUserSessionCookie(student).split(';')[0]
  adminCookie = auth.createSessionCookie(process.env.ADMIN_USERNAME).split(';')[0]
})

beforeEach(() => {
  submissions.length = 0
  destinations.length = 0
  driveLookups.length = 0
  createdFolders.length = 0
  uploadedFiles.length = 0
})

after(() => {
  databaseModule.getDatabase = originalGetDatabase
  for (const [name, value] of Object.entries(originalDriveFunctions)) googleDrive[name] = value
  for (const [name, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

async function call({ method = 'GET', operation, body, cookie = studentCookie } = {}) {
  const req = {
    method,
    url: `/api/course-content?action=homework${operation ? `&operation=${operation}` : ''}`,
    headers: {
      host: 'science.test',
      origin: 'https://science.test',
      cookie,
    },
    body,
  }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await handler(req, res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

test('homework form lists the existing writing destinations', async () => {
  const response = await call()
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.destinations.map(destination => destination.name), [
    'Essay Writing',
    'Letter Writing',
    'Notes & Study Material',
    'Question Papers & Practice Sets',
    'Report & News Writing',
    'Speech & Dialogue Writing',
    'Story Writing & Expansion of Ideas',
    'Summary Writing',
  ])
})

test('admin can add a Shared Drive folder and students upload directly into it', async () => {
  const added = await call({
    method: 'POST',
    operation: 'destinations',
    cookie: adminCookie,
    body: {
      name: 'Science Projects',
      folderUrl: 'https://drive.google.com/drive/folders/shared_folder-123',
    },
  })
  assert.equal(added.status, 201)
  assert.equal(added.body.destination.name, 'Science Projects')
  assert.deepEqual(driveLookups, ['shared_folder-123'])

  const uploaded = await call({
    method: 'POST',
    body: {
      studentName: student.name,
      destinationId: added.body.destination.id,
      contentType: 'image/jpeg',
      data: Buffer.from([0xff, 0xd8, 0xff]).toString('base64'),
    },
  })
  assert.equal(uploaded.status, 201)
  assert.equal(uploaded.body.submission.documentType, 'Science Projects')
  assert.equal(uploadedFiles[0].parentId, 'shared_folder-123')
  assert.equal(createdFolders.length, 0)
})

test('students cannot manage destinations and removing a custom entry does not delete its Drive folder', async () => {
  const forbidden = await call({
    method: 'POST',
    operation: 'destinations',
    body: { name: 'Restricted folder', folderUrl: 'valid-folder-id' },
  })
  assert.equal(forbidden.status, 403)

  const added = await call({
    method: 'POST',
    operation: 'destinations',
    cookie: adminCookie,
    body: { name: 'Extra folder', folderUrl: 'https://drive.google.com/open?id=extra-folder-id' },
  })
  const removed = await call({
    method: 'DELETE',
    operation: 'destinations',
    cookie: adminCookie,
    body: { destinationId: added.body.destination.id },
  })
  assert.equal(removed.status, 200)
  assert.equal(destinations.length, 0)
  assert.equal(driveLookups.length, 1)
})

test('Drive folder IDs accept Google Drive folder links and reject unrelated hosts', () => {
  assert.equal(handler.parseFolderId('https://drive.google.com/drive/folders/folder-123'), 'folder-123')
  assert.equal(handler.parseFolderId('https://drive.google.com/open?id=folder_456'), 'folder_456')
  assert.equal(handler.parseFolderId('folder-789'), 'folder-789')
  assert.throws(() => handler.parseFolderId('https://example.com/drive/folders/folder-123'), /drive.google.com/)
})

test('homework image decoding accepts supported signatures and rejects mismatches', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff])
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const webp = Buffer.from('RIFF0000WEBP')

  assert.deepEqual(handler.decodeImage('image/jpeg', jpeg.toString('base64')), jpeg)
  assert.deepEqual(handler.decodeImage('image/png', png.toString('base64')), png)
  assert.deepEqual(handler.decodeImage('image/webp', webp.toString('base64')), webp)
  assert.throws(() => handler.decodeImage('image/png', jpeg.toString('base64')), /does not match/)
  assert.throws(() => handler.decodeImage('image/svg+xml', '<svg/>'), /JPEG, PNG, or WebP/)
  assert.throws(() => handler.decodeImage('image/png', 'not-base64'), /JPEG, PNG, or WebP/)
})
