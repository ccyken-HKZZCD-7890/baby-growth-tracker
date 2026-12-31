/* ==========================================================================
   BB成長記錄表 v1.2.1 — core/shell-ui.js
   職責：
   1. 集中管理外殼常數（消除散落 magic values）
   2. 統一快取常用 DOM 參照（createUiRefs）與空值保護
   3. 標準化非同步錯誤處理（AppError + runAction）
   4. 強化版多層彈窗堆疊（createModalStack）：每層獨立保存回呼、確認框排隊防重疊、finally 還原焦點
   5. 共用 Toast、主題套用、靜態日期文字同步、剪貼簿與檔案下載工具
   ========================================================================== */

import { formatDateChineseWithWeekday } from './utils.js';

export const SHELL_CONSTANTS = Object.freeze({
  TOAST_MS: 3500,
  TOAST_UNDO_MS: 8000,
  TOAST_UPDATE_MS: 15000,
  SW_UPDATE_THROTTLE_MS: 30000,
  SW_RELOAD_COOLDOWN_MS: 15000,
  FAST_SYNC_TIMEOUT_MS: 3000,
  DEFAULT_ARCHIVE_DAYS: 60,
  FEED_MAX_DURATION_MIN: 240,
  BLACKOUT_DOUBLE_TAP_MS: 450,
  TAB_SYNC_RECORD_COOLDOWN_MS: 4000,
  TAB_SYNC_GROWTH_COOLDOWN_MS: 8000,
  SUMMARY_TICK_INTERVAL_MS: 15000,
  URL_REVOKE_DELAY_MS: 3000
});

export class AppError extends Error {
  constructor(message, code = 'APP_ERROR', cause = null) {
    super(message || '操作失敗，請稍後再試');
    this.name = 'AppError';
    this.code = code;
    this.cause = cause;
  }
}

