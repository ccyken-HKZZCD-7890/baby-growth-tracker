/* ==========================================================================
   BB成長記錄表 v1.5.8c — modules/mod-charts.js（分頁 4：純本機離線 SVG 圖表）
   1. 頂部「最近 7 / 14 / 30 日」與分類分頁常駐 DOM，切換天數／總奶量與累計只局部替換對應 SVG
   2. 切換「總奶量 ↔ 每次累計」只重繪奶量卡片，完全唔郁換片圖表、參考範圍卡或滾動位置
   3. 生長趨勢曲線已獨立抽出為「📈 BB 生長百分位曲線 (P3–P97)」模組，此處提供最新指標摘要與一鍵直達入口
   ========================================================================== */

let ctx = null;
let rootEl = null;

const local = {
  days: 7,
  subTab: 'milk_diaper', // 'milk_diaper' | 'sleep_temp' | 'growth'
  milkView: 'daily' // 'daily' | 'cumulative'
};

let domShell = null; // { panel, fixedTop, rangeBtns, subTabBtns, scrollBody, stack, activeSubTab }
let milkDom = null;
let sleepDom = null;
let growthDom = null;

let cachedSeriesRecords = null;
let cachedSeriesDays = 0;
let cachedSeriesToday = '';
let cachedSeriesVal = null;

let lastMilkRefRecords = null;
let lastMilkRefProfile = null;
let lastMilkRefToday = '';

let lastRenderedSig = '';
let lastRenderedRecordsRef = null;
let lastRenderedProfileRef = null;

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function svgEl(tag, attrs, text) {
  return ctx.utils.svgEl(tag, attrs, text !== undefined && text !== null ? [text] : undefined);
}

function getCachedChartSeries(records, days, nowMs) {
  const todayKey = ctx.utils.toLocalDateKey(nowMs);
  if (records === cachedSeriesRecords && days === cachedSeriesDays && todayKey === cachedSeriesToday && cachedSeriesVal) {
    return cachedSeriesVal;
  }
  cachedSeriesRecords = records;
  cachedSeriesDays = days;
  cachedSeriesToday = todayKey;
  cachedSeriesVal = ctx.utils.computeChartSeries(records, days, nowMs);
  return cachedSeriesVal;
}

