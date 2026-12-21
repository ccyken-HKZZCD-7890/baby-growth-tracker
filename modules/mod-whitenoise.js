/* ==========================================================================
   BB成長記錄表 v1.3 — modules/mod-whitenoise.js（白噪音安撫機獨立模組）
   功能：
   1. Google Drive「BB成長記錄_安撫音檔」私人音檔庫置頂主力播放（自動無縫循環＋離線快取）
   2. 15 / 30 / 60 分鐘平滑漸弱停機＋護耳音量推桿＋純黑防誤觸模式（Wake Lock）
   3. 15 秒爸媽「噓～噓～」即錄即循環播＋手機自選 MP3/M4A 音檔＋上傳 Drive 同步家人
   ========================================================================== */

let ctx = null;
let rootEl = null;
let unsubscribeWn = null;

const CLIPS_META_KEY = 'wn_local_clips_v1';
const CLIP_DATA_PREFIX = 'wn_clip_data_';
const DRIVE_CACHE_PREFIX = 'wn_drive_audio_';
const DRIVE_CACHE_INDEX_KEY = 'wn_drive_audio_index_v1';

const local = {
  clips: [],
  driveFiles: [],
  driveCachedIds: [], // Ordered LRU array (oldest -> newest)
  driveLoading: false,
  driveError: '',
  busyFileId: '',
  uploadingClipId: '',
  lastPlayedRef: null, // { kind: 'drive', file } | { kind: 'clip', clip }
  wnState: null
};

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function formatSize(bytes) {
  const b = Number(bytes) || 0;
  if (b <= 0) return '';
  if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(b / 1024)) + ' KB';
}