export function createUiRefs(doc = document) {
  const cache = new Map();
  const byId = (id) => {
    if (!doc || typeof doc.getElementById !== 'function') return null;
    if (!cache.has(id)) {
      cache.set(id, doc.getElementById(id));
    }
    return cache.get(id);
  };

  return {
    appShell: doc && typeof doc.querySelector === 'function' ? doc.querySelector('.app-shell') : null,
    // Announcer, Banner, Header
    srAnnouncer: byId('sr-announcer'),
    storageWarning: byId('storage-warning'),
    metaThemeColor: byId('meta-theme-color'),
    versionBadge: byId('app-version-badge'),
    btnOpenSync: byId('btn-open-sync'),
    syncDot: byId('sync-dot'),
    syncStatusLabel: byId('sync-status-label'),
    btnOpenShare: byId('btn-open-share'),
    btnThemeToggle: byId('btn-theme-toggle'),
    themeIcon: byId('theme-icon'),
    themeText: byId('theme-text'),

    // Persistent Strips
    globalTimerStrip: byId('global-timer-strip'),
    globalTimerBadge: byId('global-timer-badge'),
    globalTimerClock: byId('global-timer-clock'),
    globalTimerSub: byId('global-timer-sub'),
    btnGlobalTimerGoto: byId('btn-global-timer-goto'),

    globalWnStrip: byId('global-wn-strip'),
    globalWnLabel: byId('global-wn-label'),
    globalWnRem: byId('global-wn-rem'),
    btnGlobalWnGoto: byId('btn-global-wn-goto'),
    btnGlobalWnStop: byId('btn-global-wn-stop'),

    // Record Head Summary & Handover
    shellRecordHead: byId('shell-record-head'),
    statSince: byId('stat-since'),
    statSleepState: byId('stat-sleep-state'),
    statTodayMl: byId('stat-today-ml'),
    statTodayDiaper: byId('stat-today-diaper'),
    handoverBar: byId('handover-bar'),
    btnHandoverDone: byId('btn-handover-done'),
    btnOpenHandover: byId('btn-open-handover'),
    handoverText: byId('handover-text'),
    handoverMeta: byId('handover-meta'),
    btnEditHandover: byId('btn-edit-handover'),

    // Stage & Navigation
    moduleStage: byId('module-stage'),
    tabLiveDot: byId('tab-live-dot'),

    // Modals: Edit
    modalEdit: byId('modal-edit'),
    modalEditTitle: byId('modal-edit-title'),
    btnCloseEdit: byId('btn-close-edit'),
    editForm: byId('edit-form'),
    editId: byId('edit-id'),
    editCategory: byId('edit-category'),
    editTimeField: byId('edit-time-field'),
    editTimeLabel: byId('edit-time-label'),
    editTime: byId('edit-time'),
    editDateLabel: byId('edit-date-label'),
    editDateDisplay: byId('edit-date-display'),
    editDate: byId('edit-date'),
    editDynamicFields: byId('edit-dynamic-fields'),
    editNoteLabel: byId('edit-note-label'),
    editNote: byId('edit-note'),
    editNoteTagsHost: byId('edit-note-tags-host'),
    editError: byId('edit-error'),
    btnCancelEdit: byId('btn-cancel-edit'),
    btnDeleteEdit: byId('btn-delete-edit'),

    // Modals: Sync
    modalSync: byId('modal-sync'),
    btnCloseSync: byId('btn-close-sync'),
    syncStatusBox: byId('sync-status-box'),
    inputSyncUrl: byId('input-sync-url'),
    inputSyncSecret: byId('input-sync-secret'),
    inputSyncDevice: byId('input-sync-device'),
    btnSaveSyncCfg: byId('btn-save-sync-cfg'),
    btnSyncNow: byId('btn-sync-now'),
    btnCopyInvite: byId('btn-copy-invite'),
    btnDisconnectSync: byId('btn-disconnect-sync'),
    inputInviteCode: byId('input-invite-code'),
    btnApplyInvite: byId('btn-apply-invite'),
    storageReportBox: byId('storage-report-box'),
    btnClearPhotoCache: byId('btn-clear-photo-cache'),
    btnClearAllGrowth: byId('btn-clear-all-growth'),
    btnCloudBackupNow: byId('btn-cloud-backup-now'),
    btnCloudRestoreNow: byId('btn-cloud-restore-now'),
    btnArchivePurge: byId('btn-archive-purge'),
    syncRoleSection: byId('sync-role-section'),
    roleStatusBox: byId('role-status-box'),
    roleAdminUnlockBox: byId('role-admin-unlock-box'),
    inputAdminPassword: byId('input-admin-password'),
    btnVerifyAdmin: byId('btn-verify-admin'),
    roleControlsBox: byId('role-controls-box'),
    chkRoleEnabled: byId('chk-role-enabled'),
    chkRoleLockSync: byId('chk-role-lock-sync'),
    chkRoleHideQuick: byId('chk-role-hide-quick'),
    chkRoleDiaperRo: byId('chk-role-diaper-ro'),
    chkRoleHideTodo: byId('chk-role-hide-todo'),
    btnSaveRoleCfg: byId('btn-save-role-cfg'),
    btnLockAdmin: byId('btn-lock-admin'),

    // Modals: Share
    modalShare: byId('modal-share'),
    btnCloseShare: byId('btn-close-share'),
    shareRangeInfo: byId('share-range-info'),
    btnCopyText: byId('btn-copy-text'),
    btnNativeShare: byId('btn-native-share'),
    btnExportCsv: byId('btn-export-csv'),
    btnShareGotoCloud: byId('btn-share-goto-cloud'),
    shareBackupSection: byId('share-backup-section'),
    btnExportJson: byId('btn-export-json'),
    inputImportJson: byId('input-import-json'),

    // Modals: Handover & Custom
    modalHandover: byId('modal-handover'),
    btnCloseHandover: byId('btn-close-handover'),
    handoverForm: byId('handover-form'),
    inputHandoverText: byId('input-handover-text'),
    btnClearHandover: byId('btn-clear-handover'),
    modalCustom: byId('modal-custom'),
    btnCloseCustom: byId('btn-close-custom'),
    customAddForm: byId('custom-add-form'),
    inputCustomName: byId('input-custom-name'),
    inputCustomEmoji: byId('input-custom-emoji'),
    customError: byId('custom-error'),
    customItemsList: byId('custom-items-list'),

    // Modals: Dynamic, Gallery, Photo, Confirm
    modalDynamic: byId('modal-dynamic'),
    modalDynamicTitle: byId('modal-dynamic-title'),
    btnCloseDynamic: byId('btn-close-dynamic'),
    modalDynamicBody: byId('modal-dynamic-body'),

    modalPhotoGallery: byId('modal-photo-gallery'),
    btnCloseGallery: byId('btn-close-gallery'),
    btnGalPrev: byId('btn-gal-prev'),
    galDateDisplay: byId('gal-date-display'),
    inputGalDate: byId('input-gal-date'),
    btnGalToday: byId('btn-gal-today'),
    btnGalNext: byId('btn-gal-next'),
    gallerySummary: byId('gallery-summary'),
    galleryList: byId('gallery-list'),
    btnGalleryDone: byId('btn-gallery-done'),

    modalPhoto: byId('modal-photo'),
    btnClosePhoto: byId('btn-close-photo'),
    photoViewerMeta: byId('photo-viewer-meta'),
    photoViewerLoading: byId('photo-viewer-loading'),
    photoViewerImg: byId('photo-viewer-img'),
    photoViewerError: byId('photo-viewer-error'),
    btnPhotoShare: byId('btn-photo-share'),
    btnPhotoDone: byId('btn-photo-done'),

    modalConfirm: byId('modal-confirm'),
    modalConfirmTitle: byId('modal-confirm-title'),
    btnCloseConfirm: byId('btn-close-confirm'),
    modalConfirmDesc: byId('modal-confirm-desc'),
    btnConfirmCancel: byId('btn-confirm-cancel'),
    btnConfirmOk: byId('btn-confirm-ok'),

    // Blackout & Toast
    wnBlackoutOverlay: byId('wn-blackout-overlay'),
    wnBlackoutInfo: byId('wn-blackout-info'),
    btnBlackoutStop: byId('btn-blackout-stop'),
    toast: byId('toast'),
    toastMsg: byId('toast-msg'),
    toastUndo: byId('toast-undo'),
    toastPhotoPicker: byId('toast-photo-picker')
  };
}

