// Offline support: try the network first (so updates show up), fall back to the cache when offline.
// On thievery.co.uk several toys share one origin, so this worker only ever
// touches caches whose names start with its own prefix.
const PREFIX = 'ripple-tank-';
const CACHE = PREFIX + 'v5';
const CORE = ['./', './index.html', './app.js', './sim.js', './daily.js', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    // Fetch by URL: a script's own request is "no-cors", which refuses the
    // revalidating cache mode; a same-origin URL fetch accepts it.
    fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)))
  );
});
