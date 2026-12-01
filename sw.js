/* ==========================================================================
   BB成長記錄表 v1.0 — sw.js（離線優先 Service Worker）
   必須置於專案根目錄，安裝時預先快取全站 core/ 與 modules/ 檔案，
   確保飛機模式或訊號不良下首次點擊未開啟過嘅動態分頁一樣流暢載入
   ========================================================================== */

const CACHE_NAME = 'baby-tracker-shell-v1.0';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './core/utils.js',
  './core/db.js',
  './core/photo.js',
  './core/sync.js',
  './core/app-shell.js',
  './modules/mod-record.js',
  './modules/mod-timeline.js',
  './modules/mod-history.js',
  './modules/mod-charts.js',
  './modules/mod-growth.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Never intercept non-GET or cross-origin requests (e.g. Google Apps Script POST)
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with immediate cache fallback for GitHub Pages fast updates + 100% offline safety
  event.respondWith(
    fetch(req)
      .then((networkResp) => {
        if (networkResp && networkResp.status === 200 && networkResp.type === 'basic') {
          const clone = networkResp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return networkResp;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((cached) => {
        if (cached) return cached;
        if (req.mode === 'navigate') return caches.match('./index.html');
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      }))
  );
});