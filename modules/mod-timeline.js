/* ==========================================================================
   BB成長記錄表 v1.2 — modules/mod-timeline.js（分頁 2：24H 時間線雙模式試用版）
   提供頂部即時切換，只需上傳本檔即可喺手機親身比較兩個方案：
   1. 方案 B（expand）：每小時自動垂直撐高，所有活動 100% 全闊逐行排開、0 省略號，左欄保留睡眠色帶
   2. 方案 C（tall）  ：加長 24H 真實比例（每小時 108px＋半小時參考線），撞時間全闊自動向下順延唔切幼條
   兩個模式均支援點擊直接編輯，並同步套用於離線 PNG 圖片匯出。
   ========================================================================== */

let ctx = null;
let rootEl = null;
let selectedDateKey = '';
let pngPreviewUrl = '';
let viewMode = 'expand'; // 'expand' (方案B 自動撐高) | 'tall' (方案C 加長24H比例)

const VIEW_MODE_STATE_KEY = 'timeline_view_mode_v1';
const TALL_HOUR_PX = 108; // 24h * 108px = 2592px (~2.5x taller than 44px)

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
  // Avoid duplicating emoji when `more` shortText already starts with subEmoji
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
      text: 'var(--text)',
      solid: ev.sleepKind === 'night' ? 'var(--sleep)' : 'var(--sleep-day)'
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
   Option B Data Prep: Hourly Auto-Expanding Full-Width Rows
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

  // Mark which hours are covered by sleep segments (for left sleep ribbon + continuation hint)
  const sleepSegs = Array.isArray(tl.sleepSegments) ? tl.sleepSegments : [];
  for (let i = 0; i < sleepSegs.length; i += 1) {
    const seg = sleepSegs[i];
    const startH = Math.max(0, Math.min(23, Math.floor(seg.startHour)));
    const endH = Math.max(startH, Math.min(23, Math.floor(Math.max(seg.startHour, seg.endHour - 0.0001))));
    for (let h = startH; h <= endH; h += 1) {
      buckets[h].sleepBands.push(seg);
    }
  }

  // Place every event into its starting hour bucket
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
   Option C Data Prep: Tall 24H Proportional + Full-Width Anti-Collision Cascade
   ========================================================================== */

function buildTallProportionalLayout(events, hourPx) {
  const sleepItems = [];
  const activityItems = [];
  const minCanvasH = 24 * hourPx;
  let maxBottomPx = minCanvasH;

  const list = Array.isArray(events) ? events : [];
  for (let i = 0; i < list.length; i += 1) {
    const ev = list[i];
    if (ev.isSleep) {
      const topPx = Math.round(ev.startHour * hourPx);
      const heightPx = Math.max(30, Math.round((ev.endHour - ev.startHour) * hourPx));
      sleepItems.push({
        ev,
        topPx,
        heightPx,
        bottomPx: topPx + heightPx
      });
      if (topPx + heightPx > maxBottomPx) maxBottomPx = topPx + heightPx;
    } else {
      const idealTop = Math.round(ev.startHour * hourPx);
      const exactH = ev.hasDuration ? Math.round((ev.endHour - ev.startHour) * hourPx) : 0;
      const baseH = ev.record && ev.record.note ? 44 : 30;
      const heightPx = Math.max(baseH, exactH);
      activityItems.push({
        ev,
        idealTop,
        topPx: idealTop,
        heightPx,
        bottomPx: idealTop + heightPx,
        wasNudged: false
      });
    }
  }

  // Cascade overlapping non-sleep activities cleanly downward at 100% full width (zero skinny columns)
  activityItems.sort((a, b) => {
    if (a.idealTop !== b.idealTop) return a.idealTop - b.idealTop;
    return (a.ev.record.timestamp || 0) - (b.ev.record.timestamp || 0);
  });

  let cursorBottom = -10;
  for (let i = 0; i < activityItems.length; i += 1) {
    const it = activityItems[i];
    if (it.idealTop < cursorBottom + 4) {
      it.topPx = cursorBottom + 4;
      it.wasNudged = true;
    } else {
      it.topPx = it.idealTop;
    }
    it.bottomPx = it.topPx + it.heightPx;
    cursorBottom = it.bottomPx;
    if (it.bottomPx + 8 > maxBottomPx) maxBottomPx = it.bottomPx + 8;
  }

  return {
    sleepItems,
    activityItems,
    canvasHeightPx: maxBottomPx
  };
}

