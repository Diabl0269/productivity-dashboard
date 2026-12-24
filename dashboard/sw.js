/* Service worker — caches the dashboard shell for offline / installable PWA use.
   API routes and tasks.json are network-only (they need the live server). */

const CACHE = 'productivity-shell-v17';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './styles/base.css',
  './styles/tasks.css',
  './styles/memory.css',
  './styles/modal.css',
  './styles/task-detail.css',
  './styles/misc.css',
  './styles/global-memory.css',
  './styles/settings.css',
  './styles/projects.css',
  './styles/mobile.css',
  './styles/run-plan.css',
  './styles/checks.css',
  './styles/answer-toasts.css',
  './styles/metrics.css',
  './styles/automations.css',
  './styles/home-runs-jobs.css',
  './styles/home.css',
  './styles/home-lanes.css',
  './styles/home-running.css',
  './styles/home-usage.css',
  './styles/home-pages.css',
  './styles/home-notes.css',
  './styles/home-runs.css',
  './styles/home-palette.css',
  './styles/home-tickets.css',
  './styles/home-overview.css',
  './styles/home-autorun.css',
  './styles/home-map.css',
  './styles/layout.css',
  './js/main.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never cache API / live data
  if (url.pathname.startsWith('/api/')) return;
  // Live data files — always fetch from network (stale cache caused move flicker)
  if (url.pathname.endsWith('/tasks.json') || url.pathname.endsWith('/config.json')) return;

  // Navigations: network first, fall back to cached shell
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Same-origin static assets: network first, cache only when offline. Stale-while-revalidate
  // served the previous build's JS on the first load after an update (PRO19).
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(req, clone));
        }
        return res;
      }).catch(() => caches.match(req))
    );
  }
});