function buildMilkBarSvg(points) {
  const W = 360;
  const H = 208;
  const padL = 34;
  const padR = 10;
  const padT = 26;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const DIRECT_BLOCK_H = 14;

  const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '每日總奶量堆疊柱狀圖' });
  const maxVal = Math.max(300, ...points.map((p) => p.value));
  let yMax = Math.ceil(maxVal / 100) * 100;
  for (let guard = 0; guard < 5; guard += 1) {
    const overflow = points.some((p) => (
      ((p.value || 0) / yMax) * plotH + (p.directCount || 0) * DIRECT_BLOCK_H > plotH
    ));
    if (!overflow) break;
    yMax += 100;
  }

  [0, 0.5, 1].forEach((ratio) => {
    const y = padT + plotH * (1 - ratio);
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--border)', 'stroke-dasharray': ratio === 0 ? '' : '3 3' }));
    svg.appendChild(svgEl('text', { x: padL - 5, y: y + 3, 'text-anchor': 'end', 'font-size': 9, fill: 'var(--text-muted)' }, Math.round(yMax * ratio)));
  });

  const step = plotW / Math.max(1, points.length);
  const barW = Math.max(5, Math.min(24, step * 0.65));
  const labelStride = points.length > 14 ? 5 : (points.length > 7 ? 2 : 1);

  points.forEach((p, idx) => {
    const x = padL + idx * step + (step - barW) / 2;
    const formulaMl = p.formulaMl != null ? p.formulaMl : (p.value || 0);
    const breastMl = p.breastMl || 0;
    const mixedMl = p.mixedMl || 0;

    let yCursor = padT + plotH;
    const mealSegs = Array.isArray(p.meals) && p.meals.length > 0
      ? p.meals.map((m) => [
          m.amountMl || 0,
          m.milkType === 'breast_bottle' ? 'var(--sleep-day)' : (m.milkType === 'mixed' ? 'var(--warn)' : 'var(--milk)')
        ])
      : [
          [formulaMl, 'var(--milk)'],
          [breastMl, 'var(--sleep-day)'],
          [mixedMl, 'var(--warn)']
        ];
    mealSegs.forEach(([val, fill]) => {
      if (val <= 0 || yMax <= 0) return;
      const segH = Math.max(1, (val / yMax) * plotH);
      yCursor -= segH;
      svg.appendChild(svgEl('rect', {
        x: x.toFixed(1),
        y: yCursor.toFixed(1),
        width: barW.toFixed(1),
        height: segH.toFixed(1),
        rx: 1.5,
        fill,
        stroke: 'var(--surface)',
        'stroke-width': 1.2
      }));
    });

    const directCount = p.directCount || 0;
    if (directCount > 0) {
      for (let d = 0; d < directCount; d += 1) {
        const avail = Math.max(0, yCursor - padT);
        if (avail <= 0) break;
        let blockH = Math.min(DIRECT_BLOCK_H, avail / (directCount - d));
        if (blockH < 4) blockH = Math.min(4, avail);
        yCursor -= blockH;
        svg.appendChild(svgEl('rect', {
          x: x.toFixed(1),
          y: yCursor.toFixed(1),
          width: barW.toFixed(1),
          height: blockH.toFixed(1),
          rx: 1.5,
          fill: 'transparent',
          stroke: 'var(--milk)',
          'stroke-width': 1.2,
          'stroke-dasharray': '2.5 1.8'
        }));
        svg.appendChild(svgEl('text', {
          x: (x + barW / 2).toFixed(1),
          y: (yCursor + blockH / 2 + 0.5).toFixed(1),
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          'font-size': Math.min(9.5, Math.max(5.5, Math.min(barW * 0.72, blockH * 0.75))).toFixed(1),
          fill: 'var(--milk)'
        }, '★'));
      }
    }

    if (points.length <= 7 && (p.value > 0 || p.feedCount > 0)) {
      const topY = Math.max(18, yCursor - 3);
      svg.appendChild(svgEl('text', {
        x: (x + barW / 2).toFixed(1),
        y: (topY - 9).toFixed(1),
        'text-anchor': 'middle',
        'font-size': 8.2,
        'font-weight': 700,
        fill: 'var(--text)'
      }, p.value > 0 ? String(p.value) : '親餵'));
      if (p.feedCount > 0) {
        svg.appendChild(svgEl('text', {
          x: (x + barW / 2).toFixed(1),
          y: topY.toFixed(1),
          'text-anchor': 'middle',
          'font-size': 7.5,
          fill: 'var(--text-muted)'
        }, p.feedCount + '次'));
      }
    }

    if (idx % labelStride === 0 || idx === points.length - 1) {
      svg.appendChild(svgEl('text', {
        x: (x + barW / 2).toFixed(1),
        y: H - 8,
        'text-anchor': 'middle',
        'font-size': 8.5,
        fill: 'var(--text-muted)'
      }, p.label));
    }
  });

  return svg;
}

function buildMilkCumulativeSvg(points) {
  const W = 360;
  const H = 208;
  const padL = 36;
  const padR = 14;
  const padT = 22;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '當日每次累計奶量折線圖' });
  if (!points || points.length === 0) {
    svg.appendChild(svgEl('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--text-muted)' }, '未有食奶記錄'));
    return svg;
  }

  const maxVal = Math.max(200, ...points.map((p) => p.cumulativeMl));
  const yMax = Math.ceil(maxVal / 100) * 100;

  [0, 0.5, 1].forEach((ratio) => {
    const y = padT + plotH * (1 - ratio);
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--border)', 'stroke-dasharray': ratio === 0 ? '' : '3 3' }));
    svg.appendChild(svgEl('text', { x: padL - 5, y: y + 3, 'text-anchor': 'end', 'font-size': 9, fill: 'var(--text-muted)' }, Math.round(yMax * ratio)));
  });

  const coords = points.map((p, idx) => {
    const x = points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
    const y = padT + plotH - (p.cumulativeMl / yMax) * plotH;
    return { x, y, p };
  });

  if (coords.length > 1) {
    svg.appendChild(svgEl('polyline', {
      fill: 'none',
      stroke: 'var(--milk)',
      'stroke-width': 2.5,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
      points: coords.map((c) => c.x.toFixed(1) + ',' + c.y.toFixed(1)).join(' ')
    }));
  }

  const stride = coords.length > 8 ? 2 : 1;
  coords.forEach((c, idx) => {
    const isDirect = Boolean(c.p.isDirect || c.p.amountMl <= 0);
    if (isDirect) {
      svg.appendChild(svgEl('circle', {
        cx: c.x.toFixed(1),
        cy: c.y.toFixed(1),
        r: 5,
        fill: 'var(--surface)',
        stroke: 'var(--milk)',
        'stroke-width': 1.2,
        'stroke-dasharray': '2 1.5'
      }));
      svg.appendChild(svgEl('text', {
        x: c.x.toFixed(1),
        y: (c.y + 0.5).toFixed(1),
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'font-size': 7.5,
        fill: 'var(--milk)'
      }, '★'));
    } else {
      const dotColor = c.p.milkType === 'breast_bottle'
        ? 'var(--sleep-day)'
        : (c.p.milkType === 'mixed' ? 'var(--warn)' : 'var(--milk)');
      svg.appendChild(svgEl('circle', { cx: c.x.toFixed(1), cy: c.y.toFixed(1), r: 3.5, fill: dotColor, stroke: 'var(--surface)', 'stroke-width': 1 }));
    }
    if (idx % stride === 0 || idx === coords.length - 1) {
      svg.appendChild(svgEl('text', {
        x: c.x.toFixed(1),
        y: Math.max(12, c.y - 6).toFixed(1),
        'text-anchor': 'middle',
        'font-size': 8,
        'font-weight': 700,
        fill: 'var(--text)'
      }, c.p.cumulativeMl));
      svg.appendChild(svgEl('text', {
        x: c.x.toFixed(1),
        y: H - 8,
        'text-anchor': 'middle',
        'font-size': 8,
        fill: 'var(--text-muted)'
      }, c.p.timeLabel));
    }
  });

  return svg;
}

