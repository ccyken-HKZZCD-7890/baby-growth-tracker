/* ==========================================================================
   BB成長記錄表 v1.4 — modules/mod-more.js（底部第 5 分頁：育兒工具大堂 Plugin Hub）
   掛載獨立懶加載工具：
   1. 🌊 白噪音安撫機（Google Drive 私人音檔庫＋15 秒爸媽錄音＋漸弱停機＋純黑防誤觸）
   2. 🎒 出街／去健康院媽媽袋 Checklist（3 種常用場景＋雙雲端同步＋一鍵重設＋自訂物品）
   3. 🧷 尿片格價與存貨倉（電話電腦 Cap 圖自動入數＋計每片幾錢＋換片自動扣存貨）
   效能強化：高頻狀態與資料同步只局部更新目標節點文字與樣式，零全頁 DOM 重建防吞掣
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
let docArrowEl = null;
let docDetailEl = null;
let doctorExpanded = false;
let todoCardEl = null;
let todoSubEl = null;
let todoArrowEl = null;
let todoDetailEl = null;
let todoExpanded = false;
let todoDraftTitle = '';

function formatWnCardStatus(wn) {
  if (wn && wn.isPlaying) {
    return '🔊 播放中：' + wn.activeLabel + (wn.remainingMs > 0 ? ' · 餘 ' + ctx.utils.formatCountdownMS(wn.remainingMs) : '');
  }
  return 'Google Drive 私人音檔庫 · 15 秒爸媽錄音 · 漸弱停機';
}

function formatDiaperHubStatus() {
  if (!ctx) return 'Cap 圖自動入價 · 自動計每片幾錢 · 換片自動扣存貨';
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
  } else if (stockSnap.totalPiecesAll > 0) {
    parts.push('屋企存貨共 ' + stockSnap.totalPiecesAll + ' 片');
  }

  if (quoteCount > 0) {
    parts.push('已記 ' + quoteCount + ' 筆格價');
  }

  return parts.length > 0
    ? parts.join(' · ')
    : 'Cap 圖自動入價 · 自動計每片幾錢 · 換片自動扣存貨';
}

function isDiaperLowStockNow() {
  if (!ctx) return false;
  const st = ctx.getState();
  const stockSnap = ctx.utils.computeDiaperStockStatus(st.diaperTracker, st.records, Date.now());
  return Boolean(stockSnap.activeItem && stockSnap.activeItem.isLowStock);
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
  const low = isDiaperLowStockNow();
  dpCardEl.className = 'hub-card' + (low ? ' is-warn' : '');
  dpSubEl.textContent = formatDiaperHubStatus();
}

function getDoctorScheduleSnapshot() {
  if (!ctx) return { upcoming: [], past: [] };
  const now = Date.now();
  const records = ctx.getState().records || [];
  const upcoming = ctx.utils.getUpcomingDoctorAppointments(records, now, Infinity);
  const past = ctx.utils.getActiveRecords(records)
    .filter((r) => r && r.category === 'more' && r.subType === 'doctor' && Number.isFinite(r.timestamp) && r.timestamp <= now)
    .sort((a, b) => b.timestamp - a.timestamp);
  return { upcoming, past };
}

function formatDoctorHubStatus(snap) {
  if (snap.upcoming.length > 0) {
    const first = snap.upcoming[0];
    return '下次：' + first.shortDate + ' ' + first.timeHM + '（' + first.relativeLabel + '）· ' + first.summary + (snap.upcoming.length > 1 ? '（共 ' + snap.upcoming.length + ' 個預約）' : '');
  }
  if (snap.past.length > 0) {
    return '暫無預約覆診 · 共有 ' + snap.past.length + ' 筆過往睇醫生紀錄';
  }
  return '暫無預約覆診 · 撳此新增預約或翻查紀錄';
}

function renderDoctorDetailBody(snap) {
  if (!docDetailEl || !ctx) return;
  const { el, clearEl, formatTimeHM } = ctx.utils;
  clearEl(docDetailEl);

  docDetailEl.appendChild(el('div', { class: 'amount-header' }, [
    el('strong', { class: 'field-label', text: '🩺 覆診／睇醫生日程' }),
    el('div', { class: 'day-header-right' }, [
      el('button', {
        type: 'button',
        class: 'btn-mini btn-accent',
        text: '＋ 新增覆診',
        onClick: () => ctx.openEditModal({ defaultCategory: 'more', defaultSubType: 'doctor' })
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '收起',
        onClick: () => {
          doctorExpanded = false;
          updateDoctorCardLive();
        }
      })
    ])
  ]));

  const upcomingWrap = el('div', { class: 'appt-upcoming-list' }, [
    el('span', { class: 'field-label', text: '📅 即將覆診／預約（' + snap.upcoming.length + '）' })
  ]);
  if (snap.upcoming.length === 0) {
    upcomingWrap.appendChild(el('p', {
      class: 'helper-text',
      text: '目前未有未來覆診預約，可按「＋ 新增覆診」加入。'
    }));
  } else {
    snap.upcoming.forEach((item) => {
      const badgeCls = 'appt-badge' + (item.daysLeft === 0 ? ' is-today' : (item.daysLeft === 1 ? ' is-soon' : ''));
      upcomingWrap.appendChild(el('div', { class: 'appt-upcoming-row' }, [
        el('span', { class: badgeCls, text: item.relativeLabel }),
        el('div', { class: 'appt-upcoming-main' }, [
          el('strong', { text: item.shortDate + ' ' + item.timeHM }),
          el('span', { class: 'appt-upcoming-summary', text: item.summary })
        ]),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '✏️ 改期',
          onClick: () => ctx.openEditModal({ record: item.record })
        })
      ]));
    });
  }
  docDetailEl.appendChild(upcomingWrap);

  if (snap.past.length > 0) {
    const recentPast = snap.past.slice(0, 10);
    const pastWrap = el('div', { class: 'appt-upcoming-list' }, [
      el('span', { class: 'field-label', text: '📋 過往睇醫生紀錄（最近 ' + recentPast.length + ' 筆）' })
    ]);
    recentPast.forEach((r) => {
      const d = new Date(r.timestamp);
      const dateStr = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + formatTimeHM(r.timestamp);
      const summary = (r.detailText || r.note || '睇醫生').trim();
      pastWrap.appendChild(el('div', { class: 'appt-upcoming-row' }, [
        el('div', { class: 'appt-upcoming-main' }, [
          el('strong', { text: dateStr }),
          el('span', { class: 'appt-upcoming-summary', text: summary })
        ]),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '✏️ 編輯',
          onClick: () => ctx.openEditModal({ record: r })
        })
      ]));
    });
    docDetailEl.appendChild(pastWrap);
  }
}

function updateDoctorCardLive() {
  if (!docCardEl || !docSubEl || !docArrowEl || !docDetailEl) return;
  const snap = getDoctorScheduleSnapshot();
  const isSoon = snap.upcoming.length > 0 && snap.upcoming[0].daysLeft <= 3;
  docCardEl.className = 'hub-card' + (doctorExpanded ? ' is-active' : (isSoon ? ' is-warn' : ''));
  docSubEl.textContent = formatDoctorHubStatus(snap);
  docArrowEl.textContent = doctorExpanded ? '▾' : '›';
  docDetailEl.hidden = !doctorExpanded;
  if (doctorExpanded) renderDoctorDetailBody(snap);
}

function getNewbornTodos() {
  if (!ctx) return [];
  return ctx.utils.normalizeBagChecklist(ctx.getState().bagChecklist).newbornTodos;
}

async function saveNewbornTodos(nextTodos, toastMsg) {
  if (!ctx) return;
  const curBag = ctx.utils.normalizeBagChecklist(ctx.getState().bagChecklist);
  await ctx.updateBagChecklist({
    ...curBag,
    newbornTodos: nextTodos,
    newbornTodosInitialized: true
  }, toastMsg);
  updateTodoCardLive();
}

function formatTodoHubStatus(items) {
  const total = items.length;
  const done = items.filter((x) => x.checked).length;
  const left = total - done;
  if (total === 0) return '暫無待辦項目 · 撳此新增辦證或育兒待辦';
  if (left === 0) return '🎉 全部 ' + total + ' 項已辦妥！';
  return '已完成 ' + done + ' / ' + total + ' 項 · 仲有 ' + left + ' 項未辦';
}

function renderTodoDetailBody(items) {
  if (!todoDetailEl || !ctx) return;
  const { el, clearEl, sanitizeText, generateId } = ctx.utils;
  clearEl(todoDetailEl);

  const total = items.length;
  const done = items.filter((x) => x.checked).length;
  const allDone = total > 0 && done === total;

  todoDetailEl.appendChild(el('div', { class: 'amount-header' }, [
    el('strong', { class: 'field-label', text: '✅ 新生兒辦證／待辦清單' }),
    el('div', { class: 'day-header-right' }, [
      el('span', {
        class: 'chart-badge ' + (allDone ? 'badge-diaper' : 'badge-milk'),
        text: '已完成 ' + done + '/' + total
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '收起',
        onClick: () => {
          todoExpanded = false;
          updateTodoCardLive();
        }
      })
    ])
  ]));

  const listWrap = el('div', { class: 'growth-section-list' });
  if (items.length === 0) {
    listWrap.appendChild(el('div', { class: 'empty-state', text: '暫無待辦項目，可於下方新增或按「↺ 還原預設清單」。' }));
  } else {
    items.forEach((item) => {
      const toggleItem = async () => {
        const next = items.map((x) => (x.id === item.id ? { ...x, checked: !x.checked } : x));
        await saveNewbornTodos(next);
      };

      listWrap.appendChild(el('div', { class: 'growth-item-row' + (item.checked ? ' is-done' : '') }, [
        el('div', {
          class: 'growth-item-left bag-item-clickable',
          onClick: toggleItem
        }, [
          el('button', {
            type: 'button',
            class: 'growth-check-btn',
            'aria-label': (item.checked ? '取消已完成：' : '標記已完成：') + item.title,
            text: item.checked ? '✓' : '',
            onClick: (e) => {
              e.stopPropagation();
              toggleItem();
            }
          }),
          el('div', { class: 'growth-item-info' }, [
            el('span', {
              class: 'growth-item-title' + (item.checked ? ' is-checked-title' : ''),
              text: item.title
            }),
            item.note ? el('span', { class: 'growth-item-sub', text: item.note }) : null
          ])
        ]),
        el('div', { class: 'growth-item-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action btn-row-delete',
            'aria-label': '移除待辦：' + item.title,
            text: '移除',
            onClick: async () => {
              const next = items.filter((x) => x.id !== item.id);
              await saveNewbornTodos(next, '已移除「' + item.title + '」');
            }
          })
        ])
      ]));
    });
  }
  todoDetailEl.appendChild(listWrap);

  const addInput = el('input', {
    id: 'more-todo-add-input',
    type: 'text',
    maxlength: '48',
    autocomplete: 'off',
    placeholder: '新增待辦（例：申請公司陪產假、預約出世紙）',
    value: todoDraftTitle,
    onInput: (e) => { todoDraftTitle = e.target.value; }
  });

  todoDetailEl.appendChild(el('form', {
    class: 'hist-search-row',
    onSubmit: async (e) => {
      e.preventDefault();
      const title = sanitizeText(todoDraftTitle, 48);
      if (!title) {
        ctx.toast('請先輸入待辦內容');
        addInput.focus();
        return;
      }
      const next = items.concat([{
        id: generateId('nb'),
        title,
        note: '',
        checked: false,
        isCustom: true
      }]);
      todoDraftTitle = '';
      await saveNewbornTodos(next, '已新增待辦「' + title + '」');
    }
  }, [
    addInput,
    el('button', {
      type: 'submit',
      class: 'btn-mini btn-accent',
      text: '＋ 新增'
    })
  ]));

  todoDetailEl.appendChild(el('div', { class: 'history-summary-row' }, [
    el('span', { class: 'helper-text', text: '同家人自動同步，同媽媽袋清單分開保存。' }),
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '↺ 還原預設清單',
      onClick: async () => {
        const yes = await ctx.openConfirmModal({
          title: '確定還原預設新生兒待辦清單？',
          desc: '會還原為預設 7 項香港新手爸媽辦證清單，並清除現有打剔狀態。',
          okText: '還原預設',
          cancelText: '取消'
        });
        if (yes) {
          todoDraftTitle = '';
          await saveNewbornTodos(ctx.utils.buildDefaultNewbornTodos(), '已還原預設待辦清單');
        }
      }
    })
  ]));
}

function updateTodoCardLive() {
  if (!todoCardEl || !todoSubEl || !todoArrowEl || !todoDetailEl) return;
  const items = getNewbornTodos();
  todoCardEl.className = 'hub-card' + (todoExpanded ? ' is-active' : '');
  todoSubEl.textContent = formatTodoHubStatus(items);
  todoArrowEl.textContent = todoExpanded ? '▾' : '›';
  todoDetailEl.hidden = !todoExpanded;
  if (todoExpanded && (!document.activeElement || document.activeElement.id !== 'more-todo-add-input')) {
    renderTodoDetailBody(items);
  }
}

function render() {
  if (!rootEl || !ctx) return;
  const { el, clearEl } = ctx.utils;
  clearEl(rootEl);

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

  const dpLow = isDiaperLowStockNow();
  dpSubEl = el('small', { text: formatDiaperHubStatus() });
  dpCardEl = el('button', {
    type: 'button',
    class: 'hub-card' + (dpLow ? ' is-warn' : ''),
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

  docSubEl = el('small', { text: '' });
  docArrowEl = el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: doctorExpanded ? '▾' : '›' });
  docCardEl = el('button', {
    type: 'button',
    class: 'hub-card',
    'aria-label': '展開或收起覆診與睇醫生日程',
    onClick: () => {
      doctorExpanded = !doctorExpanded;
      updateDoctorCardLive();
    }
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🩺' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '覆診／睇醫生日程' }),
        docSubEl
      ])
    ]),
    docArrowEl
  ]);
  docDetailEl = el('div', { class: 'card-block', hidden: !doctorExpanded });

  todoSubEl = el('small', { text: '' });
  todoArrowEl = el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: todoExpanded ? '▾' : '›' });
  todoCardEl = el('button', {
    type: 'button',
    class: 'hub-card',
    'aria-label': '展開或收起新生兒待辦清單',
    onClick: () => {
      todoExpanded = !todoExpanded;
      updateTodoCardLive();
    }
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '✅' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '新生兒待辦清單' }),
        todoSubEl
      ])
    ]),
    todoArrowEl
  ]);
  todoDetailEl = el('div', { class: 'card-block', hidden: !todoExpanded });

  const panel = el('section', { class: 'tab-panel' }, [
    el('div', { class: 'card-block' }, [
      el('div', { class: 'amount-header' }, [
        el('strong', { class: 'field-label', text: '🧩 育兒工具大堂' }),
        el('span', { class: 'field-hint', text: '撳到先載入・零拖慢主頁' })
      ]),
      el('div', { class: 'hub-grid' }, [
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
      ])
    ]),

    docDetailEl,
    todoDetailEl,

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
  updateDoctorCardLive();
  updateTodoCardLive();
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
    docArrowEl = null;
    docDetailEl = null;
    todoCardEl = null;
    todoSubEl = null;
    todoArrowEl = null;
    todoDetailEl = null;
    rootEl = null;
  },
  onDataChange() {
    updateDiaperCardLive();
    updateDoctorCardLive();
    updateTodoCardLive();
  }
};
