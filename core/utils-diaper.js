/* ==========================================================================
   BB成長記錄表 v1.4 — core/utils-diaper.js
   職責：輕量級尿片格價計算、逐項 ID 雲端合併與 Baseline Anchor 存貨自動扣減引擎
   （重型 OCR 識字與牌子字典獨立放於 core/diaper-ocr.js 按需載入，保持主頁啟動零負擔）
   ========================================================================== */

import { LIMITS } from './utils-constants.js';
import {
  generateId,
  sanitizeText,
  toLocalDateKey,
  parseLocalDateKey,
  shiftDateKey,
  mergeByIdLww
} from './utils-domain.js';

function safeNowMs(nowMs) {
  return (nowMs != null && nowMs !== '' && Number.isFinite(Number(nowMs))) ? Math.floor(Number(nowMs)) : Date.now();
}

export const DIAPER_SIZES = Object.freeze(['NB', 'S', 'M', 'L', 'XL', 'XXL']);

export const DIAPER_KINDS = Object.freeze({
  tape: '貼片',
  pant: '學習褲／褲仔'
});

export const DIAPER_BRAND_PRESETS = Object.freeze([
  'Merries 花王',
  'Pampers 幫寶適',
  'Huggies 好奇',
  'Moony',
  'Goo.N 大王',
  'MamyPoko',
  'Rascal + Friends',
  'Bambo Nature',
  '思詩樂'
]);

export const DIAPER_SOURCE_PRESETS = Object.freeze([
  'HKTVmall',
  '萬寧',
  '屈臣氏',
  '百佳',
  '惠康',
  'AEON',
  '一田',
  'Donki',
  '藥房',
  'Amazon JP',
  'BB展'
]);

/**
 * 嚴格驗證購物連結：只放行 http:// 或 https://，徹底攔截 javascript: / data: 等協定
 */
export function sanitizeExternalHttpUrl(rawUrl) {
  const cleaned = String(rawUrl || '').replace(/[\u0000-\u0020]+/g, '').trim();
  if (!cleaned) return '';
  const sliced = cleaned.slice(0, LIMITS.maxDiaperUrlLen || 500);
  try {
    const parsed = new URL(sliced);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.href;
  } catch (_) {
    return '';
  }
}

export function normalizeDiaperSize(rawSize) {
  const upper = String(rawSize || '').trim().toUpperCase();
  if (upper === '2XL') return 'XXL';
  if (upper === '0' || upper === 'NEWBORN') return 'NB';
  return DIAPER_SIZES.includes(upper) ? upper : 'M';
}

export function normalizeDiaperKind(rawKind) {
  return rawKind === 'pant' ? 'pant' : 'tape';
}

/**
 * 標準化單筆尿片格價項目（支援軟刪除墓碑 deletedAt）
 */
export function normalizeDiaperPriceItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? sanitizeText(raw.id, LIMITS.maxIdLen)
    : generateId('dp');
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0
    ? Math.floor(Number(raw.updatedAt))
    : Date.now();
  const deletedAt = Number.isFinite(Number(raw.deletedAt)) && Number(raw.deletedAt) > 0
    ? Math.floor(Number(raw.deletedAt))
    : null;

  const brand = sanitizeText(raw.brand || '', 36);
  if (!brand && !deletedAt) return null;

  const series = sanitizeText(raw.series || '', 32);
  const diaperKind = normalizeDiaperKind(raw.diaperKind);
  const size = normalizeDiaperSize(raw.size);

  const rawPrice = Number(raw.totalPrice);
  const totalPrice = Number.isFinite(rawPrice) && rawPrice > 0
    ? Math.min(LIMITS.maxDiaperPrice, Math.round(rawPrice * 100) / 100)
    : (deletedAt ? 0 : -1);
  if (totalPrice <= 0 && !deletedAt) return null;

  const rawPackCount = Math.round(Number(raw.packCount) || 1);
  const packCount = Math.min(LIMITS.maxDiaperPacks, Math.max(1, rawPackCount));

  const rawPpp = Math.round(Number(raw.piecesPerPack) || 0);
  const rawTotal = Math.round(Number(raw.totalPieces) || 0);

  let piecesPerPack = rawPpp > 0 ? Math.min(LIMITS.maxDiaperPieces, rawPpp) : 0;
  let totalPieces = rawTotal > 0 ? Math.min(LIMITS.maxDiaperPieces, rawTotal) : 0;

  if (piecesPerPack > 0 && rawTotal <= 0) {
    totalPieces = Math.min(LIMITS.maxDiaperPieces, piecesPerPack * packCount);
  } else if (piecesPerPack <= 0 && totalPieces > 0) {
    piecesPerPack = Math.max(1, Math.round(totalPieces / packCount));
  }

  if (totalPieces <= 0 && !deletedAt) return null;
  if (totalPieces <= 0) totalPieces = 1;
  if (piecesPerPack <= 0) piecesPerPack = totalPieces;

  const unitPrice = totalPrice > 0
    ? Math.round((totalPrice / totalPieces) * 1000) / 1000
    : 0;

  const sourceName = sanitizeText(raw.sourceName || '', 48);
  const sourceUrl = sanitizeExternalHttpUrl(raw.sourceUrl);
  const promoNote = sanitizeText(raw.promoNote || '', 80);
  const recordedDate = typeof raw.recordedDate === 'string' && parseLocalDateKey(raw.recordedDate)
    ? raw.recordedDate
    : toLocalDateKey(updatedAt);

  return {
    id,
    brand: brand || '已刪除',
    series,
    diaperKind,
    size,
    totalPrice: Math.max(0, totalPrice),
    piecesPerPack,
    packCount,
    totalPieces,
    unitPrice,
    sourceName,
    sourceUrl,
    promoNote,
    recordedDate,
    updatedAt,
    deletedAt
  };
}

