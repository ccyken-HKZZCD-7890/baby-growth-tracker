/* ==========================================================================
   BB成長記錄表 v1.3.1 — modules/mod-timeline.js（分頁 2：24H 時間線・方案 B 定案版）
   1. 定案採用方案 B：每小時自動垂直撐高、活動 100% 全闊逐行排開、0 省略號，左欄保留睡眠色帶
   2. 頂部固定（日期切換列＋全日總計＋匯出圖片＋圖例），只有下方 24H 時間線列表獨立滾動
   3. 全部樣式抽離至 styles.css 語意化 Class（支援電腦大芒適配與覆診列印保留事件）
   4. 離線 PNG 圖片匯出完全同步方案 B 清晰排版
   ========================================================================== */

let ctx = null;
let rootEl = null;
let selectedDateKey = '';
let pngPreviewUrl = '';
let savedScrollTop = 0;
let viewMode = 'detail';
let detailFilter = 'all';
let routineFilter = 'all';
let routineDays = 7;

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

/* ==========================================================================
   Shared Label & Category Modifier Helpers
   ========================================================================== */

function getEventIcon(ev) {
  const r = ev && ev.record;
  if (!r) return '⭐';
  if (r.category === 'feed') {
    return (r.feedMode === 'breast' || r.milkType === 'direct') ? '🤱' : '🍼';
  }
  if (r.category === 'sleep') {
    return ev.sleepKind === 'night' ? '🌙' : '😴';
  }
  if (r.category === 'diaper') return '🧷';
  if (r.category === 'health') return '🌡️';
  return r.subEmoji || '⭐';
}

function formatReadableText(ev) {
  if (!ev || !ev.record) return '';
  const r = ev.record;
  if (r.category === 'more') return ev.shortText;
  return getEventIcon(ev) + ' ' + ev.shortText;
}

function getEventToneClass(ev) {
  const r = ev && ev.record;
  if (!r) return 'is-cat-more';
  if (ev.isSleep) {
    return ev.sleepKind === 'night' ? 'is-cat-sleep-night' : 'is-cat-sleep-day';
  }
  if (r.category === 'feed') return 'is-cat-feed';
  if (r.category === 'diaper') return 'is-cat-diaper';
  if (r.category === 'health') return 'is-cat-health';
  return 'is-cat-more';
}

/* ==========================================================================
   Option B Renderer: Auto-Expanding Hourly Full-Width Schedule (Pure CSS Classes)
   ========================================================================== */

