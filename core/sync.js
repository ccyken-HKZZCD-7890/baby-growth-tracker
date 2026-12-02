/* ==========================================================================
   BB成長記錄表 v1.1 — core/sync.js（Google Sheets 即時同步＋Drive 冷封存引擎）
   升級：
   1. 計時／記錄 0 秒即推（immediate）＋日常背景同步瘦身（無改動時跳過 syncGrowth 快一倍）
   2. 動態加速輪詢：計時進行中每 8 秒同步一次，平時閒置每 15 秒同步一次
   3. 儲存前極速對數 syncFastCheck（3 秒逾時保護＋排隊共用進行中請求，收得差唔會卡死）
   4. 固定計時 Session ID (sess_feed_* / sess_sleep_*) ＋防殭屍計時器自動歸零
   ========================================================================== */

import {
  mergeRecordsById,
  mergeGrowthItems,
  mergeTimers,
  mergeCustomTypes,
  mergeHandover,
  applyRemotePurgeMeta,
  pruneRecordsForArchive,
  createEmptyHandover,
  createIdleTimer,
  getActiveRecords
} from './utils.js';

const POLL_MS_ACTIVE_TIMER = 8000;
const POLL_MS_IDLE = 15000;
const DEFAULT_FETCH_TIMEOUT_MS = 15000;

/**
 * 產生計時器專屬嘅確定性記錄 ID，確保就算兩部手機斷網同時完成同一節計時，
 * 連網合併時仍會自動合併為 1 筆記錄，絕不產生重複食奶／瞓覺。
 */
export function buildSessionRecordId(kind, startTime) {
  const safeKind = kind === 'sleep' ? 'sleep' : 'feed';
  const ts = Math.floor(Number(startTime));
  if (!Number.isFinite(ts) || ts <= 0) return '';
  return 'sess_' + safeKind + '_' + ts;
}

/**
 * 檢查記錄清單中是否已存在對應計時區段（同一固定 ID 或相同開始時間 ±2 秒）嘅有效記錄
 */
export function findCompletedSessionRecord(records, kind, startTime) {
  const ts = Math.floor(Number(startTime));
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const targetId = buildSessionRecordId(kind, ts);
  const active = getActiveRecords(records);

  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (!r) continue;
    if (r.id === targetId) return r;
    if (r.category === kind && Number.isFinite(r.startTime) && Math.abs(r.startTime - ts) <= 2000) {
      return r;
    }
  }
  return null;
}

/**
 * 防殭屍計時器校正：
 * 若某計時器（running / stopped）對應嘅固定計時記錄已經存在於 records，
 * 代表另一部手機已經完成並儲存該節計時，立即將殘留計時器強制歸零。
 */
export function reconcileTimersWithRecords(timers, records, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const next = {
    feed: timers && timers.feed ? { ...timers.feed } : createIdleTimer(0),
    sleep: timers && timers.sleep ? { ...timers.sleep } : createIdleTimer(0)
  };
  const clearedKinds = [];

  ['feed', 'sleep'].forEach((kind) => {
    const t = next[kind];
    if (t && t.status !== 'idle' && Number.isFinite(t.startTime) && t.startTime > 0) {
      const completed = findCompletedSessionRecord(records, kind, t.startTime);
      if (completed) {
        next[kind] = createIdleTimer(Math.max(now, (Number(t.updatedAt) || 0) + 1));
        clearedKinds.push({ kind, record: completed });
      }
    }
  });

  return { timers: next, clearedKinds };
}

