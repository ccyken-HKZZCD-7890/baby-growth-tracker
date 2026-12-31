/* ==========================================================================
   BB成長記錄表 v1.5.7 — modules/mod-more.js（底部第 5 分頁：育兒工具大堂 Plugin Hub）
   全部工具均為獨立懶加載子分頁（撳到先載入，零拖慢主頁）
   ========================================================================== */

let ctx = null;
let rootEl = null;
let unsubscribeWn = null;
let wnCardEl = null;
let wnSubEl = null;
let wnArrowEl = null;
let dpCardEl = null;
let dpSubEl = null;
let docCardEl = null;
let docSubEl = null;
let todoCardEl = null;
let todoSubEl = null;

function formatWnCardStatus(wn) {
  if (wn && wn.isPlaying) {
    return '🔊 播放中：' + wn.activeLabel + (wn.remainingMs > 0 ? ' · 餘 ' + ctx.utils.formatCountdownMS(wn.remainingMs) : '');
  }
  return 'Google Drive 私人音檔庫 · 15 秒爸媽錄音 · 漸弱停機';
}

function getDiaperHubSnapshot() {
  if (!ctx) {
    return {
      isLow: false,
      text: 'Cap 圖自動入價 · 自動計每片幾錢 · 換片自動扣存貨'
    };
  }
  const st = ctx.getState();
  const tracker = st.diaperTracker;
  const stockSnap = ctx.utils.computeDiaperStockStatus(tracker, st.records, Date.now());
  const quoteCount = tracker && Array.isArray(tracker.prices)
    ? tracker.prices.filter((p) => p && !p.deletedAt).length
    : 0;

  const parts = [];
  if (stockSnap.activeItem) {
    const a = stockSnap.activeItem;
    const lowPrefix = a.isLowStock ? '⚠️ 存貨偏低：' : '現用：';
    const dayStr = a.daysLeft !== null ? ('（約夠 ' + Math.floor(a.daysLeft) + ' 日）') : '';
    parts.push(lowPrefix + a.brand + ' ' + a.size + '碼 剩 ' + a.remainingPieces + ' 片' + dayStr);
    if (stockSnap.activeSizePieces > a.remainingPieces) {
      parts.push('同碼共 ' + stockSnap.activeSizePieces + ' 片');
    }
    if (stockSnap.unusedBySize.length > 0) {
      parts.push('未用：' + stockSnap.unusedBySize.map((x) => x.size + ' ' + x.pieces + '片').join(' / '));
    }
  } else if (stockSnap.unusedBySize.length > 0) {
    parts.push('未用：' + stockSnap.unusedBySize.map((x) => x.size + '碼 ' + x.pieces + '片').join(' / '));
  }

  if (quoteCount > 0) {
    parts.push('已記 ' + quoteCount + ' 筆格價');
  }

  return {
    isLow: Boolean(stockSnap.activeItem && stockSnap.activeItem.isLowStock),
    text: parts.length > 0
      ? parts.join(' · ')
      : 'Cap 圖自動入價 · 自動計每片幾錢 · 換片自動扣存貨'
  };
}

function getDoctorHubSnapshot() {
  if (!ctx) return { isSoon: false, text: '暫無預約覆診 · 撳此新增預約或翻查紀錄' };
  const now = Date.now();
  const records = ctx.getState().records || [];
  const upcoming = ctx.utils.getUpcomingDoctorAppointments(records, now, Infinity);
  if (upcoming.length > 0) {
    const first = upcoming[0];
    return {
      isSoon: first.daysLeft <= 3,
      text: '下次：' + first.shortDate + ' ' + first.timeHM + '（' + first.relativeLabel + '）· ' + first.summary + (upcoming.length > 1 ? '（共 ' + upcoming.length + ' 個預約）' : '')
    };
  }
  const pastCount = ctx.utils.getActiveRecords(records)
    .filter((r) => r && r.category === 'more' && r.subType === 'doctor' && Number.isFinite(r.timestamp) && r.timestamp <= now)
    .length;
  return {
    isSoon: false,
    text: pastCount > 0
      ? '暫無預約覆診 · 共有 ' + pastCount + ' 筆過往睇醫生紀錄'
      : '暫無預約覆診 · 撳此新增預約或翻查紀錄'
  };
}