function renderOptionBExpand(tl, isToday) {
  const buckets = ctx.utils.buildHourlyTimelineBuckets(tl);
  const now = new Date();
  const nowHour = now.getHours();
  const nowMinStr = ctx.utils.formatTimeHM(now.getTime());

  const sleepRecordById = new Map();
  (tl.events || []).forEach((ev) => {
    if (ev.isSleep && ev.record && ev.record.id) {
      sleepRecordById.set(ev.record.id, ev.record);
    }
  });

  const gridCard = el('div', { class: 'tl-grid-card' }, [
    el('div', { class: 'tl-col-head' }, [
      el('span', { text: '時間' }),
      el('span', { text: '全日活動（點擊任何項目直接編輯）' })
    ])
  ]);

  const rowsWrap = el('div', { class: 'tl-rows-wrap' });
  let renderedCount = 0;

  for (let h = 0; h < 24; h += 1) {
    const b = buckets[h];
    const hourEvents = detailFilter === 'all'
      ? b.events
      : b.events.filter((ev) => ev && ev.record && ev.record.category === detailFilter);
    const showSleepBands = detailFilter === 'all' || detailFilter === 'sleep';
    const hasSleep = showSleepBands && b.sleepBands.length > 0;
    const isNowRow = isToday && h === nowHour;
    if (hourEvents.length === 0 && !hasSleep && !isNowRow) continue;
    const isNightSleep = hasSleep && b.sleepBands.some((s) => s.sleepKind === 'night');

    const rowClasses = ['tl-hour-row'];
    if (renderedCount === 0) rowClasses.push('is-first-hour');
    else if (h % 3 === 0) rowClasses.push('is-major-hour');

    const leftClasses = ['tl-hour-left'];
    if (hasSleep) leftClasses.push(isNightSleep ? 'has-sleep-night' : 'has-sleep-day');
    else if (isNowRow) leftClasses.push('is-now');

    const leftCell = el('div', { class: leftClasses.join(' ') }, [
      el('span', {
        class: 'tl-hour-time' + (isNowRow ? ' is-now' : ''),
        text: ctx.utils.pad2(h) + ':00'
      }),
      isNowRow ? el('span', { class: 'tl-now-tag', text: '現在' }) : null
    ]);

    const rightCell = el('div', {
      class: 'tl-hour-right' + (hourEvents.length > 0 ? ' has-events' : '')
    });

    if (hourEvents.length === 0) {
      if (hasSleep) {
        const seg = b.sleepBands[0];
        const linkedSleepRec = sleepRecordById.get(seg.recordId) || null;
        rightCell.appendChild(el('button', {
          type: 'button',
          class: 'tl-sleep-cont-btn' + (isNightSleep ? ' is-night' : ' is-day'),
          text: (isNightSleep ? '🌙' : '😴') + ' 續瞓中（' + seg.startLabel + '–' + seg.endLabel + '）',
          onClick: () => {
            if (linkedSleepRec) ctx.openEditModal({ record: linkedSleepRec });
          }
        }));
      } else if (isNowRow) {
        rightCell.appendChild(el('span', {
          class: 'tl-now-line',
          text: '── 目前時間 ' + nowMinStr + ' ──'
        }));
      }
    } else {
      for (let i = 0; i < hourEvents.length; i += 1) {
        const ev = hourEvents[i];
        rightCell.appendChild(el('button', {
          type: 'button',
          class: 'tl-event-btn ' + getEventToneClass(ev),
          'aria-label': '編輯 ' + ev.timeLabel + ' ' + ev.shortText,
          onClick: () => ctx.openEditModal({ record: ev.record })
        }, [
          el('div', { class: 'tl-event-top' }, [
            el('span', { class: 'tl-event-time', text: ev.timeLabel }),
            el('span', { class: 'tl-event-title', text: formatReadableText(ev) })
          ]),
          ev.record && ev.record.note ? el('span', {
            class: 'tl-event-note',
            text: '備註：' + ev.record.note
          }) : null
        ]));
      }
    }

    rowsWrap.appendChild(el('div', { class: rowClasses.join(' ') }, [leftCell, rightCell]));
    renderedCount += 1;
  }

  if (renderedCount === 0) {
    rowsWrap.appendChild(el('div', { class: 'empty-state', text: '呢一日暫無符合條件嘅記錄。' }));
  }

  gridCard.appendChild(rowsWrap);
  return gridCard;
}

/* ==========================================================================
   Offline PNG Export (Option B Layout)
   ========================================================================== */

function getCanvasPalette(ev) {
  const r = ev && ev.record;
  if (ev && ev.isSleep) {
    return ev.sleepKind === 'night'
      ? { bg: '#eaeefb', border: '#445694', text: '#2a1f1a' }
      : { bg: '#eff3fc', border: '#5d76bf', text: '#2a1f1a' };
  }
  if (r && r.category === 'feed') return { bg: '#fff0e5', border: '#b34d1c', text: '#2a1f1a' };
  if (r && r.category === 'diaper') return { bg: '#e1f3f0', border: '#1c7066', text: '#2a1f1a' };
  if (r && r.category === 'health') return { bg: '#fceaf0', border: '#a83c5d', text: '#2a1f1a' };
  return { bg: '#f2eaf9', border: '#6f498f', text: '#2a1f1a' };
}

