
const Lock = {
    FILE: 'app-key.json',
    DB: 'autocare_lock',

    bytes(key) {
        const text = String(key || '').replace(/\s/g, '');
        if (!/^[\w-]{43}$/.test(text)) return null;
        return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
    },

    _store(mode, fn) {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(this.DB, 1);
            req.onupgradeneeded = () => req.result.createObjectStore('key');
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
                const db = req.result, ask = fn(db.transaction('key', mode).objectStore('key'));
                ask.onsuccess = () => { db.close(); resolve(ask.result); };
                ask.onerror = () => { db.close(); reject(ask.error); };
            };
        });
    },
    get() { return this._store('readonly', s => s.get('key')).then(k => k || ''); },
    put(key) { const text = String(key).replace(/\s/g, ''); return this._store('readwrite', s => s.put(text, 'key')).then(() => text); },

    _decrypt(bytes, key) {
        const raw = this.bytes(key);
        if (!raw) return Promise.reject(new Error('no key'));
        return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
            .then(k => crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, k, bytes.slice(12)));
    },
    open(buffer, key) {
        return this._decrypt(new Uint8Array(buffer), key)
            .then(zip => new Response(new Blob([zip]).stream().pipeThrough(new DecompressionStream('gzip'))).json());
    },
    fits(key, probe) {
        return this._decrypt(Uint8Array.from(atob(probe), c => c.charCodeAt(0)), key).then(() => true, () => false);
    },

    fromFolder(ask) {
        let s = null;
        try { s = JSON.parse(localStorage.getItem('autocare_sync')); } catch (e) { /* not set up */ }
        if (!s || !s.token || !s.owner || !s.repo) return Promise.resolve('');
        return ask(`https://api.github.com/repos/${s.owner}/${s.repo}/contents/${this.FILE}`,
            { headers: { Authorization: 'Bearer ' + s.token, Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' })
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(file => (this.bytes(file.key) ? file.key : ''));
    },

    keep(ask) {
        return this.get().then(k => k || this.fromFolder(ask).then(found => (found ? this.put(found) : ''))).then(k => !!k, () => false);
    },

    NOTE: 'autocare_lock',
    report(hasKey) {
        if (!hasKey || typeof caches === 'undefined' || !navigator.serviceWorker || !navigator.serviceWorker.controller) return Promise.resolve(false);
        return caches.keys().then(names => {
            const mine = names.filter(n => /^autocare-v\d+$/.test(n));
            if (mine.length !== 1 || localStorage.getItem(this.NOTE) === mine[0]) return false;
            localStorage.setItem(this.NOTE, mine[0]);
            return true;
        }, () => false);
    }
};