function buildDiaperBarSvg(points) {
  const W = 360;
  const H = 152;
  const padL = 26;
  const padR = 10;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '每日濕片與大便次數柱狀圖' });
  const maxVal = Math.max(6, ...points.map((p) => Math.max(p.wet || 0, p.dirty || 0)));
  const yMax = Math.ceil(maxVal / 2) * 2;

  [0, 0.5, 1].forEach((ratio) => {
    const y = padT + plotH * (1 - ratio);
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--border)', 'stroke-dasharray': ratio === 0 ? '' : '3 3' }));
    svg.appendChild(svgEl('text', { x: padL - 5, y: y + 3, 'text-anchor': 'end', 'font-size': 9, fill: 'var(--text-muted)' }, Math.round(yMax * ratio)));
  });

  const step = plotW / Math.max(1, points.length);
  const pairW = Math.max(4, Math.min(24, step * 0.72));
  const barW = Math.max(2, (pairW - 2) / 2);
  const labelStride = points.length > 14 ? 5 : (points.length > 7 ? 2 : 1);

  points.forEach((p, idx) => {
    const baseX = padL + idx * step + (step - pairW) / 2;
    const wetH = yMax > 0 ? ((p.wet || 0) / yMax) * plotH : 0;
    const dirtyH = yMax > 0 ? ((p.dirty || 0) / yMax) * plotH : 0;

    if (wetH > 0) {
      svg.appendChild(svgEl('rect', {
        x: baseX.toFixed(1),
        y: (padT + plotH - wetH).toFixed(1),
        width: barW.toFixed(1),
        height: wetH.toFixed(1),
        rx: 2,
        fill: 'var(--diaper)'
      }));
    }
    if (dirtyH > 0) {
      svg.appendChild(svgEl('rect', {
        x: (baseX + barW + 2).toFixed(1),
        y: (padT + plotH - dirtyH).toFixed(1),
        width: barW.toFixed(1),
        height: dirtyH.toFixed(1),
        rx: 2,
        fill: 'var(--warn)'
      }));
    }

    if (points.length <= 7) {
      if (p.wet > 0) {
        svg.appendChild(svgEl('text', { x: (baseX + barW / 2).toFixed(1), y: Math.max(10, padT + plotH - wetH - 3).toFixed(1), 'text-anchor': 'middle', 'font-size': 8, 'font-weight': 700, fill: 'var(--text)' }, p.wet));
      }
      if (p.dirty > 0) {
        svg.appendChild(svgEl('text', { x: (baseX + barW + 2 + barW / 2).toFixed(1), y: Math.max(10, padT + plotH - dirtyH - 3).toFixed(1), 'text-anchor': 'middle', 'font-size': 8, 'font-weight': 700, fill: 'var(--text)' }, p.dirty));
      }
    }

    if (idx % labelStride === 0 || idx === points.length - 1) {
      svg.appendChild(svgEl('text', {
        x: (baseX + pairW / 2).toFixed(1),
        y: H - 8,
        'text-anchor': 'middle',
        'font-size': 8.5,
        fill: 'var(--text-muted)'
      }, p.label));
    }
  });

  return svg;
}

