// Offline support: keep a copy of every file so the app works without Wi-Fi.
const CACHE = 'nail-salon-v22';
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  ...[0, 1, 2, 3, 4, 5].flatMap((n) => [`img/hand-${n}.webp`, `img/finger-${n}.webp`]),
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// App files (page, code, styles): try the network first so updates show up on the
// next open, but give up after a moment and use the saved copy (offline, slow Wi-Fi).
// Pictures rarely change: serve the saved copy and refresh it in the background.
const isPicture = (url) => /\/(img|icons)\//.test(url.pathname);
const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const fresh = fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' })
        .then((res) => { if (res && res.ok) { cache.put(e.request, res.clone()); return res; } return null; })
        .catch(() => null);
      if (isPicture(url)) return cached || (await fresh) || Response.error();
      return (await Promise.race([fresh, timeout(2500)])) || cached || (await fresh) ||
        (await cache.match('index.html')) || Response.error();
    })
  );
});
