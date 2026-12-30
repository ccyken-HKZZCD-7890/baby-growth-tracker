/* ==========================================================================
   BB成長記錄表 v1.5.7t — modules/mod-quick-settings.js（獨立子分頁：快捷備註與常用設定）
   集中管理：食奶常用奶量快捷掣（最多 6 粒）、泵奶拉桿每格 ml 步進值及各類快捷項目／備註標籤（每類最多 20 粒）
   純本機設定（localStorage），免改雲端 Code.gs
   ========================================================================== */

let ctx = null;
let rootEl = null;
let savedScrollTop = 0;

const local = {
  activeCat: 'feed',
  mlDraft: '',
  tagDraft: ''
};

const BUILTIN_TAG_CATEGORIES = Object.freeze([
  ['feed', '🍼 食奶'],
  ['sleep', '🌙 瞓覺'],
  ['diaper', '🧷 換片'],
  ['health', '🌡 體溫生長'],
  ['more:care:detail', '🩹 日常護理項目'],
  ['more:care', '🩹 日常護理備註'],
  ['more:bath:detail', '🛁 沖涼項目'],
  ['more:bath', '🛁 沖涼備註'],
  ['more:tooth:detail', '🦷 出牙項目'],
  ['more:tooth', '🦷 出牙備註'],
  ['more:pump', '🤱 泵奶備註'],
  ['more:med:detail', '💊 藥名／補充品'],
  ['more:med', '💊 食藥備註'],
  ['more:doctor', '🩺 睇醫生'],
  ['more:solid', '🥣 加固'],
  ['more:vaccine', '💉 打針'],
  ['more:milestone', '🌟 里程碑']
]);

function getAllCategories() {
  const list = BUILTIN_TAG_CATEGORIES.slice();
  const customTypes = (ctx && ctx.getState().customTypes) || [];
  customTypes
    .filter((c) => c && !c.deletedAt && c.id)
    .forEach((c) => {
      list.push(['more:' + c.id, (c.emoji || '⭐') + ' ' + c.label]);
    });
  return list;
}

