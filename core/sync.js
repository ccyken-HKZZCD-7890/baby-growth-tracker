/* ==========================================================================
   BB成長記錄表 v1.2 — core/sync.js（Google Sheets 即時同步＋Drive 冷封存與音檔引擎）
   保留 v1.1.3 全部防重覆加速同步能力，並新增 Google Drive「BB成長記錄_安撫音檔」讀寫 API
   ========================================================================== */

import {
  mergeRecordsById,
  mergeGrowthItems,
  mergeTimers,
  mergeCustomTypes,
  mergeHandover,
  mergeBabyProfile,
  mergeBagChecklist,
  normalizeBagChecklist,
  mergeDiaperTracker,
  normalizeRoleConfig,
  mergeRoleConfig,
  normalizeQuickSettings,
  mergeQuickSettings,
  advanceDiaperStockCheckpoint,
  parseAndMergeBackupSnapshot,
  applyRemotePurgeMeta,
  pruneRecordsForArchive,
  createEmptyHandover,
  createIdleTimer,
  getActiveRecords
} from './utils.js';

const POLL_MS_ACTIVE_TIMER = 15000;
const POLL_MS_IDLE = 45000;
const DEFAULT_FETCH_TIMEOUT_MS = 25000;
const ERROR_BADGE_THRESHOLD = 2;
const MAX_BACKOFF_MS = 180000;

function computeMaxUpdatedAt(records) {
  const list = Array.isArray(records) ? records : [];
  let maxUpd = 0;
  for (let i = 0; i < list.length; i += 1) {
    const u = Number(list[i] && list[i].updatedAt) || 0;
    if (u > maxUpd) maxUpd = u;
  }
  return maxUpd;
}

