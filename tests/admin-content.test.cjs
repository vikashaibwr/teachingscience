const { after, before, beforeEach, test } = require('node:test')
const assert = require('node:assert/strict')
const auth = require('../api/_lib/auth.cjs')
const databaseModule = require('../api/_lib/database.cjs')

const originalEnvironment = {
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
}
const originalGetDatabase = databaseModule.getDatabase
let publishedPages

const collection = {
  find(filter) {
    return {
      sort() { return this },
      async toArray() {
        return publishedPages
          .filter(page => page.chapterId === filter.chapterId)
          .sort((left, right) => left.pageIndex - right.pageIndex)
      },
    }
  },
  async updateOne(filter, update) {
    const page = publishedPages.find(item =>
      item.chapterId === filter.chapterId && item.pageIndex === filter.pageIndex)
    if (!page) return { matchedCount: 0 }
    Object.assign(page, update.$set)
    return { matchedCount: 1 }
  },
  async deleteOne(filter) {
    const index = publishedPages.findIndex(page =>
      page.chapterId === filter.chapterId && page.pageIndex === filter.pageIndex)
    if (index < 0) return { deletedCount: 0 }
    publishedPages.splice(index, 1)
    return { deletedCount: 1 }
  },
}

databaseModule.getDatabase = async () => ({
  database: {
    collection(name) {
      assert.equal(name, 'learn_pages')
      return collection
    },
  },
})
const handler = require('../api/admin/content.js')
let sessionCookie

before(() => {
  process.env.ADMIN_USERNAME = 'content-admin'
  process.env.ADMIN_PASSWORD = 'a-test-password'
  process.env.ADMIN_SESSION_SECRET = 'test-secret-with-more-than-thirty-two-bytes'
  sessionCookie = auth.createSessionCookie('content-admin').split(';')[0]
})

after(() => {
  databaseModule.getDatabase = originalGetDatabase
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

beforeEach(() => {
  publishedPages = [
    { chapterId: 'gravitation', pageIndex: 1, bookPage: 2, pdfPage: 12, text: 'Second page' },
    { chapterId: 'gravitation', pageIndex: 0, bookPage: 1, pdfPage: 11, text: 'First page' },
  ]
})

async function callApi({ method = 'GET', url = '/api/admin/content?chapterId=gravitation', body, cookie = sessionCookie, origin = 'https://science.test' } = {}) {
  const headers = { host: 'science.test' }
  if (cookie) headers.cookie = cookie
  if (origin) headers.origin = origin
  const req = { method, url, headers, body }
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
  await handler(req, res)
  return { status: res.statusCode, headers: res.headers, body: JSON.parse(res.body) }
}

test('admin can list published pages in chapter order', async () => {
  const result = await callApi()
  assert.equal(result.status, 200)
  assert.deepEqual(result.body.pages.map(page => page.pageIndex), [0, 1])
})

test('published page edits are trimmed and stored', async () => {
  const result = await callApi({
    method: 'PUT',
    body: { chapterId: 'gravitation', pageIndex: 1, text: '  Updated lesson text  ' },
  })
  assert.equal(result.status, 200)
  assert.equal(result.body.page.text, 'Updated lesson text')
  assert.equal(publishedPages[0].text, 'Updated lesson text')
})

test('published page edits reject empty text and cross-origin requests', async () => {
  const empty = await callApi({
    method: 'PUT',
    body: { chapterId: 'gravitation', pageIndex: 0, text: '   ' },
  })
  assert.equal(empty.status, 400)

  const crossOrigin = await callApi({
    method: 'PUT',
    body: { chapterId: 'gravitation', pageIndex: 0, text: 'Changed' },
    origin: 'https://attacker.test',
  })
  assert.equal(crossOrigin.status, 403)
  assert.equal(publishedPages[1].text, 'First page')
})

test('unpublishing requires a valid page index and removes only that page', async () => {
  const missingIndex = await callApi({
    method: 'DELETE',
    url: '/api/admin/content?chapterId=gravitation',
  })
  assert.equal(missingIndex.status, 400)

  const result = await callApi({
    method: 'DELETE',
    url: '/api/admin/content?chapterId=gravitation&pageIndex=0',
  })
  assert.equal(result.status, 200)
  assert.deepEqual(publishedPages.map(page => page.pageIndex), [1])
})

test('published page management requires an authenticated admin', async () => {
  const result = await callApi({ cookie: null })
  assert.equal(result.status, 401)
})
