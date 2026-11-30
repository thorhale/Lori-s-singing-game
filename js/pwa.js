// Offline + install plumbing, modelled on the Psychro planner:
//   - registers sw.js and keeps asking whether a new version exists (on load,
//     when the app comes back to the foreground, and every 30 minutes);
//   - shows a toast with a one-tap Reload when a new version is ready;
//   - offers to install: the browser's own install prompt where it exists,
//     plus a direct link to the Android app (.apk) built by GitHub Actions.
// Inside the Android app (Capacitor) none of this applies: its files ship
// inside the app, so it skips the worker and the banner entirely.

// Served from this same site (the Pages deploy copies in the newest release):
// a github.com link opens in the GitHub app or an in-app browser on many
// phones and never downloads; a same-site file downloads like any other.
export const APK_URL = 'lori-singing-game.apk';

const DISMISS_KEY = 'lori.installDismissed';
const DISMISS_DAYS = 30;

export const isNativeApp = () => !!window.Capacitor?.isNativePlatform?.();
const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const isAndroid = () => /Android/i.test(navigator.userAgent);
const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent);

function toast(text, action) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.querySelector('.toast-text').textContent = text;
  const btn = el.querySelector('.toast-action');
  btn.textContent = action.label;
  btn.onclick = action.onClick;
  el.classList.remove('hidden');
}

// Raw (unbuilt) copies cannot list every module in sw.js, so hand the worker
// everything this page actually loaded.
function warmCache(worker) {
  if (!worker) return;
  const urls = [location.href, ...performance.getEntriesByType('resource')
    .map((r) => r.name).filter((u) => u.startsWith(location.origin))];
  worker.postMessage({ type: 'warm', urls: [...new Set(urls)] });
}

export function registerWorker() {
  if (isNativeApp() || !('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;

  navigator.serviceWorker.ready.then((reg) => {
    if (document.readyState === 'complete') warmCache(reg.active);
    else window.addEventListener('load', () => warmCache(reg.active), { once: true });
  });

  navigator.serviceWorker.register('sw.js').then((reg) => {
    let told = false;
    const offerReload = () => {
      if (told) return;
      told = true;
      toast('A new version is ready.', { label: 'Reload', onClick: () => location.reload() });
    };
    // A new worker may already be waiting by the time this runs.
    if (reg.waiting && navigator.serviceWorker.controller) offerReload();
    reg.addEventListener('updatefound', () => {
      const next = reg.installing;
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && navigator.serviceWorker.controller) offerReload();
      });
    });
    const check = () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    setInterval(check, 30 * 60 * 1000);
  }).catch(() => { /* offline support is an enhancement; the game runs without it */ });
}

export function offerInstall() {
  if (isNativeApp() || isStandalone() || !location.protocol.startsWith('http')) return;
  const banner = document.getElementById('install-banner');
  if (!banner) return;
  try {
    const t = +(localStorage.getItem(DISMISS_KEY) ?? 0);
    if (t && Date.now() - t < DISMISS_DAYS * 86400000) return;
  } catch { /* storage blocked: just show it */ }

  const title = document.getElementById('install-title');
  const sub = document.getElementById('install-sub');
  const go = document.getElementById('install-go');
  const apk = document.getElementById('install-apk');
  apk.href = APK_URL;
  apk.setAttribute('download', 'lori-singing-game.apk');
  apk.classList.toggle('hidden', !isAndroid());
  const show = () => banner.classList.remove('hidden');

  document.getElementById('install-dismiss').addEventListener('click', () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ignore */ }
    banner.classList.add('hidden');
  });

  if (isIOS()) {
    title.textContent = 'Add to Home Screen';
    sub.textContent = 'Tap Share, then “Add to Home Screen”. Opens full screen, works offline.';
    go.classList.add('hidden');
    show();
    return;
  }

  let prompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
    go.classList.remove('hidden');
    show();
  });
  go.addEventListener('click', async () => {
    if (!prompt) return;
    prompt.prompt();
    await prompt.userChoice.catch(() => {});
    prompt = null;
    banner.classList.add('hidden');
  });
  window.addEventListener('appinstalled', () => banner.classList.add('hidden'));

  // The browser only fires beforeinstallprompt when its own rules are met, so
  // on Android still offer the .apk shortly after load.
  setTimeout(() => {
    if (prompt || !isAndroid()) return;
    sub.textContent = 'Download the Android app, or use ⋮ → “Install app” in Chrome.';
    go.classList.add('hidden');
    show();
  }, 3000);
}
