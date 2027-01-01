// Hanya menyimpan halaman "sedang offline". Data keuangan tidak pernah disimpan di sini.
const CACHE = 'offline-v1'
const PAGE = '/offline.html'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(new Request(PAGE, { cache: 'reload' }))))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate' || event.request.method !== 'GET') return
  event.respondWith(fetch(event.request).catch(async () => (await caches.match(PAGE)) || Response.error()))
})

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data.json() } catch { /* tetap tampilkan sesuatu: browser mewajibkannya */ }
  event.waitUntil(self.registration.showNotification(data.title || 'WA Expense', {
    body: data.body || 'Ada yang perlu dilihat.',
    icon: '/ikon/ikon-192.png',
    badge: '/ikon/lencana-96.png',
    lang: 'id',
    tag: data.tag || 'umum',
    renotify: true,
    data: { url: data.url },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const wanted = new URL(event.notification.data?.url || '/dashboard/chat', self.location.origin)
  const url = wanted.origin === self.location.origin ? wanted.href : `${self.location.origin}/dashboard/chat`
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window' })
    if (!open) return self.clients.openWindow(url)
    await open.focus().catch(() => undefined)
    // navigate ditolak kalau halaman itu belum dikendalikan berkas ini.
    return open.navigate(url).catch(() => self.clients.openWindow(url))
  })())
})