export function createSyncEngine({ db, getState, onMerged, onStatusChange }) {
  let syncing = false;
  let activeSyncPromise = null;
  let pollTimerId = null;
  let debounceTimer = null;
  let lastError = '';
  let lastSuccessfulPullAt = 0;
  let autoSyncStarted = false;

  let cachedConfig = {
    url: '',
    secret: '',
    deviceName: '',
    lastSyncAt: 0,
    lastPurgedAt: 0,
    lastBackupAt: 0,
    dirty: false,
    growthDirty: false
  };

  function isConfigured(cfg) {
    const c = cfg || cachedConfig;
    return Boolean(c && c.url && /^https:\/\/script\.google\.com\//.test(c.url) && c.secret);
  }

  function emitStatus(state, text) {
    if (typeof onStatusChange === 'function') {
      onStatusChange({ state, text, lastError });
    }
  }

  async function loadConfigFromDb() {
    cachedConfig = await db.getSyncConfig();
    return cachedConfig;
  }

  function refreshBadge() {
    if (!isConfigured(cachedConfig)) {
      emitStatus('offline', '單機離線');
      return;
    }
    if (syncing) {
      emitStatus('syncing', '同步中…');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      emitStatus('pending', (cachedConfig.dirty || cachedConfig.growthDirty) ? '離線待傳' : '離線');
      return;
    }
    if (lastError) {
      emitStatus('error', '同步異常');
      return;
    }
    if (cachedConfig.dirty || cachedConfig.growthDirty) {
      emitStatus('pending', '待補傳');
      return;
    }
    emitStatus('synced', '已同步');
  }

  function getCurrentPollIntervalMs() {
    try {
      const snap = getState();
      const t = snap && snap.timers ? snap.timers : null;
      const anyActive = Boolean(
        t && (
          (t.feed && t.feed.status !== 'idle') ||
          (t.sleep && t.sleep.status !== 'idle')
        )
      );
      return anyActive ? POLL_MS_ACTIVE_TIMER : POLL_MS_IDLE;
    } catch (_) {
      return POLL_MS_IDLE;
    }
  }

  function scheduleNextPoll() {
    if (pollTimerId) {
      window.clearTimeout(pollTimerId);
      pollTimerId = null;
    }
    if (!autoSyncStarted || !isConfigured(cachedConfig)) return;

    const delay = getCurrentPollIntervalMs();
    pollTimerId = window.setTimeout(async () => {
      if (!document.hidden && isConfigured(cachedConfig) && navigator.onLine !== false) {
        await syncNow({ silent: true, includeGrowth: false });
      }
      scheduleNextPoll();
    }, delay);
  }

  async function postGas(payload, timeoutMs) {
    const cfg = cachedConfig;
    if (!isConfigured(cfg)) {
      throw new Error('尚未設定 Google 同步網址或密碼');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('目前處於離線狀態');
    }

    const capMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : DEFAULT_FETCH_TIMEOUT_MS;

    let controller = null;
    let timer = null;
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timer = window.setTimeout(() => controller.abort(), capMs);
    }

    try {
      const resp = await fetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...payload, secret: cfg.secret }),
        redirect: 'follow',
        signal: controller ? controller.signal : undefined
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      if (!data || !data.ok) {
        throw new Error((data && data.error) || '伺服器回應格式無效');
      }
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('連線逾時');
      }
      throw err;
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  async function markDirtyAndSchedule(opts = {}) {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) return;
    if (opts.growth) cachedConfig.growthDirty = true;
    else cachedConfig.dirty = true;
    await db.saveSyncConfig(cachedConfig);
    refreshBadge();

    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    if (opts.immediate) {
      // 計時開始／停止／儲存記錄：0 秒即推，縮短跨手機延遲
      syncNow({
        silent: true,
        includeGrowth: Boolean(opts.growth),
        skipPhotos: Boolean(opts.skipPhotos)
      });
      scheduleNextPoll();
      return;
    }

    debounceTimer = window.setTimeout(() => {
      syncNow({ silent: true, includeGrowth: Boolean(opts.growth) });
    }, 600);
    scheduleNextPoll();
  }

  async function syncNow(opts = {}) {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      refreshBadge();
      return { ok: false, reason: 'not_configured', error: '尚未設定 Google 同步網址或密碼' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      refreshBadge();
      return { ok: false, reason: 'offline', error: '目前處於離線狀態，資料已安全存於本機 IndexedDB，連網會自動補傳' };
    }

    if (syncing && activeSyncPromise) {
      if (opts.waitIfBusy) {
        const waitMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : 3000;
        try {
          const raced = await Promise.race([
            activeSyncPromise,
            new Promise((resolve) => window.setTimeout(() => resolve({ ok: false, reason: 'timeout' }), waitMs))
          ]);
          return raced;
        } catch (_) {
          return { ok: false, reason: 'busy', error: '正在同步中…' };
        }
      }
      return { ok: false, reason: 'busy', error: '正在同步中…' };
    }

    const run = async () => {
      syncing = true;
      lastError = '';
      refreshBadge();

      const reqTimeout = opts.timeoutMs || DEFAULT_FETCH_TIMEOUT_MS;
      const shouldUploadPhotos = !opts.skipPhotos;
      const shouldSyncGrowth = Boolean(opts.includeGrowth || cachedConfig.growthDirty);

      try {
        // 1. Upload pending diaper photos (skipped during fast pre-save check for speed)
        if (shouldUploadPhotos) {
          const pendingPhotos = await db.getPendingPhotoUploads();
          for (let i = 0; i < pendingPhotos.length; i += 1) {
            const ph = pendingPhotos[i];
            if (!ph || !ph.dataUrl) continue;
            const b64 = ph.dataUrl.indexOf(',') > -1 ? ph.dataUrl.split(',')[1] : '';
            if (!b64) continue;
            try {
              const upRes = await postGas({
                action: 'uploadPhoto',
                photoId: ph.photoId,
                fileName: ph.fileName || (ph.photoId + '.jpg'),
                mimeType: 'image/jpeg',
                base64: b64
              }, DEFAULT_FETCH_TIMEOUT_MS);
              if (upRes && upRes.ok) {
                await db.markPhotoUploaded(ph.photoId, upRes.fileId || '');
              }
            } catch (_) {
              // Non-fatal: retry next sync
            }
          }
        }

        // 2. Sync hot daily records & shared timers/state
        const snapshot = getState();
        const data = await postGas({
          deviceName: cachedConfig.deviceName || '未命名裝置',
          clientTime: Date.now(),
          records: snapshot.records,
          timers: snapshot.timers,
          customTypes: snapshot.customTypes,
          handover: snapshot.handover || createEmptyHandover(0)
        }, reqTimeout);

        const latestLocal = getState();
        let baseLocalRecords = latestLocal.records;
        const remotePurge = data && data.purgeMeta ? data.purgeMeta : null;
        if (remotePurge && Number(remotePurge.purgedAt) > (Number(cachedConfig.lastPurgedAt) || 0)) {
          baseLocalRecords = applyRemotePurgeMeta(baseLocalRecords, remotePurge);
          cachedConfig.lastPurgedAt = Number(remotePurge.purgedAt);
        }

        const mergedRecs = mergeRecordsById(baseLocalRecords, data.records || []);
        const mergedTimers = mergeTimers(latestLocal.timers, data.timers || {});
        const reconciled = reconcileTimersWithRecords(
          { feed: mergedTimers.feed, sleep: mergedTimers.sleep },
          mergedRecs.records,
          Date.now()
        );
        const finalTimers = reconciled.timers;
        const mergedCustom = mergeCustomTypes(latestLocal.customTypes, data.customTypes || []);
        const mergedHandover = mergeHandover(latestLocal.handover, data.handover || {});

        // 3. Lean sync: only hit syncGrowth when Growth tab changed or explicitly requested
        let mergedGrowth = latestLocal.growth || [];
        let growthSynced = false;
        if (shouldSyncGrowth) {
          try {
            const growthData = await postGas({
              action: 'syncGrowth',
              items: mergedGrowth
            }, reqTimeout);
            if (growthData && Array.isArray(growthData.items)) {
              mergedGrowth = mergeGrowthItems(mergedGrowth, growthData.items);
              growthSynced = true;
            }
          } catch (_) {
            // Non-fatal: keep growthDirty true to retry
          }
        }

        // Persist merged state into Unified IndexedDB
        await db.replaceAllRecords(mergedRecs.records);
        if (growthSynced) {
          await db.replaceAllGrowth(mergedGrowth);
        }
        await db.saveTimers(finalTimers);
        await db.saveCustomTypes(mergedCustom);
        await db.saveHandover(mergedHandover);

        cachedConfig.lastSyncAt = Date.now();
        // If zombie timers were reconciled away, keep dirty=true once so server clears them too
        cachedConfig.dirty = reconciled.clearedKinds.length > 0;
        if (growthSynced) cachedConfig.growthDirty = false;
        await db.saveSyncConfig(cachedConfig);

        lastSuccessfulPullAt = Date.now();

        const conflictWarning = (data && data.conflictWarning) || mergedTimers.conflictMessage || '';
        if (typeof onMerged === 'function') {
          await onMerged({
            records: mergedRecs.records,
            growth: mergedGrowth,
            timers: finalTimers,
            customTypes: mergedCustom,
            handover: mergedHandover,
            added: mergedRecs.added,
            updated: mergedRecs.updated,
            conflictWarning,
            clearedZombieKinds: reconciled.clearedKinds,
            silent: Boolean(opts.silent)
          });
        }

        syncing = false;
        lastError = '';
        refreshBadge();
        scheduleNextPoll();
        return { ok: true, added: mergedRecs.added, updated: mergedRecs.updated };
      } catch (err) {
        syncing = false;
        lastError = err && err.message ? err.message : '網路或權限錯誤';
        refreshBadge();
        scheduleNextPoll();
        return { ok: false, reason: 'network', error: lastError };
      } finally {
        activeSyncPromise = null;
      }
    };

    activeSyncPromise = run();
    return activeSyncPromise;
  }

  /**
   * 儲存前極速對數（預設 3 秒逾時、跳過相片與成長分頁，只拉最新記錄與計時狀態）
   */
  async function syncFastCheck(timeoutMs = 3000) {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, skipped: true, reason: 'not_configured' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, skipped: true, reason: 'offline' };
    }
    return syncNow({
      silent: true,
      includeGrowth: false,
      skipPhotos: true,
      timeoutMs,
      waitIfBusy: true
    });
  }

  /* ---- Photo Remote Fetch ---- */
  async function fetchPhoto(photoId) {
    try {
      const data = await postGas({ action: 'getPhoto', photoId });
      return { ok: true, dataUrl: data.dataUrl || '', fileId: data.fileId || '' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '讀取雲端相片失敗' };
    }
  }

  /* ---- Cold Archive to Google Drive + Purge Hot Records ---- */
  async function archiveToDriveAndPurge(cutoffDays) {
    await loadConfigFromDb();
    const days = Math.max(7, Number(cutoffDays) || 60);
    const cutoffMs = Date.now() - days * 86400 * 1000;
    const localSnapshot = getState();

    if (!isConfigured(cachedConfig)) {
      return { ok: false, error: '請先設定 Google 同步，先可以將舊資料自動封存上 Google Drive' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, error: '封存需要連線 Google Drive，請於連網時再執行' };
    }

    try {
      const res = await postGas({
        action: 'archivePurge',
        cutoffMs,
        saveToDrive: true,
        deviceName: cachedConfig.deviceName || '未命名裝置',
        records: localSnapshot.records
      }, 25000);

      const serverKept = Array.isArray(res.records)
        ? res.records
        : pruneRecordsForArchive(localSnapshot.records, cutoffMs).kept;

      await db.replaceAllRecords(serverKept);
      await db.clearArchiveCache();

      if (res.purgeMeta && res.purgeMeta.purgedAt) {
        cachedConfig.lastPurgedAt = Number(res.purgeMeta.purgedAt);
      }
      if (res.backupInfo && res.backupInfo.updatedAt) {
        cachedConfig.lastBackupAt = Number(res.backupInfo.updatedAt);
      }
      cachedConfig.lastSyncAt = Date.now();
      cachedConfig.dirty = false;
      await db.saveSyncConfig(cachedConfig);

      if (typeof onMerged === 'function') {
        await onMerged({
          records: serverKept,
          growth: localSnapshot.growth,
          timers: localSnapshot.timers,
          customTypes: localSnapshot.customTypes,
          handover: localSnapshot.handover,
          added: 0,
          updated: 0,
          conflictWarning: '',
          clearedZombieKinds: [],
          silent: true
        });
      }

      refreshBadge();
      return {
        ok: true,
        removedOldCount: Number(res.removedOldCount) || 0,
        removedDeletedCount: Number(res.removedDeletedCount) || 0,
        archivedMonths: Array.isArray(res.archivedMonths) ? res.archivedMonths : [],
        backupInfo: res.backupInfo || null
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '雲端封存失敗' };
    }
  }

  /* ---- Instant Full Cloud Snapshot to Drive (Zero Local Backup File) ---- */
  async function runCloudBackup() {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, error: '尚未設定 Google 同步，無法寫入 Google Drive' };
    }
    await syncNow({ silent: true, includeGrowth: true });
    try {
      const res = await postGas({
        action: 'cloudBackup',
        deviceName: cachedConfig.deviceName || '未命名裝置'
      }, 25000);
      cachedConfig.lastBackupAt = Number(res.updatedAt) || Date.now();
      await db.saveSyncConfig(cachedConfig);
      return {
        ok: true,
        folderName: res.folderName || 'BB成長記錄_雲端資料庫',
        fileName: res.fileName || 'backup-latest.json',
        recordCount: Number(res.recordCount) || 0,
        growthCount: Number(res.growthCount) || 0,
        updatedAt: cachedConfig.lastBackupAt
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '雲端備份失敗' };
    }
  }

  /* ---- List & Fetch Monthly Cold Archives from Drive ---- */
  async function listDriveArchives() {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, archives: [], error: '尚未設定 Google 同步' };
    }
    try {
      const res = await postGas({ action: 'listArchives' });
      return {
        ok: true,
        folderName: res.folderName || 'BB成長記錄_雲端資料庫',
        archives: Array.isArray(res.archives) ? res.archives : [],
        backupMeta: res.backupMeta || null
      };
    } catch (err) {
      return { ok: false, archives: [], error: err && err.message ? err.message : '讀取封存清單失敗' };
    }
  }

  async function fetchDriveArchiveMonth(month, forceRefresh = false) {
    if (!forceRefresh) {
      const cached = await db.getCachedArchive(month);
      if (cached && Array.isArray(cached.records)) {
        return { ok: true, month, records: cached.records, fromCache: true };
      }
    }
    try {
      const res = await postGas({ action: 'getArchive', month });
      const saved = await db.putCachedArchive(month, res.records || []);
      return { ok: true, month, records: saved, fromCache: false };
    } catch (err) {
      return { ok: false, month, records: [], error: err && err.message ? err.message : '讀取歷史月份失敗' };
    }
  }

  async function startAutoSync() {
    await loadConfigFromDb();
    autoSyncStarted = true;

    window.addEventListener('online', () => {
      refreshBadge();
      if (isConfigured(cachedConfig)) {
        syncNow({ silent: true, includeGrowth: true });
      }
    });

    window.addEventListener('offline', () => {
      refreshBadge();
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isConfigured(cachedConfig)) {
        syncNow({ silent: true, includeGrowth: false, skipPhotos: true });
        scheduleNextPoll();
      }
    });

    refreshBadge();
    if (isConfigured(cachedConfig)) {
      await syncNow({ silent: true, includeGrowth: true });
    }
    scheduleNextPoll();
  }

  return {
    isConfigured: () => isConfigured(cachedConfig),
    getConfig: () => ({ ...cachedConfig }),
    getLastPullAt: () => lastSuccessfulPullAt,
    loadConfigFromDb,
    saveConfig: async (nextCfg) => {
      cachedConfig = await db.saveSyncConfig(nextCfg);
      lastError = '';
      refreshBadge();
      scheduleNextPoll();
    },
    disconnect: async () => {
      cachedConfig = await db.saveSyncConfig({
        url: '',
        secret: '',
        deviceName: '',
        lastSyncAt: 0,
        lastPurgedAt: 0,
        lastBackupAt: 0,
        dirty: false,
        growthDirty: false
      });
      lastError = '';
      if (pollTimerId) {
        window.clearTimeout(pollTimerId);
        pollTimerId = null;
      }
      refreshBadge();
    },
    markDirtyAndSchedule,
    syncNow,
    syncFastCheck,
    reschedulePolling: scheduleNextPoll,
    fetchPhoto,
    archiveToDriveAndPurge,
    runCloudBackup,
    listDriveArchives,
    fetchDriveArchiveMonth,
    startAutoSync,
    refreshBadge,
    getLastError: () => lastError
  };
}