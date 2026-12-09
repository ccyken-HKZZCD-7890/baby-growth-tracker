/* ==========================================================================
   BB成長記錄表 v1.5.3 — core/shell-modal-edit.js（編輯／睇相／換片相簿懶加載模組）
   由 core/shell-modals.js 拆出：僅於開啟編輯、睇相或當日相簿時載入，加速首屏啟動
   ========================================================================== */

import * as Utils from './utils.js';
import {
  SHELL_CONSTANTS,
  AppError,
  runAction,
  syncStaticDateDisplay
} from './shell-ui.js';

const { el, clearEl } = Utils;

export function createEditRecordModal({
  ui,
  modals,
  getPhoto,
  getState,
  actions
}) {
  let currentPhotoShareData = { dataUrl: '', fileName: '' };
  let galleryDateKey = Utils.toLocalDateKey(Date.now());
  let galleryLoadSeq = 0;
  let editEventsBound = false;

  const editState = {
    id: '',
    existingPhotoId: null,
    pendingNewPhotoCompressed: null,
    pendingNewPhotoDataUrl: '',
    photoRemoved: false,
    feedMode: 'bottle',
    breastSide: 'left',
    milkType: 'formula',
    diaperType: 'wet',
    urineColor: 'pale_yellow',
    poopColor: 'yellow',
    moreSubType: 'care'
  };

  const diaperPhotoActions = {
    reset(existingPhotoId = null) {
      editState.existingPhotoId = existingPhotoId || null;
      editState.pendingNewPhotoCompressed = null;
      editState.pendingNewPhotoDataUrl = '';
      editState.photoRemoved = false;
    },
    hasPhoto() {
      return Boolean(
        editState.pendingNewPhotoDataUrl ||
        (editState.existingPhotoId && !editState.photoRemoved)
      );
    },
    async attachFile(file, onUpdated) {
      const photo = getPhoto();
      if (!file || !photo) return;
      await runAction(async () => {
        const comp = await photo.compressImageFile(file, 1200);
        editState.pendingNewPhotoCompressed = comp;
        editState.pendingNewPhotoDataUrl = comp.dataUrl;
        editState.photoRemoved = false;
        if (typeof onUpdated === 'function') onUpdated();
      }, {
        toast: actions.toast,
        successMessage: '已揀選新相片（按「👁 睇相」可預覽，儲存後自動上 Drive）',
        fallbackError: '處理相片失敗'
      });
    },
    preview() {
      openPhotoViewer({
        photoId: editState.pendingNewPhotoDataUrl ? null : editState.existingPhotoId,
        dataUrl: editState.pendingNewPhotoDataUrl || '',
        metaText: '換片相片預覽（關閉後返回編輯視窗）'
      });
    },
    remove(onUpdated) {
      editState.pendingNewPhotoCompressed = null;
      editState.pendingNewPhotoDataUrl = '';
      editState.photoRemoved = true;
      if (typeof onUpdated === 'function') onUpdated();
    },
    async commitForSave(ts) {
      const photo = getPhoto();
      if (editState.pendingNewPhotoCompressed && photo) {
        const savedPh = await photo.saveLocalDiaperPhoto(editState.pendingNewPhotoCompressed, ts);
        return savedPh.photoId;
      }
      if (!editState.photoRemoved && editState.existingPhotoId) {
        return editState.existingPhotoId;
      }
      return undefined;
    },
    async shareCurrentViewerPhoto() {
      const photo = getPhoto();
      if (!currentPhotoShareData.dataUrl || !photo) return;
      await runAction(async () => {
        const res = await photo.shareOrSavePhoto(currentPhotoShareData.dataUrl, currentPhotoShareData.fileName);
        if (res.ok) actions.toast('📤 已完成相片分享／下載');
        else if (!res.cancelled && res.error) throw new AppError(res.error, 'PHOTO_SHARE_FAILED');
      }, { toast: actions.toast });
    }
  };

  async function openPhotoViewer({ photoId, dataUrl, metaText, fileName } = {}) {
    if (!ui.modalPhoto) return;
    if (ui.photoViewerMeta) ui.photoViewerMeta.textContent = metaText || '';
    if (ui.photoViewerImg) {
      ui.photoViewerImg.hidden = true;
      ui.photoViewerImg.removeAttribute('src');
    }
    if (ui.photoViewerError) ui.photoViewerError.hidden = true;
    if (ui.btnPhotoShare) ui.btnPhotoShare.hidden = true;

    currentPhotoShareData = { dataUrl: '', fileName: fileName || 'bb-diaper.jpg' };
    modals.push(ui.modalPhoto, { focusEl: ui.btnPhotoDone });

    if (dataUrl) {
      if (ui.photoViewerLoading) ui.photoViewerLoading.hidden = true;
      if (ui.photoViewerImg) {
        ui.photoViewerImg.src = dataUrl;
        ui.photoViewerImg.hidden = false;
      }
      if (ui.btnPhotoShare) ui.btnPhotoShare.hidden = false;
      currentPhotoShareData.dataUrl = dataUrl;
      return;
    }

    if (!photoId) {
      if (ui.photoViewerLoading) ui.photoViewerLoading.hidden = true;
      if (ui.photoViewerError) {
        ui.photoViewerError.textContent = '呢筆記錄未附相片';
        ui.photoViewerError.hidden = false;
      }
      return;
    }

    if (ui.photoViewerLoading) ui.photoViewerLoading.hidden = false;
    const photo = getPhoto();
    const res = photo ? await photo.loadPhotoDataUrl(photoId) : { ok: false, error: '相片模組未就緒' };
    if (ui.photoViewerLoading) ui.photoViewerLoading.hidden = true;

    if (res.ok && res.dataUrl) {
      if (ui.photoViewerImg) {
        ui.photoViewerImg.src = res.dataUrl;
        ui.photoViewerImg.hidden = false;
      }
      if (ui.btnPhotoShare) ui.btnPhotoShare.hidden = false;
      currentPhotoShareData.dataUrl = res.dataUrl;
    } else if (ui.photoViewerError) {
      ui.photoViewerError.textContent = res.error || '無法載入相片';
      ui.photoViewerError.hidden = false;
    }
  }

  async function renderDiaperGalleryDate(dateKey) {
    if (!ui.galleryList || !ui.gallerySummary) return;
    const seq = ++galleryLoadSeq;
    galleryDateKey = Utils.parseLocalDateKey(dateKey) ? dateKey : Utils.toLocalDateKey(Date.now());
    syncStaticDateDisplay(ui.inputGalDate, ui.galDateDisplay, galleryDateKey);

    clearEl(ui.galleryList);
    const { records } = getState();
    const photos = Utils.getDiaperPhotosForDate(records, galleryDateKey);
    const dateZh = Utils.formatDateChineseWithWeekday(galleryDateKey);

    if (photos.length === 0) {
      ui.gallerySummary.textContent = dateZh + ' 沒有附相片嘅換片記錄。';
      ui.galleryList.appendChild(el('div', { class: 'empty-state', text: '當日未有換片相片，可按左右掣切換其他日子。' }));
      return;
    }

    ui.gallerySummary.textContent = dateZh + ' 共 ' + photos.length + ' 張換片相片（由早到晚順序載入，點相可放大）：';
    const placeholders = [];
    for (let i = 0; i < photos.length; i += 1) {
      const r = photos[i];
      const isAlert = r.urineColor === 'dark_yellow' || r.poopColor === 'abnormal';
      const statusBox = el('p', { class: 'gallery-status', text: '排隊載入相片中…' });
      const card = el('div', { class: 'gallery-card' + (isAlert ? ' is-alert' : '') }, [
        el('div', { class: 'gallery-card-head' }, [
          el('span', { class: 'gallery-card-time', text: Utils.formatTimeHM(r.timestamp) }),
          el('span', { class: 'gallery-card-meta', text: Utils.formatRecordShortSummary(r) })
        ]),
        r.note ? el('p', { class: 'gallery-card-note', text: '備註：' + r.note }) : null,
        statusBox
      ]);
      ui.galleryList.appendChild(card);
      placeholders.push({ r, card, statusBox });
    }

    const photo = getPhoto();
    for (let i = 0; i < placeholders.length; i += 1) {
      if (seq !== galleryLoadSeq || !ui.modalPhotoGallery || ui.modalPhotoGallery.hidden) return;
      const { r, card, statusBox } = placeholders[i];
      statusBox.textContent = '載入中…';
      const res = photo ? await photo.loadPhotoDataUrl(r.photoId) : { ok: false, error: '相片模組未就緒' };
      if (seq !== galleryLoadSeq || !ui.modalPhotoGallery || ui.modalPhotoGallery.hidden) return;

      if (res.ok && res.dataUrl) {
        const imgBtn = el('button', {
          type: 'button',
          class: 'gallery-img-btn',
          'aria-label': '放大查看 ' + Utils.formatTimeHM(r.timestamp) + ' 換片相片',
          onClick: () => openPhotoViewer({
            photoId: r.photoId,
            dataUrl: res.dataUrl,
            metaText: galleryDateKey + ' ' + Utils.formatTimeHM(r.timestamp) + ' · ' + Utils.formatRecordShortSummary(r),
            fileName: 'diaper_' + galleryDateKey + '_' + Utils.formatTimeHM(r.timestamp).replace(':', '') + '.jpg'
          })
        }, [
          el('img', { src: res.dataUrl, alt: Utils.formatTimeHM(r.timestamp) + ' 換片相片' })
        ]);
        card.replaceChild(imgBtn, statusBox);
      } else {
        statusBox.className = 'gallery-status is-error';
        statusBox.textContent = res.error || '未能讀取相片';
      }
    }
  }

  function openDiaperGalleryModal(dateKey) {
    if (!ui.modalPhotoGallery) return;
    modals.push(ui.modalPhotoGallery, {
      focusEl: ui.btnCloseGallery,
      onClose: () => { galleryLoadSeq += 1; }
    });
    const st = getState();
    renderDiaperGalleryDate(dateKey || st.selectedDateKey || Utils.toLocalDateKey(Date.now()));
  }

  function renderEditDynamicFields(category, record) {
    const box = ui.editDynamicFields;
    if (!box) return;
    clearEl(box);

    if (ui.editNoteLabel && ui.editNote) {
      if (category === 'more' && editState.moreSubType === 'note_entry') {
        ui.editNoteLabel.textContent = '筆記內容（最多 500 字）';
        ui.editNote.maxLength = 500;
      } else {
        ui.editNoteLabel.textContent = '備註（最多 120 字）';
        ui.editNote.maxLength = 120;
      }
    }

    if (category === 'feed') {
      box.appendChild(el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '餵奶方式' }, [
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(editState.feedMode === 'bottle'),
          text: '🍼 飲奶量 (ml)',
          onClick: () => { editState.feedMode = 'bottle'; renderEditDynamicFields('feed', record); }
        }),
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(editState.feedMode === 'breast'),
          text: '🤱 親餵',
          onClick: () => { editState.feedMode = 'breast'; renderEditDynamicFields('feed', record); }
        })
      ]));

      if (editState.feedMode === 'bottle') {
        box.appendChild(el('div', { class: 'modal-grid-2' }, [
          el('div', { class: 'form-field' }, [
            el('label', { for: 'edit-feed-ml', text: '食奶量 (ml)' }),
            el('input', {
              id: 'edit-feed-ml',
              type: 'text',
              inputmode: 'numeric',
              value: record && record.amountMl > 0 ? String(record.amountMl) : '120'
            })
          ]),
          el('div', { class: 'form-field' }, [
            el('label', { for: 'edit-feed-dur', text: '時長（分鐘，選填）' }),
            el('input', {
              id: 'edit-feed-dur',
              type: 'text',
              inputmode: 'numeric',
              placeholder: '例：15',
              value: record && record.durationSec ? String(Math.max(1, Math.round(record.durationSec / 60))) : ''
            })
          ])
        ]));

        box.appendChild(el('div', { class: 'milk-type-row', role: 'group', 'aria-label': '奶類' }, [
          ['formula', '配方奶'],
          ['breast_bottle', '母乳瓶餵'],
          ['mixed', '混合']
        ].map(([k, lbl]) => el('button', {
          type: 'button',
          class: 'milk-chip',
          'aria-pressed': String(editState.milkType === k),
          text: lbl,
          onClick: () => { editState.milkType = k; renderEditDynamicFields('feed', record); }
        }))));
      } else {
        box.appendChild(el('div', { class: 'breast-side-grid', role: 'group', 'aria-label': '親餵邊' }, [
          ['left', '左邊'],
          ['right', '右邊'],
          ['both', '兩邊']
        ].map(([k, lbl]) => el('button', {
          type: 'button',
          class: 'breast-side-btn',
          'aria-pressed': String(editState.breastSide === k),
          text: lbl,
          onClick: () => { editState.breastSide = k; renderEditDynamicFields('feed', record); }
        }))));
        box.appendChild(el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-feed-dur', text: '親餵時長（分鐘，選填）' }),
          el('input', {
            id: 'edit-feed-dur',
            type: 'text',
            inputmode: 'numeric',
            placeholder: '例：20',
            value: record && record.durationSec ? String(Math.max(1, Math.round(record.durationSec / 60))) : ''
          })
        ]));
      }
      return;
    }

    if (category === 'sleep') {
      const defStartTs = record && record.startTime ? record.startTime : Date.now() - 60 * 60000;
      const startDatePicker = Utils.createUnifiedDateInput({
        id: 'edit-sleep-start-date',
        value: Utils.toLocalDateKey(defStartTs),
        ariaLabel: '開始瞓覺日期'
      });
      box.appendChild(el('div', { class: 'modal-grid-datetime' }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-sleep-start-time', text: '開始瞓覺時間' }),
          el('input', { id: 'edit-sleep-start-time', type: 'time', value: Utils.formatTimeHM(defStartTs) })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-sleep-start-date', text: '開始日期（支援跨午夜）' }),
          startDatePicker
        ])
      ]));
      box.appendChild(el('div', { class: 'quick-tag-row', role: 'group', 'aria-label': '瞓覺快捷標籤' }, Utils.SLEEP_TAGS.map((tag) =>
        el('button', {
          type: 'button',
          class: 'quick-tag-btn',
          text: '+ ' + tag,
          onClick: () => {
            if (!ui.editNote) return;
            const cur = ui.editNote.value.trim();
            if (!cur.includes(tag)) ui.editNote.value = cur ? (cur + ' ' + tag) : tag;
          }
        })
      )));
      return;
    }

    if (category === 'diaper') {
      box.appendChild(el('div', { class: 'diaper-type-grid', role: 'group', 'aria-label': '尿片類型' }, [
        ['wet', '💧 尿 (濕片)'],
        ['dirty', '💩 大便'],
        ['both', '💧💩 尿＋大便']
      ].map(([k, lbl]) => el('button', {
        type: 'button',
        class: 'diaper-type-btn',
        'aria-pressed': String(editState.diaperType === k),
        text: lbl,
        onClick: () => { editState.diaperType = k; renderEditDynamicFields('diaper', record); }
      }))));

      if (editState.diaperType === 'wet' || editState.diaperType === 'both') {
        box.appendChild(el('span', { class: 'field-label', text: '小便顏色' }));
        box.appendChild(el('div', { class: 'urine-color-grid', role: 'group', 'aria-label': '小便顏色' }, [
          ['clear', '透明', 'swatch-clear'],
          ['pale_yellow', '淡黃', 'swatch-pale-yellow'],
          ['dark_yellow', '深黃 🚨', 'swatch-dark-yellow']
        ].map(([k, lbl, sw]) => el('button', {
          type: 'button',
          class: 'urine-color-btn',
          'data-urine': k,
          'aria-pressed': String(editState.urineColor === k),
          onClick: () => { editState.urineColor = k; renderEditDynamicFields('diaper', record); }
        }, [
          el('span', { class: 'swatch ' + sw, 'aria-hidden': 'true' }),
          el('span', { text: lbl })
        ]))));
        if (editState.urineColor === 'dark_yellow') {
          box.appendChild(el('div', { class: 'alert-banner', role: 'alert', text: '🚨 小便深黃：請留意水份或奶量是否足夠。' }));
        }
      }

      if (editState.diaperType === 'dirty' || editState.diaperType === 'both') {
        box.appendChild(el('span', { class: 'field-label', text: '大便顏色' }));
        box.appendChild(el('div', { class: 'poop-color-grid', role: 'group', 'aria-label': '大便顏色' }, [
          ['yellow', '黃色 (正常)', 'swatch-yellow'],
          ['green', '綠色 (正常)', 'swatch-green'],
          ['brown', '啡色 (正常)', 'swatch-brown'],
          ['abnormal', '淺白/紅 🚨', 'swatch-pale']
        ].map(([k, lbl, sw]) => el('button', {
          type: 'button',
          class: 'poop-color-btn',
          'data-color': k,
          'aria-pressed': String(editState.poopColor === k),
          onClick: () => { editState.poopColor = k; renderEditDynamicFields('diaper', record); }
        }, [
          el('span', { class: 'swatch ' + sw, 'aria-hidden': 'true' }),
          el('span', { text: lbl })
        ]))));
        if (editState.poopColor === 'abnormal') {
          box.appendChild(el('div', { class: 'alert-banner', role: 'alert', text: '🚨 便便顏色異常（淺白／帶紅）：請對照衞生署便便卡並盡早諮詢醫護。' }));
        }
      }

      const hasPhoto = diaperPhotoActions.hasPhoto();
      const fileInput = el('input', {
        id: 'edit-diaper-photo-input',
        type: 'file',
        accept: 'image/*',
        class: 'sr-only',
        onChange: async (e) => {
          const f = e.target.files && e.target.files[0];
          if (f) await diaperPhotoActions.attachFile(f, () => renderEditDynamicFields('diaper', record));
        }
      });

      const statusText = editState.pendingNewPhotoDataUrl
        ? '已揀選新相片（預設隱藏縮圖，按「👁 睇相」預覽）'
        : (hasPhoto ? '已連結 Google Drive 相片（預設隱藏縮圖，按「👁 睇相」開啟）' : '未附相片（可選）');

      const actionBar = el('div', { class: 'photo-action-bar' }, [
        el('label', { for: 'edit-diaper-photo-input', class: 'btn-secondary photo-pick-label', text: hasPhoto ? '📷 更換相片' : '📷 影相／揀相' }),
        hasPhoto ? el('button', {
          type: 'button',
          class: 'btn-mini btn-view-photo',
          text: '👁 睇相',
          onClick: () => diaperPhotoActions.preview()
        }) : null,
        hasPhoto ? el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '移除相片',
          onClick: () => diaperPhotoActions.remove(() => renderEditDynamicFields('diaper', record))
        }) : null
      ]);

      box.appendChild(el('div', { class: 'photo-attach-box' }, [
        fileInput,
        actionBar,
        el('span', { class: 'helper-text', text: statusText })
      ]));
      return;
    }

    if (category === 'health') {
      box.appendChild(el('div', { class: 'health-grid' }, [
        el('div', { class: 'health-box' }, [
          el('label', { for: 'edit-temp', text: '體溫 (°C)' }),
          el('input', { id: 'edit-temp', type: 'text', inputmode: 'decimal', value: record && record.tempC != null ? String(record.tempC) : '' })
        ]),
        el('div', { class: 'health-box' }, [
          el('label', { for: 'edit-weight', text: '體重 (kg)' }),
          el('input', { id: 'edit-weight', type: 'text', inputmode: 'decimal', value: record && record.weightKg != null ? String(record.weightKg) : '' })
        ]),
        el('div', { class: 'health-box' }, [
          el('label', { for: 'edit-height', text: '身高 (cm)' }),
          el('input', { id: 'edit-height', type: 'text', inputmode: 'decimal', value: record && record.heightCm != null ? String(record.heightCm) : '' })
        ]),
        el('div', { class: 'health-box' }, [
          el('label', { for: 'edit-head', text: '頭圍 (cm)' }),
          el('input', { id: 'edit-head', type: 'text', inputmode: 'decimal', value: record && record.headCm != null ? String(record.headCm) : '' })
        ])
      ]));
      return;
    }

    if (category === 'more') {
      const { customTypes } = getState();
      const allMore = Utils.BUILTIN_MORE_TYPES.concat(
        customTypes.filter((c) => !c.deletedAt).map((c) => ({ id: c.id, label: c.label, emoji: c.emoji }))
      );
      const sel = el('select', {
        id: 'edit-more-sub',
        onChange: (e) => {
          editState.moreSubType = e.target.value;
          renderEditDynamicFields('more', record);
        }
      }, allMore.map((m) => el('option', { value: m.id, text: (m.emoji || '⭐') + ' ' + m.label })));
      sel.value = editState.moreSubType;

      box.appendChild(el('div', { class: 'form-field' }, [
        el('label', { for: 'edit-more-sub', text: '項目類型' }),
        sel
      ]));
      box.appendChild(el('div', { class: 'form-field' }, [
        el('label', { for: 'edit-more-detail', text: '補充內容（例：藥名／食物／奶量 ml）' }),
        el('input', { id: 'edit-more-detail', type: 'text', maxlength: '80', value: record && record.detailText ? record.detailText : '' })
      ]));
      if (record && record.growthId) {
        box.appendChild(el('button', {
          type: 'button',
          class: 'btn-secondary btn-full',
          text: '🌱 開啟成長檔案修改完整項目',
          onClick: () => {
            modals.close(ui.modalEdit);
            const subTab = record.subType === 'vaccine' ? 'vaccine' : (record.subType === 'milestone' ? 'milestone' : 'solid');
            actions.switchTab('growth', { subTab });
          }
        }));
      }
    }
  }

  function openEditModal({ record = null, defaultCategory = 'feed', defaultDateKey = '' } = {}) {
    if (!ui.modalEdit) return;
    const isEdit = Boolean(record && record.id);
    const cat = isEdit ? record.category : defaultCategory;
    const refTs = isEdit ? record.timestamp : Date.now();
    const useDate = isEdit
      ? Utils.toLocalDateKey(refTs)
      : (Utils.parseLocalDateKey(defaultDateKey) ? defaultDateKey : Utils.toLocalDateKey(refTs));

    editState.id = isEdit ? record.id : '';
    diaperPhotoActions.reset(isEdit && record.photoId ? record.photoId : null);
    editState.feedMode = isEdit ? (record.feedMode || (record.milkType === 'direct' ? 'breast' : 'bottle')) : 'bottle';
    editState.breastSide = isEdit && record.breastSide ? record.breastSide : 'left';
    editState.milkType = isEdit && record.milkType && record.milkType !== 'direct' ? record.milkType : 'formula';
    editState.diaperType = isEdit && record.diaperType ? record.diaperType : 'wet';
    editState.urineColor = isEdit && record.urineColor ? record.urineColor : 'pale_yellow';
    editState.poopColor = isEdit && record.poopColor ? record.poopColor : 'yellow';
    editState.moreSubType = isEdit && record.subType ? record.subType : 'care';

    if (ui.modalEditTitle) ui.modalEditTitle.textContent = isEdit ? '✏️ 編輯記錄' : '＋ 補錄記錄';
    if (ui.editId) ui.editId.value = editState.id;
    if (ui.editCategory) {
      ui.editCategory.value = cat;
      ui.editCategory.disabled = isEdit;
    }
    if (ui.editTime) ui.editTime.value = Utils.formatTimeHM(refTs);
    syncStaticDateDisplay(ui.editDate, ui.editDateDisplay, useDate);
    if (ui.editNote) ui.editNote.value = isEdit ? (record.note || '') : '';
    if (ui.editError) ui.editError.hidden = true;

    renderEditDynamicFields(cat, record);
    modals.push(ui.modalEdit, { focusEl: ui.editTime });
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    const showErr = (msg) => {
      if (ui.editError) {
        ui.editError.textContent = msg;
        ui.editError.hidden = false;
      }
    };
    if (ui.editError) ui.editError.hidden = true;

    await runAction(async () => {
      const cat = ui.editCategory ? ui.editCategory.value : 'feed';
      const dateVal = ui.editDate ? ui.editDate.value : '';
      const timeVal = ui.editTime ? ui.editTime.value : '';
      if (!dateVal || !timeVal) throw new AppError('請填寫日期與時間', 'VALIDATION');

      const dtParts = dateVal.split('-').map(Number);
      const tmParts = timeVal.split(':').map(Number);
      const ts = new Date(dtParts[0], dtParts[1] - 1, dtParts[2], tmParts[0], tmParts[1], 0, 0).getTime();
      if (!Number.isFinite(ts)) throw new AppError('日期或時間格式無效', 'VALIDATION');

      const { records, customTypes } = getState();
      const existingRec = editState.id ? records.find((r) => r.id === editState.id) : null;
      const now = Date.now();
      const payload = {
        id: existingRec ? existingRec.id : Utils.generateId('bt'),
        category: cat,
        timestamp: ts,
        note: ui.editNote ? ui.editNote.value : '',
        createdAt: existingRec ? existingRec.createdAt : now,
        updatedAt: now,
        deletedAt: null
      };
      if (existingRec && existingRec.growthId) payload.growthId = existingRec.growthId;

      const q = (id) => document.getElementById(id);

      if (cat === 'feed') {
        payload.feedMode = editState.feedMode;
        const durChk = Utils.validateDurationMinutes(q('edit-feed-dur')?.value || '', SHELL_CONSTANTS.FEED_MAX_DURATION_MIN);
        if (!durChk.valid) throw new AppError(durChk.error, 'VALIDATION');
        if (editState.feedMode === 'bottle') {
          const mlChk = Utils.validateAmount(q('edit-feed-ml')?.value || '', editState.milkType);
          if (!mlChk.valid) throw new AppError(mlChk.error, 'VALIDATION');
          payload.amountMl = mlChk.amountMl;
          payload.milkType = editState.milkType;
          payload.breastSide = null;
        } else {
          payload.amountMl = 0;
          payload.milkType = 'direct';
          payload.breastSide = editState.breastSide;
        }
        if (durChk.durationSec) {
          payload.endTime = ts;
          payload.startTime = ts - durChk.durationSec * 1000;
          payload.durationSec = durChk.durationSec;
        } else {
          payload.startTime = null;
          payload.endTime = null;
          payload.durationSec = null;
        }
      } else if (cat === 'sleep') {
        const sDate = q('edit-sleep-start-date')?.value;
        const sTime = q('edit-sleep-start-time')?.value;
        if (!sDate || !sTime) throw new AppError('請填寫開始瞓覺日期及時間', 'VALIDATION');
        const sd = sDate.split('-').map(Number);
        const st = sTime.split(':').map(Number);
        const startTs = new Date(sd[0], sd[1] - 1, sd[2], st[0], st[1], 0, 0).getTime();
        if (ts <= startTs) throw new AppError('起身時間必須遲過開始瞓覺時間', 'VALIDATION');
        if ((ts - startTs) > Utils.MAX_DURATION_MIN * 60000) throw new AppError('單次瞓覺時長不可超過 24 小時', 'VALIDATION');
        payload.startTime = startTs;
        payload.endTime = ts;
        payload.durationSec = Math.round((ts - startTs) / 1000);
        payload.sleepKind = Utils.classifySleepKind(startTs);
      } else if (cat === 'diaper') {
        payload.diaperType = editState.diaperType;
        payload.urineColor = (editState.diaperType === 'wet' || editState.diaperType === 'both') ? editState.urineColor : null;
        payload.poopColor = (editState.diaperType === 'dirty' || editState.diaperType === 'both') ? editState.poopColor : null;
        const nextPhotoId = await diaperPhotoActions.commitForSave(ts);
        if (nextPhotoId) payload.photoId = nextPhotoId;
      } else if (cat === 'health') {
        const tChk = Utils.validateDecimalRange(q('edit-temp')?.value, 34, 42.5, '體溫');
        const wChk = Utils.validateDecimalRange(q('edit-weight')?.value, 0.5, 30, '體重');
        const hChk = Utils.validateDecimalRange(q('edit-height')?.value, 25, 130, '身高');
        const hdChk = Utils.validateDecimalRange(q('edit-head')?.value, 20, 65, '頭圍');
        const firstErr = [tChk, wChk, hChk, hdChk].find((c) => !c.valid);
        if (firstErr) throw new AppError(firstErr.error, 'VALIDATION');
        if (tChk.value == null && wChk.value == null && hChk.value == null && hdChk.value == null) {
          throw new AppError('請至少輸入體溫、體重、身高或頭圍其中一項', 'VALIDATION');
        }
        payload.tempC = tChk.value;
        payload.weightKg = wChk.value;
        payload.heightCm = hChk.value;
        payload.headCm = hdChk.value;
      } else if (cat === 'more') {
        const subId = q('edit-more-sub')?.value || 'care';
        const allMore = Utils.BUILTIN_MORE_TYPES.concat(customTypes.filter((c) => !c.deletedAt));
        const found = allMore.find((m) => m.id === subId);
        payload.subType = subId;
        payload.subLabel = found ? found.label : '自定義';
        payload.subEmoji = found ? found.emoji : '⭐';
        payload.detailText = q('edit-more-detail')?.value || '';
      }

      await actions.saveRecord(payload, existingRec ? '✅ 已儲存修改' : '✅ 已補錄記錄');
      await modals.close(ui.modalEdit);
    }, {
      silentError: true,
      onError: (_, msg) => showErr(msg)
    });
  }

  function bindEditEvents() {
    if (editEventsBound) return;
    editEventsBound = true;

    ui.editCategory?.addEventListener('change', (e) => renderEditDynamicFields(e.target.value, null));
    ui.editForm?.addEventListener('submit', handleEditSubmit);
    ui.btnCloseEdit?.addEventListener('click', () => modals.close(ui.modalEdit));
    ui.btnCancelEdit?.addEventListener('click', () => modals.close(ui.modalEdit));
    ui.editDate?.addEventListener('change', (e) => syncStaticDateDisplay(ui.editDate, ui.editDateDisplay, e.target.value));
    ui.editDate?.addEventListener('click', () => {
      if (typeof ui.editDate.showPicker === 'function') {
        try { ui.editDate.showPicker(); } catch (_) {}
      }
    });

    ui.btnCloseGallery?.addEventListener('click', () => modals.close(ui.modalPhotoGallery));
    ui.btnGalleryDone?.addEventListener('click', () => modals.close(ui.modalPhotoGallery));
    ui.btnGalPrev?.addEventListener('click', () => renderDiaperGalleryDate(Utils.shiftDateKey(galleryDateKey, -1)));
    ui.btnGalNext?.addEventListener('click', () => renderDiaperGalleryDate(Utils.shiftDateKey(galleryDateKey, 1)));
    ui.btnGalToday?.addEventListener('click', () => renderDiaperGalleryDate(Utils.toLocalDateKey(Date.now())));
    ui.inputGalDate?.addEventListener('change', (e) => renderDiaperGalleryDate(e.target.value));
    ui.inputGalDate?.addEventListener('click', () => {
      if (typeof ui.inputGalDate.showPicker === 'function') {
        try { ui.inputGalDate.showPicker(); } catch (_) {}
      }
    });

    ui.btnClosePhoto?.addEventListener('click', () => modals.close(ui.modalPhoto));
    ui.btnPhotoDone?.addEventListener('click', () => modals.close(ui.modalPhoto));
    ui.btnPhotoShare?.addEventListener('click', () => diaperPhotoActions.shareCurrentViewerPhoto());
  }

  return {
    bindEditEvents,
    openPhotoViewer,
    openDiaperGalleryModal,
    openEditModal
  };
}