/**
 * 驗證格價表單輸入並回傳友善香港廣東話錯誤訊息
 */
export function validateDiaperPriceInput(form) {
  const f = form && typeof form === 'object' ? form : {};
  const brand = sanitizeText(f.brand || '', 36);
  if (!brand) {
    return { valid: false, value: null, error: '請揀選或輸入尿片牌子' };
  }

  const priceNum = Number(String(f.totalPrice ?? '').replace(/[$,\sHKDhkd＄]/g, ''));
  if (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum > LIMITS.maxDiaperPrice) {
    return { valid: false, value: null, error: '請輸入有效嘅總價（例如 139 或 369.5）' };
  }

  const packCountNum = f.packCount === '' || f.packCount === undefined || f.packCount === null
    ? 1
    : Number(f.packCount);
  if (!Number.isInteger(packCountNum) || packCountNum < 1 || packCountNum > LIMITS.maxDiaperPacks) {
    return { valid: false, value: null, error: '包數請輸入 1 至 ' + LIMITS.maxDiaperPacks + ' 之間嘅整數' };
  }

  const pppNum = Number(f.piecesPerPack || 0);
  const explicitTotal = Number(f.totalPieces || 0);
  let piecesPerPack = 0;
  let totalPieces = 0;

  if (Number.isInteger(pppNum) && pppNum >= 1 && pppNum <= LIMITS.maxDiaperPieces) {
    piecesPerPack = pppNum;
    totalPieces = Number.isInteger(explicitTotal) && explicitTotal >= 1
      ? Math.min(LIMITS.maxDiaperPieces, explicitTotal)
      : Math.min(LIMITS.maxDiaperPieces, pppNum * packCountNum);
  } else if (Number.isInteger(explicitTotal) && explicitTotal >= 1 && explicitTotal <= LIMITS.maxDiaperPieces) {
    totalPieces = explicitTotal;
    piecesPerPack = Math.max(1, Math.round(explicitTotal / packCountNum));
  } else {
    return { valid: false, value: null, error: '請輸入每包片數（例如 64）或總片數' };
  }

  const rawUrl = String(f.sourceUrl || '').trim();
  const safeUrl = sanitizeExternalHttpUrl(rawUrl);
  if (rawUrl && !safeUrl) {
    return { valid: false, value: null, error: '網頁連結格式無效，請以 https:// 或 http:// 開頭' };
  }

  const item = normalizeDiaperPriceItem({
    id: f.id || generateId('dp'),
    brand,
    series: f.series || '',
    diaperKind: f.diaperKind,
    size: f.size,
    totalPrice: priceNum,
    piecesPerPack,
    packCount: packCountNum,
    totalPieces,
    sourceName: f.sourceName || '',
    sourceUrl: safeUrl,
    promoNote: f.promoNote || '',
    recordedDate: f.recordedDate || toLocalDateKey(Date.now()),
    updatedAt: Date.now(),
    deletedAt: null
  });

  if (!item) {
    return { valid: false, value: null, error: '格價資料不完整，請檢查牌子、價錢同片數' };
  }
  return { valid: true, value: item, error: '' };
}

/**
 * 標準化單項尿片存貨（採用 basePieces + baseAnchorMs 防雙機離線撞數）
 */
