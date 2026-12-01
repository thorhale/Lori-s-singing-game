// Offline cache for Lori's Singing Game.
//
// Built copies (scripts/build.mjs -> www/) stamp BUILD with package version + git SHA
// and inject the complete precache manifest. A newly installed worker waits until the
// user taps "Reload" (sending SKIP_WAITING) so an active singing session never mixes
// old and new modules mid-round.

const BUILD = '__BUILD_VERSION__';
const RAW = BUILD.charAt(0) === '_';
const RAW_VERSION = 'raw-v3';
const CACHE = 'lori-singing-' + (RAW ? RAW_VERSION : BUILD);

const PRECACHE = [
  /*__PRECACHE__*/
];
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg'];
const ASSETS = PRECACHE.length ? PRECACHE : SHELL;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      Promise.all(ASSETS.map((url) =>
        fetch(new Request(url, { cache: 'reload' }))
          .then((res) => (res.ok ? c.put(url, res) : undefined))
          .catch(() => {}))),
    ).then(() => {
      // Raw dev copies or first installs activate immediately; updates to an
      // already-controlled page wait cleanly for the user's Reload tap.
      if (RAW || !self.registration.active) return self.skipWaiting();
    }),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  const { type, urls } = e.data ?? {};
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (type !== 'warm' || !Array.isArray(urls)) return;
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(urls.map((u) =>
    c.match(u).then((hit) => hit || fetch(u)
      .then((r) => (r.ok ? c.put(u, r) : undefined))
      .catch(() => {}))))));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isFont = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !isFont) return;
  if (url.pathname.endsWith('.apk')) return;

  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: sameOrigin });
    if (hit && sameOrigin && !RAW) return hit;

    const refresh = fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        e.waitUntil(cache.put(req, copy));
      }
      return res;
    });
    if (hit) {
      e.waitUntil(refresh.then(() => undefined, () => undefined));
      return hit;
    }
    return refresh;
  }));
});
