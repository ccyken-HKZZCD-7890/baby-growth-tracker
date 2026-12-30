/* ==========================================================================
   BB成長記錄表 v1.3 — modules/mod-charts.js（分頁 4：純本機離線 SVG 圖表）
   1. 頂部固定「最近 7 日／14 日／30 日」切換列，只有下方圖表卡片獨立滾動
   2. 生長趨勢曲線已獨立抽出為「📈 BB 生長百分位曲線 (P3–P97)」模組，此處提供最新指標摘要與一鍵直達入口
   ========================================================================== */

let ctx = null;
let rootEl = null;

const local = {
  days: 7,
  subTab: 'milk_diaper', // 'milk_diaper' | 'sleep_temp' | 'growth'
  milkView: 'daily', // 'daily' | 'cumulative'
  savedScrollTop: 0
};

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function svgEl(tag, attrs, text) {
  return ctx.utils.svgEl(tag, attrs, text !== undefined && text !== null ? [text] : undefined);
}

function captureScrollPos() {
  local.savedScrollTop = ctx.utils.captureScrollPos(rootEl);
}

let cachedSeriesRecords = null;
let cachedSeriesDays = 0;
let cachedSeriesToday = '';
let cachedSeriesVal = null;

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

function render(preserveScroll = false) {
  if (!rootEl || !ctx) return;
  if (preserveScroll) captureScrollPos();
  else local.savedScrollTop = 0;

  clear(rootEl);

  const { records, timers } = ctx.getState();
  const nowMs = Date.now();
  const series = (local.subTab === 'milk_diaper' || local.subTab === 'sleep_temp')
    ? getCachedChartSeries(records, local.days, nowMs)
    : null;
  const dash = local.subTab === 'growth'
    ? ctx.utils.computeDashboardSummary(records, timers, nowMs)
    : null;

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });

  // Fixed Top: 7 / 14 / 30 Days Switcher
  const rangeBar = el('div', { class: 'chart-range-bar', role: 'group', 'aria-label': '圖表統計天數' }, [
    [7, '最近 7 日'],
    [14, '最近 14 日'],
    [30, '最近 30 日']
  ].map(([d, lbl]) => el('button', {
    type: 'button',
    class: 'chart-range-pill',
    'aria-pressed': String(local.days === d),
    text: lbl,
    onClick: () => {
      if (local.days === d) return;
      local.days = d;
      render(true);
    }
  })));

  const subTabBar = el('div', { class: 'rt-filter-row', role: 'group', 'aria-label': '圖表分類分頁' }, [
    ['milk_diaper', '🍼 奶與換片'],
    ['sleep_temp', '💤 睡眠與體溫'],
    ['growth', '📈 生長']
  ].map(([k, lbl]) => el('button', {
    type: 'button',
    class: 'rt-filter-btn',
    'aria-pressed': String(local.subTab === k),
    text: lbl,
    onClick: () => {
      if (local.subTab === k) return;
      local.subTab = k;
      render(false);
    }
  })));

  panel.appendChild(el('div', { class: 'panel-fixed-top' }, [rangeBar, subTabBar]));

  const scrollBody = el('div', { class: 'panel-scroll-body' });
  const stack = el('div', { class: 'charts-stack' });

  if (local.subTab === 'milk_diaper') {
    const milkProg = ctx.utils.computeTodayMilkProgress(records, nowMs);
    const openMilkGoalModal = () => {
      let goalDraft = milkProg.goalSource === 'manual'
        ? String(milkProg.goalMl)
        : (milkProg.goalMl ? String(milkProg.goalMl) : '');
      const inp = el('input', {
        id: 'chart-milk-goal-input',
        type: 'text',
        inputmode: 'numeric',
        maxlength: '4',
        placeholder: '100–2500 ml（留空則按體重估算）',
        value: goalDraft,
        onInput: (e) => { goalDraft = e.target.value; }
      });
      const footerBtns = [
        el('button', {
          type: 'button',
          class: 'btn-secondary',
          text: '取消',
          onClick: () => ctx.closeDynamicModal()
        })
      ];
      if (milkProg.goalSource === 'manual') {
        footerBtns.push(el('button', {
          type: 'button',
          class: 'btn-secondary',
          text: '改回按體重估算',
          onClick: () => {
            ctx.utils.saveDailyMilkGoalOverride('');
            ctx.closeDynamicModal();
            ctx.toast('已改回按最新體重 150 ml/kg 估算目標');
            render(true);
          }
        }));
      }
      footerBtns.push(el('button', {
        type: 'submit',
        class: 'btn-primary',
        text: '儲存目標'
      }));
      const form = el('form', {
        class: 'more-form',
        novalidate: 'novalidate',
        onSubmit: (e) => {
          e.preventDefault();
          const saved = ctx.utils.saveDailyMilkGoalOverride(goalDraft);
          if (saved === false) {
            ctx.toast('請輸入 100 至 2500 之間嘅整數 ml（或留空）');
            return;
          }
          ctx.closeDynamicModal();
          ctx.toast(saved ? ('🎯 已設定每日奶量目標為 ' + saved + ' ml') : '已改回按最新體重 150 ml/kg 估算目標');
          render(true);
        }
      }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'chart-milk-goal-input', text: '每日奶量目標 (ml)' }),
          inp,
          el('p', {
            class: 'helper-text',
            text: milkProg.weightKg
              ? ('最新體重 ' + milkProg.weightKg + ' kg，預設參考為約 ' + Math.min(1200, Math.max(200, Math.round((milkProg.weightKg * 150) / 10) * 10)) + ' ml（150 ml/kg）')
              : '暫未有體重記錄，可直接輸入自訂每日目標（100–2500 ml）。'
          })
        ]),
        el('div', { class: 'modal-footer' }, footerBtns)
      ]);
      ctx.openDynamicModal({
        title: '🎯 設定每日奶量目標',
        content: form,
        focusEl: inp
      });
    };

    const goalCardBody = [
      el('div', { class: 'chart-head' }, [
        el('h2', { text: '🎯 今日奶量進度' }),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '⚙️ 設定目標',
          onClick: openMilkGoalModal
        })
      ])
    ];
    if (milkProg.goalMl) {
      const directNote = milkProg.directCount > 0 ? (' · 另親餵 ' + milkProg.directCount + ' 次') : '';
      const statusText = (milkProg.reached ? '🎉 已達今日目標！' : ('仲差 ' + milkProg.remainingMl + ' ml')) + directNote;
      const sourceText = milkProg.goalSource === 'manual'
        ? '自訂目標'
        : ('按最新體重 ' + milkProg.weightKg + ' kg × 150 ml/kg 參考');
      goalCardBody.push(
        el('div', { class: 'milk-goal-summary' }, [
          el('strong', { class: 'milk-goal-value', text: milkProg.todayMl + ' / ' + milkProg.goalMl + ' ml' }),
          el('span', {
            class: 'chart-badge ' + (milkProg.reached ? 'badge-diaper' : 'badge-milk'),
            text: milkProg.pct + '%'
          })
        ]),
        el('div', {
          class: 'milk-goal-track',
          role: 'progressbar',
          'aria-valuemin': '0',
          'aria-valuemax': String(milkProg.goalMl),
          'aria-valuenow': String(milkProg.todayMl),
          'aria-label': '今日奶量進度'
        }, [
          el('div', {
            class: 'milk-goal-fill' + (milkProg.reached ? ' is-reached' : ''),
            style: 'width:' + milkProg.barPct.toFixed(1) + '%'
          })
        ]),
        el('div', { class: 'milk-goal-meta' }, [
          el('span', { text: statusText }),
          el('span', { text: sourceText })
        ])
      );
    } else {
      goalCardBody.push(
        el('div', { class: 'milk-goal-summary' }, [
          el('strong', { class: 'milk-goal-value', text: milkProg.todayMl + ' ml' }),
          el('span', { class: 'chart-badge badge-milk', text: milkProg.feedCount + ' 餐' })
        ]),
        el('p', {
          class: 'helper-text',
          text: '按右上角「⚙️ 設定目標」，或記低 BB 體重後自動按 150 ml/kg 推算參考目標。'
        })
      );
    }
    stack.appendChild(el('div', { class: 'chart-card milk-goal-card' }, goalCardBody));

    // 1. Daily Milk (Stacked: Formula / Breast / Mixed + Cumulative Toggle)
    const isCumMilk = local.milkView === 'cumulative';
    const cumCount = series.milkCumulative.length;
    const cumTotal = cumCount > 0 ? series.milkCumulative[cumCount - 1].cumulativeMl : 0;
    const milkToggle = el('div', { class: 'chart-milk-toggle', role: 'group', 'aria-label': '切換奶量圖表模式' }, [
      ['daily', '總奶量'],
      ['cumulative', '每次累計']
    ].map(([k, lbl]) => el('button', {
      type: 'button',
      class: 'rt-filter-btn',
      'aria-pressed': String(local.milkView === k),
      text: lbl,
      onClick: () => {
        if (local.milkView === k) return;
        local.milkView = k;
        render(true);
      }
    })));

    stack.appendChild(el('div', { class: 'chart-card' }, [
      el('div', { class: 'chart-head' }, [
        el('h2', { text: isCumMilk ? ('每次累計奶量 (' + (series.cumulativeDateKey || '').slice(5) + ')') : '每日總奶量 (ml)' }),
        el('span', {
          class: 'chart-badge badge-milk',
          text: isCumMilk
            ? ('累計：' + cumTotal + ' ml · ' + cumCount + ' 次')
            : ('平均：' + series.avgMilkMl + ' ml · ' + series.avgFeedCount + ' 次/日')
        })
      ]),
      el('div', { class: 'chart-sub-bar' }, [
        el('div', { class: 'chart-sub-legend' }, [
          el('span', null, [el('span', { class: 'legend-dot dot-milk', 'aria-hidden': 'true' }), ' 配方奶']),
          el('span', null, [el('span', { class: 'legend-dot dot-sleep-day', 'aria-hidden': 'true' }), ' 母乳瓶餵']),
          el('span', null, [el('span', { class: 'legend-dot dot-mixed', 'aria-hidden': 'true' }), ' 混合']),
          el('span', null, [el('span', { class: 'legend-star', 'aria-hidden': 'true', text: '★' }), ' 親餵'])
        ]),
        milkToggle
      ]),
      el('div', { class: 'chart-canvas-box' }, isCumMilk ? buildMilkCumulativeSvg(series.milkCumulative) : buildMilkBarSvg(series.milkByDay))
    ]));

    // 2. Diaper Stats + Daily Wet/Dirty Bar Chart
    const ds = series.diaperStats;
    stack.appendChild(el('div', { class: 'chart-card' }, [
      el('div', { class: 'chart-head' }, [
        el('h2', { text: '每日換片（濕片／大便）' }),
        el('span', {
          class: 'chart-badge badge-diaper',
          text: ds.daysWithData > 0 ? ('平均：' + ds.avgWet + '尿 · ' + ds.avgDirty + '屎/日') : '未有記錄'
        })
      ]),
      el('div', { class: 'chart-sub-legend' }, [
        el('span', null, [el('span', { class: 'legend-dot dot-diaper', 'aria-hidden': 'true' }), ' 小便濕片']),
        el('span', null, [el('span', { class: 'legend-dot dot-mixed', 'aria-hidden': 'true' }), ' 大便次數'])
      ]),
      el('div', { class: 'chart-canvas-box' }, buildDiaperBarSvg(series.diaperByDay))
    ]));
  } else if (local.subTab === 'sleep_temp') {
    // 1. Daily Sleep
    stack.appendChild(el('div', { class: 'chart-card' }, [
      el('div', { class: 'chart-head' }, [
        el('h2', { text: '每日總睡眠 (小時)' }),
        el('span', { class: 'chart-badge badge-sleep', text: '平均：' + series.avgSleepHrs + 'h/日' })
      ]),
      el('div', { class: 'chart-sub-legend' }, [
        el('span', null, [el('span', { class: 'legend-dot dot-sleep', 'aria-hidden': 'true' }), ' 夜睡 (19:00–07:00)']),
        el('span', null, [el('span', { class: 'legend-dot dot-sleep-day', 'aria-hidden': 'true' }), ' 日睡 (07:00–19:00)'])
      ]),
      el('div', { class: 'chart-canvas-box' }, buildSleepStackedSvg(series.sleepByDay))
    ]));

    // 2. Temperature Trend
    const latestTemp = series.tempPoints.length > 0 ? series.tempPoints[series.tempPoints.length - 1] : null;
    stack.appendChild(el('div', { class: 'chart-card' }, [
      el('div', { class: 'chart-head' }, [
        el('h2', { text: '體溫走勢 (°C)' }),
        el('span', { class: 'chart-badge badge-health', text: latestTemp ? ('最新：' + latestTemp.value + '°C') : '未有記錄' })
      ]),
      el('p', { class: 'helper-text', text: '紅虛線標示 37.5°C 參考線' }),
      el('div', { class: 'chart-canvas-box' }, buildLineChartSvg(series.tempPoints, {
        color: 'var(--health)',
        fixedMin: 36.0,
        fixedMax: 38.2,
        refLineValue: 37.5,
        ariaLabel: '體溫走勢折線圖'
      }))
    ]));
  } else {
    // Dedicated Growth Percentile Curve Entry Card
    const growthSummaryParts = [
      dash.latestWeight ? ('體重 ' + dash.latestWeight.weightKg + ' kg') : '體重 --',
      dash.latestHeight ? ('身高 ' + dash.latestHeight.heightCm + ' cm') : '身高 --',
      dash.latestHead ? ('頭圍 ' + dash.latestHead.headCm + ' cm') : '頭圍 --'
    ];

    stack.appendChild(el('div', { class: 'chart-card' }, [
      el('div', { class: 'chart-head' }, [
        el('h2', { text: '📈 生長百分位曲線 (0–36 個月)' }),
        el('span', { class: 'chart-badge badge-diaper', text: 'WHO / 健康院標準' })
      ]),
      el('p', {
        class: 'helper-text',
        text: '最新量度：' + growthSummaryParts.join(' · ')
      }),
      el('button', {
        type: 'button',
        class: 'btn-primary btn-full',
        text: '📈 查看百分位生長曲線 (P3 / P50 / P97) ›',
        onClick: () => ctx.switchTab('growth-chart', { from: 'charts' })
      })
    ]));
  }

  scrollBody.appendChild(stack);
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);

  if (preserveScroll && local.savedScrollTop > 0) {
    scrollBody.scrollTop = local.savedScrollTop;
  }
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  mount(container) {
    rootEl = container;
    render(false);
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    render(true);
  }
};