export function normalizeDiaperStockItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? sanitizeText(raw.id, LIMITS.maxIdLen)
    : generateId('ds');
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0
    ? Math.floor(Number(raw.updatedAt))
    : Date.now();
  const deletedAt = Number.isFinite(Number(raw.deletedAt)) && Number(raw.deletedAt) > 0
    ? Math.floor(Number(raw.deletedAt))
    : null;

  const brand = sanitizeText(raw.brand || '', 36);
  if (!brand && !deletedAt) return null;

  const series = sanitizeText(raw.series || '', 32);
  const diaperKind = normalizeDiaperKind(raw.diaperKind);
  const size = normalizeDiaperSize(raw.size);

  const rawPpp = Math.round(Number(raw.piecesPerPack) || 50);
  const piecesPerPack = Math.min(500, Math.max(1, rawPpp));

  const rawBase = Math.round(Number(raw.basePieces) || 0);
  const basePieces = Math.min(LIMITS.maxDiaperStockPieces, Math.max(0, rawBase));

  const baseAnchorMs = Number.isFinite(Number(raw.baseAnchorMs)) && Number(raw.baseAnchorMs) > 0
    ? Math.floor(Number(raw.baseAnchorMs))
    : updatedAt;

  const rawLowDays = Math.round(Number(raw.lowStockDays) || 5);
  const lowStockDays = Math.min(30, Math.max(1, rawLowDays));
  const note = sanitizeText(raw.note || '', 80);

  return {
    id,
    brand: brand || '已刪除',
    series,
    diaperKind,
    size,
    piecesPerPack,
    basePieces,
    baseAnchorMs,
    lowStockDays,
    note,
    updatedAt,
    deletedAt
  };
}

export function createDefaultDiaperTracker() {
  return {
    version: 1,
    autoDeduct: true,
    activeStockId: '',
    updatedAt: 0,
    prices: [],
    stocks: []
  };
}

export function normalizeDiaperTracker(raw) {
  if (!raw || typeof raw !== 'object') {
    return createDefaultDiaperTracker();
  }
  const autoDeduct = raw.autoDeduct !== false;
  const rawActiveId = typeof raw.activeStockId === 'string' ? sanitizeText(raw.activeStockId, LIMITS.maxIdLen) : '';
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) >= 0
    ? Math.floor(Number(raw.updatedAt))
    : 0;

  const priceMap = new Map();
  const inPrices = Array.isArray(raw.prices) ? raw.prices : [];
  for (let i = 0; i < inPrices.length; i += 1) {
    const p = normalizeDiaperPriceItem(inPrices[i]);
    if (!p) continue;
    const prev = priceMap.get(p.id);
    if (!prev || p.updatedAt >= prev.updatedAt) priceMap.set(p.id, p);
  }

  const stockMap = new Map();
  const inStocks = Array.isArray(raw.stocks) ? raw.stocks : [];
  for (let i = 0; i < inStocks.length; i += 1) {
    const s = normalizeDiaperStockItem(inStocks[i]);
    if (!s) continue;
    const prev = stockMap.get(s.id);
    if (!prev || s.updatedAt >= prev.updatedAt) stockMap.set(s.id, s);
  }

  const stocks = Array.from(stockMap.values());
  const activeExists = rawActiveId && stocks.some((s) => s.id === rawActiveId && !s.deletedAt);

  return {
    version: 1,
    autoDeduct,
    activeStockId: activeExists ? rawActiveId : '',
    updatedAt,
    prices: Array.from(priceMap.values()),
    stocks
  };
}

/**
 * 跨手機／電腦無損合併（prices 與 stocks 逐項按 ID + updatedAt 合併，互不覆蓋）
 */
export function mergeDiaperTracker(localRaw, remoteRaw) {
  const loc = normalizeDiaperTracker(localRaw);
  if (!remoteRaw || typeof remoteRaw !== 'object') return loc;
  const rem = normalizeDiaperTracker(remoteRaw);

  const mergedPrices = mergeByIdLww(loc.prices, rem.prices);
  const mergedStocks = mergeByIdLww(loc.stocks, rem.stocks);

  const topFromRem = rem.updatedAt > loc.updatedAt;
  const autoDeduct = topFromRem ? rem.autoDeduct : loc.autoDeduct;
  let candidateActive = topFromRem ? rem.activeStockId : (loc.activeStockId || rem.activeStockId);
  if (candidateActive && !mergedStocks.some((s) => s.id === candidateActive && !s.deletedAt)) {
    const fallbackId = topFromRem ? loc.activeStockId : rem.activeStockId;
    candidateActive = fallbackId && mergedStocks.some((s) => s.id === fallbackId && !s.deletedAt)
      ? fallbackId
      : '';
  }

  return {
    version: 1,
    autoDeduct,
    activeStockId: candidateActive,
    updatedAt: Math.max(loc.updatedAt, rem.updatedAt),
    prices: mergedPrices,
    stocks: mergedStocks
  };
}

/**
 * 從雲端快照或本機 JSON 備份無損還原（復原誤刪格價／存貨，同時保留本機更新項目）
 */
