/* ==========================================================================
   BB成長記錄表 v1.2.2 — core/utils-domain.js
   職責：
   1. 安全白名單 DOM 工具 el()（封鎖 innerHTML / outerHTML / srcdoc / javascript: 連結）
   2. 明確區分「日曆鍵 dateKey (YYYY-MM-DD)」與「精確時間戳 ms」，保留正午 12:00 防 DST 保護
   3. Emoji 安全文字清理（先清控制字元及 trim，再按 Unicode 碼點截斷防 Emoji 斷半亂碼）
   4. 統一驗證器回傳格式 { valid, value, error }（同時保留 amountMl / durationSec 別名）
   5. 記錄、成長檔案（嚴格驗證 kind＋舊版 foodName 兼容）、雙計時互斥與合併引擎
   ========================================================================== */

import {
  DATA_VERSION,
  LIMITS,
  CATEGORIES,
  BREAST_SIDES,
  MILK_TYPES,
  DIAPER_TYPES,
  URINE_COLORS,
  POOP_COLORS,
  BUILTIN_MORE_TYPES,
  SOLID_REACTIONS
} from './utils-constants.js';

const WEEKDAYS_ZH = Object.freeze(['日', '一', '二', '三', '四', '五', '六']);

/* ==========================================================================
   1. Safe DOM Helpers (Zero innerHTML + Strict Attribute & Event Whitelist)
   ========================================================================== */

const ALLOWED_DOM_EVENTS = new Set([
  'click', 'input', 'change', 'submit', 'keydown', 'keyup',
  'focus', 'blur', 'toggle', 'pointerdown', 'pointerup',
  'touchstart', 'touchend', 'error', 'load',
  'paste', 'dragover', 'dragenter', 'dragleave', 'drop'
]);

const ALLOWED_DOM_ATTRS = new Set([
  'id', 'type', 'name', 'for', 'role', 'tabindex', 'placeholder',
  'autocomplete', 'autocapitalize', 'autocorrect', 'spellcheck',
  'inputmode', 'pattern', 'maxlength', 'min', 'max', 'step', 'rows',
  'accept', 'capture', 'src', 'alt', 'href', 'download', 'target', 'rel',
  'style', 'title', 'novalidate', 'required'
]);

const BLOCKED_DOM_KEYS = new Set([
  'innerhtml', 'outerhtml', 'srcdoc', 'formaction'
]);

function isSafeDomUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return true;
  // Strip hidden control characters before protocol inspection
  const normalized = s.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:text/html') ||
    normalized.startsWith('data:image/svg+xml') ||
    normalized.startsWith('data:application/xhtml+xml')
  ) {
    return false;
  }
  return true;
}

export function clearEl(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

/**
 * 安全建立 DOM 節點（強制白名單屬性與事件，絕不使用 innerHTML）
 * @param {string} tag
 * @param {Record<string, any>|null} [attrs]
 * @param {any} [children]
 * @returns {HTMLElement}
 */
export function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs && typeof attrs === 'object') {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const v = attrs[k];
      if (v === undefined || v === null) continue;

      const lowerKey = k.toLowerCase();
      if (BLOCKED_DOM_KEYS.has(lowerKey)) continue;

      if (k === 'class' || k === 'className') {
        node.className = String(v);
      } else if (k === 'text') {
        node.textContent = String(v);
      } else if (k === 'hidden') {
        node.hidden = Boolean(v);
      } else if (k === 'disabled') {
        node.disabled = Boolean(v);
      } else if (k === 'value') {
        node.value = String(v);
      } else if (k === 'checked') {
        node.checked = Boolean(v);
      } else if (k === 'selected') {
        node.selected = Boolean(v);
      } else if (k === 'open') {
        node.open = Boolean(v);
      } else if (k.startsWith('on') && typeof v === 'function') {
        const evtName = lowerKey.slice(2);
        if (ALLOWED_DOM_EVENTS.has(evtName)) {
          node.addEventListener(evtName, v);
        }
      } else if (lowerKey.startsWith('aria-') || lowerKey.startsWith('data-') || ALLOWED_DOM_ATTRS.has(lowerKey)) {
        if ((lowerKey === 'href' || lowerKey === 'src') && !isSafeDomUrl(v)) {
          continue;
        }
        node.setAttribute(k, String(v));
      }
    }
  }
  if (children !== undefined && children !== null) {
    const list = Array.isArray(children) ? children : [children];
    for (let i = 0; i < list.length; i += 1) {
      const c = list[i];
      if (c === undefined || c === null || c === false) continue;
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    }
  }
  return node;
}

/* ==========================================================================
   2. Basic Helpers & Calendar DateKey vs Epoch Timestamp Utilities
   - DateKey (YYYY-MM-DD) arithmetic intentionally anchors at local 12:00 noon
     to stay immune to 23-hour / 25-hour Daylight Saving Time (DST) transitions.
   - Exact event spans use getLocalDayBounds() midnight-to-midnight epoch ms.
   ========================================================================== */

export function hasKey(obj, k) {
  return Object.prototype.hasOwnProperty.call(obj, k);
}

export function generateId(prefix) {
  const p = prefix || 'bt';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return p + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function pad2(n) {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

/** Convert epoch ms or Date into local calendar dateKey (YYYY-MM-DD) */
export function toLocalDateKey(input) {
  if (input == null || input === '') return '';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** Parse calendar dateKey (YYYY-MM-DD) into a DST-safe local noon Date object */
export function parseLocalDateKey(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const parts = dateKey.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  if (d.getFullYear() !== parts[0] || d.getMonth() !== parts[1] - 1 || d.getDate() !== parts[2]) {
    return null;
  }
  return d;
}

/** Compute exact local [00:00:00.000, next 00:00:00.000) epoch ms bounds for a dateKey */
export function getLocalDayBounds(dateKey) {
  const base = parseLocalDateKey(dateKey);
  if (!base) return null;
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, 0, 0, 0).getTime();
  const end = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 0, 0, 0, 0).getTime();
  return { start, end };
}

/** Shift calendar dateKey by deltaDays using local noon anchor (DST-safe) */
export function shiftDateKey(dateKey, deltaDays) {
  const base = parseLocalDateKey(dateKey);
  if (!base) return '';
  const shifted = new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays, 12, 0, 0, 0);
  return toLocalDateKey(shifted);
}

export function formatDateChineseWithWeekday(input) {
  if (input == null || input === '') return '';
  let d = null;
  if (typeof input === 'string') {
    d = parseLocalDateKey(input);
  } else if (input instanceof Date) {
    d = input;
  } else if (Number.isFinite(Number(input))) {
    d = new Date(Number(input));
  }
  if (!d || Number.isNaN(d.getTime())) return String(input || '');
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 (' + WEEKDAYS_ZH[d.getDay()] + ')';
}

