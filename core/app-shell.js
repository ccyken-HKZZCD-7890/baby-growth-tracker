/* ==========================================================================
   BB成長記錄表 v1.3 — core/app-shell.js（單一輕量外殼總控）
   ========================================================================== */

import * as Utils from './utils.js';
import { createUnifiedDB } from './db.js';
import { createPhotoManager } from './photo.js';
import {
  createSyncEngine,
  buildSessionRecordId,
  findCompletedSessionRecord,
  reconcileTimersWithRecords
} from './sync.js';
import {
  SHELL_CONSTANTS,
  createUiRefs,
  createToastManager,
  createModalStack,
  applyThemeToDocument,
  setupServiceWorkerUpdates
} from './shell-ui.js';

const MODULE_MAP = {
  record: '../modules/mod-record.js',
  timeline: '../modules/mod-timeline.js',
  history: '../modules/mod-history.js',
  charts: '../modules/mod-charts.js',
  growth: '../modules/mod-growth.js',
  'growth-chart': '../modules/mod-growth-chart.js',
  more: '../modules/mod-more.js',
  whitenoise: '../modules/mod-whitenoise.js',
  bag: '../modules/mod-bag.js',
  diaper: '../modules/mod-diaper.js',
  doctor: '../modules/mod-doctor.js',
  'newborn-todo': '../modules/mod-newborn-todo.js',
  'quick-settings': '../modules/mod-quick-settings.js'
};

const IDLE_WN_STATE = Object.freeze({
  isPlaying: false,
  sourceType: '',
  activeId: '',
  activeLabel: '',
  volume: 0.45,
  timerMinutes: 30,
  stopAtMs: 0,
  remainingMs: 0,
  isRecording: false,
  recordingElapsedSec: 0
});

const { el, clearEl } = Utils;

