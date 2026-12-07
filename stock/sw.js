const CACHE_NAME = 'boss-stock-mobile-v71';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './icons.js',
  './app.js',
  './manifest.json',
  './logos/netflix.jpg',
  './logos/prime.jpg',
  './logos/disney.jpg',
  './logos/wetv.jpg',
  './logos/iqiyi.jpg',
  './logos/viu.jpg',
  './logos/hbo.jpg',
  './logos/oned.jpg',
  './logos/youtube.jpg',
  './logos/bilibili.jpg',
  './logos/canva.jpg',
  './logos/youku.jpg',
  './logos/monomax.jpg',
  './logos/gagaoolala.jpg',
  './logos/spotify.jpg'
];

self.addEventListener('install', (event) => {
  // Skip caching if running in unsupported scheme like chrome-extension://
  if (!self.location.protocol.startsWith('http')) {
    self.skipWaiting();
    return;
  }
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS).catch(err => {
        console.warn('SW cache.addAll skipped or unsupported scheme:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Only handle http / https requests (ignore chrome-extension://, file://, etc.)
  if (!event.request.url.startsWith('http')) return;
  // Never intercept cross-origin API calls to Cloudflare Worker / Supabase
  if (event.request.url.includes('workers.dev') || event.request.url.includes('supabase.co')) {
    return;
  }

  // Cache-first for static brand logos so PWA renders them in 0ms
  if (event.request.url.includes('/logos/')) {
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
