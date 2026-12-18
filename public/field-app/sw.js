const CACHE_NAME = 'agronavis-field-app-v2';
const APP_SHELL = [
  '/field-app/',
  '/field-app/index.html',
  '/field-app/styles.css',
  '/field-app/manifest.webmanifest',
  '/field-app/js/main.js',
  '/field-app/js/api.js',
  '/field-app/js/crypto.js',
  '/field-app/js/storage.js',
  '/field-app/js/sync.js',
  '/field-app/js/types.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never cache API responses, auth calls, health probes, or config.json.
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/health' ||
    url.pathname === '/field-app/config.json'
  ) {
    return;
  }

  // Network-first for the app shell: offline launches still work from cache,
  // but a deployed build does not remain pinned to stale JavaScript forever.
  if (url.pathname.startsWith('/field-app')) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(req);
          if (response.ok) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(req, response.clone());
          }
          return response;
        } catch {
          const cached = await caches.match(req);
          if (cached) return cached;
          if (req.mode === 'navigate') {
            const shell = await caches.match('/field-app/index.html');
            if (shell) return shell;
          }
          return Response.error();
        }
      })(),
    );
  }
});