export function restoreDiaperTrackerFromBackup(currentRaw, backupRaw, nowMs) {
  const cur = normalizeDiaperTracker(currentRaw);
  if (!backupRaw || typeof backupRaw !== 'object') return cur;
  const snap = normalizeDiaperTracker(backupRaw);
  const now = safeNowMs(nowMs);

  const restoreArray = (curArr, snapArr) => {
    const map = new Map();
    for (let i = 0; i < curArr.length; i += 1) {
      map.set(curArr[i].id, curArr[i]);
    }
    for (let i = 0; i < snapArr.length; i += 1) {
      const item = snapArr[i];
      if (!item || item.deletedAt) continue;
      const prev = map.get(item.id);
      if (!prev) {
        map.set(item.id, item);
      } else if (prev.deletedAt) {
        map.set(item.id, {
          ...item,
          deletedAt: null,
          updatedAt: Math.max(now, item.updatedAt, prev.updatedAt + 1)
        });
      } else if (item.updatedAt > prev.updatedAt) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  };

  const prices = restoreArray(cur.prices, snap.prices);
  const stocks = restoreArray(cur.stocks, snap.stocks);
  const useSnapTop = snap.updatedAt > cur.updatedAt;
  let activeStockId = useSnapTop ? snap.activeStockId : (cur.activeStockId || snap.activeStockId);
  if (activeStockId && !stocks.some((s) => s.id === activeStockId && !s.deletedAt)) {
    activeStockId = '';
  }

  return {
    version: 1,
    autoDeduct: useSnapTop ? snap.autoDeduct : cur.autoDeduct,
    activeStockId,
    updatedAt: Math.max(cur.updatedAt, snap.updatedAt),
    prices,
    stocks
  };
}

/**
 * 統計指定時間區間 [anchorMs, beforeMs) 內嘅有效日常換片次數
 */
export function countDiaperRecordsSince(records, anchorMs, beforeMs = Infinity) {
  const anchor = Number(anchorMs);
  if (!Number.isFinite(anchor) || anchor <= 0) return 0;
  const list = Array.isArray(records) ? records : [];
  let count = 0;
  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    if (!r || r.deletedAt || r.category !== 'diaper') continue;
    const ts = Number(r.timestamp);
    if (Number.isFinite(ts) && ts >= anchor && ts < beforeMs) {
      count += 1;
    }
  }
  return count;
}

/**
 * 計算近 7 日每日平均換片速度（若剛開始記錄未滿 7 日，按實際觀察日數精準折算）
 */
export function computeDiaperBurnRate(records, nowMs = Date.now(), lookbackDays = 7) {
  const now = safeNowMs(nowMs);
  const days = Math.max(1, Number(lookbackDays) || 7);
  const windowStart = now - days * 86400000;
  const list = Array.isArray(records) ? records : [];

  let countInWindow = 0;
  let earliestInWindow = Infinity;
  let hasOlderRecord = false;

  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    if (!r || r.deletedAt || r.category !== 'diaper') continue;
    const ts = Number(r.timestamp);
    if (!Number.isFinite(ts) || ts > now + 60000) continue;
    if (ts >= windowStart) {
      countInWindow += 1;
      if (ts < earliestInWindow) earliestInWindow = ts;
    } else {
      hasOlderRecord = true;
    }
  }

  if (countInWindow === 0) {
    return {
      dailyRate: 7,
      countInWindow: 0,
      observedDays: days,
      isEstimatedDefault: true
    };
  }

  const observedDays = hasOlderRecord
    ? days
    : Math.min(days, Math.max(1, (now - earliestInWindow) / 86400000));
  const dailyRate = Math.max(0.5, Math.round((countInWindow / observedDays) * 10) / 10);

  return {
    dailyRate,
    countInWindow,
    observedDays: Math.round(observedDays * 10) / 10,
    isEstimatedDefault: false
  };
}

function normalizeDiaperStockOnly(rawTracker) {
  const src = rawTracker && typeof rawTracker === 'object' ? rawTracker : {};
  const stockMap = new Map();
  const rawStocks = Array.isArray(src.stocks) ? src.stocks : [];
  for (let i = 0; i < rawStocks.length; i += 1) {
    const clean = normalizeDiaperStockItem(rawStocks[i]);
    if (!clean) continue;
    const prev = stockMap.get(clean.id);
    if (!prev || clean.updatedAt > prev.updatedAt) stockMap.set(clean.id, clean);
  }
  const stocks = Array.from(stockMap.values());
  const rawActiveId = typeof src.activeStockId === 'string' ? src.activeStockId.trim().slice(0, LIMITS.maxIdLen) : '';
  const activeExists = rawActiveId && stocks.some((s) => s.id === rawActiveId && !s.deletedAt);
  return {
    autoDeduct: src.autoDeduct !== false,
    activeStockId: activeExists ? rawActiveId : '',
    stocks
  };
}

/**
 * 計算所有有效存貨嘅即時剩餘片數、包數與預計夠用日數
 */