function buildSleepStackedSvg(points) {
  const W = 360;
  const H = 156;
  const padL = 30;
  const padR = 10;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '每日總睡眠堆疊柱狀圖' });
  const maxVal = Math.max(12, ...points.map((p) => p.totalH));
  const yMax = Math.ceil(maxVal / 4) * 4;

  [0, 0.5, 1].forEach((ratio) => {
    const y = padT + plotH * (1 - ratio);
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--border)', 'stroke-dasharray': ratio === 0 ? '' : '3 3' }));
    svg.appendChild(svgEl('text', { x: padL - 5, y: y + 3, 'text-anchor': 'end', 'font-size': 9, fill: 'var(--text-muted)' }, Math.round(yMax * ratio) + 'h'));
  });

  const step = plotW / Math.max(1, points.length);
  const barW = Math.max(5, Math.min(24, step * 0.65));
  const labelStride = points.length > 14 ? 5 : (points.length > 7 ? 2 : 1);

  points.forEach((p, idx) => {
    const nightPx = (p.nightH / yMax) * plotH;
    const dayPx = (p.dayH / yMax) * plotH;
    const x = padL + idx * step + (step - barW) / 2;
    const nightY = padT + plotH - nightPx;
    const dayY = nightY - dayPx;

    if (nightPx > 0) {
      svg.appendChild(svgEl('rect', {
        x: x.toFixed(1),
        y: nightY.toFixed(1),
        width: barW.toFixed(1),
        height: nightPx.toFixed(1),
        rx: 2,
        fill: 'var(--sleep)'
      }));
    }
    if (dayPx > 0) {
      svg.appendChild(svgEl('rect', {
        x: x.toFixed(1),
        y: dayY.toFixed(1),
        width: barW.toFixed(1),
        height: dayPx.toFixed(1),
        rx: 2,
        fill: 'var(--sleep-day)'
      }));
    }

    if (points.length <= 7 && p.totalH > 0) {
      svg.appendChild(svgEl('text', {
        x: (x + barW / 2).toFixed(1),
        y: Math.max(11, dayY - 3).toFixed(1),
        'text-anchor': 'middle',
        'font-size': 8.5,
        'font-weight': 700,
        fill: 'var(--text)'
      }, p.totalH));
    }

    if (idx % labelStride === 0 || idx === points.length - 1) {
      svg.appendChild(svgEl('text', {
        x: (x + barW / 2).toFixed(1),
        y: H - 8,
        'text-anchor': 'middle',
        'font-size': 8.5,
        fill: 'var(--text-muted)'
      }, p.label));
    }
  });

  return svg;
}

function buildLineChartSvg(points, opts) {
  const W = 360;
  const H = 148;
  const padL = 38;
  const padR = 14;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opts.ariaLabel || '趨勢折線圖' });
  if (!points || points.length === 0) {
    svg.appendChild(svgEl('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--text-muted)' }, '此範圍尚未有記錄'));
    return svg;
  }

  const vals = points.map((p) => p.value);
  let minY = opts.fixedMin != null ? Math.min(opts.fixedMin, ...vals) : Math.min(...vals);
  let maxY = opts.fixedMax != null ? Math.max(opts.fixedMax, ...vals) : Math.max(...vals);
  if (maxY - minY < 0.5) {
    minY -= 0.5;
    maxY += 0.5;
  } else {
    const padVal = (maxY - minY) * 0.15;
    minY = Math.floor((minY - padVal) * 10) / 10;
    maxY = Math.ceil((maxY + padVal) * 10) / 10;
  }

  const toY = (v) => padT + plotH - ((v - minY) / (maxY - minY)) * plotH;
  const toX = (idx) => (points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW);

  [minY, (minY + maxY) / 2, maxY].forEach((v) => {
    const y = toY(v);
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--border)', 'stroke-dasharray': '3 3' }));
    svg.appendChild(svgEl('text', { x: padL - 5, y: y + 3, 'text-anchor': 'end', 'font-size': 8.5, fill: 'var(--text-muted)' }, v.toFixed(1)));
  });

  if (opts.refLineValue != null && opts.refLineValue >= minY && opts.refLineValue <= maxY) {
    const ry = toY(opts.refLineValue);
    svg.appendChild(svgEl('line', {
      x1: padL,
      y1: ry,
      x2: W - padR,
      y2: ry,
      stroke: 'var(--danger)',
      'stroke-width': 1.5,
      'stroke-dasharray': '4 3'
    }));
  }

  const polyPts = points.map((p, idx) => toX(idx).toFixed(1) + ',' + toY(p.value).toFixed(1)).join(' ');
  if (points.length > 1) {
    svg.appendChild(svgEl('polyline', {
      fill: 'none',
      stroke: opts.color || 'var(--diaper)',
      'stroke-width': 2.5,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      points: polyPts
    }));
  }

  const labelStride = points.length > 8 ? 2 : 1;
  points.forEach((p, idx) => {
    const cx = toX(idx);
    const cy = toY(p.value);
    const isFever = opts.refLineValue != null && p.value >= opts.refLineValue;

    svg.appendChild(svgEl('circle', {
      cx: cx.toFixed(1),
      cy: cy.toFixed(1),
      r: 4,
      fill: isFever ? 'var(--danger)' : (opts.color || 'var(--diaper)'),
      stroke: 'var(--surface)',
      'stroke-width': 1.5
    }));

    if (idx % labelStride === 0 || idx === points.length - 1) {
      svg.appendChild(svgEl('text', {
        x: cx.toFixed(1),
        y: Math.max(11, cy - 7).toFixed(1),
        'text-anchor': 'middle',
        'font-size': 8.5,
        'font-weight': 700,
        fill: isFever ? 'var(--danger)' : 'var(--text)'
      }, p.value));
      svg.appendChild(svgEl('text', {
        x: cx.toFixed(1),
        y: H - 8,
        'text-anchor': 'middle',
        'font-size': 8.5,
        fill: 'var(--text-muted)'
      }, p.label));
    }
  });

  return svg;
}

