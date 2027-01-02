/* ==========================================================================
   BB成長記錄表 v1.3 — core/utils-views.js
   職責：
   1. 跨午夜分段與快取 (WeakMap) ＋ 單次 O(N) 按日建立索引加速 30 日圖表與時間線
   2. 24H 統一時間線重疊並排排版演算法 (layoutTimelineEvents)
   3. 過往清單篩選與分組、主頁即時摘要、防重覆提交鎖
   4. BB 精確月齡換算與 WHO / 母嬰健康院 0–36 個月百分位線（P3 / P50 / P97）插值計算
   5. 強化安全 CSV 匯出（抵禦首部空白＋公式注入與 Unicode 控制字元）與邀請碼編解碼
   ========================================================================== */

import {
  APP_VERSION,
  LIMITS,
  CATEGORIES,
  BREAST_SIDES,
  MILK_TYPES,
  DIAPER_TYPES,
  URINE_COLORS,
  POOP_COLORS,
  BAG_SCENARIOS,
  BAG_DEFAULT_ITEMS,
  NEWBORN_TODO_DEFAULT_ITEMS,
  DEFAULT_QUICK_NOTE_TAGS,
  DEFAULT_ROLE_CONFIG,
  WHO_GROWTH_MONTHS,
  WHO_GROWTH_STANDARDS
} from './utils-constants.js';
import {
  el,
  clearEl,
  generateId,
  sanitizeText,
  toLocalDateKey,
  parseLocalDateKey,
  getLocalDayBounds,
  shiftDateKey,
  formatDateChineseWithWeekday,
  formatTimeHM,
  formatDurationLabel,
  formatSinceLabel,
  normalizeRecord,
  normalizeDoctorQuestions,
  normalizeGrowthItem,
  normalizeCustomType,
  normalizeHandover,
  mergeCustomTypes,
  mergeHandover,
  getActiveRecords,
  sortRecordsDesc,
  sortRecordsAsc,
  sanitizeTimerState,
  createIdleTimer,
  getTimerElapsedMs
} from './utils-domain.js';
import {
  normalizeDiaperTracker,
  restoreDiaperTrackerFromBackup
} from './utils-diaper.js';

// Per-record cached interval splits (auto GC'd when record objects are replaced)
const intervalSplitCache = new WeakMap();

/* ==========================================================================
   1. Midnight Interval Splitting & 24H Proportional Timeline Layout
   ========================================================================== */

export function splitIntervalByLocalDay(startTime, endTime) {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) {
    return [];
  }
  const segments = [];
  let cursor = startTime;
  const finalEnd = endTime;
  let safety = 0;

  while (cursor < finalEnd && safety < 7) {
    safety += 1;
    const dayKey = toLocalDateKey(cursor);
    const bounds = getLocalDayBounds(dayKey);
    if (!bounds) break;

    const segEnd = Math.min(finalEnd, bounds.end);
    const isCrossFromPrev = cursor === bounds.start && startTime < bounds.start;
    const isCrossToNext = segEnd === bounds.end && finalEnd > bounds.end;

    const startHour = (cursor - bounds.start) / 3600000;
    const endHour = (segEnd - bounds.start) / 3600000;

    const dayStart = bounds.start + 7 * 3600000;
    const dayEnd = bounds.start + 19 * 3600000;
    const dayOverlapStart = Math.max(cursor, dayStart);
    const dayOverlapEnd = Math.min(segEnd, dayEnd);
    const daySec = dayOverlapEnd > dayOverlapStart ? Math.round((dayOverlapEnd - dayOverlapStart) / 1000) : 0;
    const totalSec = Math.max(1, Math.round((segEnd - cursor) / 1000));
    const nightSec = Math.max(0, totalSec - daySec);

    segments.push({
      dateKey: dayKey,
      segStart: cursor,
      segEnd,
      startHour,
      endHour,
      startLabel: formatTimeHM(cursor),
      endLabel: isCrossToNext ? '24:00' : formatTimeHM(segEnd),
      durationSec: totalSec,
      daySec,
      nightSec,
      sleepKind: nightSec >= daySec ? 'night' : 'nap',
      isCrossFromPrev,
      isCrossToNext
    });

    cursor = segEnd;
  }

  return segments;
}

function getCachedRecordIntervalSplits(record) {
  if (!record || !Number.isFinite(record.startTime) || !Number.isFinite(record.endTime) || record.endTime <= record.startTime) {
    return [];
  }
  const hit = intervalSplitCache.get(record);
  if (hit && hit.startTime === record.startTime && hit.endTime === record.endTime) {
    return hit.segments;
  }
  const segments = splitIntervalByLocalDay(record.startTime, record.endTime);
  intervalSplitCache.set(record, { startTime: record.startTime, endTime: record.endTime, segments });
  return segments;
}

export function splitSleepByLocalDay(record) {
  if (!record || record.category !== 'sleep' || record.deletedAt) return [];
  return getCachedRecordIntervalSplits(record).map((seg) => ({
    ...seg,
    recordId: record.id,
    fullDurationSec: record.durationSec,
    note: record.note || ''
  }));
}

export function formatRecordShortSummary(r) {
  if (!r) return '';
  if (r.category === 'feed') {
    const dur = r.durationSec ? ' · ' + formatDurationLabel(r.durationSec) : '';
    if (r.feedMode === 'breast' || r.milkType === 'direct') {
      return '親餵（' + (BREAST_SIDES[r.breastSide] || '左邊') + '）' + dur;
    }
    const vol = r.amountMl > 0 ? r.amountMl + 'ml' : '0ml';
    const type = MILK_TYPES[r.milkType] || '';
    return '食奶 ' + vol + (type ? ' (' + type + ')' : '') + dur;
  }
  if (r.category === 'sleep') return '瞓覺 ' + formatDurationLabel(r.durationSec);
  if (r.category === 'diaper') {
    const base = DIAPER_TYPES[r.diaperType] || '換片';
    const uCol = r.urineColor ? '尿:' + (URINE_COLORS[r.urineColor] || '') : '';
    const pCol = r.poopColor ? '屎:' + (POOP_COLORS[r.poopColor] || '') : '';
    const det = [uCol, pCol].filter(Boolean).join(' / ');
    return '換片 ' + base + (det ? '・' + det : '') + (r.photoId ? ' 📷' : '');
  }
  if (r.category === 'health') {
    const parts = [];
    if (r.tempC != null) parts.push('體溫 ' + r.tempC + '°C');
    if (r.weightKg != null) parts.push('重 ' + r.weightKg + 'kg');
    if (r.heightCm != null) parts.push('高 ' + r.heightCm + 'cm');
    if (r.headCm != null) parts.push('頭 ' + r.headCm + 'cm');
    return parts.join(' · ');
  }
  return (r.subEmoji ? r.subEmoji + ' ' : '') + (r.subLabel || '更多') +
    (r.detailText ? ' · ' + r.detailText : '');
}

function createEmptyDayBucket() {
  return {
    totalMilkMl: 0,
    formulaMl: 0,
    breastMl: 0,
    mixedMl: 0,
    feedCount: 0,
    totalSleepSec: 0,
    nightSleepSec: 0,
    daySleepSec: 0,
    wetCount: 0,
    dirtyCount: 0,
    latestTemp: null,
    latestWeight: null
  };
}

/**
 * 單次 O(N) 建立按日期索引（供 7/14/30 日圖表一次過掃描，避免重複掃描整個資料庫）
 * @param {Array} allRecords
 * @returns {Map<string, ReturnType<typeof createEmptyDayBucket>>}
 */
export function buildDailySummaryIndex(allRecords) {
  const active = getActiveRecords(allRecords);
  const byDay = new Map();
  const getBucket = (dk) => {
    let b = byDay.get(dk);
    if (!b) {
      b = createEmptyDayBucket();
      byDay.set(dk, b);
    }
    return b;
  };

  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (r.category === 'sleep') {
      const segs = getCachedRecordIntervalSplits(r);
      for (let s = 0; s < segs.length; s += 1) {
        const seg = segs[s];
        const b = getBucket(seg.dateKey);
        b.totalSleepSec += seg.durationSec;
        b.nightSleepSec += seg.nightSec;
        b.daySleepSec += seg.daySec;
      }
      continue;
    }

    const dk = toLocalDateKey(r.timestamp);
    if (!dk) continue;
    const b = getBucket(dk);

    if (r.category === 'feed') {
      const ml = r.amountMl || 0;
      b.feedCount += 1;
      b.totalMilkMl += ml;
      if (r.milkType === 'breast_bottle') b.breastMl += ml;
      else if (r.milkType === 'mixed') b.mixedMl += ml;
      else if (ml > 0) b.formulaMl += ml;
    } else if (r.category === 'diaper') {
      if (r.diaperType === 'wet' || r.diaperType === 'both') b.wetCount += 1;
      if (r.diaperType === 'dirty' || r.diaperType === 'both') b.dirtyCount += 1;
    } else if (r.category === 'health') {
      if (r.tempC != null && (!b.latestTemp || r.timestamp > b.latestTemp.timestamp)) b.latestTemp = r;
      if (r.weightKg != null && (!b.latestWeight || r.timestamp > b.latestWeight.timestamp)) b.latestWeight = r;
    }
  }

  return byDay;
}

export function getTimelineDataForDate(allRecords, dateKey) {
  const active = getActiveRecords(allRecords);
  const bounds = getLocalDayBounds(dateKey);
  const startMs = bounds ? bounds.start : -Infinity;
  const endMs = bounds ? bounds.end : Infinity;
  const sleepSegments = [];
  const events = [];

  let totalMilkMl = 0;
  let feedCount = 0;
  let totalSleepSec = 0;
  let nightSleepSec = 0;
  let daySleepSec = 0;
  let wetCount = 0;
  let dirtyCount = 0;
  let latestTemp = null;
  let latestWeight = null;

  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (r.category === 'sleep') {
      const sStart = Number.isFinite(r.startTime) ? r.startTime : r.timestamp;
      const sEnd = Number.isFinite(r.endTime) ? r.endTime : r.timestamp;
      if (sEnd <= startMs || sStart >= endMs) continue;
      const segs = splitSleepByLocalDay(r);
      for (let s = 0; s < segs.length; s += 1) {
        if (segs[s].dateKey === dateKey) {
          const seg = segs[s];
          sleepSegments.push(seg);
          totalSleepSec += seg.durationSec;
          nightSleepSec += seg.nightSec;
          daySleepSec += seg.daySec;

          const sleepTag = seg.isCrossFromPrev
            ? '跨夜續瞓'
            : (seg.isCrossToNext ? '入夜拆段' : (seg.sleepKind === 'night' ? '夜睡' : '小睡'));
          events.push({
            record: r,
            isSleep: true,
            sleepKind: seg.sleepKind,
            hasDuration: true,
            startHour: seg.startHour,
            endHour: seg.endHour,
            hourFloat: seg.startHour,
            durationSec: seg.durationSec,
            timeLabel: seg.startLabel + '–' + seg.endLabel,
            isCrossFromPrev: seg.isCrossFromPrev,
            isCrossToNext: seg.isCrossToNext,
            shortText: sleepTag + ' · ' + formatDurationLabel(seg.durationSec)
          });
        }
      }
    } else if (r.category === 'feed' && Number.isFinite(r.startTime) && Number.isFinite(r.endTime) && r.endTime > r.startTime) {
      const inDayTs = r.timestamp >= startMs && r.timestamp < endMs;
      const overlaps = r.endTime > startMs && r.startTime < endMs;
      if (!inDayTs && !overlaps) continue;
      if (inDayTs) {
        feedCount += 1;
        totalMilkMl += r.amountMl || 0;
      }
      if (overlaps) {
        const fSegs = getCachedRecordIntervalSplits(r);
        for (let s = 0; s < fSegs.length; s += 1) {
          if (fSegs[s].dateKey === dateKey) {
            const seg = fSegs[s];
            events.push({
              record: r,
              hasDuration: true,
              startHour: seg.startHour,
              endHour: seg.endHour,
              hourFloat: seg.startHour,
              durationSec: seg.durationSec,
              timeLabel: seg.startLabel + '–' + seg.endLabel,
              isCrossFromPrev: seg.isCrossFromPrev,
              isCrossToNext: seg.isCrossToNext,
              shortText: formatRecordShortSummary(r)
            });
          }
        }
      }
    } else if (r.timestamp >= startMs && r.timestamp < endMs) {
      const hourFloat = bounds ? Math.max(0, Math.min(23.98, (r.timestamp - bounds.start) / 3600000)) : 0;
      events.push({
        record: r,
        hasDuration: false,
        startHour: hourFloat,
        endHour: hourFloat,
        hourFloat,
        durationSec: 0,
        timeLabel: formatTimeHM(r.timestamp),
        isCrossFromPrev: false,
        isCrossToNext: false,
        shortText: formatRecordShortSummary(r)
      });

      if (r.category === 'feed') {
        feedCount += 1;
        totalMilkMl += r.amountMl || 0;
      } else if (r.category === 'diaper') {
        if (r.diaperType === 'wet' || r.diaperType === 'both') wetCount += 1;
        if (r.diaperType === 'dirty' || r.diaperType === 'both') dirtyCount += 1;
      } else if (r.category === 'health') {
        if (r.tempC != null && (!latestTemp || r.timestamp > latestTemp.timestamp)) latestTemp = r;
        if (r.weightKg != null && (!latestWeight || r.timestamp > latestWeight.timestamp)) latestWeight = r;
      }
    }
  }

  sleepSegments.sort((a, b) => a.segStart - b.segStart);
  events.sort((a, b) => {
    if (a.startHour !== b.startHour) return a.startHour - b.startHour;
    return (b.endHour - b.startHour) - (a.endHour - a.startHour);
  });

  return {
    dateKey,
    sleepSegments,
    events,
    summary: {
      totalMilkMl,
      feedCount,
      totalSleepSec,
      nightSleepSec,
      daySleepSec,
      wetCount,
      dirtyCount,
      latestTempC: latestTemp ? latestTemp.tempC : null,
      latestWeightKg: latestWeight ? latestWeight.weightKg : null
    }
  };
}

