const CACHE_NAME = 'boss-owner-hub-v5';
const ASSETS = [
  '/amin/',
  '/amin/index.html',
  '/amin/styles.css',
  '/amin/icons.js',
  '/amin/app.js',
  '/amin/manifest.json'
];

self.addEventListener('install', (event) => {
  if (!self.location.protocol.startsWith('http')) {
    self.skipWaiting();
    return;
  }
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (!event.request.url.startsWith('http')) return;
  if (event.request.url.includes('workers.dev') || event.request.url.includes('supabase.co')) {
    return;
  }
  if (event.request.url.includes('/stock/logos/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return resp;
        });
      })
    );
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