function formatTodoHubStatus() {
  if (!ctx) return '暫無待辦項目 · 撳此新增辦證或育兒待辦';
  const items = ctx.utils.normalizeBagChecklist(ctx.getState().bagChecklist).newbornTodos;
  const total = items.length;
  const done = items.filter((x) => x.checked).length;
  const left = total - done;
  if (total === 0) return '暫無待辦項目 · 撳此新增辦證或育兒待辦';
  if (left === 0) return '🎉 全部 ' + total + ' 項已辦妥！';
  return '已完成 ' + done + ' / ' + total + ' 項 · 仲有 ' + left + ' 項未辦';
}

function updateWnCardLive(wnState) {
  if (!wnCardEl || !wnSubEl || !wnArrowEl) return;
  const wn = wnState || (ctx.whitenoise ? ctx.whitenoise.getEngineState() : { isPlaying: false });
  wnCardEl.className = 'hub-card' + (wn.isPlaying ? ' is-active' : '');
  wnSubEl.textContent = formatWnCardStatus(wn);
  wnArrowEl.textContent = wn.isPlaying ? '● ›' : '›';
}

function updateDiaperCardLive() {
  if (!dpCardEl || !dpSubEl) return;
  const snap = getDiaperHubSnapshot();
  dpCardEl.className = 'hub-card' + (snap.isLow ? ' is-warn' : '');
  dpSubEl.textContent = snap.text;
}

function updateDoctorCardLive() {
  if (!docCardEl || !docSubEl) return;
  const snap = getDoctorHubSnapshot();
  docCardEl.className = 'hub-card' + (snap.isSoon ? ' is-warn' : '');
  docSubEl.textContent = snap.text;
}

function updateTodoCardLive() {
  if (!todoCardEl || !todoSubEl) return;
  todoSubEl.textContent = formatTodoHubStatus();
}

function isPermFlag(key) {
  if (!ctx || typeof ctx.getPermissions !== 'function') return false;
  return Boolean(ctx.getPermissions()[key]);
}