export function createUnifiedDateInput({ id = '', value = '', ariaLabel = '選擇日期', required = false, onChange } = {}) {
  const initialVal = parseLocalDateKey(value) ? value : toLocalDateKey(Date.now());
  const textSpan = el('span', { class: 'unified-date-text', text: formatDateChineseWithWeekday(initialVal) });

  const inputAttrs = {
    type: 'date',
    class: 'unified-date-native',
    value: initialVal,
    'aria-label': ariaLabel,
    onChange: (e) => {
      const nextVal = e.target.value;
      if (parseLocalDateKey(nextVal)) {
        textSpan.textContent = formatDateChineseWithWeekday(nextVal);
      }
      if (typeof onChange === 'function') onChange(nextVal, e);
    }
  };
  if (id) inputAttrs.id = id;
  if (required) inputAttrs.required = 'required';

  const nativeInput = el('input', inputAttrs);
  nativeInput.addEventListener('click', () => {
    if (typeof nativeInput.showPicker === 'function') {
      try { nativeInput.showPicker(); } catch (_) {}
    }
  });

  const wrap = el('div', { class: 'unified-date-wrap' }, [
    textSpan,
    el('span', { class: 'unified-date-ico', 'aria-hidden': 'true', text: '📅' }),
    nativeInput
  ]);
  wrap.setDateValue = (nextVal) => {
    if (parseLocalDateKey(nextVal)) {
      nativeInput.value = nextVal;
      textSpan.textContent = formatDateChineseWithWeekday(nextVal);
    }
  };
  wrap.getDateValue = () => nativeInput.value;
  wrap.inputEl = nativeInput;
  return wrap;
}

export function formatTimeHM(ms) {
  if (ms == null || ms === '') return '--:--';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--:--';
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

export function formatTimerClock(elapsedMs, alwaysHours) {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (alwaysHours || hrs > 0) {
    return pad2(hrs) + ':' + pad2(mins) + ':' + pad2(secs);
  }
  return pad2(mins) + ':' + pad2(secs);
}

export function formatCountdownMS(remainingMs) {
  const sec = Math.max(0, Math.ceil((Number(remainingMs) || 0) / 1000));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return pad2(mins) + ':' + pad2(rem);
}

export function formatDurationLabel(durationSec) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return '';
  const totalSec = Math.round(durationSec);
  if (totalSec < 60) return totalSec + ' 秒';
  const mins = Math.floor(totalSec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? h + ' 小時 ' + m + ' 分' : h + ' 小時';
  }
  return mins + ' 分鐘';
}

export function formatSinceLabel(lastTimestamp, nowMs) {
  if (!Number.isFinite(lastTimestamp)) return '--';
  const diffMs = Math.max(0, (Number.isFinite(nowMs) ? nowMs : Date.now()) - lastTimestamp);
  const totalMin = Math.floor(diffMs / 60000);
  if (totalMin < 1) return '剛剛';
  if (totalMin < 60) return totalMin + ' 分鐘前';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h >= 24) return Math.floor(h / 24) + ' 日前';
  return m > 0 ? h + 'h ' + m + 'm' : h + ' 小時';
}

export function clampMl(num) {
  if (!Number.isFinite(num)) return 0;
  return Math.min(LIMITS.maxMl, Math.max(0, Math.round(num)));
}

/**
 * Emoji 安全文字清理：先移除控制字元並 trim，最後按 Unicode 碼點截斷
 * 避免 4-byte Emoji（如 🍼、👶）喺字數邊界被切半變成亂碼
 */
export function sanitizeText(raw, maxLen) {
  if (raw == null) return '';
  const cap = Number.isFinite(Number(maxLen)) && Number(maxLen) > 0 ? Number(maxLen) : LIMITS.maxNoteLen;
  const cleaned = String(raw)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim();
  if (cleaned.length <= cap) return cleaned;
  const codePoints = Array.from(cleaned);
  return codePoints.length > cap ? codePoints.slice(0, cap).join('') : cleaned;
}

export function sanitizeNote(raw) {
  return sanitizeText(raw, LIMITS.maxNoteLen);
}

/* ==========================================================================
   3. Unified Validators ({ valid, value, error } + backward-compatible keys)
   ========================================================================== */

/**
 * @returns {ValidationResult}
 */
export function validateAudioFileMeta(fileName, sizeBytes, mimeType) {
  const name = String(fileName || '').trim();
  const mime = String(mimeType || '').toLowerCase();
  const size = Number(sizeBytes) || 0;

  if (!name) return { valid: false, value: null, error: '音檔名稱無效' };
  const extOk = /\.(mp3|m4a|wav|ogg|webm|aac|mp4|caf)$/i.test(name);
  const mimeOk = mime.startsWith('audio/') || mime === 'video/webm' || mime === 'video/mp4';
  if (!extOk && !mimeOk) {
    return { valid: false, value: null, error: '只支援常見音檔格式（MP3、M4A、WAV、OGG、WEBM、AAC）' };
  }
  if (size <= 0) return { valid: false, value: null, error: '音檔內容為空' };
  if (size > LIMITS.audioMaxUploadBytes) {
    return { valid: false, value: null, error: '音檔超過 6 MB 上限（建議用 15–60 秒循環段或 128kbps MP3）' };
  }
  return { valid: true, value: { fileName: name, sizeBytes: size, mimeType: mime }, error: '' };
}

export function normalizeAudioClipMeta(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim().slice(0, LIMITS.maxIdLen)
    : generateId('clip');
  const name = sanitizeText(raw.name || '爸媽安撫錄音', 60) || '爸媽安撫錄音';
  return {
    id,
    name,
    fileName: sanitizeText(raw.fileName || (name + '.webm'), LIMITS.maxDetailLen),
    mimeType: sanitizeText(raw.mimeType || 'audio/webm', 40) || 'audio/webm',
    durationSec: Number.isFinite(Number(raw.durationSec)) && Number(raw.durationSec) > 0 ? Math.round(Number(raw.durationSec)) : 0,
    sizeBytes: Number.isFinite(Number(raw.sizeBytes)) && Number(raw.sizeBytes) > 0 ? Math.round(Number(raw.sizeBytes)) : 0,
    source: raw.source === 'drive' || raw.source === 'local' ? raw.source : 'recorded',
    driveFileId: typeof raw.driveFileId === 'string' ? raw.driveFileId.trim().slice(0, 120) : '',
    cachedLocally: Boolean(raw.cachedLocally),
    createdAt: Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0 ? Number(raw.createdAt) : Date.now(),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : Date.now()
  };
}

/**
 * @returns {ValidationResult & { amountMl: number|null }}
 */
export function validateAmount(rawValue, milkType) {
  const str = rawValue == null ? '' : String(rawValue).trim();
  const isDirect = milkType === 'direct';
  if (str === '') {
    if (isDirect) return { valid: true, value: 0, amountMl: 0, error: '' };
    return { valid: false, value: null, amountMl: null, error: '請輸入食奶量（1–500 ml），或改選「親餵」' };
  }
  if (!/^\d+$/.test(str)) {
    return { valid: false, value: null, amountMl: null, error: '奶量只接受整數數字，不可輸入小數點或符號' };
  }
  const parsed = Number.parseInt(str, 10);
  if (!Number.isSafeInteger(parsed)) {
    return { valid: false, value: null, amountMl: null, error: '奶量數值無效' };
  }
  if (parsed === 0 && isDirect) return { valid: true, value: 0, amountMl: 0, error: '' };
  if (parsed < LIMITS.minMl || parsed > LIMITS.maxMl) {
    return {
      valid: false,
      value: null,
      amountMl: null,
      error: '奶量必須介乎 ' + LIMITS.minMl + ' 至 ' + LIMITS.maxMl + ' ml 之間'
    };
  }
  return { valid: true, value: parsed, amountMl: parsed, error: '' };
}