function triggerDownloadDataUrl(dataUrl, fileName) {
  try {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = fileName || 'bb-soothe-audio.webm';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch (_) {
    return false;
  }
}

/* ==========================================================================
   IndexedDB Storage Helpers (Reusing Unified DB `state` store, zero schema change)
   ========================================================================== */

async function loadLocalClipsMeta() {
  const raw = await ctx.db.getStateValue(CLIPS_META_KEY, []);
  const list = Array.isArray(raw) ? raw.map(ctx.utils.normalizeAudioClipMeta).filter(Boolean) : [];
  list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  local.clips = list;

  const cachedIndex = await ctx.db.getStateValue(DRIVE_CACHE_INDEX_KEY, []);
  const uniqueIds = [];
  if (Array.isArray(cachedIndex)) {
    cachedIndex.forEach((id) => {
      if (typeof id === 'string' && id && !uniqueIds.includes(id)) uniqueIds.push(id);
    });
  }
  local.driveCachedIds = uniqueIds;
}

async function saveLocalClipsMeta() {
  await ctx.db.setStateValue(CLIPS_META_KEY, local.clips);
}

async function saveClipAudioData(clipId, dataUrl) {
  await ctx.db.setStateValue(CLIP_DATA_PREFIX + clipId, dataUrl);
}

async function deleteClipAudioData(clipId) {
  await ctx.db.deleteStateValue(CLIP_DATA_PREFIX + clipId);
}

async function getClipAudioData(clipId) {
  return ctx.db.getStateValue(CLIP_DATA_PREFIX + clipId, '');
}

async function saveDriveAudioCache(fileId, dataUrl) {
  if (!fileId) return;
  await ctx.db.setStateValue(DRIVE_CACHE_PREFIX + fileId, dataUrl);
  local.driveCachedIds = local.driveCachedIds.filter((id) => id !== fileId);
  local.driveCachedIds.push(fileId);

  const cap = ctx.utils.DRIVE_AUDIO_CACHE_LIMIT || 8;
  while (local.driveCachedIds.length > cap) {
    const oldestId = local.driveCachedIds.shift();
    if (oldestId) {
      await ctx.db.deleteStateValue(DRIVE_CACHE_PREFIX + oldestId);
    }
  }
  await ctx.db.setStateValue(DRIVE_CACHE_INDEX_KEY, local.driveCachedIds.slice());
}

async function getDriveAudioCache(fileId) {
  const hit = await ctx.db.getStateValue(DRIVE_CACHE_PREFIX + fileId, '');
  if (hit && local.driveCachedIds.includes(fileId)) {
    local.driveCachedIds = local.driveCachedIds.filter((id) => id !== fileId);
    local.driveCachedIds.push(fileId);
    ctx.db.setStateValue(DRIVE_CACHE_INDEX_KEY, local.driveCachedIds.slice());
  }
  return hit;
}

async function removeSingleDriveAudioCache(fileId) {
  await ctx.db.deleteStateValue(DRIVE_CACHE_PREFIX + fileId);
  local.driveCachedIds = local.driveCachedIds.filter((id) => id !== fileId);
  await ctx.db.setStateValue(DRIVE_CACHE_INDEX_KEY, local.driveCachedIds.slice());
}

async function clearDriveAudioCaches() {
  const ids = local.driveCachedIds.slice();
  for (let i = 0; i < ids.length; i += 1) {
    await ctx.db.deleteStateValue(DRIVE_CACHE_PREFIX + ids[i]);
  }
  local.driveCachedIds = [];
  await ctx.db.setStateValue(DRIVE_CACHE_INDEX_KEY, []);
  return ids.length;
}

/* ==========================================================================
   Drive Private Audio Library & Local Clip Playback Actions
   ========================================================================== */

async function refreshDriveAudioList(silent = false) {
  if (!ctx.sync || !ctx.sync.isConfigured()) {
    local.driveFiles = [];
    local.driveError = '';
    render();
    return;
  }
  local.driveLoading = true;
  local.driveError = '';
  render();

  const res = await ctx.sync.listDriveAudio();
  local.driveLoading = false;
  if (!res.ok) {
    local.driveError = res.error || '未能讀取雲端音檔庫';
    if (!silent) ctx.toast(local.driveError);
  } else {
    local.driveFiles = res.files || [];
    if (!silent) ctx.toast('☁️ 已更新 Google Drive 安撫音檔庫（共 ' + local.driveFiles.length + ' 個）');
  }
  render();
}

async function playDriveFile(file) {
  if (!file || !file.fileId) return;
  const wn = ctx.whitenoise.getEngineState();
  const playId = 'drive_' + file.fileId;
  if (wn.isPlaying && wn.sourceType === 'clip' && wn.activeId === playId) {
    ctx.whitenoise.stopWhiteNoise();
    return;
  }

  let dataUrl = await getDriveAudioCache(file.fileId);
  if (!dataUrl) {
    if (navigator.onLine === false) {
      ctx.toast('離線狀態未能下載未快取嘅雲端音檔，請先連網播一次完成離線快取');
      return;
    }
    local.busyFileId = file.fileId;
    render();
    const res = await ctx.sync.fetchDriveAudio(file.fileId);
    local.busyFileId = '';
    if (!res.ok || !res.dataUrl) {
      render();
      ctx.toast(res.error || '讀取雲端音檔失敗');
      return;
    }
    dataUrl = res.dataUrl;
    await saveDriveAudioCache(file.fileId, dataUrl);
  }

  try {
    await ctx.whitenoise.playCustomAudioClip({
      id: playId,
      name: file.name,
      dataUrl
    });
    local.lastPlayedRef = { kind: 'drive', file };
    ctx.toast('🔊 正在無縫循環播放：' + file.name);
  } catch (err) {
    ctx.toast(err && err.message ? err.message : '播放音檔失敗（手機瀏覽器可能不支援此音訊編碼）');
  }
  render();
}

async function playLocalClip(clip) {
  if (!clip || !clip.id) return;
  const wn = ctx.whitenoise.getEngineState();
  if (wn.isPlaying && wn.sourceType === 'clip' && wn.activeId === clip.id) {
    ctx.whitenoise.stopWhiteNoise();
    return;
  }
  const dataUrl = await getClipAudioData(clip.id);
  if (!dataUrl) {
    ctx.toast('本機搵唔到音檔資料');
    return;
  }
  try {
    await ctx.whitenoise.playCustomAudioClip({ id: clip.id, name: clip.name, dataUrl });
    local.lastPlayedRef = { kind: 'clip', clip };
  } catch (err) {
    ctx.toast(err && err.message ? err.message : '播放錄音失敗');
  }
  render();
}

async function handleHeroPlayToggle() {
  const cur = ctx.whitenoise.getEngineState();
  if (cur.isPlaying) {
    ctx.whitenoise.stopWhiteNoise();
    return;
  }

  // Resume last played track if still available
  if (local.lastPlayedRef) {
    if (local.lastPlayedRef.kind === 'drive' && local.driveFiles.some((f) => f.fileId === local.lastPlayedRef.file.fileId)) {
      await playDriveFile(local.lastPlayedRef.file);
      return;
    }
    if (local.lastPlayedRef.kind === 'clip' && local.clips.some((c) => c.id === local.lastPlayedRef.clip.id)) {
      await playLocalClip(local.lastPlayedRef.clip);
      return;
    }
  }

  // Otherwise play first available Drive audio file or local clip
  if (local.driveFiles.length > 0) {
    await playDriveFile(local.driveFiles[0]);
    return;
  }
  if (local.clips.length > 0) {
    await playLocalClip(local.clips[0]);
    return;
  }

  ctx.toast('請先於下方 Google Drive 私人音檔庫或本機錄音揀選想播嘅音檔');
}

async function uploadLocalClipToDrive(clip) {
  if (!ctx.sync || !ctx.sync.isConfigured()) {
    ctx.toast('請先於頂部「雲端同步」連線 Google Drive');
    return;
  }
  if (navigator.onLine === false) {
    ctx.toast('目前處於離線狀態，請連網後再上傳至 Google Drive');
    return;
  }
  const dataUrl = await getClipAudioData(clip.id);
  if (!dataUrl || dataUrl.indexOf(',') === -1) {
    ctx.toast('搵唔到本機音檔資料');
    return;
  }
  const base64 = dataUrl.split(',')[1];
  local.uploadingClipId = clip.id;
  render();

  const res = await ctx.sync.uploadDriveAudio({
    clipId: clip.id,
    fileName: clip.fileName || (clip.name + '.webm'),
    mimeType: clip.mimeType || 'audio/webm',
    base64,
    durationSec: clip.durationSec || 0
  });

  local.uploadingClipId = '';
  if (!res.ok) {
    render();
    ctx.toast(res.error || '上傳失敗');
    return;
  }

  clip.driveFileId = res.fileId || '';
  clip.updatedAt = Date.now();
  await saveLocalClipsMeta();
  if (res.fileId) {
    await saveDriveAudioCache(res.fileId, dataUrl);
  }
  ctx.toast('☁️ 已上傳至 Google Drive「BB成長記錄_安撫音檔」，家人手機即時可用！');
  await refreshDriveAudioList(true);
}

/* ==========================================================================
   Local Recording & File Import Handlers
   ========================================================================== */

async function handleToggleRecording() {
  const wn = ctx.whitenoise.getEngineState();
  if (wn.isRecording) {
    ctx.whitenoise.stopParentVoiceRecording();
    return;
  }

  try {
    await ctx.whitenoise.startParentVoiceRecording(
      async (rec) => {
        const now = Date.now();
        const defaultLabel = '爸媽噓聲 ' + ctx.utils.formatTimeHM(now);
        const clip = ctx.utils.normalizeAudioClipMeta({
          id: ctx.utils.generateId('rec'),
          name: defaultLabel,
          fileName: 'parent_shush_' + ctx.utils.toLocalDateKey(now).replace(/-/g, '') + '_' + ctx.utils.formatTimeHM(now).replace(':', '') + '.' + (rec.ext || 'webm'),
          mimeType: rec.mimeType,
          durationSec: rec.durationSec,
          sizeBytes: rec.sizeBytes,
          source: 'recorded',
          cachedLocally: true,
          createdAt: now,
          updatedAt: now
        });
        await saveClipAudioData(clip.id, rec.dataUrl);
        local.clips.unshift(clip);
        await saveLocalClipsMeta();
        render();
        ctx.toast('🎙️ 錄音完成（' + rec.durationSec + ' 秒）！可即播、下載或按「☁️上Drive」分享畀另一半');
      },
      (err) => {
        ctx.toast(err && err.message ? err.message : '錄音失敗，請檢查咪高風權限');
        render();
      }
    );
  } catch (err) {
    const msg = err && err.name === 'NotAllowedError'
      ? '請喺瀏覽器允許咪高風權限先可以錄音'
      : (err && err.message ? err.message : '無法啟動錄音');
    ctx.toast(msg);
  }
}

async function handleImportLocalAudioFile(file) {
  if (!file) return;
  const chk = ctx.utils.validateAudioFileMeta(file.name, file.size, file.type);
  if (!chk.valid) {
    ctx.toast(chk.error);
    return;
  }

  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('讀取音檔失敗'));
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(file);
    });

    const now = Date.now();
    const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 48) || '自選安撫音檔';
    const clip = ctx.utils.normalizeAudioClipMeta({
      id: ctx.utils.generateId('imp'),
      name: cleanName,
      fileName: file.name.slice(0, 80),
      mimeType: file.type || 'audio/mpeg',
      sizeBytes: file.size,
      source: 'local',
      cachedLocally: true,
      createdAt: now,
      updatedAt: now
    });
    await saveClipAudioData(clip.id, dataUrl);
    local.clips.unshift(clip);
    await saveLocalClipsMeta();
    render();
    ctx.toast('🎵 已匯入音檔「' + cleanName + '」，可即時離線循環播放或同步上 Drive');
  } catch (err) {
    ctx.toast(err && err.message ? err.message : '匯入音檔失敗');
  }
}

