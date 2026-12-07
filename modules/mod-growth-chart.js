/* ==========================================================================
   BB成長記錄表 v1.3 — modules/mod-growth-chart.js（獨立生長百分位曲線模組）
   核心功能：
   1. BB 出生日期＋性別設定（自動存入統一 IndexedDB state store，零後端改動）
   2. 精確月齡換算（X 個月 Y 日 · Z 週）
   3. 體重 (kg)、身高／身長 (cm)、頭圍 (cm) 原地切換（零滾動跳動）
   4. 月齡視窗自動／手動切換（0–6 / 0–12 / 0–24 / 0–36 個月）
   5. 離線互動式 SVG 百分位曲線圖（P3–P97 柔和正常色帶、P50 中位數線、點擊圓點看當日落點與一鍵編輯）
   ========================================================================== */

let ctx = null;
let rootEl = null;

const SVG_NS = 'http://www.w3.org/2000/svg';

const METRIC_META = Object.freeze({
  weightKg: { label: '體重 (kg)', short: '體重', unit: 'kg', color: 'var(--diaper)' },
  heightCm: { label: '身高 (cm)', short: '身高', unit: 'cm', color: 'var(--milk)' },
  headCm: { label: '頭圍 (cm)', short: '頭圍', unit: 'cm', color: 'var(--sleep)' }
});

const local = {
  profile: { birthDate: '', sex: 'boy', updatedAt: 0 },
  metric: 'weightKg',
  windowMax: 12,
  windowAutoSet: false,
  selectedPointIndex: -1,
  fromTab: 'growth',
  savedScrollTop: 0
};

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function svgEl(tag, attrs, text) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    Object.keys(attrs).forEach((k) => node.setAttribute(k, String(attrs[k])));
  }
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function syncBabyProfileFromState() {
  const saved = ctx.getState().babyProfile;
  local.profile = ctx.utils.normalizeBabyProfile(saved);
  if (!local.profile.birthDate) {
    local.windowAutoSet = false;
  } else if (!local.windowAutoSet) {
    const age = ctx.utils.calculateBabyAge(local.profile.birthDate, Date.now());
    if (age.valid) {
      if (age.exactMonths <= 5.5) local.windowMax = 6;
      else if (age.exactMonths <= 11.5) local.windowMax = 12;
      else if (age.exactMonths <= 23) local.windowMax = 24;
      else local.windowMax = 36;
      local.windowAutoSet = true;
    }
  }
}

async function saveBabyProfile(nextProfile, toastMsg) {
  local.profile = await ctx.updateBabyProfile(nextProfile, toastMsg);
}

