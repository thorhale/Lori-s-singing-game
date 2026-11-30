// Offline cache for Lori's Singing Game (same scheme as the Psychro planner).
//
// Built copies (scripts/build.mjs → www/) have BUILD stamped with the version
// and git SHA, so every deploy gets a fresh cache name: the new worker
// downloads the complete file list into its own cache, then deletes the old
// one. All files therefore come from ONE build — an update can never mix old
// and new modules — and the page shows "A new version is ready — Reload".
//
// The raw repo can also be served directly (local preview, or a Pages site
// still set to "deploy from branch"). There the placeholders survive, so the
// worker falls back to RAW_VERSION and stale-while-revalidate: every online
// visit refreshes the cache in the background, so a raw copy can never get
// stuck on an old version either.

const BUILD = '__BUILD_VERSION__';
const RAW = BUILD.charAt(0) === '_';
const RAW_VERSION = 'raw-v2';
const CACHE = 'lori-singing-' + (RAW ? RAW_VERSION : BUILD);

// The build replaces the marker with every file in www/. A raw copy has only
// the shell here; the page sends the rest via the 'warm' message below.
const PRECACHE = [
  /*__PRECACHE__*/
];
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg'];
const ASSETS = PRECACHE.length ? PRECACHE : SHELL;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      Promise.all(ASSETS.map((url) =>
        // `reload` skips the HTTP cache: a new build must not be filled with
        // copies the browser cached from the previous one.
        fetch(new Request(url, { cache: 'reload' }))
          .then((res) => (res.ok ? c.put(url, res) : undefined))
          .catch(() => { /* one miss must not abort the whole install */ }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Raw copies: cache what the page actually loaded, since the shell list
// cannot name every module.
self.addEventListener('message', (e) => {
  const { type, urls } = e.data ?? {};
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
  // The Android app download is large and only fetched once: never cache it.
  if (url.pathname.endsWith('.apk')) return;

  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: sameOrigin });
    // A built copy serves its own cache as-is: the whole file set belongs to
    // one version and is replaced together by the next worker.
    if (hit && sameOrigin && !RAW) return hit;

    // Raw copies and fonts: stale-while-revalidate. Cache writes ride on
    // waitUntil — an unawaited put can be dropped when the worker goes idle,
    // which only shows up later, offline, as a missing file.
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
