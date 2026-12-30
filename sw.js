/* ==========================================================================
   BB成長記錄表 v1.5.7s — sw.js（離線優先＋弱網逾時快退＋防新舊混載 Service Worker）
   1. 安裝時以 cache: 'reload' 繞過瀏覽器舊 HTTP 快取預先拉齊全站檔案，杜絕升級瞬間新 JS 配舊 CSS 混載
   2. 內置 3.5 秒 Network Timeout：喺健康院地庫、升降機或地鐵「假連網 (Lie-Fi)」時即時回退本機快取
   ========================================================================== */

const CACHE_NAME = 'baby-tracker-shell-v1.5.7s';
const NETWORK_TIMEOUT_MS = 3500;

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './base.css?v=1.5.7s',
  './charts-growth.css?v=1.5.7s',
  './diaper-plugin.css?v=1.5.7s',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './core/utils-constants.js',
  './core/utils-domain.js',
  './core/utils-diaper.js',
  './core/utils-views.js',
  './core/utils.js',
  './core/db.js',
  './core/photo.js',
  './core/sync.js',
  './core/whitenoise-engine.js',
  './core/diaper-ocr.js',
  './core/shell-ui.js',
  './core/shell-modals.js',
  './core/shell-modal-edit.js',
  './core/app-shell.js',
  './modules/mod-record.js',
  './modules/mod-record-panels.js',
  './modules/mod-timeline.js',
  './modules/mod-history.js',
  './modules/mod-charts.js',
  './modules/mod-growth.js',
  './modules/mod-growth-vaccine.js',
  './modules/mod-growth-chart.js',
  './modules/mod-more.js',
  './modules/mod-doctor.js',
  './modules/mod-newborn-todo.js',
  './modules/mod-quick-settings.js',
  './modules/mod-whitenoise.js',
  './modules/mod-bag.js',
  './modules/mod-diaper.js',
  './modules/mod-diaper-ocr-ui.js',
  './modules/mod-diaper-stock.js'
];

function toCleanCacheKey(rawUrl) {
  const u = new URL(rawUrl, self.location.href);
  return u.origin + u.pathname;
}

function fetchWithTimeout(req, timeoutMs) {
  if (typeof AbortController === 'undefined') {
    return fetch(req, { cache: 'no-cache' });
  }
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(req, { signal: controller.signal, cache: 'no-cache' }).finally(() => clearTimeout(timerId));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(
        PRECACHE_ASSETS.map((assetUrl) =>
          fetch(new Request(assetUrl, { cache: 'reload' })).then((resp) => {
            if (!resp || !resp.ok) throw new Error('Precache failed: ' + assetUrl);
            return cache.put(toCleanCacheKey(assetUrl), resp);
          })
        )
      ))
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
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const cleanCacheKey = toCleanCacheKey(req.url);

  // Navigation & test suite requests: Network-First with timeout so app updates and tests arrive promptly
  if (req.mode === 'navigate' || url.pathname.includes('/tests/')) {
    event.respondWith(
      fetchWithTimeout(req, NETWORK_TIMEOUT_MS)
        .then((networkResp) => {
          if (networkResp && networkResp.status === 200 && networkResp.type === 'basic') {
            const clone = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(cleanCacheKey, clone)).catch(() => {});
          }
          return networkResp;
        })
        .catch(() => caches.match(cleanCacheKey).then((cached) => (
          cached || caches.match(toCleanCacheKey('./index.html')) || new Response('Offline', { status: 503, statusText: 'Offline' })
        )))
    );
    return;
  }

  // Static versioned assets (.js, .css, .png, .webmanifest): Cache-First for instant cold start
  event.respondWith(
    caches.match(cleanCacheKey).then((cached) => {
      if (cached) return cached;
      return fetchWithTimeout(req, NETWORK_TIMEOUT_MS)
        .then((networkResp) => {
          if (networkResp && networkResp.status === 200 && networkResp.type === 'basic') {
            const clone = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(cleanCacheKey, clone)).catch(() => {});
          }
          return networkResp;
        })
        .catch(() => new Response('Offline', { status: 503, statusText: 'Offline' }));
    })
  );
});
