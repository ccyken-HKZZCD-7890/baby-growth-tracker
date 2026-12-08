/* ==========================================================================
   BB成長記錄表 v1.5 — core/ai-quick-log.js（獨立模組：AI 一句話懶人快記）
   1. 可四處拖動懸浮「+」按鈕（Pointer Events，日間黑玻璃／夜間白玻璃，記住安全位置）
   2. 純 Gemini AI 粵語／自然語言拆單（移除本機規則，無提及時間自動套用本機即時時間）
   3. 2 個獨立可改名＋可切換啟用嘅本機 Gemini 鎖匙位（只存本機，絕不外傳）
   4. 所有拆單結果均須先經預覽確認，每筆支援「✏️ 編輯」及「×」刪除，按確認先寫入
   5. 嚴守零 innerHTML 安全鐵則，全 DOM API 建構；絕不使用 alert() / confirm()
   ========================================================================== */

const STORAGE_FAB_POS = 'bb_ai_ql_fab_pos_v1';
const STORAGE_USAGE = 'bb_ai_ql_daily_usage_v1';
const GEMINI_TIMEOUT_MS = 12000;

export const GEMINI_QUICK_LOG_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen'
];

const SAMPLE_PROMPTS = [
  '0830訓覺, 1130起身, 之後食左120ML奶',
  '飲咗120ml配方奶，換咗片有黃便，仲食咗D3',
  '啱啱餵咗母乳親餵，換咗片濕尿'
];

const CATEGORY_META = {
  feed: { icon: '🍼', label: '食奶' },
  sleep: { icon: '🌙', label: '瞓覺' },
  diaper: { icon: '🧷', label: '換片' },
  temp: { icon: '🌡️', label: '體溫' },
  med: { icon: '💊', label: '餵藥/D3' }
};

function createSafeEl(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  if (attrs && typeof attrs === 'object') {
    Object.keys(attrs).forEach((key) => {
      const val = attrs[key];
      if (val === null || val === undefined || val === false) return;
      if (key === 'text') {
        node.textContent = String(val);
      } else if (key === 'class') {
        node.className = String(val);
      } else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === 'value') {
        node.value = String(val);
      } else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'selected' || key === 'open') {
        node[key] = Boolean(val);
      } else {
        node.setAttribute(key, val === true ? '' : String(val));
      }
    });
  }
  const list = Array.isArray(children) ? children : [children];
  list.forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else if (child instanceof Node) {
      node.appendChild(child);
    }
  });
  return node;
}

function clearNode(node) {
  if (!node) return;
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function getTodayDateKey(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function formatHHMM(dateObj = new Date()) {
  const h = String(dateObj.getHours()).padStart(2, '0');
  const m = String(dateObj.getMinutes()).padStart(2, '0');
  return h + ':' + m;
}

function hhmmToMinutes(hhmm) {
  const m = String(hhmm || '').match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  return hh * 60 + mm;
}

function hhmmToTimestamp(hhmm, baseDate = new Date()) {
  const mins = hhmmToMinutes(hhmm);
  const d = new Date(baseDate.getTime());
  if (mins !== null) {
    d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  }
  return d.getTime();
}

function formatDurationLabel(startHHMM, endHHMM) {
  const sMin = hhmmToMinutes(startHHMM);
  const eMin = hhmmToMinutes(endHHMM);
  if (sMin === null || eMin === null) return { minutes: 0, text: '' };
  let diff = eMin - sMin;
  if (diff <= 0) diff += 24 * 60;
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  const hrsText = hrs > 0
    ? (hrs + '小時' + (mins > 0 ? mins + '分' : ''))
    : (mins + '分鐘');
  return {
    minutes: diff,
    text: '睡眠 ' + hrsText + ' (' + diff + '分鐘)'
  };
}

export function getQuickLogDailyUsage() {
  const today = getTodayDateKey();
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_USAGE) || 'null');
    if (raw && raw.date === today) {
      return {
        date: today,
        totalCalls: Number(raw.totalCalls) || 0,
        byModel: raw.byModel && typeof raw.byModel === 'object' ? raw.byModel : {}
      };
    }
  } catch (_) {}
  return { date: today, totalCalls: 0, byModel: {} };
}

function recordGeminiUsage(modelId) {
  const usage = getQuickLogDailyUsage();
  usage.totalCalls += 1;
  usage.byModel[modelId] = (Number(usage.byModel[modelId]) || 0) + 1;
  try {
    localStorage.setItem(STORAGE_USAGE, JSON.stringify(usage));
  } catch (_) {}
  return usage;
}

function extractJsonText(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) return '';
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const arrStart = txt.indexOf('[');
  const arrEnd = txt.lastIndexOf(']');
  if (arrStart >= 0 && arrEnd > arrStart) {
    return txt.slice(arrStart, arrEnd + 1);
  }
  return txt;
}