/**
 * @returns {ValidationResult}
 */
export function validateDecimalRange(rawValue, minVal, maxVal, fieldName) {
  const str = rawValue == null ? '' : String(rawValue).trim();
  if (str === '') return { valid: true, value: null, error: '' };
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    return { valid: false, value: null, error: fieldName + '只接受數字（最多 2 位小數）' };
  }
  const num = Number.parseFloat(str);
  if (!Number.isFinite(num) || num < minVal || num > maxVal) {
    return { valid: false, value: null, error: fieldName + '必須介乎 ' + minVal + ' 至 ' + maxVal };
  }
  return { valid: true, value: Math.round(num * 100) / 100, error: '' };
}

/**
 * @returns {ValidationResult & { durationSec: number|null }}
 */
export function validateDurationMinutes(rawValue, maxMin) {
  const cap = maxMin || LIMITS.maxDurationMin;
  const str = rawValue == null ? '' : String(rawValue).trim();
  if (str === '') return { valid: true, value: null, durationSec: null, error: '' };
  if (!/^\d+$/.test(str)) {
    return { valid: false, value: null, durationSec: null, error: '時長請輸入整數分鐘' };
  }
  const mins = Number.parseInt(str, 10);
  if (mins < 0 || mins > cap) {
    return { valid: false, value: null, durationSec: null, error: '時長須介乎 0 至 ' + cap + ' 分鐘' };
  }
  const sec = mins === 0 ? null : mins * 60;
  return { valid: true, value: sec, durationSec: sec, error: '' };
}

/**
 * 三向自動換算：開始時間 (startMs) ↔ 結束時間 (endMs) ↔ 用時分鐘 (durationMin)
 */
export function resolveTimeSpanLinkage({
  changedField,
  anchor = 'end',
  startMs = null,
  endMs = null,
  durationMin = null,
  maxDurationMin = LIMITS.maxDurationMin,
  allowInferDuration = true
} = {}) {
  const cap = maxDurationMin || LIMITS.maxDurationMin;
  let s = Number.isFinite(Number(startMs)) && Number(startMs) > 0 ? Number(startMs) : null;
  let e = Number.isFinite(Number(endMs)) && Number(endMs) > 0 ? Number(endMs) : null;
  let d = durationMin != null && Number.isFinite(Number(durationMin)) && Number(durationMin) > 0
    ? Math.round(Number(durationMin))
    : null;
  let nextAnchor = anchor === 'start' ? 'start' : 'end';

  if (changedField === 'start') {
    nextAnchor = 'start';
    if (s != null && d != null && d >= 1 && d <= cap) {
      e = s + d * 60000;
    } else if (allowInferDuration && s != null && e != null && e > s) {
      const diff = Math.round((e - s) / 60000);
      if (diff >= 1 && diff <= cap) d = diff;
    }
  } else if (changedField === 'end') {
    nextAnchor = 'end';
    if (s != null && e != null) {
      if (e > s) {
        const diff = Math.round((e - s) / 60000);
        if (allowInferDuration && diff >= 1 && diff <= cap) {
          d = diff;
        } else if (d != null && d >= 1 && d <= cap) {
          s = e - d * 60000;
        }
      } else if (d != null && d >= 1 && d <= cap) {
        s = e - d * 60000;
      }
    } else if (e != null && d != null && d >= 1 && d <= cap) {
      s = e - d * 60000;
    }
  } else if (changedField === 'duration') {
    if (d == null) {
      return { startMs: null, endMs: e, durationMin: null, anchor: nextAnchor };
    }
    if (d >= 1 && d <= cap) {
      if (nextAnchor === 'start' && s != null) {
        e = s + d * 60000;
      } else if (e != null) {
        s = e - d * 60000;
      }
    }
  }

  return { startMs: s, endMs: e, durationMin: d, anchor: nextAnchor };
}

export function classifySleepKind(startMs) {
  const d = new Date(startMs);
  if (Number.isNaN(d.getTime())) return 'nap';
  const h = d.getHours();
  return (h >= 19 || h < 7) ? 'night' : 'nap';
}

/* ==========================================================================
   4. Record & Growth Normalization + Growth -> Timeline/History Bridge
   ========================================================================== */