function openRenameClipModal(clip) {
  let nameVal = clip.name || '';
  const inp = el('input', {
    type: 'text',
    maxlength: '48',
    value: nameVal,
    placeholder: '輸入易認名稱（例：媽媽噓聲）',
    onInput: (e) => { nameVal = e.target.value; }
  });
  const form = el('form', {
    class: 'more-form',
    onSubmit: async (e) => {
      e.preventDefault();
      const cleaned = ctx.utils.sanitizeText(nameVal, 48);
      if (!cleaned) return ctx.toast('請輸入音檔名稱');
      clip.name = cleaned;
      const extMatch = (clip.fileName || '').match(/(\.[a-z0-9]+)$/i);
      clip.fileName = cleaned + (extMatch ? extMatch[1] : '.webm');
      clip.updatedAt = Date.now();
      await saveLocalClipsMeta();
      ctx.closeDynamicModal();
      render();
      ctx.toast('已更新名稱為「' + cleaned + '」');
    }
  }, [
    el('div', { class: 'form-field' }, [
      el('label', { text: '音檔顯示名稱' }),
      inp
    ]),
    el('div', { class: 'modal-footer' }, [
      el('button', { type: 'button', class: 'btn-secondary', text: '取消', onClick: () => ctx.closeDynamicModal() }),
      el('button', { type: 'submit', class: 'btn-primary', text: '儲存' })
    ])
  ]);
  ctx.openDynamicModal({ title: '✏️ 更改音檔名稱', content: form, focusEl: inp });
}