export function computeDiaperStockStatus(rawTracker, records, nowMs = Date.now()) {
  const tracker = normalizeDiaperStockOnly(rawTracker);
  const now = safeNowMs(nowMs);
  const burn = computeDiaperBurnRate(records, now, 7);
  const todayKey = toLocalDateKey(now);

  const activeStocksRaw = tracker.stocks.filter((s) => s && !s.deletedAt);
  const sizeOrder = new Map(DIAPER_SIZES.map((sz, i) => [sz, i]));

  const items = activeStocksRaw.map((s) => {
    const isActive = Boolean(tracker.activeStockId && s.id === tracker.activeStockId);
    const deductedCount = (isActive && tracker.autoDeduct && s.baseAnchorMs > 0)
      ? countDiaperRecordsSince(records, s.baseAnchorMs, now)
      : 0;
    const remainingPieces = Math.max(0, s.basePieces - deductedCount);
    const fullPacks = Math.floor(remainingPieces / s.piecesPerPack);
    const loosePieces = remainingPieces % s.piecesPerPack;
    const daysLeft = burn.dailyRate > 0
      ? Math.round((remainingPieces / burn.dailyRate) * 10) / 10
      : null;
    const runOutDateKey = (daysLeft !== null && todayKey)
      ? shiftDateKey(todayKey, Math.max(0, Math.floor(daysLeft)))
      : '';
    const isLowStock = isActive && (remainingPieces === 0 || (daysLeft !== null && daysLeft <= s.lowStockDays));

    return {
      ...s,
      isActive,
      deductedCount,
      remainingPieces,
      fullPacks,
      loosePieces,
      daysLeft,
      runOutDateKey,
      isLowStock
    };
  });

  items.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    const sa = sizeOrder.has(a.size) ? sizeOrder.get(a.size) : 99;
    const sb = sizeOrder.has(b.size) ? sizeOrder.get(b.size) : 99;
    if (sa !== sb) return sa - sb;
    return b.updatedAt - a.updatedAt;
  });

  const activeItem = items.find((x) => x.isActive) || null;
  const activeSize = activeItem ? activeItem.size : '';
  const totalPiecesAll = items.reduce((sum, x) => sum + x.remainingPieces, 0);
  const activePieces = activeItem ? activeItem.remainingPieces : 0;

  const bySizeMap = new Map();
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const sz = it.size;
    let row = bySizeMap.get(sz);
    if (!row) {
      row = { size: sz, activePieces: 0, unusedPieces: 0, totalPieces: 0 };
      bySizeMap.set(sz, row);
    }
    if (it.isActive) row.activePieces += it.remainingPieces;
    else row.unusedPieces += it.remainingPieces;
    row.totalPieces = row.activePieces + row.unusedPieces;
  }
  const bySize = Array.from(bySizeMap.values()).sort((a, b) => {
    const sa = sizeOrder.has(a.size) ? sizeOrder.get(a.size) : 99;
    const sb = sizeOrder.has(b.size) ? sizeOrder.get(b.size) : 99;
    if (sa !== sb) return sa - sb;
    return String(a.size).localeCompare(String(b.size));
  });
  const activeSizeRow = activeSize ? bySize.find((row) => row.size === activeSize) : null;
  const activeSizePieces = activeSizeRow ? activeSizeRow.totalPieces : 0;
  const activeSizeDaysLeft = (activeSize && burn.dailyRate > 0)
    ? Math.round((activeSizePieces / burn.dailyRate) * 10) / 10
    : null;
  const unusedBySize = bySize
    .filter((row) => row.size !== activeSize && row.totalPieces > 0)
    .map((row) => ({ size: row.size, pieces: row.totalPieces }));
  const unusedPiecesAll = unusedBySize.reduce((sum, row) => sum + row.pieces, 0);

  return {
    autoDeduct: tracker.autoDeduct,
    activeStockId: activeItem ? activeItem.id : '',
    activeItem,
    activeSize,
    items,
    totalPiecesAll,
    activePieces,
    activeSizePieces,
    activeSizeDaysLeft,
    unusedPiecesAll,
    bySize,
    unusedBySize,
    burnRate: burn
  };
}

/**
 * 手動加減或直接設定某款存貨片數（重設基準點至當刻）
 */
export function adjustDiaperStock(rawTracker, stockId, deltaPieces, records, nowMs = Date.now(), exactPieces = null) {
  const tracker = normalizeDiaperTracker(rawTracker);
  const now = safeNowMs(nowMs);
  const snap = computeDiaperStockStatus(tracker, records, now);
  const curView = snap.items.find((x) => x.id === stockId);
  if (!curView) return tracker;

  const nextRemaining = exactPieces !== null && exactPieces !== undefined
    ? Math.min(LIMITS.maxDiaperStockPieces, Math.max(0, Math.round(Number(exactPieces) || 0)))
    : Math.min(LIMITS.maxDiaperStockPieces, Math.max(0, curView.remainingPieces + Math.round(Number(deltaPieces) || 0)));

  const nextStocks = tracker.stocks.map((s) => {
    if (s.id !== stockId) return s;
    return {
      ...s,
      basePieces: nextRemaining,
      baseAnchorMs: now,
      updatedAt: Math.max(now, s.updatedAt + 1)
    };
  });

  return {
    ...tracker,
    stocks: nextStocks,
    updatedAt: Math.max(now, tracker.updatedAt + 1)
  };
}

