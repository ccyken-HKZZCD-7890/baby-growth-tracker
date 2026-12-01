/* ==========================================================================
   BB成長記錄表 v1.0 — modules/mod-growth.js（分頁 5：成長檔案獨立模組）
   原獨立 growth.html 無縫融入為第 5 個常駐分頁；全程存於統一 IndexedDB growth store，
   並透過原有 Google Sheets `Growth` 分頁多人自動同步
   ========================================================================== */

let ctx = null;
let rootEl = null;

const local = {
  subTab: 'vaccine', // 'vaccine' | 'milestone' | 'solid'
  solidFilter: 'all', // 'all' | 'safe' | 'watch' | 'allergy'
  editingId: ''
};

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function indexGrowthById(items) {
  const map = new Map();
  (Array.isArray(items) ? items : []).forEach((it) => {
    if (it && it.id) map.set(it.id, it);
  });
  return map;
}

function renderVaccineTab(panel, growthMap, allGrowth) {
  // 48-hour post-vaccine observation banner
  const alerts48h = ctx.utils.getRecentVaccine48hAlerts(allGrowth, Date.now());
  if (alerts48h.length > 0) {
    const names = alerts48h.map((a) => a.title + '（尚餘約 ' + a.hoursLeft + ' 小時觀察期）').join('；');
    panel.appendChild(el('div', {
      class: 'growth-alert-48h',
      role: 'status',
      text: '🌡️ 針後 48 小時觀察提醒：' + names + '。請留意針口紅腫及體溫，有需要可去「快記 → 體溫生長」記錄。'
    }));
  }

  // Group HK schedule + custom vaccines by stage
  const customVacs = allGrowth.filter((g) => !g.deletedAt && g.kind === 'vaccine' && g.isCustom);
  const stageMap = new Map();

  ctx.utils.HK_VACCINE_SCHEDULE.forEach((preset) => {
    if (!stageMap.has(preset.stage)) stageMap.set(preset.stage, []);
    const saved = growthMap.get(preset.id);
    stageMap.get(preset.stage).push({
      id: preset.id,
      stage: preset.stage,
      title: preset.title,
      defaultNote: preset.note,
      done: Boolean(saved && saved.done && !saved.deletedAt),
      date: saved && !saved.deletedAt ? (saved.date || '') : '',
      note: saved && !saved.deletedAt ? (saved.note || '') : '',
      isCustom: false
    });
  });

  if (customVacs.length > 0) {
    stageMap.set('自訂／私家針劑', customVacs.map((c) => ({
      id: c.id,
      stage: c.stage || '自訂／私家針劑',
      title: c.title,
      defaultNote: '自費／自訂疫苗',
      done: Boolean(c.done),
      date: c.date || '',
      note: c.note || '',
      isCustom: true
    })));
  }

  const listWrap = el('div', { class: 'growth-section-list' });

  stageMap.forEach((items, stageName) => {
    const doneCount = items.filter((x) => x.done).length;
    const card = el('div', { class: 'growth-stage-card' }, [
      el('div', { class: 'growth-stage-head' }, [
        el('h3', { text: '💉 ' + stageName }),
        el('span', {
          class: 'growth-stage-badge' + (doneCount === items.length && items.length > 0 ? ' done' : ''),
          text: doneCount + ' / ' + items.length
        })
      ])
    ]);

    items.forEach((it) => {
      const isEditing = local.editingId === it.id;
      const row = el('div', { class: 'growth-item-row' + (it.done ? ' is-done' : '') }, [
        el('div', { class: 'growth-item-left' }, [
          el('button', {
            type: 'button',
            class: 'growth-check-btn',
            'aria-label': (it.done ? '取消已接種：' : '標記已接種：') + it.title,
            text: it.done ? '✓' : '',
            onClick: async () => {
              const now = Date.now();
              const nextDone = !it.done;
              await ctx.saveGrowthItem({
                id: it.id,
                kind: 'vaccine',
                stage: it.stage,
                title: it.title,
                status: nextDone ? 'done' : 'pending',
                done: nextDone,
                date: nextDone ? (it.date || ctx.utils.toLocalDateKey(now)) : '',
                vaccinatedAt: nextDone ? now : null,
                isCustom: it.isCustom,
                note: it.note,
                updatedAt: now,
                deletedAt: null
              }, nextDone ? '💉 已記錄接種：' + it.title : '已取消接種標記');
            }
          }),
          el('div', { class: 'growth-item-info' }, [
            el('span', { class: 'growth-item-title', text: it.title }),
            el('span', {
              class: 'growth-item-sub',
              text: (it.done && it.date ? '已接種：' + it.date : it.defaultNote) + (it.note ? ' · ' + it.note : '')
            })
          ])
        ]),
        el('div', { class: 'growth-item-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action',
            text: isEditing ? '收起' : '詳情',
            onClick: () => {
              local.editingId = isEditing ? '' : it.id;
              render();
            }
          })
        ])
      ]);
      card.appendChild(row);

      if (isEditing) {
        let editDate = it.date || ctx.utils.toLocalDateKey(Date.now());
        let editNote = it.note || '';
        card.appendChild(el('form', {
          class: 'card-block',
          onSubmit: async (e) => {
            e.preventDefault();
            const now = Date.now();
            const parsed = ctx.utils.parseLocalDateKey(editDate);
            await ctx.saveGrowthItem({
              id: it.id,
              kind: 'vaccine',
              stage: it.stage,
              title: it.title,
              status: 'done',
              done: true,
              date: editDate,
              vaccinatedAt: parsed ? parsed.getTime() : now,
              isCustom: it.isCustom,
              note: editNote,
              updatedAt: now,
              deletedAt: null
            }, '✅ 已更新疫苗接種資料');
            local.editingId = '';
          }
        }, [
          el('div', { class: 'modal-grid-2' }, [
            el('div', { class: 'form-field' }, [
              el('label', { text: '接種日期' }),
              el('input', { type: 'date', value: editDate, onChange: (e) => { editDate = e.target.value; } })
            ]),
            el('div', { class: 'form-field' }, [
              el('label', { text: '備註（例：左大腿、微燒）' }),
              el('input', { type: 'text', maxlength: '160', value: editNote, onInput: (e) => { editNote = e.target.value; } })
            ])
          ]),
          el('div', { class: 'modal-footer' }, [
            it.isCustom ? el('button', {
              type: 'button',
              class: 'btn-danger',
              text: '刪除此自訂針',
              onClick: async () => {
                await ctx.saveGrowthItem({
                  id: it.id,
                  kind: 'vaccine',
                  stage: it.stage,
                  title: it.title,
                  isCustom: true,
                  updatedAt: Date.now(),
                  deletedAt: Date.now()
                }, '已刪除自訂疫苗');
                local.editingId = '';
              }
            }) : null,
            el('button', { type: 'submit', class: 'btn-primary', text: '儲存日期與備註' })
          ])
        ]));
      }
    });

    listWrap.appendChild(card);
  });

  // Add Custom Vaccine Form (e.g. Rotavirus / Meningococcal B / Flu)
  let newTitle = '';
  let newDate = ctx.utils.toLocalDateKey(Date.now());
  let newNote = '';
  listWrap.appendChild(el('form', {
    class: 'card-block',
    onSubmit: async (e) => {
      e.preventDefault();
      if (!newTitle.trim()) return ctx.toast('請輸入自訂疫苗名稱（例：口服輪狀病毒疫苗）');
      const now = Date.now();
      const parsed = ctx.utils.parseLocalDateKey(newDate);
      await ctx.saveGrowthItem({
        id: 'vac_custom_' + ctx.utils.generateId('v').slice(0, 8),
        kind: 'vaccine',
        stage: '自訂／私家針劑',
        title: newTitle.trim(),
        status: 'done',
        done: true,
        date: newDate,
        vaccinatedAt: parsed ? parsed.getTime() : now,
        isCustom: true,
        note: newNote,
        updatedAt: now,
        deletedAt: null
      }, '💉 已新增自訂疫苗記錄');
      render();
    }
  }, [
    el('span', { class: 'field-label', text: '＋ 新增私家／自費疫苗（例：輪狀病毒、六合一、乙型腦膜炎、流感）' }),
    el('div', { class: 'modal-grid-2' }, [
      el('div', { class: 'form-field' }, [
        el('label', { text: '疫苗名稱' }),
        el('input', { type: 'text', maxlength: '60', placeholder: '例：口服輪狀病毒 (第一劑)', onInput: (e) => { newTitle = e.target.value; } })
      ]),
      el('div', { class: 'form-field' }, [
        el('label', { text: '接種日期' }),
        el('input', { type: 'date', value: newDate, onChange: (e) => { newDate = e.target.value; } })
      ])
    ]),
    el('div', { class: 'form-field' }, [
      el('label', { text: '備註（診所／針口反應，選填）' }),
      el('input', { type: 'text', maxlength: '120', placeholder: '選填', onInput: (e) => { newNote = e.target.value; } })
    ]),
    el('button', { type: 'submit', class: 'btn-primary', text: '＋ 新增並同步至 Growth 分頁' })
  ]));

  panel.appendChild(listWrap);
}