function generateTimelinePng(tlData, dateKey) {
  const headerH = 94;
  const leftMargin = 66;
  const rightMargin = 20;
  const width = 760;
  const laneW = width - leftMargin - rightMargin;

  const buckets = ctx.utils.buildHourlyTimelineBuckets(tlData);
  const hourlyRows = [];
  let yCursor = headerH;
  for (let h = 0; h < 24; h += 1) {
    const b = buckets[h];
    const count = b.events.length;
    const rowH = count === 0 ? 30 : (14 + count * 34);
    hourlyRows.push({ bucket: b, y: yCursor, h: rowH });
    yCursor += rowH;
  }
  const totalHeight = yCursor + 28;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const c = canvas.getContext('2d');

  // Warm paper background
  c.fillStyle = '#fff9f4';
  c.fillRect(0, 0, width, totalHeight);

  // Header
  c.fillStyle = '#2a1f1a';
  c.font = 'bold 21px -apple-system, BlinkMacSystemFont, "PingFang HK", sans-serif';
  c.fillText('🍼 BB成長記錄表 — 24H 時間線 (' + ctx.utils.formatDateChineseWithWeekday(dateKey) + ')', 20, 36);

  const s = tlData.summary;
  const sleepH = Math.round((s.totalSleepSec / 3600) * 10) / 10;
  c.fillStyle = '#5c493f';
  c.font = 'bold 14px -apple-system, BlinkMacSystemFont, "PingFang HK", sans-serif';
  c.fillText(
    '全日總計：奶 ' + s.totalMilkMl + 'ml (' + s.feedCount + '次) ｜ 瞓 ' + sleepH + ' 小時 ｜ 換片 ' + s.wetCount + '尿 ' + s.dirtyCount + '屎',
    20,
    64
  );

  for (let h = 0; h < hourlyRows.length; h += 1) {
    const row = hourlyRows[h];
    const b = row.bucket;
    const hasSleep = b.sleepBands.length > 0;
    const isNight = hasSleep && b.sleepBands.some((seg) => seg.sleepKind === 'night');

    c.strokeStyle = h % 3 === 0 ? '#d8c3b2' : '#efe3d8';
    c.lineWidth = h % 3 === 0 ? 1.5 : 1;
    c.beginPath();
    c.moveTo(16, row.y);
    c.lineTo(width - rightMargin, row.y);
    c.stroke();

    if (hasSleep) {
      c.fillStyle = '#eaeefb';
      c.fillRect(16, row.y, leftMargin - 20, row.h);
      c.fillStyle = isNight ? '#445694' : '#5d76bf';
      c.fillRect(leftMargin - 8, row.y, 4, row.h);
    }

    c.fillStyle = '#5c493f';
    c.font = 'bold 12px ui-monospace, Menlo, monospace';
    c.textAlign = 'right';
    c.fillText(ctx.utils.pad2(h) + ':00', leftMargin - 12, row.y + 19);
    c.textAlign = 'left';

    if (b.events.length === 0 && hasSleep) {
      const seg = b.sleepBands[0];
      c.fillStyle = '#5c493f';
      c.font = '12px -apple-system, BlinkMacSystemFont, "PingFang HK", sans-serif';
      c.fillText((isNight ? '🌙' : '😴') + ' 續瞓中（' + seg.startLabel + '–' + seg.endLabel + '）', leftMargin + 8, row.y + 19);
    } else {
      for (let i = 0; i < b.events.length; i += 1) {
        const ev = b.events[i];
        const pal = getCanvasPalette(ev);
        const x = leftMargin + 6;
        const y = row.y + 7 + i * 34;
        const w = laneW - 10;
        const hBox = 28;

        c.fillStyle = pal.bg;
        c.fillRect(x, y, w, hBox);
        c.fillStyle = pal.border;
        c.fillRect(x, y, 5, hBox);

        c.save();
        c.beginPath();
        c.rect(x + 8, y + 2, w - 12, hBox - 4);
        c.clip();
        c.fillStyle = pal.text;
        c.font = 'bold 12.5px -apple-system, BlinkMacSystemFont, "PingFang HK", sans-serif';
        const noteSuffix = ev.record && ev.record.note ? (' — ' + ev.record.note) : '';
        c.fillText(ev.timeLabel + '  ' + formatReadableText(ev) + noteSuffix, x + 10, y + 18);
        c.restore();
      }
    }
  }

  return canvas.toDataURL('image/png');
}