function buildPercentileSvg(chartData, selectedIdx, onSelectPoint) {
  const W = 368;
  const H = 224;
  const padL = 38;
  const padR = 28;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const meta = METRIC_META[chartData.metric] || METRIC_META.weightKg;
  const svg = svgEl('svg', {
    viewBox: '0 0 ' + W + ' ' + H,
    role: 'img',
    'aria-label': meta.short + '百分位生長曲線圖'
  });

  // Collect Y range: include WHO reference band only when birthDate is set (or when no measurements exist yet)
  const yCandidates = [];
  if (chartData.hasBirthDate || chartData.points.length === 0) {
    chartData.refCurve.forEach((c) => {
      yCandidates.push(c.p3, c.p97);
    });
  }
  chartData.points.forEach((p) => {
    if (Number.isFinite(p.value)) yCandidates.push(p.value);
  });

  let minY = yCandidates.length > 0 ? Math.min(...yCandidates) : 0;
  let maxY = yCandidates.length > 0 ? Math.max(...yCandidates) : 10;
  const rawSpan = maxY - minY;
  if (rawSpan < 0.8) {
    const center = (minY + maxY) / 2;
    const halfPad = Math.max(0.8, Math.round(center * 0.18 * 10) / 10);
    minY = Math.max(0, Math.floor((center - halfPad) * 10) / 10);
    maxY = Math.ceil((center + halfPad) * 10) / 10;
  } else {
    minY = Math.max(0, Math.floor((minY - rawSpan * 0.08) * 10) / 10);
    maxY = Math.ceil((maxY + rawSpan * 0.08) * 10) / 10;
  }
  if (maxY <= minY) maxY = minY + 1;

  const xMax = chartData.hasBirthDate
    ? chartData.windowMax
    : Math.max(1, chartData.points.length - 1);

  const toX = (xVal) => {
    if (!chartData.hasBirthDate && chartData.points.length <= 1) {
      return padL + plotW * 0.5;
    }
    const ratio = Math.max(0, Math.min(1, xVal / Math.max(0.001, xMax)));
    return padL + ratio * plotW;
  };
  const toY = (yVal) => padT + plotH - ((yVal - minY) / (maxY - minY)) * plotH;

  // Horizontal grid lines + Y axis labels
  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  yTicks.forEach((r) => {
    const val = minY + (maxY - minY) * r;
    const y = toY(val);
    svg.appendChild(svgEl('line', {
      x1: padL,
      y1: y.toFixed(1),
      x2: W - padR,
      y2: y.toFixed(1),
      stroke: 'var(--border)',
      'stroke-dasharray': r === 0 ? '' : '3 3'
    }));
    svg.appendChild(svgEl('text', {
      x: padL - 5,
      y: (y + 3).toFixed(1),
      'text-anchor': 'end',
      'font-size': 8.5,
      fill: 'var(--text-muted)'
    }, val.toFixed(1)));
  });

  // X axis month ticks (when birthDate is configured)
  if (chartData.hasBirthDate) {
    const stepM = chartData.windowMax <= 6 ? 1 : (chartData.windowMax <= 12 ? 2 : (chartData.windowMax <= 24 ? 4 : 6));
    for (let m = 0; m <= chartData.windowMax; m += stepM) {
      const x = toX(m);
      svg.appendChild(svgEl('line', {
        x1: x.toFixed(1),
        y1: padT,
        x2: x.toFixed(1),
        y2: padT + plotH,
        stroke: 'var(--border)',
        'stroke-opacity': '0.45'
      }));
      svg.appendChild(svgEl('text', {
        x: x.toFixed(1),
        y: H - 8,
        'text-anchor': 'middle',
        'font-size': 8.5,
        fill: 'var(--text-muted)'
      }, m + '月'));
    }

    // WHO P3–P97 shaded normal band + P3 / P50 / P97 lines
    if (chartData.refCurve.length >= 2) {
      const upperPts = chartData.refCurve.map((c) => toX(c.month).toFixed(1) + ',' + toY(c.p97).toFixed(1));
      const lowerPtsRev = chartData.refCurve.slice().reverse().map((c) => toX(c.month).toFixed(1) + ',' + toY(c.p3).toFixed(1));

      svg.appendChild(svgEl('polygon', {
        points: upperPts.concat(lowerPtsRev).join(' '),
        fill: meta.color,
        'fill-opacity': '0.11'
      }));

      const p97Line = chartData.refCurve.map((c) => toX(c.month).toFixed(1) + ',' + toY(c.p97).toFixed(1)).join(' ');
      const p50Line = chartData.refCurve.map((c) => toX(c.month).toFixed(1) + ',' + toY(c.p50).toFixed(1)).join(' ');
      const p3Line = chartData.refCurve.map((c) => toX(c.month).toFixed(1) + ',' + toY(c.p3).toFixed(1)).join(' ');

      svg.appendChild(svgEl('polyline', {
        fill: 'none',
        stroke: 'var(--text-muted)',
        'stroke-width': '1.2',
        'stroke-dasharray': '4 3',
        'stroke-opacity': '0.75',
        points: p97Line
      }));
      svg.appendChild(svgEl('polyline', {
        fill: 'none',
        stroke: 'var(--text-muted)',
        'stroke-width': '1.6',
        'stroke-opacity': '0.9',
        points: p50Line
      }));
      svg.appendChild(svgEl('polyline', {
        fill: 'none',
        stroke: 'var(--text-muted)',
        'stroke-width': '1.2',
        'stroke-dasharray': '4 3',
        'stroke-opacity': '0.75',
        points: p3Line
      }));

      const lastRef = chartData.refCurve[chartData.refCurve.length - 1];
      const rx = W - padR + 3;
      svg.appendChild(svgEl('text', { x: rx, y: (toY(lastRef.p97) + 3).toFixed(1), 'font-size': 8, 'font-weight': 700, fill: 'var(--text-muted)' }, '97%'));
      svg.appendChild(svgEl('text', { x: rx, y: (toY(lastRef.p50) + 3).toFixed(1), 'font-size': 8.5, 'font-weight': 900, fill: 'var(--text)' }, '50%'));
      svg.appendChild(svgEl('text', { x: rx, y: (toY(lastRef.p3) + 3).toFixed(1), 'font-size': 8, 'font-weight': 700, fill: 'var(--text-muted)' }, '3%'));
    }
  } else {
    // Fallback date labels when birthDate is not yet entered
    const stride = chartData.points.length > 6 ? 2 : 1;
    chartData.points.forEach((p, idx) => {
      if (idx % stride === 0 || idx === chartData.points.length - 1) {
        svg.appendChild(svgEl('text', {
          x: toX(idx).toFixed(1),
          y: H - 8,
          'text-anchor': 'middle',
          'font-size': 8.5,
          fill: 'var(--text-muted)'
        }, p.ageShort));
      }
    });
  }

  // Baby's actual measurement polyline & interactive points
  if (chartData.points.length === 0) {
    svg.appendChild(svgEl('text', {
      x: W / 2,
      y: padT + plotH / 2,
      'text-anchor': 'middle',
      'font-size': 11.5,
      'font-weight': 700,
      fill: 'var(--text-muted)'
    }, '此視窗暫未有' + meta.short + '記錄（可於「快記 → 體溫生長」輸入）'));
    return svg;
  }

  if (chartData.points.length > 1) {
    const babyPoly = chartData.points
      .map((p, idx) => toX(chartData.hasBirthDate ? p.exactMonths : idx).toFixed(1) + ',' + toY(p.value).toFixed(1))
      .join(' ');
    svg.appendChild(svgEl('polyline', {
      fill: 'none',
      stroke: meta.color,
      'stroke-width': '2.8',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      points: babyPoly
    }));
  }

  chartData.points.forEach((p, idx) => {
    const cx = toX(chartData.hasBirthDate ? p.exactMonths : idx);
    const cy = toY(p.value);
    const isSel = idx === selectedIdx;
    const isAlertZone = p.zone === 'below_p3' || p.zone === 'above_p97';

    if (isSel) {
      svg.appendChild(svgEl('circle', {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: '9',
        fill: meta.color,
        'fill-opacity': '0.24'
      }));
    }

    const dot = svgEl('circle', {
      cx: cx.toFixed(1),
      cy: cy.toFixed(1),
      r: isSel ? '5.5' : '4.2',
      fill: isAlertZone ? 'var(--danger)' : meta.color,
      stroke: 'var(--surface)',
      'stroke-width': '1.8',
      style: 'cursor:pointer;'
    });
    dot.addEventListener('click', () => {
      if (typeof onSelectPoint === 'function') onSelectPoint(idx);
    });
    svg.appendChild(dot);

    // Show value label on selected point or latest point
    if (isSel || idx === chartData.points.length - 1) {
      svg.appendChild(svgEl('text', {
        x: cx.toFixed(1),
        y: Math.max(12, cy - 9).toFixed(1),
        'text-anchor': 'middle',
        'font-size': 9,
        'font-weight': 900,
        fill: isAlertZone ? 'var(--danger)' : 'var(--text)'
      }, p.value + meta.unit));
    }
  });

  return svg;
}

