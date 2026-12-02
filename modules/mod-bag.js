/* ==========================================================================
   BB成長記錄表 v1.3 — modules/mod-bag.js（獨立外掛：出街／去健康院媽媽袋 Checklist）
   1. 內置 3 個香港新手爸媽常用場景：🏥 健康院／覆診 ｜ 🚶 短途出街 ｜ 🌙 全日／過夜
   2. 固定頂部場景切換與即時進度條，只有下方物品清單獨立滾動（打剔零跳頂）
   3. 支援一鍵「🔄 重設今次清單」、自由新增／刪除自訂物品及一鍵還原預設清單
   4. 資料保存於統一 IndexedDB state store（免改後端 Code.gs、100% 離線可用）
   ========================================================================== */

let ctx = null;
let rootEl = null;

const BAG_STORAGE_KEY = 'mama_bag_checklist_v1';

const SCENARIOS = Object.freeze([
  { id: 'clinic', label: '🏥 健康院', fullTitle: '健康院／覆診 Checklist' },
  { id: 'outing', label: '🚶 短途出街', fullTitle: '短途出街 Checklist' },
  { id: 'overnight', label: '🌙 全日／過夜', fullTitle: '全日／過夜 Checklist' }
]);

const DEFAULT_ITEMS = Object.freeze({
  clinic: [
    { id: 'cl_1', title: '針卡（免疫接種記錄）', note: '必帶・母嬰健康院核對用' },
    { id: 'cl_2', title: '出世紙／父母身份證', note: '登記及核實身分用' },
    { id: 'cl_3', title: '預約紙／母嬰健康院手冊', note: '記錄覆診及生長數據' },
    { id: 'cl_4', title: '尿片（3–4 片）', note: '預留足夠等候時間更換' },
    { id: 'cl_5', title: '濕紙巾＋便攜換片墊', note: '健康院換片室使用' },
    { id: 'cl_6', title: '紗巾／口水肩（2 條）', note: '掃風、抹嘴用' },
    { id: 'cl_7', title: '後備衫一套＋防漏污衫膠袋', note: '防爆屎或嘔奶應急' },
    { id: 'cl_8', title: '奶樽、奶粉格／母乳袋', note: '建議預多一餐份量' },
    { id: 'cl_9', title: '暖水壺（＋凍滾水）', note: '隨時開奶用' },
    { id: 'cl_10', title: '薄外套／包被', note: '診所及健康院冷氣較凍' }
  ],
  outing: [
    { id: 'ou_1', title: '尿片（3–4 片）', note: '約每 2–3 小時換一片' },
    { id: 'ou_2', title: '濕紙巾＋紙巾', note: '日常清潔用' },
    { id: 'ou_3', title: '便攜換片墊', note: '商場育嬰室使用' },
    { id: 'ou_4', title: '紗巾／口水肩（2 條）', note: '抹汗、抹嘴、掃風' },
    { id: 'ou_5', title: '後備衫一套＋膠袋', note: '應急更換衣物' },
    { id: 'ou_6', title: '奶樽、奶粉／母乳袋', note: '外出食奶必備' },
    { id: 'ou_7', title: '暖水壺', note: '開奶用' },
    { id: 'ou_8', title: '安撫奶嘴（連收納盒）', note: '車程及外出安撫用' },
    { id: 'ou_9', title: '酒精搓手液／消毒噴霧', note: '餵奶換片前潔手' }
  ],
  overnight: [
    { id: 'ov_1', title: '尿片（8–10 片）', note: '全日及過夜充足份量' },
    { id: 'ov_2', title: '濕紙巾（大包）＋換片墊', note: '清潔及換片用' },
    { id: 'ov_3', title: '後備衫（2–3 套）＋睡衣／睡袋', note: '日夜更換及保暖' },
    { id: 'ov_4', title: '紗巾／口水肩（4 條）＋污衫袋', note: '備用替換' },
    { id: 'ov_5', title: '奶樽（2–3 個）＋奶粉＋暖水壺', note: '可另備迷你奶樽刷／洗潔精' },
    { id: 'ov_6', title: '沖涼液、潤膚膏＋護臀膏', note: '過夜基本護理' },
    { id: 'ov_7', title: '體溫計＋平安藥（如有）', note: '以備不時之需' },
    { id: 'ov_8', title: '加固食物／米糊＋匙羹圍兜', note: '如已開始加固適用' },
    { id: 'ov_9', title: '安撫奶嘴／慣用安撫公仔', note: '幫 BB 適應新環境入睡' },
    { id: 'ov_10', title: 'BB 車雨罩／蚊怕水／薄被', note: '應對戶外天氣變化' }
  ]
});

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