/* ==========================================================================
   Persistent Card Builders & Fine-Grained Partial Updaters
   ========================================================================== */

function buildMilkDiaperDom() {
  const milkTitle = el('h2');
  const milkBadge = el('span', { class: 'chart-badge badge-milk' });
  const milkToggleBtns = new Map();
  const milkToggle = el('div', { class: 'chart-milk-toggle', role: 'group', 'aria-label': '切換奶量圖表模式' }, [
    ['daily', '總奶量'],
    ['cumulative', '每次累計']
  ].map(([k, lbl]) => {
    const btn = el('button', {
      type: 'button',
      class: 'rt-filter-btn',
      'aria-pressed': String(local.milkView === k),
      text: lbl,
      onClick: () => {
        if (local.milkView === k) return;
        local.milkView = k;
        const { records } = ctx.getState();
        const series = getCachedChartSeries(records, local.days, Date.now());
        updateMilkCardOnly(series);
        lastRenderedSig = [ctx.utils.toLocalDateKey(Date.now()), local.subTab, local.days, local.milkView].join('|');
      }
    });
    milkToggleBtns.set(k, btn);
    return btn;
  }));
  const milkCanvasBox = el('div', { class: 'chart-canvas-box' });
  const milkCard = el('div', { class: 'chart-card' }, [
    el('div', { class: 'chart-head' }, [milkTitle, milkBadge]),
    el('div', { class: 'chart-sub-bar' }, [
      el('div', { class: 'chart-sub-legend' }, [
        el('span', null, [el('span', { class: 'legend-dot dot-milk', 'aria-hidden': 'true' }), ' 配方奶']),
        el('span', null, [el('span', { class: 'legend-dot dot-sleep-day', 'aria-hidden': 'true' }), ' 母乳瓶餵']),
        el('span', null, [el('span', { class: 'legend-dot dot-mixed', 'aria-hidden': 'true' }), ' 混合']),
        el('span', null, [el('span', { class: 'legend-star', 'aria-hidden': 'true', text: '★' }), ' 親餵'])
      ]),
      milkToggle
    ]),
    milkCanvasBox
  ]);

  const diaperBadge = el('span', { class: 'chart-badge badge-diaper' });
  const diaperCanvasBox = el('div', { class: 'chart-canvas-box' });
  const diaperCard = el('div', { class: 'chart-card' }, [
    el('div', { class: 'chart-head' }, [
      el('h2', { text: '每日換片（濕片／大便）' }),
      diaperBadge
    ]),
    el('div', { class: 'chart-sub-legend' }, [
      el('span', null, [el('span', { class: 'legend-dot dot-diaper', 'aria-hidden': 'true' }), ' 小便濕片']),
      el('span', null, [el('span', { class: 'legend-dot dot-mixed', 'aria-hidden': 'true' }), ' 大便次數'])
    ]),
    diaperCanvasBox
  ]);

  const refBadge = el('span', { class: 'chart-badge badge-milk' });
  const refWeightRange = el('strong', { class: 'milk-ref-range' });
  const refWeightSub = el('span', { class: 'milk-ref-sub' });
  const refDhHeadText = el('span');
  const refDhSetBtn = el('button', {
    type: 'button',
    class: 'btn-mini',
    text: '去設定出生日期 ›',
    hidden: true,
    onClick: () => ctx.switchTab('growth-chart', { from: 'charts' })
  });
  const refDhRange = el('strong', { class: 'milk-ref-range' });
  const refDhSub = el('span', { class: 'milk-ref-sub' });

  const refCard = el('div', { class: 'chart-card milk-ref-card' }, [
    el('div', { class: 'chart-head' }, [
      el('h2', { text: '📋 每日奶量參考範圍' }),
      refBadge
    ]),
    el('div', { class: 'milk-ref-list' }, [
      el('div', { class: 'milk-ref-row' }, [
        el('div', { class: 'milk-ref-head' }, [
          el('span', { text: '⚖️ 按體重估算（120–150 ml/kg）' })
        ]),
        refWeightRange,
        refWeightSub
      ]),
      el('div', { class: 'milk-ref-row is-age-active' }, [
        el('div', { class: 'milk-ref-head' }, [refDhHeadText, refDhSetBtn]),
        refDhRange,
        refDhSub
      ])
    ]),
    el('p', {
      class: 'helper-text',
      text: '衞生署提醒：每個 BB 食量不同，請以濕片 ≥5–6 片／日、大便正常及生長曲線穩定作主要判斷。'
    })
  ]);

  return {
    cards: [milkCard, diaperCard, refCard],
    milkTitle,
    milkBadge,
    milkToggleBtns,
    milkCanvasBox,
    diaperBadge,
    diaperCanvasBox,
    refBadge,
    refWeightRange,
    refWeightSub,
    refDhHeadText,
    refDhSetBtn,
    refDhRange,
    refDhSub
  };
}

