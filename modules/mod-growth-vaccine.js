/* ==========================================================================
   BB成長記錄表 v1.5.3 — modules/mod-growth-vaccine.js（香港兒童免疫接種計劃子模組）
   由 modules/mod-growth.js 拆出：疫苗詳情彈窗、GPS 定位／Google Maps、接種列表
   ========================================================================== */

const DEFAULT_LOCATION_PRESETS = Object.freeze(['母嬰健康院', '兒科診所', '出生醫院']);

export function createVaccineGrowthController({ getCtx, local, el, combineDateTimeToMs }) {
  function getSavedLocations(allGrowth) {
    const seen = new Set();
    const list = [];
    (Array.isArray(allGrowth) ? allGrowth : []).forEach((g) => {
      if (g && !g.deletedAt && g.kind === 'vaccine' && g.location && g.location.trim()) {
        const loc = g.location.trim();
        if (!seen.has(loc)) {
          seen.add(loc);
          list.push(loc);
        }
      }
    });
    DEFAULT_LOCATION_PRESETS.forEach((d) => {
      if (!seen.has(d)) {
        seen.add(d);
        list.push(d);
      }
    });
    return list.slice(0, 8);
  }

  function buildGoogleMapsUrl(locationText, coords) {
    const q = String(locationText || '').trim();
    if (q) {
      return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
    }
    if (coords && Number.isFinite(Number(coords.lat)) && Number.isFinite(Number(coords.lng))) {
      return 'https://www.google.com/maps/search/?api=1&query=' + coords.lat + ',' + coords.lng;
    }
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('母嬰健康院 兒科診所');
  }

  async function resolveCurrentLocationName() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw new Error('此瀏覽器或裝置不支援 GPS 定位');
    }
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000
      });
    });

    const lat = Math.round(pos.coords.latitude * 1000000) / 1000000;
    const lng = Math.round(pos.coords.longitude * 1000000) / 1000000;
    const coords = { lat, lng };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { label: '', coords };
    }

    let controller = null;
    let timerId = null;
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timerId = window.setTimeout(() => controller.abort(), 5000);
    }

    try {
      const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + lat + '&lon=' + lng + '&zoom=18&accept-language=zh-HK';
      const resp = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controller ? controller.signal : undefined
      });
      if (resp.ok) {
        const data = await resp.json();
        const addr = data && data.address ? data.address : {};
        const poi = data.name || addr.amenity || addr.building || addr.hospital || addr.clinic || '';
        const area = addr.suburb || addr.quarter || addr.city_district || addr.district || '';
        const road = addr.road || '';
        const parts = [poi, road && road !== poi ? road : '', area && area !== poi ? area : ''].filter(Boolean);
        const label = parts.join(' ').trim();
        if (label) {
          return { label: label.slice(0, 80), coords };
        }
      }
    } catch (_) {
      // Non-fatal: still return raw GPS coordinates so Google Maps button works offline
    } finally {
      if (timerId) window.clearTimeout(timerId);
    }

    return { label: '', coords };
  }

  function openVaccineDetailModal({ item = null, isNewCustom = false } = {}) {
    const ctx = getCtx();
    const { growth } = ctx.getState();
    const now = Date.now();
    const existing = item || {};

    let titleVal = existing.title || '';
    let stageVal = existing.stage || (isNewCustom ? '自訂／私家針劑' : '');
    let dateVal = existing.date || ctx.utils.toLocalDateKey(now);
    let timeVal = existing.time || ctx.utils.formatTimeHM(now);
    let locationVal = existing.location || '';
    let locationCoords = existing.locationCoords || null;
    let reaction48hVal = existing.reaction48h || '';
    let noteVal = existing.note || '';

    const errEl = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const titleInput = el('input', {
      id: 'vac-modal-title',
      type: 'text',
      maxlength: '80',
      autocomplete: 'off',
      placeholder: '例：卡介苗 (BCG) / 六合一混合疫苗',
      value: titleVal,
      onInput: (e) => { titleVal = e.target.value; errEl.hidden = true; }
    });

    const stageInput = el('input', {
      id: 'vac-modal-stage',
      type: 'text',
      maxlength: '24',
      autocomplete: 'off',
      placeholder: '例：初生 / 2 個月 / 自費',
      value: stageVal,
      onInput: (e) => { stageVal = e.target.value; }
    });

    const datePicker = ctx.utils.createUnifiedDateInput({
      id: 'vac-modal-date',
      value: dateVal,
      ariaLabel: '完成／接種日期',
      onChange: (nextVal) => { dateVal = nextVal; }
    });

    const timeInput = el('input', {
      id: 'vac-modal-time',
      type: 'time',
      value: timeVal,
      onChange: (e) => { timeVal = e.target.value; }
    });

    const locationInput = el('input', {
      id: 'vac-modal-location',
      type: 'text',
      maxlength: '80',
      autocomplete: 'off',
      placeholder: '例：母嬰健康院 / 兒科診所',
      value: locationVal,
      onInput: (e) => { locationVal = e.target.value; }
    });

    const geoBtn = el('button', {
      type: 'button',
      class: 'btn-mini btn-accent',
      text: '📍 自動定位',
      onClick: async () => {
        geoBtn.disabled = true;
        geoBtn.textContent = '📍 定位中…';
        try {
          const res = await resolveCurrentLocationName();
          locationCoords = res.coords;
          if (res.label) {
            locationVal = res.label;
            locationInput.value = res.label;
            ctx.toast('📍 已填入目前位置（可自行微調為診所名）');
          } else {
            ctx.toast('📍 已記低 GPS 座標，可按「🗺️ 開 Google Maps」查看診所名稱');
          }
        } catch (err) {
          const msg = err && err.code === 1
            ? '未允許位置權限，請改為手動輸入或按 Google Maps 查看'
            : (err && err.message ? err.message : '定位失敗，請手動輸入地點');
          ctx.toast(msg);
        } finally {
          geoBtn.disabled = false;
          geoBtn.textContent = '📍 自動定位';
        }
      }
    });

    const mapsBtn = el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '🗺️ 開 Google Maps',
      onClick: () => {
        const url = buildGoogleMapsUrl(locationInput.value, locationCoords);
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    });

    const savedLocs = getSavedLocations(growth);
    const locationChips = el('div', { class: 'preset-chips', role: 'group', 'aria-label': '常用接種地點快捷鍵' },
      savedLocs.map((loc) => el('button', {
        type: 'button',
        class: 'preset-chip',
        text: loc,
        onClick: () => {
          locationVal = loc;
          locationInput.value = loc;
        }
      }))
    );

    const reactionInput = el('input', {
      id: 'vac-modal-reaction48h',
      type: 'text',
      maxlength: '160',
      autocomplete: 'off',
      placeholder: '例：針口微紅、低燒 37.6°C、精神好',
      value: reaction48hVal,
      onInput: (e) => { reaction48hVal = e.target.value; }
    });

    let vacNoteTags = null;
    const noteInput = el('input', {
      id: 'vac-modal-note',
      type: 'text',
      maxlength: '160',
      autocomplete: 'off',
      placeholder: '補充記錄',
      value: noteVal,
      onInput: (e) => {
        noteVal = e.target.value;
        if (vacNoteTags && typeof vacNoteTags.syncActive === 'function') {
          vacNoteTags.syncActive();
        }
      }
    });
    vacNoteTags = ctx.utils.createQuickNoteTagsWidget({
      category: 'more:vaccine',
      getValue: () => noteVal,
      setValue: (v) => {
        noteVal = v;
        noteInput.value = v;
      },
      maxLen: 160,
      toast: ctx.toast
    });

    const privatePresetSection = isNewCustom
      ? el('div', { class: 'sub-block-stack' }, [
          el('span', { class: 'helper-text', text: '常見私家／建議自費疫苗（一撳填入名稱）：' }),
          el('div', { class: 'preset-chips', role: 'group', 'aria-label': '常見自費疫苗快捷鍵' },
            ctx.utils.HK_PRIVATE_VACCINE_PRESETS.map((pName) => el('button', {
              type: 'button',
              class: 'preset-chip',
              text: pName,
              onClick: () => {
                titleVal = pName;
                titleInput.value = pName;
                errEl.hidden = true;
              }
            }))
          )
        ])
      : null;

    const formEl = el('form', {
      class: 'more-form',
      novalidate: 'novalidate',
      onSubmit: async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        const cleanTitle = titleVal.trim();
        if (!cleanTitle) {
          errEl.textContent = '請輸入疫苗名稱';
          errEl.hidden = false;
          titleInput.focus();
          return;
        }
        const ts = Date.now();
        const targetId = existing.id || ('vac_custom_' + ctx.utils.generateId('v'));
        await ctx.saveGrowthItem({
          id: targetId,
          kind: 'vaccine',
          stage: stageVal.trim() || (isNewCustom ? '自訂／私家針劑' : '其他'),
          title: cleanTitle,
          status: 'done',
          done: true,
          date: dateVal || ctx.utils.toLocalDateKey(ts),
          time: timeVal || ctx.utils.formatTimeHM(ts),
          location: locationVal.trim(),
          locationCoords,
          reaction48h: reaction48hVal.trim(),
          vaccinatedAt: combineDateTimeToMs(dateVal, timeVal, ts),
          isCustom: Boolean(isNewCustom || existing.isCustom),
          note: noteVal.trim(),
          updatedAt: ts,
          deletedAt: null
        }, isNewCustom ? '💉 已新增疫苗並同步至時間線及過往清單' : '✅ 已儲存疫苗接種詳情並同步至時間線');
        ctx.closeDynamicModal();
      }
    }, [
      privatePresetSection,

      el('div', { class: 'form-field' }, [
        el('label', { for: 'vac-modal-title', text: '名稱' }),
        titleInput
      ]),

      el('div', { class: 'modal-grid-2' }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'vac-modal-stage', text: '月齡階段' }),
          stageInput
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'vac-modal-date', text: '完成／接種日期' }),
          datePicker
        ])
      ]),

      el('div', { class: 'form-field' }, [
        el('label', { for: 'vac-modal-time', text: '接種時間（選填，用於 24H 時間線顯示）' }),
        timeInput
      ]),

      el('div', { class: 'form-field' }, [
        el('label', { for: 'vac-modal-location', text: '接種地點（選填）' }),
        locationInput,
        el('div', { class: 'location-tools-row' }, [geoBtn, mapsBtn]),
        el('span', { class: 'field-hint', text: '註：按「📍 自動定位」連網時會經 OpenStreetMap 轉換街道名（離線則只記座標）' }),
        locationChips
      ]),

      el('div', { class: 'form-field' }, [
        el('label', { for: 'vac-modal-reaction48h', text: '針後 48 小時反應（選填）' }),
        reactionInput
      ]),

      el('div', { class: 'form-field' }, [
        el('label', { for: 'vac-modal-note', text: '備註（選填）' }),
        noteInput,
        vacNoteTags
      ]),

      errEl,

      el('div', { class: 'modal-footer' }, [
        (!isNewCustom && existing.isCustom) ? el('button', {
          type: 'button',
          class: 'btn-danger',
          text: '刪除',
          onClick: async () => {
            const yes = await ctx.openConfirmModal({
              title: '刪除此自訂疫苗？',
              desc: '刪除「' + existing.title + '」將會同步從 24H 時間線及過往清單移除。',
              okText: '刪除',
              cancelText: '保留'
            });
            if (!yes) return;
            await ctx.saveGrowthItem({
              ...existing,
              kind: 'vaccine',
              isCustom: true,
              updatedAt: Date.now(),
              deletedAt: Date.now()
            }, '已刪除自訂疫苗');
            ctx.closeDynamicModal();
          }
        }) : null,
        el('button', {
          type: 'button',
          class: 'btn-secondary',
          text: '取消',
          onClick: () => ctx.closeDynamicModal()
        }),
        el('button', {
          type: 'submit',
          class: 'btn-primary',
          text: '儲存'
        })
      ])
    ]);

    ctx.openDynamicModal({
      title: isNewCustom ? '＋ 新增私家／自訂疫苗' : '疫苗接種詳情',
      content: formEl,
      focusEl: titleInput
    });
  }

  function buildVaccineRow(it) {
    const ctx = getCtx();
    const dateTimeText = it.done && it.date
      ? ('已接種：' + ctx.utils.formatDateChineseWithWeekday(it.date) + (it.time ? ' ' + it.time : ''))
      : it.defaultNote;

    const extraLines = [];
    if (it.location) extraLines.push('📍 ' + it.location);
    if (it.reaction48h) extraLines.push('🌡️ 反應：' + it.reaction48h);
    if (it.note) extraLines.push(it.note);

    return el('div', { class: 'growth-item-row' + (it.done ? ' is-done' : '') }, [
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
              location: it.location || '',
              locationCoords: it.locationCoords || null,
              reaction48h: it.reaction48h || '',
              vaccinatedAt: nextDone ? combineDateTimeToMs(useDate, useTime, now) : null,
              isCustom: it.isCustom,
              note: it.note || '',
              updatedAt: now,
              deletedAt: nextDone ? null : (it.isCustom ? null : now)
            }, nextDone ? '💉 已記錄接種並同步至時間線及清單' : '已取消接種標記');
          }
        }),
        el('div', { class: 'growth-item-info' }, [
          el('span', { class: 'growth-item-title', text: it.title }),
          el('span', { class: 'growth-item-sub', text: dateTimeText }),
          extraLines.length > 0
            ? el('span', { class: 'growth-item-sub', text: extraLines.join(' · ') })
            : null
        ])
      ]),
      el('div', { class: 'growth-item-actions' }, [
        (it.location || it.locationCoords) ? el('button', {
          type: 'button',
          class: 'btn-row-action',
          'aria-label': '於 Google Maps 開啟接種地點',
          text: '🗺️',
          onClick: () => window.open(buildGoogleMapsUrl(it.location, it.locationCoords), '_blank', 'noopener,noreferrer')
        }) : null,
        el('button', {
          type: 'button',
          class: 'btn-row-action',
          text: '詳情',
          onClick: () => openVaccineDetailModal({ item: it, isNewCustom: false })
        })
      ])
    ]);
  }

  function renderVaccineTab(panel, growthMap, allGrowth) {
    const ctx = getCtx();
    const customVacs = allGrowth.filter((g) => !g.deletedAt && g.kind === 'vaccine' && g.isCustom);
    const infantStageMap = new Map();
    const schoolStageMap = new Map();
    let schoolTotal = 0;
    let schoolDone = 0;

    ctx.utils.HK_VACCINE_SCHEDULE.forEach((preset) => {
      const saved = growthMap.get(preset.id);
      const isAliveSaved = saved && !saved.deletedAt;
      const item = {
        id: preset.id,
        stage: (isAliveSaved && saved.stage) ? saved.stage : preset.stage,
        title: (isAliveSaved && saved.title) ? saved.title : preset.title,
        defaultNote: preset.note,
        done: Boolean(isAliveSaved && saved.done),
        date: isAliveSaved ? (saved.date || '') : '',
        time: isAliveSaved ? (saved.time || '') : '',
        location: isAliveSaved ? (saved.location || '') : '',
        locationCoords: isAliveSaved ? (saved.locationCoords || null) : null,
        reaction48h: isAliveSaved ? (saved.reaction48h || '') : '',
        note: isAliveSaved ? (saved.note || '') : '',
        isCustom: false
      };

      const targetMap = preset.group === 'school' ? schoolStageMap : infantStageMap;
      if (preset.group === 'school') {
        schoolTotal += 1;
        if (item.done) schoolDone += 1;
      }
      if (!targetMap.has(item.stage)) targetMap.set(item.stage, []);
      targetMap.get(item.stage).push(item);
    });

    if (customVacs.length > 0) {
      customVacs.forEach((c) => {
        const stageName = c.stage || '自訂／私家針劑';
        if (!infantStageMap.has(stageName)) infantStageMap.set(stageName, []);
        infantStageMap.get(stageName).push({
          id: c.id,
          stage: stageName,
          title: c.title,
          defaultNote: '自費／自訂疫苗',
          done: Boolean(c.done),
          date: c.date || '',
          time: c.time || '',
          location: c.location || '',
          locationCoords: c.locationCoords || null,
          reaction48h: c.reaction48h || '',
          note: c.note || '',
          isCustom: true
        });
      });
    }

    panel.appendChild(el('div', { class: 'card-block' }, [
      el('div', { class: 'amount-header' }, [
        el('span', { class: 'field-label', text: '💉 香港兒童免疫接種計劃（0–18 個月）' }),
        el('button', {
          type: 'button',
          class: 'btn-mini btn-solid-accent',
          text: '＋ 新增自費／自訂針',
          onClick: () => openVaccineDetailModal({ isNewCustom: true })
        })
      ]),
      el('p', {
        class: 'helper-text',
        text: '按「詳情」可改針名（如轉打六合一）、記低診所地點／Google Maps 及 48 小時針後反應；儲存即自動同步 24H 時間線及過往清單。'
      })
    ]));

    const listWrap = el('div', { class: 'growth-section-list' });

    infantStageMap.forEach((items, stageName) => {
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
      items.forEach((it) => card.appendChild(buildVaccineRow(it)));
      listWrap.appendChild(card);
    });

    if (schoolStageMap.size > 0) {
      const schoolDetails = el('details', { class: 'school-vaccine-details' });
      schoolDetails.open = local.schoolExpanded;
      schoolDetails.addEventListener('toggle', () => {
        local.schoolExpanded = schoolDetails.open;
      });

      schoolDetails.appendChild(el('summary', { class: 'school-vaccine-summary' }, [
        el('span', { text: '🏫 小學階段免疫接種（小一・小五・小六）' }),
        el('span', {
          class: 'growth-stage-badge' + (schoolDone === schoolTotal ? ' done' : ''),
          text: schoolDone + ' / ' + schoolTotal
        })
      ]));

      const schoolInner = el('div', { class: 'growth-section-list school-vaccine-body' });
      schoolStageMap.forEach((items, stageName) => {
        const doneCount = items.filter((x) => x.done).length;
        const card = el('div', { class: 'growth-stage-card' }, [
          el('div', { class: 'growth-stage-head' }, [
            el('h3', { text: '🏫 ' + stageName }),
            el('span', {
              class: 'growth-stage-badge' + (doneCount === items.length ? ' done' : ''),
              text: doneCount + ' / ' + items.length
            })
          ])
        ]);
        items.forEach((it) => card.appendChild(buildVaccineRow(it)));
        schoolInner.appendChild(card);
      });
      schoolDetails.appendChild(schoolInner);
      listWrap.appendChild(schoolDetails);
    }

    panel.appendChild(listWrap);
  }

  return { renderVaccineTab };
}
