/* ==========================================================================
   BB成長記錄表 v1.5.7 — modules/mod-newborn-todo.js（獨立子分頁：新生兒辦證／待辦清單）
   由「更多」大堂分頁進入，固定頂部「← 返回更多」與進度條，下方清單獨立滾動
   ========================================================================== */

let ctx = null;
let rootEl = null;
let draftTitle = '';
let savedScrollTop = 0;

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
}

function render(preserveScroll = true) {
  if (!rootEl || !ctx) return;
  const { el, clearEl, sanitizeText, generateId, captureScrollPos } = ctx.utils;
  if (preserveScroll) savedScrollTop = captureScrollPos(rootEl);
  else savedScrollTop = 0;

  clearEl(rootEl);

  const items = getNewbornTodos();
  const total = items.length;
  const done = items.filter((x) => x.checked).length;
  const allDone = total > 0 && done === total;

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });
  const fixedTop = el('div', { class: 'panel-fixed-top' });
  const scrollBody = el('div', { class: 'panel-scroll-body' });

  fixedTop.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '← 返回更多',
      onClick: () => ctx.switchTab('more')
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '✅ 新生兒待辦清單' }),
      el('span', { text: allDone ? ('全部 ' + total + ' 項已辦妥') : '香港新手爸媽辦證及育兒待辦・家人自動同步' })
    ]),
    el('span', {
      class: 'chart-badge ' + (allDone ? 'badge-diaper' : 'badge-milk'),
      text: '已完成 ' + done + '/' + total
    })
  ]));

  const listCard = el('div', { class: 'card-block' });
  const listWrap = el('div', { class: 'growth-section-list' });
  if (items.length === 0) {
    listWrap.appendChild(el('div', { class: 'empty-state', text: '暫無待辦項目，可於下方新增或按「↺ 還原預設清單」。' }));
  } else {
    items.forEach((item) => {
      const toggleItem = async () => {
        const fresh = getNewbornTodos();
        const next = fresh.map((x) => (x.id === item.id ? { ...x, checked: !x.checked } : x));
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
              const fresh = getNewbornTodos();
              const next = fresh.filter((x) => x.id !== item.id);
              await saveNewbornTodos(next, '已移除「' + item.title + '」');
            }
          })
        ])
      ]));
    });
  }
  listCard.appendChild(listWrap);

  const addInput = el('input', {
    id: 'todo-page-add-input',
    type: 'text',
    maxlength: '48',
    autocomplete: 'off',
    placeholder: '新增待辦（例：申請公司陪產假、預約出世紙）',
    value: draftTitle,
    onInput: (e) => { draftTitle = e.target.value; }
  });

  const addCard = el('div', { class: 'card-block' }, [
    el('form', {
      class: 'hist-search-row',
      onSubmit: async (e) => {
        e.preventDefault();
        const title = sanitizeText(draftTitle, 48);
        if (!title) {
          ctx.toast('請先輸入待辦內容');
          addInput.focus();
          return;
        }
        const fresh = getNewbornTodos();
        const next = fresh.concat([{
          id: generateId('nb'),
          title,
          note: '',
          checked: false,
          isCustom: true
        }]);
        draftTitle = '';
        await saveNewbornTodos(next, '已新增待辦「' + title + '」');
      }
    }, [
      addInput,
      el('button', {
        type: 'submit',
        class: 'btn-mini btn-accent',
        text: '＋ 新增'
      })
    ]),
    el('div', { class: 'history-summary-row' }, [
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
            draftTitle = '';
            await saveNewbornTodos(ctx.utils.buildDefaultNewbornTodos(), '已還原預設待辦清單');
          }
        }
      })
    ])
  ]);

  scrollBody.appendChild(listCard);
  scrollBody.appendChild(addCard);
  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);
  if (savedScrollTop > 0) scrollBody.scrollTop = savedScrollTop;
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
    if (!document.activeElement || document.activeElement.id !== 'todo-page-add-input') {
      render(true);
    }
  }
};
