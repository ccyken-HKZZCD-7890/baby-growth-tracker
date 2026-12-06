/* ==========================================================================
   BB成長記錄表 v1.2.1 — core/shell-modals.js
   職責：集中管理全站 6 大共用彈窗，讓 core/app-shell.js 保持精簡清晰
   1. 全尺寸高清睇相（Layer 2）＋ 當日換片相簿（Layer 1，含 galleryLoadSeq 防競態）
   2. 編輯／補錄記錄彈窗（內置統一 diaperPhotoActions 管理壓縮、預覽、移除與儲存）
   3. 雙雲端同步、Drive 冷封存與空間保養彈窗
   4. 分享與 CSV 匯出彈窗
   5. 交更便條與自定義項目管理彈窗
   ========================================================================== */

import * as Utils from './utils.js';
import {
  SHELL_CONSTANTS,
  AppError,
  runAction,
  syncStaticDateDisplay,
  copyTextSafe,
  downloadBlobFile
} from './shell-ui.js';

const { el, clearEl } = Utils;

export function createShellModals({
  ui,
  modals,
  db,
  getSync,
  getPhoto,
  getState,
  actions
}) {
  let shareRange = 'today';
  let archiveDays = SHELL_CONSTANTS.DEFAULT_ARCHIVE_DAYS;
  let currentPhotoShareData = { dataUrl: '', fileName: '' };
  let galleryDateKey = Utils.toLocalDateKey(Date.now());
  let galleryLoadSeq = 0;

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

  /* ========================================================================
     Diaper Photo Actions (Unified Single-Pass Compress, Preview, Remove & Share)
     ======================================================================== */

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

  /* ========================================================================
     1. Fullscreen Photo Viewer (Layer 2) & Day Diaper Album (Layer 1)
     ======================================================================== */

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

  /* ========================================================================
     2. Edit / Backfill Record Modal
     ======================================================================== */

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

  /* ========================================================================
     3. Sync, Drive Cold Archive & Space Care Modal
     ======================================================================== */

  function updateArchiveButtonText() {
    document.querySelectorAll('.archive-cutoff-pill').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(Number(btn.getAttribute('data-days')) === archiveDays));
    });
    if (ui.btnArchivePurge) {
      ui.btnArchivePurge.textContent = '📦 封存超過 ' + archiveDays + ' 日舊資料上 Google Drive 並清理本機';
    }
  }

  async function refreshSyncModalInfo() {
    const sync = getSync();
    const cfg = await db.getSyncConfig();
    const report = await db.getStorageReport();

    if (ui.inputSyncUrl) ui.inputSyncUrl.value = cfg.url || '';
    if (ui.inputSyncSecret) ui.inputSyncSecret.value = cfg.secret || '';
    if (ui.inputSyncDevice) ui.inputSyncDevice.value = cfg.deviceName || '';

    if (ui.syncStatusBox) {
      if (!sync || !sync.isConfigured()) {
        ui.syncStatusBox.textContent = '目前為純離線單機模式（全部資料安全存於本機統一 IndexedDB，無 5MB 限制）。';
      } else {
        const lastStr = cfg.lastSyncAt ? Utils.toLocalDateKey(cfg.lastSyncAt) + ' ' + Utils.formatTimeHM(cfg.lastSyncAt) : '尚未完成';
        const bakStr = cfg.lastBackupAt ? Utils.toLocalDateKey(cfg.lastBackupAt) + ' ' + Utils.formatTimeHM(cfg.lastBackupAt) : '尚未執行';
        const errStr = sync.getLastError() ? '｜異常：' + sync.getLastError() : '';
        ui.syncStatusBox.textContent = '🟢 已連線雙雲端｜上次同步：' + lastStr + '｜雲端快照：' + bakStr + errStr;
      }
    }

    if (ui.storageReportBox) {
      ui.storageReportBox.textContent =
        '💾 本機熱資料：' + report.activeRecords + ' 筆日常 ＋ ' + report.growthCount + ' 項成長檔案（約 ' + report.textKb + ' KB）' +
        (report.softDeletedRecords > 0 ? ' · 含 ' + report.softDeletedRecords + ' 筆待清理軟刪除' : '') +
        '\n📷 本機相片快取：' + report.photoStats.uploadedCount + ' / ' + report.photoStats.limit + ' 張（約 ' + report.photoStats.approxMb + ' MB）' +
        (report.photoStats.pendingCount > 0 ? ' · ' + report.photoStats.pendingCount + ' 張待上傳 Drive' : '');
      ui.storageReportBox.style.whiteSpace = 'pre-line';
    }

    updateArchiveButtonText();
  }

  async function openSyncModal() {
    if (!ui.modalSync) return;
    modals.push(ui.modalSync, { focusEl: ui.btnCloseSync });
    await refreshSyncModalInfo();
  }

  /* ========================================================================
     4. Share, Handover & Custom Types Manager Modals
     ======================================================================== */

  function getShareRecords() {
    const st = getState();
    const filtered = Utils.filterRecords(st.records, {
      category: 'all',
      range: shareRange,
      selectedDateKey: st.selectedDateKey
    });
    const labels = {
      today: '今日 ' + Utils.toLocalDateKey(Date.now()),
      '3d': '最近 3 日',
      selected: '指定日子 ' + st.selectedDateKey,
      all: '本機全部熱記錄'
    };
    return { records: filtered, label: labels[shareRange] || '記錄' };
  }

  function updateShareModalInfo() {
    document.querySelectorAll('.share-range-pill').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-range') === shareRange));
    });
    const { records, label } = getShareRecords();
    if (ui.shareRangeInfo) {
      ui.shareRangeInfo.textContent = '範圍：' + label + '（共 ' + records.length + ' 筆記錄）';
    }
  }

  function openShareModal() {
    if (!ui.modalShare) return;
    updateShareModalInfo();
    modals.push(ui.modalShare, { focusEl: ui.btnCloseShare });
  }

  function openHandoverModal() {
    if (!ui.modalHandover) return;
    const { handover } = getState();
    if (ui.inputHandoverText) ui.inputHandoverText.value = (handover && handover.text) || '';
    modals.push(ui.modalHandover, { focusEl: ui.inputHandoverText });
  }

  function renderCustomManagerList() {
    if (!ui.customItemsList) return;
    clearEl(ui.customItemsList);
    const { customTypes } = getState();
    const active = customTypes.filter((c) => !c.deletedAt);
    if (active.length === 0) {
      ui.customItemsList.appendChild(el('p', { class: 'helper-text', text: '暫未新增自定義項目。' }));
      return;
    }
    active.forEach((item) => {
      ui.customItemsList.appendChild(el('div', { class: 'custom-row' }, [
        el('span', { text: (item.emoji || '⭐') + ' ' + item.label }),
        el('button', {
          type: 'button',
          class: 'btn-mini btn-row-delete',
          text: '刪除',
          onClick: async () => {
            await runAction(async () => {
              const latest = getState().customTypes;
              const next = latest.map((c) =>
                c.id === item.id ? { ...c, deletedAt: Date.now(), updatedAt: Date.now() } : c
              );
              await actions.updateCustomTypes(next);
              renderCustomManagerList();
            }, { toast: actions.toast, successMessage: '已移除自定義項目：' + item.label });
          }
        })
      ]));
    });
  }

  function openCustomManagerModal() {
    if (!ui.modalCustom) return;
    if (ui.inputCustomName) ui.inputCustomName.value = '';
    if (ui.inputCustomEmoji) ui.inputCustomEmoji.value = '';
    if (ui.customError) ui.customError.hidden = true;
    renderCustomManagerList();
    modals.push(ui.modalCustom, { focusEl: ui.inputCustomName });
  }

  /* ========================================================================
     5. Bind All Modal Events Once
     ======================================================================== */

  function bindModalEvents() {
    // Edit Modal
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

    // Dynamic Modal
    ui.btnCloseDynamic?.addEventListener('click', () => modals.closeDynamic());

    // Handover Modal
    document.querySelectorAll('.handover-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tag = btn.getAttribute('data-preset') || '';
        const ta = ui.inputHandoverText;
        if (!ta) return;
        const cur = ta.value.trim();
        if (!cur.includes(tag)) ta.value = (cur ? cur + '、' + tag : tag).slice(0, 120);
        ta.focus();
      });
    });

    ui.handoverForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await runAction(async () => {
        const sync = getSync();
        const cfg = sync ? sync.getConfig() : { deviceName: '' };
        const text = Utils.sanitizeText(ui.inputHandoverText ? ui.inputHandoverText.value : '', 120);
        await actions.updateHandover({
          text,
          author: cfg.deviceName || '',
          done: false,
          updatedAt: Date.now()
        }, text ? '📌 已更新交更便條' : '已清空交更便條');
        await modals.close(ui.modalHandover);
      }, { toast: actions.toast });
    });

    ui.btnClearHandover?.addEventListener('click', async () => {
      await runAction(async () => {
        await actions.updateHandover(Utils.createEmptyHandover(Date.now()), '已清空交更便條');
        await modals.close(ui.modalHandover);
      }, { toast: actions.toast });
    });
    ui.btnCloseHandover?.addEventListener('click', () => modals.close(ui.modalHandover));

    // Sync & Drive Archive Modal
    ui.btnCloseSync?.addEventListener('click', () => modals.close(ui.modalSync));

    ui.btnSaveSyncCfg?.addEventListener('click', async () => {
      const btn = ui.btnSaveSyncCfg;
      btn.disabled = true;
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const url = ui.inputSyncUrl ? ui.inputSyncUrl.value.trim() : '';
          const secret = ui.inputSyncSecret ? ui.inputSyncSecret.value.trim() : '';
          const deviceName = ui.inputSyncDevice ? ui.inputSyncDevice.value.trim() : '';
          if (!/^https:\/\/script\.google\.com\//.test(url) || !secret) {
            throw new AppError('請輸入正確嘅 Google Apps Script /exec 網址及家庭密碼');
          }
          const prev = sync.getConfig();
          await sync.saveConfig({ ...prev, url, secret, deviceName, dirty: true, growthDirty: true });
          const res = await sync.syncNow({ silent: false, includeGrowth: true });
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('連線失敗：' + (res.error || '請檢查網址或密碼'));
        }, { toast: actions.toast, successMessage: '✅ 雙雲端連線成功並已完成同步！' });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnSyncNow?.addEventListener('click', async () => {
      const btn = ui.btnSyncNow;
      btn.disabled = true;
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.syncNow({ silent: false, includeGrowth: true });
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError(res.error || '同步失敗');
        }, { toast: actions.toast, successMessage: '✅ 已完成即時同步' });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnCopyInvite?.addEventListener('click', async () => {
      await runAction(async () => {
        const sync = getSync();
        const cfg = sync ? sync.getConfig() : {};
        const code = Utils.encodeFamilyInvite(cfg.url, cfg.secret);
        if (!code) throw new AppError('請先儲存 Google 同步設定');
        const ok = await copyTextSafe(code);
        if (!ok) throw new AppError('複製失敗，請手動複製');
      }, { toast: actions.toast, successMessage: '📩 已複製家庭邀請碼，可貼去 WhatsApp 畀家人！' });
    });

    ui.btnDisconnectSync?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '停用雲端同步？',
        desc: '停用後 App 會切回純離線單機模式，本機 IndexedDB 及雲端資料均不會被刪除。',
        okText: '停用',
        cancelText: '保留'
      });
      if (!yes) return;
      await runAction(async () => {
        const sync = getSync();
        if (sync) await sync.disconnect();
        await refreshSyncModalInfo();
      }, { toast: actions.toast, successMessage: '已停用雲端同步，切回單機模式' });
    });

    ui.btnApplyInvite?.addEventListener('click', async () => {
      await runAction(async () => {
        const sync = getSync();
        if (!sync) throw new AppError('同步引擎尚未就緒');
        const decoded = Utils.decodeFamilyInvite(ui.inputInviteCode ? ui.inputInviteCode.value : '');
        if (!decoded.valid) throw new AppError(decoded.error);
        const prev = sync.getConfig();
        await sync.saveConfig({ ...prev, url: decoded.url, secret: decoded.secret, dirty: true, growthDirty: true });
        if (ui.inputInviteCode) ui.inputInviteCode.value = '';
        const res = await sync.syncNow({ silent: false, includeGrowth: true });
        await refreshSyncModalInfo();
        if (!res.ok) throw new AppError('連線異常：' + (res.error || ''));
      }, { toast: actions.toast, successMessage: '✅ 已成功加入家庭同步！' });
    });

    ui.btnClearPhotoCache?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '清空本機相片快取？',
        desc: '只會清除已經安全上傳至 Google Drive 嘅本機相片暫存以釋放手機空間；未上傳相片及 Google Drive 原圖 100% 保留。',
        okText: '立即清空',
        cancelText: '取消',
        danger: false
      });
      if (!yes) return;
      await runAction(async () => {
        const count = await db.clearUploadedPhotoCache();
        await refreshSyncModalInfo();
        actions.toast(count > 0 ? '🧹 已清空 ' + count + ' 張本機相片快取' : '本機目前沒有可清理嘅已上傳相片快取');
      }, { toast: actions.toast });
    });

    ui.btnClearAllGrowth?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '清空所有成長檔案？',
        desc: '會清除全部加固食物、發展里程碑、疫苗接種記錄及相關時間線連動項目（如已連雙雲端亦會同步清除）；日常食奶、瞓覺、換片及生長曲線體重身高記錄唔會受影響。',
        okText: '確認清空',
        cancelText: '取消',
        danger: true
      });
      if (!yes) return;
      await runAction(async () => {
        if (typeof actions.clearAllGrowth !== 'function') throw new AppError('清空功能尚未就緒');
        const res = await actions.clearAllGrowth();
        await refreshSyncModalInfo();
        actions.toast(res.clearedGrowth > 0 ? '🗑️ 已清空 ' + res.clearedGrowth + ' 項成長檔案' : '目前沒有需要清空嘅成長檔案');
      }, { toast: actions.toast });
    });

    ui.btnCloudBackupNow?.addEventListener('click', async () => {
      const btn = ui.btnCloudBackupNow;
      btn.disabled = true;
      actions.toast('☁️ 正在寫入全庫快照至 Google Drive…');
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.runCloudBackup();
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('雲端備份失敗：' + (res.error || ''));
          actions.toast('✅ 已備份 ' + res.recordCount + ' 筆記錄＋' + res.growthCount + ' 項成長檔案至 Drive！');
        }, { toast: actions.toast });
      } finally {
        btn.disabled = false;
      }
    });

    ui.btnCloudRestoreNow?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '從 Google Drive 雲端快照還原？',
        desc: '系統會讀取「BB成長記錄_雲端資料庫/backup-latest.json」，無損合併並復原誤刪記錄、成長檔案、BB 出生資料、媽媽袋清單及尿片格價存貨（本機較新嘅資料亦會保留）。確定繼續？',
        okText: '開始還原',
        cancelText: '取消',
        danger: false
      });
      if (!yes) return;
      const btn = ui.btnCloudRestoreNow;
      btn.disabled = true;
      actions.toast('📥 正在從 Google Drive 讀取雲端快照…');
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.restoreFromCloudBackup();
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('雲端還原失敗：' + (res.error || ''));
          actions.toast('✅ 已從雲端快照還原！（復原／合併 ' + res.restoredRecords + ' 筆記錄・現共 ' + res.totalRecords + ' 筆）');
        }, { toast: actions.toast });
      } finally {
        btn.disabled = false;
      }
    });

    document.querySelectorAll('.archive-cutoff-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        archiveDays = Number(btn.getAttribute('data-days')) || SHELL_CONSTANTS.DEFAULT_ARCHIVE_DAYS;
        updateArchiveButtonText();
      });
    });

    ui.btnArchivePurge?.addEventListener('click', async () => {
      const yes = await modals.openConfirm({
        title: '封存舊資料上 Google Drive？',
        desc: '系統會先將全部最新資料備份成 backup-latest.json，並把超過 ' + archiveDays + ' 日前嘅記錄按月份歸檔至 Google Drive「BB成長記錄_雲端資料庫」，再同步清理本機與試算表（含已刪除殘留）。確定繼續？',
        okText: '開始封存',
        cancelText: '取消'
      });
      if (!yes) return;
      const btn = ui.btnArchivePurge;
      btn.disabled = true;
      actions.toast('📦 正在封存至 Google Drive，請稍候…');
      try {
        await runAction(async () => {
          const sync = getSync();
          if (!sync) throw new AppError('同步引擎尚未就緒');
          const res = await sync.archiveToDriveAndPurge(archiveDays);
          await refreshSyncModalInfo();
          if (!res.ok) throw new AppError('封存失敗：' + (res.error || ''));
          const mInfo = res.archivedMonths.length > 0 ? '（已歸檔月份：' + res.archivedMonths.join(', ') + '）' : '';
          actions.toast('✅ 封存完成！已歸檔 ' + res.removedOldCount + ' 筆舊記錄、清走 ' + res.removedDeletedCount + ' 筆殘留' + mInfo);
        }, { toast: actions.toast });
      } finally {
        btn.disabled = false;
      }
    });

    // Share Modal
    ui.btnCloseShare?.addEventListener('click', () => modals.close(ui.modalShare));
    document.querySelectorAll('.share-range-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        shareRange = btn.getAttribute('data-range') || 'today';
        updateShareModalInfo();
      });
    });

    ui.btnCopyText?.addEventListener('click', async () => {
      await runAction(async () => {
        const { records, label } = getShareRecords();
        const ok = await copyTextSafe(Utils.buildShareText(records, label));
        if (!ok) throw new AppError('複製失敗');
      }, { toast: actions.toast, successMessage: '💬 已複製記錄文字，可直接貼去 WhatsApp' });
    });

    ui.btnNativeShare?.addEventListener('click', async () => {
      await runAction(async () => {
        const { records, label } = getShareRecords();
        const text = Utils.buildShareText(records, label);
        if (navigator.share) {
          try {
            await navigator.share({ title: 'BB成長記錄表（' + label + '）', text });
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }
        const ok = await copyTextSafe(text);
        if (!ok) throw new AppError('分享失敗');
        actions.toast('此瀏覽器不支援系統分享，已為你複製文字');
      }, { toast: actions.toast });
    });

    ui.btnExportCsv?.addEventListener('click', () => {
      runAction(async () => {
        const { records } = getShareRecords();
        const blob = new Blob([Utils.buildCsv(records)], { type: 'text/csv;charset=utf-8' });
        downloadBlobFile(blob, 'bb-records-' + Utils.toLocalDateKey(Date.now()) + '.csv');
      }, { toast: actions.toast, successMessage: '📊 已匯出 CSV 表格' });
    });

    ui.btnShareGotoCloud?.addEventListener('click', async () => {
      await modals.close(ui.modalShare);
      await openSyncModal();
    });

    ui.btnExportJson?.addEventListener('click', () => {
      runAction(async () => {
        const st = getState();
        const sync = getSync();
        const cfg = sync ? sync.getConfig() : { deviceName: '' };
        const payload = Utils.buildFullBackupPayload({
          records: st.records,
          growth: st.growth,
          timers: st.timers,
          customTypes: st.customTypes,
          handover: st.handover,
          babyProfile: st.babyProfile,
          bagChecklist: st.bagChecklist,
          diaperTracker: st.diaperTracker,
          deviceName: cfg.deviceName || '本機匯出'
        });
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        downloadBlobFile(blob, 'bb-full-backup-' + Utils.toLocalDateKey(Date.now()) + '.json');
      }, { toast: actions.toast, successMessage: '📦 已匯出本機全庫 JSON 備份檔' });
    });

    ui.inputImportJson?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      await runAction(async () => {
        const rawText = await file.text();
        const preview = Utils.parseAndMergeBackupSnapshot(getState(), rawText, Date.now());
        if (!preview.valid) throw new AppError(preview.error || 'JSON 備份檔無效');

        const yes = await modals.openConfirm({
          title: '匯入 JSON 備份還原？',
          desc: '即將無損合併此備份檔（可復原／新增 ' + preview.restoredRecords + ' 筆日常記錄及 ' + preview.restoredGrowth + ' 項成長檔案，同時保留本機現有較新資料）。確定匯入？',
          okText: '確定匯入',
          cancelText: '取消',
          danger: false
        });
        if (!yes) return;

        const res = await actions.restoreFromBackupJson(rawText);
        if (!res || !res.valid) throw new AppError((res && res.error) || '匯入備份失敗');
        await modals.close(ui.modalShare);
        actions.toast('✅ 已成功匯入還原！（現共 ' + Utils.getActiveRecords(res.records).length + ' 筆有效記錄）');
      }, { toast: actions.toast });
    });

    // Custom Types Modal
    ui.btnCloseCustom?.addEventListener('click', () => modals.close(ui.modalCustom));
    ui.customAddForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (ui.customError) ui.customError.hidden = true;
      const name = Utils.sanitizeText(ui.inputCustomName ? ui.inputCustomName.value : '', 16);
      const emoji = Utils.sanitizeText((ui.inputCustomEmoji ? ui.inputCustomEmoji.value : '') || '⭐', 4) || '⭐';
      if (!name) {
        if (ui.customError) {
          ui.customError.textContent = '請輸入自定義項目名稱';
          ui.customError.hidden = false;
        }
        return;
      }
      await runAction(async () => {
        const item = Utils.normalizeCustomType({ label: name, emoji, updatedAt: Date.now() });
        const latest = getState().customTypes;
        await actions.updateCustomTypes(latest.concat([item]));
        if (ui.inputCustomName) ui.inputCustomName.value = '';
        if (ui.inputCustomEmoji) ui.inputCustomEmoji.value = '';
        renderCustomManagerList();
      }, { toast: actions.toast, successMessage: '已新增自定義項目：' + name });
    });

    // Gallery & Photo Viewer Modals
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

    // Confirm Modal
    ui.btnCloseConfirm?.addEventListener('click', () => modals.resolveTopConfirm(false));
    ui.btnConfirmCancel?.addEventListener('click', () => modals.resolveTopConfirm(false));
    ui.btnConfirmOk?.addEventListener('click', () => modals.resolveTopConfirm(true));
  }

  return {
    bindModalEvents,
    openEditModal,
    openSyncModal,
    openShareModal,
    openHandoverModal,
    openCustomManagerModal,
    openPhotoViewer,
    openDiaperGalleryModal
  };
}