function parseOptionalPositiveNum(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * @param {any} raw
 * @returns {BabyRecord|null}
 */
export function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const category = hasKey(CATEGORIES, raw.category) ? raw.category : 'feed';
  let timestamp = parseOptionalPositiveNum(raw.timestamp);
  if (timestamp === null) {
    timestamp = parseOptionalPositiveNum(raw.endTime) || parseOptionalPositiveNum(raw.ts) || parseOptionalPositiveNum(raw.createdAt);
  }
  if (timestamp === null) return null;

  const id = typeof raw.id === 'string' && raw.id.trim().length > 0
    ? raw.id.trim().slice(0, LIMITS.maxIdLen)
    : generateId('bt');
  const createdAt = parseOptionalPositiveNum(raw.createdAt) || timestamp;
  const updatedAt = parseOptionalPositiveNum(raw.updatedAt) || createdAt;
  const deletedAt = parseOptionalPositiveNum(raw.deletedAt);

  const base = {
    id,
    version: DATA_VERSION,
    category,
    timestamp,
    note: sanitizeNote(raw.note),
    createdAt,
    updatedAt,
    deletedAt
  };

  if (category === 'feed') {
    const feedMode = raw.feedMode === 'breast' || raw.milkType === 'direct' ? 'breast' : 'bottle';
    const breastSide = feedMode === 'breast'
      ? (hasKey(BREAST_SIDES, raw.breastSide) ? raw.breastSide : 'left')
      : null;
    let rawMl = raw.amountMl;
    if (rawMl === undefined) rawMl = raw.ml;
    if (rawMl === undefined) rawMl = raw.amount;
    const milkType = feedMode === 'breast'
      ? 'direct'
      : (hasKey(MILK_TYPES, raw.milkType) ? raw.milkType : (hasKey(MILK_TYPES, raw.type) ? raw.type : 'formula'));

    let amountMl = 0;
    if (feedMode === 'breast') {
      // Direct breastfeeding strictly constrained to 0 ml
      amountMl = 0;
    } else if (typeof rawMl === 'number' && Number.isFinite(rawMl)) {
      const rounded = Math.round(rawMl);
      if (rounded < LIMITS.minMl || rounded > LIMITS.maxMl) return null;
      amountMl = rounded;
    } else {
      const chk = validateAmount(rawMl, milkType);
      if (!chk.valid) return null;
      amountMl = chk.amountMl;
    }

    let startTime = parseOptionalPositiveNum(raw.startTime);
    let endTime = parseOptionalPositiveNum(raw.endTime);
    let durationSec = parseOptionalPositiveNum(raw.durationSec);
    if (startTime !== null && endTime !== null && endTime >= startTime) {
      durationSec = Math.min(LIMITS.maxFeedDurationMin * 60, Math.round((endTime - startTime) / 1000));
    } else if (durationSec !== null) {
      durationSec = Math.min(LIMITS.maxFeedDurationMin * 60, Math.round(durationSec));
      if (endTime === null) endTime = timestamp;
      if (startTime === null) startTime = endTime - durationSec * 1000;
    } else {
      startTime = null;
      endTime = null;
      durationSec = null;
    }

    base.feedMode = feedMode;
    base.breastSide = breastSide;
    base.amountMl = amountMl;
    base.milkType = milkType;
    base.startTime = startTime;
    base.endTime = endTime;
    base.durationSec = durationSec;
    return base;
  }

  if (category === 'sleep') {
    let startTime = parseOptionalPositiveNum(raw.startTime);
    let endTime = parseOptionalPositiveNum(raw.endTime) || timestamp;
    let durationSec = parseOptionalPositiveNum(raw.durationSec);
    if (startTime === null && durationSec !== null) {
      startTime = endTime - Math.round(durationSec) * 1000;
    }
    if (startTime === null || endTime < startTime) return null;
    durationSec = Math.max(1, Math.round((endTime - startTime) / 1000));
    if (durationSec > LIMITS.maxDurationMin * 60) return null;

    base.startTime = startTime;
    base.endTime = endTime;
    base.timestamp = endTime;
    base.durationSec = durationSec;
    base.sleepKind = raw.sleepKind === 'night' || raw.sleepKind === 'nap'
      ? raw.sleepKind
      : classifySleepKind(startTime);
    return base;
  }

  if (category === 'diaper') {
    const diaperType = hasKey(DIAPER_TYPES, raw.diaperType) ? raw.diaperType : 'wet';
    const hasUrine = diaperType === 'wet' || diaperType === 'both';
    const hasPoop = diaperType === 'dirty' || diaperType === 'both';
    const urineColor = hasUrine ? (hasKey(URINE_COLORS, raw.urineColor) ? raw.urineColor : 'pale_yellow') : null;
    const poopColor = hasPoop ? (hasKey(POOP_COLORS, raw.poopColor) ? raw.poopColor : 'yellow') : null;
    base.diaperType = diaperType;
    base.urineColor = urineColor;
    base.poopColor = poopColor;
    if (typeof raw.photoId === 'string' && raw.photoId.trim()) base.photoId = sanitizeText(raw.photoId, LIMITS.maxIdLen);
    return base;
  }

  if (category === 'health') {
    const parseMetric = (val, minV, maxV) => {
      if (val === '' || val === null || val === undefined) return null;
      const num = Number(val);
      if (!Number.isFinite(num) || num < minV || num > maxV) return null;
      return Math.round(num * 100) / 100;
    };
    const safeTemp = parseMetric(raw.tempC, LIMITS.tempMin, LIMITS.tempMax);
    const safeWeight = parseMetric(raw.weightKg, LIMITS.weightMin, LIMITS.weightMax);
    const safeHeight = parseMetric(raw.heightCm, LIMITS.heightMin, LIMITS.heightMax);
    const safeHead = parseMetric(raw.headCm, LIMITS.headMin, LIMITS.headMax);

    if (safeTemp === null && safeWeight === null && safeHeight === null && safeHead === null) return null;
    base.tempC = safeTemp;
    base.weightKg = safeWeight;
    base.heightCm = safeHeight;
    base.headCm = safeHead;
    return base;
  }

  if (category === 'more' && raw.subType === 'note_entry') {
    base.note = sanitizeText(raw.note, LIMITS.maxLongNoteLen);
  }
  const subType = sanitizeText(raw.subType || 'custom', 40) || 'custom';
  const builtin = BUILTIN_MORE_TYPES.find((t) => t.id === subType);
  base.subType = subType;
  base.subLabel = sanitizeText(raw.subLabel || (builtin ? builtin.label : '自定義'), 24) || '更多';
  base.subEmoji = sanitizeText(raw.subEmoji || (builtin ? builtin.emoji : '⭐'), 6) || '⭐';
  base.detailText = sanitizeText(raw.detailText || '', LIMITS.maxDetailLen);
  if (typeof raw.growthId === 'string' && raw.growthId.trim()) {
    base.growthId = sanitizeText(raw.growthId, LIMITS.maxIdLen);
  }
  if (raw.amountMl !== '' && raw.amountMl != null && Number.isFinite(Number(raw.amountMl)) && Number(raw.amountMl) >= 0) {
    base.amountMl = Math.min(LIMITS.maxPumpTotalMl, Math.round(Number(raw.amountMl)));
  }
  if (raw.leftMl !== '' && raw.leftMl != null && Number.isFinite(Number(raw.leftMl))) {
    base.leftMl = Math.min(LIMITS.maxPumpSideMl, Math.max(0, Math.round(Number(raw.leftMl))));
  }
  if (raw.rightMl !== '' && raw.rightMl != null && Number.isFinite(Number(raw.rightMl))) {
    base.rightMl = Math.min(LIMITS.maxPumpSideMl, Math.max(0, Math.round(Number(raw.rightMl))));
  }
  if (raw.pumpSide === 'left' || raw.pumpSide === 'right' || raw.pumpSide === 'both') {
    base.pumpSide = raw.pumpSide;
  }
  const hasMoreStart = raw.startTime !== '' && raw.startTime != null && Number.isFinite(Number(raw.startTime));
  const hasMoreEnd = raw.endTime !== '' && raw.endTime != null && Number.isFinite(Number(raw.endTime));
  if (hasMoreStart && hasMoreEnd) {
    const s = Math.floor(Number(raw.startTime));
    const e = Math.floor(Number(raw.endTime));
    const maxSpanMs = LIMITS.maxDurationMin * 60 * 1000;
    if (e > s && (e - s) <= maxSpanMs) {
      base.startTime = s;
      base.endTime = e;
      base.durationSec = Math.round((e - s) / 1000);
    }
  } else if (raw.durationSec !== '' && raw.durationSec != null && Number.isFinite(Number(raw.durationSec))) {
    const ds = Math.round(Number(raw.durationSec));
    if (ds > 0 && ds <= LIMITS.maxDurationMin * 60) {
      base.durationSec = ds;
    }
  }
  if (subType === 'doctor' && Array.isArray(raw.doctorQuestions)) {
    base.doctorQuestions = normalizeDoctorQuestions(raw.doctorQuestions);
  }
  return base;
}

/**
 * 覆診「想問醫生嘅問題」清單正規化（每單預約獨立保存並經 Records 自動雲端同步）
 * @param {any} rawList
 */
