/* ==========================================================================
   BB成長記錄表 v1.2.1 — core/shell-modals.js
   職責：集中管理全站 6 大共用彈窗，讓 core/app-shell.js 保持精簡清晰
   1. 全尺寸高清睇相（Layer 2）＋ 當日換片相簿（Layer 1，含 galleryLoadSeq 防競態）
   2. 編輯／補錄記錄彈窗（內置統一 diaperPhotoActions 管理壓縮、預覽、移除與儲存）
   3. 雙雲端同步、Drive 冷封存與空間保養彈窗
   4. 分享與 CSV 匯出彈窗
   5. 交更便條與自定義項目管理彈窗
   ========================================================================== */

import * as Utils from './utils.js';
import {
  SHELL_CONSTANTS,
  AppError,
  runAction,
  copyTextSafe,
  downloadBlobFile
} from './shell-ui.js';

const { el, clearEl } = Utils;

export function createShellModals({
  ui,
  modals,
  db,
  getSync,
  getPhoto,
  getState,
  actions
}) {
  let shareRange = 'today';
  let archiveDays = SHELL_CONSTANTS.DEFAULT_ARCHIVE_DAYS;
  let editMod = null;
  let editModPromise = null;

  async function ensureEditMod() {
    if (editMod) return editMod;
    if (!editModPromise) {
      editModPromise = import('./shell-modal-edit.js')
        .then(({ createEditRecordModal }) => {
          editMod = createEditRecordModal({ ui, modals, getPhoto, getState, actions });
          editMod.bindEditEvents();
          return editMod;
        })
        .catch((err) => {
          editModPromise = null;
          throw err;
        });
    }
    return editModPromise;
  }

  async function openPhotoViewer(opts) {
    const m = await ensureEditMod();
    return m.openPhotoViewer(opts);
  }

  async function openDiaperGalleryModal(dateKey) {
    const m = await ensureEditMod();
    return m.openDiaperGalleryModal(dateKey);
  }

  async function openEditModal(opts) {
    const m = await ensureEditMod();
    return m.openEditModal(opts);
  }

  /* ========================================================================
     3. Sync, Drive Cold Archive & Space Care Modal
     ======================================================================== */

  function getPerms() {
    if (typeof actions.getPermissions === 'function') {
      return actions.getPermissions();
    }
    return Utils.computeEffectivePermissions();
  }

  function updateArchiveButtonText() {
    document.querySelectorAll('.archive-cutoff-pill').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(Number(btn.getAttribute('data-days')) === archiveDays));
    });
    if (ui.btnArchivePurge) {
      ui.btnArchivePurge.textContent = '📦 封存超過 ' + archiveDays + ' 日舊資料上 Google Drive 並清理本機';
    }
  }

  function renderRoleSection(sync, cfg) {
    if (!ui.syncRoleSection || !ui.roleStatusBox) return;
    const st = getState();
    const roleCfg = Utils.normalizeRoleConfig(st.roleConfig);
    const serverAuth = st.serverAuth || {};
    const supportsRoles = Boolean(serverAuth.supportsRoles || cfg.serverSupportsRoles);
    const adminConfigured = Boolean(serverAuth.adminConfigured || cfg.adminConfigured);
    const isAdmin = Boolean(serverAuth.isAdmin || cfg.isAdmin);
    const connected = Boolean(sync && sync.isConfigured());

    if (ui.roleAdminUnlockBox) ui.roleAdminUnlockBox.hidden = true;
    if (ui.roleControlsBox) ui.roleControlsBox.hidden = true;

    if (!connected) {
      ui.roleStatusBox.textContent = '尚未連線 Google 雙雲端。部署新版 Code.gs v1.5.8 並連線後，可啟用「管理員／一般家人」2 層權限。';
      return;
    }
    if (!supportsRoles) {
      ui.roleStatusBox.textContent = 'ℹ️ 偵測到雲端 Code.gs 尚未支援 2 層權限（舊版照常運作，所有人權限全開）。日後喺電腦部署 Code.gs v1.5.8 後即可開啟。';
      return;
    }
    if (!adminConfigured) {
      ui.roleStatusBox.textContent = '⚠️ 已偵測到新版 Code.gs v1.5.8，但尚未喺 Apps Script「指令碼屬性」設定 ADMIN_PASSWORD。設定完成前，所有人權限暫時全開。';
      return;
    }
    if (!isAdmin) {
      ui.roleStatusBox.textContent = roleCfg.enabled
        ? '🔒 目前為「一般家人」檢視（部分功能已由管理員限制）。如你係管理員，請輸入密碼解鎖。'
        : '🔓 總開關目前關閉（所有人權限全開）。如要設定 2 層權限，請先輸入管理員密碼解鎖。';
      if (ui.roleAdminUnlockBox) ui.roleAdminUnlockBox.hidden = false;
      if (ui.inputAdminPassword) ui.inputAdminPassword.value = '';
      return;
    }

    ui.roleStatusBox.textContent = roleCfg.enabled
      ? '👑 已解鎖「管理員」模式｜總開關：啟用中（家人套用下方限制）'
      : '👑 已解鎖「管理員」模式｜總開關：關閉（全屋所有人權限全開）';
    if (ui.chkRoleEnabled) ui.chkRoleEnabled.checked = Boolean(roleCfg.enabled);
    if (ui.chkRoleLockSync) ui.chkRoleLockSync.checked = Boolean(roleCfg.lockSync);
    if (ui.chkRoleHideQuick) ui.chkRoleHideQuick.checked = Boolean(roleCfg.hideQuickSettings);
    if (ui.chkRoleDiaperRo) ui.chkRoleDiaperRo.checked = Boolean(roleCfg.diaperReadOnly);
    if (ui.chkRoleHideTodo) ui.chkRoleHideTodo.checked = Boolean(roleCfg.hideNewbornTodo);
    if (ui.roleControlsBox) ui.roleControlsBox.hidden = false;
  }

  async function refreshSyncModalInfo() {
    const sync = getSync();
    const cfg = await db.getSyncConfig();
    const report = await db.getStorageReport();

    if (ui.inputSyncUrl) ui.inputSyncUrl.value = cfg.url || '';
    if (ui.inputSyncSecret) ui.inputSyncSecret.value = cfg.secret || '';
    if (ui.inputSyncDevice) ui.inputSyncDevice.value = cfg.deviceName || '';

    if (ui.syncStatusBox) {
      if (!sync || !sync.isConfigured()) {
        ui.syncStatusBox.textContent = '目前為純離線單機模式（全部資料安全存於本機統一 IndexedDB，無 5MB 限制）。';
      } else {
        const lastStr = cfg.lastSyncAt ? Utils.toLocalDateKey(cfg.lastSyncAt) + ' ' + Utils.formatTimeHM(cfg.lastSyncAt) : '尚未完成';
        const bakStr = cfg.lastBackupAt ? Utils.toLocalDateKey(cfg.lastBackupAt) + ' ' + Utils.formatTimeHM(cfg.lastBackupAt) : '尚未執行';
        const errStr = sync.getLastError() ? '｜異常：' + sync.getLastError() : '';
        ui.syncStatusBox.textContent = '🟢 已連線雙雲端｜上次同步：' + lastStr + '｜雲端快照：' + bakStr + errStr;
      }
    }

    if (ui.storageReportBox) {
      ui.storageReportBox.textContent =
        '💾 本機熱資料：' + report.activeRecords + ' 筆日常 ＋ ' + report.growthCount + ' 項成長檔案（約 ' + report.textKb + ' KB）' +
        (report.softDeletedRecords > 0 ? ' · 含 ' + report.softDeletedRecords + ' 筆待清理軟刪除' : '') +
        '\n📷 本機相片快取：' + report.photoStats.uploadedCount + ' / ' + report.photoStats.limit + ' 張（約 ' + report.photoStats.approxMb + ' MB）' +
        (report.photoStats.pendingCount > 0 ? ' · ' + report.photoStats.pendingCount + ' 張待上傳 Drive' : '');
      ui.storageReportBox.style.whiteSpace = 'pre-line';
    }

    renderRoleSection(sync, cfg);
    updateArchiveButtonText();
  }

  async function openLockedSyncModal() {
    const sync = getSync();
    const cfg = await db.getSyncConfig();
    const lastStr = cfg.lastSyncAt ? Utils.toLocalDateKey(cfg.lastSyncAt) + ' ' + Utils.formatTimeHM(cfg.lastSyncAt) : '尚未完成';
    const errStr = sync && sync.getLastError() ? '｜異常：' + sync.getLastError() : '';

    const statusEl = el('div', {
      class: 'cloud-stat-card',
      text: (sync && sync.isConfigured() ? '🟢 已連線雙雲端｜上次同步：' + lastStr : '尚未連線') + errStr
    });
    const pwdInput = el('input', {
      id: 'locked-admin-pwd-input',
      type: 'password',
      autocomplete: 'off',
      placeholder: '輸入管理員密碼（你／另一半）'
    });
    const errEl = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const unlockBtn = el('button', {
      type: 'submit',
      class: 'btn-primary',
      text: '🔑 解鎖管理員'
    });
    const syncNowBtn = el('button', {
      type: 'button',
      class: 'btn-secondary',
      text: '🔄 立即同步',
      onClick: async () => {
        if (!sync) return;
        syncNowBtn.disabled = true;
        try {
          const res = await sync.syncNow({ silent: false, includeGrowth: true });
          const nextCfg = await db.getSyncConfig();
          const nextLast = nextCfg.lastSyncAt ? Utils.toLocalDateKey(nextCfg.lastSyncAt) + ' ' + Utils.formatTimeHM(nextCfg.lastSyncAt) : '尚未完成';
          statusEl.textContent = '🟢 已連線雙雲端｜上次同步：' + nextLast + (res && !res.ok && res.error ? '｜異常：' + res.error : '');
          if (res && res.ok) actions.toast('✅ 已完成即時同步');
          else actions.toast('⚠️ ' + ((res && res.error) || '同步失敗'));
        } finally {
          syncNowBtn.disabled = false;
        }
      }
    });

    const form = el('form', {
      class: 'dp-modal-stack',
      novalidate: 'novalidate',
      onSubmit: async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        const pwd = pwdInput.value.trim();
        if (!pwd) {
          errEl.textContent = '請先輸入管理員密碼';
          errEl.hidden = false;
          pwdInput.focus();
          return;
        }
        if (typeof actions.verifyAdminPassword !== 'function') {
          errEl.textContent = '管理員驗證功能尚未就緒';
          errEl.hidden = false;
          return;
        }
        unlockBtn.disabled = true;
        try {
          const res = await actions.verifyAdminPassword(pwd);
          if (!res || !res.ok) {
            errEl.textContent = (res && res.error) || '管理員密碼錯誤';
            errEl.hidden = false;
            return;
          }
          actions.toast('👑 已解鎖管理員模式');
          await modals.closeDynamic();
          await openSyncModal();
        } finally {
          unlockBtn.disabled = false;
        }
      }
    }, [
      statusEl,
      el('p', {
        class: 'helper-text',
        text: '此裝置目前為「一般家人」模式，雙雲端設定、備份與封存已由管理員鎖定。日常記錄會照常背景自動同步，亦可按下面「立即同步」。'
      }),
      syncNowBtn,
      el('div', { class: 'share-section' }, [
        el('label', { for: 'locked-admin-pwd-input', class: 'section-subtitle', text: '管理員解鎖' }),
        pwdInput,
        errEl,
        unlockBtn
      ])
    ]);

    modals.openDynamic({
      title: '🔒 雙雲端同步（管理員已鎖定）',
      content: form,
      focusEl: pwdInput
    });
  }

  async function openSyncModal() {
    if (getPerms().lockSync) {
      await openLockedSyncModal();
      return;
    }
    if (!ui.modalSync) return;
    modals.push(ui.modalSync, { focusEl: ui.btnCloseSync });
    await refreshSyncModalInfo();
  }

  /* ========================================================================
     4. Share, Handover & Custom Types Manager Modals
     ======================================================================== */

  function getShareRecords() {
    const st = getState();
    const filtered = Utils.filterRecords(st.records, {
      category: 'all',
      range: shareRange,
      selectedDateKey: st.selectedDateKey
    });
    const labels = {
      today: '今日 ' + Utils.toLocalDateKey(Date.now()),
      '3d': '最近 3 日',
      selected: '指定日子 ' + st.selectedDateKey,
      all: '本機全部熱記錄'
    };
    return { records: filtered, label: labels[shareRange] || '記錄' };
  }

  function updateShareModalInfo() {
    document.querySelectorAll('.share-range-pill').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-range') === shareRange));
    });
    const { records, label } = getShareRecords();
    if (ui.shareRangeInfo) {
      ui.shareRangeInfo.textContent = '範圍：' + label + '（共 ' + records.length + ' 筆記錄）';
    }
  }

  function openShareModal() {
    if (!ui.modalShare) return;
    const lockSync = getPerms().lockSync;
    if (ui.btnShareGotoCloud) ui.btnShareGotoCloud.hidden = Boolean(lockSync);
    if (ui.shareBackupSection) ui.shareBackupSection.hidden = Boolean(lockSync);
    updateShareModalInfo();
    modals.push(ui.modalShare, { focusEl: ui.btnCloseShare });
  }

  function openHandoverModal() {
    if (!ui.modalHandover) return;
    const { handover } = getState();
    if (ui.inputHandoverText) ui.inputHandoverText.value = (handover && handover.text) || '';
    modals.push(ui.modalHandover, { focusEl: ui.inputHandoverText });
  }

  function renderCustomManagerList() {
    if (!ui.customItemsList) return;
    clearEl(ui.customItemsList);
    const { customTypes } = getState();
    const active = customTypes.filter((c) => !c.deletedAt);
    if (active.length === 0) {
      ui.customItemsList.appendChild(el('p', { class: 'helper-text', text: '暫未新增自定義項目。' }));
      return;
    }
    active.forEach((item) => {
      ui.customItemsList.appendChild(el('div', { class: 'custom-row' }, [
        el('span', { text: (item.emoji || '⭐') + ' ' + item.label }),
        el('button', {
          type: 'button',
          class: 'btn-mini btn-row-delete',
          text: '刪除',
          onClick: async () => {
            await runAction(async () => {
              const latest = getState().customTypes;
              const next = latest.map((c) =>
                c.id === item.id ? { ...c, deletedAt: Date.now(), updatedAt: Date.now() } : c
              );
              await actions.updateCustomTypes(next);
              renderCustomManagerList();
            }, { toast: actions.toast, successMessage: '已移除自定義項目：' + item.label });
          }
        })
      ]));
    });
  }

  function openCustomManagerModal() {
    if (getPerms().hideQuickSettings) return;
    if (!ui.modalCustom) return;
    if (ui.inputCustomName) ui.inputCustomName.value = '';
    if (ui.inputCustomEmoji) ui.inputCustomEmoji.value = '';
    if (ui.customError) ui.customError.hidden = true;
    renderCustomManagerList();
    modals.push(ui.modalCustom, { focusEl: ui.inputCustomName });
  }

  /* ========================================================================
     5. Bind All Modal Events Once
     ======================================================================== */

  function bindModalEvents({ skipCoreModalBindings = false } = {}) {
    // Dynamic Modal
    if (!skipCoreModalBindings) {
      ui.btnCloseDynamic?.addEventListener('click', () => modals.closeDynamic());
    }

    // Handover Modal
    document.querySelectorAll('.handover-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tag = btn.getAttribute('data-preset') || '';
        const ta = ui.inputHandoverText;
        if (!ta) return;
        const cur = ta.value.trim();
        if (!cur.includes(tag)) ta.value = (cur ? cur + '、' + tag : tag).slice(0, 120);
        ta.focus();
      });
    });

    ui.handoverForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await runAction(async () => {
        const sync = getSync();
        const cfg = sync ? sync.getConfig() : { deviceName: '' };
        const text = Utils.sanitizeText(ui.inputHandoverText ? ui.inputHandoverText.value : '', 120);
        await actions.updateHandover({
          text,
          author: cfg.deviceName || '',
          done: false,
          updatedAt: Date.now()
        }, text ? '📌 已更新交更便條' : '已清空交更便條');
        await modals.close(ui.modalHandover);
      }, { toast: actions.toast });
    });

    ui.btnClearHandover?.addEventListener('click', async () => {
      await runAction(async () => {
        await actions.updateHandover(Utils.createEmptyHandover(Date.now()), '已清空交更便條');
        await modals.close(ui.modalHandover);
      }, { toast: actions.toast });
    });
    ui.btnCloseHandover?.addEventListener('click', () => modals.close(ui.modalHandover));

    // Sync & Drive Archive Modal
    ui.btnCloseSync?.addEventListener('click', () => modals.close(ui.modalSync));

    ui.btnSaveSyncCfg?.addEventListener('click', async () => {
      const btn = ui.btnSaveSyncCfg;
      btn.disabled = true;
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const url = ui.inputSyncUrl ? ui.inputSyncUrl.value.trim() : '';
          const secret = ui.inputSyncSecret ? ui.inputSyncSecret.value.trim() : '';
          const deviceName = ui.inputSyncDevice ? ui.inputSyncDevice.value.trim() : '';
          if (!/^https:\/\/script\.google\.com\//.test(url) || !secret) {
            throw new AppError('請輸入正確嘅 Google Apps Script /exec 網址及家庭密碼');
          }
          const prev = sync.getConfig();
          await sync.saveConfig({ ...prev, url, secret, deviceName, dirty: true, growthDirty: true });
          const res = await sync.syncNow({ silent: false, includeGrowth: true });
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('連線失敗：' + (res.error || '請檢查網址或密碼'));
        }, { toast: actions.toast, successMessage: '✅ 雙雲端連線成功並已完成同步！' });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnSyncNow?.addEventListener('click', async () => {
      const btn = ui.btnSyncNow;
      btn.disabled = true;
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.syncNow({ silent: false, includeGrowth: true });
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError(res.error || '同步失敗');
        }, { toast: actions.toast, successMessage: '✅ 已完成即時同步' });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnCopyInvite?.addEventListener('click', async () => {
      await runAction(async () => {
        const sync = getSync();
        const cfg = sync ? sync.getConfig() : {};
        const code = Utils.encodeFamilyInvite(cfg.url, cfg.secret);
        if (!code) throw new AppError('請先儲存 Google 同步設定');
        const ok = await copyTextSafe(code);
        if (!ok) throw new AppError('複製失敗，請手動複製');
      }, { toast: actions.toast, successMessage: '📩 已複製家庭邀請碼，可貼去 WhatsApp 畀家人！' });
    });

    ui.btnDisconnectSync?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '停用雲端同步？',
        desc: '停用後 App 會切回純離線單機模式，本機 IndexedDB 及雲端資料均不會被刪除。',
        okText: '停用',
        cancelText: '保留'
      });
      if (!yes) return;
      await runAction(async () => {
        const sync = getSync();
        if (sync) await sync.disconnect();
        await refreshSyncModalInfo();
      }, { toast: actions.toast, successMessage: '已停用雲端同步，切回單機模式' });
    });

    ui.btnApplyInvite?.addEventListener('click', async () => {
      if (ui.btnApplyInvite) ui.btnApplyInvite.disabled = true;
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const decoded = Utils.decodeFamilyInvite(ui.inputInviteCode ? ui.inputInviteCode.value : '');
          if (!decoded.valid) throw new AppError(decoded.error);
          const prev = sync.getConfig();
          await sync.saveConfig({ ...prev, url: decoded.url, secret: decoded.secret, dirty: true, growthDirty: true });
          if (ui.inputInviteCode) ui.inputInviteCode.value = '';
          const res = await sync.syncNow({ silent: false, includeGrowth: true });
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('連線異常：' + (res.error || ''));
          if (getPerms().lockSync) {
            await modals.close(ui.modalSync);
            actions.toast('✅ 已成功加入家庭同步（已套用家人權限）');
          } else {
            actions.toast('✅ 已成功加入家庭同步！');
          }
        }, { toast: actions.toast });
      } finally {
        if (ui.btnApplyInvite) ui.btnApplyInvite.disabled = false;
      }
    });

    ui.btnClearPhotoCache?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '清空本機相片快取？',
        desc: '只會清除已經安全上傳至 Google Drive 嘅本機相片暫存以釋放手機空間；未上傳相片及 Google Drive 原圖 100% 保留。',
        okText: '立即清空',
        cancelText: '取消',
        danger: false
      });
      if (!yes) return;
      await runAction(async () => {
        const count = await db.clearUploadedPhotoCache();
        await refreshSyncModalInfo();
        actions.toast(count > 0 ? '🧹 已清空 ' + count + ' 張本機相片快取' : '本機目前沒有可清理嘅已上傳相片快取');
      }, { toast: actions.toast });
    });

    ui.btnClearAllGrowth?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '清空所有成長檔案？',
        desc: '會清除全部加固食物、發展里程碑、疫苗接種記錄及相關時間線連動項目（如已連雙雲端亦會同步清除）；日常食奶、瞓覺、換片及生長曲線體重身高記錄唔會受影響。',
        okText: '確認清空',
        cancelText: '取消',
        danger: true
      });
      if (!yes) return;
      await runAction(async () => {
        if (typeof actions.clearAllGrowth !== 'function') throw new AppError('清空功能尚未就緒');
        const res = await actions.clearAllGrowth();
        await refreshSyncModalInfo();
        actions.toast(res.clearedGrowth > 0 ? '🗑️ 已清空 ' + res.clearedGrowth + ' 項成長檔案' : '目前沒有需要清空嘅成長檔案');
      }, { toast: actions.toast });
    });

    ui.btnCloudBackupNow?.addEventListener('click', async () => {
      const btn = ui.btnCloudBackupNow;
      btn.disabled = true;
      actions.toast('☁️ 正在寫入全庫快照至 Google Drive…');
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.runCloudBackup();
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('雲端備份失敗：' + (res.error || ''));
          actions.toast('✅ 已備份 ' + res.recordCount + ' 筆記錄＋' + res.growthCount + ' 項成長檔案至 Drive！');
        }, { toast: actions.toast });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnCloudRestoreNow?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '從 Google Drive 雲端快照還原？',
        desc: '系統會讀取「BB成長記錄_雲端資料庫/backup-latest.json」，無損合併並復原誤刪記錄、成長檔案、BB 出生資料、媽媽袋清單及尿片格價存貨（本機較新嘅資料亦會保留）。確定繼續？',
        okText: '開始還原',
        cancelText: '取消',
        danger: false
      });
      if (!yes) return;
      const btn = ui.btnCloudRestoreNow;
      btn.disabled = true;
      actions.toast('📥 正在從 Google Drive 讀取雲端快照…');
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.restoreFromCloudBackup();
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('雲端還原失敗：' + (res.error || ''));
          actions.toast('✅ 已從雲端快照還原！（復原／合併 ' + res.restoredRecords + ' 筆記錄・現共 ' + res.totalRecords + ' 筆）');
        }, { toast: actions.toast });
      } finally {
        btn.disabled = false;
      }
    });

    document.querySelectorAll('.archive-cutoff-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        archiveDays = Number(btn.getAttribute('data-days')) || SHELL_CONSTANTS.DEFAULT_ARCHIVE_DAYS;
        updateArchiveButtonText();
      });
    });

    ui.btnArchivePurge?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '封存舊資料上 Google Drive？',
        desc: '系統會先將全部最新資料備份成 backup-latest.json，並把超過 ' + archiveDays + ' 日前嘅記錄按月份歸檔至 Google Drive「BB成長記錄_雲端資料庫」，再同步清理本機與試算表（含已刪除殘留）。確定繼續？',
        okText: '開始封存',
        cancelText: '取消'
      });
      if (!yes) return;
      const btn = ui.btnArchivePurge;
      btn.disabled = true;
      actions.toast('📦 正在封存至 Google Drive，請稍候…');
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.archiveToDriveAndPurge(archiveDays);
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('封存失敗：' + (res.error || ''));
          const mInfo = res.archivedMonths.length > 0 ? '（已歸檔月份：' + res.archivedMonths.join(', ') + '）' : '';
          actions.toast('✅ 封存完成！已歸檔 ' + res.removedOldCount + ' 筆舊記錄、清走 ' + res.removedDeletedCount + ' 筆殘留' + mInfo);
        }, { toast: actions.toast });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnVerifyAdmin?.addEventListener('click', async () => {
      const btn = ui.btnVerifyAdmin;
      const pwd = ui.inputAdminPassword ? ui.inputAdminPassword.value.trim() : '';
      if (!pwd) {
        actions.toast('請先輸入管理員密碼');
        ui.inputAdminPassword?.focus();
        return;
      }
      btn.disabled = true;
      try {
        await runAction(async () => {
          if (typeof actions.verifyAdminPassword !== 'function') throw new AppError('管理員驗證功能尚未就緒');
          const res = await actions.verifyAdminPassword(pwd);
          if (!res || !res.ok) throw new AppError((res && res.error) || '管理員密碼錯誤');
          if (ui.inputAdminPassword) ui.inputAdminPassword.value = '';
          await refreshSyncModalInfo();
        }, { toast: actions.toast, successMessage: '👑 已解鎖管理員模式' });
      } finally {
        btn.disabled = false;
      }
    });

    ui.inputAdminPassword?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        ui.btnVerifyAdmin?.click();
      }
    });

    ui.btnSaveRoleCfg?.addEventListener('click', async () => {
      const btn = ui.btnSaveRoleCfg;
      btn.disabled = true;
      try {
        await runAction(async () => {
          if (typeof actions.updateRoleConfig !== 'function') throw new AppError('權限設定功能尚未就緒');
          const nextCfg = {
            enabled: Boolean(ui.chkRoleEnabled && ui.chkRoleEnabled.checked),
            lockSync: Boolean(ui.chkRoleLockSync && ui.chkRoleLockSync.checked),
            hideQuickSettings: Boolean(ui.chkRoleHideQuick && ui.chkRoleHideQuick.checked),
            diaperReadOnly: Boolean(ui.chkRoleDiaperRo && ui.chkRoleDiaperRo.checked),
            hideNewbornTodo: Boolean(ui.chkRoleHideTodo && ui.chkRoleHideTodo.checked),
            updatedAt: Date.now()
          };
          const res = await actions.updateRoleConfig(nextCfg);
          if (!res || !res.ok) throw new AppError((res && res.error) || '儲存權限設定失敗');
          await refreshSyncModalInfo();
        }, { toast: actions.toast, successMessage: '✅ 已儲存並同步家庭權限設定' });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnLockAdmin?.addEventListener('click', async () => {
      const btn = ui.btnLockAdmin;
      btn.disabled = true;
      try {
        await runAction(async () => {
          if (typeof actions.lockAdminSession !== 'function') throw new AppError('鎖定功能尚未就緒');
          await actions.lockAdminSession();
          if (getPerms().lockSync) {
            await modals.close(ui.modalSync);
          } else {
            await refreshSyncModalInfo();
          }
        }, { toast: actions.toast, successMessage: '🔒 已鎖回一般家人模式' });
      } finally {
        btn.disabled = false;
      }
    });

    // Share Modal
    ui.btnCloseShare?.addEventListener('click', () => modals.close(ui.modalShare));
    document.querySelectorAll('.share-range-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        shareRange = btn.getAttribute('data-range') || 'today';
        updateShareModalInfo();
      });
    });

    ui.btnCopyText?.addEventListener('click', async () => {
      await runAction(async () => {
        const { records, label } = getShareRecords();
        const ok = await copyTextSafe(Utils.buildShareText(records, label));
        if (!ok) throw new AppError('複製失敗');
      }, { toast: actions.toast, successMessage: '💬 已複製記錄文字，可直接貼去 WhatsApp' });
    });

    ui.btnNativeShare?.addEventListener('click', async () => {
      await runAction(async () => {
        const { records, label } = getShareRecords();
        const text = Utils.buildShareText(records, label);
        if (navigator.share) {
          try {
            await navigator.share({ title: 'BB成長記錄表（' + label + '）', text });
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }
        const ok = await copyTextSafe(text);
        if (!ok) throw new AppError('分享失敗');
        actions.toast('此瀏覽器不支援系統分享，已為你複製文字');
      }, { toast: actions.toast });
    });

    ui.btnExportCsv?.addEventListener('click', () => {
      runAction(async () => {
        const { records } = getShareRecords();
        const blob = new Blob([Utils.buildCsv(records)], { type: 'text/csv;charset=utf-8' });
        downloadBlobFile(blob, 'bb-records-' + Utils.toLocalDateKey(Date.now()) + '.csv');
      }, { toast: actions.toast, successMessage: '📊 已匯出 CSV 表格' });
    });

    ui.btnShareGotoCloud?.addEventListener('click', async () => {
      await modals.close(ui.modalShare);
      await openSyncModal();
    });

    ui.btnExportJson?.addEventListener('click', () => {
      runAction(async () => {
        const st = getState();
        const sync = getSync();
        const cfg = sync ? sync.getConfig() : { deviceName: '' };
        const payload = Utils.buildFullBackupPayload({
          records: st.records,
          growth: st.growth,
          timers: st.timers,
          customTypes: st.customTypes,
          handover: st.handover,
          babyProfile: st.babyProfile,
          bagChecklist: st.bagChecklist,
          diaperTracker: st.diaperTracker,
          quickSettings: st.quickSettings,
          deviceName: cfg.deviceName || '本機匯出'
        });
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        downloadBlobFile(blob, 'bb-full-backup-' + Utils.toLocalDateKey(Date.now()) + '.json');
      }, { toast: actions.toast, successMessage: '📦 已匯出本機全庫 JSON 備份檔' });
    });

    ui.inputImportJson?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      await runAction(async () => {
        const rawText = await file.text();
        const preview = Utils.parseAndMergeBackupSnapshot(getState(), rawText, Date.now());
        if (!preview.valid) throw new AppError(preview.error || 'JSON 備份檔無效');

        const yes = await modals.openConfirm({
          title: '匯入 JSON 備份還原？',
          desc: '即將無損合併此備份檔（可復原／新增 ' + preview.restoredRecords + ' 筆日常記錄及 ' + preview.restoredGrowth + ' 項成長檔案，同時保留本機現有較新資料）。確定匯入？',
          okText: '確定匯入',
          cancelText: '取消',
          danger: false
        });
        if (!yes) return;

        const res = await actions.restoreFromBackupJson(rawText);
        if (!res || !res.valid) throw new AppError((res && res.error) || '匯入備份失敗');
        await modals.close(ui.modalShare);
        actions.toast('✅ 已成功匯入還原！（現共 ' + Utils.getActiveRecords(res.records).length + ' 筆有效記錄）');
      }, { toast: actions.toast });
    });

    // Custom Types Modal
    ui.btnCloseCustom?.addEventListener('click', () => modals.close(ui.modalCustom));
    ui.customAddForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ui.customError) ui.customError.hidden = true;
      const name = Utils.sanitizeText(ui.inputCustomName ? ui.inputCustomName.value : '', 16);
      const emoji = Utils.sanitizeText((ui.inputCustomEmoji ? ui.inputCustomEmoji.value : '') || '⭐', 4) || '⭐';
      if (!name) {
        if (ui.customError) {
          ui.customError.textContent = '請輸入自定義項目名稱';
          ui.customError.hidden = false;
        }
        return;
      }
      await runAction(async () => {
        const item = Utils.normalizeCustomType({ label: name, emoji, updatedAt: Date.now() });
        const latest = getState().customTypes;
        await actions.updateCustomTypes(latest.concat([item]));
        if (ui.inputCustomName) ui.inputCustomName.value = '';
        if (ui.inputCustomEmoji) ui.inputCustomEmoji.value = '';
        renderCustomManagerList();
      }, { toast: actions.toast, successMessage: '已新增自定義項目：' + name });
    });

    // Confirm Modal
    if (!skipCoreModalBindings) {
      ui.btnCloseConfirm?.addEventListener('click', () => modals.resolveTopConfirm(false));
      ui.btnConfirmCancel?.addEventListener('click', () => modals.resolveTopConfirm(false));
      ui.btnConfirmOk?.addEventListener('click', () => modals.resolveTopConfirm(true));
    }
  }

  return {
    bindModalEvents,
    openEditModal,
    openSyncModal,
    openShareModal,
    openHandoverModal,
    openCustomManagerModal,
    openPhotoViewer,
    openDiaperGalleryModal
  };
}