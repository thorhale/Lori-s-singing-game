// Offline support. Everything the game needs is cached on first visit, then
// served "stale-while-revalidate": instantly from the cache, while a fresh
// copy is fetched in the background for next time. So new versions arrive on
// the following launch without anyone having to bump a version number.

const CACHE = 'lori-singing-v1';
const CORE = [
  './',
  './index.html',
  './css/style.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/clefs.js',
  './js/game.js',
  './js/instruments.js',
  './js/main.js',
  './js/mirror.js',
  './js/notes.js',
  './js/pitch.js',
  './js/rangefinder.js',
  './js/scalestaff.js',
  './js/staff.js',
  './js/star3d.js',
  './js/theory.js',
  './js/torus3d.js',
  './vendor/three/addons/postprocessing/EffectComposer.js',
  './vendor/three/addons/postprocessing/MaskPass.js',
  './vendor/three/addons/postprocessing/OutputPass.js',
  './vendor/three/addons/postprocessing/Pass.js',
  './vendor/three/addons/postprocessing/RenderPass.js',
  './vendor/three/addons/postprocessing/ShaderPass.js',
  './vendor/three/addons/postprocessing/UnrealBloomPass.js',
  './vendor/three/addons/shaders/CopyShader.js',
  './vendor/three/addons/shaders/LuminosityHighPassShader.js',
  './vendor/three/addons/shaders/OutputShader.js',
  './vendor/three/three.module.min.js',
  './assets/samples/A2.mp3',
  './assets/samples/A3.mp3',
  './assets/samples/A4.mp3',
  './assets/samples/A5.mp3',
  './assets/samples/C3.mp3',
  './assets/samples/C4.mp3',
  './assets/samples/C5.mp3',
  './assets/samples/C6.mp3',
  './assets/samples/Ds3.mp3',
  './assets/samples/Ds4.mp3',
  './assets/samples/Ds5.mp3',
  './assets/samples/Fs2.mp3',
  './assets/samples/Fs3.mp3',
  './assets/samples/Fs4.mp3',
  './assets/samples/Fs5.mp3',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !isFont) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: sameOrigin });
    const fresh = fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    }).catch(() => cached);
    return cached || fresh;
  })());
});