export function normalizeDoctorQuestions(rawList) {
  if (!Array.isArray(rawList)) return [];
  const cap = LIMITS.maxDoctorQuestions || 30;
  const qLen = LIMITS.maxDoctorQuestionLen || 120;
  const aLen = LIMITS.maxDoctorAnswerLen || 300;
  const seenIds = new Set();
  const out = [];
  for (let i = 0; i < rawList.length && out.length < cap; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const question = sanitizeText(item.question || '', qLen);
    if (!question) continue;
    let id = typeof item.id === 'string' && item.id.trim()
      ? sanitizeText(item.id, LIMITS.maxIdLen)
      : generateId('dq');
    if (!id || seenIds.has(id)) id = generateId('dq');
    seenIds.add(id);
    const createdAt = parseOptionalPositiveNum(item.createdAt) || Date.now();
    const updatedAt = parseOptionalPositiveNum(item.updatedAt) || createdAt;
    out.push({
      id,
      question,
      checked: Boolean(item.checked),
      answer: sanitizeText(item.answer || '', aLen),
      createdAt,
      updatedAt
    });
  }
  return out;
}

/**
 * 泵奶欄位統一驗證與組裝（供「快記」與「補錄／編輯」共用）
 * @param {{pumpSide?:string, leftMl?:string|number, rightMl?:string|number, pumpMin?:string|number, endTs?:number}} input
 */
export function buildPumpRecordFields(input = {}) {
  const side = (input.pumpSide === 'left' || input.pumpSide === 'right' || input.pumpSide === 'both')
    ? input.pumpSide
    : 'both';
  const rawL = side === 'right' ? 0 : (Number.parseInt(String(input.leftMl ?? '0'), 10) || 0);
  const rawR = side === 'left' ? 0 : (Number.parseInt(String(input.rightMl ?? '0'), 10) || 0);
  if (rawL < 0 || rawR < 0 || rawL > LIMITS.maxPumpSideMl || rawR > LIMITS.maxPumpSideMl) {
    return { valid: false, error: '單邊泵奶量須介乎 0 至 ' + LIMITS.maxPumpSideMl + ' ml', fields: null };
  }
  const rawMinStr = String(input.pumpMin ?? '').trim();
  let mins = 0;
  if (rawMinStr !== '') {
    if (!/^\d+$/.test(rawMinStr)) {
      return { valid: false, error: '泵奶時間請輸入整數分鐘（1–180）', fields: null };
    }
    mins = Number.parseInt(rawMinStr, 10);
    if (mins < 1 || mins > 180) {
      return { valid: false, error: '泵奶時間須介乎 1 至 180 分鐘', fields: null };
    }
  }
  const fields = {
    pumpSide: side,
    leftMl: rawL,
    rightMl: rawR,
    amountMl: rawL + rawR
  };
  const endTs = Number.isFinite(Number(input.endTs)) ? Math.floor(Number(input.endTs)) : Date.now();
  if (mins > 0) {
    fields.startTime = endTs - mins * 60000;
    fields.endTime = endTs;
    fields.durationSec = mins * 60;
  }
  const minTag = mins > 0 ? (' ' + mins + '分鐘') : '';
  if (side === 'left') {
    fields.detailText = '左邊' + minTag + ' · ' + rawL + 'ml';
  } else if (side === 'right') {
    fields.detailText = '右邊' + minTag + ' · ' + rawR + 'ml';
  } else {
    fields.detailText = '雙邊' + minTag + ' · 共 ' + (rawL + rawR) + 'ml (左' + rawL + '/右' + rawR + ')';
  }
  return { valid: true, error: '', fields };
}

/**
 * 從既有（含舊版只寫喺 detailText）嘅泵奶記錄還原編輯欄位初值
 * @param {any} record
 */
export function extractPumpDraftFromRecord(record) {
  if (!record || record.subType !== 'pump') {
    return { pumpSide: 'both', leftMl: '', rightMl: '', pumpMin: '' };
  }
  const detail = String(record.detailText || '');
  let pumpSide = (record.pumpSide === 'left' || record.pumpSide === 'right' || record.pumpSide === 'both')
    ? record.pumpSide
    : '';
  if (!pumpSide) {
    if (detail.startsWith('左邊')) pumpSide = 'left';
    else if (detail.startsWith('右邊')) pumpSide = 'right';
    else pumpSide = 'both';
  }

  let leftMl = record.leftMl != null ? String(record.leftMl) : '';
  let rightMl = record.rightMl != null ? String(record.rightMl) : '';
  if (leftMl === '' && rightMl === '' && detail) {
    const bothM = /左\s*(\d+)\s*\/\s*右\s*(\d+)/.exec(detail);
    if (bothM) {
      leftMl = bothM[1];
      rightMl = bothM[2];
    } else {
      const singleM = /(\d+)\s*ml/i.exec(detail);
      if (singleM) {
        if (pumpSide === 'left') leftMl = singleM[1];
        else if (pumpSide === 'right') rightMl = singleM[1];
      }
    }
  }

  let pumpMin = '';
  if (Number.isFinite(Number(record.durationSec)) && Number(record.durationSec) > 0) {
    pumpMin = String(Math.round(Number(record.durationSec) / 60));
  } else if (detail) {
    const minM = /(\d+)\s*分鐘/.exec(detail);
    if (minM) pumpMin = minM[1];
  }

  return { pumpSide, leftMl, rightMl, pumpMin };
}

/**
 * 成長項目標準化：要求明確合法 kind；僅對含 foodName 嘅舊版加固資料保留兼容，其餘無效物件一律回傳 null
 * @param {any} raw
 * @returns {GrowthItem|null}
 */
export function normalizeGrowthItem(raw) {
  if (!raw || typeof raw !== 'object') return null;

  let kind = '';
  if (raw.kind === 'vaccine' || raw.kind === 'milestone' || raw.kind === 'solid') {
    kind = raw.kind;
  } else if (typeof raw.foodName === 'string' && raw.foodName.trim().length > 0) {
    // Backward-compatible conversion for legacy v0.9 solid food rows missing explicit `kind`
    kind = 'solid';
  } else {
    return null;
  }

  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim().slice(0, LIMITS.maxIdLen)
    : generateId('gr');
  const updatedAt = parseOptionalPositiveNum(raw.updatedAt) || Date.now();
  const deletedAt = parseOptionalPositiveNum(raw.deletedAt);

  let locationCoords = null;
  if (raw.locationCoords && typeof raw.locationCoords === 'object') {
    const lat = Number(raw.locationCoords.lat);
    const lng = Number(raw.locationCoords.lng);
    if (
      raw.locationCoords.lat != null &&
      raw.locationCoords.lng != null &&
      raw.locationCoords.lat !== '' &&
      raw.locationCoords.lng !== '' &&
      Number.isFinite(lat) && Number.isFinite(lng) &&
      lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
    ) {
      locationCoords = {
        lat: Math.round(lat * 1000000) / 1000000,
        lng: Math.round(lng * 1000000) / 1000000
      };
    }
  }

  const rawTrial = raw.trialDays === '' || raw.trialDays == null ? NaN : Number(raw.trialDays);
  const trialDays = kind === 'solid' && Number.isFinite(rawTrial)
    ? Math.max(LIMITS.minTrialDays, Math.min(LIMITS.maxTrialDays, Math.round(rawTrial)))
    : 1;

  return {
    id,
    kind,
    stage: sanitizeText(raw.stage || '', 24),
    title: sanitizeText(raw.title || raw.foodName || '', LIMITS.maxDetailLen),
    foodName: kind === 'solid' ? sanitizeText(raw.foodName || raw.title || '', 40) : '',
    texture: kind === 'solid' ? sanitizeText(raw.texture || '', 30) : '',
    allergen: kind === 'solid' ? sanitizeText(raw.allergen || '', 30) : '',
    trialDays,
    status: sanitizeText(raw.status || '', 24),
    reaction: kind === 'solid' ? (hasKey(SOLID_REACTIONS, raw.reaction) ? raw.reaction : 'safe') : '',
    date: typeof raw.date === 'string' && parseLocalDateKey(raw.date) ? raw.date : '',
    time: typeof raw.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time) ? raw.time : '',
    location: kind === 'vaccine' ? sanitizeText(raw.location || '', LIMITS.maxDetailLen) : '',
    locationCoords: kind === 'vaccine' ? locationCoords : null,
    reaction48h: kind === 'vaccine' ? sanitizeText(raw.reaction48h || '', 160) : '',
    vaccinatedAt: kind === 'vaccine' ? parseOptionalPositiveNum(raw.vaccinatedAt) : null,
    done: Boolean(raw.done || raw.status === 'done'),
    isCustom: Boolean(raw.isCustom),
    note: sanitizeText(raw.note || '', 160),
    updatedAt,
    deletedAt
  };
}

