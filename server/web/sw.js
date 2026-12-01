/* sw.js — PWA-Service-Worker fürs Web-Dashboard.
 * WICHTIG: VERSION bei jedem Release anpassen — der Cache-Name hängt daran, damit das
 * neue SW bei activate alle alten Caches löscht (sonst serviert ein aktiver alter SW
 * ewig die gecachten alten Assets, z. B. app.js — Symptom: UI "blinkt" dann alt).
 * Strategie: Shell (HTML/CSS/JS/manifest) network-first (Updates kommen sofort durch,
 * offline Fallback auf Cache), Icons + /vendor/ cache-first, API/Auth/Downloads network-only.
 * Burn-/Kalender-Daten liegen sowieso nur in der Extension, nie hier. */
const VERSION = '0.4.1'; // Cache-Buster: pro Release erhöhen, damit das neue SW alte Caches löscht
const CACHE = 'office-buddy-' + VERSION;
const SHELL = [
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/admin.html',
  '/admin.js',
  '/admin/sprites.html',
  '/admin/sprites.js',
  '/social.html',
  '/social.js',
  '/e2e.js',
  '/manifest.webmanifest',
  '/icons/favicon-32.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];
const SHELL_SET = new Set(SHELL);

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function networkFirst(request) {
  return fetch(request).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(request, copy));
    }
    return res;
  }).catch(() => caches.match(request).then((hit) => hit || (request.mode === 'navigate' ? caches.match('/index.html') : Response.error())));
}

function cacheFirst(request) {
  return caches.match(request).then((hit) => hit || fetch(request).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(request, copy));
    }
    return res;
  }));
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // API/Auth/Verbinden/Downloads: immer frisch aus dem Netz (nie cachen)
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') ||
      url.pathname.startsWith('/extension/') || url.pathname.startsWith('/download/')) {
    return;
  }
  if (SHELL_SET.has(url.pathname) || url.pathname.endsWith('.html') ||
      url.pathname.endsWith('.css') || url.pathname.endsWith('.js') || url.pathname.endsWith('.webmanifest')) {
    e.respondWith(networkFirst(e.request));
  } else {
    // Icons, /vendor/, Sonstiges: cache-first
    e.respondWith(cacheFirst(e.request));
  }
});
