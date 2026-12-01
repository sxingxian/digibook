// digibook service worker: makes the app open with no connection. Built by vite.config.ts, which fills in the list of
// app files and a version. It only ever caches the app itself (code, styles, fonts, PDF.js data): never /api, never a
// book. Books kept offline live in IndexedDB, encrypted (src/lib/offline.ts).
const VERSION = '__VERSION__';
const CACHE = `digibook-${VERSION}`;
const SHELL = ['/', '/theme.js', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png', ...__ASSETS__];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('digibook-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Pages: the network first, so a new version shows at once; the cached app when offline.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/', { cacheName: CACHE }).then((r) => r || Response.error())));
    return;
  }
  // App files are named by their content, so a cached copy is always right. PDF.js data is cached on first use.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/pdfjs/') || SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.open(CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && res.type === 'basic') c.put(req, res.clone());
        return res;
      }),
    );
  }
});
