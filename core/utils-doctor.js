/* ==========================================================================
   BB成長記錄表 v1.5.8b — core/utils-doctor.js（懶加載：覆診提問複製＋一頁式覆診報告引擎）
   由 core/utils-views.js 拆出：僅於開啟「覆診／睇醫生日程」時載入，減輕首屏啟動負擔
   ========================================================================== */

import { LIMITS, POOP_COLORS } from './utils-constants.js';
import {
  generateId,
  toLocalDateKey,
  getLocalDayBounds,
  shiftDateKey,
  formatDateChineseWithWeekday,
  formatTimeHM,
  normalizeDoctorQuestions,
  normalizeGrowthItem,
  getActiveRecords
} from './utils-domain.js';
import {
  computeChartSeries,
  normalizeBabyProfile,
  calculateBabyAge,
  interpolateGrowthPercentile,
  computeDailyMilkReference
} from './utils-views.js';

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