/**
 * 切換「現正使用中」尿片（先凍結舊款已扣片數，再將新款設為新基準起點）
 */
export function setActiveDiaperStock(rawTracker, nextStockId, records, nowMs = Date.now()) {
  const tracker = normalizeDiaperTracker(rawTracker);
  const now = safeNowMs(nowMs);
  const snap = computeDiaperStockStatus(tracker, records, now);
  const remMap = new Map(snap.items.map((it) => [it.id, it.remainingPieces]));

  const cleanTargetId = nextStockId && remMap.has(nextStockId) ? nextStockId : '';
  const prevActiveId = tracker.activeStockId;

  const nextStocks = tracker.stocks.map((s) => {
    if (s.deletedAt) return s;
    if (s.id === prevActiveId || s.id === cleanTargetId) {
      const frozenPieces = remMap.has(s.id) ? remMap.get(s.id) : s.basePieces;
      return {
        ...s,
        basePieces: frozenPieces,
        baseAnchorMs: now,
        updatedAt: Math.max(now, s.updatedAt + 1)
      };
    }
    return s;
  });

  return {
    ...tracker,
    activeStockId: cleanTargetId,
    stocks: nextStocks,
    updatedAt: Math.max(now, tracker.updatedAt + 1)
  };
}

/**
 * 切換「快記換片自動扣 1 片」開關（即時凍結目前實際片數，開關後只對未來新換片生效）
 */
export function setDiaperAutoDeduct(rawTracker, enabled, records, nowMs = Date.now()) {
  const tracker = normalizeDiaperTracker(rawTracker);
  const now = safeNowMs(nowMs);
  const snap = computeDiaperStockStatus(tracker, records, now);
  const activeView = snap.activeItem;

  const nextStocks = tracker.stocks.map((s) => {
    if (activeView && s.id === activeView.id) {
      return {
        ...s,
        basePieces: activeView.remainingPieces,
        baseAnchorMs: now,
        updatedAt: Math.max(now, s.updatedAt + 1)
      };
    }
    return s;
  });

  return {
    ...tracker,
    autoDeduct: Boolean(enabled),
    stocks: nextStocks,
    updatedAt: Math.max(now, tracker.updatedAt + 1)
  };
}

/**
 * 60 日雲端封存清理前結算基準點，避免舊換片記錄歸檔後令存貨數字彈高
 */
export function advanceDiaperStockCheckpoint(rawTracker, records, cutoffMs, nowMs = Date.now()) {
  const tracker = normalizeDiaperTracker(rawTracker);
  const cutoff = Number(cutoffMs);
  const now = safeNowMs(nowMs);
  if (!Number.isFinite(cutoff) || cutoff <= 0 || !tracker.autoDeduct || !tracker.activeStockId) {
    return { tracker, changed: false };
  }

  let changed = false;
  const nextStocks = tracker.stocks.map((s) => {
    if (s.deletedAt || s.id !== tracker.activeStockId) return s;
    if (s.baseAnchorMs >= cutoff) return s;
    const usedBeforeCutoff = countDiaperRecordsSince(records, s.baseAnchorMs, cutoff);
    changed = true;
    return {
      ...s,
      basePieces: Math.max(0, s.basePieces - usedBeforeCutoff),
      baseAnchorMs: cutoff,
      updatedAt: Math.max(now, s.updatedAt + 1)
    };
  });

  if (!changed) return { tracker, changed: false };
  return {
    tracker: {
      ...tracker,
      stocks: nextStocks,
      updatedAt: Math.max(now, tracker.updatedAt + 1)
    },
    changed: true
  };
}

/**
 * 由格價項目一鍵「買入加存貨」：同牌子＋系列＋尺碼＋款式自動合併入倉，否則自動建新倉位
 */
