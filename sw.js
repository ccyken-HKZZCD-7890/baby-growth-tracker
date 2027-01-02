/* ==========================================================================
   BB成長記錄表 v1.5.8e — sw.js（保留 ?v= 版本鍵＋弱網逾時快退＋防新舊混載 Service Worker）
   1. 靜態資源保留 ?v= 版本參數作快取鍵，避免舊 SW 攔截新版 JS/CSS 派錯舊檔
   2. 拆開核心程式碼（嚴格齊備）與圖示資源（盡力快取），防止單一圖示偶發超時卡死升級
   3. 內置 Network Timeout 及 SKIP_WAITING 訊息接收，配合前端自動更新／提示刷新
   ========================================================================== */

const APP_VER = '1.5.8e';
const CACHE_NAME = 'baby-tracker-shell-v' + APP_VER;
const NETWORK_TIMEOUT_MS = 3500;
const PRECACHE_TIMEOUT_MS = 12000;

const PRECACHE_CORE = [
  './',
  './index.html',
  './base.css?v=' + APP_VER,
  './charts-growth.css?v=' + APP_VER,
  './diaper-plugin.css?v=' + APP_VER,
  './core/app-shell.js?v=' + APP_VER,
  './core/utils-constants.js',
  './core/utils-domain.js',
  './core/utils-diaper.js',
  './core/utils-doctor.js',
  './core/utils-views.js',
  './core/utils.js',
  './core/form-widgets.js',
  './core/db.js',
  './core/photo.js',
  './core/sync.js',
  './core/whitenoise-engine.js',
  './core/diaper-ocr.js',
  './core/shell-ui.js',
  './core/shell-modals.js',
  './core/shell-modal-edit.js',
  './modules/mod-record.js?v=v' + APP_VER,
  './modules/mod-timeline.js?v=v' + APP_VER,
  './modules/mod-history.js?v=v' + APP_VER,
  './modules/mod-charts.js?v=v' + APP_VER,
  './modules/mod-growth.js?v=v' + APP_VER,
  './modules/mod-growth-chart.js?v=v' + APP_VER,
  './modules/mod-more.js?v=v' + APP_VER,
  './modules/mod-whitenoise.js?v=v' + APP_VER,
  './modules/mod-bag.js?v=v' + APP_VER,
  './modules/mod-diaper.js?v=v' + APP_VER,
  './modules/mod-doctor.js?v=v' + APP_VER,
  './modules/mod-newborn-todo.js?v=v' + APP_VER,
  './modules/mod-quick-settings.js?v=v' + APP_VER,
  './modules/mod-record-panels.js',
  './modules/mod-growth-vaccine.js',
  './modules/mod-diaper-ocr-ui.js',
  './modules/mod-diaper-stock.js'
];

const PRECACHE_OPTIONAL = [
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

function toCleanCacheKey(rawUrl) {
  const u = new URL(rawUrl, self.location.href);
  return u.origin + u.pathname;
}

function toVersionedCacheKey(rawUrl) {
  const u = new URL(rawUrl, self.location.href);
  const v = u.searchParams.get('v');
  return v ? (u.origin + u.pathname + '?v=' + encodeURIComponent(v)) : (u.origin + u.pathname);
}

function fetchWithTimeout(req, timeoutMs, cacheMode = 'no-cache') {
  if (typeof AbortController === 'undefined') {
    return fetch(req, { cache: cacheMode });
  }
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(req, { signal: controller.signal, cache: cacheMode }).finally(() => clearTimeout(timerId));
}

function precacheAsset(cache, assetUrl) {
  const req = new Request(assetUrl, { cache: 'reload' });
  return fetchWithTimeout(req, PRECACHE_TIMEOUT_MS, 'reload').then((resp) => {
    if (!resp || !resp.ok) throw new Error('Precache failed: ' + assetUrl);
    return cache.put(toVersionedCacheKey(assetUrl), resp);
  });
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(PRECACHE_CORE.map((assetUrl) => precacheAsset(cache, assetUrl)))
          .then(() => Promise.all(
            PRECACHE_OPTIONAL.map((assetUrl) => precacheAsset(cache, assetUrl).catch(() => null))
          ))
      )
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
  if (url.pathname.endsWith('/sw.js')) return;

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

  // Static assets: preserve ?v= in Cache-First lookup so old SW never serves stale versioned JS/CSS
  const assetKey = toVersionedCacheKey(req.url);
  event.respondWith(
    caches.match(assetKey).then((cached) => {
      if (cached) return cached;
      return fetchWithTimeout(req, NETWORK_TIMEOUT_MS)
        .then((networkResp) => {
          if (networkResp && networkResp.status === 200 && networkResp.type === 'basic') {
            const clone = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(assetKey, clone)).catch(() => {});
          }
          return networkResp;
        })
        .catch(() => caches.match(cleanCacheKey).then((fallback) => (
          fallback || caches.match(req, { ignoreSearch: true }) || new Response('Offline', { status: 503, statusText: 'Offline' })
        )));
    })
  );
});
