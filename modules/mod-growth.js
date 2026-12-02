/* ==========================================================================
   BB成長記錄表 v1.0 — modules/mod-growth.js（成長檔案獨立模組）
   由快記「更多 → 🌱 打針／加固」直接進入；
   完整包含：
   1. 香港兒童免疫接種計劃（48 小時針後觀察提醒＋自訂針劑＋日期時間）
   2. 衞生署 0–3 歲發展里程碑清單（可記達成日期與備註）
   3. 完整版加固試食與敏感測試（12 種快捷食材、質地份量、7 大致敏原、試食日數、統計摘要）
   所有新增／修改／取消項目均會自動連動至 24H 時間線及過往清單！
   ========================================================================== */

let ctx = null;
let rootEl = null;

const local = {
  subTab: 'vaccine', // 'vaccine' | 'milestone' | 'solid'
  solidFilter: 'all', // 'all' | 'safe' | 'watch' | 'allergy'
  editingId: '',
  solidForm: {
    foodName: '',
    texture: '',
    allergen: '',
    trialDays: 1,
    reaction: 'safe',
    date: '',
    time: '',
    note: ''
  }
};

const FOOD_ALLERGEN_HINTS = Object.freeze({
  '蛋黃': '雞蛋',
  '蛋白': '雞蛋',
  '三文魚': '魚類',
  '豆腐': '大豆',
  '蝦': '甲殼類/蝦蟹'
});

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

function resetSolidForm() {
  const now = Date.now();
  local.solidForm = {
    foodName: '',
    texture: '',
    allergen: '',
    trialDays: 1,
    reaction: 'safe',
    date: ctx.utils.toLocalDateKey(now),
    time: ctx.utils.formatTimeHM(now),
    note: ''
  };
}

function combineDateTimeToMs(dateStr, timeStr, fallbackMs) {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const dp = dateStr.split('-').map(Number);
    if (timeStr && /^\d{2}:\d{2}$/.test(timeStr)) {
      const tp = timeStr.split(':').map(Number);
      const ms = new Date(dp[0], dp[1] - 1, dp[2], tp[0], tp[1], 0, 0).getTime();
      if (Number.isFinite(ms)) return ms;
    }
    const midday = new Date(dp[0], dp[1] - 1, dp[2], 12, 0, 0, 0).getTime();
    if (Number.isFinite(midday)) return midday;
  }
  return fallbackMs;
}

/* ==========================================================================
   Sub-Tab 1: 香港兒童免疫接種計劃
   ========================================================================== */

