/* bnkbud Service Worker v3.2.0 — offline-first, update-safe
 * - install: core assets cached individually (one 404 never kills the SW)
 * - activate: only old bnkbud-* caches are deleted (other apps untouched)
 * - fetch: navigations network-first (2.5s timeout -> cache/index),
 *   versioned (?v=) assets cache-first, other same-origin
 *   stale-while-revalidate, cross-origin cache-first. Non-GET untouched.
 * skipWaiting is kept; the app toasts on controllerchange for updates. */
const CACHE_NAME = 'bnkbud-v3.8.2';
const VERSION = '3.8.2';
const SHARE_INBOX_CACHE = 'bnkbud-share-inbox';

const CORE_ASSETS = [
  './',
  './index.html',
  `./style.css?v=${VERSION}`,
  `./engine.js?v=${VERSION}`,
  `./scanner.js?v=${VERSION}`,
  `./interactions.js?v=${VERSION}`,
  `./app.js?v=${VERSION}`,
  './manifest.json',
  `./libs/qrcode.min.js?v=${VERSION}`,
  `./libs/jsqr.min.js?v=${VERSION}`,
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable.png',
  './icons/apple-touch-icon.png'
];

const OPTIONAL_LIBS = [
  './libs/tesseract.min.js',
  './libs/worker.min.js',
  './libs/tesseract-core-lstm.wasm',
  './libs/tesseract-core-lstm.wasm.js',
  './libs/tesseract-core-simd-lstm.wasm',
  './libs/tesseract-core-simd-lstm.wasm.js',
  './libs/eng.traineddata.gz'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url)));
      await Promise.allSettled(
        OPTIONAL_LIBS.map(async (url) => {
          try {
            const res = await fetch(url);
            if (res.ok) await cache.put(url, res);
          } catch (_) {}
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('bnkbud-') && key !== CACHE_NAME && key !== SHARE_INBOX_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

function putInCache(request, res) {
  if (!res || !(res.ok || res.type === 'opaque')) return;
  const copy = res.clone();
  caches.open(CACHE_NAME).then((c) => c.put(request, copy)).catch(() => {});
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // WhatsApp / OS Direct Share Target POST handler (text, PDF, or photo notice)
  if (request.method === 'POST' && url.origin === self.location.origin && (url.pathname.endsWith('/share-target') || url.searchParams.get('share-target') === '1')) {
    event.respondWith((async () => {
      try {
        const fd = await request.formData();
        const title = String(fd.get('title') || '').trim();
        const text = String(fd.get('text') || '').trim();
        const sharedUrl = String(fd.get('url') || '').trim();
        const files = fd.getAll('notice_file').filter((f) => f && typeof f.arrayBuffer === 'function' && f.size > 0);
        const file = files[0] || null;
        const box = await caches.open(SHARE_INBOX_CACHE);
        const meta = {
          title,
          text,
          url: sharedUrl,
          hasFile: Boolean(file),
          fileName: file ? (file.name || 'shared-notice') : '',
          fileType: file ? (file.type || 'application/octet-stream') : '',
          receivedAt: Date.now()
        };
        await box.put('./__bnk_shared_meta__', new Response(JSON.stringify(meta), {
          headers: { 'Content-Type': 'application/json' }
        }));
        if (file) {
          const buf = await file.arrayBuffer();
          await box.put('./__bnk_shared_file__', new Response(buf, {
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'X-File-Name': encodeURIComponent(file.name || 'shared-notice')
            }
          }));
        } else {
          await box.delete('./__bnk_shared_file__').catch(() => {});
        }
      } catch (_) {}
      return Response.redirect('./?incoming-notice=1&auto=1#notices', 303);
    })());
    return;
  }

  if (request.method !== 'GET') return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Navigations: network-first with 2.5s timeout, fallback cache -> index.
  if (request.mode === 'navigate') {
    event.respondWith(
      Promise.race([
        fetch(request),
        new Promise((_, reject) => setTimeout(() => reject(new Error('nav-timeout')), 2500))
      ]).then((res) => {
        putInCache(request, res);
        return res;
      }).catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        const index = await caches.match('./index.html', { ignoreSearch: true });
        return index || new Response('Offline', { status: 503, statusText: 'Offline' });
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // Versioned assets (?v=3.2.0) are immutable: cache-first.
    if (url.searchParams.has('v')) {
      event.respondWith(
        caches.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request).then((res) => { putInCache(request, res); return res; });
        })
      );
      return;
    }
    // Other same-origin: stale-while-revalidate.
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request).then((res) => { putInCache(request, res); return res; });
        if (cached) {
          network.catch(() => {});
          return cached;
        }
        return network.catch(() => new Response('Offline', { status: 503, statusText: 'Offline' }));
      })
    );
    return;
  }

  // Cross-origin (CDN libs/fonts): cache-first, cache ok/opaque responses.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((res) => { putInCache(request, res); return res; })
        .catch(() => new Response('Offline', { status: 503, statusText: 'Offline' }));
    })
  );
});