export function buildLinkedRecordFromGrowth(growthItem, existingRecord, nowMs) {
  const clean = normalizeGrowthItem(growthItem);
  if (!clean) return null;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const linkedId = 'gr_rec_' + clean.id;

  const isRemoved = Boolean(clean.deletedAt) || ((clean.kind === 'vaccine' || clean.kind === 'milestone') && !clean.done);
  if (isRemoved) {
    if (!existingRecord || existingRecord.deletedAt) return null;
    return normalizeRecord({
      ...existingRecord,
      id: linkedId,
      growthId: clean.id,
      deletedAt: now,
      updatedAt: now
    });
  }

  const targetDate = clean.date || toLocalDateKey(now);
  let ts = now;
  if (clean.date && clean.time) {
    const dp = clean.date.split('-').map(Number);
    const tp = clean.time.split(':').map(Number);
    const combined = new Date(dp[0], dp[1] - 1, dp[2], tp[0], tp[1], 0, 0).getTime();
    if (Number.isFinite(combined)) ts = combined;
  } else if (existingRecord && Number.isFinite(existingRecord.timestamp) && toLocalDateKey(existingRecord.timestamp) === targetDate) {
    ts = existingRecord.timestamp;
  } else if (clean.kind === 'vaccine' && clean.vaccinatedAt && toLocalDateKey(clean.vaccinatedAt) === targetDate) {
    ts = clean.vaccinatedAt;
  } else if (targetDate === toLocalDateKey(now)) {
    ts = now;
  } else {
    const parsedDay = parseLocalDateKey(targetDate);
    ts = parsedDay ? parsedDay.getTime() : now;
  }

  let subType = 'solid';
  let subLabel = '加固/副食品';
  let subEmoji = '🥣';
  let detailText = '';
  let mergedNote = clean.note || '';

  if (clean.kind === 'vaccine') {
    subType = 'vaccine';
    subLabel = '打針';
    subEmoji = '💉';
    detailText = (clean.title || '疫苗接種') + (clean.location ? ' @ ' + clean.location : '');
    const noteParts = [
      clean.reaction48h ? ('48H反應：' + clean.reaction48h) : '',
      clean.note || ''
    ].filter(Boolean);
    mergedNote = noteParts.join(' · ');
  } else if (clean.kind === 'milestone') {
    subType = 'milestone';
    subLabel = '發展里程碑';
    subEmoji = '🌟';
    detailText = (clean.stage ? clean.stage + ' · ' : '') + (clean.title || '發展里程碑');
  } else {
    subType = 'solid';
    subLabel = '加固/副食品';
    subEmoji = '🥣';
    const rLabel = SOLID_REACTIONS[clean.reaction] || '安全無敏';
    const extras = [clean.texture, clean.allergen ? '致敏原:' + clean.allergen : '', clean.trialDays > 1 ? ('第' + clean.trialDays + '日') : ''].filter(Boolean);
    detailText = (clean.foodName || clean.title || '試食') + '（' + rLabel + '）' + (extras.length ? ' · ' + extras.join(' / ') : '');
  }

  return normalizeRecord({
    id: linkedId,
    growthId: clean.id,
    category: 'more',
    subType,
    subLabel,
    subEmoji,
    detailText: sanitizeText(detailText, LIMITS.maxDetailLen),
    note: mergedNote,
    timestamp: ts,
    createdAt: existingRecord ? existingRecord.createdAt : now,
    updatedAt: now,
    deletedAt: null
  });
}

/**
 * 當用戶喺時間線／過往清單直接編輯由成長檔案連動生成嘅記錄時，安全反向提取欄位寫回 GrowthItem
 * 避免疫苗「48H反應：…」前綴於多次往返儲存後重複疊加
 */
export function applyLinkedRecordEditToGrowth(growthItem, record) {
  const cleanG = normalizeGrowthItem(growthItem);
  const cleanR = normalizeRecord(record);
  if (!cleanG || !cleanR) return null;

  const date = toLocalDateKey(cleanR.timestamp);
  const time = formatTimeHM(cleanR.timestamp);
  const rawNote = cleanR.note || '';

  if (cleanG.kind === 'vaccine') {
    const prefix = '48H反應：';
    let reaction48h = '';
    let pureNote = rawNote;
    if (rawNote.startsWith(prefix)) {
      const rest = rawNote.slice(prefix.length);
      const sepIdx = rest.indexOf(' · ');
      if (sepIdx >= 0) {
        reaction48h = rest.slice(0, sepIdx).trim();
        pureNote = rest.slice(sepIdx + 3).trim();
      } else {
        reaction48h = rest.trim();
        pureNote = '';
      }
    }
    return normalizeGrowthItem({
      ...cleanG,
      date,
      time,
      vaccinatedAt: cleanR.timestamp,
      reaction48h,
      note: pureNote,
      updatedAt: cleanR.updatedAt
    });
  }

  return normalizeGrowthItem({
    ...cleanG,
    date,
    time,
    note: rawNote,
    updatedAt: cleanR.updatedAt
  });
}

/**
 * 當用戶喺過往清單刪除由成長檔案連動生成嘅記錄時，同步軟刪除或取消對應 GrowthItem 完成標記
 */
export function applyLinkedRecordDeleteToGrowth(growthItem, nowMs) {
  const cleanG = normalizeGrowthItem(growthItem);
  if (!cleanG || cleanG.deletedAt) return null;
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();

  if (cleanG.kind === 'solid' || cleanG.isCustom) {
    return normalizeGrowthItem({
      ...cleanG,
      deletedAt: t,
      updatedAt: t
    });
  }

  if (!cleanG.done) return null;
  return normalizeGrowthItem({
    ...cleanG,
    done: false,
    status: 'pending',
    date: '',
    time: '',
    vaccinatedAt: null,
    updatedAt: t,
    deletedAt: null
  });
}