/**
 * 單次 O(N) 分桶建立多日時間線（供 7/14 日作息圖使用，避免 O(14*N) 重覆掃描）
 */
export function getMultiDayTimelineData(allRecords, dateKeys) {
  const keys = Array.isArray(dateKeys) ? dateKeys : [];
  const result = new Map();
  if (keys.length === 0) return result;

  let minStart = Infinity;
  let maxEnd = -Infinity;
  const boundsMap = new Map();
  for (let i = 0; i < keys.length; i += 1) {
    const dk = keys[i];
    const b = getLocalDayBounds(dk);
    if (!b) continue;
    boundsMap.set(dk, b);
    if (b.start < minStart) minStart = b.start;
    if (b.end > maxEnd) maxEnd = b.end;
    result.set(dk, {
      dateKey: dk,
      sleepSegments: [],
      events: [],
      summary: {
        totalMilkMl: 0, feedCount: 0,
        totalSleepSec: 0, nightSleepSec: 0, daySleepSec: 0,
        wetCount: 0, dirtyCount: 0,
        latestTempC: null, latestWeightKg: null,
        _latestTempTs: -Infinity, _latestWeightTs: -Infinity
      }
    });
  }

  const active = getActiveRecords(allRecords);
  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (r.category === 'sleep') {
      const sStart = Number.isFinite(r.startTime) ? r.startTime : r.timestamp;
      const sEnd = Number.isFinite(r.endTime) ? r.endTime : r.timestamp;
      if (sEnd <= minStart || sStart >= maxEnd) continue;
      const segs = splitSleepByLocalDay(r);
      for (let s = 0; s < segs.length; s += 1) {
        const seg = segs[s];
        const bucket = result.get(seg.dateKey);
        if (!bucket) continue;
        bucket.sleepSegments.push(seg);
        bucket.summary.totalSleepSec += seg.durationSec;
        bucket.summary.nightSleepSec += seg.nightSec;
        bucket.summary.daySleepSec += seg.daySec;
        const sleepTag = seg.isCrossFromPrev
          ? '跨夜續瞓'
          : (seg.isCrossToNext ? '入夜拆段' : (seg.sleepKind === 'night' ? '夜睡' : '小睡'));
        bucket.events.push({
          record: r, isSleep: true, sleepKind: seg.sleepKind, hasDuration: true,
          startHour: seg.startHour, endHour: seg.endHour, hourFloat: seg.startHour,
          durationSec: seg.durationSec, timeLabel: seg.startLabel + '–' + seg.endLabel,
          isCrossFromPrev: seg.isCrossFromPrev, isCrossToNext: seg.isCrossToNext,
          shortText: sleepTag + ' · ' + formatDurationLabel(seg.durationSec)
        });
      }
    } else if (r.category === 'feed' && Number.isFinite(r.startTime) && Number.isFinite(r.endTime) && r.endTime > r.startTime) {
      if (r.endTime <= minStart && r.timestamp < minStart) continue;
      if (r.startTime >= maxEnd && r.timestamp >= maxEnd) continue;
      const tsDk = toLocalDateKey(r.timestamp);
      const tsBucket = result.get(tsDk);
      if (tsBucket) {
        tsBucket.summary.feedCount += 1;
        tsBucket.summary.totalMilkMl += r.amountMl || 0;
      }
      const fSegs = getCachedRecordIntervalSplits(r);
      for (let s = 0; s < fSegs.length; s += 1) {
        const seg = fSegs[s];
        const bucket = result.get(seg.dateKey);
        if (!bucket) continue;
        bucket.events.push({
          record: r, hasDuration: true,
          startHour: seg.startHour, endHour: seg.endHour, hourFloat: seg.startHour,
          durationSec: seg.durationSec, timeLabel: seg.startLabel + '–' + seg.endLabel,
          isCrossFromPrev: seg.isCrossFromPrev, isCrossToNext: seg.isCrossToNext,
          shortText: formatRecordShortSummary(r)
        });
      }
    } else if (r.timestamp >= minStart && r.timestamp < maxEnd) {
      const dk = toLocalDateKey(r.timestamp);
      const bucket = result.get(dk);
      if (!bucket) continue;
      const b = boundsMap.get(dk);
      const hourFloat = b ? Math.max(0, Math.min(23.98, (r.timestamp - b.start) / 3600000)) : 0;
      bucket.events.push({
        record: r, hasDuration: false,
        startHour: hourFloat, endHour: hourFloat, hourFloat, durationSec: 0,
        timeLabel: formatTimeHM(r.timestamp),
        isCrossFromPrev: false, isCrossToNext: false,
        shortText: formatRecordShortSummary(r)
      });
      if (r.category === 'feed') {
        bucket.summary.feedCount += 1;
        bucket.summary.totalMilkMl += r.amountMl || 0;
      } else if (r.category === 'diaper') {
        if (r.diaperType === 'wet' || r.diaperType === 'both') bucket.summary.wetCount += 1;
        if (r.diaperType === 'dirty' || r.diaperType === 'both') bucket.summary.dirtyCount += 1;
      } else if (r.category === 'health') {
        if (r.tempC != null && r.timestamp > bucket.summary._latestTempTs) {
          bucket.summary.latestTempC = r.tempC;
          bucket.summary._latestTempTs = r.timestamp;
        }
        if (r.weightKg != null && r.timestamp > bucket.summary._latestWeightTs) {
          bucket.summary.latestWeightKg = r.weightKg;
          bucket.summary._latestWeightTs = r.timestamp;
        }
      }
    }
  }

  result.forEach((bucket) => {
    bucket.sleepSegments.sort((a, b) => a.segStart - b.segStart);
    bucket.events.sort((a, b) => {
      if (a.startHour !== b.startHour) return a.startHour - b.startHour;
      return (b.endHour - b.startHour) - (a.endHour - a.startHour);
    });
    delete bucket.summary._latestTempTs;
    delete bucket.summary._latestWeightTs;
  });

  return result;
}

/**
 * 24H 時間線方案 B 按小時分桶引擎（每小時自動撐高全闊排列＋左欄保留睡眠色帶）
 */
export function buildHourlyTimelineBuckets(tl) {
  const buckets = [];
  for (let h = 0; h < 24; h += 1) {
    buckets.push({
      hour: h,
      sleepBands: [],
      events: []
    });
  }
  if (!tl || typeof tl !== 'object') return buckets;

  const sleepSegs = Array.isArray(tl.sleepSegments) ? tl.sleepSegments : [];
  for (let i = 0; i < sleepSegs.length; i += 1) {
    const seg = sleepSegs[i];
    const startH = Math.max(0, Math.min(23, Math.floor(seg.startHour)));
    const endH = Math.max(startH, Math.min(23, Math.floor(Math.max(seg.startHour, seg.endHour - 0.0001))));
    for (let h = startH; h <= endH; h += 1) {
      buckets[h].sleepBands.push(seg);
    }
  }

  const events = Array.isArray(tl.events) ? tl.events : [];
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const h = Math.max(0, Math.min(23, Math.floor(ev.startHour)));
    buckets[h].events.push(ev);
  }

  for (let h = 0; h < 24; h += 1) {
    buckets[h].events.sort((a, b) => {
      if (a.startHour !== b.startHour) return a.startHour - b.startHour;
      return ((a.record && a.record.timestamp) || 0) - ((b.record && b.record.timestamp) || 0);
    });
  }

  return buckets;
}

/* ==========================================================================
   2. Filtering, History Grouping, Dashboard & O(N) Chart Series
   ========================================================================== */

export function filterRecords(allRecords, options = {}) {
  const active = getActiveRecords(allRecords);
  const category = options.category || 'all';
  const range = options.range || 'today';
  const selectedDateKey = options.selectedDateKey || '';
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const todayKey = toLocalDateKey(nowMs);

  const yKey = range === 'yesterday' ? shiftDateKey(todayKey, -1) : '';
  const min3 = range === '3d' ? shiftDateKey(todayKey, -2) : '';
  const min7 = range === '7d' ? shiftDateKey(todayKey, -6) : '';
  const targetDate = (range === 'date' || range === 'selected')
    ? (parseLocalDateKey(selectedDateKey) ? selectedDateKey : todayKey)
    : '';

  const todayBounds = getLocalDayBounds(todayKey);
  let rangeStart = -Infinity;
  let rangeEnd = Infinity;
  if (range === 'today' && todayBounds) {
    rangeStart = todayBounds.start; rangeEnd = todayBounds.end;
  } else if (range === 'yesterday') {
    const yb = getLocalDayBounds(yKey);
    if (yb) { rangeStart = yb.start; rangeEnd = yb.end; }
  } else if (range === '3d') {
    const sb = getLocalDayBounds(min3);
    if (sb && todayBounds) { rangeStart = sb.start; rangeEnd = todayBounds.end; }
  } else if (range === '7d') {
    const sb = getLocalDayBounds(min7);
    if (sb && todayBounds) { rangeStart = sb.start; rangeEnd = todayBounds.end; }
  } else if (range === 'date' || range === 'selected') {
    const tb = getLocalDayBounds(targetDate);
    if (tb) { rangeStart = tb.start; rangeEnd = tb.end; }
  }

  return active.filter((r) => {
    if (category !== 'all' && r.category !== category) return false;
    if (range === 'all') return true;
    const inTs = r.timestamp >= rangeStart && r.timestamp < rangeEnd;
    if (inTs) return true;
    if (r.category === 'sleep' && r.startTime) {
      return r.startTime >= rangeStart && r.startTime < rangeEnd;
    }
    return false;
  });
}

export function getDiaperPhotosForDate(allRecords, dateKey) {
  const active = getActiveRecords(allRecords);
  const target = parseLocalDateKey(dateKey) ? dateKey : toLocalDateKey(Date.now());
  return sortRecordsAsc(active.filter((r) => (
    r.category === 'diaper' && Boolean(r.photoId) && toLocalDateKey(r.timestamp) === target
  )));
}

export function groupHistoryByDay(filteredRecords, options = {}) {
  const map = new Map();
  const list = Array.isArray(filteredRecords) ? filteredRecords : [];
  const anchorKey = options && typeof options.anchorDateKey === 'string' && parseLocalDateKey(options.anchorDateKey)
    ? options.anchorDateKey
    : '';

  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    let dayKey = toLocalDateKey(r.timestamp);
    if (anchorKey && dayKey !== anchorKey && r.startTime && toLocalDateKey(r.startTime) === anchorKey) {
      dayKey = anchorKey;
    }
    if (!map.has(dayKey)) map.set(dayKey, []);
    map.get(dayKey).push(r);
  }

  const sortedDayKeys = Array.from(map.keys()).sort((a, b) => (a < b ? 1 : (a > b ? -1 : 0)));

  return sortedDayKeys.map((dayKey) => ({
    dateKey: dayKey,
    records: sortRecordsAsc(map.get(dayKey))
  }));
}

let _cachedDashRecordsRef = null;
let _cachedDashTodayKey = '';
let _cachedDashBase = null;

function computeDashboardRecordBase(allRecords, todayKey) {
  if (allRecords === _cachedDashRecordsRef && todayKey === _cachedDashTodayKey && _cachedDashBase) {
    return _cachedDashBase;
  }
  const active = getActiveRecords(allRecords);
  const todayBounds = getLocalDayBounds(todayKey);
  const startMs = todayBounds ? todayBounds.start : -Infinity;
  const endMs = todayBounds ? todayBounds.end : Infinity;

  let todayMl = 0;
  let todayFeedCount = 0;
  let todayWet = 0;
  let todayDirty = 0;
  let latestFeed = null;
  let latestBreast = null;
  let latestSleep = null;
  let latestWeight = null;
  let latestHeight = null;
  let latestHead = null;
  let latestAny = null;

  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    const ts = r.timestamp;
    const isToday = ts >= startMs && ts < endMs;
    if (!latestAny || ts > latestAny.timestamp) latestAny = r;

    if (r.category === 'feed') {
      if (!latestFeed || ts > latestFeed.timestamp) latestFeed = r;
      if ((r.feedMode === 'breast' || r.milkType === 'direct') && (!latestBreast || ts > latestBreast.timestamp)) {
        latestBreast = r;
      }
      if (isToday) {
        todayFeedCount += 1;
        todayMl += r.amountMl || 0;
      }
    } else if (r.category === 'sleep') {
      if (!latestSleep || ts > latestSleep.timestamp) latestSleep = r;
    } else if (r.category === 'diaper' && isToday) {
      if (r.diaperType === 'wet' || r.diaperType === 'both') todayWet += 1;
      if (r.diaperType === 'dirty' || r.diaperType === 'both') todayDirty += 1;
    } else if (r.category === 'health') {
      if (r.weightKg != null && (!latestWeight || ts > latestWeight.timestamp)) latestWeight = r;
      if (r.heightCm != null && (!latestHeight || ts > latestHeight.timestamp)) latestHeight = r;
      if (r.headCm != null && (!latestHead || ts > latestHead.timestamp)) latestHead = r;
    }
  }

  _cachedDashRecordsRef = allRecords;
  _cachedDashTodayKey = todayKey;
  _cachedDashBase = {
    active,
    todayMl, todayFeedCount, todayWet, todayDirty,
    latestFeed, latestBreast, latestSleep,
    latestWeight, latestHeight, latestHead, latestAny
  };
  return _cachedDashBase;
}