/* ==========================================================================
   Main Timeline Render (Fixed Top Controls + Independently Scrollable List)
   ========================================================================== */

function captureScrollPos() {
  if (!rootEl) return;
  const scroller = rootEl.querySelector('.panel-scroll-body');
  if (scroller) savedScrollTop = scroller.scrollTop;
}

function formatShortDateWithWeekday(dateKey) {
  const d = ctx.utils.parseLocalDateKey(dateKey);
  if (!d) return dateKey;
  const wds = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  return ctx.utils.pad2(d.getMonth() + 1) + '/' + ctx.utils.pad2(d.getDate()) + ' (' + wds[d.getDay()] + ')';
}

function renderRoutineView(records, todayKey) {
  const filterRow = el('div', { class: 'rt-filter-row', role: 'group', 'aria-label': '作息篩選' }, [
    ['all', '✨ 全部總覽'],
    ['feed', '🍼 食奶'],
    ['sleep', '💤 瞓覺'],
    ['diaper', '🧷 換尿片']
  ].map(([k, lbl]) => el('button', {
    type: 'button',
    class: 'rt-filter-btn',
    'aria-pressed': String(routineFilter === k),
    text: lbl,
    onClick: () => {
      routineFilter = k;
      render(false);
    }
  })));

  const daysToggle = el('div', { class: 'rt-days-toggle', role: 'group', 'aria-label': '顯示日數' }, [7, 14].map((n) => el('button', {
    type: 'button',
    class: 'rt-days-btn',
    'aria-pressed': String(routineDays === n),
    text: n + '日',
    onClick: () => {
      routineDays = n;
      render(false);
    }
  })));

  const toolbar = el('div', { class: 'rt-toolbar' }, [filterRow, daysToggle]);

  const axisRow = el('div', { class: 'rt-axis-row', 'aria-hidden': 'true' }, [
    '00:00', '06:00', '12:00', '18:00', '24:00'
  ].map((lbl) => el('span', { text: lbl })));

  const list = el('div', { class: 'rt-day-list' });

  const dayKeys = [];
  for (let i = 0; i < routineDays; i += 1) {
    dayKeys.push(ctx.utils.shiftDateKey(todayKey, -i));
  }
  const multiDayMap = ctx.utils.getMultiDayTimelineData(records, dayKeys);

  for (let i = 0; i < dayKeys.length; i += 1) {
    const dayKey = dayKeys[i];
    const tl = multiDayMap.get(dayKey) || { dateKey: dayKey, sleepSegments: [], events: [], summary: { totalMilkMl: 0, feedCount: 0, totalSleepSec: 0, nightSleepSec: 0, daySleepSec: 0, wetCount: 0, dirtyCount: 0 } };
    const s = tl.summary;
    const sleepRecordById = new Map();
    for (let eIdx = 0; eIdx < tl.events.length; eIdx += 1) {
      const ev = tl.events[eIdx];
      if (ev.isSleep && ev.record && ev.record.id) {
        sleepRecordById.set(ev.record.id, ev.record);
      }
    }

    const sleepCount = tl.sleepSegments.length;
    const sleepH = Math.round((s.totalSleepSec / 3600) * 10) / 10;
    const diaperTotal = tl.events.filter((ev) => ev.record && ev.record.category === 'diaper').length;

    const feedPillText = s.feedCount > 0
      ? ('🍼 ' + s.feedCount + '次' + (s.totalMilkMl > 0 ? ' · ' + s.totalMilkMl + 'ml' : ''))
      : '🍼 0次';
    const sleepPillText = '💤 ' + sleepCount + '次 · ' + sleepH + 'h';
    const diaperPillText = '🧷 ' + diaperTotal + '次' + (s.dirtyCount > 0 ? '(💩' + s.dirtyCount + ')' : '');

    const head = el('div', { class: 'rt-day-head' }, [
      el('button', {
        type: 'button',
        class: 'rt-day-title',
        text: formatShortDateWithWeekday(dayKey) + ' ›',
        'aria-label': '開啟 ' + dayKey + ' 詳細時間線',
        onClick: () => {
          selectedDateKey = dayKey;
          ctx.setSelectedDateKey(dayKey);
          viewMode = 'detail';
          render(false);
        }
      }),
      el('div', { class: 'rt-day-pills' }, [
        el('span', { class: 'rt-pill rt-pill-feed' + (routineFilter !== 'all' && routineFilter !== 'feed' ? ' is-dim' : ''), text: feedPillText }),
        el('span', { class: 'rt-pill rt-pill-sleep' + (routineFilter !== 'all' && routineFilter !== 'sleep' ? ' is-dim' : ''), text: sleepPillText }),
        el('span', { class: 'rt-pill rt-pill-diaper' + (routineFilter !== 'all' && routineFilter !== 'diaper' ? ' is-dim' : ''), text: diaperPillText })
      ])
    ]);

    const track = el('div', { class: 'rt-track' }, [
      el('span', { class: 'rt-night-left', 'aria-hidden': 'true' }),
      el('span', { class: 'rt-night-right', 'aria-hidden': 'true' }),
      el('span', { class: 'rt-grid-line', style: 'left:25%', 'aria-hidden': 'true' }),
      el('span', { class: 'rt-grid-line', style: 'left:50%', 'aria-hidden': 'true' }),
      el('span', { class: 'rt-grid-line', style: 'left:75%', 'aria-hidden': 'true' })
    ]);

    if (routineFilter === 'all' || routineFilter === 'sleep') {
      for (let j = 0; j < tl.sleepSegments.length; j += 1) {
        const seg = tl.sleepSegments[j];
        const leftPct = Math.max(0, Math.min(100, (seg.startHour / 24) * 100));
        const widthPct = Math.max(1.2, Math.min(100 - leftPct, ((seg.endHour - seg.startHour) / 24) * 100));
        const linkedRec = sleepRecordById.get(seg.recordId) || null;
        track.appendChild(el('button', {
          type: 'button',
          class: 'rt-sleep-block',
          style: 'left:' + leftPct.toFixed(2) + '%;width:' + widthPct.toFixed(2) + '%',
          title: seg.startLabel + '–' + seg.endLabel + ' · ' + ctx.utils.formatDurationLabel(seg.durationSec),
          'aria-label': '瞓覺 ' + seg.startLabel + ' 至 ' + seg.endLabel,
          onClick: () => { if (linkedRec) ctx.openEditModal({ record: linkedRec }); }
        }));
      }
    }

    for (let j = 0; j < tl.events.length; j += 1) {
      const ev = tl.events[j];
      const r = ev.record;
      if (!r) continue;
      if (r.category === 'feed' && (routineFilter === 'all' || routineFilter === 'feed')) {
        const pct = Math.max(1, Math.min(99, (ev.hourFloat / 24) * 100));
        track.appendChild(el('button', {
          type: 'button',
          class: 'rt-dot-feed',
          style: 'left:' + pct.toFixed(2) + '%',
          title: ev.timeLabel + ' ' + ev.shortText,
          'aria-label': '食奶 ' + ev.timeLabel + ' ' + ev.shortText,
          onClick: () => ctx.openEditModal({ record: r })
        }));
      } else if (r.category === 'diaper' && (routineFilter === 'all' || routineFilter === 'diaper')) {
        const pct = Math.max(1, Math.min(99, (ev.hourFloat / 24) * 100));
        const isPoop = r.diaperType === 'dirty' || r.diaperType === 'both';
        track.appendChild(el('button', {
          type: 'button',
          class: 'rt-dot-diaper ' + (isPoop ? 'is-poop' : 'is-wet'),
          style: 'left:' + pct.toFixed(2) + '%',
          title: ev.timeLabel + ' ' + ev.shortText,
          'aria-label': '換片 ' + ev.timeLabel + ' ' + ev.shortText,
          onClick: () => ctx.openEditModal({ record: r })
        }));
      }
    }

    list.appendChild(el('div', { class: 'rt-day-card' }, [head, track]));
  }

  return {
    topNodes: [toolbar, axisRow],
    bodyNode: list
  };
}