export function rebuildCandidateDisplay(item) {
  const meta = CATEGORY_META[item.category] || CATEGORY_META.feed;
  item.icon = meta.icon;
  item.label = meta.label;
  const cleanNote = String(item.note || '').trim();
  const noteSuffix = cleanNote ? (' · ' + cleanNote) : '';

  if (item.category === 'feed') {
    const mType = item.milkType || '配方奶';
    const mlNum = Math.max(0, Math.min(500, Math.round(Number(item.ml) || 0)));
    item.milkType = mType;
    if (mType === '親餵') {
      item.ml = 0;
      item.detail = '親餵' + noteSuffix;
    } else {
      item.ml = mlNum > 0 ? mlNum : 120;
      item.detail = mType + ' ' + item.ml + 'ml' + noteSuffix;
    }
  } else if (item.category === 'sleep') {
    const endT = String(item.sleepEndTime || '').trim();
    if (endT && hhmmToMinutes(endT) !== null && endT !== item.time) {
      const dur = formatDurationLabel(item.time, endT);
      item.durationMinutes = dur.minutes;
      item.sleepStatusText = '完整睡眠';
      item.detail = item.time + '–' + endT + ' · ' + dur.text + noteSuffix;
    } else {
      item.durationMinutes = 0;
      item.sleepStatusText = '開始瞓覺';
      item.detail = '開始瞓覺（確認後啟動計時）' + noteSuffix;
    }
  } else if (item.category === 'diaper') {
    const dMode = item.diaperType || '尿';
    item.diaperType = dMode;
    const labelMap = { '尿': '濕尿', '便': '便便', '雙有': '尿＋便便' };
    item.detail = (labelMap[dMode] || dMode) + noteSuffix;
  } else if (item.category === 'temp') {
    const tVal = Number(item.temperature);
    item.temperature = Number.isFinite(tVal) && tVal >= 34 && tVal <= 43 ? Number(tVal.toFixed(1)) : 36.8;
    item.detail = item.temperature.toFixed(1) + '°C' + noteSuffix;
  } else {
    item.category = 'med';
    item.medName = String(item.medName || '').trim() || '維他命D3';
    item.detail = item.medName + noteSuffix;
  }

  return item;
}

function buildGeminiPrompt(rawText, baseDate) {
  const nowHHMM = formatHHMM(baseDate);
  const todayStr = getTodayDateKey(baseDate);
  return [
    '你係香港新手爸媽專用 BB 育兒記錄拆單助手。',
    '今日日期：' + todayStr + '，而家本機即時時間：' + nowHHMM + '。',
    '請將用戶輸入嘅廣東話／中文記錄拆分成標準 JSON 陣列（只回傳 JSON 陣列，唔好加任何解說或 markdown）。',
    '重要規則：',
    '1. 順序時間延續：如果前面有講明時間，後面用「之後／跟住／同埋／順便／然後」接住嘅事件冇另外講新時間，必須沿用上一項嘅結束時間（或開始時間），例如「0830訓覺, 1130起身, 之後食左120ML奶」→ 食奶 time 必須係 "11:30"。',
    '2. 只有成句（或該事件之前）完全冇任何時間參考時，先使用本機即時時間 "' + nowHHMM + '"。',
    '2. 若有講明時間（例如 0830、10點半），轉成 HH:MM（24小時制）。',
    '3. 如果有講入睡同起身（例如 0830訓覺, 1130起身），合併為一筆 sleep，time="08:30"，sleepEndTime="11:30"。',
    '4. 如果淨係講開始瞓覺冇起身時間，輸出 sleep 且 sleepEndTime=""。',
    '5. category 只可係："feed" | "sleep" | "diaper" | "temp" | "med"。',
    '6. 欄位格式：{"category","time","sleepEndTime","ml","milkType":"配方奶|母乳瓶餵|混合|親餵","diaperType":"尿|便|雙有","temperature":36.8,"medName","note"}。',
    '用戶輸入：' + rawText
  ].join('\n');
}