export function createToastManager(ui) {
  let toastTimer = null;
  let toastUndoAction = null;

  function announce(msg) {
    if (ui.srAnnouncer) ui.srAnnouncer.textContent = String(msg || '');
  }

  function toast(msg, actionOrUndoFn, actionLabel) {
    if (!ui.toast || !ui.toastMsg) return;
    ui.toastMsg.textContent = String(msg || '');
    let fn = null;
    let label = '復原';
    let customDurationMs = 0;
    if (typeof actionOrUndoFn === 'function') {
      fn = actionOrUndoFn;
      if (typeof actionLabel === 'string' && actionLabel.trim()) label = actionLabel.trim();
    } else if (actionOrUndoFn && typeof actionOrUndoFn === 'object' && typeof actionOrUndoFn.onClick === 'function') {
      fn = actionOrUndoFn.onClick;
      if (typeof actionOrUndoFn.label === 'string' && actionOrUndoFn.label.trim()) label = actionOrUndoFn.label.trim();
      if (Number.isFinite(actionOrUndoFn.durationMs) && actionOrUndoFn.durationMs > 0) {
        customDurationMs = actionOrUndoFn.durationMs;
      }
    }
    toastUndoAction = fn;
    if (ui.toastUndo) {
      ui.toastUndo.textContent = label;
      ui.toastUndo.hidden = !toastUndoAction;
    }
    ui.toast.hidden = false;
    announce(msg);

    if (toastTimer) window.clearTimeout(toastTimer);
    const delayMs = customDurationMs || (toastUndoAction ? SHELL_CONSTANTS.TOAST_UNDO_MS : SHELL_CONSTANTS.TOAST_MS);
    toastTimer = window.setTimeout(() => {
      ui.toast.hidden = true;
      toastUndoAction = null;
    }, delayMs);
  }

  async function triggerUndo() {
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    const fn = toastUndoAction;
    toastUndoAction = null;
    if (ui.toast) ui.toast.hidden = true;
    if (typeof fn === 'function') await fn();
  }

  return { announce, toast, triggerUndo };
}