function renderMilestoneTab(panel, growthMap) {
  const stageMap = new Map();
  ctx.utils.HK_MILESTONES_PRESETS.forEach((m) => {
    if (!stageMap.has(m.stage)) stageMap.set(m.stage, []);
    const saved = growthMap.get(m.id);
    stageMap.get(m.stage).push({
      id: m.id,
      stage: m.stage,
      title: m.title,
      done: Boolean(saved && saved.done && !saved.deletedAt),
      date: saved && !saved.deletedAt ? (saved.date || '') : '',
      note: saved && !saved.deletedAt ? (saved.note || '') : ''
    });
  });

  const listWrap = el('div', { class: 'growth-section-list' });
  stageMap.forEach((items, stageName) => {
    const doneCount = items.filter((x) => x.done).length;
    const card = el('div', { class: 'growth-stage-card' }, [
      el('div', { class: 'growth-stage-head' }, [
        el('h3', { text: '🌟 ' + stageName + ' 發展里程碑' }),
        el('span', {
          class: 'growth-stage-badge' + (doneCount === items.length ? ' done' : ''),
          text: doneCount + ' / ' + items.length
        })
      ])
    ]);

    items.forEach((it) => {
      card.appendChild(el('div', { class: 'growth-item-row' + (it.done ? ' is-done' : '') }, [
        el('div', { class: 'growth-item-left' }, [
          el('button', {
            type: 'button',
            class: 'growth-check-btn',
            'aria-label': (it.done ? '取消達成：' : '標記達成：') + it.title,
            text: it.done ? '✓' : '',
            onClick: async () => {
              const now = Date.now();
              const nextDone = !it.done;
              await ctx.saveGrowthItem({
                id: it.id,
                kind: 'milestone',
                stage: it.stage,
                title: it.title,
                status: nextDone ? 'done' : 'pending',
                done: nextDone,
                date: nextDone ? ctx.utils.toLocalDateKey(now) : '',
                note: it.note,
                updatedAt: now,
                deletedAt: null
              }, nextDone ? '🌟 恭喜 BB 達成里程碑！' : '已取消達成標記');
            }
          }),
          el('div', { class: 'growth-item-info' }, [
            el('span', { class: 'growth-item-title', text: it.title }),
            el('span', {
              class: 'growth-item-sub',
              text: it.done && it.date ? ('達成日期：' + it.date) : '參考衞生署 0–3 歲兒童發展指引'
            })
          ])
        ])
      ]));
    });

    listWrap.appendChild(card);
  });

  panel.appendChild(listWrap);
}