export function computeDashboardSummary(allRecords, timers, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const todayKey = toLocalDateKey(now);
  const base = computeDashboardRecordBase(allRecords, todayKey);

  let sleepStateLabel = '--';
  const sleepTimer = timers && timers.sleep ? sanitizeTimerState(timers.sleep) : createIdleTimer(0);
  if (sleepTimer.status === 'running') {
    const mins = Math.floor(getTimerElapsedMs(sleepTimer, now) / 60000);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    sleepStateLabel = '瞓緊 ' + (h > 0 ? h + 'h' + m + 'm' : m + 'm');
  } else if (base.latestSleep) {
    const awakeMin = Math.max(0, Math.floor((now - base.latestSleep.timestamp) / 60000));
    const h = Math.floor(awakeMin / 60);
    const m = awakeMin % 60;
    sleepStateLabel = awakeMin < 1 ? '剛起身' : '清醒 ' + (h > 0 ? h + 'h' + m + 'm' : m + 'm');
  } else {
    sleepStateLabel = '清醒中';
  }

  let latestCompleted = null;
  if (base.latestAny && base.latestAny.timestamp <= now) {
    latestCompleted = base.latestAny;
  } else {
    for (let i = 0; i < base.active.length; i += 1) {
      const r = base.active[i];
      if (r.timestamp <= now && (!latestCompleted || r.timestamp > latestCompleted.timestamp)) {
        latestCompleted = r;
      }
    }
    if (!latestCompleted) latestCompleted = base.latestAny;
  }

  return {
    todayKey,
    sinceFeedLabel: base.latestFeed ? formatSinceLabel(base.latestFeed.timestamp, now) : '--',
    sleepStateLabel,
    todayMl: base.todayMl,
    todayFeedCount: base.todayFeedCount,
    todayWet: base.todayWet,
    todayDirty: base.todayDirty,
    latestBreast: base.latestBreast,
    latestRecord: latestCompleted,
    latestWeight: base.latestWeight,
    latestHeight: base.latestHeight,
    latestHead: base.latestHead
  };
}

/**
 * 篩選今日起及未來 N 日內嘅「睇醫生／覆診」預約記錄（由最近排至最遠）
 * @param {any[]} allRecords
 * @param {number} [nowMs]
 * @param {number} [withinDays] 傳入 null/undefined/Infinity 代表列出全部未來預約
 */
export function getUpcomingDoctorAppointments(allRecords, nowMs, withinDays) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const todayKey = toLocalDateKey(now);
  const todayDate = parseLocalDateKey(todayKey);
  if (!todayDate) return [];
  const capDays = Number.isFinite(withinDays) ? Math.max(0, Math.floor(withinDays)) : Infinity;

  const list = [];
  const active = getActiveRecords(allRecords);
  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (!r || r.category !== 'more' || r.subType !== 'doctor') continue;
    if (!Number.isFinite(r.timestamp) || r.timestamp <= now) continue;
    const dateKey = toLocalDateKey(r.timestamp);
    const apptDate = parseLocalDateKey(dateKey);
    if (!apptDate) continue;
    const daysLeft = Math.round((apptDate.getTime() - todayDate.getTime()) / 86400000);
    if (daysLeft < 0 || daysLeft > capDays) continue;

    let relativeLabel = daysLeft + '日後';
    if (daysLeft === 0) relativeLabel = '今日';
    else if (daysLeft === 1) relativeLabel = '聽日';
    else if (daysLeft === 2) relativeLabel = '後日';

    list.push({
      record: r,
      dateKey,
      timeHM: formatTimeHM(r.timestamp),
      daysLeft,
      relativeLabel,
      shortDate: (apptDate.getMonth() + 1) + '月' + apptDate.getDate() + '日',
      summary: (r.detailText || r.note || '睇醫生／覆診').trim()
    });
  }

  list.sort((a, b) => a.record.timestamp - b.record.timestamp);
  return list;
}

export function computeChartSeries(allRecords, daysCount, nowMs) {
  const days = Math.max(1, Math.min(60, Number(daysCount) || 7));
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const todayKey = toLocalDateKey(now);
  const active = getActiveRecords(allRecords);

  const dailyIndex = buildDailySummaryIndex(active);

  const dateKeys = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    dateKeys.push(shiftDateKey(todayKey, -i));
  }

  const minDateKey = dateKeys[0];
  const minBounds = getLocalDayBounds(minDateKey);
  const minStartMs = minBounds ? minBounds.start : -Infinity;
  const maxBounds = getLocalDayBounds(todayKey);
  const maxEndMs = maxBounds ? maxBounds.end : Infinity;
  let totalSleepSecSum = 0;

  const milkByDay = [];
  const sleepByDay = [];
  const diaperByDay = [];
  let totalMilk = 0;
  let totalFeeds = 0;
  let milkDaysActive = 0;
  let sleepDaysActive = 0;
  let totalWet = 0;
  let totalDirty = 0;
  let diaperDaysActive = 0;

  const feedsByDay = new Map();
  const healthRecords = [];
  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (!r) continue;
    if (r.category === 'feed') {
      if (r.timestamp >= minStartMs && r.timestamp < maxEndMs) {
        const dk = toLocalDateKey(r.timestamp);
        if (dk) {
          if (!feedsByDay.has(dk)) feedsByDay.set(dk, []);
          feedsByDay.get(dk).push(r);
        }
      }
    } else if (r.category === 'health') {
      healthRecords.push(r);
    }
  }

  for (let i = 0; i < dateKeys.length; i += 1) {
    const dk = dateKeys[i];
    const s = dailyIndex.get(dk) || createEmptyDayBucket();
    const rawDayFeeds = feedsByDay.get(dk) || [];
    let directCount = 0;
    const dayMeals = rawDayFeeds
      .slice()
      .sort((a, b) => a.timestamp - b.timestamp)
      .filter((r) => {
        if ((r.amountMl || 0) > 0) return true;
        directCount += 1;
        return false;
      })
      .map((r) => ({
        amountMl: r.amountMl || 0,
        milkType: r.milkType || 'formula',
        timestamp: r.timestamp
      }));

    milkByDay.push({
      dateKey: dk,
      label: dk.slice(5),
      value: s.totalMilkMl,
      formulaMl: s.formulaMl,
      breastMl: s.breastMl,
      mixedMl: s.mixedMl,
      feedCount: s.feedCount,
      directCount,
      meals: dayMeals
    });
    if (s.totalMilkMl > 0 || s.feedCount > 0) {
      totalMilk += s.totalMilkMl;
      totalFeeds += s.feedCount;
      milkDaysActive += 1;
    }

    const nightH = Math.round((s.nightSleepSec / 3600) * 10) / 10;
    const dayH = Math.round((s.daySleepSec / 3600) * 10) / 10;
    const totH = Math.round((s.totalSleepSec / 3600) * 10) / 10;
    sleepByDay.push({ dateKey: dk, label: dk.slice(5), nightH, dayH, totalH: totH });
    if (s.totalSleepSec > 0) {
      totalSleepSecSum += s.totalSleepSec;
      sleepDaysActive += 1;
    }

    diaperByDay.push({ dateKey: dk, label: dk.slice(5), wet: s.wetCount, dirty: s.dirtyCount });
    if (s.wetCount > 0 || s.dirtyCount > 0) {
      totalWet += s.wetCount;
      totalDirty += s.dirtyCount;
      diaperDaysActive += 1;
    }
  }

  // 當日每次累計奶量（若今日未有記錄，退而顯示最近一個有食奶嘅日子）
  let cumulativeDateKey = todayKey;
  if (!feedsByDay.has(cumulativeDateKey)) {
    for (let i = dateKeys.length - 1; i >= 0; i -= 1) {
      if (feedsByDay.has(dateKeys[i])) {
        cumulativeDateKey = dateKeys[i];
        break;
      }
    }
  }
  const cumDayFeeds = (feedsByDay.get(cumulativeDateKey) || []).slice().sort((a, b) => a.timestamp - b.timestamp);
  let cumRunning = 0;
  const milkCumulative = cumDayFeeds.map((r) => {
    const amountMl = r.amountMl || 0;
    cumRunning += amountMl;
    return {
      timeLabel: formatTimeHM(r.timestamp),
      amountMl,
      milkType: r.milkType || 'formula',
      isDirect: amountMl <= 0,
      cumulativeMl: cumRunning
    };
  });

  healthRecords.sort((a, b) => a.timestamp - b.timestamp);

  const tempPoints = [];
  const weightAll = [];
  const heightAll = [];
  const headAll = [];

  for (let i = 0; i < healthRecords.length; i += 1) {
    const r = healthRecords[i];
    const dk = toLocalDateKey(r.timestamp);
    const lbl = dk.slice(5);
    if (r.tempC != null && dk >= minDateKey && dk <= todayKey) tempPoints.push({ dateKey: dk, label: lbl, value: r.tempC });
    if (r.weightKg != null) weightAll.push({ dateKey: dk, label: lbl, value: r.weightKg });
    if (r.heightCm != null) heightAll.push({ dateKey: dk, label: lbl, value: r.heightCm });
    if (r.headCm != null) headAll.push({ dateKey: dk, label: lbl, value: r.headCm });
  }

  return {
    days,
    milkByDay,
    avgMilkMl: milkDaysActive > 0 ? Math.round(totalMilk / milkDaysActive) : 0,
    avgFeedCount: milkDaysActive > 0 ? Math.round((totalFeeds / milkDaysActive) * 10) / 10 : 0,
    cumulativeDateKey,
    milkCumulative,
    sleepByDay,
    avgSleepHrs: sleepDaysActive > 0 ? Math.round(((totalSleepSecSum / 3600) / sleepDaysActive) * 10) / 10 : 0,
    diaperByDay,
    tempPoints,
    growth: {
      weightKg: weightAll.slice(-12),
      heightCm: heightAll.slice(-12),
      headCm: headAll.slice(-12)
    },
    diaperStats: {
      daysWithData: diaperDaysActive,
      avgWet: diaperDaysActive > 0 ? Math.round((totalWet / diaperDaysActive) * 10) / 10 : 0,
      avgDirty: diaperDaysActive > 0 ? Math.round((totalDirty / diaperDaysActive) * 10) / 10 : 0
    }
  };
}

const DEFAULT_MILK_ML_KEY = 'bb_default_milk_ml_v1';
export const DEFAULT_MILK_EVENT = 'bb:default-milk-changed';

export function getDefaultMilkMl() {
  try {
    const raw = Number.parseInt(localStorage.getItem(DEFAULT_MILK_ML_KEY) || '', 10);
    if (Number.isFinite(raw) && raw >= LIMITS.minMl && raw <= LIMITS.maxMl) return raw;
  } catch (_) {}
  return 60;
}

export function saveDefaultMilkMl(val) {
  const num = Number.parseInt(String(val || ''), 10);
  if (!Number.isFinite(num) || num < LIMITS.minMl || num > LIMITS.maxMl) return null;
  try {
    localStorage.setItem(DEFAULT_MILK_ML_KEY, String(num));
  } catch (_) {}
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(DEFAULT_MILK_EVENT, { detail: { ml: num } }));
  }
  return num;
}

const QUICK_ML_PRESETS_KEY = 'bb_quick_ml_presets_v1';
const QUICK_ML_EVENT = 'bb:qml-changed';
const QUICK_SETTINGS_UPDATED_KEY = 'bb_quick_settings_updated_at_v1';
export const QUICK_SETTINGS_DIRTY_EVENT = 'bb:quick-settings-dirty';
export const DEFAULT_QUICK_ML_PRESETS = Object.freeze([30, 60, 90, 120, 180, 240]);
export const MAX_QUICK_ML_PRESETS = 6;

let isApplyingRemoteQuickSettings = false;

function readQuickSettingsUpdatedAt() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const n = Number(localStorage.getItem(QUICK_SETTINGS_UPDATED_KEY) || 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch (_) {
    return 0;
  }
}

function markQuickSettingsMutated() {
  if (isApplyingRemoteQuickSettings) return;
  const nextUpd = Math.max(Date.now(), readQuickSettingsUpdatedAt() + 1);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUICK_SETTINGS_UPDATED_KEY, String(nextUpd));
    }
  } catch (_) {}
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(QUICK_SETTINGS_DIRTY_EVENT, { detail: { updatedAt: nextUpd } }));
    }
  } catch (_) {}
}

function normalizeQuickMlList(list) {
  if (!Array.isArray(list)) return DEFAULT_QUICK_ML_PRESETS.slice();
  const seen = new Set();
  const clean = [];
  for (let i = 0; i < list.length; i += 1) {
    const n = Number.parseInt(String(list[i] ?? ''), 10);
    if (!Number.isFinite(n) || n < LIMITS.minMl || n > LIMITS.maxMl || seen.has(n)) continue;
    seen.add(n);
    clean.push(n);
    if (clean.length >= MAX_QUICK_ML_PRESETS) break;
  }
  if (clean.length === 0) return DEFAULT_QUICK_ML_PRESETS.slice();
  clean.sort((a, b) => a - b);
  return clean;
}

export function getQuickMlPresets() {
  try {
    const raw = localStorage.getItem(QUICK_ML_PRESETS_KEY);
    if (raw) return normalizeQuickMlList(JSON.parse(raw));
  } catch (_) {}
  return DEFAULT_QUICK_ML_PRESETS.slice();
}

export function saveQuickMlPresets(list) {
  const clean = normalizeQuickMlList(list);
  try {
    localStorage.setItem(QUICK_ML_PRESETS_KEY, JSON.stringify(clean));
  } catch (_) {}
  markQuickSettingsMutated();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(QUICK_ML_EVENT));
  }
  return clean;
}

export function resetQuickMlPresets() {
  try {
    localStorage.removeItem(QUICK_ML_PRESETS_KEY);
  } catch (_) {}
  markQuickSettingsMutated();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(QUICK_ML_EVENT));
  }
  return DEFAULT_QUICK_ML_PRESETS.slice();
}