/* ==========================================================================
   Live Partial DOM Updates (Avoids Rebuilding Range Slider While Dragging)
   ========================================================================== */

function getHeroDisplayTitle(wnState) {
  if (wnState && wnState.sourceType === 'clip' && wnState.activeLabel) {
    return wnState.activeLabel;
  }
  if (local.lastPlayedRef) {
    return '🎵 ' + (local.lastPlayedRef.kind === 'drive' ? local.lastPlayedRef.file.name : local.lastPlayedRef.clip.name);
  }
  return '請揀選下方安撫音檔';
}

function updateLivePlaybackUI(wnState) {
  local.wnState = wnState;
  if (!rootEl) return;

  const statusBadge = rootEl.querySelector('#wn-hero-badge');
  const titleEl = rootEl.querySelector('#wn-hero-title');
  const remEl = rootEl.querySelector('#wn-hero-rem');
  const toggleBtn = rootEl.querySelector('#wn-hero-toggle');
  const recBtn = rootEl.querySelector('#wn-record-btn');

  if (statusBadge) {
    statusBadge.textContent = wnState.isPlaying ? '🔊 播放中（跨分頁不斷聲）' : '⏸ 待機中';
    statusBadge.className = 'state-badge' + (wnState.isPlaying ? ' wn-badge-playing' : '');
  }
  if (titleEl) {
    titleEl.textContent = getHeroDisplayTitle(wnState);
  }
  if (remEl) {
    if (!wnState.isPlaying) {
      remEl.textContent = wnState.timerMinutes > 0
        ? ('已設 ' + wnState.timerMinutes + ' 分鐘漸弱自動停機')
        : '已設無限循環播放';
    } else if (wnState.remainingMs > 0) {
      const fadeHint = wnState.remainingMs <= 30000 ? '（正平滑漸弱…）' : '';
      remEl.textContent = '⏱ 剩餘 ' + ctx.utils.formatCountdownMS(wnState.remainingMs) + fadeHint;
    } else {
      remEl.textContent = '♾️ 無限循環播放中';
    }
  }
  if (toggleBtn) {
    toggleBtn.textContent = wnState.isPlaying ? '⏹ 停止播放' : '▶ 播放音檔';
    toggleBtn.className = wnState.isPlaying
      ? 'btn-primary-save btn-theme-sleep-stop'
      : 'btn-primary-save btn-theme-sleep';
  }
  if (recBtn) {
    if (wnState.isRecording) {
      recBtn.textContent = '⏹ 停止錄音 (' + wnState.recordingElapsedSec + ' / ' + ctx.utils.AUDIO_MAX_RECORD_SEC + ' 秒)';
      recBtn.className = 'btn-primary-save wn-btn-recording';
    } else {
      recBtn.textContent = '🎙️ 錄製 15 秒爸媽「噓～噓～」聲';
      recBtn.className = 'btn-secondary btn-full';
    }
  }

  rootEl.querySelectorAll('.wn-clip-row[data-play-id]').forEach((row) => {
    const pid = row.getAttribute('data-play-id');
    const isActive = wnState.isPlaying && wnState.sourceType === 'clip' && wnState.activeId === pid;
    row.classList.toggle('is-playing', isActive);
    const playBtn = row.querySelector('[data-play-btn]');
    if (playBtn && !playBtn.disabled) {
      playBtn.textContent = isActive ? '⏹' : '▶';
      playBtn.classList.toggle('btn-solid-accent', isActive);
    }
  });
}