function render() {
  if (!rootEl || !ctx) return;
  const { el, clearEl } = ctx.utils;
  clearEl(rootEl);

  const hideTodo = isPermFlag('hideNewbornTodo');
  const hideQuick = isPermFlag('hideQuickSettings');
  const diaperRo = isPermFlag('diaperReadOnly');

  const wn = ctx.whitenoise ? ctx.whitenoise.getEngineState() : { isPlaying: false };
  wnSubEl = el('small', { text: formatWnCardStatus(wn) });
  wnArrowEl = el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: wn.isPlaying ? '● ›' : '›' });
  wnCardEl = el('button', {
    type: 'button',
    class: 'hub-card' + (wn.isPlaying ? ' is-active' : ''),
    'aria-label': '開啟白噪音安撫機',
    onClick: () => ctx.switchTab('whitenoise')
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🌊' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '白噪音安撫機' }),
        wnSubEl
      ])
    ]),
    wnArrowEl
  ]);

  const dpSnap = getDiaperHubSnapshot();
  dpSubEl = el('small', { text: dpSnap.text + (diaperRo ? ' · 👁 唯讀' : '') });
  dpCardEl = el('button', {
    type: 'button',
    class: 'hub-card' + (dpSnap.isLow ? ' is-warn' : ''),
    'aria-label': '開啟尿片格價與存貨倉',
    onClick: () => ctx.switchTab('diaper')
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🧷' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '尿片格價與存貨倉' }),
        dpSubEl
      ])
    ]),
    el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: '›' })
  ]);

  const docSnap = getDoctorHubSnapshot();
  docSubEl = el('small', { text: docSnap.text });
  docCardEl = el('button', {
    type: 'button',
    class: 'hub-card' + (docSnap.isSoon ? ' is-warn' : ''),
    'aria-label': '開啟覆診與睇醫生日程',
    onClick: () => ctx.switchTab('doctor')
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🩺' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '覆診／睇醫生日程' }),
        docSubEl
      ])
    ]),
    el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: '›' })
  ]);

  todoSubEl = hideTodo ? null : el('small', { text: formatTodoHubStatus() });
  todoCardEl = hideTodo ? null : el('button', {
    type: 'button',
    class: 'hub-card',
    'aria-label': '開啟新生兒待辦清單',
    onClick: () => ctx.switchTab('newborn-todo')
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '✅' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '新生兒待辦清單' }),
        todoSubEl
      ])
    ]),
    el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: '›' })
  ]);

  const hubCards = [
    docCardEl,
    todoCardEl,
    dpCardEl,
    wnCardEl,
    el('button', {
      type: 'button',
      class: 'hub-card',
      'aria-label': '開啟出街及去健康院媽媽袋 Checklist',
      onClick: () => ctx.switchTab('bag')
    }, [
      el('div', { class: 'hub-card-left' }, [
        el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🎒' }),
        el('div', { class: 'hub-card-text' }, [
          el('strong', { text: '出街／健康院媽媽袋 Checklist' }),
          el('small', { text: '健康院覆診 · 短途出街 · 全日過夜 · 家人同步' })
        ])
      ]),
      el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: '›' })
    ])
  ];

  if (!hideQuick) {
    hubCards.push(el('button', {
      type: 'button',
      class: 'hub-card',
      'aria-label': '開啟快捷備註與常用設定',
      onClick: () => ctx.switchTab('quick-settings')
    }, [
      el('div', { class: 'hub-card-left' }, [
        el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🏷️' }),
        el('div', { class: 'hub-card-text' }, [
          el('strong', { text: '快捷備註與常用設定' }),
          el('small', {
            text: '常用奶量 (' + ctx.utils.getQuickMlPresets().length + '/6) · 泵奶每格 ' + ctx.utils.getPumpSliderStep() + ' ml · 各類備註 (最多 20 粒)'
          })
        ])
      ]),
      el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: '›' })
    ]));
  }

  const panel = el('section', { class: 'tab-panel' }, [
    el('div', { class: 'card-block' }, [
      el('div', { class: 'amount-header' }, [
        el('strong', { class: 'field-label', text: '🧩 育兒工具大堂' }),
        el('span', { class: 'field-hint', text: '撳到先載入・零拖慢主頁' })
      ]),
      el('div', { class: 'hub-grid' }, hubCards)
    ]),

    el('div', { class: 'more-reserved-card' }, [
      el('div', { class: 'more-reserved-icon', 'aria-hidden': 'true', text: '✨' }),
      el('h2', { class: 'more-reserved-title', text: '預留更多擴充位' }),
      el('p', {
        class: 'more-reserved-desc',
        text: '日後可隨時於此加裝半夜紅光小夜燈、發燒食藥倒數計時器或 0–3 個月黑白視覺卡，全部獨立隔離唔影響日常記錄。'
      })
    ])
  ]);

  rootEl.appendChild(panel);
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  mount(container) {
    rootEl = container;
    render();
    if (unsubscribeWn) unsubscribeWn();
    if (ctx.whitenoise && typeof ctx.whitenoise.subscribeWhiteNoise === 'function') {
      unsubscribeWn = ctx.whitenoise.subscribeWhiteNoise((snap) => updateWnCardLive(snap));
    }
  },
  unmount() {
    if (unsubscribeWn) {
      unsubscribeWn();
      unsubscribeWn = null;
    }
    wnCardEl = null;
    wnSubEl = null;
    wnArrowEl = null;
    dpCardEl = null;
    dpSubEl = null;
    docCardEl = null;
    docSubEl = null;
    todoCardEl = null;
    todoSubEl = null;
    rootEl = null;
  },
  onDataChange(source) {
    if (source === 'permissions_updated' || source === 'sync_merged' || source === 'backup_restored') {
      render();
      return;
    }
    updateDiaperCardLive();
    updateDoctorCardLive();
    updateTodoCardLive();
  }
};