function buildDefaultListFor(scenarioId) {
  const src = DEFAULT_ITEMS[scenarioId] || [];
  return src.map((it) => ({
    id: it.id,
    title: it.title,
    note: it.note || '',
    checked: false,
    isCustom: false
  }));
}

function normalizeBagLists(raw) {
  const out = { clinic: [], outing: [], overnight: [] };
  const src = raw && typeof raw === 'object' ? raw : {};

  ['clinic', 'outing', 'overnight'].forEach((key) => {
    if (Array.isArray(src[key]) && src[key].length > 0) {
      out[key] = src[key]
        .filter((it) => it && typeof it.title === 'string' && it.title.trim())
        .map((it) => ({
          id: typeof it.id === 'string' && it.id ? it.id : ctx.utils.generateId('bag'),
          title: ctx.utils.sanitizeText(it.title, 48),
          note: ctx.utils.sanitizeText(it.note || '', 60),
          checked: Boolean(it.checked),
          isCustom: Boolean(it.isCustom)
        }));
    } else {
      out[key] = buildDefaultListFor(key);
    }
  });
  return out;
}

async function loadBagState() {
  const saved = await ctx.db.getStateValue(BAG_STORAGE_KEY, null);
  if (saved && typeof saved === 'object') {
    if (['clinic', 'outing', 'overnight'].includes(saved.activeScenario)) {
      local.activeScenario = saved.activeScenario;
    }
    local.lists = normalizeBagLists(saved.lists);
  } else {
    local.lists = normalizeBagLists(null);
  }
}

async function persistBagState() {
  await ctx.db.setStateValue(BAG_STORAGE_KEY, {
    activeScenario: local.activeScenario,
    lists: local.lists,
    updatedAt: Date.now()
  });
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

  const curItems = local.lists[local.activeScenario] || [];
  const checkedCount = curItems.filter((it) => it.checked).length;
  const totalCount = curItems.length;
  const allDone = totalCount > 0 && checkedCount === totalCount;
  const scenarioMeta = SCENARIOS.find((s) => s.id === local.activeScenario) || SCENARIOS[0];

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
      el('span', { text: '出門前 10 秒核對・離線自動記低' })
    ])
  ]));

  // 2. Pinned 3-Scenario Tabs
  fixedTop.appendChild(el('div', { class: 'growth-tabs', role: 'tablist', 'aria-label': '選擇外出場景' },
    SCENARIOS.map((sc) => el('button', {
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
          : (scenarioMeta.fullTitle)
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
          await persistBagState();
          render(true);
          ctx.toast('🔄 已清空「' + scenarioMeta.label + '」剔號，準備好下次出門！');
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
          class: 'growth-item-left',
          style: 'cursor:pointer;',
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
              class: 'growth-item-title',
              style: item.checked ? 'text-decoration:line-through;opacity:0.78;' : '',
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
              local.lists[local.activeScenario] = curItems.filter((x) => x.id !== item.id);
              await persistBagState();
              render(true);
              ctx.toast('已移除「' + item.title + '」');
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
      await persistBagState();
      render(true);
      ctx.toast('➕ 已加入「' + title + '」');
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
        local.lists[local.activeScenario] = buildDefaultListFor(local.activeScenario);
        await persistBagState();
        render(false);
        ctx.toast('↩ 已還原預設建議清單');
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
  async init(sharedCtx) {
    ctx = sharedCtx;
    await loadBagState();
  },
  async mount(container) {
    rootEl = container;
    await loadBagState();
    render(false);
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    // Checklist state is self-contained and unaffected by daily record updates
  }
};