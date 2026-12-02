/* ==========================================================================
   BB成長記錄表 v1.2 — modules/mod-timeline.js（分頁 2：24H 時間線・方案 B 定案版）
   1. 定案採用方案 B：每小時自動垂直撐高、活動 100% 全闊逐行排開、0 省略號，左欄保留睡眠色帶
   2. 頂部固定（日期切換列＋全日總計＋匯出圖片＋圖例），只有下方 24H 時間線列表獨立滾動
   3. 編輯記錄或背景同步後自動保持原本滾動位置，唔會無故彈返上 00:00
   4. 離線 PNG 圖片匯出完全同步方案 B 清晰排版
   ========================================================================== */

let ctx = null;
let rootEl = null;
let selectedDateKey = '';
let pngPreviewUrl = '';
let savedScrollTop = 0;

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

/* ==========================================================================
   Shared Label & Color Helpers (Light / Dark Mode Safe via CSS Variables)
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

function getCategoryStyleTokens(ev) {
  const r = ev && ev.record;
  if (!r) {
    return { bg: 'var(--more-soft)', border: 'var(--more)', text: 'var(--text)' };
  }
  if (ev.isSleep) {
    return {
      bg: 'var(--sleep-soft)',
      border: ev.sleepKind === 'night' ? 'var(--sleep)' : 'var(--sleep-day)',
      text: 'var(--text)'
    };
  }
  if (r.category === 'feed') {
    return { bg: 'var(--milk-soft)', border: 'var(--milk)', text: 'var(--text)' };
  }
  if (r.category === 'diaper') {
    return { bg: 'var(--diaper-soft)', border: 'var(--diaper)', text: 'var(--text)' };
  }
  if (r.category === 'health') {
    return { bg: 'var(--health-soft)', border: 'var(--health)', text: 'var(--text)' };
  }
  return { bg: 'var(--more-soft)', border: 'var(--more)', text: 'var(--text)' };
}

/* ==========================================================================
   Hourly Buckets Data Prep (Option B: Auto-Expanding Full-Width Rows)
   ========================================================================== */

function buildHourlyBuckets(tl) {
  const buckets = [];
  for (let h = 0; h < 24; h += 1) {
    buckets.push({
      hour: h,
      sleepBands: [],
      events: []
    });
  }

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
      return (a.record.timestamp || 0) - (b.record.timestamp || 0);
    });
  }

  return buckets;
}

/* ==========================================================================
   Option B Renderer: Auto-Expanding Hourly Full-Width Schedule
   ========================================================================== */