export function getRecentVaccine48hAlerts(growthItems, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const windowMs = 48 * 3600 * 1000;
  const alerts = [];
  const list = Array.isArray(growthItems) ? growthItems : [];

  for (let i = 0; i < list.length; i += 1) {
    const it = list[i];
    if (!it || it.deletedAt || it.kind !== 'vaccine' || !it.done) continue;
    let vacTs = Number(it.vaccinatedAt) || 0;
    if (!vacTs && it.date) {
      const parsed = parseLocalDateKey(it.date);
      if (parsed) vacTs = parsed.getTime();
    }
    if (!vacTs) continue;
    const diff = now - vacTs;
    if (diff >= -12 * 3600 * 1000 && diff <= windowMs) {
      const hoursLeft = Math.max(1, Math.ceil((windowMs - Math.max(0, diff)) / 3600000));
      alerts.push({
        id: it.id,
        title: it.title,
        date: it.date,
        hoursLeft
      });
    }
  }
  return alerts;
}

const activeRecordsCache = new WeakMap();

export function getActiveRecords(records) {
  if (!Array.isArray(records)) return [];
  const len = records.length;
  const first = len > 0 ? records[0] : undefined;
  const last = len > 0 ? records[len - 1] : undefined;
  const cached = activeRecordsCache.get(records);
  if (cached && cached.len === len && cached.first === first && cached.last === last) {
    return cached.value;
  }
  const active = records.filter((r) => r && !r.deletedAt);
  activeRecordsCache.set(records, { len, first, last, value: active });
  return active;
}

export function isCleanStoredRecord(r) {
  return Boolean(
    r &&
    typeof r === 'object' &&
    r.version === DATA_VERSION &&
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    hasKey(CATEGORIES, r.category) &&
    Number.isFinite(r.timestamp) &&
    r.timestamp > 0 &&
    Number.isFinite(r.updatedAt) &&
    r.updatedAt > 0
  );
}

export function sortRecordsDesc(records) {
  return (Array.isArray(records) ? records : []).slice().sort((a, b) => {
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}

export function sortRecordsAsc(records) {
  return (Array.isArray(records) ? records : []).slice().sort((a, b) => {
    const aTime = a.category === 'sleep' && a.startTime ? a.startTime : a.timestamp;
    const bTime = b.category === 'sleep' && b.startTime ? b.startTime : b.timestamp;
    if (aTime !== bTime) return aTime - bTime;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

/* ==========================================================================
   5. Soft-Delete, Merge, Envelope Validation, Archive & Purge
   ========================================================================== */

export function validateStoreEnvelope(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, records: [], droppedCount: 0, version: 0 };
  }
  let rawList = null;
  let version = DATA_VERSION;
  if (Array.isArray(parsed)) {
    rawList = parsed;
    version = 0;
  } else if (Array.isArray(parsed.records)) {
    rawList = parsed.records;
    version = Number.isFinite(Number(parsed.version)) ? Number(parsed.version) : DATA_VERSION;
  } else {
    return { valid: false, records: [], droppedCount: 0, version: 0 };
  }

  const seen = new Set();
  const validRecords = [];
  let droppedCount = 0;
  for (let i = 0; i < rawList.length; i += 1) {
    const normalized = normalizeRecord(rawList[i]);
    if (!normalized) {
      droppedCount += 1;
      continue;
    }
    if (seen.has(normalized.id)) normalized.id = generateId('bt');
    seen.add(normalized.id);
    validRecords.push(normalized);
  }

  return {
    valid: true,
    version,
    updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : Date.now(),
    records: sortRecordsDesc(validRecords),
    droppedCount
  };
}

export function softDeleteRecord(records, recordId, nowMs) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  let target = null;
  const next = (Array.isArray(records) ? records : []).map((r) => {
    if (r.id === recordId) {
      target = { ...r, deletedAt: t, updatedAt: t };
      return target;
    }
    return r;
  });
  return { records: next, deleted: target };
}

export function restoreSoftDeletedRecord(records, recordId, nowMs) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  return (Array.isArray(records) ? records : []).map((r) => (
    r.id === recordId ? { ...r, deletedAt: null, updatedAt: t } : r
  ));
}

export function mergeRecordsById(existing, incoming) {
  const map = new Map();
  const exList = Array.isArray(existing) ? existing : [];
  const inList = Array.isArray(incoming) ? incoming : [];

  for (let i = 0; i < exList.length; i += 1) {
    const rec = normalizeRecord(exList[i]);
    if (rec) map.set(rec.id, rec);
  }

  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (let i = 0; i < inList.length; i += 1) {
    const rec = normalizeRecord(inList[i]);
    if (!rec) {
      skipped += 1;
      continue;
    }
    const prev = map.get(rec.id);
    if (!prev) {
      map.set(rec.id, rec);
      if (!rec.deletedAt) added += 1;
    } else if (rec.updatedAt > prev.updatedAt) {
      map.set(rec.id, rec);
      updated += 1;
    } else {
      skipped += 1;
    }
  }

  return {
    records: sortRecordsDesc(Array.from(map.values())),
    added,
    updated,
    skipped
  };
}

export function mergeByIdLww(existing, incoming, normalizeFn) {
  const map = new Map();
  const norm = typeof normalizeFn === 'function' ? normalizeFn : (x) => x;
  const a = Array.isArray(existing) ? existing : [];
  const b = Array.isArray(incoming) ? incoming : [];
  for (let i = 0; i < a.length + b.length; i += 1) {
    const raw = i < a.length ? a[i] : b[i - a.length];
    const it = norm(raw);
    if (!it || !it.id) continue;
    const prev = map.get(it.id);
    if (!prev || (Number(it.updatedAt) || 0) > (Number(prev.updatedAt) || 0)) {
      map.set(it.id, it);
    }
  }
  return Array.from(map.values());
}

export function captureScrollPos(rootEl) {
  if (!rootEl) return 0;
  const scroller = rootEl.querySelector('.panel-scroll-body');
  return scroller ? scroller.scrollTop : 0;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function svgEl(tag, attrs, children) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs && typeof attrs === 'object') {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (attrs[k] !== undefined && attrs[k] !== null) {
        node.setAttribute(k, String(attrs[k]));
      }
    }
  }
  if (children !== undefined && children !== null) {
    const list = Array.isArray(children) ? children : [children];
    for (let i = 0; i < list.length; i += 1) {
      const c = list[i];
      if (c === undefined || c === null || c === false) continue;
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    }
  }
  return node;
}

export function mergeGrowthItems(existing, incoming) {
  return mergeByIdLww(existing, incoming, normalizeGrowthItem);
}

