// Lets the installed console open when the server cannot be reached, and say so. It keeps the
// files of the console only. What the server answers below /api is private and never kept.
const CACHE = 'joinbud-gate';
const FILES = [
  '/',
  '/app.js',
  '/app.css',
  '/gate.svg',
  '/Geist-Variable.woff2',
  '/GeistMono-Variable.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** The server first, so that the console is always the one of the running version. */
async function answer(request, file) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(file, response.clone());
    return response;
  } catch (error) {
    const kept = await cache.match(file);
    if (kept) return kept;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  if (pathname === '/api' || pathname.startsWith('/api/')) return;
  // Every page is the same file. Its address can hold names, so it is not kept.
  const file = request.mode === 'navigate' ? '/' : pathname;
  if (FILES.includes(file)) event.respondWith(answer(request, file));
});
