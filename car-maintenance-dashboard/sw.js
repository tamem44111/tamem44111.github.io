importScripts('./lock.js');

const CACHE = 'autocare-v62';
const SEALED = 'app-ab64911f801af6da.bin';
const OPEN = ['./manifest.json', './icon-192.png', './icon-512.png'];
const ASSETS = [];

function fill() {
    const get = url => fetch(url + '?v=' + CACHE, { cache: 'no-store' }).then(res => {
        if (!res.ok) throw new Error(url + ': HTTP ' + res.status);
        return res;
    });
    const plain = (cache, list) => Promise.all(list.map(url => get(url).then(res => [url, res])))
        .then(got => Promise.all(got.map(([url, res]) => cache.put(url, res))));
    return caches.open(CACHE).then(cache => {
        if (!SEALED) return plain(cache, [...ASSETS, ...OPEN]);
        return Promise.all([Lock.get(), get('./' + SEALED).then(res => res.arrayBuffer())])
            .then(([key, sealed]) => Lock.open(sealed, key))
            .then(({ app }) => plain(cache, OPEN).then(() => Promise.all(Object.entries(app).map(([url, file]) =>
                cache.put(url, new Response(file.base64 ? Uint8Array.from(atob(file.base64), c => c.charCodeAt(0)) : file.text, { headers: { 'Content-Type': file.type } }))))));
    });
}

self.addEventListener('install', e => {
    e.waitUntil(fill().then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
    e.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

const saved = req => caches.open(CACHE).then(c => c.match(req, { ignoreVary: true, ignoreSearch: true }));

self.addEventListener('fetch', e => {
    if (e.request.method !== 'GET') return;
    if (new URL(e.request.url).origin !== location.origin) return;
    const opening = e.request.mode === 'navigate';
    e.respondWith(saved(e.request).then(hit => {
        if (hit) return hit;
        const again = SEALED ? fill().then(() => saved(e.request)).catch(() => undefined) : Promise.resolve();
        return again.then(r => r || fetch(e.request).catch(() => (opening ? saved('./index.html') : undefined)))
            .then(r => r || Response.error());
    }));
});

self.addEventListener('push', e => {
    let m = {};
    try { m = e.data.json(); } catch (err) { /* said below in general terms */ }
    e.waitUntil(self.registration.showNotification(m.title || 'AutoCare', {
        body: m.body || 'Something is due. Open the app to see it.', icon: './icon-192.png', badge: './icon-192.png',
        tag: m.key || 'autocare', data: { open: m.open || '' }
    }));
});

self.addEventListener('notificationclick', e => {
    e.notification.close();
    const open = (e.notification.data || {}).open || '';
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
        if (!windows.length) return self.clients.openWindow('./' + (open ? '#open=' + open : ''));
        return windows[0].focus().then(w => (w || windows[0]).postMessage({ open }));
    }));
});
