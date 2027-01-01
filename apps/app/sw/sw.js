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

// ===== Audiobooks =====
// /listen/<id> is an audiobook as an audio element wants it: any stretch of it, at once. The stretches come from the
// encrypted pieces of the file, kept on this device or fetched, and are decrypted here. The page puts the book's key in
// IndexedDB first (src/lib/listen.ts); it can't be read out, only used. Nothing decrypted is ever stored.
const PLAIN = new Map(); // The last pieces opened: a player asks for the same one many times.
const HELD = 3;

const fromStore = (store, key) =>
  new Promise((resolve) => {
    const open = indexedDB.open('digibook-offline');
    open.onupgradeneeded = () => open.transaction.abort(); // Nothing there yet. The page makes it, not this.
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(store)) return db.close(), resolve(undefined);
      const get = db.transaction(store).objectStore(store).get(key);
      get.onsuccess = () => (db.close(), resolve(get.result));
      get.onerror = () => (db.close(), resolve(undefined));
    };
  });

async function openPiece(rec, i) {
  const total = Math.ceil(rec.size / rec.key.chunkSize);
  const kept = await fromStore('audiochunks', [rec.id, i]);
  let sealed = kept && kept.data;
  if (!sealed) {
    const res = await fetch(`/api/books/${rec.id}/file?chunk=${i}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`piece ${res.status}`);
    sealed = await res.arrayBuffer();
  }
  // The same sealing as src/lib/bookcrypto.ts.
  const iv = new Uint8Array(12);
  iv.set(rec.key.nonce);
  const v = new DataView(iv.buffer);
  v.setUint32(8, v.getUint32(8) ^ i);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`${rec.id}:${i}:${total}`) }, rec.key.key, sealed));
}

function piece(rec, i) {
  const name = `${rec.id}:${i}`;
  let p = PLAIN.get(name);
  if (p) PLAIN.delete(name);
  else {
    p = openPiece(rec, i);
    p.catch(() => PLAIN.delete(name));
  }
  PLAIN.set(name, p);
  while (PLAIN.size > HELD) PLAIN.delete(PLAIN.keys().next().value);
  return p;
}

async function listen(id, range) {
  const rec = await fromStore('audio', id);
  if (!rec || rec.expiresAt < Date.now()) return new Response(null, { status: 404 });
  const { size } = rec;
  const chunk = rec.key.chunkSize;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range || '');
  let start = 0;
  let end = size - 1;
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    // Asked for "from here on": one piece at a time, so a long book is no answer that never ends. Safari names the end
    // it wants and gets exactly that.
    end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : m[1] ? Math.min(size - 1, (Math.floor(start / chunk) + 1) * chunk - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  let at = start;
  const body = new ReadableStream(
    {
      async pull(c) {
        try {
          const i = Math.floor(at / chunk);
          const bytes = await piece(rec, i);
          const from = at - i * chunk;
          const part = bytes.subarray(from, Math.min(bytes.length, from + 1048576, end + 1 - i * chunk));
          at += part.length;
          c.enqueue(part.slice());
          if (at > end) c.close();
        } catch (err) {
          c.error(err);
        }
      },
    },
    { highWaterMark: 1 },
  );
  const headers = { 'Content-Type': rec.type, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (m) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(body, { status: m ? 206 : 200, headers });
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/listen/')) return;
  const id = url.pathname.slice(8);
  if (id === 'ready') event.respondWith(new Response(null, { status: 204 })); // How the page knows this version can play.
  else if (/^[0-9a-f-]{36}$/.test(id)) event.respondWith(listen(id, event.request.headers.get('range')));
});