function renderVaccineTab(panel, growthMap, allGrowth) {
  const alerts48h = ctx.utils.getRecentVaccine48hAlerts(allGrowth, Date.now());
  if (alerts48h.length > 0) {
    const names = alerts48h.map((a) => a.title + '（尚餘約 ' + a.hoursLeft + ' 小時觀察期）').join('；');
    panel.appendChild(el('div', {
      class: 'growth-alert-48h',
      role: 'status',
      text: '🌡️ 針後 48 小時觀察提醒：' + names + '。請留意針口紅腫及體溫，有需要可去「快記 → 體溫生長」記錄。'
    }));
  }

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
      time: saved && !saved.deletedAt ? (saved.time || '') : '',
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
      time: c.time || '',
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
      const dateTimeText = it.done && it.date
        ? ('已接種：' + it.date + (it.time ? ' ' + it.time : ''))
        : it.defaultNote;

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
              const useDate = nextDone ? (it.date || ctx.utils.toLocalDateKey(now)) : '';
              const useTime = nextDone ? (it.time || ctx.utils.formatTimeHM(now)) : '';
              await ctx.saveGrowthItem({
                id: it.id,
                kind: 'vaccine',
                stage: it.stage,
                title: it.title,
                status: nextDone ? 'done' : 'pending',
                done: nextDone,
                date: useDate,
                time: useTime,
                vaccinatedAt: nextDone ? combineDateTimeToMs(useDate, useTime, now) : null,
                isCustom: it.isCustom,
                note: it.note,
                updatedAt: now,
                deletedAt: null
              }, nextDone ? '💉 已記錄接種並同步至時間線及清單' : '已取消接種標記');
            }
          }),
          el('div', { class: 'growth-item-info' }, [
            el('span', { class: 'growth-item-title', text: it.title }),
            el('span', {
              class: 'growth-item-sub',
              text: dateTimeText + (it.note ? ' · ' + it.note : '')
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
        const now = Date.now();
        let editDate = it.date || ctx.utils.toLocalDateKey(now);
        let editTime = it.time || ctx.utils.formatTimeHM(now);
        let editNote = it.note || '';
        card.appendChild(el('form', {
          class: 'card-block',
          onSubmit: async (e) => {
            e.preventDefault();
            const ts = Date.now();
            await ctx.saveGrowthItem({
              id: it.id,
              kind: 'vaccine',
              stage: it.stage,
              title: it.title,
              status: 'done',
              done: true,
              date: editDate,
              time: editTime,
              vaccinatedAt: combineDateTimeToMs(editDate, editTime, ts),
              isCustom: it.isCustom,
              note: editNote,
              updatedAt: ts,
              deletedAt: null
            }, '✅ 已更新疫苗資料並同步時間線與清單');
            local.editingId = '';
          }
        }, [
          el('div', { class: 'modal-grid-datetime' }, [
            el('div', { class: 'form-field' }, [
              el('label', { text: '接種時間（用於時間線顯示）' }),
              el('input', { type: 'time', value: editTime, onChange: (e) => { editTime = e.target.value; } })
            ]),
            el('div', { class: 'form-field' }, [
              el('label', { text: '接種日期' }),
              el('input', { type: 'date', value: editDate, onChange: (e) => { editDate = e.target.value; } })
            ])
          ]),
          el('div', { class: 'form-field' }, [
            el('label', { text: '備註（例：左大腿、針後微燒）' }),
            el('input', { type: 'text', maxlength: '160', value: editNote, onInput: (e) => { editNote = e.target.value; } })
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
                }, '已刪除自訂疫苗（同步從時間線移除）');
                local.editingId = '';
              }
            }) : null,
            el('button', { type: 'submit', class: 'btn-primary', text: '儲存並同步時間線' })
          ])
        ]));
      }
    });

    listWrap.appendChild(card);
  });

  // Add Custom Vaccine Form
  const nowInit = Date.now();
  let newTitle = '';
  let newDate = ctx.utils.toLocalDateKey(nowInit);
  let newTime = ctx.utils.formatTimeHM(nowInit);
  let newNote = '';
  listWrap.appendChild(el('form', {
    class: 'card-block',
    onSubmit: async (e) => {
      e.preventDefault();
      if (!newTitle.trim()) return ctx.toast('請輸入自訂疫苗名稱（例：口服輪狀病毒疫苗）');
      const now = Date.now();
      await ctx.saveGrowthItem({
        id: 'vac_custom_' + ctx.utils.generateId('v').slice(0, 8),
        kind: 'vaccine',
        stage: '自訂／私家針劑',
        title: newTitle.trim(),
        status: 'done',
        done: true,
        date: newDate,
        time: newTime,
        vaccinatedAt: combineDateTimeToMs(newDate, newTime, now),
        isCustom: true,
        note: newNote,
        updatedAt: now,
        deletedAt: null
      }, '💉 已新增自訂疫苗並同步至時間線與過往清單');
      render();
    }
  }, [
    el('span', { class: 'field-label', text: '＋ 新增私家／自費疫苗（例：輪狀病毒、六合一、乙型腦膜炎、流感）' }),
    el('div', { class: 'form-field' }, [
      el('label', { text: '疫苗名稱' }),
      el('input', { type: 'text', maxlength: '60', placeholder: '例：口服輪狀病毒 (第一劑)', onInput: (e) => { newTitle = e.target.value; } })
    ]),
    el('div', { class: 'modal-grid-datetime' }, [
      el('div', { class: 'form-field' }, [
        el('label', { text: '接種時間' }),
        el('input', { type: 'time', value: newTime, onChange: (e) => { newTime = e.target.value; } })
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
    el('button', { type: 'submit', class: 'btn-primary', text: '＋ 新增疫苗並同步至時間線' })
  ]));

  panel.appendChild(listWrap);
}

/* ==========================================================================
   Sub-Tab 2: 衞生署 0–3 歲發展里程碑
   ========================================================================== */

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
      time: saved && !saved.deletedAt ? (saved.time || '') : '',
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
      const isEditing = local.editingId === it.id;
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
                date: nextDone ? (it.date || ctx.utils.toLocalDateKey(now)) : '',
                time: nextDone ? (it.time || ctx.utils.formatTimeHM(now)) : '',
                note: it.note,
                updatedAt: now,
                deletedAt: null
              }, nextDone ? '🌟 恭喜 BB 達成里程碑（已同步至時間線及清單）！' : '已取消達成標記');
            }
          }),
          el('div', { class: 'growth-item-info' }, [
            el('span', { class: 'growth-item-title', text: it.title }),
            el('span', {
              class: 'growth-item-sub',
              text: (it.done && it.date ? ('達成日期：' + it.date + (it.time ? ' ' + it.time : '')) : '參考衞生署 0–3 歲兒童發展指引') + (it.note ? ' · ' + it.note : '')
            })
          ])
        ]),
        el('div', { class: 'growth-item-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action',
            text: isEditing ? '收起' : '日期',
            onClick: () => {
              local.editingId = isEditing ? '' : it.id;
              render();
            }
          })
        ])
      ]));

      if (isEditing) {
        const now = Date.now();
        let mDate = it.date || ctx.utils.toLocalDateKey(now);
        let mTime = it.time || ctx.utils.formatTimeHM(now);
        let mNote = it.note || '';
        card.appendChild(el('form', {
          class: 'card-block',
          onSubmit: async (e) => {
            e.preventDefault();
            await ctx.saveGrowthItem({
              id: it.id,
              kind: 'milestone',
              stage: it.stage,
              title: it.title,
              status: 'done',
              done: true,
              date: mDate,
              time: mTime,
              note: mNote,
              updatedAt: Date.now(),
              deletedAt: null
            }, '🌟 已儲存里程碑日期並同步至時間線與清單');
            local.editingId = '';
          }
        }, [
          el('div', { class: 'modal-grid-datetime' }, [
            el('div', { class: 'form-field' }, [
              el('label', { text: '時間' }),
              el('input', { type: 'time', value: mTime, onChange: (e) => { mTime = e.target.value; } })
            ]),
            el('div', { class: 'form-field' }, [
              el('label', { text: '達成日期' }),
              el('input', { type: 'date', value: mDate, onChange: (e) => { mDate = e.target.value; } })
            ])
          ]),
          el('div', { class: 'form-field' }, [
            el('label', { text: '記錄備註（選填）' }),
            el('input', { type: 'text', maxlength: '160', placeholder: '例：今日喺地墊第一次自己轉身！', value: mNote, onInput: (e) => { mNote = e.target.value; } })
          ]),
          el('div', { class: 'modal-footer' }, [
            el('button', { type: 'submit', class: 'btn-primary', text: '儲存並同步時間線' })
          ])
        ]));
      }
    });

    listWrap.appendChild(card);
  });

  panel.appendChild(listWrap);
}

