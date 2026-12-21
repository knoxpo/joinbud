import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { root } from './program';

/** Dark teal of the docs theme, for the install splash screen and the window title bar. */
const background = '#0e1a1c';

/**
 * Make the docs installable and readable offline: a web app manifest, its icons, and a service
 * worker. Every path is relative, so the site works under any `DOCS_BASE`.
 */
export async function writePwa(output: string, version: string) {
  await mkdir(join(output, 'icons'), { recursive: true });
  const icons = ['logo-192.png', 'logo-512.png', 'logo-maskable-512.png', 'logo.svg'];
  for (const icon of icons) await copyFile(join(root, 'assets', icon), join(output, 'icons', icon));
  await writeFile(
    join(output, 'manifest.webmanifest'),
    JSON.stringify(
      {
        id: './',
        name: 'Joinbud',
        short_name: 'Joinbud',
        description:
          'Documentation for Joinbud: signals, dependency injection, forms, routing and SSR, plus React in a native window.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: background,
        theme_color: background,
        icons: [
          { src: 'icons/logo-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/logo-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/logo-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          { src: 'icons/logo.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      null,
      2,
    ),
  );
  // A new cache name per build, so a deploy replaces what an older one cached.
  const cache = `joinbud-docs-${version}-${Date.now().toString(36)}`;
  await writeFile(join(output, 'sw.js'), serviceWorker(cache));
}

/**
 * Hashed build assets never change, so they are served from the cache first. Everything else
 * (pages, reference.json, figures, Markdown) comes from the network when it can and falls back
 * to the last copy, and a page never visited falls back to the app shell, which routes it.
 */
const serviceWorker = (cache: string) => `const CACHE = ${JSON.stringify(cache)};
const SHELL = ['./', './reference.json', './manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((store) => store.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('joinbud-docs-') && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function fromCache(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
  return response;
}

async function fromNetwork(request) {
  try {
    const response = await fetch(request);
    if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
    return response;
  } catch (error) {
    const hit = await caches.match(request);
    if (hit) return hit;
    if (request.mode === 'navigate') {
      const shell = await caches.match(new URL('./', self.registration.scope));
      if (shell) return shell;
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const hashed = /\\/assets\\/[^/]+-[\\w-]{8,}\\.\\w+$/.test(url.pathname);
  event.respondWith(hashed ? fromCache(request) : fromNetwork(request));
});
`;