export function createQuickMlPresetsWidget({ getValue, setValue }) {
  const wrap = el('div', { class: 'qml-wrap' });
  let currentButtons = [];

  const syncPressed = () => {
    const cur = String(getValue() || '').trim();
    for (let i = 0; i < currentButtons.length; i += 1) {
      const b = currentButtons[i];
      b.setAttribute('aria-pressed', String(b.getAttribute('data-ml') === cur));
    }
  };

  function draw() {
    clearEl(wrap);
    currentButtons = [];
    const presets = getQuickMlPresets();
    const curVal = String(getValue() || '').trim();

    const grid = el('div', { class: 'quick-ml-grid', role: 'group', 'aria-label': '常用奶量快捷鍵' },
      presets.map((ml) => {
        const btn = el('button', {
          type: 'button',
          class: 'ml-chip',
          'data-ml': String(ml),
          'aria-pressed': String(curVal === String(ml)),
          text: String(ml),
          onClick: () => {
            setValue(String(ml));
            syncPressed();
          }
        });
        currentButtons.push(btn);
        return btn;
      })
    );
    wrap.appendChild(grid);
  }

  const onSync = () => {
    if (!wrap.isConnected) {
      window.removeEventListener(QUICK_ML_EVENT, onSync);
      return;
    }
    draw();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(QUICK_ML_EVENT, onSync);
  }

  draw();
  wrap.syncPressed = syncPressed;
  return wrap;
}

/* ==========================================================================
   Pump Milk Slider Step & Shared Slider Builders (v1.5.7s)
   ========================================================================== */

const PUMP_SLIDER_STEP_KEY = 'bb_pump_slider_step_v1';
export const PUMP_SLIDER_STEP_EVENT = 'bb:pump-step-changed';
export const DEFAULT_PUMP_SLIDER_STEP = 5;
export const PUMP_SLIDER_STEP_PRESETS = Object.freeze([1, 5, 10]);

export function getPumpSliderStep() {
  try {
    const raw = Number.parseInt(localStorage.getItem(PUMP_SLIDER_STEP_KEY) || '', 10);
    if (Number.isInteger(raw) && raw >= 1 && raw <= 50) return raw;
  } catch (_) {}
  return DEFAULT_PUMP_SLIDER_STEP;
}

export function savePumpSliderStep(val) {
  const str = String(val ?? '').trim();
  if (!/^\d+$/.test(str)) return null;
  const n = Number.parseInt(str, 10);
  if (!Number.isInteger(n) || n < 1 || n > 50) return null;
  try {
    localStorage.setItem(PUMP_SLIDER_STEP_KEY, String(n));
  } catch (_) {}
  markQuickSettingsMutated();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(PUMP_SLIDER_STEP_EVENT, { detail: { step: n } }));
  }
  return n;
}

export function createPumpMlSliderField({ id, label, value = '', onChange }) {
  const parseMl = (raw) => {
    const cleaned = String(raw ?? '').replace(/[^\d]/g, '');
    if (!cleaned) return 0;
    const n = Number.parseInt(cleaned, 10);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(LIMITS.maxPumpSideMl, n);
  };

  const initNum = parseMl(value);
  let sliderMax = initNum > 250 ? LIMITS.maxPumpSideMl : 250;

  const stepHint = el('span', { class: 'field-hint', text: '每格 ' + getPumpSliderStep() + ' ml' });
  const textInput = el('input', {
    id,
    type: 'text',
    inputmode: 'numeric',
    placeholder: '0',
    value: value !== undefined && value !== null ? String(value) : ''
  });
  const scaleMid = el('span', { text: String(Math.round(sliderMax / 2)) });
  const scaleMax = el('span', { text: sliderMax + ' ml' });
  const slider = el('input', {
    type: 'range',
    class: 'pump-range-slider',
    min: '0',
    max: String(sliderMax),
    step: String(getPumpSliderStep()),
    value: String(initNum),
    'aria-label': label + '拉桿'
  });

  const updateScale = (nextMax) => {
    sliderMax = nextMax;
    slider.max = String(nextMax);
    scaleMid.textContent = String(Math.round(nextMax / 2));
    scaleMax.textContent = nextMax + ' ml';
  };

  textInput.addEventListener('input', (e) => {
    const rawVal = e.target.value;
    if (typeof onChange === 'function') onChange(rawVal);
    const n = parseMl(rawVal);
    if (n > 250 && sliderMax !== LIMITS.maxPumpSideMl) {
      updateScale(LIMITS.maxPumpSideMl);
    }
    slider.value = String(n);
  });

  const syncFromSlider = () => {
    const v = Number(slider.value) || 0;
    const nextStr = v > 0 ? String(v) : '';
    textInput.value = nextStr;
    if (typeof onChange === 'function') onChange(nextStr);
  };
  slider.addEventListener('input', syncFromSlider);
  slider.addEventListener('change', syncFromSlider);

  const field = el('div', { class: 'form-field pump-ml-field' }, [
    el('div', { class: 'pump-ml-head' }, [
      el('label', { for: id, text: label }),
      stepHint
    ]),
    textInput,
    slider,
    el('div', { class: 'pump-range-scale', 'aria-hidden': 'true' }, [
      el('span', { text: '0' }),
      scaleMid,
      scaleMax
    ])
  ]);

  const onStepChanged = (e) => {
    if (!field.isConnected) {
      window.removeEventListener(PUMP_SLIDER_STEP_EVENT, onStepChanged);
      return;
    }
    const nextStep = e && e.detail && Number.isInteger(e.detail.step)
      ? e.detail.step
      : getPumpSliderStep();
    slider.step = String(nextStep);
    stepHint.textContent = '每格 ' + nextStep + ' ml';
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(PUMP_SLIDER_STEP_EVENT, onStepChanged);
  }

  return field;
}

export function createPumpStepControl({ toast = null } = {}) {
  const pillBtns = [];
  const customInput = el('input', {
    type: 'text',
    inputmode: 'numeric',
    maxlength: '2',
    class: 'pump-step-input',
    placeholder: '自訂',
    'aria-label': '自訂泵奶拉桿每格 ml'
  });

  const syncUI = (stepVal) => {
    const cur = Number.isInteger(stepVal) ? stepVal : getPumpSliderStep();
    pillBtns.forEach(([p, btn]) => {
      btn.setAttribute('aria-pressed', String(cur === p));
    });
    customInput.value = PUMP_SLIDER_STEP_PRESETS.includes(cur) ? '' : String(cur);
  };

  PUMP_SLIDER_STEP_PRESETS.forEach((p) => {
    const btn = el('button', {
      type: 'button',
      class: 'pump-step-pill',
      'data-pump-step': String(p),
      'aria-pressed': String(getPumpSliderStep() === p),
      text: p + ' ml',
      onClick: () => {
        savePumpSliderStep(p);
        syncUI(p);
        if (typeof toast === 'function') toast('已設泵奶拉桿每格為 ' + p + ' ml');
      }
    });
    pillBtns.push([p, btn]);
  });

  const commitCustom = () => {
    const raw = customInput.value.trim();
    if (!raw) {
      syncUI(getPumpSliderStep());
      return;
    }
    const saved = savePumpSliderStep(raw);
    if (!saved) {
      if (typeof toast === 'function') toast('請輸入 1–50 之間嘅整數 ml');
      syncUI(getPumpSliderStep());
      return;
    }
    syncUI(saved);
    if (typeof toast === 'function') toast('已設泵奶拉桿每格為 ' + saved + ' ml');
  };

  customInput.addEventListener('change', commitCustom);
  customInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCustom();
      customInput.blur();
    }
  });

  const bar = el('div', { class: 'pump-step-bar', role: 'group', 'aria-label': '設定泵奶拉桿每格數值' }, [
    el('span', { text: '拉桿每格' }),
    ...pillBtns.map(([, btn]) => btn),
    customInput,
    el('span', { text: 'ml' })
  ]);

  syncUI(getPumpSliderStep());

  const onStepChanged = (e) => {
    if (!bar.isConnected) {
      window.removeEventListener(PUMP_SLIDER_STEP_EVENT, onStepChanged);
      return;
    }
    const nextStep = e && e.detail && Number.isInteger(e.detail.step)
      ? e.detail.step
      : getPumpSliderStep();
    syncUI(nextStep);
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(PUMP_SLIDER_STEP_EVENT, onStepChanged);
  }

  return bar;
}

/* ==========================================================================
   3. v1.3 Baby Age Calculation & WHO Growth Percentile Engine (0–36 Months)
   ========================================================================== */

export function normalizeBabyProfile(raw) {
  if (!raw || typeof raw !== 'object') {
    return { birthDate: '', sex: 'boy', updatedAt: 0 };
  }
  const birthDate = typeof raw.birthDate === 'string' && parseLocalDateKey(raw.birthDate)
    ? raw.birthDate
    : '';
  const sex = raw.sex === 'girl' ? 'girl' : 'boy';
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0;
  return { birthDate, sex, updatedAt };
}

export function mergeBabyProfile(localP, remoteP) {
  const loc = normalizeBabyProfile(localP);
  const rem = normalizeBabyProfile(remoteP);
  if (rem.updatedAt > loc.updatedAt) return rem;
  if (loc.updatedAt > rem.updatedAt) return loc;
  if (!loc.birthDate && rem.birthDate) return rem;
  return loc;
}

export function buildDefaultBagListFor(scenarioId) {
  const src = BAG_DEFAULT_ITEMS[scenarioId] || [];
  return src.map((it) => ({
    id: it.id,
    title: it.title,
    note: it.note || '',
    checked: false,
    isCustom: false
  }));
}

export function buildDefaultNewbornTodos() {
  return NEWBORN_TODO_DEFAULT_ITEMS.map((it) => ({
    id: it.id,
    title: it.title,
    note: it.note || '',
    checked: false,
    isCustom: false
  }));
}

export function normalizeBagChecklist(raw) {
  const validScenarioIds = BAG_SCENARIOS.map((s) => s.id);
  const hasSavedObj = Boolean(raw && typeof raw === 'object');
  const activeScenario = hasSavedObj && validScenarioIds.includes(raw.activeScenario)
    ? raw.activeScenario
    : 'clinic';
  const updatedAt = hasSavedObj && Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0;
  const srcLists = hasSavedObj && raw.lists && typeof raw.lists === 'object' ? raw.lists : {};
  const lists = { clinic: [], outing: [], overnight: [] };

  validScenarioIds.forEach((key) => {
    const arr = srcLists[key];
    if (Array.isArray(arr) && (arr.length > 0 || updatedAt > 0)) {
      lists[key] = arr
        .filter((it) => it && typeof it.title === 'string' && it.title.trim())
        .map((it) => ({
          id: typeof it.id === 'string' && it.id ? it.id.slice(0, LIMITS.maxIdLen) : generateId('bag'),
          title: sanitizeText(it.title, 48),
          note: sanitizeText(it.note || '', LIMITS.maxNoteLen),
          checked: Boolean(it.checked),
          isCustom: Boolean(it.isCustom)
        }));
    } else {
      lists[key] = buildDefaultBagListFor(key);
    }
  });

  const newbornTodosInitialized = Boolean(hasSavedObj && (raw.newbornTodosInitialized || Array.isArray(raw.newbornTodos)));
  let newbornTodos = [];
  if (Array.isArray(raw && raw.newbornTodos) && (raw.newbornTodos.length > 0 || newbornTodosInitialized)) {
    newbornTodos = raw.newbornTodos
      .filter((it) => it && typeof it.title === 'string' && it.title.trim())
      .map((it) => ({
        id: typeof it.id === 'string' && it.id ? it.id.slice(0, LIMITS.maxIdLen) : generateId('nb'),
        title: sanitizeText(it.title, 48),
        note: sanitizeText(it.note || '', LIMITS.maxNoteLen),
        checked: Boolean(it.checked),
        isCustom: Boolean(it.isCustom)
      }));
  } else {
    newbornTodos = buildDefaultNewbornTodos();
  }

  return { activeScenario, lists, newbornTodos, newbornTodosInitialized, updatedAt };
}

export function mergeBagChecklist(localBag, remoteBag) {
  const loc = normalizeBagChecklist(localBag);
  const rem = normalizeBagChecklist(remoteBag);
  if (rem.updatedAt > loc.updatedAt) return rem;
  if (rem.updatedAt === loc.updatedAt && rem.newbornTodos.length > loc.newbornTodos.length) {
    return rem;
  }
  return loc;
}

/**
 * 建立全庫 JSON 備份結構（與 Google Drive backup-latest.json 完全相容，可供離線匯出或還原）
 */
export function buildFullBackupPayload({
  records = [],
  growth = [],
  timers = null,
  customTypes = [],
  handover = null,
  babyProfile = null,
  bagChecklist = null,
  diaperTracker = null,
  quickSettings = null,
  deviceName = ''
} = {}) {
  const activeRecords = getActiveRecords((Array.isArray(records) ? records : []).map(normalizeRecord).filter(Boolean));
  const activeGrowth = (Array.isArray(growth) ? growth : [])
    .map(normalizeGrowthItem)
    .filter((g) => g && !g.deletedAt);
  const now = Date.now();
  const cleanDiaper = normalizeDiaperTracker(diaperTracker);

  return {
    version: APP_VERSION,
    exportedAt: now,
    exportedBy: sanitizeText(deviceName || '本機備份', 24) || '本機備份',
    recordCount: activeRecords.length,
    growthCount: activeGrowth.length,
    records: sortRecordsDesc(activeRecords),
    growth: activeGrowth,
    state: {
      timers: timers || undefined,
      customTypes: (Array.isArray(customTypes) ? customTypes : []).map(normalizeCustomType).filter(Boolean),
      handover: normalizeHandover(handover),
      babyProfile: normalizeBabyProfile(babyProfile),
      bagChecklist: normalizeBagChecklist(bagChecklist),
      diaperTracker: {
        ...cleanDiaper,
        prices: cleanDiaper.prices.filter((p) => p && !p.deletedAt),
        stocks: cleanDiaper.stocks.filter((s) => s && !s.deletedAt)
      },
      quickSettings: normalizeQuickSettings(quickSettings)
    }
  };
}

/**
 * 解析並無損合併雲端或本機 JSON 全庫備份（復原已誤刪項目，同時保留本機更新嘅新增記錄）
 */