function updateMilkCardOnly(series) {
  if (!milkDom || !series) return;
  const isCumMilk = local.milkView === 'cumulative';
  const cumCount = series.milkCumulative.length;
  const cumTotal = cumCount > 0 ? series.milkCumulative[cumCount - 1].cumulativeMl : 0;

  milkDom.milkToggleBtns.forEach((btn, k) => {
    btn.setAttribute('aria-pressed', String(local.milkView === k));
  });
  milkDom.milkTitle.textContent = isCumMilk
    ? ('每次累計奶量 (' + (series.cumulativeDateKey || '').slice(5) + ')')
    : '每日總奶量 (ml)';
  milkDom.milkBadge.textContent = isCumMilk
    ? ('累計：' + cumTotal + ' ml · ' + cumCount + ' 次')
    : ('平均：' + series.avgMilkMl + ' ml · ' + series.avgFeedCount + ' 次/日');

  clear(milkDom.milkCanvasBox);
  milkDom.milkCanvasBox.appendChild(
    isCumMilk ? buildMilkCumulativeSvg(series.milkCumulative) : buildMilkBarSvg(series.milkByDay)
  );
}

function updateDiaperCardOnly(series) {
  if (!milkDom || !series) return;
  const ds = series.diaperStats;
  milkDom.diaperBadge.textContent = ds.daysWithData > 0
    ? ('平均：' + ds.avgWet + '尿 · ' + ds.avgDirty + '屎/日')
    : '未有記錄';
  clear(milkDom.diaperCanvasBox);
  milkDom.diaperCanvasBox.appendChild(buildDiaperBarSvg(series.diaperByDay));
}

function updateMilkRefCardOnly(records, babyProfile, nowMs, force = false) {
  if (!milkDom) return;
  const todayKey = ctx.utils.toLocalDateKey(nowMs);
  if (!force && records === lastMilkRefRecords && babyProfile === lastMilkRefProfile && todayKey === lastMilkRefToday) {
    return;
  }
  lastMilkRefRecords = records;
  lastMilkRefProfile = babyProfile;
  lastMilkRefToday = todayKey;

  const milkRef = ctx.utils.computeDailyMilkReference(records, babyProfile, nowMs);
  milkDom.refBadge.textContent = milkRef.hasBirthDate ? milkRef.age.shortLabel : '衞生署 / 體重參考';
  milkDom.refWeightRange.textContent = milkRef.weightKg
    ? ('約 ' + milkRef.weightLowMl + '–' + milkRef.weightHighMl + ' ml／日')
    : '未有體重記錄';
  milkDom.refWeightSub.textContent = milkRef.weightKg
    ? ('依最新體重 ' + milkRef.weightKg + ' kg 計算')
    : '記低 BB 體重後自動計算上下限';
  milkDom.refDhHeadText.textContent = '🏥 衞生署建議 · ' + milkRef.dhTitle;
  milkDom.refDhSetBtn.hidden = Boolean(milkRef.hasBirthDate);
  milkDom.refDhRange.textContent = milkRef.dhRangeText;
  milkDom.refDhSub.textContent = milkRef.dhHint;
}

