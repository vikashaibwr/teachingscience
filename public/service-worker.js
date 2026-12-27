const CACHE_PREFIX = 'science-x-shell-'
const CACHE_NAME = `${CACHE_PREFIX}v1`
const OFFLINE_CONTENT_CACHE = 'science-x-offline-content-v1'
const APP_SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/offline.html']
const TEXTBOOK_URLS = [
  '/resource/science.pdf',
  '/resource/science2.pdf',
  '/resource/science2hindi.pdf',
  '/resource/math1.pdf',
  '/resource/math2.pdf',
  '/resource/marathi_this_is_same_for_english_hindi_medium_student.pdf',
]

async function precacheAppShell() {
  const cache = await caches.open(CACHE_NAME)
  await cache.addAll(APP_SHELL)
  const response = await fetch('/')
  if (!response.ok) throw new Error(`Could not cache the app shell (${response.status}).`)
  const html = await response.clone().text()
  await cache.put('/', response)
  const assets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map(match => match[1])
    .filter(path => path.startsWith('/assets/') && /\.(?:css|js|mjs)$/.test(path))
  await Promise.all([...new Set(assets)].map(path => cache.add(path)))
}

self.addEventListener('install', event => {
  event.waitUntil(
    precacheAppShell()
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

function reportDownload(port, status) {
  port?.postMessage(status)
}

async function refreshOfflineResources(port) {
  try {
    const manifestResponse = await fetch('/api/course-content?action=offline', { credentials: 'same-origin' })
    if (!manifestResponse.ok) throw new Error(`Could not load learning resources (${manifestResponse.status}).`)
    const manifest = await manifestResponse.json()
    const cache = await caches.open(OFFLINE_CONTENT_CACHE)
    const itemsByTarget = new Map()
    for (const item of manifest.items) {
      const key = `${item.section}:${item.subjectId}`
      const items = itemsByTarget.get(key) || []
      items.push(item)
      itemsByTarget.set(key, items)
    }

    const downloadableFiles = new Map()
    let completed = 0
    let total = manifest.subjects.length * manifest.sections.length + 1 +
      new Set(manifest.lessonPages.map(page => page.chapterId)).size + TEXTBOOK_URLS.length +
      new Set(manifest.items.filter(item => item.fileUrl).map(item => item.fileUrl)).size
    for (const subject of manifest.subjects) {
      for (const section of manifest.sections) {
        const url = `/api/content/items?section=${encodeURIComponent(section)}&subjectId=${encodeURIComponent(subject.id)}`
        const items = itemsByTarget.get(`${section}:${subject.id}`) || []
        await cache.put(new Request(url), new Response(JSON.stringify({ items }), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }))
        completed += 1
        reportDownload(port, { type: 'progress', completed, total, current: `${subject.name} · ${section}` })
      }
    }

    const lessonPagesByChapter = new Map()
    for (const page of manifest.lessonPages) {
      const pages = lessonPagesByChapter.get(page.chapterId) || []
      pages.push(page)
      lessonPagesByChapter.set(page.chapterId, pages)
    }
    for (const [chapterId, pages] of lessonPagesByChapter) {
      const url = `/api/content?chapterId=${encodeURIComponent(chapterId)}`
      await cache.put(new Request(url), new Response(JSON.stringify({ pages }), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }))
      completed += 1
      reportDownload(port, { type: 'progress', completed, total, current: `${chapterId} lesson pages` })
    }

    const allQuestionsUrl = '/api/content/items?section=all'
    const allQuestions = manifest.items.filter(item => item.type === 'mcq')
    await cache.put(new Request(allQuestionsUrl), new Response(JSON.stringify({ items: allQuestions }), {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }))
    completed += 1
    reportDownload(port, { type: 'progress', completed, total, current: 'All question banks' })

    for (const item of manifest.items) {
      if (!item.fileUrl) continue
      const url = new URL(item.fileUrl, self.location.origin).href
      downloadableFiles.set(url, item.title || item.fileName || 'Course file')
    }
    for (const path of TEXTBOOK_URLS) downloadableFiles.set(new URL(path, self.location.origin).href, 'Textbook PDF')

    for (const [url, title] of downloadableFiles) {
      const response = await fetch(url, { credentials: 'same-origin' })
      if (!response.ok) throw new Error(`Could not download ${title} (${response.status}).`)
      await cache.put(new Request(url), response)
      completed += 1
      reportDownload(port, { type: 'progress', completed, total, current: title })
    }

    const retainedFiles = new Set(downloadableFiles.keys())
    for (const request of await cache.keys()) {
      const url = new URL(request.url)
      if (url.pathname === '/api/content/file' && !retainedFiles.has(url.href)) {
        await cache.delete(request)
      }
    }
    const updatedAt = new Date().toISOString()
    await cache.put('/__science-x-offline-resources__', new Response(JSON.stringify({ updatedAt }), {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }))
    reportDownload(port, { type: 'complete', completed, total, updatedAt })
  } catch (error) {
    reportDownload(port, { type: 'error', message: error.message || 'Offline resources could not be refreshed.' })
  }
}

self.addEventListener('message', event => {
  if (event.data?.type !== 'REFRESH_OFFLINE_RESOURCES') return
  event.waitUntil(refreshOfflineResources(event.ports[0]))
})

async function fetchWithOfflineFallback(request, isApi) {
  try {
    return await fetch(request)
  } catch {
    const cache = await caches.open(OFFLINE_CONTENT_CACHE)
    const cached = await cache.match(request)
    if (cached) return serveCachedRange(request, cached)
    return new Response(isApi
      ? JSON.stringify({ error: 'This learning resource is not available offline yet.' })
      : 'This textbook is not available offline yet.', {
      status: 503,
      headers: { 'Content-Type': isApi ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8' },
    })
  }
}

async function serveCachedRange(request, response) {
  const range = request.headers.get('range')
  if (!range) return response
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!match) return new Response(null, { status: 416 })

  const data = await response.arrayBuffer()
  const length = data.byteLength
  let start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]))
  let end = match[2] && match[1] ? Number(match[2]) : length - 1
  if (start >= length || end < start) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${length}` } })
  }
  end = Math.min(end, length - 1)
  const headers = new Headers(response.headers)
  headers.set('Accept-Ranges', 'bytes')
  headers.set('Content-Range', `bytes ${start}-${end}/${length}`)
  headers.set('Content-Length', String(end - start + 1))
  return new Response(data.slice(start, end + 1), { status: 206, headers })
}

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  const isLearningApi = url.pathname === '/api/content/items' ||
    url.pathname === '/api/content/file' ||
    (url.pathname === '/api/content' && url.searchParams.has('chapterId'))
  const isTextbookPdf = url.pathname.toLowerCase().endsWith('.pdf')
  if (request.method === 'GET' && url.origin === self.location.origin && (isLearningApi || isTextbookPdf)) {
    event.respondWith(fetchWithOfflineFallback(request, isLearningApi))
    return
  }
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/') ||
    request.headers.has('range')
  ) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(async response => {
          if (response.ok && url.pathname === '/') {
            await caches.open(CACHE_NAME).then(cache => cache.put('/', response.clone()))
          }
          return response
        })
        .catch(async () => (await caches.match('/')) || caches.match('/offline.html'))
    )
    return
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    const cached = await cache.match(request)
    const immutableAsset = url.pathname.startsWith('/assets/')
    if (cached && immutableAsset) return cached

    try {
      const response = await fetch(request)
      const cacheControl = response.headers.get('cache-control') || ''
      if (response.ok && response.type === 'basic' && !/no-store|private/i.test(cacheControl)) {
        await cache.put(request, response.clone())
      }
      return response
    } catch {
      if (cached) return cached
      return new Response('This resource is not available offline.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }
  })())
})

self.addEventListener('push', event => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { body: event.data?.text() || 'New learning material is available.' }
  }

  event.waitUntil(self.registration.showNotification(payload.title || 'New course content', {
    body: payload.body || 'New learning material is available.',
    data: payload.data || {},
    tag: payload.data?.notificationId || 'course-content',
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const data = event.notification.data || {}
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async windows => {
    const app = windows.find(client => new URL(client.url).origin === self.location.origin)
    if (app) {
      await app.focus()
      app.postMessage({ type: 'science-navigate', section: data.section, questionId: data.questionId })
      return
    }
    const destination = new URL('/', self.location.origin)
    if (data.section === 'community') destination.searchParams.set('open', 'community')
    else if (data.section === 'tests') destination.pathname = '/tests'
    return self.clients.openWindow(destination.toString())
  }))
})