export function pruneRecordsForArchive(allRecords, cutoffMs) {
  const list = Array.isArray(allRecords) ? allRecords : [];
  const cut = Number.isFinite(Number(cutoffMs)) ? Number(cutoffMs) : 0;
  const kept = [];
  let removedOldCount = 0;
  let removedDeletedCount = 0;

  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    if (!r) continue;
    if (r.deletedAt) {
      removedDeletedCount += 1;
      continue;
    }
    const refTs = Number(r.endTime || r.timestamp) || 0;
    if (cut > 0 && refTs < cut) {
      removedOldCount += 1;
      continue;
    }
    kept.push(r);
  }

  return {
    kept: sortRecordsDesc(kept),
    removedOldCount,
    removedDeletedCount,
    totalRemoved: removedOldCount + removedDeletedCount
  };
}

export function applyRemotePurgeMeta(allRecords, purgeMeta) {
  if (!purgeMeta || typeof purgeMeta !== 'object') return Array.isArray(allRecords) ? allRecords : [];
  const purgedAt = Number(purgeMeta.purgedAt) || 0;
  const cutoffMs = Number(purgeMeta.cutoffMs) || 0;
  if (purgedAt <= 0) return Array.isArray(allRecords) ? allRecords : [];

  return (Array.isArray(allRecords) ? allRecords : []).filter((r) => {
    if (!r) return false;
    const upd = Number(r.updatedAt) || 0;
    if (r.deletedAt && upd <= purgedAt) return false;
    const refTs = Number(r.endTime || r.timestamp) || 0;
    if (!r.deletedAt && cutoffMs > 0 && refTs < cutoffMs && upd <= purgedAt) return false;
    return true;
  });
}

/* ==========================================================================
   6. Timers, Custom Types & Handover Note Engines
   ========================================================================== */

export function createIdleTimer(updatedAt) {
  return { status: 'idle', startTime: null, endTime: null, updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0 };
}

export function sanitizeTimerState(raw) {
  if (!raw || typeof raw !== 'object') return createIdleTimer(0);
  const startTime = Number(raw.startTime);
  const endTime = Number(raw.endTime);
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0;

  if (raw.status === 'running' && Number.isFinite(startTime) && startTime > 0) {
    return { status: 'running', startTime, endTime: null, updatedAt: updatedAt || startTime };
  }
  if (raw.status === 'stopped' && Number.isFinite(startTime) && startTime > 0 && Number.isFinite(endTime) && endTime >= startTime) {
    return { status: 'stopped', startTime, endTime, updatedAt: updatedAt || endTime };
  }
  return createIdleTimer(updatedAt);
}

export function createDefaultTimers() {
  return { feed: createIdleTimer(0), sleep: createIdleTimer(0) };
}

export function sanitizeTimersBundle(raw) {
  if (!raw || typeof raw !== 'object') return createDefaultTimers();
  return {
    feed: sanitizeTimerState(raw.feed),
    sleep: sanitizeTimerState(raw.sleep)
  };
}

export function startTimer(nowMs) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  return { status: 'running', startTime: t, endTime: null, updatedAt: t };
}

export function stopTimer(state, nowMs) {
  const clean = sanitizeTimerState(state);
  if (clean.status !== 'running') return clean;
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeEnd = Math.max(clean.startTime, t);
  return { status: 'stopped', startTime: clean.startTime, endTime: safeEnd, updatedAt: safeEnd };
}

export function resetTimer(nowMs) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  return createIdleTimer(t);
}

export function getTimerElapsedMs(state, nowMs) {
  const clean = sanitizeTimerState(state);
  if (clean.status === 'idle') return 0;
  if (clean.status === 'running') {
    const t = Number.isFinite(nowMs) ? nowMs : Date.now();
    return Math.max(0, t - clean.startTime);
  }
  return Math.max(0, clean.endTime - clean.startTime);
}

export function canStartTimer(timers, targetKind) {
  const bundle = sanitizeTimersBundle(timers);
  if (targetKind === 'feed' && bundle.sleep.status === 'running') {
    return {
      allowed: false,
      conflictKind: 'sleep',
      message: 'BB 目前瞓緊覺（' + formatTimeHM(bundle.sleep.startTime) + ' 開始），請先按「起身結束」先開始餵奶計時'
    };
  }
  if (targetKind === 'sleep' && bundle.feed.status === 'running') {
    return {
      allowed: false,
      conflictKind: 'feed',
      message: '目前正進行餵奶計時（' + formatTimeHM(bundle.feed.startTime) + ' 開始），請先完成餵奶先開始瞓覺'
    };
  }
  return { allowed: true, conflictKind: null, message: '' };
}

export function resolveDualRunningTimers(bundle, nowMs) {
  const clean = sanitizeTimersBundle(bundle);
  if (clean.feed.status === 'running' && clean.sleep.status === 'running') {
    const t = Number.isFinite(nowMs) ? nowMs : Date.now();
    if (clean.feed.startTime <= clean.sleep.startTime) {
      return {
        feed: clean.feed,
        sleep: createIdleTimer(Math.max(t, clean.sleep.updatedAt + 1)),
        conflictResolved: true,
        conflictMessage: '偵測到同時餵奶及瞓覺衝突：已保留較早開始嘅餵奶計時，自動取消瞓覺計時'
      };
    }
    return {
      feed: createIdleTimer(Math.max(t, clean.feed.updatedAt + 1)),
      sleep: clean.sleep,
      conflictResolved: true,
      conflictMessage: '偵測到同時餵奶及瞓覺衝突：已保留較早開始嘅瞓覺計時，自動取消餵奶計時'
    };
  }
  return {
    feed: clean.feed,
    sleep: clean.sleep,
    conflictResolved: false,
    conflictMessage: ''
  };
}

export function mergeTimers(localTimers, remoteTimers) {
  const loc = sanitizeTimersBundle(localTimers);
  const rem = sanitizeTimersBundle(remoteTimers);
  const merged = {
    feed: rem.feed.updatedAt > loc.feed.updatedAt ? rem.feed : loc.feed,
    sleep: rem.sleep.updatedAt > loc.sleep.updatedAt ? rem.sleep : loc.sleep
  };
  return resolveDualRunningTimers(merged, Date.now());
}

export function normalizeCustomType(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const label = sanitizeText(raw.label, 16);
  if (!label) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 40) : 'custom_' + generateId('c').slice(0, 8);
  return {
    id,
    label,
    emoji: sanitizeText(raw.emoji || '⭐', 4) || '⭐',
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
    deletedAt: parseOptionalPositiveNum(raw.deletedAt)
  };
}

export function mergeCustomTypes(localList, remoteList) {
  return mergeByIdLww(localList, remoteList, normalizeCustomType);
}

export function createEmptyHandover(updatedAt) {
  return {
    text: '',
    author: '',
    done: false,
    updatedAt: Number.isFinite(Number(updatedAt)) ? Number(updatedAt) : 0
  };
}

export function normalizeHandover(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyHandover(0);
  return {
    text: sanitizeText(raw.text || '', LIMITS.maxNoteLen),
    author: sanitizeText(raw.author || '', 24),
    done: Boolean(raw.done),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0
  };
}

export function mergeHandover(localH, remoteH) {
  const loc = normalizeHandover(localH);
  const rem = normalizeHandover(remoteH);
  return rem.updatedAt > loc.updatedAt ? rem : loc;
}