function buildSleepTempDom() {
  const sleepBadge = el('span', { class: 'chart-badge badge-sleep' });
  const sleepCanvasBox = el('div', { class: 'chart-canvas-box' });
  const sleepCard = el('div', { class: 'chart-card' }, [
    el('div', { class: 'chart-head' }, [
      el('h2', { text: '每日總睡眠 (小時)' }),
      sleepBadge
    ]),
    el('div', { class: 'chart-sub-legend' }, [
      el('span', null, [el('span', { class: 'legend-dot dot-sleep', 'aria-hidden': 'true' }), ' 夜睡 (19:00–07:00)']),
      el('span', null, [el('span', { class: 'legend-dot dot-sleep-day', 'aria-hidden': 'true' }), ' 日睡 (07:00–19:00)'])
    ]),
    sleepCanvasBox
  ]);

  const tempBadge = el('span', { class: 'chart-badge badge-health' });
  const tempCanvasBox = el('div', { class: 'chart-canvas-box' });
  const tempCard = el('div', { class: 'chart-card' }, [
    el('div', { class: 'chart-head' }, [
      el('h2', { text: '體溫走勢 (°C)' }),
      tempBadge
    ]),
    el('p', { class: 'helper-text', text: '紅虛線標示 37.5°C 參考線' }),
    tempCanvasBox
  ]);

  return {
    cards: [sleepCard, tempCard],
    sleepBadge,
    sleepCanvasBox,
    tempBadge,
    tempCanvasBox
  };
}

function updateSleepTempCards(series) {
  if (!sleepDom || !series) return;
  sleepDom.sleepBadge.textContent = '平均：' + series.avgSleepHrs + 'h/日';
  clear(sleepDom.sleepCanvasBox);
  sleepDom.sleepCanvasBox.appendChild(buildSleepStackedSvg(series.sleepByDay));

  const latestTemp = series.tempPoints.length > 0 ? series.tempPoints[series.tempPoints.length - 1] : null;
  sleepDom.tempBadge.textContent = latestTemp ? ('最新：' + latestTemp.value + '°C') : '未有記錄';
  clear(sleepDom.tempCanvasBox);
  sleepDom.tempCanvasBox.appendChild(buildLineChartSvg(series.tempPoints, {
    color: 'var(--health)',
    fixedMin: 36.0,
    fixedMax: 38.2,
    refLineValue: 37.5,
    ariaLabel: '體溫走勢折線圖'
  }));
}

function buildGrowthDom() {
  const summaryEl = el('p', { class: 'helper-text' });
  const card = el('div', { class: 'chart-card' }, [
    el('div', { class: 'chart-head' }, [
      el('h2', { text: '📈 生長百分位曲線 (0–36 個月)' }),
      el('span', { class: 'chart-badge badge-diaper', text: 'WHO / 健康院標準' })
    ]),
    summaryEl,
    el('button', {
      type: 'button',
      class: 'btn-primary btn-full',
      text: '📈 查看百分位生長曲線 (P3 / P50 / P97) ›',
      onClick: () => ctx.switchTab('growth-chart', { from: 'charts' })
    })
  ]);
  return { cards: [card], summaryEl };
}

function updateGrowthCard(records, timers, nowMs) {
  if (!growthDom) return;
  const dash = ctx.utils.computeDashboardSummary(records, timers, nowMs);
  const growthSummaryParts = [
    dash.latestWeight ? ('體重 ' + dash.latestWeight.weightKg + ' kg') : '體重 --',
    dash.latestHeight ? ('身高 ' + dash.latestHeight.heightCm + ' cm') : '身高 --',
    dash.latestHead ? ('頭圍 ' + dash.latestHead.headCm + ' cm') : '頭圍 --'
  ];
  growthDom.summaryEl.textContent = '最新量度：' + growthSummaryParts.join(' · ');
}