async function parseWithGeminiApi(rawText, apiKey, baseDate = new Date()) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('請先喺下方「AI 鎖匙設定」貼上並啟用免費 Gemini API Key');
  }

  const nowStr = formatHHMM(baseDate);
  const prompt = buildGeminiPrompt(rawText, baseDate);
  let lastError = null;

  for (let i = 0; i < GEMINI_QUICK_LOG_MODELS.length; i += 1) {
    const modelId = GEMINI_QUICK_LOG_MODELS[i];
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller ? setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS) : null;

    try {
      const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(modelId) + ':generateContent?key=' + encodeURIComponent(cleanKey);
      const res = await fetch(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          signal: controller ? controller.signal : undefined,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.1
            }
          })
        }
      );

      if (!res.ok) {
        let apiMsg = '';
        try {
          const errJson = await res.json();
          apiMsg = errJson && errJson.error && errJson.error.message ? String(errJson.error.message) : '';
        } catch (_) {}
        if (res.status === 401 || res.status === 403) {
          throw new Error('Gemini API 鎖匙無效或無權限（HTTP ' + res.status + '），請檢查或切換另一條鎖匙');
        }
        if (res.status === 429) {
          lastError = new Error('請求過於頻繁或今日免費額度已滿（HTTP 429），可切換第 2 條鎖匙再試');
          continue;
        }
        lastError = new Error('模型 ' + modelId + ' 暫時無法使用（HTTP ' + res.status + (apiMsg ? '：' + apiMsg : '') + '）');
        continue;
      }

      const data = await res.json();
      const parts = data && data.candidates && data.candidates[0] &&
        data.candidates[0].content && Array.isArray(data.candidates[0].content.parts)
        ? data.candidates[0].content.parts
        : [];
      const rawJsonText = parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n').trim();
      const cleanedJson = extractJsonText(rawJsonText);

      if (!cleanedJson) {
        lastError = new Error('AI 未回傳有效內容，請重試');
        continue;
      }

      recordGeminiUsage(modelId);

      const parsed = JSON.parse(cleanedJson);
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed && Array.isArray(parsed.items) ? parsed.items : []);

      return list.map((it) => rebuildCandidateDisplay({
        id: 'ql_' + Math.random().toString(36).slice(2, 9),
        category: CATEGORY_META[it.category] ? it.category : 'feed',
        time: hhmmToMinutes(it.time) !== null ? it.time : nowStr,
        sleepEndTime: hhmmToMinutes(it.sleepEndTime) !== null ? it.sleepEndTime : '',
        ml: Number(it.ml) || 0,
        milkType: it.milkType || '配方奶',
        diaperType: it.diaperType || '尿',
        temperature: Number(it.temperature) || 36.8,
        medName: it.medName || '維他命D3',
        note: it.note || ''
      }));
    } catch (err) {
      if (err && /鎖匙無效/.test(err.message)) {
        throw err;
      }
      lastError = err && err.name === 'AbortError'
        ? new Error('AI 回應逾時，請檢查網絡後重試')
        : err;
    } finally {
      if (timerId) clearTimeout(timerId);
    }
  }

  throw lastError || new Error('Gemini AI 拆單失敗，請檢查網絡或鎖匙設定');
}

export function convertCandidatesToAppRecords(candidates, baseDate = new Date()) {
  const nowMs = Date.now();
  const milkMap = {
    '配方奶': 'formula',
    '母乳瓶餵': 'expressed',
    '混合': 'mixed',
    '親餵': 'direct'
  };
  const diaperMap = {
    '尿': 'wet',
    '便': 'dirty',
    '雙有': 'both'
  };

  return (candidates || []).map((item, idx) => {
    const startMs = hhmmToTimestamp(item.time, baseDate) + idx;
    const cleanNote = String(item.note || '').trim();

    if (item.category === 'feed') {
      const mappedMilk = milkMap[item.milkType] || 'formula';
      const isBreast = mappedMilk === 'direct';
      return {
        category: 'feed',
        feedMode: isBreast ? 'breast' : 'bottle',
        breastSide: isBreast ? 'left' : null,
        milkType: mappedMilk,
        amountMl: isBreast ? 0 : Math.max(1, Math.min(500, Math.round(Number(item.ml) || 120))),
        timestamp: startMs,
        note: cleanNote,
        createdAt: nowMs + idx
      };
    }

    if (item.category === 'sleep') {
      if (item.sleepEndTime && hhmmToMinutes(item.sleepEndTime) !== null && item.sleepEndTime !== item.time) {
        let endMs = hhmmToTimestamp(item.sleepEndTime, baseDate) + idx;
        if (endMs <= startMs) endMs += 24 * 60 * 60 * 1000;
        return {
          category: 'sleep',
          startTime: startMs,
          endTime: endMs,
          timestamp: endMs,
          durationSec: Math.max(60, Math.round((endMs - startMs) / 1000)),
          note: cleanNote,
          createdAt: nowMs + idx
        };
      }
      return {
        __action: 'start_sleep_timer',
        startTime: startMs,
        note: cleanNote
      };
    }

    if (item.category === 'diaper') {
      return {
        category: 'diaper',
        diaperType: diaperMap[item.diaperType] || 'wet',
        timestamp: startMs,
        note: cleanNote,
        createdAt: nowMs + idx
      };
    }

    if (item.category === 'temp') {
      return {
        category: 'health',
        tempC: Number(item.temperature) || 36.8,
        timestamp: startMs,
        note: cleanNote,
        createdAt: nowMs + idx
      };
    }

    const medLabel = String(item.medName || '').trim() || '維他命D3';
    const isVitD = /d3|維他命|vit/i.test(medLabel);
    return {
      category: 'more',
      subType: isVitD ? 'vitd' : 'med',
      subLabel: isVitD ? '維D' : '餵藥',
      detailText: cleanNote ? (medLabel + ' · ' + cleanNote) : medLabel,
      timestamp: startMs,
      note: cleanNote,
      createdAt: nowMs + idx
    };
  });
}

