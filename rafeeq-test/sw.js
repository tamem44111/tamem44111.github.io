const CACHE = 'rafeeq-test-a11e758abb';
const FILES = ["./","index.html","spike.html","lock.js","manifest.json","app-8219bb3a84e92623.bin"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(FILES.map((f) => fetch(new Request(f + '?v=' + CACHE, { cache: 'reload' }))
      .then((res) => {
        if (!res.ok) throw new Error(f + ' ' + res.status);
        return c.put(f, res);
      }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('rafeeq-test-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/media/')) return;
  e.respondWith(caches.open(CACHE)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