function render(preserveScroll = true) {
  if (!rootEl || !ctx) return;
  const {
    el,
    clearEl,
    captureScrollPos,
    LIMITS,
    MAX_QUICK_ML_PRESETS,
    getQuickMlPresets,
    saveQuickMlPresets,
    resetQuickMlPresets,
    getQuickNoteTags,
    saveQuickNoteTags,
    resetQuickNoteTags,
    sanitizeText,
    createPumpStepControl
  } = ctx.utils;

  if (preserveScroll) savedScrollTop = captureScrollPos(rootEl);
  else savedScrollTop = 0;

  clearEl(rootEl);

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
      el('strong', { text: '🏷️ 快捷備註與常用設定' }),
      el('span', { text: '本機個人設定（無需改動雲端）' })
    ])
  ]));

  const stack = el('div', { class: 'charts-stack' });

  // Card 1: Quick ML Presets (max 6)
  const mlPresets = getQuickMlPresets();
  const mlAddInput = el('input', {
    id: 'qset-ml-input',
    type: 'text',
    inputmode: 'numeric',
    maxlength: '3',
    placeholder: '輸入 ml（1–500）',
    value: local.mlDraft,
    onInput: (e) => { local.mlDraft = e.target.value; }
  });
  const mlCard = el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '🍼 食奶常用奶量快捷掣（' + mlPresets.length + '/' + MAX_QUICK_ML_PRESETS + '）' }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '↩️ 還原預設',
        onClick: () => {
          resetQuickMlPresets();
          local.mlDraft = '';
          ctx.toast('已還原預設 30 / 60 / 90 / 120 / 180 / 240 ml');
          render(true);
        }
      })
    ]),
    el('div', { class: 'qnote-strip', role: 'group', 'aria-label': '已設定常用奶量' },
      mlPresets.map((ml) => el('button', {
        type: 'button',
        class: 'quick-tag-btn qnote-tag-del',
        'aria-label': '移除 ' + ml + ' ml',
        text: ml + ' ml ×',
        onClick: () => {
          const cur = getQuickMlPresets();
          if (cur.length <= 1) {
            ctx.toast('最少要保留 1 粒快捷奶量');
            return;
          }
          saveQuickMlPresets(cur.filter((x) => x !== ml));
          ctx.toast('已移除 ' + ml + ' ml');
          render(true);
        }
      }))
    ),
    el('form', {
      class: 'qnote-add-row',
      novalidate: 'novalidate',
      onSubmit: (e) => {
        e.preventDefault();
        const n = Number.parseInt(local.mlDraft.replace(/[^\d]/g, ''), 10);
        if (!Number.isFinite(n) || n < LIMITS.minMl || n > LIMITS.maxMl) {
          ctx.toast('請輸入有效奶量（' + LIMITS.minMl + '–' + LIMITS.maxMl + ' ml）');
          return;
        }
        const cur = getQuickMlPresets();
        if (cur.includes(n)) {
          ctx.toast('已經有 ' + n + ' ml 快捷掣');
          return;
        }
        if (cur.length >= MAX_QUICK_ML_PRESETS) {
          ctx.toast('食奶常用奶量最多只可設 ' + MAX_QUICK_ML_PRESETS + ' 粒，請先移除舊項目');
          return;
        }
        saveQuickMlPresets(cur.concat(n));
        local.mlDraft = '';
        ctx.toast('✅ 已新增 ' + n + ' ml（快記＋補錄同步）');
        render(true);
      }
    }, [
      mlAddInput,
      el('button', { type: 'submit', class: 'btn-mini btn-accent', text: '＋ 新增' })
    ]),
    el('p', { class: 'helper-text', text: '快記食奶及補錄食奶共用（最多 ' + MAX_QUICK_ML_PRESETS + ' 粒，太多會自動向下換行）。' })
  ]);
  stack.appendChild(mlCard);

  // Card 2: Pump Milk Slider Step Control
  const pumpCard = el('div', { class: 'card-block' }, [
    el('strong', { class: 'field-label', text: '🤱 泵奶拉桿每格數值' }),
    createPumpStepControl({ toast: ctx.toast }),
    el('p', { class: 'helper-text', text: '控制快記及補錄泵奶拉桿每推一格跳幾多 ml（預設 5 ml，可自訂 1–50）。' })
  ]);
  stack.appendChild(pumpCard);

  // Card 3: Quick Note Tags Manager (max 20 per category, downward wrap)
  const categories = getAllCategories();
  if (!categories.some(([id]) => id === local.activeCat)) {
    local.activeCat = 'feed';
  }
  const activeEntry = categories.find(([id]) => id === local.activeCat) || categories[0];
  const isDetailCat = local.activeCat.endsWith(':detail');
  const cleanCatName = activeEntry[1].replace(/^[^\s]+\s*/, '');
  const tags = getQuickNoteTags(local.activeCat);
  const tagAddInput = el('input', {
    id: 'qset-tag-input',
    type: 'text',
    maxlength: '24',
    autocomplete: 'off',
    placeholder: isDetailCat
      ? ('新增「' + cleanCatName + '」（最多 20 粒）')
      : ('新增「' + cleanCatName + '」常用備註（最多 20 粒）'),
    value: local.tagDraft,
    onInput: (e) => { local.tagDraft = e.target.value; }
  });

  const tagsCard = el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '🏷️ 快捷項目與備註標籤管理（' + tags.length + '/20）' }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '↩️ 還原此類預設',
        onClick: () => {
          resetQuickNoteTags(local.activeCat);
          local.tagDraft = '';
          ctx.toast(isDetailCat ? '已還原呢一類嘅預設快捷項目' : '已還原呢一類嘅預設常用備註');
          render(true);
        }
      })
    ]),
    el('div', { class: 'qset-cat-grid', role: 'group', 'aria-label': '選擇快捷備註分類' },
      categories.map(([catId, label]) => el('button', {
        type: 'button',
        class: 'qset-cat-btn',
        'data-qcat': catId,
        'aria-pressed': String(local.activeCat === catId),
        text: label,
        onClick: () => {
          local.activeCat = catId;
          local.tagDraft = '';
          render(true);
        }
      }))
    ),
    tags.length > 0
      ? el('div', { class: 'qnote-strip', role: 'group', 'aria-label': '目前分類快捷項目或備註' },
          tags.map((tag) => el('button', {
            type: 'button',
            class: 'quick-tag-btn qnote-tag-del',
            'aria-label': (isDetailCat ? '移除快捷項目：' : '移除備註標籤：') + tag,
            text: tag + ' ×',
            onClick: () => {
              const cur = getQuickNoteTags(local.activeCat);
              saveQuickNoteTags(local.activeCat, cur.filter((x) => x !== tag));
              ctx.toast('已移除「' + tag + '」');
              render(true);
            }
          }))
        )
      : el('p', {
          class: 'helper-text',
          text: isDetailCat ? '目前未有快捷項目，可於下方新增。' : '目前未有快捷備註，可於下方新增。'
        }),
    el('form', {
      class: 'qnote-add-row',
      novalidate: 'novalidate',
      onSubmit: (e) => {
        e.preventDefault();
        const clean = sanitizeText(local.tagDraft, 24);
        if (!clean) {
          ctx.toast(isDetailCat ? '請先輸入要新增嘅快捷項目' : '請先輸入要新增嘅備註標籤');
          tagAddInput.focus();
          return;
        }
        const cur = getQuickNoteTags(local.activeCat);
        if (cur.includes(clean)) {
          ctx.toast(isDetailCat ? '呢個快捷項目已經存在啦' : '呢個常用備註已經存在啦');
          return;
        }
        if (cur.length >= 20) {
          ctx.toast(isDetailCat ? '每個分類最多可設 20 個快捷項目' : '每個分類最多可設 20 個常用備註');
          return;
        }
        saveQuickNoteTags(local.activeCat, cur.concat([clean]));
        local.tagDraft = '';
        ctx.toast((isDetailCat ? '已加入快捷項目「' : '已加入常用備註「') + clean + '」');
        render(true);
      }
    }, [
      tagAddInput,
      el('button', { type: 'submit', class: 'btn-mini btn-accent', text: '＋ 新增' })
    ]),
    el('p', { class: 'helper-text', text: '點按上方紅色標籤即可移除。各頁只顯示快捷掣、唔再顯示齒輪，避免單手誤觸。' })
  ]);
  stack.appendChild(tagsCard);

  scrollBody.appendChild(stack);
  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);

  if (preserveScroll && savedScrollTop > 0) {
    scrollBody.scrollTop = savedScrollTop;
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