function renderSolidTab(panel, allGrowth) {
  let foodName = '';
  let reaction = 'safe';
  let dateVal = ctx.utils.toLocalDateKey(Date.now());
  let noteVal = '';

  // Add solid food form
  const reactionSelect = el('select', {
    onChange: (e) => { reaction = e.target.value; }
  }, [
    el('option', { value: 'safe', text: '✅ 安全無敏' }),
    el('option', { value: 'watch', text: '🕒 觀察中（試食 3 日）' }),
    el('option', { value: 'allergy', text: '🚨 敏感異常（紅疹/嘔吐/肚瀉）' })
  ]);

  panel.appendChild(el('form', {
    class: 'card-block',
    onSubmit: async (e) => {
      e.preventDefault();
      if (!foodName.trim()) return ctx.toast('請輸入試食食材名稱（例：白米糊、蛋黃）');
      const now = Date.now();
      await ctx.saveGrowthItem({
        id: 'solid_' + ctx.utils.generateId('s').slice(0, 8),
        kind: 'solid',
        title: foodName.trim(),
        foodName: foodName.trim(),
        reaction,
        status: ctx.utils.SOLID_REACTIONS[reaction] || '安全無敏',
        date: dateVal,
        note: noteVal,
        updatedAt: now,
        deletedAt: null
      }, '🥣 已記錄加固試食：' + foodName.trim());
      render();
    }
  }, [
    el('span', { class: 'field-label', text: '🥣 新增加固試食／食物敏感測試' }),
    el('div', { class: 'modal-grid-2' }, [
      el('div', { class: 'form-field' }, [
        el('label', { text: '食材名稱' }),
        el('input', { type: 'text', maxlength: '40', placeholder: '例：白米糊、南瓜、蛋黃', onInput: (e) => { foodName = e.target.value; } })
      ]),
      el('div', { class: 'form-field' }, [
        el('label', { text: '反應狀態' }),
        reactionSelect
      ])
    ]),
    el('div', { class: 'modal-grid-2' }, [
      el('div', { class: 'form-field' }, [
        el('label', { text: '試食日期' }),
        el('input', { type: 'date', value: dateVal, onChange: (e) => { dateVal = e.target.value; } })
      ]),
      el('div', { class: 'form-field' }, [
        el('label', { text: '反應／份量備註（選填）' }),
        el('input', { type: 'text', maxlength: '120', placeholder: '例：食咗 2 匙、鍾意食', onInput: (e) => { noteVal = e.target.value; } })
      ])
    ]),
    el('button', { type: 'submit', class: 'btn-primary', text: '＋ 新增試食記錄' })
  ]));

  // Filter pills
  panel.appendChild(el('div', { class: 'solid-filter-row', role: 'group', 'aria-label': '篩選試食反應' }, [
    ['all', '全部'],
    ['safe', '✅ 安全'],
    ['watch', '🕒 觀察'],
    ['allergy', '🚨 致敏']
  ].map(([k, lbl]) => el('button', {
    type: 'button',
    class: 'solid-filter-pill',
    'aria-pressed': String(local.solidFilter === k),
    text: lbl,
    onClick: () => { local.solidFilter = k; render(); }
  }))));

  const solids = allGrowth
    .filter((g) => !g.deletedAt && g.kind === 'solid')
    .filter((g) => local.solidFilter === 'all' || g.reaction === local.solidFilter)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const listWrap = el('div', { class: 'growth-section-list' });
  if (solids.length === 0) {
    listWrap.appendChild(el('div', { class: 'empty-state', text: '此篩選暫未有加固試食記錄。' }));
  } else {
    solids.forEach((s) => {
      const nextMap = { safe: 'watch', watch: 'allergy', allergy: 'safe' };
      const rowCls = 'growth-item-row' + (s.reaction === 'allergy' ? ' is-allergy' : (s.reaction === 'safe' ? ' is-done' : ''));
      listWrap.appendChild(el('div', { class: rowCls }, [
        el('div', { class: 'growth-item-left' }, [
          el('div', { class: 'growth-item-info' }, [
            el('span', { class: 'growth-item-title', text: (s.foodName || s.title) + ' — ' + (ctx.utils.SOLID_REACTIONS[s.reaction] || '安全無敏') }),
            el('span', { class: 'growth-item-sub', text: (s.date || '') + (s.note ? ' · ' + s.note : '') })
          ])
        ]),
        el('div', { class: 'growth-item-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action',
            text: '轉狀態',
            onClick: async () => {
              const nextR = nextMap[s.reaction] || 'safe';
              await ctx.saveGrowthItem({
                ...s,
                reaction: nextR,
                status: ctx.utils.SOLID_REACTIONS[nextR],
                updatedAt: Date.now()
              }, '已更新狀態：' + ctx.utils.SOLID_REACTIONS[nextR]);
            }
          }),
          el('button', {
            type: 'button',
            class: 'btn-row-action btn-row-delete',
            text: '刪除',
            onClick: async () => {
              await ctx.saveGrowthItem({ ...s, deletedAt: Date.now(), updatedAt: Date.now() }, '已刪除試食記錄');
            }
          })
        ])
      ]));
    });
  }
  panel.appendChild(listWrap);
}

function render() {
  if (!rootEl || !ctx) return;
  clear(rootEl);

  const { growth } = ctx.getState();
  const growthMap = indexGrowthById(growth);
  const panel = el('section', { class: 'tab-panel' });

  // Sub-tabs
  panel.appendChild(el('div', { class: 'growth-tabs', role: 'tablist', 'aria-label': '成長檔案分類' }, [
    ['vaccine', '💉 香港疫苗'],
    ['milestone', '🌟 發展里程碑'],
    ['solid', '🥣 加固試食']
  ].map(([k, lbl]) => el('button', {
    type: 'button',
    class: 'growth-tab-btn',
    role: 'tab',
    'aria-selected': String(local.subTab === k),
    text: lbl,
    onClick: () => { local.subTab = k; local.editingId = ''; render(); }
  }))));

  if (local.subTab === 'vaccine') renderVaccineTab(panel, growthMap, growth);
  else if (local.subTab === 'milestone') renderMilestoneTab(panel, growthMap);
  else renderSolidTab(panel, growth);

  rootEl.appendChild(panel);
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  mount(container) {
    rootEl = container;
    render();
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    render();
  }
};