function syncSubTabView({ resetScroll = false, force = false } = {}) {
  if (!domShell || !ctx) return;
  const { records, timers, babyProfile } = ctx.getState();
  const nowMs = Date.now();
  const todayKey = ctx.utils.toLocalDateKey(nowMs);
  const sig = [todayKey, local.subTab, local.days, local.milkView].join('|');

  // Update persistent top controls aria-pressed in-place
  domShell.rangeBtns.forEach((btn, d) => {
    btn.setAttribute('aria-pressed', String(local.days === d));
  });
  domShell.subTabBtns.forEach((btn, k) => {
    btn.setAttribute('aria-pressed', String(local.subTab === k));
  });

  const subChanged = domShell.activeSubTab !== local.subTab;
  if (subChanged) {
    clear(domShell.stack);
    if (local.subTab === 'milk_diaper') {
      if (!milkDom) milkDom = buildMilkDiaperDom();
      milkDom.cards.forEach((c) => domShell.stack.appendChild(c));
    } else if (local.subTab === 'sleep_temp') {
      if (!sleepDom) sleepDom = buildSleepTempDom();
      sleepDom.cards.forEach((c) => domShell.stack.appendChild(c));
    } else {
      if (!growthDom) growthDom = buildGrowthDom();
      growthDom.cards.forEach((c) => domShell.stack.appendChild(c));
    }
    domShell.activeSubTab = local.subTab;
  }

  if (!force && !subChanged && sig === lastRenderedSig && records === lastRenderedRecordsRef && babyProfile === lastRenderedProfileRef) {
    return;
  }
  lastRenderedSig = sig;
  lastRenderedRecordsRef = records;
  lastRenderedProfileRef = babyProfile;

  if (local.subTab === 'milk_diaper') {
    const series = getCachedChartSeries(records, local.days, nowMs);
    updateMilkCardOnly(series);
    updateDiaperCardOnly(series);
    updateMilkRefCardOnly(records, babyProfile, nowMs, subChanged || force);
  } else if (local.subTab === 'sleep_temp') {
    const series = getCachedChartSeries(records, local.days, nowMs);
    updateSleepTempCards(series);
  } else {
    updateGrowthCard(records, timers, nowMs);
  }

  if (resetScroll && domShell.scrollBody) {
    domShell.scrollBody.scrollTop = 0;
  }
}

function ensureShell() {
  if (!rootEl || !ctx) return null;
  if (domShell && domShell.panel && domShell.panel.parentNode === rootEl) return domShell;

  clear(rootEl);
  milkDom = null;
  sleepDom = null;
  growthDom = null;
  lastMilkRefRecords = null;
  lastMilkRefProfile = null;
  lastMilkRefToday = '';
  lastRenderedSig = '';
  lastRenderedRecordsRef = null;
  lastRenderedProfileRef = null;

  const rangeBtns = new Map();
  const rangeBar = el('div', { class: 'chart-range-bar', role: 'group', 'aria-label': '圖表統計天數' }, [
    [7, '最近 7 日'],
    [14, '最近 14 日'],
    [30, '最近 30 日']
  ].map(([d, lbl]) => {
    const btn = el('button', {
      type: 'button',
      class: 'chart-range-pill',
      'aria-pressed': String(local.days === d),
      text: lbl,
      onClick: () => {
        if (local.days === d) return;
        local.days = d;
        syncSubTabView({ resetScroll: false });
      }
    });
    rangeBtns.set(d, btn);
    return btn;
  }));

  const subTabBtns = new Map();
  const subTabBar = el('div', { class: 'rt-filter-row', role: 'group', 'aria-label': '圖表分類分頁' }, [
    ['milk_diaper', '🍼 奶與換片'],
    ['sleep_temp', '💤 睡眠與體溫'],
    ['growth', '📈 生長']
  ].map(([k, lbl]) => {
    const btn = el('button', {
      type: 'button',
      class: 'rt-filter-btn',
      'aria-pressed': String(local.subTab === k),
      text: lbl,
      onClick: () => {
        if (local.subTab === k) return;
        local.subTab = k;
        syncSubTabView({ resetScroll: true });
      }
    });
    subTabBtns.set(k, btn);
    return btn;
  }));

  const fixedTop = el('div', { class: 'panel-fixed-top' }, [rangeBar, subTabBar]);
  const stack = el('div', { class: 'charts-stack' });
  const scrollBody = el('div', { class: 'panel-scroll-body' }, [stack]);
  const panel = el('section', { class: 'tab-panel is-fixed-scroll' }, [fixedTop, scrollBody]);
  rootEl.appendChild(panel);

  domShell = { panel, fixedTop, rangeBtns, subTabBtns, scrollBody, stack, activeSubTab: '' };
  return domShell;
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  mount(container) {
    rootEl = container;
    ensureShell();
    syncSubTabView({ resetScroll: true, force: true });
  },
  unmount() {
    domShell = null;
    milkDom = null;
    sleepDom = null;
    growthDom = null;
    lastMilkRefRecords = null;
    lastMilkRefProfile = null;
    lastMilkRefToday = '';
    lastRenderedSig = '';
    lastRenderedRecordsRef = null;
    lastRenderedProfileRef = null;
    rootEl = null;
  },
  onDataChange() {
    syncSubTabView({ resetScroll: false });
  }
};