export async function runAction(action, { toast, successMessage = '', fallbackError = '操作失敗，請稍後再試', onError = null, silentError = false } = {}) {
  try {
    const result = await action();
    if (successMessage && typeof toast === 'function') {
      toast(successMessage);
    }
    return { ok: true, result, error: null };
  } catch (err) {
    console.error('[AppActionError]', err);
    const msg = (err && err.message) ? err.message : fallbackError;
    if (typeof onError === 'function') {
      try { onError(err, msg); } catch (_) {}
    }
    if (!silentError && typeof toast === 'function') {
      toast(msg);
    }
    return { ok: false, result: null, error: err };
  }
}

export function applyThemeToDocument(ui, theme) {
  const safe = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', safe);
  if (ui.metaThemeColor) {
    ui.metaThemeColor.setAttribute('content', safe === 'dark' ? '#141518' : '#f8f6f2');
  }
  if (ui.btnThemeToggle) {
    ui.btnThemeToggle.setAttribute('aria-pressed', String(safe === 'dark'));
    ui.btnThemeToggle.setAttribute('aria-label', safe === 'dark' ? '切換至日間模式' : '切換至夜間模式');
  }
  if (ui.themeIcon) ui.themeIcon.textContent = safe === 'dark' ? '☀️' : '🌙';
  if (ui.themeText) ui.themeText.textContent = safe === 'dark' ? '日間' : '夜間';
  return safe;
}

export function syncStaticDateDisplay(inputEl, displayEl, dateVal) {
  if (inputEl && dateVal) inputEl.value = dateVal;
  if (displayEl) {
    displayEl.textContent = formatDateChineseWithWeekday(dateVal || (inputEl ? inputEl.value : ''));
  }
}

/* ==========================================================================
   Proper Stacked Modal Manager (Per-Entry Callbacks + Confirm Queue + Focus Restore)
   ========================================================================== */