/* ==========================================================================
   Sub-Tab 3: 完整版加固試食與食物敏感測試（還原 v0.9 全部功能）
   ========================================================================== */

function renderSolidTab(panel, allGrowth) {
  const f = local.solidForm;
  if (!f.date) {
    f.date = ctx.utils.toLocalDateKey(Date.now());
    f.time = ctx.utils.formatTimeHM(Date.now());
  }

  const allActiveSolids = allGrowth.filter((g) => !g.deletedAt && g.kind === 'solid');
  const safeCount = allActiveSolids.filter((s) => s.reaction === 'safe').length;
  const watchCount = allActiveSolids.filter((s) => s.reaction === 'watch').length;
  const allergyCount = allActiveSolids.filter((s) => s.reaction === 'allergy').length;

  // Solid Food Summary Strip
  panel.appendChild(el('div', { class: 'solid-summary-grid', 'aria-label': '加固試食進度摘要' }, [
    el('div', { class: 'stat-item' }, [
      el('span', { class: 'stat-label', text: '已試食材' }),
      el('strong', { class: 'stat-value', text: allActiveSolids.length + ' 種' })
    ]),
    el('div', { class: 'stat-item' }, [
      el('span', { class: 'stat-label', text: '安全無敏' }),
      el('strong', { class: 'stat-value stat-diaper', text: String(safeCount) })
    ]),
    el('div', { class: 'stat-item' }, [
      el('span', { class: 'stat-label', text: '觀察中' }),
      el('strong', { class: 'stat-value stat-milk', text: String(watchCount) })
    ]),
    el('div', { class: 'stat-item' }, [
      el('span', { class: 'stat-label', text: '致敏異常' }),
      el('strong', { class: 'stat-value stat-danger', text: String(allergyCount) })
    ])
  ]));

  // Rich Solid Food Entry Form
  const foodInput = el('input', {
    id: 'solid-food-input',
    type: 'text',
    maxlength: '40',
    autocomplete: 'off',
    placeholder: '點上方常見食材或自行輸入（例：白米糊、蛋黃）',
    value: f.foodName,
    onInput: (e) => { f.foodName = e.target.value; }
  });

  const textureInput = el('input', {
    id: 'solid-texture-input',
    type: 'text',
    maxlength: '30',
    autocomplete: 'off',
    placeholder: '點上方標籤或自填（例：糊狀/蓉狀、2 匙）',
    value: f.texture,
    onInput: (e) => { f.texture = e.target.value; }
  });

  const reactionSelect = el('select', {
    id: 'solid-reaction-select',
    onChange: (e) => { f.reaction = e.target.value; }
  }, [
    el('option', { value: 'safe', text: '✅ 安全無敏' }),
    el('option', { value: 'watch', text: '🕒 觀察中（建議連試 3 日）' }),
    el('option', { value: 'allergy', text: '🚨 敏感異常（紅疹／嘔吐／肚瀉）' })
  ]);
  reactionSelect.value = f.reaction;

  panel.appendChild(el('form', {
    class: 'card-block',
    onSubmit: async (e) => {
      e.preventDefault();
      const name = f.foodName.trim();
      if (!name) return ctx.toast('請輸入或點選試食食材名稱');
      const now = Date.now();
      await ctx.saveGrowthItem({
        id: 'solid_' + ctx.utils.generateId('s').slice(0, 8),
        kind: 'solid',
        title: name,
        foodName: name,
        texture: f.texture.trim(),
        allergen: f.allergen.trim(),
        trialDays: Number(f.trialDays) || 1,
        reaction: f.reaction,
        status: ctx.utils.SOLID_REACTIONS[f.reaction] || '安全無敏',
        date: f.date || ctx.utils.toLocalDateKey(now),
        time: f.time || ctx.utils.formatTimeHM(now),
        note: f.note.trim(),
        updatedAt: now,
        deletedAt: null
      }, '🥣 已記錄加固試食「' + name + '」並同步至時間線及清單');
      resetSolidForm();
      render();
    }
  }, [
    el('span', { class: 'field-label', text: '🥣 新增加固試食／食物敏感測試' }),

    // 1. Food Presets (12 items)
    el('div', { class: 'sub-block-stack' }, [
      el('span', { class: 'helper-text', text: '常見初期食材（一撳填入，自動提示常見致敏原）：' }),
      el('div', { class: 'preset-chips', role: 'group', 'aria-label': '常見加固食材快捷鍵' },
        ctx.utils.SOLID_FOOD_PRESETS.map((preset) => el('button', {
          type: 'button',
          class: 'preset-chip',
          'aria-pressed': String(f.foodName === preset),
          text: preset,
          onClick: () => {
            f.foodName = preset;
            if (FOOD_ALLERGEN_HINTS[preset]) {
              f.allergen = FOOD_ALLERGEN_HINTS[preset];
            }
            render();
          }
        }))
      )
    ]),

    el('div', { class: 'form-field' }, [
      el('label', { for: 'solid-food-input', text: '食材名稱' }),
      foodInput
    ]),

    // 2. Texture & Portion Chips
    el('div', { class: 'sub-block-stack' }, [
      el('span', { class: 'helper-text', text: '質地與份量（可多選組合）：' }),
      el('div', { class: 'preset-chips', role: 'group', 'aria-label': '質地與份量標籤' },
        ctx.utils.SOLID_TEXTURES.map((tx) => {
          const active = f.texture.includes(tx);
          return el('button', {
            type: 'button',
            class: 'preset-chip',
            'aria-pressed': String(active),
            text: tx,
            onClick: () => {
              const parts = f.texture ? f.texture.split('・').map((x) => x.trim()).filter(Boolean) : [];
              const idx = parts.indexOf(tx);
              if (idx >= 0) parts.splice(idx, 1);
              else parts.push(tx);
              f.texture = parts.join('・').slice(0, 30);
              render();
            }
          });
        })
      ),
      el('div', { class: 'form-field' }, [
        el('label', { for: 'solid-texture-input', text: '質地／份量（選填）' }),
        textureInput
      ])
    ]),

    // 3. Common Allergen Chips
    el('div', { class: 'sub-block-stack' }, [
      el('span', { class: 'helper-text', text: '主要致敏原標記（選填，方便覆診對照）：' }),
      el('div', { class: 'preset-chips', role: 'group', 'aria-label': '常見食物致敏原' },
        ctx.utils.SOLID_ALLERGENS.map((al) => el('button', {
          type: 'button',
          class: 'preset-chip chip-allergen',
          'aria-pressed': String(f.allergen === al),
          text: al,
          onClick: () => {
            f.allergen = f.allergen === al ? '' : al;
            render();
          }
        }))
      )
    ]),

    // 4. Trial Days & Reaction
    el('div', { class: 'modal-grid-2' }, [
      el('div', { class: 'form-field' }, [
        el('label', { text: '試食第幾日（3 日敏感測試）' }),
        el('div', { class: 'trial-day-row', role: 'group', 'aria-label': '試食日數' }, [
          [1, '第1日'],
          [2, '第2日'],
          [3, '第3日'],
          [4, '3日+']
        ].map(([dNum, lbl]) => el('button', {
          type: 'button',
          class: 'preset-chip',
          'aria-pressed': String(f.trialDays === dNum),
          text: lbl,
          onClick: () => { f.trialDays = dNum; render(); }
        })))
      ]),
      el('div', { class: 'form-field' }, [
        el('label', { for: 'solid-reaction-select', text: 'BB 反應狀態' }),
        reactionSelect
      ])
    ]),

    // 5. Time & Date (for exact 24H Timeline placement)
    el('div', { class: 'modal-grid-datetime' }, [
      el('div', { class: 'form-field' }, [
        el('label', { for: 'solid-time-input', text: '試食時間（同步至 24H 時間線）' }),
        el('input', {
          id: 'solid-time-input',
          type: 'time',
          value: f.time,
          onChange: (e) => { f.time = e.target.value; }
        })
      ]),
      el('div', { class: 'form-field' }, [
        el('label', { for: 'solid-date-input', text: '試食日期' }),
        el('input', {
          id: 'solid-date-input',
          type: 'date',
          value: f.date,
          onChange: (e) => { f.date = e.target.value; }
        })
      ])
    ]),

    // 6. Notes
    el('div', { class: 'form-field' }, [
      el('label', { for: 'solid-note-input', text: '反應／喜好備註（選填）' }),
      el('input', {
        id: 'solid-note-input',
        type: 'text',
        maxlength: '160',
        autocomplete: 'off',
        placeholder: '例：好鍾意食、食完冇出紅點、便便正常…',
        value: f.note,
        onInput: (e) => { f.note = e.target.value; }
      })
    ]),

    el('button', { type: 'submit', class: 'btn-primary-save btn-theme-sleep-stop', text: '✅ 儲存試食並同步至時間線與清單' })
  ]));

  // Filter pills
  panel.appendChild(el('div', { class: 'solid-filter-row', role: 'group', 'aria-label': '篩選試食反應' }, [
    ['all', '全部 (' + allActiveSolids.length + ')'],
    ['safe', '✅ 安全 (' + safeCount + ')'],
    ['watch', '🕒 觀察 (' + watchCount + ')'],
    ['allergy', '🚨 致敏 (' + allergyCount + ')']
  ].map(([k, lbl]) => el('button', {
    type: 'button',
    class: 'solid-filter-pill',
    'aria-pressed': String(local.solidFilter === k),
    text: lbl,
    onClick: () => { local.solidFilter = k; render(); }
  }))));

  const solids = allActiveSolids
    .filter((g) => local.solidFilter === 'all' || g.reaction === local.solidFilter)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const listWrap = el('div', { class: 'growth-section-list' });
  if (solids.length === 0) {
    listWrap.appendChild(el('div', { class: 'empty-state', text: '此篩選暫未有加固試食記錄。' }));
  } else {
    solids.forEach((s) => {
      const nextMap = { safe: 'watch', watch: 'allergy', allergy: 'safe' };
      const rowCls = 'growth-item-row' + (s.reaction === 'allergy' ? ' is-allergy' : (s.reaction === 'safe' ? ' is-done' : ''));
      const dayBadge = s.trialDays >= 4 ? '3日+穩定' : ('第' + (s.trialDays || 1) + '日');

      const tagsRow = el('div', { class: 'growth-tags-row' }, [
        el('span', { class: 'record-badge', text: dayBadge }),
        s.texture ? el('span', { class: 'record-badge', text: s.texture }) : null,
        s.allergen ? el('span', { class: 'record-badge badge-allergen', text: '⚠️ ' + s.allergen }) : null
      ]);

      listWrap.appendChild(el('div', { class: rowCls }, [
        el('div', { class: 'growth-item-left' }, [
          el('div', { class: 'growth-item-info' }, [
            el('span', { class: 'growth-item-title', text: (s.foodName || s.title) + ' — ' + (ctx.utils.SOLID_REACTIONS[s.reaction] || '安全無敏') }),
            tagsRow,
            el('span', {
              class: 'growth-item-sub',
              text: [s.date, s.time].filter(Boolean).join(' ') + (s.note ? ' · ' + s.note : '')
            })
          ])
        ]),
        el('div', { class: 'growth-item-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action',
            'aria-label': '增加試食日數',
            text: '+1日',
            onClick: async () => {
              const nextDay = Math.min(14, (Number(s.trialDays) || 1) + 1);
              await ctx.saveGrowthItem({
                ...s,
                trialDays: nextDay,
                updatedAt: Date.now()
              }, '已更新試食至第 ' + nextDay + ' 日');
            }
          }),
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
              const yes = await ctx.openConfirmModal({
                title: '刪除此試食記錄？',
                desc: '刪除「' + (s.foodName || s.title) + '」將會同步從 24H 時間線及過往清單移除。',
                okText: '刪除',
                cancelText: '保留'
              });
              if (yes) {
                await ctx.saveGrowthItem({ ...s, deletedAt: Date.now(), updatedAt: Date.now() }, '已刪除試食記錄');
              }
            }
          })
        ])
      ]));
    });
  }
  panel.appendChild(listWrap);
}

/* ==========================================================================
   Main Module Render & Lifecycle
   ========================================================================== */

function render() {
  if (!rootEl || !ctx) return;
  clear(rootEl);

  const { growth } = ctx.getState();
  const growthMap = indexGrowthById(growth);
  const panel = el('section', { class: 'tab-panel' });

  // Top Back Bar (since Growth is entered directly from Record -> More -> 打針／加固)
  panel.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '← 返回快記',
      onClick: () => ctx.switchTab('record', { mode: 'more' })
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '🌱 成長檔案' }),
      el('span', { text: '自動連動時間線及過往清單' })
    ])
  ]));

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
    resetSolidForm();
  },
  mount(container, opts = {}) {
    rootEl = container;
    if (opts && opts.subTab && ['vaccine', 'milestone', 'solid'].includes(opts.subTab)) {
      local.subTab = opts.subTab;
    }
    if (!local.solidForm.date) resetSolidForm();
    render();
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    render();
  }
};