export function parseAndMergeBackupSnapshot(current, rawSnapshot, nowMs) {
  let parsed = rawSnapshot;
  if (typeof rawSnapshot === 'string') {
    try {
      parsed = JSON.parse(rawSnapshot);
    } catch (_) {
      return { valid: false, error: '備份檔並非有效 JSON 格式' };
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: '備份內容為空或格式無效' };
  }

  const inRecordsRaw = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed.records) ? parsed.records : null);
  if (!inRecordsRaw) {
    return { valid: false, error: '備份檔缺少 records 記錄清單' };
  }

  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const cur = current && typeof current === 'object' ? current : {};

  // 1. Records: restore active backup items (even if locally soft-deleted earlier) while keeping newer active local items
  const recMap = new Map();
  const curRecords = Array.isArray(cur.records) ? cur.records : [];
  for (let i = 0; i < curRecords.length; i += 1) {
    const r = normalizeRecord(curRecords[i]);
    if (r) recMap.set(r.id, r);
  }

  let restoredRecords = 0;
  for (let i = 0; i < inRecordsRaw.length; i += 1) {
    const r = normalizeRecord(inRecordsRaw[i]);
    if (!r || r.deletedAt) continue;
    const prev = recMap.get(r.id);
    if (!prev) {
      recMap.set(r.id, r);
      restoredRecords += 1;
    } else if (prev.deletedAt) {
      recMap.set(r.id, { ...r, deletedAt: null, updatedAt: Math.max(now, r.updatedAt || 0, (prev.updatedAt || 0) + 1) });
      restoredRecords += 1;
    } else if ((r.updatedAt || 0) > (prev.updatedAt || 0)) {
      recMap.set(r.id, r);
      restoredRecords += 1;
    }
  }

  // 2. Growth: restore active backup items similarly
  const grMap = new Map();
  const curGrowth = Array.isArray(cur.growth) ? cur.growth : [];
  for (let i = 0; i < curGrowth.length; i += 1) {
    const g = normalizeGrowthItem(curGrowth[i]);
    if (g) grMap.set(g.id, g);
  }

  let restoredGrowth = 0;
  const inGrowthRaw = Array.isArray(parsed.growth) ? parsed.growth : [];
  for (let i = 0; i < inGrowthRaw.length; i += 1) {
    const g = normalizeGrowthItem(inGrowthRaw[i]);
    if (!g || g.deletedAt) continue;
    const prev = grMap.get(g.id);
    if (!prev) {
      grMap.set(g.id, g);
      restoredGrowth += 1;
    } else if (prev.deletedAt) {
      grMap.set(g.id, { ...g, deletedAt: null, updatedAt: Math.max(now, g.updatedAt || 0, (prev.updatedAt || 0) + 1) });
      restoredGrowth += 1;
    } else if ((g.updatedAt || 0) > (prev.updatedAt || 0)) {
      grMap.set(g.id, g);
      restoredGrowth += 1;
    }
  }

  const snapState = parsed.state && typeof parsed.state === 'object' ? parsed.state : {};
  const mergedCustom = mergeCustomTypes(cur.customTypes || [], snapState.customTypes || []);
  const mergedHandover = mergeHandover(cur.handover, snapState.handover);
  const mergedBabyProfile = mergeBabyProfile(cur.babyProfile, snapState.babyProfile);
  const mergedBagChecklist = mergeBagChecklist(cur.bagChecklist, snapState.bagChecklist);
  const mergedDiaperTracker = restoreDiaperTrackerFromBackup(cur.diaperTracker, snapState.diaperTracker, now);
  const mergedQuickSettings = mergeQuickSettings(cur.quickSettings, snapState.quickSettings);

  return {
    valid: true,
    error: '',
    restoredRecords,
    restoredGrowth,
    records: sortRecordsDesc(Array.from(recMap.values())),
    growth: Array.from(grMap.values()),
    customTypes: mergedCustom,
    handover: mergedHandover,
    babyProfile: mergedBabyProfile,
    bagChecklist: mergedBagChecklist,
    diaperTracker: mergedDiaperTracker,
    quickSettings: mergedQuickSettings
  };
}

/**
 * 計算 BB 於指定時間點嘅精確年齡（月數、日數、週數及連續月齡）
 */
export function calculateBabyAge(birthDateKey, targetInput) {
  const birthNoon = parseLocalDateKey(birthDateKey);
  if (!birthNoon) {
    return { valid: false, totalDays: 0, monthsInt: 0, remDays: 0, exactMonths: 0, weeks: 0, label: '未設定出生日期' };
  }

  const targetDateObj = targetInput instanceof Date
    ? targetInput
    : (targetInput != null && targetInput !== '' && Number.isFinite(Number(targetInput))
      ? new Date(Number(targetInput))
      : (typeof targetInput === 'string' && parseLocalDateKey(targetInput)
        ? parseLocalDateKey(targetInput)
        : new Date()));
  if (Number.isNaN(targetDateObj.getTime())) {
    return { valid: false, totalDays: 0, monthsInt: 0, remDays: 0, exactMonths: 0, weeks: 0, label: '--' };
  }

  const targetNoon = new Date(
    targetDateObj.getFullYear(),
    targetDateObj.getMonth(),
    targetDateObj.getDate(),
    12, 0, 0, 0
  );
  const diffDays = Math.round((targetNoon.getTime() - birthNoon.getTime()) / 86400000);
  if (diffDays < 0) {
    return { valid: false, totalDays: diffDays, monthsInt: 0, remDays: 0, exactMonths: 0, weeks: 0, label: '早於出生日期' };
  }

  const clampedMonthAnchor = (mOffset) => {
    const y = birthNoon.getFullYear() + Math.floor((birthNoon.getMonth() + mOffset) / 12);
    const m = ((birthNoon.getMonth() + mOffset) % 12 + 12) % 12;
    const lastDay = new Date(y, m + 1, 0, 12, 0, 0, 0).getDate();
    return new Date(y, m, Math.min(birthNoon.getDate(), lastDay), 12, 0, 0, 0);
  };

  let monthsInt = (targetNoon.getFullYear() - birthNoon.getFullYear()) * 12 + (targetNoon.getMonth() - birthNoon.getMonth());
  let anchor = clampedMonthAnchor(monthsInt);
  if (anchor.getTime() > targetNoon.getTime()) {
    monthsInt -= 1;
    anchor = clampedMonthAnchor(monthsInt);
  }
  const remDays = Math.max(0, Math.round((targetNoon.getTime() - anchor.getTime()) / 86400000));
  const exactMonths = Math.round((diffDays / 30.4375) * 100) / 100;
  const weeks = Math.round((diffDays / 7) * 10) / 10;

  let label = '';
  if (monthsInt === 0) {
    label = diffDays === 0 ? '初生當日 (0 日)' : diffDays + ' 日大（' + weeks + ' 週）';
  } else if (remDays === 0) {
    label = monthsInt + ' 個月正（' + weeks + ' 週）';
  } else {
    label = monthsInt + ' 個月 ' + remDays + ' 日（' + weeks + ' 週）';
  }

  return {
    valid: true,
    totalDays: diffDays,
    monthsInt,
    remDays,
    exactMonths,
    weeks,
    label,
    shortLabel: monthsInt === 0 ? (diffDays + '日') : (monthsInt + 'm' + (remDays > 0 ? remDays + 'd' : ''))
  };
}

function interpolateSeriesAtMonth(monthsArr, valuesArr, m) {
  const clamped = Math.max(0, Math.min(36, Number(m) || 0));
  for (let i = 0; i < monthsArr.length - 1; i += 1) {
    const m0 = monthsArr[i];
    const m1 = monthsArr[i + 1];
    if (clamped >= m0 && clamped <= m1) {
      const ratio = m1 === m0 ? 0 : (clamped - m0) / (m1 - m0);
      const v = valuesArr[i] + (valuesArr[i + 1] - valuesArr[i]) * ratio;
      return Math.round(v * 100) / 100;
    }
  }
  return valuesArr[valuesArr.length - 1];
}

/**
 * 計算指定性別、指標與月齡對應嘅 WHO P3 / P50 / P97 參考數值及落點評估
 */
export function interpolateGrowthPercentile(sex, metric, exactMonths, measuredValue = null) {
  const safeSex = sex === 'girl' ? 'girl' : 'boy';
  const safeMetric = ['weightKg', 'heightCm', 'headCm'].includes(metric) ? metric : 'weightKg';
  const std = WHO_GROWTH_STANDARDS[safeSex][safeMetric];

  const p3 = interpolateSeriesAtMonth(WHO_GROWTH_MONTHS, std.p3, exactMonths);
  const p50 = interpolateSeriesAtMonth(WHO_GROWTH_MONTHS, std.p50, exactMonths);
  const p97 = interpolateSeriesAtMonth(WHO_GROWTH_MONTHS, std.p97, exactMonths);

  if (measuredValue == null || !Number.isFinite(Number(measuredValue))) {
    return { p3, p50, p97, zone: 'unknown', zoneLabel: '' };
  }

  const val = Number(measuredValue);
  let zone = 'normal';
  let zoneLabel = '';

  if (val < p3) {
    zone = 'below_p3';
    zoneLabel = '低於 P3 參考線（建議覆診時請教母嬰健康院／醫生）';
  } else if (val > p97) {
    zone = 'above_p97';
    zoneLabel = '高於 P97 參考線（偏高，建議結合生長走勢觀察）';
  } else if (val < p50) {
    zone = 'p3_p50';
    zoneLabel = '位於 P3 – P50 之間（正常生長區間）';
  } else {
    zone = 'p50_p97';
    zoneLabel = '位於 P50 – P97 之間（生長理想）';
  }

  return { p3, p50, p97, zone, zoneLabel };
}

/**
 * 建構指定指標與月齡視窗 (0–6 / 0–12 / 0–24 / 0–36 個月) 嘅百分位圖表數據
 */
export function computeGrowthPercentileChart(allRecords, babyProfile, metric, maxMonths = 12) {
  const profile = normalizeBabyProfile(babyProfile);
  const safeMetric = ['weightKg', 'heightCm', 'headCm'].includes(metric) ? metric : 'weightKg';
  const windowMax = [6, 12, 24, 36].includes(Number(maxMonths)) ? Number(maxMonths) : 12;
  const std = WHO_GROWTH_STANDARDS[profile.sex][safeMetric];

  // Build WHO reference curve points within [0, windowMax]
  const refCurve = [];
  for (let i = 0; i < WHO_GROWTH_MONTHS.length; i += 1) {
    const m = WHO_GROWTH_MONTHS[i];
    if (m <= windowMax) {
      refCurve.push({
        month: m,
        p3: std.p3[i],
        p50: std.p50[i],
        p97: std.p97[i]
      });
    }
  }

  const active = getActiveRecords(allRecords)
    .filter((r) => r.category === 'health' && r[safeMetric] != null)
    .sort((a, b) => a.timestamp - b.timestamp);

  const hasBirthDate = Boolean(profile.birthDate);
  const points = [];

  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    const dateKey = toLocalDateKey(r.timestamp);
    const val = Number(r[safeMetric]);

    if (hasBirthDate) {
      const age = calculateBabyAge(profile.birthDate, r.timestamp);
      if (!age.valid) continue;
      if (age.exactMonths > windowMax) continue;
      const band = interpolateGrowthPercentile(profile.sex, safeMetric, age.exactMonths, val);
      points.push({
        record: r,
        dateKey,
        value: val,
        exactMonths: age.exactMonths,
        ageLabel: age.label,
        ageShort: age.shortLabel,
        p3: band.p3,
        p50: band.p50,
        p97: band.p97,
        zone: band.zone,
        zoneLabel: band.zoneLabel
      });
    } else {
      points.push({
        record: r,
        dateKey,
        value: val,
        exactMonths: i,
        ageLabel: '未設出生日期',
        ageShort: dateKey.slice(5),
        p3: null,
        p50: null,
        p97: null,
        zone: 'no_dob',
        zoneLabel: '設定 BB 出生日期後即可對照百分位線'
      });
    }
  }

  return {
    metric: safeMetric,
    sex: profile.sex,
    hasBirthDate,
    windowMax,
    refCurve,
    points,
    latestPoint: points.length > 0 ? points[points.length - 1] : null
  };
}

/* ==========================================================================
   4. Submit Guard, Share Text, Hardened CSV & Family Invite Code
   ========================================================================== */

export function createSubmitGuard(lockMs) {
  const duration = Number.isFinite(lockMs) ? lockMs : LIMITS.submitLockMs;
  let lockedUntil = 0;
  let inFlight = false;
  return {
    tryAcquire(nowMs) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      if (inFlight || now < lockedUntil) return false;
      inFlight = true;
      lockedUntil = now + duration;
      return true;
    },
    releaseInFlight() { inFlight = false; },
    isLocked(nowMs) {
      const now = Number.isFinite(nowMs) ? nowMs : Date.now();
      return inFlight || now < lockedUntil;
    }
  };
}

export function buildShareText(allRecords, rangeLabel) {
  const active = getActiveRecords(allRecords);
  if (active.length === 0) {
    return '🍼 BB成長記錄表（' + rangeLabel + '）\n暫無記錄。';
  }
  const groups = groupHistoryByDay(active);
  const lines = ['🍼 BB成長記錄表（' + rangeLabel + '）', '————————————'];

  for (let g = 0; g < groups.length; g += 1) {
    const grp = groups[g];
    lines.push('📅 ' + grp.dateKey);
    for (let i = 0; i < grp.records.length; i += 1) {
      const r = grp.records[i];
      const tStr = (r.startTime && r.endTime)
        ? formatTimeHM(r.startTime) + '–' + formatTimeHM(r.endTime)
        : formatTimeHM(r.timestamp);
      const noteStr = r.note ? '｜' + r.note : '';
      lines.push('• ' + tStr + '  ' + formatRecordShortSummary(r) + noteStr);
    }
  }
  return lines.join('\n');
}