export function createModalStack({
  doc = document,
  appShell = null,
  confirmModal = null,
  confirmTitle = null,
  confirmDesc = null,
  confirmOk = null,
  confirmCancel = null,
  dynamicModal = null,
  dynamicTitle = null,
  dynamicBody = null,
  dynamicClose = null
} = {}) {
  const stack = [];
  const confirmQueue = [];

  function syncInertLayers() {
    const shellEl = appShell || (doc && typeof doc.querySelector === 'function' ? doc.querySelector('.app-shell') : null);
    const wnBlackout = doc && typeof doc.getElementById === 'function' ? doc.getElementById('wn-blackout-overlay') : null;
    const blackoutOpen = Boolean(wnBlackout && !wnBlackout.hidden);
    const hasOpen = stack.length > 0 || blackoutOpen;
    if (shellEl) {
      shellEl.inert = hasOpen;
      if (hasOpen) shellEl.setAttribute('aria-hidden', 'true');
      else shellEl.removeAttribute('aria-hidden');
    }
    for (let i = 0; i < stack.length; i += 1) {
      const isTop = i === stack.length - 1;
      if (stack[i] && stack[i].el) {
        stack[i].el.inert = !isTop;
      }
    }
  }

  function restoreFocus(el) {
    if (el && typeof el.focus === 'function') {
      try { el.focus(); } catch (_) {}
    }
  }

  function push(modalEl, { focusEl = null, onClose = null, onConfirm = null, onCancel = null } = {}) {
    if (!modalEl) return null;
    const prevFocus = doc && doc.activeElement && typeof doc.activeElement.focus === 'function'
      ? doc.activeElement
      : null;

    const existingIdx = stack.findIndex((entry) => entry.el === modalEl);
    let entry;
    if (existingIdx !== -1) {
      entry = stack.splice(existingIdx, 1)[0];
      entry.onClose = onClose || entry.onClose;
      entry.onConfirm = onConfirm || entry.onConfirm;
      entry.onCancel = onCancel || entry.onCancel;
    } else {
      entry = { el: modalEl, prevFocus, onClose, onConfirm, onCancel, settled: false };
    }
    stack.push(entry);
    modalEl.hidden = false;
    syncInertLayers();

    if (focusEl && typeof focusEl.focus === 'function') {
      window.setTimeout(() => restoreFocus(focusEl), 25);
    }
    return entry;
  }

  async function close(modalEl, { confirmed = false } = {}) {
    if (!modalEl) return false;
    const idx = stack.findIndex((entry) => entry.el === modalEl);
    const entry = idx !== -1 ? stack.splice(idx, 1)[0] : null;
    modalEl.hidden = true;
    modalEl.inert = false;
    syncInertLayers();

    try {
      if (entry) {
        if (!entry.settled) {
          entry.settled = true;
          if (confirmed && typeof entry.onConfirm === 'function') {
            await entry.onConfirm();
          } else if (!confirmed && typeof entry.onCancel === 'function') {
            await entry.onCancel();
          }
        }
        if (typeof entry.onClose === 'function') {
          await entry.onClose({ confirmed });
        }
      }
    } finally {
      if (stack.length === 0 && entry && entry.prevFocus) {
        restoreFocus(entry.prevFocus);
      } else if (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (top && top.el && !top.el.hidden) {
          const focusable = top.el.querySelector('button:not([hidden]):not([disabled]), input:not([hidden]):not([disabled]), [tabindex="0"]');
          if (focusable) restoreFocus(focusable);
        }
      }
      if (modalEl === confirmModal) {
        drainConfirmQueue();
      }
    }
    return true;
  }

  async function closeTop() {
    if (stack.length === 0) return false;
    const top = stack[stack.length - 1];
    return close(top.el, { confirmed: false });
  }

  function showConfirmRequest(req) {
    if (!confirmModal) {
      req.resolve(false);
      return;
    }
    if (confirmTitle) confirmTitle.textContent = req.title;
    if (confirmDesc) confirmDesc.textContent = req.desc;
    if (confirmOk) {
      confirmOk.textContent = req.okText;
      confirmOk.className = req.danger ? 'btn-danger' : 'btn-primary';
    }
    if (confirmCancel) {
      confirmCancel.textContent = req.cancelText;
    }

    push(confirmModal, {
      focusEl: confirmCancel || confirmOk,
      onConfirm: () => req.resolve(true),
      onCancel: () => req.resolve(false)
    });
  }

  function drainConfirmQueue() {
    if (!confirmModal) return;
    const isConfirmActive = stack.some((e) => e.el === confirmModal);
    if (isConfirmActive || confirmQueue.length === 0) return;
    const nextReq = confirmQueue.shift();
    if (nextReq) showConfirmRequest(nextReq);
  }

  function openConfirm({ title = '確認操作', desc = '', okText = '確認', cancelText = '取消', danger = true } = {}) {
    return new Promise((resolve) => {
      const req = { title, desc, okText, cancelText, danger, resolve };
      const isConfirmActive = confirmModal && stack.some((e) => e.el === confirmModal);
      if (isConfirmActive) {
        confirmQueue.push(req);
      } else {
        showConfirmRequest(req);
      }
    });
  }

  async function resolveTopConfirm(confirmed) {
    if (!confirmModal) return false;
    return close(confirmModal, { confirmed: Boolean(confirmed) });
  }

  function openDynamic({ title = '詳情', content = null, bodyNode = null, bodyEl = null, focusEl = null, onClose = null } = {}) {
    if (!dynamicModal || !dynamicBody) return false;
    if (dynamicTitle) dynamicTitle.textContent = title;
    while (dynamicBody.firstChild) dynamicBody.removeChild(dynamicBody.firstChild);
    const resolvedBody = content || bodyNode || bodyEl;
    if (resolvedBody) dynamicBody.appendChild(resolvedBody);
    const entry = push(dynamicModal, { focusEl: focusEl || dynamicClose, onClose });
    if (entry) entry.onClose = onClose;
    return true;
  }

  async function closeDynamic() {
    if (!dynamicModal) return false;
    return close(dynamicModal, { confirmed: false });
  }

  return {
    push,
    close,
    closeTop,
    openConfirm,
    resolveTopConfirm,
    openDynamic,
    closeDynamic,
    size: () => stack.length,
    hasOpenModals: () => stack.length > 0
  };
}

/* ==========================================================================
   Clipboard & File Export Helpers
   ========================================================================== */

export function copyTextSafe(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

export function downloadBlobFile(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), SHELL_CONSTANTS.URL_REVOKE_DELAY_MS);
}

/* ==========================================================================
   Service Worker Update Manager (v1.5.7t)
   ========================================================================== */

const SW_RELOAD_STORAGE_KEY = 'bb_sw_reloaded_at';

