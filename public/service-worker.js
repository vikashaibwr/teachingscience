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
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    const app = windows.find(client => new URL(client.url).origin === self.location.origin)
    if (app) return app.focus()
    return self.clients.openWindow('/')
  }))
})
