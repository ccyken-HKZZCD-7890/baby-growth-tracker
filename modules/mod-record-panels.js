/* ==========================================================================
   BB成長記錄表 v1.5.3 — modules/mod-record-panels.js（日常快記次要面板懶加載模組）
   由 modules/mod-record.js 拆出：換片、體溫生長、更多記錄面板（延後載入加速首屏）
   ========================================================================== */

const MORE_DRAFT_STORAGE_KEY = 'bb_more_drafts_v1';

export function createSecondaryRecordPanels({ getCtx, local, el, render }) {
  let moreDraftLoaded = false;
  let draftWriteTimer = null;

  function readAllMoreDrafts() {
    if (!local.moreDrafts || typeof local.moreDrafts !== 'object') {
      local.moreDrafts = {};
    }
    if (!moreDraftLoaded) {
      moreDraftLoaded = true;
      try {
        const raw = window.localStorage.getItem(MORE_DRAFT_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            local.moreDrafts = { ...parsed, ...local.moreDrafts };
          }
        }
      } catch (_) {}
    }
    return local.moreDrafts;
  }

  function flushMoreDrafts() {
    if (draftWriteTimer) {
      clearTimeout(draftWriteTimer);
      draftWriteTimer = null;
    }
    try {
      window.localStorage.setItem(MORE_DRAFT_STORAGE_KEY, JSON.stringify(readAllMoreDrafts()));
    } catch (_) {}
  }

  function loadMoreDraft(subId) {
    const all = readAllMoreDrafts();
    const d = all[subId];
    return d && typeof d === 'object'
      ? {
          detail: typeof d.detail === 'string' ? d.detail : '',
          note: typeof d.note === 'string' ? d.note : '',
          leftMl: typeof d.leftMl === 'string' ? d.leftMl : '',
          rightMl: typeof d.rightMl === 'string' ? d.rightMl : '',
          pumpSide: (d.pumpSide === 'left' || d.pumpSide === 'right' || d.pumpSide === 'both') ? d.pumpSide : 'both',
          pumpMin: typeof d.pumpMin === 'string' ? d.pumpMin : ''
        }
      : { detail: '', note: '', leftMl: '', rightMl: '', pumpSide: 'both', pumpMin: '' };
  }

  function saveMoreDraft(subId, patch) {
    const all = readAllMoreDrafts();
    const prev = all[subId] && typeof all[subId] === 'object'
      ? all[subId]
      : { detail: '', note: '', leftMl: '', rightMl: '', pumpSide: 'both', pumpMin: '' };
    all[subId] = { ...prev, ...patch };
    if (draftWriteTimer) clearTimeout(draftWriteTimer);
    draftWriteTimer = setTimeout(flushMoreDrafts, 200);
  }

  function clearMoreDraft(subId) {
    const all = readAllMoreDrafts();
    delete all[subId];
    flushMoreDrafts();
  }
  function renderDiaperPanel() {
    const ctx = getCtx();
    const errEl = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const hasUrine = local.diaperType === 'wet' || local.diaperType === 'both';
    const hasPoop = local.diaperType === 'dirty' || local.diaperType === 'both';

    const photoInput = el('input', {
      id: 'input-diaper-photo',
      type: 'file',
      accept: 'image/*',
      class: 'sr-only',
      onChange: async (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        local.isCompressingPhoto = true;
        render();
        try {
          const comp = await ctx.photo.compressImageFile(f);
          local.pendingPhotoCompressed = comp;
          local.pendingPhotoThumbUrl = comp.dataUrl;
          ctx.toast('📷 已壓縮相片，儲存後會自動同步至 Google Drive');
        } catch (err) {
          ctx.toast('⚠️ ' + (err && err.message ? err.message : '處理相片失敗'));
        } finally {
          local.isCompressingPhoto = false;
          render();
        }
      }
    });

    const saveDiaperBtn = el('button', {
      type: 'submit',
      class: 'btn-primary-save btn-theme-diaper',
      disabled: Boolean(local.isCompressingPhoto || local.isSavingDiaper),
      text: local.isCompressingPhoto
        ? '⏳ 正在壓縮相片…'
        : (local.isSavingDiaper ? '⏳ 正在儲存…' : '✅ 即時記錄換片')
    });

    return el('form', {
      class: 'record-form',
      novalidate: 'novalidate',
      onSubmit: async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        if (local.isCompressingPhoto) {
          ctx.toast('⏳ 相片壓縮中，請稍候 1 秒再按儲存');
          return;
        }
        if (!local.submitGuard.tryAcquire()) return;

        local.isSavingDiaper = true;
        saveDiaperBtn.disabled = true;
        saveDiaperBtn.textContent = '⏳ 正在儲存…';
        try {
          const now = Date.now();
          let photoId = null;
          if (local.pendingPhotoCompressed) {
            const saved = await ctx.photo.saveLocalDiaperPhoto(local.pendingPhotoCompressed, now);
            photoId = saved.photoId;
          }
          const rec = {
            id: ctx.utils.generateId('bt'),
            category: 'diaper',
            diaperType: local.diaperType,
            urineColor: hasUrine ? local.urineColor : null,
            poopColor: hasPoop ? local.poopColor : null,
            photoId,
            timestamp: now,
            note: local.diaperNoteText,
            createdAt: now,
            updatedAt: now,
            deletedAt: null
          };
          const savedRec = await ctx.saveRecord(rec, '✅ 已即時記錄換片' + (photoId ? '（附相片）' : ''));
          if (!savedRec) {
            throw new Error('儲存換片記錄失敗，請再試一次');
          }
          local.pendingPhotoCompressed = null;
          local.pendingPhotoThumbUrl = '';
          local.diaperNoteText = '';
          if (local.noteExpanded) local.noteExpanded.diaper = false;
        } catch (err) {
          const msg = err && err.message ? err.message : '儲存換片失敗';
          errEl.textContent = msg;
          errEl.hidden = false;
          ctx.toast('⚠️ ' + msg);
        } finally {
          local.isSavingDiaper = false;
          local.submitGuard.releaseInFlight();
          render();
        }
      }
    }, [
      el('div', { class: 'card-block' }, [
        el('span', { class: 'field-label', text: '選擇尿片狀況（即時寫入目前時間）' }),
        el('div', { class: 'diaper-type-grid', role: 'group', 'aria-label': '尿片類型' }, [
          ['wet', '💧 尿 (濕片)'],
          ['dirty', '💩 大便'],
          ['both', '💧💩 尿＋大便']
        ].map(([k, lbl]) => el('button', {
          type: 'button',
          class: 'diaper-type-btn',
          'aria-pressed': String(local.diaperType === k),
          text: lbl,
          onClick: () => { local.diaperType = k; render(); }
        }))),

        hasUrine ? el('div', { class: 'poop-section' }, [
          el('span', { class: 'field-label', text: '小便顏色' }),
          el('div', { class: 'urine-color-grid', role: 'group', 'aria-label': '小便顏色' }, [
            ['clear', '透明', 'swatch-clear'],
            ['pale_yellow', '淡黃', 'swatch-pale-yellow'],
            ['dark_yellow', '深黃 🚨', 'swatch-dark-yellow']
          ].map(([k, lbl, sw]) => el('button', {
            type: 'button',
            class: 'urine-color-btn',
            'data-urine': k,
            'aria-pressed': String(local.urineColor === k),
            onClick: () => { local.urineColor = k; render(); }
          }, [
            el('span', { class: 'swatch ' + sw, 'aria-hidden': 'true' }),
            el('span', { text: lbl })
          ]))),
          local.urineColor === 'dark_yellow'
            ? el('div', {
                class: 'alert-banner',
                role: 'alert',
                text: '🚨 小便深黃：可能水份或奶量不足，請留意全日濕片有冇達標（參考每日 ≥6 片）及 BB 精神。'
              })
            : null
        ]) : null,

        hasPoop ? el('div', { class: 'poop-section' }, [
          el('span', { class: 'field-label', text: '大便顏色（參考母嬰健康院便便卡）' }),
          el('div', { class: 'poop-color-grid', role: 'group', 'aria-label': '大便顏色' }, [
            ['yellow', '黃色 (正常)', 'swatch-yellow'],
            ['green', '綠色 (正常)', 'swatch-green'],
            ['brown', '啡色 (正常)', 'swatch-brown'],
            ['abnormal', '淺白/紅 🚨', 'swatch-pale']
          ].map(([k, lbl, sw]) => el('button', {
            type: 'button',
            class: 'poop-color-btn',
            'data-color': k,
            'aria-pressed': String(local.poopColor === k),
            onClick: () => { local.poopColor = k; render(); }
          }, [
            el('span', { class: 'swatch ' + sw, 'aria-hidden': 'true' }),
            el('span', { text: lbl })
          ]))),
          local.poopColor === 'abnormal'
            ? el('div', {
                class: 'alert-banner',
                role: 'alert',
                text: '🚨 便便顏色異常（淺白／灰白／帶紅）：請對照衞生署嬰兒大便顏色卡，及早向母嬰健康院或醫生查詢。'
              })
            : null
        ]) : null,

        el('div', { class: 'photo-attach-box' }, [
          el('label', { for: 'input-diaper-photo', class: 'btn-secondary photo-pick-label', text: '📷 影相／揀相存入 Google Drive' }),
          photoInput,
          el('span', {
            class: 'helper-text',
            text: local.isCompressingPhoto
              ? '⏳ 正在壓縮相片…'
              : (local.pendingPhotoCompressed ? '已揀選相片（離線暫存，有網即上 Drive）' : '未附相片（可選）')
          }),
          local.pendingPhotoCompressed ? el('button', {
            type: 'button',
            class: 'btn-mini',
            text: '移除相片',
            onClick: () => { local.pendingPhotoCompressed = null; local.pendingPhotoThumbUrl = ''; render(); }
          }) : null
        ]),

        local.pendingPhotoThumbUrl ? el('div', { class: 'photo-thumb-wrap' }, [
          el('img', { src: local.pendingPhotoThumbUrl, alt: '已揀取嘅換片相片預覽' })
        ]) : null,

        (() => {
          const hasDiaperNote = Boolean(String(local.diaperNoteText || '').trim());
          const diaperNoteOpen = Boolean((local.noteExpanded && local.noteExpanded.diaper) || hasDiaperNote);
          if (!diaperNoteOpen) {
            return el('button', {
              type: 'button',
              class: 'note-toggle-btn',
              'aria-expanded': 'false',
              text: '📝 ＋備註',
              onClick: () => {
                if (!local.noteExpanded) local.noteExpanded = {};
                local.noteExpanded.diaper = true;
                render();
                const inp = document.getElementById('input-diaper-note');
                if (inp) inp.focus();
              }
            });
          }
          return el('div', { class: 'form-field' }, [
            el('div', { class: 'note-collapse-head' }, [
              el('label', { for: 'input-diaper-note', text: '備註（選填，最多 120 字）' }),
              !hasDiaperNote
                ? el('button', {
                    type: 'button',
                    class: 'note-collapse-btn',
                    text: '收起',
                    onClick: () => {
                      local.noteExpanded.diaper = false;
                      render();
                    }
                  })
                : null
            ]),
            el('input', {
              id: 'input-diaper-note',
              type: 'text',
              maxlength: '120',
              autocomplete: 'off',
              placeholder: '例：份量多、有少少稀、搽咗護臀膏…',
              value: local.diaperNoteText,
              onInput: (e) => { local.diaperNoteText = e.target.value; }
            }),
            ctx.utils.createQuickNoteTagsWidget({
              category: 'diaper',
              getValue: () => local.diaperNoteText,
              setValue: (v) => {
                local.diaperNoteText = v;
                const inp = document.getElementById('input-diaper-note');
                if (inp) inp.value = v;
              },
              toast: ctx.toast
            })
          ]);
        })(),
        errEl
      ]),

      el('div', { class: 'submit-area' }, [
        saveDiaperBtn,
        el('button', {
          type: 'button',
          class: 'btn-secondary btn-full',
          text: '+ 忘記即記？補錄之前換片時間',
          onClick: () => ctx.openEditModal({ defaultCategory: 'diaper' })
        })
      ])
    ]);
  }

  function renderHealthPanel() {
    const ctx = getCtx();
    const { records, timers } = ctx.getState();
    const dash = ctx.utils.computeDashboardSummary(records, timers, Date.now());
    const errEl = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const tempHint = el('span', { class: 'health-sub', text: '正常參考 < 37.5°C' });

    function updateTempHint(valStr) {
      const n = Number.parseFloat(valStr);
      if (!Number.isFinite(n)) {
        tempHint.className = 'health-sub';
        tempHint.textContent = '正常參考 < 37.5°C';
      } else if (n >= 38.0) {
        tempHint.className = 'health-sub fever';
        tempHint.textContent = '🚨 發燒警示（≥38.0°C）請留意精神';
      } else if (n >= 37.5) {
        tempHint.className = 'health-sub fever';
        tempHint.textContent = '⚠️ 偏高微燒，建議再覆探';
      } else {
        tempHint.className = 'health-sub normal';
        tempHint.textContent = '✓ 正常體溫範圍';
      }
    }
    updateTempHint(local.healthInputs.temp);

    return el('form', {
      class: 'record-form',
      novalidate: 'novalidate',
      onSubmit: async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        if (!local.submitGuard.tryAcquire()) return;

        try {
          const tChk = ctx.utils.validateDecimalRange(local.healthInputs.temp, 34, 42.5, '體溫');
          const wChk = ctx.utils.validateDecimalRange(local.healthInputs.weight, 0.5, 30, '體重');
          const hChk = ctx.utils.validateDecimalRange(local.healthInputs.height, 25, 130, '身高');
          const hdChk = ctx.utils.validateDecimalRange(local.healthInputs.head, 20, 65, '頭圍');

          const firstErr = [tChk, wChk, hChk, hdChk].find((c) => !c.valid);
          if (firstErr) {
            errEl.textContent = firstErr.error;
            errEl.hidden = false;
            return;
          }
          if (tChk.value == null && wChk.value == null && hChk.value == null && hdChk.value == null) {
            errEl.textContent = '請至少輸入體溫、體重、身高或頭圍其中一項';
            errEl.hidden = false;
            return;
          }

          const now = Date.now();
          await ctx.saveRecord({
            id: ctx.utils.generateId('bt'),
            category: 'health',
            tempC: tChk.value,
            weightKg: wChk.value,
            heightCm: hChk.value,
            headCm: hdChk.value,
            timestamp: now,
            note: local.healthInputs.note,
            createdAt: now,
            updatedAt: now,
            deletedAt: null
          }, '✅ 已儲存體溫／生長記錄');

          local.healthInputs = { temp: '', weight: '', height: '', head: '', note: '' };
          if (local.noteExpanded) local.noteExpanded.health = false;
          render();
        } finally {
          local.submitGuard.releaseInFlight();
        }
      }
    }, [
      el('div', { class: 'card-block' }, [
        el('div', { class: 'amount-header' }, [
          el('span', { class: 'field-label', text: '體溫與生長量度' }),
          el('span', { class: 'field-hint', text: '可單獨填其中 1 項儲存' })
        ]),
        el('div', { class: 'health-grid' }, [
          el('div', { class: 'health-box' }, [
            el('label', { for: 'input-temp', text: '體溫 (°C)' }),
            el('input', {
              id: 'input-temp',
              type: 'text',
              inputmode: 'decimal',
              autocomplete: 'off',
              placeholder: '例：36.8',
              value: local.healthInputs.temp,
              onInput: (e) => { local.healthInputs.temp = e.target.value; updateTempHint(e.target.value); }
            }),
            tempHint
          ]),
          el('div', { class: 'health-box' }, [
            el('label', { for: 'input-weight', text: '體重 (kg)' }),
            el('input', {
              id: 'input-weight',
              type: 'text',
              inputmode: 'decimal',
              autocomplete: 'off',
              placeholder: '例：4.35',
              value: local.healthInputs.weight,
              onInput: (e) => { local.healthInputs.weight = e.target.value; }
            }),
            el('span', {
              class: 'health-sub',
              text: dash.latestWeight ? ('上次：' + dash.latestWeight.weightKg + ' kg') : '尚未有體重記錄'
            })
          ]),
          el('div', { class: 'health-box' }, [
            el('label', { for: 'input-height', text: '身高 (cm)' }),
            el('input', {
              id: 'input-height',
              type: 'text',
              inputmode: 'decimal',
              autocomplete: 'off',
              placeholder: '例：54.5',
              value: local.healthInputs.height,
              onInput: (e) => { local.healthInputs.height = e.target.value; }
            }),
            el('span', {
              class: 'health-sub',
              text: dash.latestHeight ? ('上次：' + dash.latestHeight.heightCm + ' cm') : '尚未有身高記錄'
            })
          ]),
          el('div', { class: 'health-box' }, [
            el('label', { for: 'input-head', text: '頭圍 (cm)' }),
            el('input', {
              id: 'input-head',
              type: 'text',
              inputmode: 'decimal',
              autocomplete: 'off',
              placeholder: '例：37.2',
              value: local.healthInputs.head,
              onInput: (e) => { local.healthInputs.head = e.target.value; }
            }),
            el('span', { class: 'health-sub', text: '母嬰健康院覆診用' })
          ])
        ]),
        (() => {
          const hasHealthNote = Boolean(String(local.healthInputs.note || '').trim());
          const healthNoteOpen = Boolean((local.noteExpanded && local.noteExpanded.health) || hasHealthNote);
          if (!healthNoteOpen) {
            return el('button', {
              type: 'button',
              class: 'note-toggle-btn',
              'aria-expanded': 'false',
              text: '📝 ＋備註',
              onClick: () => {
                if (!local.noteExpanded) local.noteExpanded = {};
                local.noteExpanded.health = true;
                render();
                const inp = document.getElementById('input-health-note');
                if (inp) inp.focus();
              }
            });
          }
          return el('div', { class: 'form-field' }, [
            el('div', { class: 'note-collapse-head' }, [
              el('label', { for: 'input-health-note', text: '備註（選填）' }),
              !hasHealthNote
                ? el('button', {
                    type: 'button',
                    class: 'note-collapse-btn',
                    text: '收起',
                    onClick: () => {
                      local.noteExpanded.health = false;
                      render();
                    }
                  })
                : null
            ]),
            el('input', {
              id: 'input-health-note',
              type: 'text',
              maxlength: '120',
              autocomplete: 'off',
              placeholder: '例：健康院 1 個月檢查、耳探、精神好…',
              value: local.healthInputs.note,
              onInput: (e) => { local.healthInputs.note = e.target.value; }
            }),
            ctx.utils.createQuickNoteTagsWidget({
              category: 'health',
              getValue: () => local.healthInputs.note,
              setValue: (v) => {
                local.healthInputs.note = v;
                const inp = document.getElementById('input-health-note');
                if (inp) inp.value = v;
              },
              toast: ctx.toast
            })
          ]);
        })(),
        errEl
      ]),
      el('div', { class: 'submit-area' }, [
        el('button', { type: 'submit', class: 'btn-primary-save btn-theme-health', text: '✅ 儲存體溫／生長記錄' })
      ])
    ]);
  }

  function renderMorePanel() {
    const ctx = getCtx();
    const { customTypes } = ctx.getState();
    const hiddenSet = new Set(ctx.utils.RECORD_MORE_HIDDEN_IDS || ['vaccine', 'solid', 'milestone']);
    const visibleBuiltin = ctx.utils.BUILTIN_MORE_TYPES.filter((t) => !hiddenSet.has(t.id));
    const activeCustom = customTypes.filter((c) => !c.deletedAt);
    const allTypes = visibleBuiltin.concat(activeCustom);
    const selectedItem = allTypes.find((t) => t.id === local.activeMoreId) || null;

    const gridChildren = allTypes.map((item) => el('button', {
      type: 'button',
      class: 'more-item-btn',
      'aria-pressed': String(local.activeMoreId === item.id),
      onClick: () => {
        local.activeMoreId = local.activeMoreId === item.id ? '' : item.id;
        if (local.noteExpanded) local.noteExpanded.more = false;
        render();
      }
    }, [
      el('span', { class: 'more-item-emoji', 'aria-hidden': 'true', text: item.emoji || '⭐' }),
      el('span', { class: 'more-item-name', text: item.label })
    ]));

    gridChildren.push(el('button', {
      type: 'button',
      class: 'more-item-btn is-growth-entry',
      'aria-label': '開啟成長檔案：加固試食、發展里程碑及疫苗接種',
      onClick: () => {
        local.activeMoreId = '';
        ctx.switchTab('growth', { subTab: 'solid' });
      }
    }, [
      el('span', { class: 'more-item-emoji', 'aria-hidden': 'true', text: '🌱' }),
      el('span', { class: 'more-item-name', text: '打針／加固' }),
      el('span', { class: 'more-item-subtag', text: '成長檔案 ›' })
    ]));

    const grid = el('div', { class: 'more-grid', role: 'group', 'aria-label': '更多記錄項目清單' }, gridChildren);

    let entryCard = null;
    if (selectedItem) {
      const errEl = el('p', { class: 'field-error', role: 'alert', hidden: true });
      const draft = loadMoreDraft(selectedItem.id);
      let detailVal = draft.detail;
      let leftMlVal = draft.leftMl;
      let rightMlVal = draft.rightMl;
      let pumpSideVal = draft.pumpSide || 'both';
      let pumpMinVal = draft.pumpMin || '';
      let noteVal = draft.note;
      const selectedCareTags = new Set(
        selectedItem.id === 'care' && detailVal
          ? detailVal.split(/[、,，]/).map((s) => s.trim()).filter(Boolean)
          : []
      );

      const dynamicBox = el('div', { class: 'more-dynamic-fields' });

      if (selectedItem.id === 'care') {
        const chipsWrap = el('div', { class: 'preset-chips', role: 'group', 'aria-label': '日常護理快捷標籤' });
        ctx.utils.CARE_TAGS.forEach((tag) => {
          const chip = el('button', {
            type: 'button',
            class: 'preset-chip',
            'aria-pressed': String(selectedCareTags.has(tag)),
            text: tag,
            onClick: () => {
              if (selectedCareTags.has(tag)) selectedCareTags.delete(tag);
              else selectedCareTags.add(tag);
              chip.setAttribute('aria-pressed', String(selectedCareTags.has(tag)));
              detailVal = Array.from(selectedCareTags).join('、');
              saveMoreDraft('care', { detail: detailVal });
            }
          });
          chipsWrap.appendChild(chip);
        });
        dynamicBox.appendChild(el('span', { class: 'field-label', text: '點選護理項目（可多選）' }));
        dynamicBox.appendChild(chipsWrap);
      } else if (selectedItem.id === 'pump') {
        const leftField = el('div', { class: 'form-field' }, [
          el('label', { for: 'more-pump-left', text: '左邊泵奶 (ml)' }),
          el('input', {
            id: 'more-pump-left',
            type: 'text',
            inputmode: 'numeric',
            placeholder: '0',
            value: leftMlVal,
            onInput: (e) => {
              leftMlVal = e.target.value;
              saveMoreDraft(selectedItem.id, { leftMl: leftMlVal });
            }
          })
        ]);
        const rightField = el('div', { class: 'form-field' }, [
          el('label', { for: 'more-pump-right', text: '右邊泵奶 (ml)' }),
          el('input', {
            id: 'more-pump-right',
            type: 'text',
            inputmode: 'numeric',
            placeholder: '0',
            value: rightMlVal,
            onInput: (e) => {
              rightMlVal = e.target.value;
              saveMoreDraft(selectedItem.id, { rightMl: rightMlVal });
            }
          })
        ]);
        const mlGrid = el('div', { class: 'modal-grid-2' }, [leftField, rightField]);

        const syncPumpSideUI = () => {
          leftField.hidden = pumpSideVal === 'right';
          rightField.hidden = pumpSideVal === 'left';
          mlGrid.className = pumpSideVal === 'both' ? 'modal-grid-2' : '';
          sideBtns.forEach(([sId, btn]) => {
            btn.setAttribute('aria-pressed', String(pumpSideVal === sId));
          });
        };

        const sideOptions = [
          ['left', '左邊'],
          ['right', '右邊'],
          ['both', '雙邊']
        ];
        const sideBtns = [];
        const sideGrid = el('div', { class: 'breast-side-grid', role: 'group', 'aria-label': '選擇泵奶邊側' },
          sideOptions.map(([sId, label]) => {
            const btn = el('button', {
              type: 'button',
              class: 'breast-side-btn',
              'data-pump-side': sId,
              'aria-pressed': String(pumpSideVal === sId),
              text: label,
              onClick: () => {
                pumpSideVal = sId;
                saveMoreDraft(selectedItem.id, { pumpSide: pumpSideVal });
                syncPumpSideUI();
              }
            });
            sideBtns.push([sId, btn]);
            return btn;
          })
        );
        syncPumpSideUI();

        const minInput = el('input', {
          id: 'more-pump-min',
          type: 'text',
          inputmode: 'numeric',
          placeholder: '其他分鐘（選填）',
          value: pumpMinVal,
          onInput: (e) => {
            pumpMinVal = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
            if (e.target.value !== pumpMinVal) e.target.value = pumpMinVal;
            saveMoreDraft(selectedItem.id, { pumpMin: pumpMinVal });
            syncPumpMinChips();
          }
        });

        const minPresetValues = ctx.utils.PUMP_DURATION_PRESETS;
        const minChips = [];
        const syncPumpMinChips = () => {
          const cur = pumpMinVal.trim();
          minChips.forEach(([val, btn]) => {
            btn.setAttribute('aria-pressed', String(cur === String(val)));
          });
        };
        const minChipRow = el('div', { class: 'preset-chips', role: 'group', 'aria-label': '泵奶時間快捷掣' },
          minPresetValues.map((mins) => {
            const btn = el('button', {
              type: 'button',
              class: 'preset-chip',
              'data-pump-min': String(mins),
              'aria-pressed': String(pumpMinVal.trim() === String(mins)),
              text: mins + '分鐘',
              onClick: () => {
                pumpMinVal = pumpMinVal.trim() === String(mins) ? '' : String(mins);
                minInput.value = pumpMinVal;
                saveMoreDraft(selectedItem.id, { pumpMin: pumpMinVal });
                syncPumpMinChips();
              }
            });
            minChips.push([mins, btn]);
            return btn;
          })
        );

        dynamicBox.appendChild(el('span', { class: 'field-label', text: '邊側' }));
        dynamicBox.appendChild(sideGrid);
        dynamicBox.appendChild(mlGrid);
        dynamicBox.appendChild(el('div', { class: 'form-field' }, [
          el('label', { for: 'more-pump-min', text: '泵咗幾耐（選填）' }),
          minChipRow,
          minInput
        ]));
      } else if (selectedItem.id === 'note_entry') {
        const counter = el('span', { class: 'note-counter', text: noteVal.length + '/500' });
        dynamicBox.appendChild(el('div', { class: 'form-field' }, [
          el('div', { class: 'amount-header' }, [
            el('label', { for: 'more-long-note', text: '詳細育兒筆記（最多 500 字）' }),
            counter
          ]),
          el('textarea', {
            id: 'more-long-note',
            rows: '4',
            maxlength: '500',
            placeholder: '記低 BB 今日趣事、飲食習慣或覆診要問醫生嘅問題…',
            value: noteVal,
            onInput: (e) => {
              noteVal = e.target.value;
              counter.textContent = noteVal.length + '/500';
              saveMoreDraft(selectedItem.id, { note: noteVal });
            }
          })
        ]));
      } else if (selectedItem.id === 'doctor') {
        const nowMs = Date.now();
        const defaultDateKey = local.doctorApptDate || ctx.utils.toLocalDateKey(nowMs);
        const defaultTimeVal = local.doctorApptTime || ctx.utils.formatTimeHM(nowMs);
        const dateWrap = ctx.utils.createUnifiedDateInput({
          id: 'more-doctor-date',
          value: defaultDateKey,
          ariaLabel: '睇醫生／覆診日期',
          onChange: (nextVal) => { local.doctorApptDate = nextVal; }
        });

        dynamicBox.appendChild(el('div', { class: 'form-field' }, [
          el('label', { for: 'more-detail-input', text: '地點／覆診項目（選填）' }),
          el('input', {
            id: 'more-detail-input',
            type: 'text',
            maxlength: '80',
            autocomplete: 'off',
            placeholder: '例：母嬰健康院覆診／兒科診所',
            value: detailVal,
            onInput: (e) => {
              detailVal = e.target.value;
              saveMoreDraft(selectedItem.id, { detail: detailVal });
            }
          })
        ]));

        dynamicBox.appendChild(el('div', { class: 'modal-grid-datetime appt-datetime-grid' }, [
          el('div', { class: 'form-field' }, [
            el('label', { for: 'more-doctor-date', text: '日期（選填，預設今日）' }),
            dateWrap
          ]),
          el('div', { class: 'form-field' }, [
            el('label', { for: 'more-doctor-time', text: '時間（選填）' }),
            el('input', {
              id: 'more-doctor-time',
              type: 'time',
              value: defaultTimeVal,
              onInput: (e) => { local.doctorApptTime = e.target.value; },
              onChange: (e) => { local.doctorApptTime = e.target.value; }
            })
          ])
        ]));
        dynamicBox.appendChild(el('p', {
          class: 'helper-text',
          text: '💡 揀未來日期／時間會自動當作預約覆診，前 3 日起一開「快記」就會自動提醒你（並同步到家人手機）。'
        }));
      } else {
        const isMed = selectedItem.id === 'med';
        const placeholders = {
          med: '例：維他命 D3 1 滴、退燒藥 2.5ml…',
          bath: '例：暖水沖涼＋搽潤膚膏',
          tooth: '例：下排左門牙冒白點'
        };
        let detailTagsWidget = null;
        const detailInput = el('input', {
          id: 'more-detail-input',
          type: 'text',
          maxlength: '80',
          autocomplete: 'off',
          placeholder: placeholders[selectedItem.id] || '輸入補充資料（選填）',
          value: detailVal,
          onInput: (e) => {
            detailVal = e.target.value;
            saveMoreDraft(selectedItem.id, { detail: detailVal });
            if (detailTagsWidget && typeof detailTagsWidget.syncActive === 'function') {
              detailTagsWidget.syncActive();
            }
          }
        });
        if (isMed) {
          detailTagsWidget = ctx.utils.createQuickNoteTagsWidget({
            category: 'more:med:detail',
            getValue: () => detailVal,
            setValue: (v) => {
              detailVal = v;
              saveMoreDraft(selectedItem.id, { detail: detailVal });
              detailInput.value = v;
            },
            maxLen: 80,
            ariaLabel: '常用補充品／藥名',
            placeholder: '新增常用藥名／補充品（例：鐵劑、維他命C…）',
            toast: ctx.toast
          });
        }
        dynamicBox.appendChild(el('div', { class: 'form-field' }, [
          el('label', { for: 'more-detail-input', text: isMed ? '項目詳情（藥名／補充品，選填）' : '項目詳情（選填）' }),
          detailInput,
          detailTagsWidget
        ]));
      }

      let noteTagsWidget = null;
      const noteField = selectedItem.id === 'note_entry'
        ? null
        : (() => {
            const hasMoreNote = Boolean(String(noteVal || '').trim());
            const moreNoteOpen = Boolean((local.noteExpanded && local.noteExpanded.more) || hasMoreNote);
            if (!moreNoteOpen) {
              return el('button', {
                type: 'button',
                class: 'note-toggle-btn',
                'aria-expanded': 'false',
                text: '📝 ＋備註',
                onClick: () => {
                  if (!local.noteExpanded) local.noteExpanded = {};
                  local.noteExpanded.more = true;
                  render();
                  const inp = document.getElementById('input-more-note');
                  if (inp) inp.focus();
                }
              });
            }
            noteTagsWidget = ctx.utils.createQuickNoteTagsWidget({
              category: 'more:' + selectedItem.id,
              getValue: () => noteVal,
              setValue: (v) => {
                noteVal = v;
                saveMoreDraft(selectedItem.id, { note: noteVal });
                const inp = document.getElementById('input-more-note');
                if (inp) inp.value = v;
              },
              toast: ctx.toast
            });
            return el('div', { class: 'form-field' }, [
              el('div', { class: 'note-collapse-head' }, [
                el('label', { for: 'input-more-note', text: '備註（選填，最多 120 字）' }),
                !hasMoreNote
                  ? el('button', {
                      type: 'button',
                      class: 'note-collapse-btn',
                      text: '收起',
                      onClick: () => {
                        local.noteExpanded.more = false;
                        render();
                      }
                    })
                  : null
              ]),
              el('input', {
                id: 'input-more-note',
                type: 'text',
                maxlength: '120',
                autocomplete: 'off',
                placeholder: '輸入補充備註（選填）',
                value: noteVal,
                onInput: (e) => {
                  noteVal = e.target.value;
                  saveMoreDraft(selectedItem.id, { note: noteVal });
                  if (noteTagsWidget && typeof noteTagsWidget.syncActive === 'function') {
                    noteTagsWidget.syncActive();
                  }
                }
              }),
              noteTagsWidget
            ]);
          })();

      let doctorUpcomingBox = null;
      const isDoctorItem = selectedItem.id === 'doctor';
      if (isDoctorItem) {
        const upcomingAll = ctx.utils.getUpcomingDoctorAppointments(ctx.getState().records, Date.now(), Infinity);
        if (upcomingAll.length > 0) {
          doctorUpcomingBox = el('div', { class: 'appt-upcoming-list' }, [
            el('span', { class: 'field-label', text: '📅 即將覆診／預約（' + upcomingAll.length + '）' }),
            ...upcomingAll.map((item) => {
              const badgeCls = 'appt-badge' + (item.daysLeft === 0 ? ' is-today' : (item.daysLeft === 1 ? ' is-soon' : ''));
              return el('div', { class: 'appt-upcoming-row' }, [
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
              ]);
            })
          ]);
        }
      }

      entryCard = el('div', { class: 'card-block more-entry-card' }, [
        el('div', { class: 'amount-header' }, [
          el('strong', { class: 'field-label', text: (selectedItem.emoji || '⭐') + ' 記錄：' + selectedItem.label }),
          el('button', {
            type: 'button',
            class: 'btn-mini',
            text: '✕ 收起',
            onClick: () => { local.activeMoreId = ''; render(); }
          })
        ]),
        el('form', {
          class: 'more-form',
          novalidate: 'novalidate',
          onSubmit: async (e) => {
            e.preventDefault();
            errEl.hidden = true;
            if (!local.submitGuard.tryAcquire()) return;

            try {
              const now = Date.now();
              let targetTs = now;
              let successMsg = '✅ 已記錄 ' + selectedItem.label;

              let isFutureAppt = false;
              if (isDoctorItem) {
                const dateVal = (document.getElementById('more-doctor-date')?.value || local.doctorApptDate || ctx.utils.toLocalDateKey(now)).trim();
                const timeVal = (document.getElementById('more-doctor-time')?.value || local.doctorApptTime || ctx.utils.formatTimeHM(now)).trim();
                const parsedDate = ctx.utils.parseLocalDateKey(dateVal);
                const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(timeVal);
                if (!parsedDate || !timeMatch) {
                  errEl.textContent = '請選擇正確嘅日期及時間';
                  errEl.hidden = false;
                  return;
                }
                const hh = Number(timeMatch[1]);
                const mm = Number(timeMatch[2]);
                if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
                  errEl.textContent = '請選擇正確嘅時間';
                  errEl.hidden = false;
                  return;
                }
                targetTs = new Date(parsedDate.getFullYear(), parsedDate.getMonth(), parsedDate.getDate(), hh, mm, 0, 0).getTime();
                isFutureAppt = targetTs > now + 60000;
                if (isFutureAppt) {
                  successMsg = '📅 已預約覆診：' + (parsedDate.getMonth() + 1) + '月' + parsedDate.getDate() + '日 ' + ctx.utils.pad2(hh) + ':' + ctx.utils.pad2(mm) + '（前 3 日自動提醒）';
                }
              }

              const rec = {
                id: ctx.utils.generateId('bt'),
                category: 'more',
                subType: selectedItem.id,
                subLabel: selectedItem.label,
                subEmoji: selectedItem.emoji || '⭐',
                detailText: detailVal,
                note: noteVal,
                timestamp: targetTs,
                createdAt: now,
                updatedAt: now,
                deletedAt: null
              };

              if (selectedItem.id === 'pump') {
                const pumpRes = ctx.utils.buildPumpRecordFields({
                  pumpSide: pumpSideVal,
                  leftMl: leftMlVal,
                  rightMl: rightMlVal,
                  pumpMin: pumpMinVal,
                  endTs: targetTs
                });
                if (!pumpRes.valid) {
                  errEl.textContent = pumpRes.error;
                  errEl.hidden = false;
                  return;
                }
                Object.assign(rec, pumpRes.fields);
              } else if (selectedItem.id === 'note_entry' && !noteVal.trim()) {
                errEl.textContent = '請輸入筆記內容';
                errEl.hidden = false;
                return;
              }

              await ctx.saveRecord(rec, successMsg);
              clearMoreDraft(selectedItem.id);
              if (local.noteExpanded) local.noteExpanded.more = false;
              if (isDoctorItem) {
                local.doctorApptDate = '';
                local.doctorApptTime = '';
              }
              local.activeMoreId = isFutureAppt ? 'doctor' : '';
              render();
            } finally {
              local.submitGuard.releaseInFlight();
            }
          }
        }, [
          dynamicBox,
          noteField,
          errEl,
          el('button', {
            type: 'submit',
            class: 'btn-primary-save btn-theme-more',
            text: isDoctorItem ? '✅ 儲存睇醫生／覆診記錄' : '✅ 即時儲存此項記錄'
          })
        ]),
        doctorUpcomingBox
      ]);
    }

    return el('div', { class: 'record-form' }, [
      el('div', { class: 'card-block' }, [
        el('div', { class: 'amount-header' }, [
          el('span', { class: 'field-label', text: '更多育兒記錄項目' }),
          el('button', {
            type: 'button',
            class: 'btn-mini',
            text: '⚙ 管理自定義',
            onClick: () => ctx.openCustomManagerModal()
          })
        ]),
        grid,
        el('p', {
          class: 'helper-text',
          text: '提示：按「🌱 打針／加固」可直接管理疫苗、里程碑及加固試食，所有記錄會自動同步至 24H 時間線及過往清單。'
        })
      ]),
      entryCard
    ]);
  }

  return { renderDiaperPanel, renderHealthPanel, renderMorePanel };
}
