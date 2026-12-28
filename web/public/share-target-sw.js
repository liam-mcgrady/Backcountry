// Web Share Target (Android Chrome, installed PWA): receives .gpx/.fit/.zip files shared to
// Backcountry. Loaded into the Workbox service worker via importScripts (vite.config.ts), so
// it sees the POST before Workbox does. The files go into Cache Storage on this device only;
// the app (src/lib/openWith.ts) reads them, saves them as tours and deletes them here.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'POST' || !url.pathname.endsWith('/share-target')) return
  event.respondWith((async () => {
    try {
      const form = await event.request.formData()
      const files = form.getAll('track').filter((f) => typeof f !== 'string')
      const cache = await caches.open('shared-tracks')
      const stamp = Date.now()
      await Promise.all(files.map((f, i) => cache.put(
        new Request(`./shared-track/${stamp}-${i}`),
        new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'track') } }),
      )))
    } catch (e) {
      console.warn('share-target: could not read shared files', e)
    }
    return Response.redirect(new URL('./?shared-tracks=1', self.registration.scope).href, 303)
  })())
})