export function buildSessionRecordId(kind, startTime) {
  const safeKind = kind === 'sleep' ? 'sleep' : 'feed';
  const ts = Math.floor(Number(startTime));
  if (!Number.isFinite(ts) || ts <= 0) return '';
  return 'sess_' + safeKind + '_' + ts;
}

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
  let consecutiveErrors = 0;
  let lastSuccessfulPullAt = 0;
  let autoSyncStarted = false;
  let knownServerRecordCount = -1;
  let knownServerMaxUpdatedAt = -1;
  let knownServerPurgedAt = -1;

  function resetKnownServerDigest() {
    knownServerRecordCount = -1;
    knownServerMaxUpdatedAt = -1;
    knownServerPurgedAt = -1;
  }

  let cachedConfig = {
    url: '',
    secret: '',
    deviceName: '',
    lastSyncAt: 0,
    lastPurgedAt: 0,
    lastBackupAt: 0,
    dirty: false,
    growthDirty: false,
    adminToken: '',
    isAdmin: false,
    serverSupportsRoles: false,
    adminConfigured: false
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
    if (lastError && consecutiveErrors >= ERROR_BADGE_THRESHOLD) {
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
    let base = POLL_MS_IDLE;
    try {
      const snap = getState();
      const t = snap && snap.timers ? snap.timers : null;
      const anyActive = Boolean(
        t && (
          (t.feed && t.feed.status !== 'idle') ||
          (t.sleep && t.sleep.status !== 'idle')
        )
      );
      base = anyActive ? POLL_MS_ACTIVE_TIMER : POLL_MS_IDLE;
    } catch (_) {
      base = POLL_MS_IDLE;
    }
    if (consecutiveErrors > 0) {
      return Math.min(MAX_BACKOFF_MS, base * Math.min(4, Math.pow(2, consecutiveErrors - 1)));
    }
    return base;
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
      const bodyPayload = {
        ...payload,
        secret: cfg.secret
      };
      if (bodyPayload.adminToken === undefined && cfg.adminToken) {
        bodyPayload.adminToken = cfg.adminToken;
      }
      const resp = await fetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(bodyPayload),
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

  let pendingDirty = false;
  let pendingGrowthDirty = false;
  let pendingUploadPhotos = false;
  let configSaveChain = Promise.resolve();

  function enqueueSaveSyncConfig() {
    const snap = { ...cachedConfig };
    configSaveChain = configSaveChain.then(() => db.saveSyncConfig(snap)).catch(() => {});
    return configSaveChain;
  }

  async function markDirtyAndSchedule(opts = {}) {
    if (opts.growth) pendingGrowthDirty = true;
    else pendingDirty = true;
    if (!opts.skipPhotos) pendingUploadPhotos = true;

    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      pendingDirty = false;
      pendingGrowthDirty = false;
      pendingUploadPhotos = false;
      return;
    }
    if (pendingDirty) cachedConfig.dirty = true;
    if (pendingGrowthDirty) cachedConfig.growthDirty = true;
    const includeGrowth = pendingGrowthDirty;
    pendingDirty = false;
    pendingGrowthDirty = false;
    consecutiveErrors = 0;
    await enqueueSaveSyncConfig();
    refreshBadge();

    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    if (opts.immediate) {
      const skipPhotos = !pendingUploadPhotos;
      pendingUploadPhotos = false;
      syncNow({
        silent: true,
        includeGrowth,
        skipPhotos
      });
      scheduleNextPoll();
      return;
    }

    const delayMs = Number.isFinite(Number(opts.delayMs)) && Number(opts.delayMs) >= 0
      ? Number(opts.delayMs)
      : 600;

    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      const skipPhotos = !pendingUploadPhotos;
      pendingUploadPhotos = false;
      syncNow({
        silent: true,
        includeGrowth: includeGrowth || Boolean(cachedConfig.growthDirty),
        skipPhotos
      });
    }, delayMs);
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

        const snapshot = getState();
        const startLocalCount = Array.isArray(snapshot.records) ? snapshot.records.length : 0;
        const startLocalMaxUpd = computeMaxUpdatedAt(snapshot.records);
        const startBagUpd = Number(snapshot.bagChecklist && snapshot.bagChecklist.updatedAt) || 0;
        const startDiaperUpd = Number(snapshot.diaperTracker && snapshot.diaperTracker.updatedAt) || 0;
        const startHandoverUpd = Number(snapshot.handover && snapshot.handover.updatedAt) || 0;
        const startProfileUpd = Number(snapshot.babyProfile && snapshot.babyProfile.updatedAt) || 0;
        const startRoleUpd = Number(snapshot.roleConfig && snapshot.roleConfig.updatedAt) || 0;
        const startQsUpd = Number(snapshot.quickSettings && snapshot.quickSettings.updatedAt) || 0;
        const wasDirty = Boolean(cachedConfig.dirty);
        const canUseIncremental = !wasDirty &&
          lastSuccessfulPullAt > 0 &&
          knownServerRecordCount >= 0 &&
          knownServerMaxUpdatedAt >= 0;

        const reqPayload = {
          deviceName: cachedConfig.deviceName || '未命名裝置',
          clientTime: Date.now(),
          records: canUseIncremental ? [] : snapshot.records,
          timers: snapshot.timers,
          customTypes: snapshot.customTypes,
          handover: snapshot.handover || createEmptyHandover(0),
          babyProfile: snapshot.babyProfile || null,
          bagChecklist: snapshot.bagChecklist || null,
          diaperTracker: snapshot.diaperTracker || null,
          roleConfig: snapshot.roleConfig || null,
          quickSettings: snapshot.quickSettings || null
        };
        if (canUseIncremental) {
          reqPayload.knownRecordCount = knownServerRecordCount;
          reqPayload.knownMaxUpdatedAt = knownServerMaxUpdatedAt;
          reqPayload.knownPurgedAt = knownServerPurgedAt >= 0 ? knownServerPurgedAt : (Number(cachedConfig.lastPurgedAt) || 0);
        }

        const data = await postGas(reqPayload, reqTimeout);

        const latestLocal = getState();
        const localMutatedDuringFlight =
          (Array.isArray(latestLocal.records) ? latestLocal.records.length : 0) !== startLocalCount ||
          computeMaxUpdatedAt(latestLocal.records) !== startLocalMaxUpd ||
          (Number(latestLocal.bagChecklist && latestLocal.bagChecklist.updatedAt) || 0) !== startBagUpd ||
          (Number(latestLocal.diaperTracker && latestLocal.diaperTracker.updatedAt) || 0) !== startDiaperUpd ||
          (Number(latestLocal.handover && latestLocal.handover.updatedAt) || 0) !== startHandoverUpd ||
          (Number(latestLocal.babyProfile && latestLocal.babyProfile.updatedAt) || 0) !== startProfileUpd ||
          (Number(latestLocal.roleConfig && latestLocal.roleConfig.updatedAt) || 0) !== startRoleUpd ||
          (Number(latestLocal.quickSettings && latestLocal.quickSettings.updatedAt) || 0) !== startQsUpd;

        const prevServerSupportsRoles = Boolean(cachedConfig.serverSupportsRoles);
        const prevAdminConfigured = Boolean(cachedConfig.adminConfigured);
        const prevIsAdmin = Boolean(cachedConfig.isAdmin);
        const incomingAuth = data && data.serverAuth && typeof data.serverAuth === 'object' ? data.serverAuth : null;
        if (incomingAuth && incomingAuth.supportsRoles === true) {
          cachedConfig.serverSupportsRoles = true;
          cachedConfig.adminConfigured = Boolean(incomingAuth.adminConfigured);
          cachedConfig.isAdmin = Boolean(incomingAuth.isAdmin);
          if (!cachedConfig.isAdmin && cachedConfig.adminToken) {
            cachedConfig.adminToken = '';
          }
        } else {
          cachedConfig.serverSupportsRoles = false;
          cachedConfig.adminConfigured = false;
          cachedConfig.isAdmin = false;
        }
        const authChanged =
          prevServerSupportsRoles !== cachedConfig.serverSupportsRoles ||
          prevAdminConfigured !== cachedConfig.adminConfigured ||
          prevIsAdmin !== cachedConfig.isAdmin;

        let baseLocalRecords = latestLocal.records;
        const remotePurge = data && data.purgeMeta ? data.purgeMeta : null;
        let purgedChangedLocal = false;
        if (remotePurge && Number(remotePurge.purgedAt) > (Number(cachedConfig.lastPurgedAt) || 0)) {
          baseLocalRecords = applyRemotePurgeMeta(baseLocalRecords, remotePurge);
          cachedConfig.lastPurgedAt = Number(remotePurge.purgedAt);
          purgedChangedLocal = true;
        }
        knownServerPurgedAt = remotePurge ? (Number(remotePurge.purgedAt) || 0) : (Number(cachedConfig.lastPurgedAt) || 0);

        const serverUnchanged = Boolean(data && data.recordsUnchanged === true);
        const mergedRecs = serverUnchanged
          ? { records: baseLocalRecords, added: 0, updated: 0, skipped: baseLocalRecords.length }
          : mergeRecordsById(baseLocalRecords, data.records || []);

        if (Number.isFinite(Number(data && data.serverRecordCount)) && Number.isFinite(Number(data && data.serverMaxUpdatedAt))) {
          knownServerRecordCount = Number(data.serverRecordCount);
          knownServerMaxUpdatedAt = Number(data.serverMaxUpdatedAt);
        } else {
          knownServerRecordCount = mergedRecs.records.length;
          knownServerMaxUpdatedAt = computeMaxUpdatedAt(mergedRecs.records);
        }

        const mergedTimers = mergeTimers(latestLocal.timers, data.timers || {});
        const reconciled = reconcileTimersWithRecords(
          { feed: mergedTimers.feed, sleep: mergedTimers.sleep },
          mergedRecs.records,
          Date.now()
        );
        const finalTimers = reconciled.timers;
        const mergedCustom = mergeCustomTypes(latestLocal.customTypes, data.customTypes || []);
        const mergedHandover = mergeHandover(latestLocal.handover, data.handover || {});
        const mergedBabyProfile = mergeBabyProfile(latestLocal.babyProfile, data.babyProfile || null);
        let mergedBagChecklist = mergeBagChecklist(latestLocal.bagChecklist, data.bagChecklist || null);
        const mergedDiaperTracker = mergeDiaperTracker(latestLocal.diaperTracker, data.diaperTracker || null);
        const localRoleCfg = normalizeRoleConfig(latestLocal.roleConfig);
        const mergedRoleConfig = (cachedConfig.serverSupportsRoles && data.roleConfig)
          ? (!cachedConfig.isAdmin
              ? normalizeRoleConfig(data.roleConfig)
              : mergeRoleConfig(localRoleCfg, data.roleConfig))
          : localRoleCfg;
        const isFamilyRestricted = Boolean(
          cachedConfig.serverSupportsRoles &&
          cachedConfig.adminConfigured &&
          mergedRoleConfig.enabled &&
          !cachedConfig.isAdmin
        );
        if (isFamilyRestricted && mergedRoleConfig.hideNewbornTodo) {
          mergedBagChecklist = {
            ...mergedBagChecklist,
            newbornTodos: [],
            newbornTodosInitialized: true
          };
        }
        const localQs = normalizeQuickSettings(latestLocal.quickSettings);
        const mergedQuickSettings = (cachedConfig.serverSupportsRoles && data.quickSettings)
          ? (isFamilyRestricted && mergedRoleConfig.hideQuickSettings
              ? normalizeQuickSettings(data.quickSettings)
              : mergeQuickSettings(localQs, data.quickSettings))
          : localQs;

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
            // Non-fatal: retry next sync
          }
        }

        const sameTimerObj = (a, b) => {
          const x = a || {};
          const y = b || {};
          return x.status === y.status && x.startTime === y.startTime && x.endTime === y.endTime && (Number(x.updatedAt) || 0) === (Number(y.updatedAt) || 0);
        };
        const sameTimers = (a, b) => (
          sameTimerObj(a && a.feed, b && b.feed) &&
          sameTimerObj(a && a.sleep, b && b.sleep)
        );
        const sameCustomList = (a, b) => {
          const la = Array.isArray(a) ? a : [];
          const lb = Array.isArray(b) ? b : [];
          if (la.length !== lb.length) return false;
          for (let i = 0; i < la.length; i += 1) {
            const x = la[i] || {};
            const y = lb[i] || {};
            if (x.id !== y.id || x.updatedAt !== y.updatedAt || x.deletedAt !== y.deletedAt || x.label !== y.label || x.emoji !== y.emoji) return false;
          }
          return true;
        };
        const sameHandover = (a, b) => {
          const x = a || {};
          const y = b || {};
          return x.text === y.text && x.author === y.author && Boolean(x.done) === Boolean(y.done) && (Number(x.updatedAt) || 0) === (Number(y.updatedAt) || 0);
        };
        const sameBabyProfile = (a, b) => {
          const x = a || {};
          const y = b || {};
          return x.birthDate === y.birthDate && x.sex === y.sex && (Number(x.updatedAt) || 0) === (Number(y.updatedAt) || 0);
        };
        const sameBagChecklist = (a, b) => {
          const x = a || {};
          const y = b || {};
          const tx = Array.isArray(x.newbornTodos) ? x.newbornTodos : [];
          const ty = Array.isArray(y.newbornTodos) ? y.newbornTodos : [];
          return (Number(x.updatedAt) || 0) === (Number(y.updatedAt) || 0) &&
            x.activeScenario === y.activeScenario &&
            Boolean(x.newbornTodosInitialized) === Boolean(y.newbornTodosInitialized) &&
            tx.length === ty.length;
        };
        const sameDiaperTracker = (a, b) => {
          const x = a || {};
          const y = b || {};
          const px = Array.isArray(x.prices) ? x.prices : [];
          const py = Array.isArray(y.prices) ? y.prices : [];
          const sx = Array.isArray(x.stocks) ? x.stocks : [];
          const sy = Array.isArray(y.stocks) ? y.stocks : [];
          return (Number(x.updatedAt) || 0) === (Number(y.updatedAt) || 0) &&
            Boolean(x.autoDeduct) === Boolean(y.autoDeduct) &&
            (x.activeStockId || '') === (y.activeStockId || '') &&
            px.length === py.length &&
            sx.length === sy.length;
        };
        const sameRoleCfg = (a, b) => {
          const x = a || {};
          const y = b || {};
          return x.enabled === y.enabled &&
            x.lockSync === y.lockSync &&
            x.hideQuickSettings === y.hideQuickSettings &&
            x.diaperReadOnly === y.diaperReadOnly &&
            x.hideNewbornTodo === y.hideNewbornTodo &&
            (Number(x.updatedAt) || 0) === (Number(y.updatedAt) || 0);
        };
        const sameQuickSettings = (a, b) => {
          const x = a || {};
          const y = b || {};
          const mx = Array.isArray(x.mlPresets) ? x.mlPresets : null;
          const my = Array.isArray(y.mlPresets) ? y.mlPresets : null;
          if ((Number(x.updatedAt) || 0) !== (Number(y.updatedAt) || 0)) return false;
          if (x.pumpStep !== y.pumpStep) return false;
          if (Boolean(mx) !== Boolean(my)) return false;
          if (mx && my && (mx.length !== my.length || mx.some((v, idx) => v !== my[idx]))) return false;
          const kx = x.noteTags && typeof x.noteTags === 'object' ? Object.keys(x.noteTags) : [];
          const ky = y.noteTags && typeof y.noteTags === 'object' ? Object.keys(y.noteTags) : [];
          return kx.length === ky.length;
        };

        const stateChanged =
          authChanged ||
          !sameTimers(finalTimers, latestLocal.timers) ||
          !sameCustomList(mergedCustom, latestLocal.customTypes) ||
          !sameHandover(mergedHandover, latestLocal.handover) ||
          !sameBabyProfile(mergedBabyProfile, latestLocal.babyProfile) ||
          !sameBagChecklist(mergedBagChecklist, latestLocal.bagChecklist) ||
          !sameDiaperTracker(mergedDiaperTracker, latestLocal.diaperTracker) ||
          !sameRoleCfg(mergedRoleConfig, localRoleCfg) ||
          !sameQuickSettings(mergedQuickSettings, localQs);

        const recordsChanged = !serverUnchanged || purgedChangedLocal || mergedRecs.added > 0 || mergedRecs.updated > 0;
        const anythingChanged = recordsChanged || growthSynced || stateChanged || reconciled.clearedKinds.length > 0;

        if (!serverUnchanged || purgedChangedLocal) {
          await db.replaceAllRecords(mergedRecs.records);
        }
        if (growthSynced) {
          await db.replaceAllGrowth(mergedGrowth);
        }
        if (stateChanged || reconciled.clearedKinds.length > 0) {
          await db.saveTimers(finalTimers);
          await db.saveCustomTypes(mergedCustom);
          await db.saveHandover(mergedHandover);
          await db.saveBabyProfile(mergedBabyProfile);
          await db.saveBagChecklist(mergedBagChecklist);
          await db.saveDiaperTracker(mergedDiaperTracker);
          if (typeof db.saveRoleConfig === 'function') await db.saveRoleConfig(mergedRoleConfig);
          if (typeof db.saveQuickSettings === 'function') await db.saveQuickSettings(mergedQuickSettings);
        }

        cachedConfig.lastSyncAt = Date.now();
        cachedConfig.dirty = localMutatedDuringFlight || reconciled.clearedKinds.length > 0;
        if (growthSynced) cachedConfig.growthDirty = false;
        await enqueueSaveSyncConfig();

        lastSuccessfulPullAt = Date.now();

        const conflictWarning = (data && data.conflictWarning) || mergedTimers.conflictMessage || '';
        if (typeof onMerged === 'function' && (anythingChanged || conflictWarning || !opts.silent)) {
          await onMerged({
            records: mergedRecs.records,
            growth: mergedGrowth,
            timers: finalTimers,
            customTypes: mergedCustom,
            handover: mergedHandover,
            babyProfile: mergedBabyProfile,
            bagChecklist: mergedBagChecklist,
            diaperTracker: mergedDiaperTracker,
            roleConfig: mergedRoleConfig,
            quickSettings: mergedQuickSettings,
            serverAuth: {
              supportsRoles: cachedConfig.serverSupportsRoles,
              adminConfigured: cachedConfig.adminConfigured,
              isAdmin: cachedConfig.isAdmin
            },
            added: mergedRecs.added,
            updated: mergedRecs.updated,
            conflictWarning,
            clearedZombieKinds: reconciled.clearedKinds,
            silent: Boolean(opts.silent)
          });
        }

        syncing = false;
        lastError = '';
        consecutiveErrors = 0;
        refreshBadge();
        scheduleNextPoll();
        if (localMutatedDuringFlight && !debounceTimer && isConfigured(cachedConfig) && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          debounceTimer = window.setTimeout(() => {
            debounceTimer = null;
            const skipPhotos = !pendingUploadPhotos;
            pendingUploadPhotos = false;
            syncNow({
              silent: true,
              includeGrowth: Boolean(cachedConfig.growthDirty),
              skipPhotos
            });
          }, 1200);
        }
        return { ok: true, added: mergedRecs.added, updated: mergedRecs.updated };
      } catch (err) {
        syncing = false;
        const hiddenSilentAbort = opts.silent && typeof document !== 'undefined' && document.hidden;
        if (hiddenSilentAbort) {
          refreshBadge();
          scheduleNextPoll();
          return { ok: false, reason: 'background_aborted', error: '' };
        }
        consecutiveErrors += 1;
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
  async function fetchPhoto(photoId, fileId = '') {
    try {
      const payload = { action: 'getPhoto', photoId };
      if (fileId) payload.fileId = fileId;
      const data = await postGas(payload);
      return { ok: true, dataUrl: data.dataUrl || '', fileId: data.fileId || '' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '讀取雲端相片失敗' };
    }
  }

  /* ---- v1.2 Google Drive Private Soothing Audio Library ---- */
  async function listDriveAudio() {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, files: [], error: '尚未設定 Google 同步，未能讀取雲端音檔庫' };
    }
    try {
      const res = await postGas({ action: 'listAudio' }, 18000);
      return {
        ok: true,
        folderName: res.folderName || 'BB成長記錄_安撫音檔',
        files: Array.isArray(res.files) ? res.files : []
      };
    } catch (err) {
      return { ok: false, files: [], error: err && err.message ? err.message : '讀取雲端音檔清單失敗（請確認已更新 Code.gs 至 v1.2 並部署新版本）' };
    }
  }

  async function uploadDriveAudio({ clipId, fileName, mimeType, base64, durationSec }) {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, error: '尚未設定 Google 同步，無法上傳至 Google Drive' };
    }
    try {
      const res = await postGas({
        action: 'uploadAudio',
        clipId: clipId || '',
        fileName,
        mimeType,
        base64,
        durationSec: Number(durationSec) || 0,
        deviceName: cachedConfig.deviceName || '未命名裝置'
      }, 30000);
      return {
        ok: true,
        folderName: res.folderName || 'BB成長記錄_安撫音檔',
        fileId: res.fileId || '',
        name: res.name || fileName,
        mimeType: res.mimeType || mimeType,
        sizeBytes: Number(res.sizeBytes) || 0,
        updatedAt: Number(res.updatedAt) || Date.now()
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '上傳音檔至 Google Drive 失敗' };
    }
  }

  async function fetchDriveAudio(fileId) {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, error: '尚未設定 Google 同步' };
    }
    try {
      const res = await postGas({ action: 'getAudio', fileId }, 30000);
      return {
        ok: true,
        fileId: res.fileId || fileId,
        name: res.name || '',
        mimeType: res.mimeType || 'audio/mpeg',
        sizeBytes: Number(res.sizeBytes) || 0,
        dataUrl: res.dataUrl || ''
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '從 Google Drive 下載音檔失敗' };
    }
  }

  async function deleteDriveAudio(fileId) {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, error: '尚未設定 Google 同步' };
    }
    try {
      await postGas({ action: 'deleteAudio', fileId }, 15000);
      return { ok: true, fileId };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '刪除雲端音檔失敗' };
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
      const cp = advanceDiaperStockCheckpoint(
        localSnapshot.diaperTracker,
        localSnapshot.records,
        cutoffMs,
        Date.now()
      );
      if (cp.changed) {
        await db.saveDiaperTracker(cp.tracker);
      }

      const res = await postGas({
        action: 'archivePurge',
        cutoffMs,
        saveToDrive: true,
        deviceName: cachedConfig.deviceName || '未命名裝置',
        records: localSnapshot.records,
        diaperTracker: cp.tracker
      }, 25000);

      const serverKept = Array.isArray(res.records)
        ? res.records
        : pruneRecordsForArchive(localSnapshot.records, cutoffMs).kept;
      const mergedDiaperAfterPurge = mergeDiaperTracker(cp.tracker, res.diaperTracker || null);

      await db.replaceAllRecords(serverKept);
      await db.saveDiaperTracker(mergedDiaperAfterPurge);
      await db.clearArchiveCache();

      if (res.purgeMeta && res.purgeMeta.purgedAt) {
        cachedConfig.lastPurgedAt = Number(res.purgeMeta.purgedAt);
      }
      if (res.backupInfo && res.backupInfo.updatedAt) {
        cachedConfig.lastBackupAt = Number(res.backupInfo.updatedAt);
      }
      cachedConfig.lastSyncAt = Date.now();
      cachedConfig.dirty = false;
      resetKnownServerDigest();
      await db.saveSyncConfig(cachedConfig);

      if (typeof onMerged === 'function') {
        await onMerged({
          records: serverKept,
          growth: localSnapshot.growth,
          timers: localSnapshot.timers,
          customTypes: localSnapshot.customTypes,
          handover: localSnapshot.handover,
          babyProfile: localSnapshot.babyProfile,
          bagChecklist: localSnapshot.bagChecklist,
          diaperTracker: mergedDiaperAfterPurge,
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

  /* ---- Instant Full Cloud Snapshot to Drive & Restore ---- */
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

  async function restoreFromCloudBackup() {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, error: '尚未設定 Google 同步，無法讀取 Google Drive 備份' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, error: '還原雲端備份需要連線網路' };
    }
    try {
      const res = await postGas({ action: 'getCloudBackup' }, 25000);
      if (!res || !res.snapshot) {
        return { ok: false, error: '讀取雲端備份內容失敗（請確認已更新 Code.gs 至 v1.3.1 並部署新版本）' };
      }
      const merged = parseAndMergeBackupSnapshot(getState(), res.snapshot, Date.now());
      if (!merged.valid) {
        return { ok: false, error: merged.error || '雲端備份格式無效' };
      }

      await db.replaceAllRecords(merged.records);
      await db.replaceAllGrowth(merged.growth);
      await db.saveCustomTypes(merged.customTypes);
      await db.saveHandover(merged.handover);
      await db.saveBabyProfile(merged.babyProfile);
      await db.saveBagChecklist(merged.bagChecklist);
      await db.saveDiaperTracker(merged.diaperTracker);
      if (typeof db.saveQuickSettings === 'function' && merged.quickSettings) {
        await db.saveQuickSettings(merged.quickSettings);
      }

      cachedConfig.dirty = true;
      cachedConfig.growthDirty = true;
      resetKnownServerDigest();
      await db.saveSyncConfig(cachedConfig);

      const curTimers = getState().timers;
      if (typeof onMerged === 'function') {
        await onMerged({
          records: merged.records,
          growth: merged.growth,
          timers: curTimers,
          customTypes: merged.customTypes,
          handover: merged.handover,
          babyProfile: merged.babyProfile,
          bagChecklist: merged.bagChecklist,
          diaperTracker: merged.diaperTracker,
          quickSettings: merged.quickSettings,
          added: merged.restoredRecords,
          updated: 0,
          conflictWarning: '',
          clearedZombieKinds: [],
          silent: true
        });
      }

      await syncNow({ silent: true, includeGrowth: true, skipPhotos: true });
      return {
        ok: true,
        restoredRecords: merged.restoredRecords,
        restoredGrowth: merged.restoredGrowth,
        totalRecords: getActiveRecords(merged.records).length
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '從 Google Drive 還原備份失敗' };
    }
  }

  /* ---- 2-Tier Admin Unlock / Lock / Role Config ---- */
  async function verifyAdminPassword(password) {
    await loadConfigFromDb();
    if (!isConfigured(cachedConfig)) {
      return { ok: false, code: 'NOT_CONFIGURED', error: '尚未設定 Google 雙雲端同步' };
    }
    const pwd = String(password || '').trim();
    if (!pwd) {
      return { ok: false, code: 'EMPTY_PASSWORD', error: '請先輸入管理員密碼' };
    }
    try {
      const res = await postGas({ action: 'verifyAdmin', adminPassword: pwd, adminToken: '' }, 15000);
      if (!res.serverAuth || res.serverAuth.supportsRoles !== true || !res.adminToken) {
        return {
          ok: false,
          code: 'BACKEND_OUTDATED',
          error: '雲端 Code.gs 尚未升級至 v1.5.8，請先於電腦部署新版 Code.gs 並設定 ADMIN_PASSWORD'
        };
      }
      cachedConfig.adminToken = String(res.adminToken).trim();
      cachedConfig.isAdmin = true;
      cachedConfig.serverSupportsRoles = true;
      cachedConfig.adminConfigured = true;
      await enqueueSaveSyncConfig();

      const nextRoleCfg = res.roleConfig ? normalizeRoleConfig(res.roleConfig) : undefined;
      const nextQs = res.quickSettings ? normalizeQuickSettings(res.quickSettings) : undefined;
      let restoredBag;
      if (res.bagChecklist) {
        const remoteBag = normalizeBagChecklist(res.bagChecklist);
        const curSnap = getState();
        const localBag = normalizeBagChecklist(curSnap && curSnap.bagChecklist);
        if (localBag.updatedAt > remoteBag.updatedAt) {
          restoredBag = {
            ...localBag,
            newbornTodos: remoteBag.newbornTodos,
            newbornTodosInitialized: remoteBag.newbornTodosInitialized
          };
        } else {
          restoredBag = remoteBag;
        }
        if (typeof db.saveBagChecklist === 'function') await db.saveBagChecklist(restoredBag);
      }
      if (nextRoleCfg && typeof db.saveRoleConfig === 'function') await db.saveRoleConfig(nextRoleCfg);
      if (nextQs && typeof db.saveQuickSettings === 'function') await db.saveQuickSettings(nextQs);

      return {
        ok: true,
        roleConfig: nextRoleCfg,
        quickSettings: nextQs,
        bagChecklist: restoredBag,
        serverAuth: { supportsRoles: true, adminConfigured: true, isAdmin: true }
      };
    } catch (err) {
      return { ok: false, code: 'VERIFY_FAILED', error: err && err.message ? err.message : '驗證管理員密碼失敗' };
    }
  }

  async function lockAdminSession() {
    await loadConfigFromDb();
    cachedConfig.adminToken = '';
    cachedConfig.isAdmin = false;
    await enqueueSaveSyncConfig();
    if (isConfigured(cachedConfig) && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      syncNow({ silent: true, includeGrowth: false, skipPhotos: true });
    }
    return { ok: true };
  }

  async function saveRoleConfigToCloud(nextRoleConfig) {
    await loadConfigFromDb();
    const clean = normalizeRoleConfig({
      ...nextRoleConfig,
      updatedAt: Math.max(Date.now(), (Number(nextRoleConfig && nextRoleConfig.updatedAt) || 0) + 1)
    });
    if (!isConfigured(cachedConfig) || !cachedConfig.serverSupportsRoles) {
      if (typeof db.saveRoleConfig === 'function') await db.saveRoleConfig(clean);
      return { ok: true, localOnly: true, roleConfig: clean };
    }
    try {
      const res = await postGas({ action: 'updateRoleConfig', roleConfig: clean }, 15000);
      if (!res.serverAuth || res.serverAuth.supportsRoles !== true || !res.roleConfig) {
        return { ok: false, error: '請先於電腦部署新版 Code.gs v1.5.8' };
      }
      const saved = normalizeRoleConfig(res.roleConfig);
      if (typeof db.saveRoleConfig === 'function') await db.saveRoleConfig(saved);
      return { ok: true, roleConfig: saved };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '儲存權限設定失敗' };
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
    if (autoSyncStarted) return;
    await loadConfigFromDb();
    autoSyncStarted = true;

    window.addEventListener('online', () => {
      consecutiveErrors = 0;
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
        consecutiveErrors = 0;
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
      consecutiveErrors = 0;
      resetKnownServerDigest();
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
        growthDirty: false,
        adminToken: '',
        isAdmin: false,
        serverSupportsRoles: false,
        adminConfigured: false
      });
      lastError = '';
      consecutiveErrors = 0;
      resetKnownServerDigest();
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (pollTimerId) {
        window.clearTimeout(pollTimerId);
        pollTimerId = null;
      }
      refreshBadge();
    },
    markDirtyAndSchedule,
    syncNow,
    syncFastCheck,
    verifyAdminPassword,
    lockAdminSession,
    saveRoleConfigToCloud,
    fetchPhoto,
    listDriveAudio,
    uploadDriveAudio,
    fetchDriveAudio,
    deleteDriveAudio,
    archiveToDriveAndPurge,
    runCloudBackup,
    restoreFromCloudBackup,
    listDriveArchives,
    fetchDriveArchiveMonth,
    startAutoSync,
    refreshBadge,
    getLastError: () => lastError
  };
}