/* ==========================================================================
   BB成長記錄表 v1.3.1 — modules/mod-bag.js（獨立外掛：出街／去健康院媽媽袋 Checklist）
   1. 內置 3 個香港新手爸媽常用場景：🏥 健康院／覆診 ｜ 🚶 短途出街 ｜ 🌙 全日／過夜
   2. 固定頂部場景切換與即時進度條，只有下方物品清單獨立滾動（打剔零跳頂）
   3. 支援一鍵「🔄 重設今次清單」、自由新增／刪除自訂物品及一鍵還原預設清單
   4. 自動經統一狀態與 Google 雙雲端及全庫備份同步（離線 100% 可用，連網自動同家人對齊）
   ========================================================================== */

let ctx = null;
let rootEl = null;

const local = {
  activeScenario: 'clinic',
  lists: {
    clinic: [],
    outing: [],
    overnight: []
  },
  newItemText: '',
  savedScrollTop: 0
};

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function syncFromAppState() {
  const bag = ctx.utils.normalizeBagChecklist(ctx.getState().bagChecklist);
  local.activeScenario = bag.activeScenario;
  local.lists = {
    clinic: bag.lists.clinic.map((x) => ({ ...x })),
    outing: bag.lists.outing.map((x) => ({ ...x })),
    overnight: bag.lists.overnight.map((x) => ({ ...x }))
  };
}