function render(preserveScroll = false) {
  if (!rootEl || !ctx) return;
  if (preserveScroll) captureScrollPos();
  else savedScrollTop = 0;

  clear(rootEl);

  const { records } = ctx.getState();
  const todayKey = ctx.utils.toLocalDateKey(Date.now());
  if (!ctx.utils.parseLocalDateKey(selectedDateKey)) selectedDateKey = todayKey;

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });

  const modeSwitch = el('div', { class: 'tl-mode-switch', role: 'tablist', 'aria-label': '時間線檢視模式' }, [
    ['detail', '📋 24H 詳細時間線'],
    ['routine', '📊 24小時作息']
  ].map(([k, lbl]) => el('button', {
    type: 'button',
    role: 'tab',
    class: 'tl-mode-btn',
    'aria-selected': String(viewMode === k),
    text: lbl,
    onClick: () => {
      if (viewMode === k) return;
      viewMode = k;
      pngPreviewUrl = '';
      render(false);
    }
  })));

  if (viewMode === 'routine') {
    const routine = renderRoutineView(records, todayKey);
    panel.appendChild(el('div', { class: 'panel-fixed-top' }, [
      modeSwitch,
      ...routine.topNodes
    ]));
    const scrollBody = el('div', { class: 'panel-scroll-body' }, [routine.bodyNode]);
    panel.appendChild(scrollBody);
    rootEl.appendChild(panel);
    if (preserveScroll && savedScrollTop > 0) {
      scrollBody.scrollTop = savedScrollTop;
    }
    return;
  }

  const tl = ctx.utils.getTimelineDataForDate(records, selectedDateKey);
  const s = tl.summary;
  const totalSleepH = Math.round((s.totalSleepSec / 3600) * 10) / 10;
  const nightH = Math.round((s.nightSleepSec / 3600) * 10) / 10;
  const dayH = Math.round((s.daySleepSec / 3600) * 10) / 10;

  // Fixed Top: Date Nav + Summary + Legend
  const datePicker = ctx.utils.createUnifiedDateInput({
    id: 'input-tl-date',
    value: selectedDateKey,
    ariaLabel: '選擇 24 小時時間線日期',
    onChange: (nextVal) => {
      if (ctx.utils.parseLocalDateKey(nextVal)) {
        selectedDateKey = nextVal;
        ctx.setSelectedDateKey(selectedDateKey);
        pngPreviewUrl = '';
        render(false);
      }
    }
  });

  const dateNavCard = el('div', { class: 'date-nav-card' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      'aria-label': '前一日',
      text: '◀',
      onClick: () => {
        selectedDateKey = ctx.utils.shiftDateKey(selectedDateKey, -1);
        ctx.setSelectedDateKey(selectedDateKey);
        pngPreviewUrl = '';
        render(false);
      }
    }),
    el('div', { class: 'date-picker-wrap' }, [
      el('label', { for: 'input-tl-date', class: 'sr-only', text: '選擇 24 小時時間線日期' }),
      datePicker
    ]),
    el('button', {
      type: 'button',
      class: 'btn-mini btn-accent',
      text: '今日',
      onClick: () => {
        selectedDateKey = todayKey;
        ctx.setSelectedDateKey(selectedDateKey);
        pngPreviewUrl = '';
        render(false);
      }
    }),
    el('button', {
      type: 'button',
      class: 'btn-mini',
      'aria-label': '後一日',
      text: '▶',
      onClick: () => {
        selectedDateKey = ctx.utils.shiftDateKey(selectedDateKey, 1);
        ctx.setSelectedDateKey(selectedDateKey);
        pngPreviewUrl = '';
        render(false);
      }
    })
  ]);

  const line2Parts = ['換片 ' + s.wetCount + '尿 ' + s.dirtyCount + '屎'];
  if (s.latestTempC != null) line2Parts.push('體溫 ' + s.latestTempC + '°C');
  if (s.latestWeightKg != null) line2Parts.push('體重 ' + s.latestWeightKg + 'kg');

  const summaryCard = el('div', { class: 'tl-summary-card' }, [
    el('div', { class: 'tl-summary-text' }, [
      el('strong', { text: '全日總計：奶 ' + s.totalMilkMl + 'ml (' + s.feedCount + '次) · 瞓 ' + totalSleepH + 'h (夜' + nightH + '/日' + dayH + ')' }),
      el('span', { text: line2Parts.join(' · ') })
    ]),
    el('button', {
      type: 'button',
      class: 'btn-mini btn-solid-accent',
      text: '🖼️ 匯出圖片',
      onClick: () => {
        pngPreviewUrl = generateTimelinePng(tl, selectedDateKey);
        render(false);
        ctx.toast('🖼️ 已離線生成當日 24H 時間表圖片');
      }
    })
  ]);

  const legendEl = el('div', { class: 'tl-legend', 'aria-label': '時間線圖例' }, [
    ['dot-sleep', '瞓覺色帶'],
    ['dot-milk', '食奶'],
    ['dot-diaper', '換片'],
    ['dot-health', '體溫/生長'],
    ['dot-more', '更多']
  ].map(([dotCls, lbl]) => el('span', { class: 'legend-item' }, [
    el('span', { class: 'legend-dot ' + dotCls, 'aria-hidden': 'true' }),
    lbl
  ])));

  const detailFilterBar = el('div', { class: 'rt-filter-row', role: 'group', 'aria-label': '篩選時間線項目' }, [
    ['all', '✨ 全部'],
    ['feed', '🍼 食奶'],
    ['diaper', '🧷 換片'],
    ['sleep', '💤 瞓覺']
  ].map(([fKey, lbl]) => el('button', {
    type: 'button',
    class: 'rt-filter-btn',
    'aria-pressed': String(detailFilter === fKey),
    text: lbl,
    onClick: () => { detailFilter = fKey; render(false); }
  })));

  panel.appendChild(el('div', { class: 'panel-fixed-top' }, [
    modeSwitch,
    dateNavCard,
    summaryCard,
    detailFilterBar,
    legendEl
  ]));

  const scrollBody = el('div', { class: 'panel-scroll-body' });

  if (pngPreviewUrl) {
    scrollBody.appendChild(el('div', { class: 'png-preview-wrap' }, [
      el('div', { class: 'png-actions' }, [
        el('strong', { text: '當日 24H 時間表圖片（離線生成）' }),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '✕ 關閉',
          onClick: () => { pngPreviewUrl = ''; render(true); }
        })
      ]),
      el('img', { src: pngPreviewUrl, alt: selectedDateKey + ' 24小時育兒時間表圖片' }),
      el('div', { class: 'png-actions' }, [
        el('a', {
          class: 'btn-secondary',
          href: pngPreviewUrl,
          download: 'bb-timeline-' + selectedDateKey + '.png',
          text: '⬇ 下載圖片'
        }),
        el('span', { class: 'helper-text', text: 'iPhone 可直接長按圖片儲存或傳去 WhatsApp' })
      ])
    ]));
  }

  scrollBody.appendChild(renderOptionBExpand(tl, selectedDateKey === todayKey));
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);

  if (preserveScroll && savedScrollTop > 0) {
    scrollBody.scrollTop = savedScrollTop;
  }
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
    selectedDateKey = ctx.getState().selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
  },
  mount(container) {
    rootEl = container;
    selectedDateKey = ctx.getState().selectedDateKey || selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
    render(false);
  },
  unmount() {
    pngPreviewUrl = '';
    rootEl = null;
  },
  onDataChange() {
    render(true);
  }
};