/* ==========================================================================
   Main Module Render
   ========================================================================== */

function render() {
  if (!rootEl || !ctx) return;
  clear(rootEl);

  const wn = ctx.whitenoise.getEngineState();
  local.wnState = wn;
  const volPct = Math.round((wn.volume || 0.45) * 100);

  const panel = el('section', { class: 'tab-panel' });

  // 1. Top Back Bar
  panel.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '← 返回更多',
      onClick: () => ctx.switchTab('more')
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '🌊 白噪音安撫機' }),
      el('span', { text: 'Google Drive 私人音檔庫・無縫循環播放' })
    ])
  ]));

  // 2. Hearing & Zero-Screen Safety Tip
  panel.appendChild(el('div', { class: 'wn-safety-tip', role: 'note' }, [
    el('strong', { text: '👂 護耳及零屏幕提醒：' }),
    '請將手機放離 BB 床約 1–2 米並調低音量（建議低於 50 分貝），切勿畀 BB 望住電話芒；可按下方「🌑 純黑防誤觸」息芒播放。'
  ]));

  // 3. Hero Playback & Volume / Timer Card
  const volLabel = el('strong', { class: 'wn-vol-value', text: volPct + '%' });
  const volWarn = el('span', {
    class: 'wn-vol-warn',
    hidden: volPct <= 70,
    text: '⚠️ 音量偏大，建議調低保護 BB 聽力'
  });

  const volSlider = el('input', {
    id: 'wn-volume-slider',
    type: 'range',
    class: 'wn-range-slider',
    min: '5',
    max: '100',
    step: '5',
    value: String(volPct),
    'aria-label': '安撫聲音量',
    onInput: (e) => {
      const pct = Number(e.target.value) || 45;
      volLabel.textContent = pct + '%';
      volWarn.hidden = pct <= 70;
      ctx.whitenoise.setWhiteNoiseVolume(pct / 100);
    }
  });

  panel.appendChild(el('div', { class: 'card-block wn-hero-card' }, [
    el('div', { class: 'sleep-hero-top' }, [
      el('span', { id: 'wn-hero-badge', class: 'state-badge', text: wn.isPlaying ? '🔊 播放中（跨分頁不斷聲）' : '⏸ 待機中' }),
      el('button', {
        type: 'button',
        class: 'btn-mini wn-btn-blackout',
        text: '🌑 純黑防誤觸模式',
        onClick: () => ctx.openWhiteNoiseBlackout()
      })
    ]),
    el('div', { id: 'wn-hero-title', class: 'wn-hero-title', text: getHeroDisplayTitle(wn) }),
    el('p', { id: 'wn-hero-rem', class: 'wn-hero-rem', text: '' }),

    el('button', {
      id: 'wn-hero-toggle',
      type: 'button',
      class: wn.isPlaying ? 'btn-primary-save btn-theme-sleep-stop' : 'btn-primary-save btn-theme-sleep',
      text: wn.isPlaying ? '⏹ 停止播放' : '▶ 播放音檔',
      onClick: handleHeroPlayToggle
    }),

    el('div', { class: 'wn-control-block' }, [
      el('div', { class: 'amount-header' }, [
        el('label', { for: 'wn-volume-slider', class: 'field-label', text: '🔊 柔和音量控制' }),
        volLabel
      ]),
      volSlider,
      volWarn
    ]),

    el('div', { class: 'wn-control-block' }, [
      el('div', { class: 'amount-header' }, [
        el('span', { class: 'field-label', text: '⏱ 自動漸弱停機' }),
        el('span', { class: 'field-hint', text: '最後 30 秒平滑淡出' })
      ]),
      el('div', { class: 'wn-timer-grid', role: 'group', 'aria-label': '自動停機時間' },
        (() => {
          const timerBtns = ctx.utils.WHITENOISE_TIMERS.map((mins) => {
            const btn = el('button', {
              type: 'button',
              class: 'wn-timer-pill',
              'aria-pressed': String(wn.timerMinutes === mins),
              text: mins === 0 ? '無限循環' : mins + ' 分鐘',
              onClick: () => {
                ctx.whitenoise.setWhiteNoiseTimer(mins);
                timerBtns.forEach(([m, b]) => b.setAttribute('aria-pressed', String(m === mins)));
              }
            });
            return [mins, btn];
          });
          return timerBtns.map(([, b]) => b);
        })()
      )
    ])
  ]));

  // 4. Google Drive Private Soothing Audio Library (Promoted to Primary Position)
  const driveCard = el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('span', { class: 'field-label', text: '☁️ Google Drive 私人安撫音檔庫' }),
      ctx.sync && ctx.sync.isConfigured() ? el('button', {
        type: 'button',
        class: 'btn-mini',
        disabled: local.driveLoading,
        text: local.driveLoading ? '讀取中…' : '🔄 整理清單',
        onClick: () => refreshDriveAudioList(false)
      }) : null
    ]),
    el('p', {
      class: 'helper-text',
      text: '資料夾名稱：「BB成長記錄_安撫音檔」。喺電腦放入 45–60 秒 MP3／M4A（≤ 6 MB）或將下方錄音上傳，全家手機一撳即可離線無縫循環播放！'
    })
  ]);

  if (!ctx.sync || !ctx.sync.isConfigured()) {
    driveCard.appendChild(el('div', { class: 'empty-state' }, [
      el('p', { text: '尚未連線 Google 雙雲端同步。連線後即可同家人共用私人安撫音檔庫（無須放上公開 GitHub）。' }),
      el('button', { type: 'button', class: 'btn-primary', text: '前往連線設定', onClick: () => ctx.openCloudModal() })
    ]));
  } else if (local.driveError) {
    driveCard.appendChild(el('p', { class: 'field-error', text: local.driveError }));
  } else if (local.driveLoading && local.driveFiles.length === 0) {
    driveCard.appendChild(el('p', { class: 'helper-text', text: '正在連線 Google Drive 讀取「BB成長記錄_安撫音檔」…' }));
  } else if (local.driveFiles.length === 0) {
    driveCard.appendChild(el('div', {
      class: 'empty-state',
      text: 'Google Drive「BB成長記錄_安撫音檔」暫時未有音檔。可於電腦放入短 MP3／M4A 後按「🔄 整理清單」，或將下方錄音按「☁️上Drive」。'
    }));
  } else {
    const driveList = el('div', { class: 'wn-clips-list' });
    local.driveFiles.forEach((file) => {
      const playId = 'drive_' + file.fileId;
      const isPlayingDrive = wn.isPlaying && wn.sourceType === 'clip' && wn.activeId === playId;
      const isCached = local.driveCachedIds.includes(file.fileId);
      const isBusy = local.busyFileId === file.fileId;
      const metaText = [formatSize(file.sizeBytes), isCached ? '💾 已離線快取' : '☁️ 雲端按需下載'].filter(Boolean).join(' · ');

      driveList.appendChild(el('div', {
        class: 'wn-clip-row' + (isPlayingDrive ? ' is-playing' : ''),
        'data-play-id': playId
      }, [
        el('div', { class: 'wn-clip-info' }, [
          el('strong', { class: 'wn-clip-name', text: file.name }),
          el('span', { class: 'wn-clip-meta', text: metaText })
        ]),
        el('div', { class: 'wn-clip-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action' + (isPlayingDrive ? ' btn-solid-accent' : ''),
            'data-play-btn': '1',
            disabled: isBusy,
            text: isBusy ? '載入…' : (isPlayingDrive ? '⏹' : '▶'),
            'aria-label': (isPlayingDrive ? '停止播放：' : '播放雲端音檔：') + file.name,
            onClick: () => playDriveFile(file)
          }),
          el('button', {
            type: 'button',
            class: 'btn-row-action btn-row-delete',
            text: '刪除',
            onClick: async () => {
              const yes = await ctx.openConfirmModal({
                title: '刪除 Google Drive 雲端音檔？',
                desc: '確定將「' + file.name + '」移至 Google Drive 垃圾桶？家人手機將無法再讀取。',
                okText: '刪除',
                cancelText: '保留'
              });
              if (!yes) return;
              const curWn = ctx.whitenoise.getEngineState();
              if (curWn && curWn.isPlaying && curWn.sourceType === 'clip' && curWn.activeId === 'drive_' + file.fileId) {
                ctx.whitenoise.stopWhiteNoise();
              }
              const res = await ctx.sync.deleteDriveAudio(file.fileId);
              if (res.ok) {
                await removeSingleDriveAudioCache(file.fileId);
                ctx.toast('已刪除雲端音檔');
                await refreshDriveAudioList(true);
              } else {
                ctx.toast(res.error || '刪除雲端音檔失敗');
              }
            }
          })
        ])
      ]));
    });
    driveCard.appendChild(driveList);
  }

  if (local.driveCachedIds.length > 0) {
    driveCard.appendChild(el('button', {
      type: 'button',
      class: 'btn-secondary btn-full',
      text: '🧹 清空本機雲端音檔快取 (' + local.driveCachedIds.length + ' 個，Drive 原檔保留)',
      onClick: async () => {
        const cleared = await clearDriveAudioCaches();
        render();
        ctx.toast('🧹 已清空 ' + cleared + ' 個本機雲端音檔快取（本機自錄音檔不受影響）');
      }
    }));
  }

  panel.appendChild(driveCard);

  // 5. 15-Second Parent Voice Recorder & Local Audio Import
  const importInput = el('input', {
    id: 'wn-import-audio-input',
    type: 'file',
    accept: 'audio/*,.mp3,.m4a,.wav,.ogg,.webm,.aac',
    class: 'sr-only',
    onChange: async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) await handleImportLocalAudioFile(f);
    }
  });

  const localClipsBox = el('div', { class: 'wn-clips-list' });
  if (local.clips.length === 0) {
    localClipsBox.appendChild(el('p', {
      class: 'helper-text',
      text: '未有本機錄音或匯入音檔。按上方掣錄低 15 秒輕柔「噓～噓～」聲，半夜唔使噓到口乾！'
    }));
  } else {
    local.clips.forEach((clip) => {
      const isPlayingClip = wn.isPlaying && wn.sourceType === 'clip' && wn.activeId === clip.id;
      const isUploading = local.uploadingClipId === clip.id;
      const metaParts = [
        clip.durationSec ? (clip.durationSec + ' 秒') : '',
        formatSize(clip.sizeBytes),
        clip.driveFileId ? '☁️ 已同步 Drive' : '📱 僅本機'
      ].filter(Boolean);

      localClipsBox.appendChild(el('div', {
        class: 'wn-clip-row' + (isPlayingClip ? ' is-playing' : ''),
        'data-play-id': clip.id
      }, [
        el('div', { class: 'wn-clip-info' }, [
          el('strong', { class: 'wn-clip-name', text: clip.name }),
          el('span', { class: 'wn-clip-meta', text: metaParts.join(' · ') })
        ]),
        el('div', { class: 'wn-clip-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action' + (isPlayingClip ? ' btn-solid-accent' : ''),
            'data-play-btn': '1',
            text: isPlayingClip ? '⏹' : '▶',
            'aria-label': (isPlayingClip ? '停止播放：' : '播放：') + clip.name,
            onClick: () => playLocalClip(clip)
          }),
          el('button', {
            type: 'button',
            class: 'btn-row-action',
            text: '改名',
            onClick: () => openRenameClipModal(clip)
          }),
          ctx.sync && ctx.sync.isConfigured() ? el('button', {
            type: 'button',
            class: 'btn-row-action',
            disabled: isUploading,
            text: isUploading ? '上傳中…' : (clip.driveFileId ? '☁️重傳' : '☁️上Drive'),
            onClick: () => uploadLocalClipToDrive(clip)
          }) : null,
          el('button', {
            type: 'button',
            class: 'btn-row-action',
            'aria-label': '下載音檔落電話',
            text: '⬇',
            onClick: async () => {
              const dataUrl = await getClipAudioData(clip.id);
              if (!dataUrl) return ctx.toast('搵唔到音檔資料');
              triggerDownloadDataUrl(dataUrl, clip.fileName || (clip.name + '.webm'));
              ctx.toast('⬇ 已下載音檔至手機');
            }
          }),
          el('button', {
            type: 'button',
            class: 'btn-row-action btn-row-delete',
            'aria-label': '刪除本機錄音',
            text: '刪除',
            onClick: async () => {
              const yes = await ctx.openConfirmModal({
                title: '刪除本機錄音？',
                desc: '確定刪除本機「' + clip.name + '」？（如已上傳至 Google Drive，雲端複本不受影響）',
                okText: '刪除',
                cancelText: '保留'
              });
              if (!yes) return;
              const curWn = ctx.whitenoise.getEngineState();
              if (curWn && curWn.isPlaying && curWn.sourceType === 'clip' && curWn.activeId === clip.id) {
                ctx.whitenoise.stopWhiteNoise();
              }
              local.clips = local.clips.filter((c) => c.id !== clip.id);
              await saveLocalClipsMeta();
              await deleteClipAudioData(clip.id);
              render();
              ctx.toast('已刪除本機音檔');
            }
          })
        ])
      ]));
    });
  }

  panel.appendChild(el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('span', { class: 'field-label', text: '🎙️ 爸媽 15 秒錄音與手機音檔' }),
      el('span', { class: 'field-hint', text: '單檔上限 6 MB' })
    ]),
    el('button', {
      id: 'wn-record-btn',
      type: 'button',
      class: wn.isRecording ? 'btn-primary-save wn-btn-recording' : 'btn-secondary btn-full',
      text: wn.isRecording
        ? ('⏹ 停止錄音 (' + wn.recordingElapsedSec + ' / ' + ctx.utils.AUDIO_MAX_RECORD_SEC + ' 秒)')
        : '🎙️ 錄製 15 秒爸媽「噓～噓～」聲',
      onClick: handleToggleRecording
    }),
    el('div', { class: 'photo-attach-box' }, [
      el('label', { for: 'wn-import-audio-input', class: 'btn-secondary photo-pick-label', text: '📂 揀選電話內 MP3 / M4A 音檔' }),
      importInput,
      el('span', { class: 'helper-text', text: '支援 MP3、M4A、WAV、WEBM' })
    ]),
    localClipsBox
  ]));

  rootEl.appendChild(panel);
  updateLivePlaybackUI(wn);
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  async mount(container) {
    rootEl = container;
    await loadLocalClipsMeta();
    render();
    if (unsubscribeWn) unsubscribeWn();
    unsubscribeWn = ctx.whitenoise.subscribeWhiteNoise((snap) => {
      updateLivePlaybackUI(snap);
    });
    if (ctx.sync && ctx.sync.isConfigured() && navigator.onLine !== false && local.driveFiles.length === 0) {
      refreshDriveAudioList(true);
    }
  },
  unmount() {
    if (unsubscribeWn) {
      unsubscribeWn();
      unsubscribeWn = null;
    }
    rootEl = null;
  },
  onDataChange() {
    // Keep playback UI stable during background record syncs
  }
};