function csvEscape(val) {
  let s = String(val == null ? '' : val);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '');
  if (/^[\s\uFEFF]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function buildCsv(allRecords) {
  const active = sortRecordsAsc(getActiveRecords(allRecords));
  const header = ['記錄ID', '類別', '日期', '開始時間', '完成時間', '時長(秒)', '內容摘要', '奶量(ml)', '體溫(°C)', '體重(kg)', '身高(cm)', '頭圍(cm)', '備註'];
  const rows = [header.map(csvEscape).join(',')];

  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    rows.push([
      r.id,
      CATEGORIES[r.category] || r.category,
      toLocalDateKey(r.timestamp),
      r.startTime ? formatTimeHM(r.startTime) : '',
      formatTimeHM(r.endTime || r.timestamp),
      r.durationSec || '',
      formatRecordShortSummary(r),
      r.amountMl != null ? r.amountMl : '',
      r.tempC != null ? r.tempC : '',
      r.weightKg != null ? r.weightKg : '',
      r.heightCm != null ? r.heightCm : '',
      r.headCm != null ? r.headCm : '',
      r.note || ''
    ].map(csvEscape).join(','));
  }

  return '\uFEFF' + rows.join('\r\n');
}

function base64DecodeUtf8(b64) {
  if (typeof atob === 'function' && typeof TextDecoder !== 'undefined') {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  return b64;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32EncodeUtf8(str) {
  const bytes = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(str)
    : Uint8Array.from(String(str), (c) => c.charCodeAt(0) & 0xff);
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(value >>> bits) & 31];
      value &= (1 << bits) - 1;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function base32DecodeUtf8(input) {
  const clean = String(input || '').toUpperCase().replace(/=+$/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) throw new Error('Invalid Base32 char');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
      value &= (1 << bits) - 1;
    }
  }
  const bytes = new Uint8Array(out);
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return s;
}

function validateParsedInvite(parsed) {
  const url = parsed && typeof parsed.url === 'string' ? parsed.url.trim() : '';
  const secret = parsed && parsed.secret != null ? String(parsed.secret).trim() : '';

  if (!url || !/^https:\/\/script\.google\.com\//.test(url) || !secret) {
    return { valid: false, url: '', secret: '', error: '邀請碼內嘅 Google 同步網址或密碼無效' };
  }
  if (url.length > LIMITS.inviteMaxUrlLen || secret.length > LIMITS.inviteMaxSecretLen) {
    return { valid: false, url: '', secret: '', error: '邀請碼內嘅網址或密碼超過安全長度上限' };
  }
  return { valid: true, url, secret, error: '' };
}

export function encodeFamilyInvite(url, secret) {
  const cleanUrl = String(url || '').trim();
  const cleanSecret = String(secret || '').trim();
  if (!cleanUrl || !cleanSecret) return '';
  if (cleanUrl.length > LIMITS.inviteMaxUrlLen || cleanSecret.length > LIMITS.inviteMaxSecretLen) return '';
  return 'BBSYNC2-' + base32EncodeUtf8(JSON.stringify({ url: cleanUrl, secret: cleanSecret }));
}

export function decodeFamilyInvite(code) {
  const cleaned = String(code || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (cleaned.length > LIMITS.inviteMaxCodeLen) {
    return { valid: false, url: '', secret: '', error: '邀請碼長度異常過長，請確認只複製邀請碼內容' };
  }

  const v2Match = cleaned.match(/bbsync2\s*[-–—_:：]\s*([A-Za-z2-7=]+)/i);
  if (v2Match && v2Match[1]) {
    try {
      const parsed = JSON.parse(base32DecodeUtf8(v2Match[1].trim()));
      return validateParsedInvite(parsed);
    } catch (_) {
      return { valid: false, url: '', secret: '', error: '無法解讀家庭邀請碼，請確認有冇複製漏字' };
    }
  }

  const match = cleaned.match(/bbsync1\s*[:：]\s*([A-Za-z0-9+/=_\-%]+)/i);
  if (!match || !match[1]) {
    return { valid: false, url: '', secret: '', error: '搵唔到有效邀請碼（須包含 BBSYNC2- 或 BBSYNC1: 開頭）' };
  }
  let payload = match[1].trim();
  try {
    if (payload.includes('%')) {
      try { payload = decodeURIComponent(payload); } catch (_) {}
    }
    payload = payload.replace(/-/g, '+').replace(/_/g, '/');
    while (payload.length % 4 !== 0) payload += '=';

    const parsed = JSON.parse(base64DecodeUtf8(payload));
    return validateParsedInvite(parsed);
  } catch (_) {
    if (payload === payload.toLowerCase() && /[a-z]/.test(payload)) {
      return {
        valid: false,
        url: '',
        secret: '',
        error: '呢條舊版 BBSYNC1 邀請碼俾 WhatsApp 轉咗細楷而損毀，請主設定人按「複製家庭邀請碼」重新產生新版邀請碼（BBSYNC2-）再貼上'
      };
    }
    return { valid: false, url: '', secret: '', error: '無法解讀家庭邀請碼，請確認有冇複製漏字' };
  }
}

const QUICK_NOTE_TAGS_STORAGE_KEY = 'bb_quick_note_tags_v1';
const QUICK_NOTE_TAGS_EVENT = 'bb:qnotes-changed';

function readQuickNoteTagsMap() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(QUICK_NOTE_TAGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function sanitizeTagList(list) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(list)) return out;
  for (let i = 0; i < list.length; i += 1) {
    const clean = sanitizeText(list[i], 24);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

function normalizeQuickNoteCategory(category) {
  const cat = String(category || 'more').trim();
  return cat || 'more';
}

function getDefaultQuickNoteTagsForCategory(cat) {
  if (Object.prototype.hasOwnProperty.call(DEFAULT_QUICK_NOTE_TAGS, cat)) {
    return [...DEFAULT_QUICK_NOTE_TAGS[cat]];
  }
  if (cat.startsWith('more:')) return [];
  return [...(DEFAULT_QUICK_NOTE_TAGS.more || [])];
}

export function getQuickNoteTags(category) {
  const cat = normalizeQuickNoteCategory(category);
  const map = readQuickNoteTagsMap();
  if (Array.isArray(map[cat])) return sanitizeTagList(map[cat]);
  return getDefaultQuickNoteTagsForCategory(cat);
}

export function saveQuickNoteTags(category, tags) {
  const cat = normalizeQuickNoteCategory(category);
  const clean = sanitizeTagList(tags);
  try {
    if (typeof localStorage !== 'undefined') {
      const map = readQuickNoteTagsMap();
      map[cat] = clean;
      localStorage.setItem(QUICK_NOTE_TAGS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch (_) {}
  markQuickSettingsMutated();
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(QUICK_NOTE_TAGS_EVENT, { detail: { category: cat } }));
    }
  } catch (_) {}
  return clean;
}

export function resetQuickNoteTags(category) {
  const cat = normalizeQuickNoteCategory(category);
  return saveQuickNoteTags(cat, getDefaultQuickNoteTagsForCategory(cat));
}

export function toggleQuickNoteTagInText(currentText, tag, maxLen = LIMITS.maxNoteLen) {
  const cur = String(currentText || '').trim();
  const t = String(tag || '').trim();
  if (!t) return cur;
  const tokens = cur ? cur.split(/\s+/).filter(Boolean) : [];
  const idx = tokens.indexOf(t);
  if (idx !== -1) {
    tokens.splice(idx, 1);
    return tokens.join(' ');
  }
  const combined = cur ? cur + ' ' + t : t;
  return sanitizeText(combined, maxLen);
}

export function createQuickNoteTagsWidget({
  category,
  getValue,
  setValue,
  maxLen = LIMITS.maxNoteLen,
  ariaLabel = '常用備註標籤'
}) {
  const wrap = el('div', { class: 'qnote-wrap' });
  const strip = el('div', { class: 'qnote-strip', role: 'group', 'aria-label': ariaLabel });

  function renderStrip() {
    clearEl(strip);
    const tags = getQuickNoteTags(category);
    if (tags.length === 0) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    const curText = typeof getValue === 'function' ? String(getValue() || '') : '';

    for (let i = 0; i < tags.length; i += 1) {
      const tag = tags[i];
      strip.appendChild(el('button', {
        type: 'button',
        class: 'quick-tag-btn',
        'aria-pressed': String(curText.includes(tag)),
        text: tag,
        onClick: () => {
          const next = toggleQuickNoteTagInText(getValue ? getValue() : '', tag, maxLen);
          if (typeof setValue === 'function') setValue(next);
          renderStrip();
        }
      }));
    }
  }

  wrap.appendChild(strip);
  wrap.syncActive = () => {
    renderStrip();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onExternalChange = (e) => {
      if (!wrap.isConnected) {
        window.removeEventListener(QUICK_NOTE_TAGS_EVENT, onExternalChange);
        return;
      }
      const targetCat = e && e.detail ? e.detail.category : '';
      if (!targetCat || targetCat === category) {
        renderStrip();
      }
    };
    window.addEventListener(QUICK_NOTE_TAGS_EVENT, onExternalChange);
  }
  renderStrip();
  return wrap;
}

export function parseMultiSelectTokens(rawText) {
  const out = [];
  const seen = new Set();
  const parts = String(rawText || '').split(/[、,，]/);
  for (let i = 0; i < parts.length; i += 1) {
    const clean = parts[i].trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function toggleMultiSelectItemInText(currentText, item, maxLen = LIMITS.maxDetailLen) {
  const cleanItem = String(item || '').trim();
  const tokens = parseMultiSelectTokens(currentText);
  if (!cleanItem) {
    return { text: tokens.join('、'), added: false, overflow: false };
  }
  const idx = tokens.indexOf(cleanItem);
  if (idx !== -1) {
    tokens.splice(idx, 1);
    return { text: tokens.join('、'), added: false, overflow: false };
  }
  const nextText = tokens.concat([cleanItem]).join('、');
  if (nextText.length > maxLen) {
    return { text: String(currentText || '').trim(), added: false, overflow: true };
  }
  return { text: nextText, added: true, overflow: false };
}

export function createMultiSelectItemsWidget({
  category,
  getValue,
  setValue,
  maxLen = LIMITS.maxDetailLen,
  ariaLabel = '快捷項目',
  toast = null
}) {
  const wrap = el('div', { class: 'qnote-wrap' });
  const chipsWrap = el('div', { class: 'preset-chips', role: 'group', 'aria-label': ariaLabel });
  const emptyHint = el('p', {
    class: 'helper-text',
    text: '尚未設定快捷項目，可到「更多 → 快捷備註與常用設定」新增',
    hidden: true
  });

  function renderChips() {
    clearEl(chipsWrap);
    const items = getQuickNoteTags(category);
    if (items.length === 0) {
      chipsWrap.hidden = true;
      emptyHint.hidden = false;
      return;
    }
    chipsWrap.hidden = false;
    emptyHint.hidden = true;
    const selectedSet = new Set(parseMultiSelectTokens(typeof getValue === 'function' ? getValue() : ''));

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      chipsWrap.appendChild(el('button', {
        type: 'button',
        class: 'preset-chip',
        'aria-pressed': String(selectedSet.has(item)),
        text: item,
        onClick: () => {
          const curVal = typeof getValue === 'function' ? getValue() : '';
          const res = toggleMultiSelectItemInText(curVal, item, maxLen);
          if (res.overflow) {
            if (typeof toast === 'function') toast('項目字數已達上限（最多 ' + maxLen + ' 字）');
            return;
          }
          if (typeof setValue === 'function') setValue(res.text);
          renderChips();
        }
      }));
    }
  }

  wrap.appendChild(chipsWrap);
  wrap.appendChild(emptyHint);
  wrap.syncActive = () => {
    renderChips();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onExternalChange = (e) => {
      if (!wrap.isConnected) {
        window.removeEventListener(QUICK_NOTE_TAGS_EVENT, onExternalChange);
        return;
      }
      const targetCat = e && e.detail ? e.detail.category : '';
      if (!targetCat || targetCat === category) {
        renderChips();
      }
    };
    window.addEventListener(QUICK_NOTE_TAGS_EVENT, onExternalChange);
  }
  renderChips();
  return wrap;
}

/* ==========================================================================
   Daily Milk Goal & Today's Progress Helpers (v1.5.7o)
   ========================================================================== */

const DAILY_MILK_GOAL_KEY = 'bb_daily_milk_goal_v1';

export function getDailyMilkGoalOverride() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DAILY_MILK_GOAL_KEY);
    if (!raw) return null;
    const n = Number.parseInt(String(raw).trim(), 10);
    if (Number.isInteger(n) && n >= 100 && n <= 2500) return n;
  } catch (_) {}
  return null;
}

export function saveDailyMilkGoalOverride(val) {
  if (val === null || val === undefined || String(val).trim() === '' || Number(val) === 0) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(DAILY_MILK_GOAL_KEY);
    } catch (_) {}
    return null;
  }
  const str = String(val).trim();
  if (!/^\d+$/.test(str)) return false;
  const n = Number.parseInt(str, 10);
  if (!Number.isInteger(n) || n < 100 || n > 2500) return false;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DAILY_MILK_GOAL_KEY, String(n));
  } catch (_) {}
  return n;
}