function captureScrollPos() {
  if (!rootEl) return;
  const scroller = rootEl.querySelector('.panel-scroll-body');
  if (scroller) local.savedScrollTop = scroller.scrollTop;
}

function render(preserveScroll = true) {
  if (!rootEl || !ctx) return;
  if (preserveScroll) captureScrollPos();
  else local.savedScrollTop = 0;

  clear(rootEl);

  const ageNow = local.profile.birthDate
    ? ctx.utils.calculateBabyAge(local.profile.birthDate, Date.now())
    : { valid: false, label: '未設定出生日期（未出世／填寫後顯示 WHO 線）' };

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });
  const fixedTop = el('div', { class: 'panel-fixed-top' });
  const scrollBody = el('div', { class: 'panel-scroll-body' });

  // 1. Pinned Top Back & Navigation Bar
  const backLabel = local.fromTab === 'charts' ? '← 返回圖表' : '← 返回成長檔案';
  fixedTop.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: backLabel,
      onClick: () => {
        if (local.fromTab === 'charts') ctx.switchTab('charts');
        else ctx.switchTab('growth', { subTab: 'solid' });
      }
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '📈 BB 生長百分位曲線' }),
      el('span', { text: '對照 WHO / 香港母嬰健康院 P3・P50・P97 標準' })
    ])
  ]));

  // 2. Baby Basic Profile Card (Birth Date + Clear Button + Sex -> Live Age)
  const dobPicker = ctx.utils.createUnifiedDateInput({
    id: 'gc-baby-dob',
    value: local.profile.birthDate || ctx.utils.toLocalDateKey(Date.now()),
    ariaLabel: 'BB 出生日期',
    onChange: async (nextDate) => {
      if (!ctx.utils.parseLocalDateKey(nextDate)) return;
      local.windowAutoSet = false;
      local.selectedPointIndex = -1;
      await saveBabyProfile({ ...local.profile, birthDate: nextDate }, '🎂 已更新 BB 出生日期並自動換算月齡');
      syncBabyProfileFromState();
      render(true);
    }
  });

  const handleClearBirthDate = async () => {
    local.windowAutoSet = false;
    local.selectedPointIndex = -1;
    await saveBabyProfile({ ...local.profile, birthDate: '' }, '已清除出生日期');
    syncBabyProfileFromState();
    render(true);
  };

  const dobContainer = local.profile.birthDate
    ? el('div', { class: 'sync-row' }, [
        dobPicker,
        el('button', {
          type: 'button',
          class: 'btn-secondary btn-mini',
          'aria-label': '清除 BB 出生日期',
          text: '清除',
          onClick: handleClearBirthDate
        })
      ])
    : el('div', { class: 'gc-dob-unset-row' }, [
        el('button', {
          type: 'button',
          class: 'btn-secondary btn-full',
          text: '🎂 按此設定 BB 出生日期（開啟百分位線）',
          onClick: async () => {
            const today = ctx.utils.toLocalDateKey(Date.now());
            local.windowAutoSet = false;
            local.selectedPointIndex = -1;
            await saveBabyProfile({ ...local.profile, birthDate: today }, '已預設今日為出生日期，可按日期欄修改');
            syncBabyProfileFromState();
            render(true);
          }
        })
      ]);

  const profileCard = el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('span', { class: 'field-label', text: '👶 BB 基本資料與目前月齡' }),
      el('span', {
        class: 'chart-badge ' + (ageNow.valid ? 'badge-diaper' : 'badge-milk'),
        text: ageNow.valid ? ageNow.label : '尚未設出生日'
      })
    ]),
    el('div', { class: 'gc-profile-grid' }, [
      el('div', { class: 'form-field' }, [
        el('label', { for: 'gc-baby-dob', text: '出生日期（未出世可留空或清除）' }),
        dobContainer
      ]),
      el('div', { class: 'form-field' }, [
        el('label', { text: '性別（標準曲線分男女）' }),
        el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '選擇 BB 性別' }, [
          ['boy', '👦 男寶'],
          ['girl', '👧 女寶']
        ].map(([sexKey, lbl]) => el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(local.profile.sex === sexKey),
          text: lbl,
          onClick: async () => {
            if (local.profile.sex === sexKey) return;
            local.selectedPointIndex = -1;
            await saveBabyProfile({ ...local.profile, sex: sexKey }, '已切換為' + lbl + '生長標準曲線');
            render(true);
          }
        })))
      ])
    ])
  ]);
  scrollBody.appendChild(profileCard);

  // 3. Interactive Percentile Chart Card (In-place updates for Metric, Window & Point Tap)
  const metricBadgeEl = el('span', { class: 'chart-badge badge-diaper', text: '--' });
  const chartBoxEl = el('div', { class: 'chart-canvas-box gc-chart-box' });
  const detailBoxEl = el('div', { class: 'gc-point-detail-card' });
  const metricBtns = [];
  const windowBtns = [];

  function refreshChartInPlace() {
    const latestSnap = ctx.getState();
    const chartData = ctx.utils.computeGrowthPercentileChart(
      latestSnap.records,
      local.profile,
      local.metric,
      local.windowMax
    );
    const meta = METRIC_META[local.metric] || METRIC_META.weightKg;

    if (local.selectedPointIndex < 0 || local.selectedPointIndex >= chartData.points.length) {
      local.selectedPointIndex = chartData.points.length - 1;
    }

    const activePt = local.selectedPointIndex >= 0 ? chartData.points[local.selectedPointIndex] : null;
    const isLatestPt = Boolean(activePt && local.selectedPointIndex === chartData.points.length - 1);
    metricBadgeEl.textContent = activePt
      ? ((isLatestPt ? '最新：' : '所選：') + activePt.value + ' ' + meta.unit)
      : '未有記錄';

    metricBtns.forEach(({ key, btn }) => {
      btn.setAttribute('aria-pressed', String(local.metric === key));
    });
    windowBtns.forEach(({ months, btn }) => {
      btn.setAttribute('aria-pressed', String(local.windowMax === months));
    });

    clear(chartBoxEl);
    chartBoxEl.appendChild(buildPercentileSvg(chartData, local.selectedPointIndex, (clickedIdx) => {
      local.selectedPointIndex = clickedIdx;
      refreshChartInPlace();
    }));

    clear(detailBoxEl);
    if (!activePt) {
      detailBoxEl.appendChild(el('p', {
        class: 'helper-text',
        text: '尚未有' + meta.short + '量度記錄。按下方「＋ 記錄新量度」輸入體重、身高或頭圍後，曲線會自動繪出。'
      }));
      return;
    }

    const dateZh = ctx.utils.formatDateChineseWithWeekday(activePt.dateKey);
    const isWarn = activePt.zone === 'below_p3' || activePt.zone === 'above_p97';

    detailBoxEl.appendChild(el('div', { class: 'amount-header' }, [
      el('strong', {
        class: 'field-label',
        text: '📍 ' + dateZh + (chartData.hasBirthDate ? '（' + activePt.ageLabel + '）' : '')
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '✏️ 編輯此筆',
        onClick: () => ctx.openEditModal({ record: activePt.record })
      })
    ]));

    detailBoxEl.appendChild(el('div', {
      class: 'gc-detail-value',
      text: meta.short + '：' + activePt.value + ' ' + meta.unit +
        (chartData.hasBirthDate ? (' ｜ 同齡參考 P3: ' + activePt.p3 + ' · P50: ' + activePt.p50 + ' · P97: ' + activePt.p97 + ' ' + meta.unit) : '')
    }));

    detailBoxEl.appendChild(el('div', {
      class: isWarn ? 'alert-banner' : 'gc-zone-pill',
      text: (isWarn ? '⚠️ ' : '✅ ') + activePt.zoneLabel
    }));
  }

  const metricSwitchEl = el('div', { class: 'growth-switch', role: 'group', 'aria-label': '切換生長指標' },
    Object.keys(METRIC_META).map((mKey) => {
      const btn = el('button', {
        type: 'button',
        class: 'growth-metric-btn',
        'aria-pressed': String(local.metric === mKey),
        text: METRIC_META[mKey].label,
        onClick: () => {
          if (local.metric === mKey) return;
          local.metric = mKey;
          local.selectedPointIndex = -1;
          refreshChartInPlace();
        }
      });
      metricBtns.push({ key: mKey, btn });
      return btn;
    })
  );

  const windowSwitchEl = el('div', { class: 'gc-window-bar', role: 'group', 'aria-label': '選擇月齡視窗' },
    [6, 12, 24, 36].map((m) => {
      const btn = el('button', {
        type: 'button',
        class: 'hist-range-pill',
        'aria-pressed': String(local.windowMax === m),
        text: '0–' + m + ' 個月',
        onClick: () => {
          if (local.windowMax === m) return;
          local.windowMax = m;
          local.selectedPointIndex = -1;
          refreshChartInPlace();
        }
      });
      windowBtns.push({ months: m, btn });
      return btn;
    })
  );

  refreshChartInPlace();

  scrollBody.appendChild(el('div', { class: 'card-block' }, [
    el('div', { class: 'chart-head' }, [
      el('h2', { class: 'gc-card-heading', text: '百分位對照曲線圖' }),
      metricBadgeEl
    ]),
    metricSwitchEl,
    windowSwitchEl,
    el('div', { class: 'tl-legend' }, [
      el('span', { class: 'legend-item' }, [el('span', { class: 'legend-dot dot-diaper' }), 'BB 實測曲線（點圓點看詳情）']),
      el('span', { class: 'legend-item', text: '淺色帶：WHO P3 – P97 正常區間' })
    ]),
    chartBoxEl,
    detailBoxEl,
    el('button', {
      type: 'button',
      class: 'btn-primary btn-full',
      text: '＋ 記錄新體重／身高／頭圍',
      onClick: () => ctx.switchTab('record', { mode: 'health' })
    })
  ]));

  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);

  if (preserveScroll && local.savedScrollTop > 0) {
    scrollBody.scrollTop = local.savedScrollTop;
  }
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
    syncBabyProfileFromState();
  },
  mount(container, opts = {}) {
    rootEl = container;
    if (opts && opts.from) local.fromTab = opts.from;
    if (opts && opts.metric && METRIC_META[opts.metric]) local.metric = opts.metric;
    local.selectedPointIndex = -1;
    syncBabyProfileFromState();
    render(false);
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    syncBabyProfileFromState();
    render(true);
  }
};