function renderOptionBExpand(tl, isToday) {
  const buckets = buildHourlyBuckets(tl);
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

  const rowsWrap = el('div', { style: 'display:flex;flex-direction:column;' });

  for (let h = 0; h < 24; h += 1) {
    const b = buckets[h];
    const hasSleep = b.sleepBands.length > 0;
    const isNightSleep = hasSleep && b.sleepBands.some((s) => s.sleepKind === 'night');
    const isNowRow = isToday && h === nowHour;
    const borderTop = h === 0
      ? 'none'
      : (h % 3 === 0 ? '1.5px solid var(--border)' : '1px solid var(--border)');

    const ribbonColor = hasSleep
      ? (isNightSleep ? 'var(--sleep)' : 'var(--sleep-day)')
      : 'transparent';

    const leftCell = el('div', {
      style:
        'width:56px;flex-shrink:0;padding:6px 7px 6px 4px;display:flex;flex-direction:column;' +
        'align-items:flex-end;justify-content:flex-start;gap:2px;position:relative;' +
        'border-right:4px solid ' + ribbonColor + ';' +
        'background:' + (hasSleep ? 'var(--sleep-soft)' : (isNowRow ? 'var(--danger-soft)' : 'transparent')) + ';'
    }, [
      el('span', {
        style:
          'font-family:var(--font-mono);font-size:0.72rem;font-weight:800;' +
          'color:' + (isNowRow ? 'var(--danger)' : 'var(--text-muted)') + ';',
        text: ctx.utils.pad2(h) + ':00'
      }),
      isNowRow ? el('span', {
        style: 'font-size:0.62rem;font-weight:900;color:var(--danger);',
        text: '現在'
      }) : null
    ]);

    const rightCell = el('div', {
      style:
        'flex:1;min-width:0;padding:' + (b.events.length > 0 ? '6px 8px' : '4px 8px') + ';' +
        'display:flex;flex-direction:column;gap:5px;justify-content:center;' +
        'min-height:' + (b.events.length > 0 ? '40px' : '28px') + ';' +
        'border-left:1px solid var(--border);'
    });

    if (b.events.length === 0) {
      if (hasSleep) {
        const seg = b.sleepBands[0];
        const linkedSleepRec = sleepRecordById.get(seg.recordId) || null;
        rightCell.appendChild(el('button', {
          type: 'button',
          style:
            'width:100%;border:1px dashed ' + (isNightSleep ? 'var(--sleep)' : 'var(--sleep-day)') + ';' +
            'border-radius:8px;background:var(--sleep-soft);color:var(--text-muted);' +
            'padding:3px 8px;text-align:left;font-size:0.73rem;font-weight:700;',
          text: (isNightSleep ? '🌙' : '😴') + ' 續瞓中（' + seg.startLabel + '–' + seg.endLabel + '）',
          onClick: () => {
            if (linkedSleepRec) ctx.openEditModal({ record: linkedSleepRec });
          }
        }));
      } else if (isNowRow) {
        rightCell.appendChild(el('span', {
          style: 'font-size:0.72rem;font-weight:800;color:var(--danger);',
          text: '── 目前時間 ' + nowMinStr + ' ──'
        }));
      }
    } else {
      for (let i = 0; i < b.events.length; i += 1) {
        const ev = b.events[i];
        const tok = getCategoryStyleTokens(ev);
        rightCell.appendChild(el('button', {
          type: 'button',
          'aria-label': '編輯 ' + ev.timeLabel + ' ' + ev.shortText,
          style:
            'width:100%;border:1.5px solid ' + tok.border + ';border-left:5px solid ' + tok.border + ';' +
            'border-radius:9px;background:' + tok.bg + ';color:' + tok.text + ';' +
            'padding:6px 9px;text-align:left;display:flex;flex-direction:column;gap:2px;',
          onClick: () => ctx.openEditModal({ record: ev.record })
        }, [
          el('div', {
            style: 'display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;'
          }, [
            el('span', {
              style: 'font-family:var(--font-mono);font-size:0.76rem;font-weight:900;color:var(--text-muted);flex-shrink:0;',
              text: ev.timeLabel
            }),
            el('span', {
              style: 'font-size:0.84rem;font-weight:800;color:var(--text);overflow-wrap:anywhere;',
              text: formatReadableText(ev)
            })
          ]),
          ev.record && ev.record.note ? el('span', {
            style: 'font-size:0.74rem;color:var(--text-muted);overflow-wrap:anywhere;',
            text: '備註：' + ev.record.note
          }) : null
        ]));
      }
    }

    rowsWrap.appendChild(el('div', {
      style: 'display:flex;align-items:stretch;border-top:' + borderTop + ';'
    }, [leftCell, rightCell]));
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

  const buckets = buildHourlyBuckets(tlData);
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

function render(preserveScroll = false) {
  if (!rootEl || !ctx) return;
  if (preserveScroll) captureScrollPos();
  else savedScrollTop = 0;

  clear(rootEl);

  const { records } = ctx.getState();
  const todayKey = ctx.utils.toLocalDateKey(Date.now());
  if (!ctx.utils.parseLocalDateKey(selectedDateKey)) selectedDateKey = todayKey;

  const tl = ctx.utils.getTimelineDataForDate(records, selectedDateKey);
  const s = tl.summary;
  const totalSleepH = Math.round((s.totalSleepSec / 3600) * 10) / 10;
  const nightH = Math.round((s.nightSleepSec / 3600) * 10) / 10;
  const dayH = Math.round((s.daySleepSec / 3600) * 10) / 10;

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });

  // Fixed Top: Date Nav + Summary + Legend (Always pinned so user can switch days anytime)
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

  panel.appendChild(el('div', { class: 'panel-fixed-top' }, [
    dateNavCard,
    summaryCard,
    legendEl
  ]));

  // Independently Scrollable Body: PNG Preview (if generated) + 24H Schedule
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
    rootEl = null;
  },
  onDataChange() {
    render(true);
  }
};