export function computeTodayMilkProgress(records, nowMs = Date.now(), manualGoalMl = undefined) {
  const todayKey = toLocalDateKey(nowMs);
  const active = getActiveRecords(records);

  let todayMl = 0;
  let feedCount = 0;
  let directCount = 0;
  let latestWeight = null;

  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (!r) continue;
    if (r.category === 'health' && Number.isFinite(Number(r.weightKg)) && Number(r.weightKg) > 0) {
      if (!latestWeight || (Number(r.timestamp) || 0) > (Number(latestWeight.timestamp) || 0)) {
        latestWeight = r;
      }
    }
    if (r.category === 'feed' && toLocalDateKey(r.timestamp) === todayKey) {
      feedCount += 1;
      const ml = Number(r.amountMl) || 0;
      if (r.milkType === 'direct' || ml <= 0) {
        directCount += 1;
      } else {
        todayMl += ml;
      }
    }
  }

  const resolvedOverride = manualGoalMl !== undefined ? manualGoalMl : getDailyMilkGoalOverride();
  let goalMl = null;
  let goalSource = 'none';
  if (Number.isFinite(Number(resolvedOverride)) && Number(resolvedOverride) >= 100 && Number(resolvedOverride) <= 2500) {
    goalMl = Math.round(Number(resolvedOverride));
    goalSource = 'manual';
  } else if (latestWeight) {
    goalMl = Math.min(1200, Math.max(200, Math.round((Number(latestWeight.weightKg) * 120) / 10) * 10));
    goalSource = 'weight';
  }

  const pct = goalMl ? Math.round((todayMl / goalMl) * 100) : null;
  const barPct = goalMl ? Math.min(100, Math.max(0, (todayMl / goalMl) * 100)) : 0;
  const remainingMl = goalMl ? Math.max(0, goalMl - todayMl) : null;
  const reached = Boolean(goalMl && todayMl >= goalMl);

  return {
    todayKey,
    todayMl,
    feedCount,
    directCount,
    goalMl,
    goalSource,
    weightKg: latestWeight ? Number(latestWeight.weightKg) : null,
    pct,
    barPct,
    remainingMl,
    reached
  };
}

export function computeDailyMilkReference(records, babyProfile = null, nowMs = Date.now()) {
  const active = getActiveRecords(records);
  let latestWeight = null;
  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (!r) continue;
    if (r.category === 'health' && Number.isFinite(Number(r.weightKg)) && Number(r.weightKg) > 0) {
      if (!latestWeight || (Number(r.timestamp) || 0) > (Number(latestWeight.timestamp) || 0)) {
        latestWeight = r;
      }
    }
  }

  const weightKg = latestWeight ? Number(latestWeight.weightKg) : null;
  const weightLowMl = weightKg ? Math.min(1200, Math.max(200, Math.round((weightKg * 120) / 10) * 10)) : null;
  const weightHighMl = weightKg ? Math.min(1200, Math.max(200, Math.round((weightKg * 150) / 10) * 10)) : null;

  const profile = normalizeBabyProfile(babyProfile);
  const age = profile.birthDate ? calculateBabyAge(profile.birthDate, nowMs) : { valid: false };

  let dhStage = 'unknown';
  let dhTitle = '未設定出生日期（衞生署一般參考）';
  let dhRangeText = '1 個月：約 550–970 ml／日 · 2–5 個月：約 630–1,110 ml／日';
  let dhHint = '填入 BB 出生日期後會自動按月齡動態提醒';

  if (age.valid) {
    if (age.totalDays < 30) {
      dhStage = 'newborn';
      dhTitle = '初生階段（' + age.label + '）';
      dhRangeText = '按日齡逐步遞增，滿 1 個月約 550–970 ml／日';
      dhHint = '初生首月按肚餓信號回應式餵哺，滿一週後留意每日 ≥5–6 片濕片';
    } else if (age.monthsInt === 1) {
      dhStage = 'm1';
      dhTitle = '1 個月大（' + age.label + '）';
      dhRangeText = '約 550–970 ml／日';
      dhHint = '衞生署《奶瓶餵哺指引》1 個月大參考範圍';
    } else if (age.monthsInt >= 2 && age.monthsInt <= 5) {
      dhStage = 'm2_5';
      dhTitle = age.monthsInt + ' 個月大（' + age.label + '）';
      dhRangeText = '約 630–1,110 ml／日';
      dhHint = '衞生署《奶瓶餵哺指引》2–5 個月大參考範圍';
    } else if (age.monthsInt >= 6 && age.monthsInt <= 11) {
      dhStage = 'm6_11';
      dhTitle = age.monthsInt + ' 個月大（' + age.label + '）';
      dhRangeText = '約 600–800 ml／日（隨加固漸減）';
      dhHint = '衞生署建議約 6 個月開始加固，奶量隨固體食物增加而自然減少';
    } else {
      dhStage = 'm12_plus';
      dhTitle = age.monthsInt + ' 個月大（' + age.label + '）';
      dhRangeText = '約 360–480 ml／日（約 1.5–2 杯）';
      dhHint = '衞生署建議 1 歲後以均衡固體食物為主，每日飲奶不宜超過 480 ml';
    }
  }

  return {
    weightKg,
    weightLowMl,
    weightHighMl,
    hasBirthDate: Boolean(age.valid),
    age,
    dhStage,
    dhTitle,
    dhRangeText,
    dhHint
  };
}

/* ==========================================================================
   2-Tier Role Permissions & Cloud-Synced Quick Settings Helpers (v1.5.8)
   ========================================================================== */

export function normalizeRoleConfig(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const upd = Number(p.updatedAt);
  return {
    enabled: p.enabled === true,
    lockSync: p.lockSync !== undefined ? Boolean(p.lockSync) : DEFAULT_ROLE_CONFIG.lockSync,
    hideQuickSettings: p.hideQuickSettings !== undefined ? Boolean(p.hideQuickSettings) : DEFAULT_ROLE_CONFIG.hideQuickSettings,
    diaperReadOnly: p.diaperReadOnly !== undefined ? Boolean(p.diaperReadOnly) : DEFAULT_ROLE_CONFIG.diaperReadOnly,
    hideNewbornTodo: p.hideNewbornTodo !== undefined ? Boolean(p.hideNewbornTodo) : DEFAULT_ROLE_CONFIG.hideNewbornTodo,
    updatedAt: Number.isFinite(upd) && upd > 0 ? Math.floor(upd) : 0
  };
}

export function mergeRoleConfig(localCfg, remoteCfg) {
  const loc = normalizeRoleConfig(localCfg);
  const rem = normalizeRoleConfig(remoteCfg);
  return rem.updatedAt > loc.updatedAt ? rem : loc;
}

export function computeEffectivePermissions({
  roleConfig = null,
  isAdmin = false,
  syncConfigured = false,
  serverSupportsRoles = false,
  adminConfigured = false
} = {}) {
  const cfg = normalizeRoleConfig(roleConfig);
  const restrictionsActive = Boolean(
    syncConfigured &&
    serverSupportsRoles &&
    adminConfigured &&
    cfg.enabled &&
    !isAdmin
  );
  return {
    role: isAdmin ? 'admin' : (restrictionsActive ? 'family' : 'open'),
    isAdmin: Boolean(isAdmin),
    restrictionsActive,
    lockSync: Boolean(restrictionsActive && cfg.lockSync),
    hideQuickSettings: Boolean(restrictionsActive && cfg.hideQuickSettings),
    diaperReadOnly: Boolean(restrictionsActive && cfg.diaperReadOnly),
    hideNewbornTodo: Boolean(restrictionsActive && cfg.hideNewbornTodo),
    canShare: true
  };
}

export function normalizeQuickSettings(raw) {
  if (!raw || typeof raw !== 'object') {
    return { mlPresets: null, pumpStep: null, noteTags: {}, updatedAt: 0 };
  }
  const mlPresets = Array.isArray(raw.mlPresets) ? normalizeQuickMlList(raw.mlPresets) : null;
  const rawStep = Number.parseInt(String(raw.pumpStep ?? ''), 10);
  const pumpStep = Number.isInteger(rawStep) && rawStep >= 1 && rawStep <= 50 ? rawStep : null;
  const noteTags = {};
  if (raw.noteTags && typeof raw.noteTags === 'object' && !Array.isArray(raw.noteTags)) {
    const keys = Object.keys(raw.noteTags);
    for (let i = 0; i < keys.length; i += 1) {
      const k = sanitizeText(keys[i], 48);
      if (!k || !Array.isArray(raw.noteTags[keys[i]])) continue;
      noteTags[k] = sanitizeTagList(raw.noteTags[keys[i]]);
    }
  }
  const upd = Number(raw.updatedAt);
  const updatedAt = Number.isFinite(upd) && upd > 0 ? Math.floor(upd) : 0;
  return { mlPresets, pumpStep, noteTags, updatedAt };
}

export function readLocalQuickSettingsSnapshot() {
  let mlPresets = null;
  let pumpStep = null;
  let noteTags = {};
  let updatedAt = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      const rawMl = localStorage.getItem(QUICK_ML_PRESETS_KEY);
      if (rawMl) mlPresets = JSON.parse(rawMl);
      const rawStep = localStorage.getItem(PUMP_SLIDER_STEP_KEY);
      if (rawStep) pumpStep = Number.parseInt(rawStep, 10);
      noteTags = readQuickNoteTagsMap();
      updatedAt = readQuickSettingsUpdatedAt();
    }
  } catch (_) {}
  return normalizeQuickSettings({ mlPresets, pumpStep, noteTags, updatedAt });
}

export function applyQuickSettingsToLocal(rawQs) {
  const qs = normalizeQuickSettings(rawQs);
  isApplyingRemoteQuickSettings = true;
  try {
    if (typeof localStorage !== 'undefined') {
      if (Array.isArray(qs.mlPresets)) {
        localStorage.setItem(QUICK_ML_PRESETS_KEY, JSON.stringify(qs.mlPresets));
      } else {
        localStorage.removeItem(QUICK_ML_PRESETS_KEY);
      }
      if (Number.isInteger(qs.pumpStep)) {
        localStorage.setItem(PUMP_SLIDER_STEP_KEY, String(qs.pumpStep));
      } else {
        localStorage.removeItem(PUMP_SLIDER_STEP_KEY);
      }
      localStorage.setItem(QUICK_NOTE_TAGS_STORAGE_KEY, JSON.stringify(qs.noteTags || {}));
      localStorage.setItem(QUICK_SETTINGS_UPDATED_KEY, String(qs.updatedAt || 0));
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(QUICK_ML_EVENT));
      window.dispatchEvent(new CustomEvent(PUMP_SLIDER_STEP_EVENT, { detail: { step: getPumpSliderStep() } }));
      window.dispatchEvent(new CustomEvent(QUICK_NOTE_TAGS_EVENT, { detail: { category: '' } }));
    }
  } catch (_) {
    // Ignore storage quota/privacy mode failures
  } finally {
    isApplyingRemoteQuickSettings = false;
  }
  return qs;
}

export function mergeQuickSettings(localQs, remoteQs) {
  const loc = normalizeQuickSettings(localQs);
  const rem = normalizeQuickSettings(remoteQs);
  return rem.updatedAt > loc.updatedAt ? rem : loc;
}

/* ==========================================================================
   Doctor Appointment Questions & One-Page Consultation Report (v1.5.8a)
   ========================================================================== */

/**
 * 搵出指定預約之後最近一次未來覆診預約（供「複製未問問題去下次」使用）
 * @param {any[]} allRecords
 * @param {any} sourceRecord
 * @param {number} [nowMs]
 */
export function findNextDoctorAppointment(allRecords, sourceRecord, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const srcId = sourceRecord && sourceRecord.id ? String(sourceRecord.id) : '';
  const srcTs = sourceRecord && Number.isFinite(Number(sourceRecord.timestamp)) ? Number(sourceRecord.timestamp) : 0;
  const threshold = Math.max(now, srcTs);

  const candidates = getActiveRecords(allRecords)
    .filter((r) => (
      r &&
      r.category === 'more' &&
      r.subType === 'doctor' &&
      r.id !== srcId &&
      Number.isFinite(r.timestamp) &&
      r.timestamp > threshold
    ))
    .sort((a, b) => a.timestamp - b.timestamp);

  return candidates.length > 0 ? candidates[0] : null;
}

/**
 * 只複製「未打剔」問題至下一次預約（自動去重並清除舊回覆與打剔狀態）
 * @param {any[]} sourceQuestions
 * @param {any[]} targetQuestions
 * @param {number} [nowMs]
 */
export function buildCopiedUncheckedQuestions(sourceQuestions, targetQuestions, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const src = normalizeDoctorQuestions(sourceQuestions);
  const dst = normalizeDoctorQuestions(targetQuestions);
  const cap = LIMITS.maxDoctorQuestions || 30;

  const unchecked = src.filter((q) => !q.checked);
  const existingKeys = new Set(dst.map((q) => q.question.trim().toLowerCase()));
  const appended = [];
  let skippedDupCount = 0;
  let skippedCapCount = 0;

  for (let i = 0; i < unchecked.length; i += 1) {
    const q = unchecked[i];
    const key = q.question.trim().toLowerCase();
    if (existingKeys.has(key)) {
      skippedDupCount += 1;
      continue;
    }
    if (dst.length + appended.length >= cap) {
      skippedCapCount += 1;
      continue;
    }
    existingKeys.add(key);
    appended.push({
      id: generateId('dq'),
      question: q.question,
      checked: false,
      answer: '',
      createdAt: now + i,
      updatedAt: now + i
    });
  }

  return {
    nextQuestions: dst.concat(appended),
    copiedCount: appended.length,
    skippedDupCount,
    skippedCapCount,
    sourceUncheckedCount: unchecked.length
  };
}

/**
 * 彙整「一頁式覆診／健康院報告」全部數據（支援最近 3 / 7 / 14 / 30 日）
 */