function initAppShell() {
  const ui = createUiRefs(document);
  const { announce, toast, triggerUndo } = createToastManager(ui);
  const modals = createModalStack({
    doc: document,
    appShell: ui.appShell,
    confirmModal: ui.modalConfirm,
    confirmTitle: ui.modalConfirmTitle,
    confirmDesc: ui.modalConfirmDesc,
    confirmOk: ui.btnConfirmOk,
    confirmCancel: ui.btnConfirmCancel,
    dynamicModal: ui.modalDynamic,
    dynamicTitle: ui.modalDynamicTitle,
    dynamicBody: ui.modalDynamicBody,
    dynamicClose: ui.btnCloseDynamic
  });

  const db = createUnifiedDB();
  let sync = null;
  let photo = null;
  let modalHub = null;
  let modalHubPromise = null;
  let wnEngine = null;
  let wnEnginePromise = null;
  const pendingWnSubs = new Set();
  let syncReady = false;
  let tickIntervalId = null;

  function ensureWhiteNoise() {
    if (wnEngine) return Promise.resolve(wnEngine);
    if (!wnEnginePromise) {
      wnEnginePromise = import('./whitenoise-engine.js').then((mod) => {
        wnEngine = mod;
        pendingWnSubs.forEach((entry) => {
          if (entry.active && !entry.unsub) {
            entry.unsub = wnEngine.subscribeWhiteNoise(entry.fn);
          }
        });
        pendingWnSubs.clear();
        return wnEngine;
      }).catch((err) => {
        wnEnginePromise = null;
        throw err;
      });
    }
    return wnEnginePromise;
  }

  const whiteNoiseFacade = {
    getEngineState: () => (wnEngine ? wnEngine.getEngineState() : { ...IDLE_WN_STATE }),
    subscribeWhiteNoise: (fn) => {
      if (typeof fn !== 'function') return () => {};
      if (wnEngine) return wnEngine.subscribeWhiteNoise(fn);
      const entry = { fn, active: true, unsub: null };
      pendingWnSubs.add(entry);
      try { fn({ ...IDLE_WN_STATE }); } catch (_) {}
      return () => {
        entry.active = false;
        pendingWnSubs.delete(entry);
        if (typeof entry.unsub === 'function') {
          try { entry.unsub(); } catch (_) {}
          entry.unsub = null;
        }
      };
    },
    stopWhiteNoise: () => { if (wnEngine) wnEngine.stopWhiteNoise(); },
    setWhiteNoiseVolume: (v) => { if (wnEngine) wnEngine.setWhiteNoiseVolume(v); },
    setWhiteNoiseTimer: (m) => { if (wnEngine) wnEngine.setWhiteNoiseTimer(m); },
    stopParentVoiceRecording: () => { if (wnEngine) wnEngine.stopParentVoiceRecording(); },
    playCustomAudioClip: (opts) => ensureWhiteNoise().then((m) => m.playCustomAudioClip(opts)),
    startParentVoiceRecording: (onCompleted, onError) => ensureWhiteNoise().then((m) => m.startParentVoiceRecording(onCompleted, onError)),
    requestBlackoutWakeLock: () => ensureWhiteNoise().then((m) => m.requestBlackoutWakeLock()),
    releaseBlackoutWakeLock: () => { if (wnEngine) wnEngine.releaseBlackoutWakeLock(); }
  };

  function ensureModalHub() {
    if (modalHub) return Promise.resolve(modalHub);
    if (!modalHubPromise) {
      modalHubPromise = import('./shell-modals.js').then(({ createShellModals }) => {
        modalHub = createShellModals({
          ui,
          modals,
          db,
          getSync: () => sync,
          getPhoto: () => photo,
          getState: () => appContext.getState(),
          actions: {
            getPermissions,
            verifyAdminPassword,
            lockAdminSession,
            updateRoleConfig,
            saveRecord,
            deleteRecordWithUndo,
            pickAndAttachDiaperPhoto,
            updateCustomTypes,
            updateHandover,
            clearAllGrowth,
            restoreFromBackupJson,
            switchTab,
            toast
          }
        });
        modalHub.bindModalEvents({ skipCoreModalBindings: true });
        return modalHub;
      }).catch((err) => {
        modalHubPromise = null;
        throw err;
      });
    }
    return modalHubPromise;
  }

  const state = {
    records: [],
    growth: [],
    timers: Utils.createDefaultTimers(),
    customTypes: [],
    handover: Utils.createEmptyHandover(0),
    babyProfile: Utils.normalizeBabyProfile(null),
    bagChecklist: Utils.normalizeBagChecklist(null),
    diaperTracker: Utils.normalizeDiaperTracker(null),
    roleConfig: Utils.normalizeRoleConfig(null),
    quickSettings: Utils.readLocalQuickSettingsSnapshot(),
    serverAuth: {
      supportsRoles: false,
      adminConfigured: false,
      isAdmin: false
    },
    theme: 'light',
    activeTab: 'record',
    selectedDateKey: Utils.toLocalDateKey(Date.now())
  };

  function getPermissions() {
    return Utils.computeEffectivePermissions({
      roleConfig: state.roleConfig,
      isAdmin: Boolean(state.serverAuth && state.serverAuth.isAdmin),
      syncConfigured: Boolean(syncReady && sync && sync.isConfigured()),
      serverSupportsRoles: Boolean(state.serverAuth && state.serverAuth.supportsRoles),
      adminConfigured: Boolean(state.serverAuth && state.serverAuth.adminConfigured)
    });
  }

  function permKey(p) {
    return [
      p.role,
      p.isAdmin ? 1 : 0,
      p.restrictionsActive ? 1 : 0,
      p.lockSync ? 1 : 0,
      p.hideQuickSettings ? 1 : 0,
      p.diaperReadOnly ? 1 : 0,
      p.hideNewbornTodo ? 1 : 0
    ].join('|');
  }

  const loadedModules = new Map();
  const loadingModules = new Map();
  let currentModule = null;
  let tabSwitchSeq = 0;
  let lastBlackoutTapMs = 0;
  let pendingToastPhotoRecord = null;

  let lastSummaryKey = '';
  let lastSummaryCalcAt = 0;
  let lastTimerStripKey = '';

  /* ========================================================================
     1. Safe Sync Guard & Unified Timer Persistence
     ======================================================================== */

  function scheduleSync(opts = {}) {
    if (!syncReady || !sync) return;
    sync.markDirtyAndSchedule(opts);
  }

  async function persistTimerState(nextTimers, {
    schedule = true,
    immediate = true,
    skipPhotos = true,
    notify = true
  } = {}) {
    const now = Date.now();
    const resolved = Utils.resolveDualRunningTimers(nextTimers, now);
    const reconciled = reconcileTimersWithRecords(
      { feed: resolved.feed, sleep: resolved.sleep },
      state.records,
      now
    );
    state.timers = await db.saveTimers(reconciled.timers);

    if (resolved.conflictResolved && resolved.conflictMessage) {
      toast(resolved.conflictMessage);
    }
    if (notify) {
      notifyActiveModule('timers_updated');
    }
    if (schedule) {
      scheduleSync({ immediate, skipPhotos });
    }
    return {
      timers: state.timers,
      clearedKinds: reconciled.clearedKinds
    };
  }

  /* ========================================================================
     2. Shell UI Renderers (Cached & Battery-Friendly)
     ======================================================================== */

  function renderHeaderSummary(force = false) {
    const now = Date.now();
    const sleepRunning = state.timers.sleep.status === 'running';
    if (!force && !sleepRunning && (now - lastSummaryCalcAt) < SHELL_CONSTANTS.SUMMARY_TICK_INTERVAL_MS) {
      return;
    }

    lastSummaryCalcAt = now;
    const dash = Utils.computeDashboardSummary(state.records, state.timers, now);
    const nextKey = [dash.sinceFeedLabel, dash.sleepStateLabel, dash.todayMl, dash.todayWet, dash.todayDirty].join('|');
    if (!force && nextKey === lastSummaryKey) return;
    lastSummaryKey = nextKey;

    if (ui.statSince) ui.statSince.textContent = dash.sinceFeedLabel;
    if (ui.statSleepState) ui.statSleepState.textContent = dash.sleepStateLabel;
    if (ui.statTodayMl) ui.statTodayMl.textContent = dash.todayMl + ' ml';
    if (ui.statTodayDiaper) ui.statTodayDiaper.textContent = dash.todayWet + '尿 ' + dash.todayDirty + '屎';
  }

  function renderHandoverBar() {
    if (!ui.handoverBar || !ui.handoverText) return;
    const h = state.handover || Utils.createEmptyHandover(0);
    const hasText = Boolean(h.text && h.text.trim());

    ui.handoverBar.classList.toggle('is-empty', !hasText);
    ui.handoverBar.classList.toggle('is-done', hasText && Boolean(h.done));
    if (ui.btnEditHandover) ui.btnEditHandover.hidden = !hasText;
    if (ui.btnHandoverDone) {
      ui.btnHandoverDone.hidden = !hasText;
      ui.btnHandoverDone.setAttribute('aria-pressed', String(Boolean(h.done)));
      ui.btnHandoverDone.textContent = h.done ? '✓' : '○';
    }

    if (!hasText) {
      ui.handoverText.textContent = '📌 ＋ 交更便條（按此寫今日交帶）';
      if (ui.handoverMeta) ui.handoverMeta.hidden = true;
    } else {
      ui.handoverText.textContent = '📌 ' + h.text;
      if (ui.handoverMeta) {
        const by = h.author ? h.author + ' · ' : '';
        const when = h.updatedAt ? Utils.formatTimeHM(h.updatedAt) : '';
        ui.handoverMeta.textContent = by + when + (h.done ? '（已完成）' : '');
        ui.handoverMeta.hidden = !(by || when);
      }
    }
  }

  function renderGlobalTimerStrip() {
    if (!ui.globalTimerStrip) return;
    const feedRunning = state.timers.feed.status === 'running';
    const sleepRunning = state.timers.sleep.status === 'running';
    const anyRunning = feedRunning || sleepRunning;

    if (ui.tabLiveDot) ui.tabLiveDot.hidden = !anyRunning;

    if (!anyRunning || state.activeTab === 'record') {
      if (lastTimerStripKey !== 'hidden') {
        lastTimerStripKey = 'hidden';
        ui.globalTimerStrip.hidden = true;
      }
      return;
    }

    const kind = feedRunning ? 'feed' : 'sleep';
    const tObj = feedRunning ? state.timers.feed : state.timers.sleep;
    const clock = Utils.formatTimerClock(Utils.getTimerElapsedMs(tObj, Date.now()), kind === 'sleep');
    const stripKey = kind + '|' + clock + '|' + tObj.startTime;
    if (stripKey === lastTimerStripKey) return;
    lastTimerStripKey = stripKey;

    ui.globalTimerStrip.hidden = false;
    ui.globalTimerStrip.setAttribute('data-kind', kind);
    if (ui.globalTimerBadge) ui.globalTimerBadge.textContent = kind === 'feed' ? '🍼 餵奶計時中' : '🌙 瞓覺計時中';
    if (ui.globalTimerClock) ui.globalTimerClock.textContent = clock;
    if (ui.globalTimerSub) ui.globalTimerSub.textContent = Utils.formatTimeHM(tObj.startTime) + ' 開始 · 跨分頁常駐';
  }

  function renderGlobalWhiteNoiseStrip(wnState) {
    const wn = wnState || whiteNoiseFacade.getEngineState();

    if (ui.globalWnStrip) {
      if (!wn.isPlaying || state.activeTab === 'whitenoise') {
        ui.globalWnStrip.hidden = true;
      } else {
        ui.globalWnStrip.hidden = false;
        if (ui.globalWnLabel) ui.globalWnLabel.textContent = wn.activeLabel || '安撫音檔';
        if (ui.globalWnRem) {
          ui.globalWnRem.textContent = wn.remainingMs > 0 ? Utils.formatCountdownMS(wn.remainingMs) : '♾️';
        }
      }
    }

    if (ui.wnBlackoutOverlay && !ui.wnBlackoutOverlay.hidden) {
      if (!wn.isPlaying) {
        closeWhiteNoiseBlackout();
        return;
      }
      if (ui.wnBlackoutInfo) {
        ui.wnBlackoutInfo.textContent = wn.activeLabel + (wn.remainingMs > 0 ? (' · 餘 ' + Utils.formatCountdownMS(wn.remainingMs)) : ' · 無限循環');
      }
    }
  }

  async function openWhiteNoiseBlackout() {
    const wn = whiteNoiseFacade.getEngineState();
    if (!wn.isPlaying) {
      toast('請先喺下方揀選並播放安撫音檔，再開啟純黑防誤觸模式');
      return;
    }
    if (!ui.wnBlackoutOverlay) return;
    ui.wnBlackoutOverlay.hidden = false;
    if (ui.appShell) ui.appShell.inert = true;
    lastBlackoutTapMs = 0;
    renderGlobalWhiteNoiseStrip(wn);
    await whiteNoiseFacade.requestBlackoutWakeLock();
    announce('已進入純黑省電防誤觸模式，快速點兩下畫面即可解鎖返回');
  }

  function closeWhiteNoiseBlackout() {
    if (ui.wnBlackoutOverlay) ui.wnBlackoutOverlay.hidden = true;
    if (ui.appShell && !modals.hasOpenModals()) ui.appShell.inert = false;
    whiteNoiseFacade.releaseBlackoutWakeLock();
  }

  function notifyActiveModule(source) {
    renderHeaderSummary(true);
    renderHandoverBar();
    renderGlobalTimerStrip();
    if (currentModule && typeof currentModule.onDataChange === 'function') {
      try {
        currentModule.onDataChange(source || 'state');
      } catch (err) {
        console.error('Module onDataChange error:', err);
      }
    }
  }

  /* ========================================================================
     3. Clean State Setters & Domain Actions
     ======================================================================== */

  async function upsertRecordInState(rawRecord) {
    const clean = await db.putRecord(rawRecord);
    if (!clean) return null;
    const idx = state.records.findIndex((r) => r.id === clean.id);
    const next = state.records.slice();
    if (idx >= 0) next[idx] = clean;
    else next.unshift(clean);
    state.records = Utils.sortRecordsDesc(next);
    return clean;
  }

  async function saveRecord(rawRecord, toastMsg, opts = {}) {
    const clean = await upsertRecordInState(rawRecord);
    if (!clean) {
      toast('記錄資料格式無效，未能儲存');
      return null;
    }

    const recCheck = reconcileTimersWithRecords(state.timers, state.records, Date.now());
    if (recCheck.clearedKinds.length > 0) {
      await persistTimerState(recCheck.timers, { schedule: false, notify: false });
    }

    if (clean.growthId) {
      const gIdx = state.growth.findIndex((g) => g.id === clean.growthId);
      if (gIdx >= 0) {
        const patchedGrowth = Utils.applyLinkedRecordEditToGrowth(state.growth[gIdx], clean);
        const updatedG = patchedGrowth ? await db.putGrowthItem(patchedGrowth) : null;
        if (updatedG) {
          const nextG = state.growth.slice();
          nextG[gIdx] = updatedG;
          state.growth = nextG;
          scheduleSync({ growth: true });
        }
      }
    }

    notifyActiveModule('record_saved');
    if (toastMsg) toast(toastMsg, opts.toastAction || null);
    const immediatePush = opts.immediate !== undefined ? Boolean(opts.immediate) : (clean.category === 'feed' || clean.category === 'sleep');
    scheduleSync({ immediate: immediatePush });
    return clean;
  }

  function pickAndAttachDiaperPhoto(targetRecord) {
    if (!targetRecord || !targetRecord.id) return;
    if (!ui.toastPhotoPicker || typeof ui.toastPhotoPicker.click !== 'function') {
      ensureModalHub().then((h) => h.openEditModal({ record: targetRecord, focusPhoto: true })).catch(() => {});
      return;
    }
    pendingToastPhotoRecord = targetRecord;
    ui.toastPhotoPicker.value = '';
    ui.toastPhotoPicker.click();
  }

  async function deleteRecordWithUndo(recordId) {
    const now = Date.now();
    const res = Utils.softDeleteRecord(state.records, recordId, now);
    if (!res.deleted) return false;
    state.records = res.records;
    await db.putRecord(res.deleted);

    let prevGrowthSnapshot = null;
    if (res.deleted.growthId) {
      const gIdx = state.growth.findIndex((g) => g.id === res.deleted.growthId);
      if (gIdx >= 0) {
        prevGrowthSnapshot = { ...state.growth[gIdx] };
        const deletedG = Utils.applyLinkedRecordDeleteToGrowth(state.growth[gIdx], now);
        if (deletedG) {
          const savedDelG = await db.putGrowthItem(deletedG);
          if (savedDelG) {
            const nextG = state.growth.slice();
            nextG[gIdx] = savedDelG;
            state.growth = nextG;
            scheduleSync({ growth: true });
          }
        }
      }
    }

    notifyActiveModule('record_deleted');
    scheduleSync();

    toast('已刪除該筆記錄', async () => {
      const restoreTs = Date.now();
      const restoredList = Utils.restoreSoftDeletedRecord(state.records, recordId, restoreTs);
      const restoredItem = restoredList.find((r) => r.id === recordId);
      if (restoredItem) {
        state.records = restoredList;
        await db.putRecord(restoredItem);

        if (prevGrowthSnapshot) {
          const restoredG = await db.putGrowthItem({
            ...prevGrowthSnapshot,
            updatedAt: restoreTs
          });
          if (restoredG) {
            const nextG = state.growth.slice();
            const rIdx = nextG.findIndex((g) => g.id === restoredG.id);
            if (rIdx >= 0) nextG[rIdx] = restoredG;
            else nextG.push(restoredG);
            state.growth = nextG;
            scheduleSync({ growth: true });
          }
        }

        notifyActiveModule('record_restored');
        scheduleSync();
        toast('已復原記錄');
      }
    });
    return true;
  }

  async function saveGrowthItem(rawItem, toastMsg) {
    const clean = await db.putGrowthItem(rawItem);
    if (!clean) return null;
    const nextGrowth = state.growth.slice();
    const idx = nextGrowth.findIndex((g) => g.id === clean.id);
    if (idx >= 0) nextGrowth[idx] = clean;
    else nextGrowth.push(clean);
    state.growth = nextGrowth;

    const linkedId = 'gr_rec_' + clean.id;
    const existingLinked = state.records.find((r) => r.id === linkedId) || null;
    const linkedRec = Utils.buildLinkedRecordFromGrowth(clean, existingLinked, Date.now());
    let recordChanged = false;
    if (linkedRec) {
      await upsertRecordInState(linkedRec);
      recordChanged = true;
    }

    notifyActiveModule('growth_saved');
    if (toastMsg) toast(toastMsg);
    scheduleSync({ growth: true });
    if (recordChanged) scheduleSync();
    return clean;
  }

  async function clearAllGrowth() {
    const now = Date.now();
    let clearedGrowth = 0;
    const nextGrowth = state.growth.map((g) => {
      if (!g || g.deletedAt) return g;
      if (g.kind === 'solid' || g.isCustom || g.done) clearedGrowth += 1;
      const nextItem = Utils.normalizeGrowthItem({
        ...g,
        done: false,
        status: 'pending',
        updatedAt: now,
        deletedAt: now
      });
      return nextItem || g;
    });

    const growthToPut = [];
    for (let i = 0; i < nextGrowth.length; i += 1) {
      const g = nextGrowth[i];
      if (g && g !== state.growth[i]) growthToPut.push(g);
    }
    if (growthToPut.length > 0) await db.putGrowthItemsBatch(growthToPut);
    state.growth = nextGrowth;

    let clearedLinked = 0;
    const recordsToPut = [];
    const nextRecords = state.records.slice();
    for (let i = 0; i < nextRecords.length; i += 1) {
      const r = nextRecords[i];
      if (!r || r.deletedAt) continue;
      if (r.growthId || String(r.id || '').startsWith('gr_rec_')) {
        const softDel = Utils.normalizeRecord({
          ...r,
          deletedAt: now,
          updatedAt: now
        });
        if (softDel) {
          nextRecords[i] = softDel;
          recordsToPut.push(softDel);
          clearedLinked += 1;
        }
      }
    }
    if (recordsToPut.length > 0) await db.putRecordsBatch(recordsToPut);
    if (clearedLinked > 0) {
      state.records = nextRecords;
      renderHeaderSummary(true);
      scheduleSync();
    }

    notifyActiveModule('growth_saved');
    scheduleSync({ growth: true });
    return { clearedGrowth, clearedLinked };
  }

  async function ensureGrowthLinkedRecords() {
    const existingIds = new Set();
    for (let i = 0; i < state.records.length; i += 1) {
      const r = state.records[i];
      if (r && r.id) existingIds.add(r.id);
    }
    const toAdd = [];
    for (let i = 0; i < state.growth.length; i += 1) {
      const g = state.growth[i];
      if (!g || g.deletedAt) continue;
      if ((g.kind === 'vaccine' || g.kind === 'milestone') && !g.done) continue;
      const linkedId = 'gr_rec_' + g.id;
      if (!existingIds.has(linkedId)) {
        const linkedRec = Utils.buildLinkedRecordFromGrowth(g, null, g.updatedAt || Date.now());
        if (linkedRec) {
          toAdd.push(linkedRec);
          existingIds.add(linkedId);
        }
      }
    }
    if (toAdd.length > 0) {
      await db.putRecordsBatch(toAdd);
      state.records = Utils.sortRecordsDesc(state.records.concat(toAdd));
    }
    return toAdd.length;
  }

  async function updateTimers(nextTimers) {
    const res = await persistTimerState(nextTimers, { schedule: true, immediate: true, skipPhotos: true, notify: true });
    return res.timers;
  }

  async function updateCustomTypes(nextList) {
    if (getPermissions().hideQuickSettings) return state.customTypes;
    state.customTypes = await db.saveCustomTypes(nextList);
    notifyActiveModule('custom_types_updated');
    scheduleSync();
    return state.customTypes;
  }

  async function updateHandover(nextHandover, msg) {
    state.handover = await db.saveHandover(nextHandover);
    renderHandoverBar();
    if (msg) toast(msg);
    scheduleSync({ immediate: true, skipPhotos: true });
    return state.handover;
  }

  async function updateBabyProfile(nextProfile, msg) {
    state.babyProfile = await db.saveBabyProfile({
      ...nextProfile,
      updatedAt: Date.now()
    });
    notifyActiveModule('baby_profile_updated');
    if (msg) toast(msg);
    scheduleSync({ skipPhotos: true });
    return state.babyProfile;
  }

  async function updateBagChecklist(nextBag, msg) {
    const prevUpd = Number(state.bagChecklist && state.bagChecklist.updatedAt) || 0;
    state.bagChecklist = await db.saveBagChecklist({
      ...nextBag,
      updatedAt: Math.max(Date.now(), prevUpd + 1)
    });
    notifyActiveModule('bag_checklist_updated');
    if (msg) toast(msg);
    scheduleSync({ skipPhotos: true, delayMs: 2500 });
    return state.bagChecklist;
  }

  async function updateDiaperTracker(nextTracker, msg, undoFn) {
    if (getPermissions().diaperReadOnly) return state.diaperTracker;
    state.diaperTracker = await db.saveDiaperTracker(nextTracker);
    notifyActiveModule('diaper_tracker_updated');
    if (msg) toast(msg, typeof undoFn === 'function' ? undoFn : undefined);
    scheduleSync({ skipPhotos: true });
    return state.diaperTracker;
  }

  async function restoreFromBackupJson(rawSnapshot) {
    const prevQsUpd = Number(state.quickSettings && state.quickSettings.updatedAt) || 0;
    const merged = Utils.parseAndMergeBackupSnapshot({
      records: state.records,
      growth: state.growth,
      customTypes: state.customTypes,
      handover: state.handover,
      babyProfile: state.babyProfile,
      bagChecklist: state.bagChecklist,
      diaperTracker: state.diaperTracker,
      quickSettings: state.quickSettings
    }, rawSnapshot, Date.now());

    if (!merged.valid) return merged;

    state.records = await db.replaceAllRecords(merged.records);
    state.growth = await db.replaceAllGrowth(merged.growth);
    state.customTypes = await db.saveCustomTypes(merged.customTypes);
    state.handover = await db.saveHandover(merged.handover);
    state.babyProfile = await db.saveBabyProfile(merged.babyProfile);
    state.bagChecklist = await db.saveBagChecklist(merged.bagChecklist);
    state.diaperTracker = await db.saveDiaperTracker(merged.diaperTracker);
    if (merged.quickSettings) {
      state.quickSettings = await db.saveQuickSettings(merged.quickSettings);
      if (state.quickSettings.updatedAt > prevQsUpd) {
        Utils.applyQuickSettingsToLocal(state.quickSettings);
      }
    }
    await ensureGrowthLinkedRecords();

    notifyActiveModule('backup_restored');
    scheduleSync({ growth: true });
    scheduleSync();
    return merged;
  }

  async function verifyAdminPassword(password) {
    if (!syncReady || !sync || typeof sync.verifyAdminPassword !== 'function') {
      return { ok: false, error: '同步引擎尚未就緒' };
    }
    const prevQsUpd = Number(state.quickSettings && state.quickSettings.updatedAt) || 0;
    const res = await sync.verifyAdminPassword(password);
    if (!res || !res.ok) return res || { ok: false, error: '驗證失敗' };

    state.serverAuth = {
      supportsRoles: true,
      adminConfigured: true,
      isAdmin: true
    };
    if (res.roleConfig) {
      state.roleConfig = Utils.normalizeRoleConfig(res.roleConfig);
    }
    if (res.bagChecklist) {
      state.bagChecklist = Utils.normalizeBagChecklist(res.bagChecklist);
    }
    if (res.quickSettings) {
      state.quickSettings = Utils.normalizeQuickSettings(res.quickSettings);
      if (state.quickSettings.updatedAt > prevQsUpd) {
        Utils.applyQuickSettingsToLocal(state.quickSettings);
      }
    }
    notifyActiveModule('permissions_updated');
    await sync.syncNow({ silent: true, includeGrowth: false, skipPhotos: true });
    return res;
  }

  async function lockAdminSession() {
    if (!syncReady || !sync || typeof sync.lockAdminSession !== 'function') {
      return { ok: false, error: '同步引擎尚未就緒' };
    }
    state.serverAuth = {
      ...state.serverAuth,
      isAdmin: false
    };
    await sync.lockAdminSession();
    notifyActiveModule('permissions_updated');
    const perms = getPermissions();
    if ((state.activeTab === 'newborn-todo' && perms.hideNewbornTodo) ||
        (state.activeTab === 'quick-settings' && perms.hideQuickSettings)) {
      await switchTab('more');
    }
    return { ok: true };
  }

  async function updateRoleConfig(nextCfg) {
    if (!syncReady || !sync || typeof sync.saveRoleConfigToCloud !== 'function') {
      return { ok: false, error: '同步引擎尚未就緒' };
    }
    const res = await sync.saveRoleConfigToCloud(nextCfg);
    if (!res || !res.ok) return res || { ok: false, error: '儲存權限設定失敗' };
    state.roleConfig = Utils.normalizeRoleConfig(res.roleConfig);
    notifyActiveModule('permissions_updated');
    return res;
  }

  async function fastSyncBeforeSave(timeoutMs = SHELL_CONSTANTS.FAST_SYNC_TIMEOUT_MS) {
    if (!syncReady || !sync || !sync.isConfigured()) {
      return { ok: false, skipped: true };
    }
    return sync.syncFastCheck(timeoutMs);
  }

  /* ========================================================================
     4. Dynamic ES Module Lazy Loader (Lifecycle-Safe Context)
     ======================================================================== */

  const appContext = {
    utils: Utils,
    db,
    get whitenoise() { return wnEngine || whiteNoiseFacade; },
    get sync() { return sync; },
    get photo() { return photo; },
    getPermissions,
    getState: () => ({
      records: state.records,
      growth: state.growth,
      timers: state.timers,
      customTypes: state.customTypes,
      handover: state.handover,
      babyProfile: state.babyProfile,
      bagChecklist: state.bagChecklist,
      diaperTracker: state.diaperTracker,
      roleConfig: state.roleConfig,
      quickSettings: state.quickSettings,
      serverAuth: state.serverAuth,
      activeTab: state.activeTab,
      selectedDateKey: state.selectedDateKey,
      theme: state.theme
    }),
    setSelectedDateKey: (dk) => {
      if (Utils.parseLocalDateKey(dk)) state.selectedDateKey = dk;
    },
    switchTab: (tabId, opts) => switchTab(tabId, opts),
    saveRecord,
    deleteRecordWithUndo,
    saveGrowthItem,
    updateTimers,
    updateCustomTypes,
    updateBabyProfile,
    updateBagChecklist,
    updateDiaperTracker,
    verifyAdminPassword,
    lockAdminSession,
    updateRoleConfig,
    restoreFromBackupJson,
    buildSessionRecordId,
    findCompletedSessionRecord,
    fastSyncBeforeSave,
    openEditModal: (opts) => ensureModalHub().then((h) => h.openEditModal(opts)).catch(() => toast('⚠️ 載入編輯視窗失敗，請重試')),
    openCustomManagerModal: () => ensureModalHub().then((h) => h.openCustomManagerModal()).catch(() => toast('⚠️ 載入管理視窗失敗，請重試')),
    openDynamicModal: (opts) => modals.openDynamic(opts),
    closeDynamicModal: () => modals.closeDynamic(),
    hasOpenModals: () => modals.hasOpenModals(),
    openPhotoViewer: (opts) => ensureModalHub().then((h) => h.openPhotoViewer(opts)).catch(() => toast('⚠️ 載入相片檢視失敗，請重試')),
    openDiaperGalleryModal: (dk) => ensureModalHub().then((h) => h.openDiaperGalleryModal(dk)).catch(() => toast('⚠️ 載入換片相簿失敗，請重試')),
    openConfirmModal: (opts) => modals.openConfirm(opts),
    openCloudModal: () => ensureModalHub().then((h) => h.openSyncModal()).catch(() => toast('⚠️ 載入同步視窗失敗，請重試')),
    openWhiteNoiseBlackout,
    closeWhiteNoiseBlackout,
    pickAndAttachDiaperPhoto,
    toast,
    announce
  };

  async function switchTab(tabId, opts = {}) {
    if (!MODULE_MAP[tabId]) return;
    const perms = getPermissions();
    if (tabId === 'newborn-todo' && perms.hideNewbornTodo) {
      toast('🔒 新生兒待辦清單僅限管理員查閱');
      if (state.activeTab !== 'more') return switchTab('more');
      return;
    }
    if (tabId === 'quick-settings' && perms.hideQuickSettings) {
      toast('🔒 快捷設定僅限管理員修改');
      if (state.activeTab !== 'more') return switchTab('more');
      return;
    }
    const seq = ++tabSwitchSeq;
    state.activeTab = tabId;

    const navTabId = (tabId === 'whitenoise' || tabId === 'bag' || tabId === 'diaper' || tabId === 'doctor' || tabId === 'newborn-todo' || tabId === 'quick-settings')
      ? 'more'
      : (tabId === 'growth-chart' && opts && opts.from === 'charts' ? 'charts' : tabId);

    document.querySelectorAll('.bottom-tab').forEach((btn) => {
      const isSelected = btn.getAttribute('data-tab') === navTabId;
      btn.setAttribute('aria-selected', String(isSelected));
      btn.setAttribute('tabindex', isSelected ? '0' : '-1');
    });

    if (ui.moduleStage) {
      const tabDomId = document.getElementById('tab-' + navTabId) ? ('tab-' + navTabId) : 'tab-record';
      ui.moduleStage.setAttribute('aria-labelledby', tabDomId);
    }

    if (ui.shellRecordHead) ui.shellRecordHead.hidden = tabId !== 'record';
    renderGlobalTimerStrip();
    renderGlobalWhiteNoiseStrip();

    const stage = ui.moduleStage;
    if (!stage) return;

    if (currentModule && typeof currentModule.unmount === 'function') {
      try { await currentModule.unmount(); } catch (_) {}
    }
    currentModule = null;

    let mod = loadedModules.get(tabId);
    if (!mod || (tabId === 'whitenoise' && !wnEngine)) {
      clearEl(stage);
      stage.appendChild(el('div', { class: 'module-loading-state', text: '正在載入模組…' }));
      try {
        if (tabId === 'whitenoise' && !wnEngine) {
          await ensureWhiteNoise();
          if (seq !== tabSwitchSeq) return;
        }
        if (!mod) {
          let p = loadingModules.get(tabId);
          if (!p) {
            const modUrl = MODULE_MAP[tabId] + '?v=' + encodeURIComponent(Utils.APP_VERSION);
            p = import(modUrl).then(async (imported) => {
              const loaded = imported.default || imported;
              if (typeof loaded.init === 'function') {
                await loaded.init(appContext);
              }
              loadedModules.set(tabId, loaded);
              loadingModules.delete(tabId);
              return loaded;
            }).catch((err) => {
              loadingModules.delete(tabId);
              throw err;
            });
            loadingModules.set(tabId, p);
          }
          mod = await p;
          if (seq !== tabSwitchSeq) return;
        }
      } catch (_) {
        if (seq !== tabSwitchSeq) return;
        clearEl(stage);
        stage.appendChild(el('div', { class: 'empty-state' }, [
          el('p', { text: '載入分頁模組失敗（如離線首次使用，請確認連網刷新一次讓 PWA 完成快取）。' }),
          el('button', {
            type: 'button',
            class: 'btn-primary',
            text: '重試載入',
            onClick: () => switchTab(tabId, opts)
          })
        ]));
        return;
      }
    }

    if (seq !== tabSwitchSeq) return;
    currentModule = mod;
    clearEl(stage);

    try {
      if (typeof mod.mount === 'function') {
        await mod.mount(stage, opts);
      }
    } catch (err) {
      console.error('Module mount failed:', err);
      clearEl(stage);
      stage.appendChild(el('div', { class: 'empty-state', text: '畫面渲染異常，請重試。' }));
    }
    window.scrollTo({ top: 0, behavior: 'auto' });

    if (syncReady && sync && sync.isConfigured() && navigator.onLine !== false) {
      const elapsed = Date.now() - sync.getLastPullAt();
      if (tabId === 'record' && elapsed > SHELL_CONSTANTS.TAB_SYNC_RECORD_COOLDOWN_MS) {
        sync.syncNow({ silent: true, includeGrowth: false, skipPhotos: true });
      } else if ((tabId === 'growth' || tabId === 'growth-chart') && elapsed > SHELL_CONSTANTS.TAB_SYNC_GROWTH_COOLDOWN_MS) {
        sync.syncNow({ silent: true, includeGrowth: true, skipPhotos: true });
      }
    }
  }

  /* ========================================================================
     5. Shell Event Bindings
     ======================================================================== */

  function bindShellEvents() {
    const bottomTabs = Array.from(document.querySelectorAll('.bottom-tab'));
    bottomTabs.forEach((btn, idx) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
      btn.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        let nextIdx = idx;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % bottomTabs.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + bottomTabs.length) % bottomTabs.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = bottomTabs.length - 1;
        const targetBtn = bottomTabs[nextIdx];
        if (targetBtn) {
          targetBtn.focus();
          switchTab(targetBtn.getAttribute('data-tab'));
        }
      });
    });

    ui.btnOpenSync?.addEventListener('click', () => {
      ensureModalHub().then((h) => h.openSyncModal()).catch(() => toast('⚠️ 載入同步視窗失敗，請重試'));
    });
    ui.btnOpenShare?.addEventListener('click', () => {
      ensureModalHub().then((h) => h.openShareModal()).catch(() => toast('⚠️ 載入分享視窗失敗，請重試'));
    });
    ui.btnThemeToggle?.addEventListener('click', async () => {
      const next = state.theme === 'dark' ? 'light' : 'dark';
      state.theme = applyThemeToDocument(ui, next);
      await db.saveTheme(next);
      toast(next === 'dark' ? '已切換夜間低藍光模式' : '已切換日間模式');
    });

    ui.btnGlobalTimerGoto?.addEventListener('click', () => {
      const mode = state.timers.sleep.status === 'running' ? 'sleep' : 'feed';
      switchTab('record', { mode });
    });

    ui.btnGlobalWnGoto?.addEventListener('click', () => switchTab('whitenoise'));
    ui.btnGlobalWnStop?.addEventListener('click', () => {
      whiteNoiseFacade.stopWhiteNoise();
      toast('⏹ 已停止白噪音播放');
    });

    ui.wnBlackoutOverlay?.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'btn-blackout-stop') return;
      const now = Date.now();
      if (now - lastBlackoutTapMs <= SHELL_CONSTANTS.BLACKOUT_DOUBLE_TAP_MS) {
        closeWhiteNoiseBlackout();
      } else {
        lastBlackoutTapMs = now;
      }
    });

    ui.btnBlackoutStop?.addEventListener('click', (e) => {
      e.stopPropagation();
      whiteNoiseFacade.stopWhiteNoise();
      closeWhiteNoiseBlackout();
      toast('⏹ 已停止安撫聲並退出純黑模式');
    });

    ui.btnOpenHandover?.addEventListener('click', () => {
      ensureModalHub().then((h) => h.openHandoverModal()).catch(() => toast('⚠️ 載入交更視窗失敗，請重試'));
    });
    ui.btnEditHandover?.addEventListener('click', () => {
      ensureModalHub().then((h) => h.openHandoverModal()).catch(() => toast('⚠️ 載入交更視窗失敗，請重試'));
    });
    ui.btnHandoverDone?.addEventListener('click', async () => {
      if (!state.handover.text) return;
      await updateHandover({
        ...state.handover,
        done: !state.handover.done,
        updatedAt: Date.now()
      }, !state.handover.done ? '✅ 已標記交更交帶完成' : '已取消完成標記');
    });

    ui.toastUndo?.addEventListener('click', () => triggerUndo());
    ui.toastPhotoPicker?.addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      const target = pendingToastPhotoRecord;
      pendingToastPhotoRecord = null;
      if (!f || !target || !target.id || !photo) return;
      toast('⏳ 正在處理並補附換片相片…');
      try {
        const comp = await photo.compressImageFile(f);
        const savedPh = await photo.saveLocalDiaperPhoto(comp, target.timestamp || Date.now());
        const latest = state.records.find((r) => r.id === target.id && !r.deletedAt) || target;
        await saveRecord({
          ...latest,
          photoId: savedPh.photoId,
          updatedAt: Date.now()
        }, '📷 已補附換片相片（有網即上 Drive）');
      } catch (err) {
        toast('⚠️ ' + (err && err.message ? err.message : '處理相片失敗'));
      }
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) modals.close(backdrop);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (ui.wnBlackoutOverlay && !ui.wnBlackoutOverlay.hidden) {
          closeWhiteNoiseBlackout();
          return;
        }
        if (modals.hasOpenModals()) {
          modals.closeTop();
        }
      }
    });

    window.addEventListener(Utils.QUICK_SETTINGS_DIRTY_EVENT, async () => {
      if (getPermissions().hideQuickSettings) return;
      const snap = Utils.readLocalQuickSettingsSnapshot();
      state.quickSettings = await db.saveQuickSettings(snap);
      scheduleSync({ skipPhotos: true, delayMs: 1200 });
    });

    ui.btnCloseDynamic?.addEventListener('click', () => modals.closeDynamic());
    ui.btnCloseConfirm?.addEventListener('click', () => modals.resolveTopConfirm(false));
    ui.btnConfirmCancel?.addEventListener('click', () => modals.resolveTopConfirm(false));
    ui.btnConfirmOk?.addEventListener('click', () => modals.resolveTopConfirm(true));
  }

  /* ========================================================================
     6. Phased App Bootstrap Sequence
     ======================================================================== */

  function initServices() {
    photo = createPhotoManager({ db, getSync: () => sync });
    sync = createSyncEngine({
      db,
      getState: () => ({
        records: state.records,
        growth: state.growth,
        timers: state.timers,
        customTypes: state.customTypes,
        handover: state.handover,
        babyProfile: state.babyProfile,
        bagChecklist: state.bagChecklist,
        diaperTracker: state.diaperTracker,
        roleConfig: state.roleConfig,
        quickSettings: state.quickSettings
      }),
      onMerged: async (merged) => {
        const prevPermsKey = permKey(getPermissions());
        const prevQs = state.quickSettings;
        const prevQsUpd = Number(prevQs && prevQs.updatedAt) || 0;

        state.records = Utils.sortRecordsDesc(
          (merged.records || []).map((r) => (Utils.isCleanStoredRecord(r) ? r : Utils.normalizeRecord(r))).filter(Boolean)
        );
        state.growth = (merged.growth || []).map(Utils.normalizeGrowthItem).filter(Boolean);
        state.customTypes = (merged.customTypes || []).map(Utils.normalizeCustomType).filter(Boolean);
        state.handover = Utils.normalizeHandover(merged.handover);
        if (merged.babyProfile !== undefined) {
          state.babyProfile = Utils.normalizeBabyProfile(merged.babyProfile);
        }
        if (merged.bagChecklist !== undefined) {
          state.bagChecklist = Utils.normalizeBagChecklist(merged.bagChecklist);
        }
        if (merged.diaperTracker !== undefined) {
          state.diaperTracker = Utils.normalizeDiaperTracker(merged.diaperTracker);
        }
        if (merged.roleConfig !== undefined) {
          state.roleConfig = Utils.normalizeRoleConfig(merged.roleConfig);
        }
        if (merged.serverAuth !== undefined) {
          state.serverAuth = {
            supportsRoles: Boolean(merged.serverAuth.supportsRoles),
            adminConfigured: Boolean(merged.serverAuth.adminConfigured),
            isAdmin: Boolean(merged.serverAuth.isAdmin)
          };
        }
        if (merged.quickSettings !== undefined) {
          state.quickSettings = Utils.normalizeQuickSettings(merged.quickSettings);
        }

        const nextPerms = getPermissions();
        if (state.quickSettings && (
          state.quickSettings.updatedAt > prevQsUpd ||
          (nextPerms.hideQuickSettings && JSON.stringify(state.quickSettings) !== JSON.stringify(prevQs))
        )) {
          Utils.applyQuickSettingsToLocal(state.quickSettings);
        }

        await persistTimerState(merged.timers, { schedule: false, notify: false });
        await ensureGrowthLinkedRecords();
        notifyActiveModule('sync_merged');

        if (permKey(nextPerms) !== prevPermsKey) {
          notifyActiveModule('permissions_updated');
          if ((state.activeTab === 'newborn-todo' && nextPerms.hideNewbornTodo) ||
              (state.activeTab === 'quick-settings' && nextPerms.hideQuickSettings)) {
            await switchTab('more');
          }
        }

        if (merged.conflictWarning) {
          toast('⚠️ ' + merged.conflictWarning);
        } else if (Array.isArray(merged.clearedZombieKinds) && merged.clearedZombieKinds.length > 0) {
          const z = merged.clearedZombieKinds[0];
          toast('☁️ 另一位家人已完成並儲存該次' + (z.kind === 'sleep' ? '瞓覺' : '餵奶') + '，已自動結束本機計時條');
        } else if (!merged.silent && (merged.added > 0 || merged.updated > 0)) {
          toast('☁️ 已同步更新（新增 ' + merged.added + '・更新 ' + merged.updated + '）');
        }
      },
      onStatusChange: ({ state: st, text }) => {
        if (ui.syncDot) ui.syncDot.setAttribute('data-state', st);
        if (ui.syncStatusLabel) ui.syncStatusLabel.textContent = text;
      }
    });

    syncReady = true;
  }

  async function loadInitialState() {
    await db.openDb();
    if (!db.isIdbAvailable() && ui.storageWarning) {
      ui.storageWarning.textContent = '⚠️ 瀏覽器處於嚴格私密模式，無法開啟 IndexedDB，資料只會暫存於今次畫面。';
      ui.storageWarning.hidden = false;
    }

    const migRes = await db.migrateFromV09IfNeeded();
    const [records, growth, stateMap, syncCfg] = await Promise.all([
      db.getAllRecords(),
      db.getAllGrowth(),
      db.getAllStateEntries(),
      db.getSyncConfig()
    ]);

    const timers = stateMap.timers ? Utils.sanitizeTimersBundle(stateMap.timers) : Utils.createDefaultTimers();
    const customTypes = Utils.mergeCustomTypes(stateMap.customTypes || [], []);
    const handover = stateMap.handover ? Utils.normalizeHandover(stateMap.handover) : Utils.createEmptyHandover(0);
    const babyProfile = Utils.normalizeBabyProfile(stateMap.baby_profile_v1);
    const bagChecklist = Utils.normalizeBagChecklist(stateMap.mama_bag_checklist_v1);
    const diaperTracker = Utils.normalizeDiaperTracker(stateMap.diaper_tracker_v1);
    const roleConfig = Utils.normalizeRoleConfig(stateMap.role_config_v1);
    const localQs = Utils.readLocalQuickSettingsSnapshot();
    const dbQs = Utils.normalizeQuickSettings(stateMap.quick_settings_v1);
    const quickSettings = Utils.mergeQuickSettings(localQs, dbQs);
    if (dbQs.updatedAt > localQs.updatedAt) {
      Utils.applyQuickSettingsToLocal(dbQs);
    }
    const savedTheme = (stateMap.theme === 'light' || stateMap.theme === 'dark') ? stateMap.theme : null;

    state.records = records;
    state.growth = growth;
    state.customTypes = customTypes;
    state.handover = handover;
    state.babyProfile = babyProfile;
    state.bagChecklist = bagChecklist;
    state.diaperTracker = diaperTracker;
    state.roleConfig = roleConfig;
    state.quickSettings = quickSettings;
    state.serverAuth = {
      supportsRoles: Boolean(syncCfg && syncCfg.serverSupportsRoles),
      adminConfigured: Boolean(syncCfg && syncCfg.adminConfigured),
      isAdmin: Boolean(syncCfg && syncCfg.isAdmin)
    };
    const now = Date.now();
    const resolved = Utils.resolveDualRunningTimers(timers, now);
    const reconciled = reconcileTimersWithRecords({ feed: resolved.feed, sleep: resolved.sleep }, state.records, now);
    state.timers = reconciled.timers;
    if (resolved.conflictResolved || reconciled.clearedKinds.length > 0) {
      await db.saveTimers(reconciled.timers);
    }
    await ensureGrowthLinkedRecords();

    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    state.theme = applyThemeToDocument(ui, savedTheme || (prefersDark ? 'dark' : 'light'));
    return migRes;
  }

  function startShellInterval() {
    if (tickIntervalId) window.clearInterval(tickIntervalId);
    tickIntervalId = window.setInterval(() => {
      if (document.hidden) return;
      const t = state.timers;
      const hasRunningTimer = Boolean(
        (t && t.feed && t.feed.status === 'running') ||
        (t && t.sleep && t.sleep.status === 'running')
      );
      if (hasRunningTimer) {
        renderGlobalTimerStrip();
        renderHeaderSummary(false);
        if (currentModule && typeof currentModule.onTick === 'function') {
          try { currentModule.onTick(Date.now()); } catch (_) {}
        }
      } else {
        renderHeaderSummary(false);
      }
    }, 1000);
  }

  async function bootstrap() {
    if (ui.versionBadge) {
      ui.versionBadge.textContent = Utils.APP_VERSION;
      ui.versionBadge.setAttribute('aria-label', '目前版本 ' + Utils.APP_VERSION);
    }

    initServices();
    bindShellEvents();

    const bootAt = Date.now();
    let lastVisibleAt = bootAt;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') lastVisibleAt = Date.now();
    });
    setupServiceWorkerUpdates({
      toast,
      canAutoReload: () => {
        if (modals.hasOpenModals()) return false;
        if (ui.wnBlackoutOverlay && !ui.wnBlackoutOverlay.hidden) return false;
        const ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) {
          return false;
        }
        const now = Date.now();
        return (now - bootAt) <= 10000 || (now - lastVisibleAt) <= 4000;
      }
    });

    const migRes = await loadInitialState();

    renderHeaderSummary(true);
    renderHandoverBar();
    whiteNoiseFacade.subscribeWhiteNoise(renderGlobalWhiteNoiseStrip);

    await switchTab('record');

    if (migRes && migRes.migrated) {
      toast('🎉 已從 v0.9 無損過戶 ' + migRes.meta.migratedRecords + ' 筆記錄至統一 IndexedDB！');
    }

    startShellInterval();
    await sync.startAutoSync();
  }

  bootstrap().catch((err) => {
    console.error('Bootstrap failed:', err);
    if (ui.moduleStage) {
      clearEl(ui.moduleStage);
      ui.moduleStage.appendChild(el('div', { class: 'empty-state', text: '系統啟動失敗，請重新整理頁面。' }));
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAppShell);
} else {
  initAppShell();
}