export function setupServiceWorkerUpdates({
  swContainer = typeof navigator !== 'undefined' ? navigator.serviceWorker : null,
  toast = null,
  canAutoReload = () => false,
  reloadPage = () => {
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    }
  },
  storage = typeof window !== 'undefined' ? window.sessionStorage : null,
  doc = typeof document !== 'undefined' ? document : null,
  now = () => Date.now(),
  updateThrottleMs = SHELL_CONSTANTS.SW_UPDATE_THROTTLE_MS,
  reloadCooldownMs = SHELL_CONSTANTS.SW_RELOAD_COOLDOWN_MS
} = {}) {
  if (!swContainer || typeof swContainer.register !== 'function') return null;

  const hadController = Boolean(swContainer.controller);
  let registration = null;
  let reloading = false;
  let disposed = false;
  let lastCheckAt = 0;

  function showUpdateToast(waitingWorker) {
    if (typeof toast !== 'function') return;
    toast('🆕 偵測到新版本', {
      label: '按此更新',
      durationMs: SHELL_CONSTANTS.TOAST_UPDATE_MS,
      onClick: () => {
        if (waitingWorker && typeof waitingWorker.postMessage === 'function') {
          try { waitingWorker.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
        }
        reloadPage();
      }
    });
  }

  function readLastReloadAt() {
    try {
      if (!storage || typeof storage.getItem !== 'function') return 0;
      const v = Number.parseInt(storage.getItem(SW_RELOAD_STORAGE_KEY) || '0', 10);
      return Number.isFinite(v) ? v : 0;
    } catch (_) {
      return 0;
    }
  }

  function writeLastReloadAt(ts) {
    try {
      if (storage && typeof storage.setItem === 'function') {
        storage.setItem(SW_RELOAD_STORAGE_KEY, String(ts));
      }
    } catch (_) {}
  }

  function handleNewController() {
    if (disposed || !hadController || reloading) return;
    const curNow = now();
    const lastReloadAt = readLastReloadAt();
    if (lastReloadAt > 0 && (curNow - lastReloadAt) < reloadCooldownMs) {
      showUpdateToast(null);
      return;
    }
    if (typeof canAutoReload === 'function' && canAutoReload()) {
      reloading = true;
      writeLastReloadAt(curNow);
      reloadPage();
    } else {
      showUpdateToast(null);
    }
  }

  function promptWaiting(worker) {
    if (disposed || !worker || !swContainer.controller) return;
    try {
      if (typeof worker.postMessage === 'function') {
        worker.postMessage({ type: 'SKIP_WAITING' });
      }
    } catch (_) {}
    if (hadController && (typeof canAutoReload !== 'function' || !canAutoReload())) {
      showUpdateToast(worker);
    }
  }

  function checkForUpdate(force = false) {
    if (disposed || !registration || typeof registration.update !== 'function') {
      return Promise.resolve(false);
    }
    const curNow = now();
    if (!force && lastCheckAt > 0 && (curNow - lastCheckAt) < updateThrottleMs) {
      return Promise.resolve(false);
    }
    lastCheckAt = curNow;
    return Promise.resolve(registration.update()).then(() => true).catch(() => false);
  }

  const onVisibilityChange = () => {
    if (doc && doc.visibilityState === 'visible') {
      checkForUpdate(false);
    }
  };

  if (typeof swContainer.addEventListener === 'function') {
    swContainer.addEventListener('controllerchange', handleNewController);
  }
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', onVisibilityChange);
  }

  Promise.resolve()
    .then(() => swContainer.register('./sw.js', { updateViaCache: 'none' }))
    .then((reg) => {
      if (disposed || !reg) return;
      registration = reg;
      if (reg.waiting) {
        promptWaiting(reg.waiting);
      }
      if (typeof reg.addEventListener === 'function') {
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing || typeof installing.addEventListener !== 'function') return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && swContainer.controller) {
              promptWaiting(installing);
            }
          });
        });
      }
      checkForUpdate(true);
    })
    .catch(() => {});

  return {
    checkForUpdate,
    notifyUpdateReady: showUpdateToast,
    dispose: () => {
      disposed = true;
      if (typeof swContainer.removeEventListener === 'function') {
        swContainer.removeEventListener('controllerchange', handleNewController);
      }
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
    }
  };
}