export function buildDoctorReportData({
  records = [],
  growth = [],
  babyProfile = null,
  days = 7,
  appointmentRecord = null,
  nowMs = Date.now()
} = {}) {
  const rangeDays = [3, 7, 14, 30].includes(Number(days)) ? Number(days) : 7;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const endDateKey = toLocalDateKey(now);
  const startDateKey = shiftDateKey(endDateKey, -(rangeDays - 1));
  const startBounds = getLocalDayBounds(startDateKey);
  const endBounds = getLocalDayBounds(endDateKey);
  const startMs = startBounds ? startBounds.start : 0;
  const endMs = endBounds ? endBounds.end : now;

  const active = getActiveRecords(records);
  const profile = normalizeBabyProfile(babyProfile);
  const age = profile.birthDate ? calculateBabyAge(profile.birthDate, now) : { valid: false, label: '未設定出生日期' };
  const series = computeChartSeries(active, rangeDays, now);
  const milkRef = computeDailyMilkReference(active, profile, now);

  // Milk & direct breastfeeding totals inside range
  let totalMilkMl = 0;
  let totalFeeds = 0;
  let totalDirectFeeds = 0;
  let milkDaysActive = 0;
  for (let i = 0; i < series.milkByDay.length; i += 1) {
    const d = series.milkByDay[i];
    totalMilkMl += d.value || 0;
    totalFeeds += d.feedCount || 0;
    totalDirectFeeds += d.directCount || 0;
    if ((d.value || 0) > 0 || (d.feedCount || 0) > 0) milkDaysActive += 1;
  }

  // Sleep averages (night vs day)
  let totalNightH = 0;
  let totalDayH = 0;
  let sleepDaysActive = 0;
  for (let i = 0; i < series.sleepByDay.length; i += 1) {
    const s = series.sleepByDay[i];
    if ((s.totalH || 0) > 0) {
      totalNightH += s.nightH || 0;
      totalDayH += s.dayH || 0;
      sleepDaysActive += 1;
    }
  }
  const avgNightHrs = sleepDaysActive > 0 ? Math.round((totalNightH / sleepDaysActive) * 10) / 10 : 0;
  const avgDayHrs = sleepDaysActive > 0 ? Math.round((totalDayH / sleepDaysActive) * 10) / 10 : 0;

  // Diaper totals & poop color breakdown in window
  let totalWet = 0;
  let totalDirty = 0;
  for (let i = 0; i < series.diaperByDay.length; i += 1) {
    totalWet += series.diaperByDay[i].wet || 0;
    totalDirty += series.diaperByDay[i].dirty || 0;
  }
  const poopColorCounts = {};
  const tempReadings = [];
  const medEvents = [];
  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (!r || !Number.isFinite(r.timestamp)) continue;
    if (r.timestamp < startMs || r.timestamp > endMs) continue;

    if (r.category === 'diaper' && (r.diaperType === 'dirty' || r.diaperType === 'both')) {
      const pc = r.poopColor || 'yellow';
      poopColorCounts[pc] = (poopColorCounts[pc] || 0) + 1;
    } else if (r.category === 'health' && r.tempC != null) {
      tempReadings.push({
        timestamp: r.timestamp,
        dateKey: toLocalDateKey(r.timestamp),
        timeHM: formatTimeHM(r.timestamp),
        tempC: Number(r.tempC),
        isFever: Number(r.tempC) >= 37.5,
        note: r.note || ''
      });
    } else if (r.category === 'more' && r.subType === 'med') {
      medEvents.push({
        timestamp: r.timestamp,
        dateKey: toLocalDateKey(r.timestamp),
        timeHM: formatTimeHM(r.timestamp),
        detailText: r.detailText || '',
        note: r.note || ''
      });
    }
  }
  tempReadings.sort((a, b) => b.timestamp - a.timestamp);
  medEvents.sort((a, b) => b.timestamp - a.timestamp);
  const feverEvents = tempReadings.filter((t) => t.isFever);
  const maxTempC = tempReadings.length > 0
    ? tempReadings.reduce((mx, t) => Math.max(mx, t.tempC), tempReadings[0].tempC)
    : null;

  const poopColorSummary = Object.keys(POOP_COLORS)
    .filter((k) => poopColorCounts[k] > 0)
    .map((k) => ({
      key: k,
      label: POOP_COLORS[k],
      count: poopColorCounts[k],
      isAbnormal: k === 'abnormal'
    }));

  // Latest growth metrics + WHO percentile
  const pickLatestMetric = (metricKey) => {
    let best = null;
    for (let i = 0; i < active.length; i += 1) {
      const r = active[i];
      if (!r || r.category !== 'health' || r[metricKey] == null) continue;
      if (!best || r.timestamp > best.timestamp) best = r;
    }
    if (!best) return null;
    const dk = toLocalDateKey(best.timestamp);
    let band = null;
    let ageAtMeasure = '';
    if (profile.birthDate) {
      const a = calculateBabyAge(profile.birthDate, best.timestamp);
      if (a.valid) {
        ageAtMeasure = a.shortLabel;
        band = interpolateGrowthPercentile(profile.sex, metricKey, a.exactMonths, Number(best[metricKey]));
      }
    }
    return {
      value: Number(best[metricKey]),
      dateKey: dk,
      ageAtMeasure,
      band
    };
  };

  const growthLatest = {
    weightKg: pickLatestMetric('weightKg'),
    heightCm: pickLatestMetric('heightCm'),
    headCm: pickLatestMetric('headCm')
  };

  // Vaccines (recent completed + upcoming scheduled)
  const cleanGrowth = (Array.isArray(growth) ? growth : [])
    .map(normalizeGrowthItem)
    .filter((g) => g && !g.deletedAt && g.kind === 'vaccine');

  const recentDoneVaccines = cleanGrowth
    .filter((g) => g.done)
    .sort((a, b) => {
      const da = String(a.date || '');
      const db = String(b.date || '');
      if (da !== db) return db.localeCompare(da);
      return (b.vaccinatedAt || b.updatedAt || 0) - (a.vaccinatedAt || a.updatedAt || 0);
    })
    .slice(0, 5);

  const upcomingVaccines = cleanGrowth
    .filter((g) => !g.done && g.date && g.date >= endDateKey)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(0, 5);

  const appt = appointmentRecord && appointmentRecord.category === 'more' && appointmentRecord.subType === 'doctor'
    ? appointmentRecord
    : null;
  const questions = appt ? normalizeDoctorQuestions(appt.doctorQuestions) : [];

  return {
    generatedAt: now,
    rangeDays,
    startDateKey,
    endDateKey,
    rangeLabel: formatDateChineseWithWeekday(startDateKey) + ' 至 ' + formatDateChineseWithWeekday(endDateKey),
    baby: {
      sex: profile.sex,
      sexLabel: profile.sex === 'girl' ? '👧 女寶' : '👦 男寶',
      birthDate: profile.birthDate,
      age
    },
    appointment: appt ? {
      id: appt.id,
      timestamp: appt.timestamp,
      dateKey: toLocalDateKey(appt.timestamp),
      dateLabel: formatDateChineseWithWeekday(appt.timestamp),
      timeHM: formatTimeHM(appt.timestamp),
      summary: (appt.detailText || appt.note || '睇醫生／覆診').trim(),
      note: appt.note || ''
    } : null,
    milk: {
      daysWithData: milkDaysActive,
      avgDailyMl: series.avgMilkMl,
      avgFeedsPerDay: series.avgFeedCount,
      totalMilkMl,
      totalFeeds,
      totalDirectFeeds,
      ref: milkRef
    },
    sleep: {
      daysWithData: sleepDaysActive,
      avgTotalHrs: series.avgSleepHrs,
      avgNightHrs,
      avgDayHrs
    },
    diaper: {
      daysWithData: series.diaperStats.daysWithData,
      avgWetPerDay: series.diaperStats.avgWet,
      avgDirtyPerDay: series.diaperStats.avgDirty,
      totalWet,
      totalDirty,
      poopColorSummary,
      abnormalPoopCount: poopColorCounts.abnormal || 0
    },
    health: {
      tempCount: tempReadings.length,
      maxTempC,
      feverCount: feverEvents.length,
      feverEvents: feverEvents.slice(0, 6),
      medEvents: medEvents.slice(0, 6),
      growthLatest
    },
    vaccines: {
      recentDone: recentDoneVaccines,
      upcoming: upcomingVaccines
    },
    questions,
    uncheckedQuestionCount: questions.filter((q) => !q.checked).length
  };
}

/**
 * 將覆診報告格式化為適合 WhatsApp／醫生查閱嘅純文字摘要
 * @param {ReturnType<typeof buildDoctorReportData>} report
 */
export function formatDoctorReportText(report) {
  if (!report) return '';
  const lines = [];
  lines.push('🩺 BB 覆診／健康院摘要報告（最近 ' + report.rangeDays + ' 日）');
  lines.push('統計期間：' + report.rangeLabel);
  lines.push('BB 資料：' + report.baby.sexLabel + (report.baby.birthDate ? ('｜出生 ' + report.baby.birthDate + '｜' + report.baby.age.label) : '｜未設定出生日期'));

  if (report.appointment) {
    lines.push('覆診預約：' + report.appointment.dateLabel + ' ' + report.appointment.timeHM + '｜' + report.appointment.summary);
  }

  lines.push('');
  lines.push('【🍼 食奶情況】');
  if (report.milk.daysWithData > 0) {
    lines.push('• 日均奶量：' + report.milk.avgDailyMl + ' ml／日（共 ' + report.milk.daysWithData + ' 日有記錄）');
    lines.push('• 日均餐數：' + report.milk.avgFeedsPerDay + ' 餐／日（期內共 ' + report.milk.totalFeeds + ' 餐' +
      (report.milk.totalDirectFeeds > 0 ? ('，含親餵 ' + report.milk.totalDirectFeeds + ' 次') : '') + '）');
  } else {
    lines.push('• 期內暫無食奶記錄');
  }
  if (report.milk.ref && report.milk.ref.weightKg) {
    lines.push('• 體重參考（' + report.milk.ref.weightKg + 'kg）：' + report.milk.ref.weightLowMl + '–' + report.milk.ref.weightHighMl + ' ml／日');
  }
  if (report.milk.ref && report.milk.ref.dhRangeText) {
    lines.push('• 衞生署參考（' + report.milk.ref.dhTitle + '）：' + report.milk.ref.dhRangeText);
  }

  lines.push('');
  lines.push('【🌙 睡眠情況】');
  if (report.sleep.daysWithData > 0) {
    lines.push('• 日均總睡：' + report.sleep.avgTotalHrs + ' 小時／日（夜睡 ' + report.sleep.avgNightHrs + 'h · 日間小睡 ' + report.sleep.avgDayHrs + 'h）');
  } else {
    lines.push('• 期內暫無睡眠記錄');
  }

  lines.push('');
  lines.push('【🧷 大小便情況】');
  if (report.diaper.daysWithData > 0) {
    lines.push('• 日均換片：濕片 ' + report.diaper.avgWetPerDay + ' 片／日 · 大便 ' + report.diaper.avgDirtyPerDay + ' 次／日（期內共 ' + report.diaper.totalWet + ' 尿 / ' + report.diaper.totalDirty + ' 屎）');
    if (report.diaper.poopColorSummary.length > 0) {
      lines.push('• 便便顏色：' + report.diaper.poopColorSummary.map((p) => p.label + ' ' + p.count + '次').join('、'));
    }
  } else {
    lines.push('• 期內暫無換片記錄');
  }

  lines.push('');
  lines.push('【🌡️ 體溫／發燒與用藥】');
  if (report.health.tempCount > 0) {
    lines.push('• 期內量度體溫 ' + report.health.tempCount + ' 次，最高 ' + report.health.maxTempC.toFixed(1) + '°C' +
      (report.health.feverCount > 0 ? ('（⚠️ 發燒 ≥37.5°C 共 ' + report.health.feverCount + ' 次）') : '（全部正常）'));
    report.health.feverEvents.forEach((ev) => {
      lines.push('  - ' + ev.dateKey + ' ' + ev.timeHM + '：' + ev.tempC.toFixed(1) + '°C' + (ev.note ? '（' + ev.note + '）' : ''));
    });
  } else {
    lines.push('• 期內無量度體溫記錄');
  }
  if (report.health.medEvents.length > 0) {
    lines.push('• 期內食藥／補充品：');
    report.health.medEvents.forEach((m) => {
      const txt = [m.detailText, m.note].filter(Boolean).join(' · ') || '食藥／補充品';
      lines.push('  - ' + m.dateKey + ' ' + m.timeHM + '：' + txt);
    });
  }

  lines.push('');
  lines.push('【📏 最新生長指標（WHO 參考）】');
  const gl = report.health.growthLatest;
  const formatGrowthLine = (label, unit, item) => {
    if (!item) return null;
    const zone = item.band && item.band.zoneLabel ? (' · ' + item.band.zoneLabel) : '';
    return '• ' + label + '：' + item.value + ' ' + unit + '（' + item.dateKey + (item.ageAtMeasure ? ' · ' + item.ageAtMeasure : '') + zone + '）';
  };
  const gLines = [
    formatGrowthLine('體重', 'kg', gl.weightKg),
    formatGrowthLine('身高', 'cm', gl.heightCm),
    formatGrowthLine('頭圍', 'cm', gl.headCm)
  ].filter(Boolean);
  if (gLines.length > 0) gLines.forEach((l) => lines.push(l));
  else lines.push('• 暫未有體重／身高／頭圍記錄');

  if (report.vaccines.recentDone.length > 0 || report.vaccines.upcoming.length > 0) {
    lines.push('');
    lines.push('【💉 疫苗紀錄】');
    if (report.vaccines.recentDone.length > 0) {
      lines.push('• 近期已接種：' + report.vaccines.recentDone.map((v) => v.title + (v.date ? ' (' + v.date + ')' : '')).join('、'));
    }
    if (report.vaccines.upcoming.length > 0) {
      lines.push('• 已預約待接種：' + report.vaccines.upcoming.map((v) => v.title + ' (' + v.date + ')').join('、'));
    }
  }

  lines.push('');
  lines.push('【❓ 想問醫生嘅問題（' + report.questions.length + ' 題）】');
  if (report.questions.length === 0) {
    lines.push('• 暫未加入提問');
  } else {
    report.questions.forEach((q, idx) => {
      lines.push((idx + 1) + '. [' + (q.checked ? '✓ 已問' : '未問') + '] ' + q.question);
      if (q.answer) lines.push('   ↳ 醫生回覆：' + q.answer);
    });
  }

  return lines.join('\n');
}