/* ==========================================================================
   Option B Renderer: Auto-Expanding Hourly Full-Width Schedule
   ========================================================================== */

function renderOptionBExpand(tl, isToday) {
  const buckets = buildHourlyBuckets(tl);
  const now = new Date();
  const nowHour = now.getHours();
  const nowMinStr = ctx.utils.formatTimeHM(now.getTime());

  // Build map from recordId -> record for clicking continuation sleep strips
  const sleepRecordById = new Map();
  (tl.events || []).forEach((ev) => {
    if (ev.isSleep && ev.record && ev.record.id) {
      sleepRecordById.set(ev.record.id, ev.record);
    }
  });

  const gridCard = el('div', { class: 'tl-grid-card' }, [
    el('div', { class: 'tl-col-head' }, [
      el('span', { text: '時間' }),
      el('span', { text: '方案B：每小時自動撐高（全闊逐行・點任何項目直接編輯）' })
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

    // Left time cell with continuous vertical sleep ribbon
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

    // Right auto-expanding events column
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
        const contBtn = el('button', {
          type: 'button',
          style:
            'width:100%;border:1px dashed ' + (isNightSleep ? 'var(--sleep)' : 'var(--sleep-day)') + ';' +
            'border-radius:8px;background:var(--sleep-soft);color:var(--text-muted);' +
            'padding:3px 8px;text-align:left;font-size:0.73rem;font-weight:700;',
          text: (isNightSleep ? '🌙' : '😴') + ' 續瞓中（' + seg.startLabel + '–' + seg.endLabel + '）',
          onClick: () => {
            if (linkedSleepRec) ctx.openEditModal({ record: linkedSleepRec });
          }
        });
        rightCell.appendChild(contBtn);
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
        const cardBtn = el('button', {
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
        ]);
        rightCell.appendChild(cardBtn);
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
   Option C Renderer: Tall 24H Proportional Canvas + Full-Width Cascade
   ========================================================================== */

function renderOptionCTall(tl, isToday) {
  const layout = buildTallProportionalLayout(tl.events, TALL_HOUR_PX);

  const gridCard = el('div', { class: 'tl-grid-card' }, [
    el('div', { class: 'tl-col-head' }, [
      el('span', { text: '時間' }),
      el('span', { text: '方案C：加長 24H 比例（每小時拉長 2.5 倍・撞時間全闊順延）' })
    ])
  ]);

  const canvas = el('div', {
    class: 'tl-canvas',
    style: 'height:' + layout.canvasHeightPx + 'px;'
  });

  // Hour & Half-Hour Grid Lines
  for (let h = 0; h < 24; h += 1) {
    const top = h * TALL_HOUR_PX;
    canvas.appendChild(el('div', {
      class: 'tl-hour-row major',
      style: 'top:' + top + 'px;'
    }));
    canvas.appendChild(el('span', {
      class: 'tl-hour-label',
      style: 'top:' + (top + 8) + 'px;',
      text: ctx.utils.pad2(h) + ':00'
    }));

    // Subtle :30 half-hour guide line
    const halfTop = top + Math.round(TALL_HOUR_PX / 2);
    canvas.appendChild(el('div', {
      class: 'tl-hour-row',
      style: 'top:' + halfTop + 'px;border-top:1px dashed var(--border);background:transparent;opacity:0.65;'
    }));
    canvas.appendChild(el('span', {
      class: 'tl-hour-label',
      style: 'top:' + (halfTop + 6) + 'px;font-size:0.62rem;opacity:0.65;',
      text: ctx.utils.pad2(h) + ':30'
    }));
  }

  // Now line if viewing today
  if (isToday) {
    const now = new Date();
    const nowTop = Math.round((now.getHours() + now.getMinutes() / 60) * TALL_HOUR_PX);
    canvas.appendChild(el('div', {
      class: 'tl-now-line',
      style: 'top:' + nowTop + 'px;z-index:5;',
      'aria-hidden': 'true'
    }));
  }

  const lane = el('div', { class: 'tl-unified-lane' });

  // Layer 1: Proportional Sleep Bands (full width, calm tinted background)
  for (let i = 0; i < layout.sleepItems.length; i += 1) {
    const item = layout.sleepItems[i];
    const ev = item.ev;
    const tok = getCategoryStyleTokens(ev);
    const pill = el('button', {
      type: 'button',
      class: 'tl-event-pill',
      'aria-label': '編輯 ' + ev.timeLabel + ' ' + ev.shortText,
      style:
        'top:' + item.topPx + 'px;height:' + item.heightPx + 'px;' +
        'left:2px;width:calc(100% - 4px);z-index:1;' +
        'justify-content:flex-start;padding:5px 8px;' +
        'background:' + tok.bg + ';border:1.5px solid ' + tok.border + ';border-left:6px solid ' + tok.border + ';' +
        'color:' + tok.text + ';',
      onClick: () => ctx.openEditModal({ record: ev.record })
    }, [
      el('span', {
        style: 'font-size:0.8rem;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;',
        text: formatReadableText(ev) + ' · ' + ev.timeLabel
      }),
      item.heightPx >= 48 && ev.record && ev.record.note ? el('span', {
        class: 'tl-ev-sub',
        text: ev.record.note
      }) : null
    ]);
    lane.appendChild(pill);
  }

  // Layer 2: Non-Sleep Activities (100% full width, auto-cascaded downward on collision)
  for (let i = 0; i < layout.activityItems.length; i += 1) {
    const item = layout.activityItems[i];
    const ev = item.ev;
    const tok = getCategoryStyleTokens(ev);

    // Check if this activity sits visually over a sleep band -> inset left slightly so sleep band remains visible
    const overlapsSleep = layout.sleepItems.some((sl) => item.topPx < sl.bottomPx && item.bottomPx > sl.topPx);
    const leftOffset = overlapsSleep ? '12px' : '4px';
    const widthCalc = overlapsSleep ? 'calc(100% - 16px)' : 'calc(100% - 8px)';

    // Draw small anchor dot on left border if nudged slightly downward from exact time
    if (item.wasNudged) {
      lane.appendChild(el('span', {
        'aria-hidden': 'true',
        style:
          'position:absolute;left:-4px;top:' + Math.max(0, item.idealTop - 3) + 'px;' +
          'width:7px;height:7px;border-radius:50%;background:' + tok.border + ';z-index:3;pointer-events:none;'
      }));
    }

    const pill = el('button', {
      type: 'button',
      class: 'tl-event-pill',
      'aria-label': '編輯 ' + ev.timeLabel + ' ' + ev.shortText,
      style:
        'top:' + item.topPx + 'px;min-height:' + item.heightPx + 'px;height:' + item.heightPx + 'px;' +
        'left:' + leftOffset + ';width:' + widthCalc + ';z-index:3;' +
        'padding:4px 9px;background:' + tok.bg + ';' +
        'border:1.5px solid ' + tok.border + ';border-left:5px solid ' + tok.border + ';' +
        'color:' + tok.text + ';box-shadow:var(--shadow-sm);',
      onClick: () => ctx.openEditModal({ record: ev.record })
    }, [
      el('div', {
        style: 'display:flex;align-items:baseline;gap:6px;min-width:0;'
      }, [
        el('span', {
          style: 'font-family:var(--font-mono);font-size:0.74rem;font-weight:900;color:var(--text-muted);flex-shrink:0;',
          text: ev.timeLabel
        }),
        el('span', {
          class: 'tl-ev-title',
          style: 'font-size:0.8rem;font-weight:800;',
          text: formatReadableText(ev)
        })
      ]),
      ev.record && ev.record.note ? el('span', {
        class: 'tl-ev-sub',
        style: 'font-size:0.7rem;color:var(--text-muted);',
        text: ev.record.note
      }) : null
    ]);
    lane.appendChild(pill);
  }

  canvas.appendChild(lane);
  gridCard.appendChild(canvas);
  return gridCard;
}

/* ==========================================================================
   Offline PNG Export (Matches Active View Mode: Option B or Option C)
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

function generateTimelinePng(tlData, dateKey, mode) {
  const headerH = 94;
  const leftMargin = 66;
  const rightMargin = 20;
  const width = 760;
  const laneW = width - leftMargin - rightMargin;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  let totalHeight = 1200;

  // Measure height according to active mode
  let hourlyRows = null;
  let tallLayout = null;
  const pngTallHourH = 74;

  if (mode === 'expand') {
    const buckets = buildHourlyBuckets(tlData);
    hourlyRows = [];
    let yCursor = headerH;
    for (let h = 0; h < 24; h += 1) {
      const b = buckets[h];
      const count = b.events.length;
      const rowH = count === 0 ? 30 : (14 + count * 34);
      hourlyRows.push({ bucket: b, y: yCursor, h: rowH });
      yCursor += rowH;
    }
    totalHeight = yCursor + 28;
  } else {
    tallLayout = buildTallProportionalLayout(tlData.events, pngTallHourH);
    totalHeight = headerH + tallLayout.canvasHeightPx + 32;
  }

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

  if (mode === 'expand' && hourlyRows) {
    for (let h = 0; h < hourlyRows.length; h += 1) {
      const row = hourlyRows[h];
      const b = row.bucket;
      const hasSleep = b.sleepBands.length > 0;
      const isNight = hasSleep && b.sleepBands.some((seg) => seg.sleepKind === 'night');

      // Row divider
      c.strokeStyle = h % 3 === 0 ? '#d8c3b2' : '#efe3d8';
      c.lineWidth = h % 3 === 0 ? 1.5 : 1;
      c.beginPath();
      c.moveTo(16, row.y);
      c.lineTo(width - rightMargin, row.y);
      c.stroke();

      // Left sleep ribbon
      if (hasSleep) {
        c.fillStyle = '#eaeefb';
        c.fillRect(16, row.y, leftMargin - 20, row.h);
        c.fillStyle = isNight ? '#445694' : '#5d76bf';
        c.fillRect(leftMargin - 8, row.y, 4, row.h);
      }

      // Hour label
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
  } else if (tallLayout) {
    for (let h = 0; h <= 24; h += 1) {
      const y = headerH + h * pngTallHourH;
      c.strokeStyle = h % 3 === 0 ? '#d8c3b2' : '#efe3d8';
      c.lineWidth = h % 3 === 0 ? 1.5 : 1;
      c.beginPath();
      c.moveTo(leftMargin, y);
      c.lineTo(width - rightMargin, y);
      c.stroke();

      if (h < 24) {
        c.fillStyle = '#5c493f';
        c.font = 'bold 12px ui-monospace, Menlo, monospace';
        c.textAlign = 'right';
        c.fillText(ctx.utils.pad2(h) + ':00', leftMargin - 8, y + 12);
        c.textAlign = 'left';
      }
    }

    c.strokeStyle = '#c8ad98';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(leftMargin, headerH);
    c.lineTo(leftMargin, headerH + tallLayout.canvasHeightPx);
    c.stroke();

    const drawBox = (item, insetLeft) => {
      const ev = item.ev;
      const pal = getCanvasPalette(ev);
      const x = leftMargin + insetLeft;
      const w = laneW - insetLeft - 6;
      const y = headerH + item.topPx;
      const hBox = item.heightPx;

      c.fillStyle = pal.bg;
      c.fillRect(x, y, w, hBox);
      c.fillStyle = pal.border;
      c.fillRect(x, y, 5, hBox);

      c.save();
      c.beginPath();
      c.rect(x + 8, y + 2, w - 12, hBox - 4);
      c.clip();
      c.fillStyle = pal.text;
      c.font = 'bold 12px -apple-system, BlinkMacSystemFont, "PingFang HK", sans-serif';
      c.fillText(ev.timeLabel + '  ' + formatReadableText(ev), x + 10, y + 19);
      c.restore();
    };

    tallLayout.sleepItems.forEach((it) => drawBox(it, 4));
    tallLayout.activityItems.forEach((it) => drawBox(it, 10));
  }

  return canvas.toDataURL('image/png');
}

/* ==========================================================================
   Main Timeline Render
   ========================================================================== */

function render() {
  if (!rootEl || !ctx) return;
  clear(rootEl);

  const { records } = ctx.getState();
  const todayKey = ctx.utils.toLocalDateKey(Date.now());
  if (!ctx.utils.parseLocalDateKey(selectedDateKey)) selectedDateKey = todayKey;

  const tl = ctx.utils.getTimelineDataForDate(records, selectedDateKey);
  const s = tl.summary;
  const totalSleepH = Math.round((s.totalSleepSec / 3600) * 10) / 10;
  const nightH = Math.round((s.nightSleepSec / 3600) * 10) / 10;
  const dayH = Math.round((s.daySleepSec / 3600) * 10) / 10;

  const panel = el('section', { class: 'tab-panel' });

  // Unified Date Picker
  const datePicker = ctx.utils.createUnifiedDateInput({
    id: 'input-tl-date',
    value: selectedDateKey,
    ariaLabel: '選擇 24 小時時間線日期',
    onChange: (nextVal) => {
      if (ctx.utils.parseLocalDateKey(nextVal)) {
        selectedDateKey = nextVal;
        ctx.setSelectedDateKey(selectedDateKey);
        pngPreviewUrl = '';
        render();
      }
    }
  });

  // Date nav
  panel.appendChild(el('div', { class: 'date-nav-card' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      'aria-label': '前一日',
      text: '◀',
      onClick: () => {
        selectedDateKey = ctx.utils.shiftDateKey(selectedDateKey, -1);
        ctx.setSelectedDateKey(selectedDateKey);
        pngPreviewUrl = '';
        render();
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
        render();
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
        render();
      }
    })
  ]));

  // Summary card + PNG Export
  const line2Parts = ['換片 ' + s.wetCount + '尿 ' + s.dirtyCount + '屎'];
  if (s.latestTempC != null) line2Parts.push('體溫 ' + s.latestTempC + '°C');
  if (s.latestWeightKg != null) line2Parts.push('體重 ' + s.latestWeightKg + 'kg');

  panel.appendChild(el('div', { class: 'tl-summary-card' }, [
    el('div', { class: 'tl-summary-text' }, [
      el('strong', { text: '全日總計：奶 ' + s.totalMilkMl + 'ml (' + s.feedCount + '次) · 瞓 ' + totalSleepH + 'h (夜' + nightH + '/日' + dayH + ')' }),
      el('span', { text: line2Parts.join(' · ') })
    ]),
    el('button', {
      type: 'button',
      class: 'btn-mini btn-solid-accent',
      text: '🖼️ 匯出圖片',
      onClick: () => {
        pngPreviewUrl = generateTimelinePng(tl, selectedDateKey, viewMode);
        render();
        ctx.toast('🖼️ 已離線生成當日 24H 時間表圖片');
      }
    })
  ]));

  // Instant Mode Switcher: Option B (Auto-Expand) vs Option C (Tall 24H Proportional)
  panel.appendChild(el('div', { class: 'source-switch-bar', role: 'group', 'aria-label': '切換時間線排版模式' }, [
    el('button', {
      type: 'button',
      class: 'source-switch-btn',
      'aria-pressed': String(viewMode === 'expand'),
      text: '📋 方案B：自動撐高',
      onClick: () => {
        if (viewMode === 'expand') return;
        viewMode = 'expand';
        pngPreviewUrl = '';
        ctx.db.setStateValue(VIEW_MODE_STATE_KEY, viewMode).catch(() => {});
        render();
      }
    }),
    el('button', {
      type: 'button',
      class: 'source-switch-btn',
      'aria-pressed': String(viewMode === 'tall'),
      text: '📏 方案C：加長24H比例',
      onClick: () => {
        if (viewMode === 'tall') return;
        viewMode = 'tall';
        pngPreviewUrl = '';
        ctx.db.setStateValue(VIEW_MODE_STATE_KEY, viewMode).catch(() => {});
        render();
      }
    })
  ]));

  // PNG preview wrap (if generated)
  if (pngPreviewUrl) {
    panel.appendChild(el('div', { class: 'png-preview-wrap' }, [
      el('div', { class: 'png-actions' }, [
        el('strong', { text: '當日 24H 時間表圖片（離線生成）' }),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '✕ 關閉',
          onClick: () => { pngPreviewUrl = ''; render(); }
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

  // Legend
  panel.appendChild(el('div', { class: 'tl-legend', 'aria-label': '時間線圖例' }, [
    ['dot-sleep', '瞓覺色帶'],
    ['dot-milk', '食奶'],
    ['dot-diaper', '換片'],
    ['dot-health', '體溫/生長'],
    ['dot-more', '更多']
  ].map(([dotCls, lbl]) => el('span', { class: 'legend-item' }, [
    el('span', { class: 'legend-dot ' + dotCls, 'aria-hidden': 'true' }),
    lbl
  ]))));

  // Render active timeline layout mode
  const isToday = selectedDateKey === todayKey;
  if (viewMode === 'expand') {
    panel.appendChild(renderOptionBExpand(tl, isToday));
  } else {
    panel.appendChild(renderOptionCTall(tl, isToday));
  }

  rootEl.appendChild(panel);
}

export default {
  async init(sharedCtx) {
    ctx = sharedCtx;
    selectedDateKey = ctx.getState().selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
    try {
      const savedMode = await ctx.db.getStateValue(VIEW_MODE_STATE_KEY, 'expand');
      if (savedMode === 'expand' || savedMode === 'tall') {
        viewMode = savedMode;
      }
    } catch (_) {}
  },
  mount(container) {
    rootEl = container;
    selectedDateKey = ctx.getState().selectedDateKey || selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
    render();
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    render();
  }
};