export function addStockFromPriceItem(rawTracker, priceItem, bundlesOrPacks, records, nowMs = Date.now(), mode = 'bundle') {
  const tracker = normalizeDiaperTracker(rawTracker);
  const p = normalizeDiaperPriceItem(priceItem);
  if (!p || p.deletedAt) return { tracker, addedPieces: 0, stockItem: null };

  const now = Number.isFinite(Number(nowMs)) ? Math.floor(Number(nowMs)) : Date.now();
  const qty = Math.max(1, Math.min(99, Math.round(Number(bundlesOrPacks) || 1)));
  const addedPieces = mode === 'pack'
    ? Math.min(LIMITS.maxDiaperStockPieces, qty * p.piecesPerPack)
    : Math.min(LIMITS.maxDiaperStockPieces, qty * p.totalPieces);

  const snap = computeDiaperStockStatus(tracker, records, now);
  const brandKey = p.brand.trim().toLowerCase();
  const seriesKey = (p.series || '').trim().toLowerCase();

  const existingView = snap.items.find((s) =>
    s.brand.trim().toLowerCase() === brandKey &&
    (s.series || '').trim().toLowerCase() === seriesKey &&
    s.size === p.size &&
    s.diaperKind === p.diaperKind
  );

  if (existingView) {
    const nextTotal = Math.min(LIMITS.maxDiaperStockPieces, existingView.remainingPieces + addedPieces);
    const nextStocks = tracker.stocks.map((s) => {
      if (s.id !== existingView.id) return s;
      return {
        ...s,
        piecesPerPack: p.piecesPerPack || s.piecesPerPack,
        basePieces: nextTotal,
        baseAnchorMs: now,
        updatedAt: Math.max(now, s.updatedAt + 1)
      };
    });
    const nextActiveId = tracker.activeStockId || existingView.id;
    const updatedItem = nextStocks.find((s) => s.id === existingView.id) || null;
    return {
      tracker: {
        ...tracker,
        activeStockId: nextActiveId,
        stocks: nextStocks,
        updatedAt: Math.max(now, tracker.updatedAt + 1)
      },
      addedPieces,
      stockItem: updatedItem
    };
  }

  const newStock = normalizeDiaperStockItem({
    id: generateId('ds'),
    brand: p.brand,
    series: p.series,
    diaperKind: p.diaperKind,
    size: p.size,
    piecesPerPack: p.piecesPerPack,
    basePieces: addedPieces,
    baseAnchorMs: now,
    lowStockDays: 5,
    note: p.sourceName ? ('最近於' + p.sourceName + '購入') : '',
    updatedAt: now,
    deletedAt: null
  });

  const nextStocks = tracker.stocks.concat([newStock]);
  const nextActiveId = tracker.activeStockId || newStock.id;

  return {
    tracker: {
      ...tracker,
      activeStockId: nextActiveId,
      stocks: nextStocks,
      updatedAt: Math.max(now, tracker.updatedAt + 1)
    },
    addedPieces,
    stockItem: newStock
  };
}

/**
 * 尿片格價智能排名：計算同尺碼同款式最低價（🏆 同碼最抵）與同牌子史低（🔥 此牌史低）
 */