export function createAiQuickLogController({
  mountContainer = document.body,
  boundaryEl = null,
  getConfig = null,
  saveConfig = null,
  onCommitRecords = null,
  toast = null
} = {}) {
  const state = {
    mounted: false,
    isOpen: false,
    isParsing: false,
    activeKeyIndex: 0,
    keySlots: [
      { name: '鎖匙 1', key: '' },
      { name: '鎖匙 2', key: '' }
    ],
    errorMsg: '',
    candidates: [],
    editingId: '',
    settingsOpen: false
  };

  let rootWrap = null;
  let fabBtn = null;
  let backdropEl = null;
  let sheetEl = null;
  let textareaEl = null;
  let splitBtnEl = null;
  let errorBoxEl = null;
  let parsedAreaEl = null;
  let parsedListEl = null;
  let confirmBtnEl = null;
  let engineDetailsEl = null;
  let resizeHandler = null;
  let keydownHandler = null;

  function notify(msg) {
    if (typeof toast === 'function') toast(msg);
  }

  function getActiveKey() {
    const slot = state.keySlots[state.activeKeyIndex];
    return slot && typeof slot.key === 'string' ? slot.key.trim() : '';
  }

  function getActiveKeyName() {
    const slot = state.keySlots[state.activeKeyIndex];
    return (slot && slot.name) ? slot.name : ('鎖匙 ' + (state.activeKeyIndex + 1));
  }

  async function loadSavedConfig() {
    if (typeof getConfig === 'function') {
      try {
        const cfg = await getConfig();
        if (cfg && typeof cfg === 'object') {
          state.activeKeyIndex = cfg.activeKeyIndex === 1 ? 1 : 0;
          if (Array.isArray(cfg.keys) && cfg.keys.length >= 2) {
            state.keySlots = [0, 1].map((i) => ({
              name: String((cfg.keys[i] && cfg.keys[i].name) || ('鎖匙 ' + (i + 1))),
              key: String((cfg.keys[i] && cfg.keys[i].key) || '')
            }));
          }
        }
      } catch (_) {}
    }
    if (!getActiveKey()) {
      state.settingsOpen = true;
    }
  }

  async function persistKeySlots(nextActiveIdx, toastMsg) {
    state.activeKeyIndex = nextActiveIdx === 1 ? 1 : 0;
    if (typeof saveConfig === 'function') {
      const saved = await saveConfig({
        mode: 'gemini',
        activeKeyIndex: state.activeKeyIndex,
        keys: state.keySlots
      });
      if (saved && Array.isArray(saved.keys)) {
        state.keySlots = saved.keys;
        state.activeKeyIndex = saved.activeKeyIndex === 1 ? 1 : 0;
      }
    }
    renderEngineSettings();
    if (toastMsg) notify(toastMsg);
  }

  function getBoundsRect() {
    if (boundaryEl && typeof boundaryEl.getBoundingClientRect === 'function') {
      const r = boundaryEl.getBoundingClientRect();
      return { width: r.width, height: r.height };
    }
    return { width: window.innerWidth, height: window.innerHeight };
  }

  function clampFabPos(left, top) {
    const rect = getBoundsRect();
    const fabSize = 56;
    const margin = 12;
    const minTop = 64;
    const maxLeft = Math.max(margin, rect.width - fabSize - margin);
    const maxTop = Math.max(minTop, rect.height - fabSize - 16);
    return {
      left: Math.min(Math.max(margin, left), maxLeft),
      top: Math.min(Math.max(minTop, top), maxTop)
    };
  }

  function applyFabPos(left, top, persist = false) {
    if (!fabBtn) return;
    const pos = clampFabPos(left, top);
    fabBtn.style.left = pos.left + 'px';
    fabBtn.style.top = pos.top + 'px';
    if (persist) {
      try {
        localStorage.setItem(STORAGE_FAB_POS, JSON.stringify(pos));
      } catch (_) {}
    }
  }

  function setupDraggableFab() {
    const rect = getBoundsRect();
    let initLeft = rect.width - 56 - 16;
    let initTop = rect.height - 56 - 84;
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_FAB_POS) || 'null');
      if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
        initLeft = saved.left;
        initTop = saved.top;
      }
    } catch (_) {}
    applyFabPos(initLeft, initTop, false);

    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let moved = false;

    fabBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      activePointerId = e.pointerId;
      fabBtn.setPointerCapture(activePointerId);
      startX = e.clientX;
      startY = e.clientY;
      startLeft = parseFloat(fabBtn.style.left) || 0;
      startTop = parseFloat(fabBtn.style.top) || 0;
      moved = false;
    });

    fabBtn.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 6) {
        moved = true;
        fabBtn.classList.add('is-dragging');
      }
      if (moved) applyFabPos(startLeft + dx, startTop + dy, false);
    });

    const finishDrag = (e) => {
      if (e.pointerId !== activePointerId) return;
      if (fabBtn.hasPointerCapture(activePointerId)) {
        fabBtn.releasePointerCapture(activePointerId);
      }
      activePointerId = null;
      fabBtn.classList.remove('is-dragging');
      if (moved) {
        applyFabPos(parseFloat(fabBtn.style.left) || 0, parseFloat(fabBtn.style.top) || 0, true);
      } else {
        openSheet();
      }
    };

    fabBtn.addEventListener('pointerup', finishDrag);
    fabBtn.addEventListener('pointercancel', finishDrag);

    resizeHandler = () => {
      applyFabPos(parseFloat(fabBtn.style.left) || 0, parseFloat(fabBtn.style.top) || 0, false);
    };
    window.addEventListener('resize', resizeHandler);
  }

  function openSheet() {
    state.isOpen = true;
    backdropEl.classList.add('is-open');
    sheetEl.classList.add('is-open');
    setTimeout(() => {
      if (textareaEl) textareaEl.focus();
    }, 120);
  }

  function closeSheet() {
    state.isOpen = false;
    backdropEl.classList.remove('is-open');
    sheetEl.classList.remove('is-open');
    if (textareaEl) textareaEl.blur();
  }

  function renderError() {
    if (!errorBoxEl) return;
    if (state.errorMsg) {
      errorBoxEl.textContent = '⚠️ ' + state.errorMsg;
      errorBoxEl.hidden = false;
    } else {
      errorBoxEl.textContent = '';
      errorBoxEl.hidden = true;
    }
  }

  function buildInlineEditor(item) {
    const draft = {
      category: item.category,
      time: item.time || formatHHMM(),
      ml: String(item.ml || 120),
      milkType: item.milkType || '配方奶',
      sleepEndTime: item.sleepEndTime || '',
      diaperType: item.diaperType || '尿',
      temperature: String(item.temperature || 36.8),
      medName: item.medName || '維他命D3',
      note: item.note || ''
    };

    const slotA = createSafeEl('div', { class: 'aiql-edit-field' });
    const slotB = createSafeEl('div', { class: 'aiql-edit-field' });

    function refreshDynamicSlots() {
      clearNode(slotA);
      clearNode(slotB);
      slotA.hidden = false;
      slotB.hidden = false;

      if (draft.category === 'feed') {
        slotA.appendChild(createSafeEl('label', { text: '奶類／方式' }));
        slotA.appendChild(createSafeEl('select', {
          onChange: (e) => {
            draft.milkType = e.target.value;
            refreshDynamicSlots();
          }
        }, ['配方奶', '母乳瓶餵', '混合', '親餵'].map((opt) =>
          createSafeEl('option', { value: opt, text: opt, selected: draft.milkType === opt })
        )));
        slotB.appendChild(createSafeEl('label', { text: '奶量 (ml)' }));
        slotB.appendChild(createSafeEl('input', {
          type: 'number',
          min: '0',
          max: '500',
          disabled: draft.milkType === '親餵',
          value: draft.milkType === '親餵' ? '0' : draft.ml,
          onInput: (e) => { draft.ml = e.target.value; }
        }));
      } else if (draft.category === 'sleep') {
        slotA.appendChild(createSafeEl('label', { text: '起床時間（留空＝啟動計時）' }));
        slotA.appendChild(createSafeEl('input', {
          type: 'time',
          value: draft.sleepEndTime,
          onChange: (e) => { draft.sleepEndTime = e.target.value; }
        }));
        slotB.hidden = true;
      } else if (draft.category === 'diaper') {
        slotA.appendChild(createSafeEl('label', { text: '換片類型' }));
        slotA.appendChild(createSafeEl('select', {
          onChange: (e) => { draft.diaperType = e.target.value; }
        }, ['尿', '便', '雙有'].map((opt) =>
          createSafeEl('option', { value: opt, text: opt, selected: draft.diaperType === opt })
        )));
        slotB.hidden = true;
      } else if (draft.category === 'temp') {
        slotA.appendChild(createSafeEl('label', { text: '體溫 (°C)' }));
        slotA.appendChild(createSafeEl('input', {
          type: 'number',
          step: '0.1',
          min: '34',
          max: '43',
          value: draft.temperature,
          onInput: (e) => { draft.temperature = e.target.value; }
        }));
        slotB.hidden = true;
      } else {
        slotA.appendChild(createSafeEl('label', { text: '藥物／補充劑名稱' }));
        slotA.appendChild(createSafeEl('input', {
          type: 'text',
          value: draft.medName,
          onInput: (e) => { draft.medName = e.target.value; }
        }));
        slotB.hidden = true;
      }
    }

    refreshDynamicSlots();

    return createSafeEl('div', { class: 'aiql-edit-panel' }, [
      createSafeEl('div', { class: 'aiql-edit-field' }, [
        createSafeEl('label', { text: '分類' }),
        createSafeEl('select', {
          onChange: (e) => {
            draft.category = e.target.value;
            refreshDynamicSlots();
          }
        }, Object.keys(CATEGORY_META).map((catKey) =>
          createSafeEl('option', {
            value: catKey,
            text: CATEGORY_META[catKey].icon + ' ' + CATEGORY_META[catKey].label,
            selected: draft.category === catKey
          })
        ))
      ]),
      createSafeEl('div', { class: 'aiql-edit-field' }, [
        createSafeEl('label', { text: '時間' }),
        createSafeEl('input', {
          type: 'time',
          value: draft.time,
          onChange: (e) => { draft.time = e.target.value; }
        })
      ]),
      slotA,
      slotB,
      createSafeEl('div', { class: 'aiql-edit-field is-full' }, [
        createSafeEl('label', { text: '備註（選填）' }),
        createSafeEl('input', {
          type: 'text',
          maxlength: '120',
          value: draft.note,
          placeholder: '可填掃風、便便顏色等',
          onInput: (e) => { draft.note = e.target.value; }
        })
      ]),
      createSafeEl('div', { class: 'aiql-edit-done-row' }, [
        createSafeEl('button', {
          type: 'button',
          class: 'aiql-mini-btn is-active',
          text: '完成修改',
          onClick: () => {
            Object.assign(item, {
              category: draft.category,
              time: draft.time || formatHHMM(),
              ml: Number(draft.ml) || 0,
              milkType: draft.milkType,
              sleepEndTime: draft.sleepEndTime,
              diaperType: draft.diaperType,
              temperature: Number(draft.temperature) || 36.8,
              medName: draft.medName,
              note: draft.note
            });
            rebuildCandidateDisplay(item);
            state.editingId = '';
            renderParsedList();
          }
        })
      ])
    ]);
  }

  function renderParsedList() {
    if (!parsedAreaEl || !parsedListEl) return;
    clearNode(parsedListEl);

    if (state.candidates.length === 0) {
      parsedAreaEl.hidden = true;
      return;
    }

    parsedAreaEl.hidden = false;
    state.candidates.forEach((item) => {
      const isEditing = state.editingId === item.id;
      const card = createSafeEl('div', { class: 'aiql-item-card' }, [
        createSafeEl('div', { class: 'aiql-item-row' }, [
          createSafeEl('span', {
            class: 'aiql-item-summary',
            text: item.icon + ' ' + item.time + ' ' + item.label + ' — ' + item.detail
          }),
          createSafeEl('div', { class: 'aiql-item-btns' }, [
            createSafeEl('button', {
              type: 'button',
              class: 'aiql-mini-btn',
              text: isEditing ? '收起' : '✏️ 編輯',
              onClick: () => {
                state.editingId = isEditing ? '' : item.id;
                renderParsedList();
              }
            }),
            createSafeEl('button', {
              type: 'button',
              class: 'aiql-mini-btn is-danger',
              'aria-label': '刪除此筆記錄',
              text: '×',
              onClick: () => {
                state.candidates = state.candidates.filter((c) => c.id !== item.id);
                if (state.editingId === item.id) state.editingId = '';
                renderParsedList();
              }
            })
          ])
        ]),
        isEditing ? buildInlineEditor(item) : null
      ]);
      parsedListEl.appendChild(card);
    });

    confirmBtnEl.textContent = '✓ 確認寫入（共 ' + state.candidates.length + ' 筆）';
  }

  function renderEngineSettings() {
    if (!engineDetailsEl) return;
    clearNode(engineDetailsEl);

    const activeKey = getActiveKey();
    const usage = getQuickLogDailyUsage();
    const slotInputs = [0, 1].map((idx) => {
      const slot = state.keySlots[idx] || { name: '鎖匙 ' + (idx + 1), key: '' };
      return {
        nameInput: createSafeEl('input', {
          type: 'text',
          class: 'aiql-key-name-input',
          maxlength: '32',
          placeholder: '鎖匙名稱（例：媽媽 Gmail）',
          value: slot.name
        }),
        keyInput: createSafeEl('input', {
          type: 'password',
          class: 'aiql-key-value-input',
          autocomplete: 'off',
          placeholder: '貼上免費 AIza... 鎖匙（只儲本機）',
          value: slot.key
        })
      };
    });

    function syncInputsToState() {
      state.keySlots = slotInputs.map((pair, idx) => ({
        name: String(pair.nameInput.value || '').trim() || ('鎖匙 ' + (idx + 1)),
        key: String(pair.keyInput.value || '').trim()
      }));
    }

    engineDetailsEl.open = state.settingsOpen;
    engineDetailsEl.appendChild(createSafeEl('summary', {
      text: '⚙️ AI 鎖匙設定（目前啟用：' + (activeKey ? getActiveKeyName() : '尚未設定鎖匙') + ' · 今日已用 ' + usage.totalCalls + ' 次）'
    }));

    const body = createSafeEl('div', { class: 'aiql-settings-body' }, [
      createSafeEl('p', {
        class: 'aiql-helper',
        text: '可存 2 條免費鎖匙並改名切換啟用，全部只儲喺你呢部機本機：'
      }),
      ...[0, 1].map((idx) => {
        const isAct = state.activeKeyIndex === idx;
        const pair = slotInputs[idx];
        return createSafeEl('div', { class: 'aiql-key-slot' + (isAct ? ' is-active' : '') }, [
          createSafeEl('div', { class: 'aiql-key-slot-head' }, [
            createSafeEl('button', {
              type: 'button',
              class: 'aiql-mini-btn' + (isAct ? ' is-active' : ''),
              'aria-pressed': String(isAct),
              text: isAct ? '✓ 啟用中' : '啟用此鎖匙',
              onClick: async () => {
                syncInputsToState();
                await persistKeySlots(idx, '✅ 已切換啟用：' + state.keySlots[idx].name);
              }
            }),
            pair.nameInput,
            createSafeEl('button', {
              type: 'button',
              class: 'aiql-mini-btn',
              text: '清除',
              onClick: async () => {
                pair.keyInput.value = '';
                syncInputsToState();
                await persistKeySlots(state.activeKeyIndex, '已清除鎖匙 ' + (idx + 1));
              }
            })
          ]),
          pair.keyInput
        ]);
      }),
      createSafeEl('div', { class: 'aiql-settings-footer' }, [
        createSafeEl('a', {
          class: 'aiql-ext-link',
          href: 'https://aistudio.google.com/apikey',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: '🔗 免費領取 Google AI 鎖匙'
        }),
        createSafeEl('button', {
          type: 'button',
          class: 'aiql-mini-btn is-active',
          text: '💾 儲存鎖匙設定',
          onClick: async () => {
            syncInputsToState();
            await persistKeySlots(state.activeKeyIndex, '✅ 已於本機儲存 AI 快記鎖匙設定');
          }
        })
      ])
    ]);

    engineDetailsEl.appendChild(body);
  }

  async function handleRunSplit() {
    const raw = String(textareaEl ? textareaEl.value : '').trim();
    if (!raw) {
      state.errorMsg = '請先講或者打低 BB 記錄內容';
      renderError();
      return;
    }

    const activeKey = getActiveKey();
    if (!activeKey) {
      state.settingsOpen = true;
      renderEngineSettings();
      state.errorMsg = '請先貼上並啟用一條免費 Gemini API Key（只儲本機）';
      renderError();
      return;
    }

    state.isParsing = true;
    state.errorMsg = '';
    renderError();
    splitBtnEl.disabled = true;
    splitBtnEl.textContent = 'AI 分析中…';

    try {
      const items = await parseWithGeminiApi(raw, activeKey, new Date());
      if (!items.length) {
        state.errorMsg = 'AI 搵唔到可以拆單嘅記錄，請試下講清楚少少（例：食左120ml奶）';
      } else {
        state.candidates = items;
        state.editingId = '';
      }
      renderError();
      renderParsedList();
      renderEngineSettings();
    } catch (err) {
      state.errorMsg = err && err.message ? err.message : 'AI 拆單失敗，請稍候重試';
      renderError();
    } finally {
      state.isParsing = false;
      splitBtnEl.disabled = false;
      splitBtnEl.textContent = 'AI 拆單';
    }
  }

  async function handleConfirmCommit() {
    if (state.candidates.length === 0) return;
    const records = convertCandidatesToAppRecords(state.candidates, new Date());
    const count = records.length;

    try {
      if (typeof onCommitRecords === 'function') {
        await onCommitRecords(records);
      }
      state.candidates = [];
      state.editingId = '';
      state.errorMsg = '';
      if (textareaEl) textareaEl.value = '';
      renderError();
      renderParsedList();
      closeSheet();
      notify('✅ 已確認寫入 ' + count + ' 筆記錄！');
    } catch (err) {
      state.errorMsg = err && err.message ? err.message : '寫入記錄失敗，請重試';
      renderError();
    }
  }

  function buildDomTree() {
    fabBtn = createSafeEl('button', {
      type: 'button',
      class: 'aiql-fab',
      'aria-label': '開啟 AI 一句話懶人快記（按住可四處拖動）',
      title: '輕按開啟 AI 拆單 · 按住可拖動位置'
    }, [
      createSafeEl('span', { class: 'aiql-fab-plus', 'aria-hidden': 'true', text: '+' })
    ]);

    backdropEl = createSafeEl('div', {
      class: 'aiql-backdrop',
      onClick: (e) => {
        if (e.target === backdropEl) closeSheet();
      }
    });

    textareaEl = createSafeEl('textarea', {
      class: 'aiql-textarea',
      rows: '2',
      placeholder: '例：0830訓覺, 1130起身, 之後食左120ML奶'
    });

    splitBtnEl = createSafeEl('button', {
      type: 'button',
      class: 'aiql-parse-btn',
      text: 'AI 拆單',
      onClick: () => handleRunSplit()
    });

    errorBoxEl = createSafeEl('div', {
      class: 'aiql-error',
      role: 'alert',
      hidden: true
    });

    parsedListEl = createSafeEl('div', { class: 'aiql-parsed-list' });

    confirmBtnEl = createSafeEl('button', {
      type: 'button',
      class: 'aiql-commit-btn',
      text: '✓ 確認寫入',
      onClick: () => handleConfirmCommit()
    });

    parsedAreaEl = createSafeEl('div', { class: 'aiql-results-wrap', hidden: true }, [
      createSafeEl('div', {
        class: 'aiql-results-label',
        text: 'AI 拆單預覽（請先核對，可按 ✏️ 編輯 或 × 移除）：'
      }),
      parsedListEl,
      confirmBtnEl
    ]);

    engineDetailsEl = createSafeEl('details', {
      class: 'aiql-settings',
      onToggle: (e) => {
        state.settingsOpen = Boolean(e.target.open);
      }
    });
    renderEngineSettings();

    const presetRow = createSafeEl('div', { class: 'aiql-chips' },
      SAMPLE_PROMPTS.map((sentence) => createSafeEl('button', {
        type: 'button',
        class: 'aiql-chip',
        text: sentence,
        onClick: () => {
          textareaEl.value = sentence;
          textareaEl.focus();
        }
      }))
    );

    sheetEl = createSafeEl('section', {
      class: 'aiql-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'AI 一句話懶人快記'
    }, [
      createSafeEl('div', { class: 'aiql-handle' }),
      createSafeEl('div', { class: 'aiql-header' }, [
        createSafeEl('div', { class: 'aiql-title-wrap' }, [
          createSafeEl('h2', { class: 'aiql-title', text: '✨ AI 一句話懶人快記' }),
          createSafeEl('p', { class: 'aiql-helper', text: '可用 iPhone 咪高峰聽寫，冇講時間會自動用本機即時時間' })
        ]),
        createSafeEl('button', {
          type: 'button',
          class: 'aiql-close-btn',
          text: '關閉',
          onClick: () => closeSheet()
        })
      ]),
      presetRow,
      createSafeEl('div', { class: 'aiql-input-card' }, [
        textareaEl,
        createSafeEl('div', { class: 'aiql-input-actions' }, [
          createSafeEl('button', {
            type: 'button',
            class: 'aiql-clear-text-btn',
            text: '清空文字',
            onClick: () => {
              textareaEl.value = '';
              textareaEl.focus();
            }
          }),
          splitBtnEl
        ])
      ]),
      errorBoxEl,
      parsedAreaEl,
      engineDetailsEl
    ]);

    backdropEl.appendChild(sheetEl);
    rootWrap = createSafeEl('div', { class: 'aiql-root' }, [
      fabBtn,
      backdropEl
    ]);
  }

  return {
    async mount() {
      if (state.mounted) return;
      await loadSavedConfig();
      buildDomTree();
      mountContainer.appendChild(rootWrap);
      setupDraggableFab();

      keydownHandler = (e) => {
        if (e.key === 'Escape' && state.isOpen) closeSheet();
      };
      document.addEventListener('keydown', keydownHandler);
      state.mounted = true;
    },
    setOverlayHidden(hiddenFlag) {
      if (!fabBtn) return;
      fabBtn.classList.toggle('is-hidden-overlay', Boolean(hiddenFlag));
    },
    unmount() {
      if (!state.mounted) return;
      if (resizeHandler) {
        window.removeEventListener('resize', resizeHandler);
        resizeHandler = null;
      }
      if (keydownHandler) {
        document.removeEventListener('keydown', keydownHandler);
        keydownHandler = null;
      }
      if (rootWrap && rootWrap.parentNode) {
        rootWrap.parentNode.removeChild(rootWrap);
      }
      rootWrap = null;
      state.mounted = false;
    },
    open: openSheet,
    close: closeSheet
  };
}