async function persistBagState(toastMsg) {
  const curBag = ctx.utils.normalizeBagChecklist(ctx.getState().bagChecklist);
  await ctx.updateBagChecklist({
    ...curBag,
    activeScenario: local.activeScenario,
    lists: local.lists
  }, toastMsg);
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

  const scenarios = ctx.utils.BAG_SCENARIOS;
  const curItems = local.lists[local.activeScenario] || [];
  const checkedCount = curItems.filter((it) => it.checked).length;
  const totalCount = curItems.length;
  const allDone = totalCount > 0 && checkedCount === totalCount;
  const scenarioMeta = scenarios.find((s) => s.id === local.activeScenario) || scenarios[0];

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });
  const fixedTop = el('div', { class: 'panel-fixed-top' });
  const scrollBody = el('div', { class: 'panel-scroll-body' });

  // 1. Pinned Top Back Bar
  fixedTop.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '← 返回更多',
      onClick: () => ctx.switchTab('more')
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '🎒 媽媽袋 Checklist' }),
      el('span', { text: '出門前 10 秒核對・離線記低＋家人雲端同步' })
    ])
  ]));

  // 2. Pinned 3-Scenario Tabs
  fixedTop.appendChild(el('div', { class: 'growth-tabs', role: 'tablist', 'aria-label': '選擇外出場景' },
    scenarios.map((sc) => el('button', {
      type: 'button',
      class: 'growth-tab-btn',
      role: 'tab',
      'aria-selected': String(local.activeScenario === sc.id),
      text: sc.label,
      onClick: async () => {
        if (local.activeScenario === sc.id) return;
        local.activeScenario = sc.id;
        await persistBagState();
        render(false);
      }
    }))
  ));

  // 3. Pinned Progress & One-Tap Reset Bar
  fixedTop.appendChild(el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', {
        class: 'field-label',
        text: allDone
          ? ('🎉 ' + scenarioMeta.fullTitle + ' 已執齊！')
          : scenarioMeta.fullTitle
      }),
      el('span', {
        class: 'chart-badge ' + (allDone ? 'badge-diaper' : 'badge-milk'),
        text: '已執 ' + checkedCount + ' / ' + totalCount + ' 件'
      })
    ]),
    el('div', { class: 'history-summary-row' }, [
      el('span', {
        class: 'helper-text',
        text: allDone ? '可以安心出發啦！下次出門前按「重設清單」即可再剔。' : '點選任何項目即可打剔或取消'
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini btn-accent',
        disabled: checkedCount === 0,
        text: '🔄 重設今次清單',
        onClick: async () => {
          local.lists[local.activeScenario] = curItems.map((it) => ({ ...it, checked: false }));
          await persistBagState('🔄 已清空「' + scenarioMeta.label + '」剔號，準備好下次出門！');
          render(true);
        }
      })
    ])
  ]));

  // 4. Scrollable Checklist Items
  const listWrap = el('div', { class: 'growth-section-list' });
  if (curItems.length === 0) {
    listWrap.appendChild(el('div', { class: 'empty-state', text: '此清單暫無物品，可於下方新增自訂物品或按「還原預設清單」。' }));
  } else {
    curItems.forEach((item) => {
      const toggleItem = async () => {
        item.checked = !item.checked;
        await persistBagState();
        render(true);
      };

      listWrap.appendChild(el('div', { class: 'growth-item-row' + (item.checked ? ' is-done' : '') }, [
        el('div', {
          class: 'growth-item-left bag-item-clickable',
          onClick: toggleItem
        }, [
          el('button', {
            type: 'button',
            class: 'growth-check-btn',
            'aria-label': (item.checked ? '取消已執：' : '標記已執：') + item.title,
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
            'aria-label': '移除物品：' + item.title,
            text: '移除',
            onClick: async () => {
              const freshList = local.lists[local.activeScenario] || [];
              local.lists[local.activeScenario] = freshList.filter((x) => x.id !== item.id);
              await persistBagState('已移除「' + item.title + '」');
              render(true);
            }
          })
        ])
      ]));
    });
  }
  scrollBody.appendChild(listWrap);

  // 5. Add Custom Item + Restore Defaults Card
  const addInput = el('input', {
    id: 'bag-add-item-input',
    type: 'text',
    maxlength: '48',
    autocomplete: 'off',
    placeholder: '例：蚊怕水、母乳保溫袋、BB 太陽帽…',
    value: local.newItemText,
    onInput: (e) => { local.newItemText = e.target.value; }
  });

  scrollBody.appendChild(el('form', {
    class: 'card-block',
    onSubmit: async (e) => {
      e.preventDefault();
      const title = ctx.utils.sanitizeText(local.newItemText, 48);
      if (!title) {
        ctx.toast('請先輸入要加入嘅物品名稱');
        addInput.focus();
        return;
      }
      local.lists[local.activeScenario].push({
        id: ctx.utils.generateId('bag'),
        title,
        note: '自訂物品',
        checked: false,
        isCustom: true
      });
      local.newItemText = '';
      await persistBagState('➕ 已加入「' + title + '」');
      render(true);
    }
  }, [
    el('label', { for: 'bag-add-item-input', class: 'field-label', text: '➕ 新增自訂物品至此場景' }),
    el('div', { class: 'sync-row' }, [
      addInput,
      el('button', { type: 'submit', class: 'btn-primary', text: '加入' })
    ]),
    el('button', {
      type: 'button',
      class: 'btn-secondary btn-full',
      text: '↩ 還原「' + scenarioMeta.label + '」預設建議清單',
      onClick: async () => {
        const yes = await ctx.openConfirmModal({
          title: '還原預設清單？',
          desc: '會將「' + scenarioMeta.fullTitle + '」恢復為香港爸媽預設建議項目（其他兩個場景不受影響）。',
          okText: '還原預設',
          cancelText: '取消',
          danger: false
        });
        if (!yes) return;
        local.lists[local.activeScenario] = ctx.utils.buildDefaultBagListFor(local.activeScenario);
        await persistBagState('↩ 已還原預設建議清單');
        render(false);
      }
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
    syncFromAppState();
  },
  mount(container) {
    rootEl = container;
    syncFromAppState();
    render(false);
  },
  unmount() {
    rootEl = null;
  },
  onDataChange(source) {
    if (source === 'sync_merged' || source === 'backup_restored') {
      syncFromAppState();
      render(true);
    }
  }
};