export function rankDiaperPrices(rawPrices, filter = {}) {
  const active = (Array.isArray(rawPrices) ? rawPrices : [])
    .map(normalizeDiaperPriceItem)
    .filter((p) => p && !p.deletedAt && p.totalPieces > 0 && p.totalPrice > 0);

  // 1. Pre-compute group benchmarks across all active quotes
  const sizeGroupStats = new Map();
  const brandGroupStats = new Map();

  for (let i = 0; i < active.length; i += 1) {
    const p = active[i];
    const szKey = p.size + '|' + p.diaperKind;
    const brKey = p.brand.trim().toLowerCase() + '|' + szKey;

    const gSz = sizeGroupStats.get(szKey) || { minUnit: Infinity, sumUnit: 0, count: 0 };
    if (p.unitPrice < gSz.minUnit) gSz.minUnit = p.unitPrice;
    gSz.sumUnit += p.unitPrice;
    gSz.count += 1;
    sizeGroupStats.set(szKey, gSz);

    const gBr = brandGroupStats.get(brKey) || { minUnit: Infinity, count: 0 };
    if (p.unitPrice < gBr.minUnit) gBr.minUnit = p.unitPrice;
    gBr.count += 1;
    brandGroupStats.set(brKey, gBr);
  }

  // 2. Apply user filters
  const sizeFilter = filter.size && filter.size !== 'ALL' ? normalizeDiaperSize(filter.size) : '';
  const kindFilter = filter.diaperKind && filter.diaperKind !== 'ALL' ? normalizeDiaperKind(filter.diaperKind) : '';
  const kw = String(filter.keyword || '').trim().toLowerCase();

  const decorated = active
    .filter((p) => {
      if (sizeFilter && p.size !== sizeFilter) return false;
      if (kindFilter && p.diaperKind !== kindFilter) return false;
      if (kw) {
        const hay = [p.brand, p.series, p.sourceName, p.promoNote, p.size].join(' ').toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    })
    .map((p) => {
      const szKey = p.size + '|' + p.diaperKind;
      const brKey = p.brand.trim().toLowerCase() + '|' + szKey;
      const gSz = sizeGroupStats.get(szKey);
      const gBr = brandGroupStats.get(brKey);

      const isBestInSize = Boolean(gSz && Math.abs(p.unitPrice - gSz.minUnit) <= 0.0005);
      const isBrandHistoricalLow = Boolean(
        !isBestInSize &&
        gBr &&
        gBr.count >= 2 &&
        Math.abs(p.unitPrice - gBr.minUnit) <= 0.0005
      );
      const avgUnitInSize = gSz && gSz.count > 0 ? gSz.sumUnit / gSz.count : p.unitPrice;
      const diffVsAvg = gSz && gSz.count >= 2 ? Math.round((p.unitPrice - avgUnitInSize) * 100) / 100 : 0;

      return {
        ...p,
        isBestInSize,
        sizePeerCount: gSz ? gSz.count : 1,
        isBrandHistoricalLow,
        avgUnitInSize: Math.round(avgUnitInSize * 100) / 100,
        diffVsAvg
      };
    });

  const sortMode = filter.sortBy || 'unit_asc';
  decorated.sort((a, b) => {
    if (sortMode === 'date_desc') {
      return b.updatedAt - a.updatedAt;
    }
    if (sortMode === 'total_asc') {
      return a.totalPrice - b.totalPrice || a.unitPrice - b.unitPrice;
    }
    // Default: unit_asc ($/piece lowest first)
    if (Math.abs(a.unitPrice - b.unitPrice) > 0.0005) {
      return a.unitPrice - b.unitPrice;
    }
    return b.updatedAt - a.updatedAt;
  });

  return decorated;
}

/**
 * 即時將輸入中／Cap圖填入嘅尿片格價同過往同尺碼款式比較，直接回傳差價與最優方案
 */
export function compareDraftDiaperPrice(rawPrices, draft, excludeId = '') {
  const d = draft && typeof draft === 'object' ? draft : {};
  const size = normalizeDiaperSize(d.size);
  const diaperKind = normalizeDiaperKind(d.diaperKind);
  const brandKey = String(d.brand || '').trim().toLowerCase();

  const price = Number(String(d.totalPrice ?? '').replace(/[$,\sHKDhkd＄]/g, ''));
  const ppp = Math.round(Number(d.piecesPerPack) || 0);
  const packs = Math.max(1, Math.round(Number(d.packCount) || 1));
  const explicitTotal = Math.round(Number(d.totalPieces) || 0);
  const totalPieces = ppp > 0 ? ppp * packs : (explicitTotal > 0 ? explicitTotal : 0);

  if (!Number.isFinite(price) || price <= 0 || totalPieces <= 0) {
    return {
      ready: false,
      totalPieces,
      unitPrice: 0,
      size,
      diaperKind,
      peerCount: 0,
      bestPeer: null,
      brandBestPeer: null,
      status: 'incomplete',
      diffVsBest: 0,
      pctVsBest: 0
    };
  }

  const unitPrice = Math.round((price / totalPieces) * 1000) / 1000;
  const exclude = String(excludeId || '').trim();
  const list = Array.isArray(rawPrices) ? rawPrices : [];

  let peerCount = 0;
  let bestPeer = null;
  let brandBestPeer = null;
  const isBetterPeer = (cand, cur) => {
    if (!cur) return true;
    const diff = cand.unitPrice - cur.unitPrice;
    if (Math.abs(diff) > 0.0005) return diff < 0;
    return cand.updatedAt > cur.updatedAt;
  };

  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (!raw || raw.deletedAt) continue;
    const p = normalizeDiaperPriceItem(raw);
    if (
      !p ||
      p.deletedAt ||
      p.id === exclude ||
      p.totalPieces <= 0 ||
      p.totalPrice <= 0 ||
      p.size !== size ||
      p.diaperKind !== diaperKind
    ) {
      continue;
    }
    peerCount += 1;
    if (isBetterPeer(p, bestPeer)) bestPeer = p;
    if (brandKey && p.brand.trim().toLowerCase() === brandKey && isBetterPeer(p, brandBestPeer)) {
      brandBestPeer = p;
    }
  }

  let status = 'first';
  let diffVsBest = 0;
  let pctVsBest = 0;

  if (bestPeer) {
    const rawDiff = unitPrice - bestPeer.unitPrice;
    if (rawDiff < -0.0005) status = 'cheaper';
    else if (Math.abs(rawDiff) <= 0.0005) status = 'tied';
    else status = 'pricier';

    diffVsBest = Math.round(rawDiff * 100) / 100;
    pctVsBest = bestPeer.unitPrice > 0
      ? Math.round((rawDiff / bestPeer.unitPrice) * 100)
      : 0;
  }

  return {
    ready: true,
    totalPieces,
    unitPrice,
    size,
    diaperKind,
    peerCount,
    bestPeer,
    brandBestPeer,
    status,
    diffVsBest,
    pctVsBest
  };
}
