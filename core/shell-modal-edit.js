/* ==========================================================================
   BB成長記錄表 v1.5.7 — core/shell-modal-edit.js（編輯／睇相／換片相簿懶加載模組）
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
  let photoViewerSeq = 0;
  let editEventsBound = false;

  const editState = {
    id: '',
    existingPhotoId: null,
    pendingNewPhotoCompressed: null,
    pendingNewPhotoDataUrl: '',
    photoRemoved: false,
    feedMode: 'bottle',
    feedAmountMl: '',
    breastSide: 'left',
    milkType: 'formula',
    diaperType: 'wet',
    urineColor: 'pale_yellow',
    poopColor: 'yellow',
    moreSubType: 'care',
    pumpSide: 'both',
    pumpLeftMl: '',
    pumpRightMl: '',
    pumpMin: '',
    timeAnchor: 'end',
    feedStartDateKey: '',
    feedEndDateKey: '',
    feedStartTimeVal: '',
    feedEndTimeVal: '',
    feedDurVal: '',
    feedEndTouched: false,
    isSyncingTime: false,
    focusPhoto: false
  };

  function combineDateTimeMs(dateKey, timeHM) {
    if (!dateKey || !timeHM) return null;
    const dtParts = String(dateKey).split('-').map(Number);
    const tmParts = String(timeHM).split(':').map(Number);
    if (dtParts.length !== 3 || tmParts.length < 2) return null;
    const ts = new Date(dtParts[0], dtParts[1] - 1, dtParts[2], tmParts[0], tmParts[1], 0, 0).getTime();
    return Number.isFinite(ts) ? ts : null;
  }

  function resolveFeedCrossMidnightEnd(sMs, eMs, sDateKey, eDateKey, endTimeVal) {
    if (sMs == null || eMs == null || sMs <= eMs || sDateKey !== eDateKey) {
      return { endMs: eMs, endDateKey: eDateKey };
    }
    const nextKey = Utils.shiftDateKey(eDateKey, 1);
    const nextMs = combineDateTimeMs(nextKey, endTimeVal);
    if (nextMs != null && nextMs - sMs <= SHELL_CONSTANTS.FEED_MAX_DURATION_MIN * 60000) {
      return { endMs: nextMs, endDateKey: nextKey };
    }
    return { endMs: eMs, endDateKey: eDateKey };
  }

  function updateEditTimeLabels(category) {
    if (ui.editTimeField) ui.editTimeField.hidden = (category === 'feed');
    if (category === 'feed') {
      if (ui.editDateLabel) ui.editDateLabel.textContent = '日期（預設當日）';
      return;
    }
    const isSleep = category === 'sleep';
    if (ui.editTimeLabel) ui.editTimeLabel.textContent = isSleep ? '結束時間' : '時間';
    if (ui.editDateLabel) ui.editDateLabel.textContent = isSleep ? '結束日期（預設當日）' : '日期（預設當日）';
  }

  function updateTimePreview(category) {
    const preview = document.getElementById('edit-time-preview');
    if (!preview) return;
    const baseDate = ui.editDate ? ui.editDate.value : '';

    if (category === 'feed') {
      const startEl = document.getElementById('edit-feed-start-time');
      const endEl = document.getElementById('edit-feed-end-time');
      const startTimeVal = startEl ? startEl.value.trim() : '';
      const endTimeVal = endEl ? endEl.value.trim() : '';

      if (!startTimeVal && !endTimeVal) {
        preview.classList.remove('is-warn');
        preview.textContent = '💡 填「開始」或「結束」其中一個，再填「用時」即自動計埋另一個';
        return;
      }
      if (!startTimeVal || !endTimeVal) {
        const picked = startTimeVal || endTimeVal;
        preview.classList.remove('is-warn');
        preview.textContent = '⏱️ 單點記錄：' + picked + '（再填「用時」就會自動計另一端）';
        return;
      }

      const sDate = editState.feedStartDateKey || baseDate;
      const eDate = editState.feedEndDateKey || baseDate;
      let startMs = combineDateTimeMs(sDate, startTimeVal);
      let endMs = resolveFeedCrossMidnightEnd(startMs, combineDateTimeMs(eDate, endTimeVal), sDate, eDate, endTimeVal).endMs;
      if (startMs == null || endMs == null || endMs <= startMs) {
        preview.classList.add('is-warn');
        preview.textContent = '⚠️ 結束時間必須遲過開始時間';
        return;
      }
      const diffMin = Math.round((endMs - startMs) / 60000);
      if (diffMin > SHELL_CONSTANTS.FEED_MAX_DURATION_MIN) {
        preview.classList.add('is-warn');
        preview.textContent = '⚠️ 單次食奶時長不可超過 ' + SHELL_CONSTANTS.FEED_MAX_DURATION_MIN + ' 分鐘';
        return;
      }
      const crossDay = Utils.toLocalDateKey(startMs) !== Utils.toLocalDateKey(endMs);
      preview.classList.remove('is-warn');
      preview.textContent = '⏱️ ' + Utils.formatTimeHM(startMs) + ' → ' + Utils.formatTimeHM(endMs) +
        '（共 ' + Utils.formatDurationLabel(Math.round((endMs - startMs) / 1000)) + '）' +
        (crossDay ? ' · 跨日' : '');
      return;
    }

    const endMs = combineDateTimeMs(baseDate, ui.editTime ? ui.editTime.value : '');

    if (category === 'sleep') {
      const sDateEl = document.getElementById('edit-sleep-start-date');
      const sTimeEl = document.getElementById('edit-sleep-start-time');
      const startMs = combineDateTimeMs(sDateEl?.value || '', sTimeEl?.value || '');
      if (startMs == null || endMs == null) {
        preview.classList.add('is-warn');
        preview.textContent = '⚠️ 請填寫開始及結束時間';
        return;
      }
      if (endMs <= startMs) {
        preview.classList.add('is-warn');
        preview.textContent = '⚠️ 起身時間必須遲過開始瞓覺時間';
        return;
      }
      const diffMs = endMs - startMs;
      if (diffMs > Utils.MAX_DURATION_MIN * 60000) {
        preview.classList.add('is-warn');
        preview.textContent = '⚠️ 單次瞓覺時長不可超過 24 小時';
        return;
      }
      const crossDay = Utils.toLocalDateKey(startMs) !== Utils.toLocalDateKey(endMs);
      preview.classList.remove('is-warn');
      preview.textContent = '⏱️ ' + Utils.formatTimeHM(startMs) + ' → ' + Utils.formatTimeHM(endMs) +
        '（共 ' + Utils.formatDurationLabel(Math.round(diffMs / 1000)) + '）' +
        (crossDay ? ' · 跨日' : '');
    }
  }

  function syncEditTimeFields(changedField) {
    if (editState.isSyncingTime) return;
    const cat = ui.editCategory ? ui.editCategory.value : 'feed';
    if (cat !== 'feed' && cat !== 'sleep') return;

    const q = (id) => document.getElementById(id);
    editState.isSyncingTime = true;
    try {
      if (cat === 'feed') {
        const baseDate = ui.editDate?.value || Utils.toLocalDateKey(Date.now());
        const startEl = q('edit-feed-start-time');
        const endEl = q('edit-feed-end-time');
        const durEl = q('edit-feed-dur');
        const startTimeVal = startEl ? startEl.value.trim() : '';
        const endTimeVal = endEl ? endEl.value.trim() : '';
        const durRaw = durEl ? durEl.value.trim() : '';
        const durationMin = /^\d+$/.test(durRaw) && Number(durRaw) > 0 ? Number(durRaw) : null;

        if (changedField === 'duration' && durRaw === '') {
          editState.feedDurVal = '';
          updateTimePreview('feed');
          return;
        }

        let sDateKey = editState.feedStartDateKey || baseDate;
        let eDateKey = editState.feedEndDateKey || baseDate;
        let startMs = startTimeVal ? combineDateTimeMs(sDateKey, startTimeVal) : null;
        let endMs = endTimeVal ? combineDateTimeMs(eDateKey, endTimeVal) : null;

        if (startMs != null && endMs != null && startMs > endMs && sDateKey === eDateKey) {
          if (changedField === 'start') {
            const prevKey = Utils.shiftDateKey(baseDate, -1);
            const prevMs = combineDateTimeMs(prevKey, startTimeVal);
            if (prevMs != null && endMs - prevMs <= SHELL_CONSTANTS.FEED_MAX_DURATION_MIN * 60000) {
              sDateKey = prevKey;
              startMs = prevMs;
            }
          } else if (changedField === 'end') {
            const wrapped = resolveFeedCrossMidnightEnd(startMs, endMs, sDateKey, eDateKey, endTimeVal);
            eDateKey = wrapped.endDateKey;
            endMs = wrapped.endMs;
          }
        }

        let anchor = editState.timeAnchor;
        if (changedField === 'start') {
          anchor = 'start';
          if (durationMin == null && !editState.feedEndTouched) {
            editState.timeAnchor = 'start';
            editState.feedStartTimeVal = startTimeVal;
            editState.feedStartDateKey = sDateKey;
            updateTimePreview('feed');
            return;
          }
        } else if (changedField === 'end') {
          anchor = 'end';
          editState.feedEndTouched = true;
        } else if (changedField === 'duration') {
          if (startMs != null && endMs == null) anchor = 'start';
          else if (endMs != null && startMs == null) anchor = 'end';
        }

        const res = Utils.resolveTimeSpanLinkage({
          changedField,
          anchor,
          startMs,
          endMs,
          durationMin,
          maxDurationMin: SHELL_CONSTANTS.FEED_MAX_DURATION_MIN,
          allowInferDuration: editState.feedEndTouched
        });
        editState.timeAnchor = res.anchor;

        if (changedField !== 'end' && res.endMs != null) {
          if (endEl) endEl.value = Utils.formatTimeHM(res.endMs);
          editState.feedEndDateKey = Utils.toLocalDateKey(res.endMs);
        } else {
          editState.feedEndDateKey = eDateKey;
        }
        if (changedField !== 'start' && res.startMs != null) {
          if (startEl) startEl.value = Utils.formatTimeHM(res.startMs);
          editState.feedStartDateKey = Utils.toLocalDateKey(res.startMs);
        } else {
          editState.feedStartDateKey = sDateKey;
        }
        if (changedField !== 'duration' && res.durationMin != null && durEl) {
          durEl.value = String(res.durationMin);
        }

        editState.feedStartTimeVal = startEl ? startEl.value : '';
        editState.feedEndTimeVal = endEl ? endEl.value : '';
        editState.feedDurVal = durEl ? durEl.value : '';
        updateTimePreview('feed');
        return;
      }

      if (cat === 'sleep') {
        const sDateEl = q('edit-sleep-start-date');
        const sTimeEl = q('edit-sleep-start-time');
        const durEl = q('edit-sleep-dur');
        const startMs = combineDateTimeMs(sDateEl?.value || '', sTimeEl?.value || '');
        const endMs = combineDateTimeMs(ui.editDate?.value || '', ui.editTime?.value || '');
        const durRaw = durEl ? durEl.value.trim() : '';
        const durationMin = /^\d+$/.test(durRaw) && Number(durRaw) > 0 ? Number(durRaw) : null;

        if (changedField === 'duration' && durRaw === '') {
          updateTimePreview('sleep');
          return;
        }

        const res = Utils.resolveTimeSpanLinkage({
          changedField,
          anchor: editState.timeAnchor,
          startMs,
          endMs,
          durationMin,
          maxDurationMin: Utils.MAX_DURATION_MIN,
          allowInferDuration: true
        });
        editState.timeAnchor = res.anchor;

        if (changedField !== 'end' && res.endMs != null) {
          if (ui.editTime) ui.editTime.value = Utils.formatTimeHM(res.endMs);
          syncStaticDateDisplay(ui.editDate, ui.editDateDisplay, Utils.toLocalDateKey(res.endMs));
        }
        if (changedField !== 'start' && res.startMs != null) {
          const nextSDate = Utils.toLocalDateKey(res.startMs);
          if (sTimeEl) sTimeEl.value = Utils.formatTimeHM(res.startMs);
          if (sDateEl && sDateEl.value !== nextSDate) {
            sDateEl.value = nextSDate;
            sDateEl.dispatchEvent(new Event('change'));
          }
        }
        if (changedField !== 'duration' && res.durationMin != null && durEl) {
          durEl.value = String(res.durationMin);
        }
        updateTimePreview('sleep');
      }
    } finally {
      editState.isSyncingTime = false;
    }
  }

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
        const comp = await photo.compressImageFile(file);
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
    const seq = ++photoViewerSeq;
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
    if (seq !== photoViewerSeq || !ui.modalPhoto || ui.modalPhoto.hidden) return;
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
    let nextIdx = 0;
    const concurrency = Math.min(3, placeholders.length);
    const loadWorker = async () => {
      while (nextIdx < placeholders.length) {
        if (seq !== galleryLoadSeq || !ui.modalPhotoGallery || ui.modalPhotoGallery.hidden) return;
        const idx = nextIdx;
        nextIdx += 1;
        const { r, card, statusBox } = placeholders[idx];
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
    };
    await Promise.all(Array.from({ length: concurrency }, () => loadWorker()));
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
    updateEditTimeLabels(category);

    if (ui.editNoteLabel && ui.editNote) {
      if (category === 'more' && editState.moreSubType === 'note_entry') {
        ui.editNoteLabel.textContent = '筆記內容（最多 500 字）';
        ui.editNote.maxLength = 500;
        ui.editNote.rows = 7;
      } else {
        ui.editNoteLabel.textContent = '備註（最多 120 字）';
        ui.editNote.maxLength = 120;
        ui.editNote.rows = 2;
      }
    }
    if (ui.editNoteTagsHost) {
      clearEl(ui.editNoteTagsHost);
      const isNoteEntry = category === 'more' && editState.moreSubType === 'note_entry';
      if (!isNoteEntry) {
        const tagCategory = category === 'more' ? ('more:' + (editState.moreSubType || 'care')) : category;
        ui.editNoteTagsHost.appendChild(Utils.createQuickNoteTagsWidget({
          category: tagCategory,
          getValue: () => ui.editNote?.value || '',
          setValue: (v) => { if (ui.editNote) ui.editNote.value = v; },
          maxLen: ui.editNote?.maxLength || 120,
          toast: actions.toast
        }));
      }
    }

    if (category === 'feed') {
      box.appendChild(el('div', { class: 'modal-grid-2' }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-feed-start-time', text: '開始時間（選填）' }),
          el('input', {
            id: 'edit-feed-start-time',
            type: 'time',
            value: editState.feedStartTimeVal || '',
            onInput: () => syncEditTimeFields('start'),
            onChange: () => syncEditTimeFields('start')
          })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-feed-end-time', text: '結束時間（選填）' }),
          el('input', {
            id: 'edit-feed-end-time',
            type: 'time',
            value: editState.feedEndTimeVal || '',
            onInput: () => syncEditTimeFields('end'),
            onChange: () => syncEditTimeFields('end')
          })
        ])
      ]));
      box.appendChild(el('div', { class: 'form-field' }, [
        el('label', { for: 'edit-feed-dur', text: '用時（分鐘，填寫即自動計另一端）' }),
        el('input', {
          id: 'edit-feed-dur',
          type: 'text',
          inputmode: 'numeric',
          placeholder: '例：30',
          value: editState.feedDurVal || '',
          onInput: () => syncEditTimeFields('duration')
        })
      ]));
      box.appendChild(el('div', { class: 'quick-tag-row', role: 'group', 'aria-label': '快捷用時' }, [
        ...[10, 15, 20, 30, 45].map((m) => el('button', {
          type: 'button',
          class: 'quick-tag-btn',
          text: m + '分',
          onClick: () => {
            const durInput = document.getElementById('edit-feed-dur');
            if (durInput) durInput.value = String(m);
            syncEditTimeFields('duration');
          }
        })),
        el('button', {
          type: 'button',
          class: 'quick-tag-btn',
          text: '清空時間',
          onClick: () => {
            const sEl = document.getElementById('edit-feed-start-time');
            const eEl = document.getElementById('edit-feed-end-time');
            const dEl = document.getElementById('edit-feed-dur');
            if (sEl) sEl.value = '';
            if (eEl) eEl.value = '';
            if (dEl) dEl.value = '';
            editState.feedStartTimeVal = '';
            editState.feedEndTimeVal = '';
            editState.feedDurVal = '';
            editState.feedStartDateKey = ui.editDate?.value || '';
            editState.feedEndDateKey = ui.editDate?.value || '';
            editState.feedEndTouched = false;
            editState.timeAnchor = 'end';
            updateTimePreview('feed');
          }
        })
      ]));
      box.appendChild(el('div', { id: 'edit-time-preview', class: 'edit-time-preview' }));

      box.appendChild(el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '餵奶方式' }, [
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(editState.feedMode === 'bottle'),
          text: '🍼 飲奶量 (ml)',
          onClick: () => {
            if (editState.feedMode === 'bottle') return;
            editState.feedMode = 'bottle';
            renderEditDynamicFields('feed', record);
          }
        }),
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(editState.feedMode === 'breast'),
          text: '🤱 親餵',
          onClick: () => {
            if (editState.feedMode === 'breast') return;
            const curMlEl = document.getElementById('edit-feed-ml');
            if (curMlEl) editState.feedAmountMl = curMlEl.value;
            editState.feedMode = 'breast';
            renderEditDynamicFields('feed', record);
          }
        })
      ]));

      if (editState.feedMode === 'bottle') {
        const defaultMl = Utils.getDefaultMilkMl();
        const mlInput = el('input', {
          id: 'edit-feed-ml',
          type: 'text',
          inputmode: 'numeric',
          value: editState.feedAmountMl
        });
        const quickMlWidget = Utils.createQuickMlPresetsWidget({
          getValue: () => mlInput.value,
          setValue: (v) => {
            mlInput.value = v;
            editState.feedAmountMl = v;
          },
          toast: actions.toast
        });
        const syncMlDraft = () => {
          editState.feedAmountMl = mlInput.value;
          if (typeof quickMlWidget.syncPressed === 'function') quickMlWidget.syncPressed();
        };
        mlInput.addEventListener('input', syncMlDraft);
        mlInput.addEventListener('change', syncMlDraft);

        const defaultBtn = el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '★ 設為預設（現 ' + defaultMl + '）',
          onClick: () => {
            const saved = Utils.saveDefaultMilkMl(mlInput.value);
            if (!saved) {
              actions.toast('請先輸入有效奶量（1–500 ml）');
              return;
            }
            defaultBtn.textContent = '★ 已設預設（' + saved + ' ml）';
            actions.toast('★ 已將預設食奶量設為 ' + saved + ' ml（快記及補錄共用）');
          }
        });

        box.appendChild(el('div', { class: 'form-field' }, [
          el('div', { class: 'amount-header' }, [
            el('label', { for: 'edit-feed-ml', text: '食奶量 (ml)' }),
            defaultBtn
          ]),
          mlInput,
          quickMlWidget
        ]));

        const milkChipsWrap = el('div', { class: 'milk-type-row', role: 'group', 'aria-label': '奶類' });
        const milkChipBtns = [
          ['formula', '配方奶'],
          ['breast_bottle', '母乳瓶餵'],
          ['mixed', '混合']
        ].map(([k, lbl]) => {
          const btn = el('button', {
            type: 'button',
            class: 'milk-chip',
            'aria-pressed': String(editState.milkType === k),
            text: lbl,
            onClick: () => {
              editState.milkType = k;
              milkChipBtns.forEach(([ck, cb]) => cb.setAttribute('aria-pressed', String(ck === k)));
            }
          });
          return [k, btn];
        });
        milkChipBtns.forEach(([, cb]) => milkChipsWrap.appendChild(cb));
        box.appendChild(milkChipsWrap);
      } else {
        const breastSideWrap = el('div', { class: 'breast-side-grid', role: 'group', 'aria-label': '親餵邊' });
        const breastSideBtns = [
          ['left', '左邊'],
          ['right', '右邊'],
          ['both', '兩邊']
        ].map(([k, lbl]) => {
          const btn = el('button', {
            type: 'button',
            class: 'breast-side-btn',
            'aria-pressed': String(editState.breastSide === k),
            text: lbl,
            onClick: () => {
              editState.breastSide = k;
              breastSideBtns.forEach(([ck, cb]) => cb.setAttribute('aria-pressed', String(ck === k)));
            }
          });
          return [k, btn];
        });
        breastSideBtns.forEach(([, cb]) => breastSideWrap.appendChild(cb));
        box.appendChild(breastSideWrap);
      }
      updateTimePreview('feed');
      return;
    }

    if (category === 'sleep') {
      const endTs = combineDateTimeMs(ui.editDate?.value || '', ui.editTime?.value || '') || Date.now();
      const defStartTs = record && record.startTime ? record.startTime : endTs - 60 * 60000;
      const defDurMin = Math.max(1, Math.round((endTs - defStartTs) / 60000));
      const startDatePicker = Utils.createUnifiedDateInput({
        id: 'edit-sleep-start-date',
        value: Utils.toLocalDateKey(defStartTs),
        ariaLabel: '開始瞓覺日期',
        onChange: () => syncEditTimeFields('start')
      });
      box.appendChild(el('div', { class: 'modal-grid-datetime' }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-sleep-start-time', text: '開始瞓覺時間' }),
          el('input', {
            id: 'edit-sleep-start-time',
            type: 'time',
            value: Utils.formatTimeHM(defStartTs),
            onInput: () => syncEditTimeFields('start'),
            onChange: () => syncEditTimeFields('start')
          })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-sleep-start-date', text: '開始日期（支援跨午夜）' }),
          startDatePicker
        ])
      ]));
      box.appendChild(el('div', { class: 'form-field' }, [
        el('label', { for: 'edit-sleep-dur', text: '用時（分鐘，填寫即自動計另一端）' }),
        el('input', {
          id: 'edit-sleep-dur',
          type: 'text',
          inputmode: 'numeric',
          placeholder: '例：60',
          value: String(defDurMin),
          onInput: () => syncEditTimeFields('duration')
        })
      ]));
      box.appendChild(el('div', { id: 'edit-time-preview', class: 'edit-time-preview' }));
      updateTimePreview('sleep');
      return;
    }

    if (category === 'diaper') {
      box.appendChild(el('div', { class: 'diaper-type-grid', role: 'group', 'aria-label': '尿片類型' }, [
        ['wet', '💧 尿 (濕片)'],
        ['dirty', '💩 大便'],
        ['both', '💧💩 尿＋屎']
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
          editState.focusPhoto = false;
          if (f) await diaperPhotoActions.attachFile(f, () => renderEditDynamicFields('diaper', record));
        }
      });

      const statusText = editState.pendingNewPhotoDataUrl
        ? '已揀選新相片（預設隱藏縮圖，按「👁 睇相」預覽）'
        : (hasPhoto ? '已連結 Google Drive 相片（預設隱藏縮圖，按「👁 睇相」開啟）' : '未附相片（可選）');

      const actionBar = el('div', { class: 'photo-action-bar' }, [
        el('label', {
          id: 'edit-diaper-photo-pick',
          for: 'edit-diaper-photo-input',
          tabindex: '0',
          class: 'btn-secondary photo-pick-label',
          text: hasPhoto ? '📷 更換相片' : '📷 影相／揀相'
        }),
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
          onClick: () => {
            editState.focusPhoto = false;
            diaperPhotoActions.remove(() => renderEditDynamicFields('diaper', record));
          }
        }) : null
      ]);

      box.appendChild(el('div', {
        id: 'edit-diaper-photo-box',
        class: 'photo-attach-box' + (editState.focusPhoto ? ' is-photo-focus' : '')
      }, [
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
      if (editState.moreSubType === 'pump') {
        const leftField = Utils.createPumpMlSliderField({
          id: 'edit-pump-left',
          label: '左邊泵奶 (ml)',
          value: editState.pumpLeftMl,
          onChange: (v) => { editState.pumpLeftMl = v; }
        });
        const rightField = Utils.createPumpMlSliderField({
          id: 'edit-pump-right',
          label: '右邊泵奶 (ml)',
          value: editState.pumpRightMl,
          onChange: (v) => { editState.pumpRightMl = v; }
        });
        const mlStack = el('div', { class: 'pump-ml-stack' }, [leftField, rightField]);

        const sideBtns = [];
        const syncPumpSideUI = () => {
          leftField.hidden = editState.pumpSide === 'right';
          rightField.hidden = editState.pumpSide === 'left';
          sideBtns.forEach(([sId, btn]) => {
            btn.setAttribute('aria-pressed', String(editState.pumpSide === sId));
          });
        };
        const sideGrid = el('div', { class: 'breast-side-grid', role: 'group', 'aria-label': '選擇泵奶邊側' },
          [['left', '左邊'], ['right', '右邊'], ['both', '雙邊']].map(([sId, label]) => {
            const btn = el('button', {
              type: 'button',
              class: 'breast-side-btn',
              'data-edit-pump-side': sId,
              'aria-pressed': String(editState.pumpSide === sId),
              text: label,
              onClick: () => {
                editState.pumpSide = sId;
                syncPumpSideUI();
              }
            });
            sideBtns.push([sId, btn]);
            return btn;
          })
        );
        syncPumpSideUI();

        const minInput = el('input', {
          id: 'edit-pump-min',
          type: 'text',
          inputmode: 'numeric',
          placeholder: '其他分鐘（選填）',
          value: editState.pumpMin,
          onInput: (e) => {
            editState.pumpMin = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
            if (e.target.value !== editState.pumpMin) e.target.value = editState.pumpMin;
            syncPumpMinChips();
          }
        });
        const minChips = [];
        const syncPumpMinChips = () => {
          const cur = String(editState.pumpMin || '').trim();
          minChips.forEach(([val, btn]) => {
            btn.setAttribute('aria-pressed', String(cur === String(val)));
          });
        };
        const minChipRow = el('div', { class: 'preset-chips', role: 'group', 'aria-label': '泵奶時間快捷掣' },
          Utils.PUMP_DURATION_PRESETS.map((mins) => {
            const btn = el('button', {
              type: 'button',
              class: 'preset-chip',
              'data-edit-pump-min': String(mins),
              'aria-pressed': String(String(editState.pumpMin || '').trim() === String(mins)),
              text: mins + '分鐘',
              onClick: () => {
                editState.pumpMin = String(editState.pumpMin || '').trim() === String(mins) ? '' : String(mins);
                minInput.value = editState.pumpMin;
                syncPumpMinChips();
              }
            });
            minChips.push([mins, btn]);
            return btn;
          })
        );

        box.appendChild(el('span', { class: 'field-label', text: '邊側' }));
        box.appendChild(sideGrid);
        box.appendChild(mlStack);
        box.appendChild(Utils.createPumpStepControl({ toast: actions.toast }));
        box.appendChild(el('div', { class: 'form-field' }, [
          el('label', { for: 'edit-pump-min', text: '泵咗幾耐（選填）' }),
          minChipRow,
          minInput
        ]));
      } else {
        const isMed = editState.moreSubType === 'med';
        const multiCfg = Utils.MORE_MULTI_SELECT_ITEMS[editState.moreSubType];
        const detailInput = el('input', {
          id: 'edit-more-detail',
          type: 'text',
          maxlength: '80',
          value: record && record.detailText ? record.detailText : ''
        });
        let detailTagsWidget = null;
        if (multiCfg) {
          detailTagsWidget = Utils.createMultiSelectItemsWidget({
            category: multiCfg.category,
            getValue: () => detailInput.value,
            setValue: (v) => { detailInput.value = v; },
            maxLen: Utils.LIMITS.maxDetailLen,
            ariaLabel: multiCfg.ariaLabel,
            toast: actions.toast
          });
        } else if (isMed) {
          detailTagsWidget = Utils.createQuickNoteTagsWidget({
            category: 'more:med:detail',
            getValue: () => detailInput.value,
            setValue: (v) => { detailInput.value = v; },
            maxLen: 80,
            ariaLabel: '常用補充品／藥名',
            placeholder: '新增常用藥名／補充品（例：鐵劑、維他命C…）',
            toast: actions.toast
          });
        }
        if (detailTagsWidget) {
          detailInput.addEventListener('input', () => {
            if (typeof detailTagsWidget.syncActive === 'function') detailTagsWidget.syncActive();
          });
        }
        const detailLabelText = multiCfg
          ? multiCfg.label + '（可點選或自填）'
          : (isMed ? '補充內容（藥名／補充品，最多 80 字）' : '補充內容（例：藥名／食物／奶量 ml）');
        box.appendChild(el('div', { class: 'form-field' }, [
          el('label', {
            for: 'edit-more-detail',
            text: detailLabelText
          }),
          detailInput,
          detailTagsWidget
        ]));
      }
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

  function openEditModal({ record = null, cloneFrom = null, defaultCategory = 'feed', defaultSubType = '', defaultDateKey = '', focusPhoto = false } = {}) {
    if (!ui.modalEdit) return;
    const isEdit = Boolean(record && record.id);
    const src = isEdit ? record : (cloneFrom && typeof cloneFrom === 'object' ? cloneFrom : null);
    const isClone = Boolean(!isEdit && src);
    const cat = isEdit ? record.category : (isClone && src.category ? src.category : defaultCategory);
    const refTs = isEdit ? record.timestamp : Date.now();
    const useDate = (isEdit || isClone)
      ? Utils.toLocalDateKey(refTs)
      : (Utils.parseLocalDateKey(defaultDateKey) ? defaultDateKey : Utils.toLocalDateKey(refTs));

    let templateRec = null;
    if (isEdit) {
      templateRec = record;
    } else if (isClone) {
      const cloneDurSec = Number.isFinite(Number(src.durationSec)) && Number(src.durationSec) > 0
        ? Math.round(Number(src.durationSec))
        : null;
      templateRec = {
        ...src,
        id: '',
        photoId: null,
        growthId: null,
        timestamp: refTs,
        startTime: cloneDurSec ? (refTs - cloneDurSec * 1000) : null,
        endTime: refTs,
        durationSec: cloneDurSec
      };
    }

    editState.id = isEdit ? record.id : '';
    editState.focusPhoto = Boolean(focusPhoto && cat === 'diaper');
    diaperPhotoActions.reset(isEdit && record.photoId ? record.photoId : null);
    editState.feedMode = templateRec ? (templateRec.feedMode || (templateRec.milkType === 'direct' ? 'breast' : 'bottle')) : 'bottle';
    editState.feedAmountMl = (templateRec && templateRec.amountMl > 0)
      ? String(templateRec.amountMl)
      : String(Utils.getDefaultMilkMl());
    editState.breastSide = (templateRec && templateRec.breastSide) ? templateRec.breastSide : 'left';
    editState.milkType = (templateRec && templateRec.milkType && templateRec.milkType !== 'direct') ? templateRec.milkType : 'formula';
    editState.diaperType = (templateRec && templateRec.diaperType) ? templateRec.diaperType : 'wet';
    editState.urineColor = (templateRec && templateRec.urineColor) ? templateRec.urineColor : 'pale_yellow';
    editState.poopColor = (templateRec && templateRec.poopColor) ? templateRec.poopColor : 'yellow';
    editState.moreSubType = (templateRec && templateRec.subType) ? templateRec.subType : (defaultSubType || 'care');
    const pumpDraft = Utils.extractPumpDraftFromRecord(templateRec);
    editState.pumpSide = pumpDraft.pumpSide;
    editState.pumpLeftMl = pumpDraft.leftMl;
    editState.pumpRightMl = pumpDraft.rightMl;
    editState.pumpMin = pumpDraft.pumpMin;
    editState.timeAnchor = 'end';
    editState.feedEndTouched = Boolean(isEdit || isClone);
    editState.feedStartDateKey = (templateRec && templateRec.startTime) ? Utils.toLocalDateKey(templateRec.startTime) : useDate;
    editState.feedEndDateKey = useDate;
    editState.feedStartTimeVal = (templateRec && templateRec.startTime) ? Utils.formatTimeHM(templateRec.startTime) : '';
    editState.feedEndTimeVal = Utils.formatTimeHM(refTs);
    editState.feedDurVal = (templateRec && templateRec.durationSec) ? String(Math.max(1, Math.round(templateRec.durationSec / 60))) : '';

    if (ui.modalEditTitle) ui.modalEditTitle.textContent = isEdit ? '✏️ 編輯記錄' : (isClone ? '🔁 再記一筆' : '＋ 補錄記錄');
    if (ui.editId) ui.editId.value = editState.id;
    if (ui.editCategory) {
      ui.editCategory.value = cat;
      ui.editCategory.disabled = isEdit;
    }
    if (ui.editTime) ui.editTime.value = Utils.formatTimeHM(refTs);
    syncStaticDateDisplay(ui.editDate, ui.editDateDisplay, useDate);
    if (ui.editNote) ui.editNote.value = templateRec ? (templateRec.note || '') : '';
    if (ui.editError) ui.editError.hidden = true;
    if (ui.btnDeleteEdit) ui.btnDeleteEdit.hidden = !isEdit;

    renderEditDynamicFields(cat, templateRec);
    const photoPickEl = editState.focusPhoto ? document.getElementById('edit-diaper-photo-pick') : null;
    const focusTarget = photoPickEl || (cat === 'feed' ? (document.getElementById('edit-feed-start-time') || ui.editDate) : ui.editTime);
    modals.push(ui.modalEdit, { focusEl: focusTarget });
    if (editState.focusPhoto) {
      const photoBox = document.getElementById('edit-diaper-photo-box');
      if (photoBox && typeof photoBox.scrollIntoView === 'function') {
        photoBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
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
      const q = (id) => document.getElementById(id);

      let ts = null;
      let feedStartMs = null;
      let feedEndMs = null;
      let feedDurSec = null;

      if (cat === 'feed') {
        if (!dateVal) throw new AppError('請填寫日期', 'VALIDATION');
        const startTimeVal = (q('edit-feed-start-time')?.value || '').trim();
        const endTimeVal = (q('edit-feed-end-time')?.value || '').trim();
        const durRaw = (q('edit-feed-dur')?.value || '').trim();
        const durChk = Utils.validateDurationMinutes(durRaw, SHELL_CONSTANTS.FEED_MAX_DURATION_MIN);
        if (!durChk.valid) throw new AppError(durChk.error, 'VALIDATION');
        if (!startTimeVal && !endTimeVal) throw new AppError('請填寫「開始時間」或「結束時間」（至少一個）', 'VALIDATION');

        const sDateKey = editState.feedStartDateKey || dateVal;
        const eDateKey = editState.feedEndDateKey || dateVal;
        let sMs = startTimeVal ? combineDateTimeMs(sDateKey, startTimeVal) : null;
        let eMs = endTimeVal ? combineDateTimeMs(eDateKey, endTimeVal) : null;
        if (sMs != null && eMs == null && durChk.durationSec) eMs = sMs + durChk.durationSec * 1000;
        if (eMs != null && sMs == null && durChk.durationSec) sMs = eMs - durChk.durationSec * 1000;
        eMs = resolveFeedCrossMidnightEnd(sMs, eMs, sDateKey, eDateKey, endTimeVal).endMs;
        if (sMs != null && eMs != null) {
          if (eMs <= sMs) throw new AppError('結束時間必須遲過開始時間', 'VALIDATION');
          if ((eMs - sMs) > SHELL_CONSTANTS.FEED_MAX_DURATION_MIN * 60000) {
            throw new AppError('單次食奶時長不可超過 ' + SHELL_CONSTANTS.FEED_MAX_DURATION_MIN + ' 分鐘', 'VALIDATION');
          }
          feedStartMs = sMs;
          feedEndMs = eMs;
          feedDurSec = Math.round((eMs - sMs) / 1000);
          ts = eMs;
        } else {
          ts = eMs || sMs;
        }
        if (!Number.isFinite(ts)) throw new AppError('日期或時間格式無效', 'VALIDATION');
      } else {
        const timeVal = ui.editTime ? ui.editTime.value : '';
        if (!dateVal || !timeVal) throw new AppError('請填寫日期與時間', 'VALIDATION');
        ts = combineDateTimeMs(dateVal, timeVal);
        if (!Number.isFinite(ts)) throw new AppError('日期或時間格式無效', 'VALIDATION');
      }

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

      if (cat === 'feed') {
        payload.feedMode = editState.feedMode;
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
        payload.startTime = feedStartMs;
        payload.endTime = feedEndMs;
        payload.durationSec = feedDurSec;
      } else if (cat === 'sleep') {
        const sDate = q('edit-sleep-start-date')?.value;
        const sTime = q('edit-sleep-start-time')?.value;
        if (!sDate || !sTime) throw new AppError('請填寫開始瞓覺日期及時間', 'VALIDATION');
        const startTs = combineDateTimeMs(sDate, sTime);
        if (!Number.isFinite(startTs)) throw new AppError('開始瞓覺日期或時間格式無效', 'VALIDATION');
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
        if (subId === 'pump') {
          const pumpRes = Utils.buildPumpRecordFields({
            pumpSide: editState.pumpSide,
            leftMl: editState.pumpLeftMl,
            rightMl: editState.pumpRightMl,
            pumpMin: editState.pumpMin,
            endTs: ts
          });
          if (!pumpRes.valid) throw new AppError(pumpRes.error, 'VALIDATION');
          Object.assign(payload, pumpRes.fields);
        } else {
          payload.detailText = q('edit-more-detail')?.value || '';
        }
        if (subId === 'doctor' && existingRec && existingRec.subType === 'doctor' && Array.isArray(existingRec.doctorQuestions)) {
          payload.doctorQuestions = existingRec.doctorQuestions;
        }
      }

      const photoWasRemoved = Boolean(editState.photoRemoved);
      const saveRes = await actions.saveRecord(payload, '');
      if (saveRes === null) return;
      const savedRec = saveRes || payload;
      await modals.close(ui.modalEdit);
      const baseMsg = existingRec ? '✅ 已儲存修改' : '✅ 已補錄記錄';
      const isPoopWithoutPhoto = savedRec.category === 'diaper' &&
        (savedRec.diaperType === 'dirty' || savedRec.diaperType === 'both') &&
        !savedRec.photoId &&
        !photoWasRemoved;
      if (isPoopWithoutPhoto) {
        actions.toast(baseMsg, {
          label: '📷 補相',
          onClick: () => {
            const latest = getState().records.find((r) => r.id === savedRec.id && !r.deletedAt) || savedRec;
            if (typeof actions.pickAndAttachDiaperPhoto === 'function') {
              actions.pickAndAttachDiaperPhoto(latest);
            } else {
              openEditModal({ record: latest, focusPhoto: true });
            }
          }
        });
      } else if (!existingRec && savedRec.category === 'more' && savedRec.subType === 'doctor' && Number(savedRec.timestamp) > Date.now() + 60000) {
        actions.toast('📅 已預約', {
          label: '睇覆診日程',
          onClick: () => actions.switchTab('doctor')
        });
      } else {
        actions.toast(baseMsg);
      }
    }, {
      silentError: true,
      onError: (_, msg) => showErr(msg)
    });
  }

  function bindEditEvents() {
    if (editEventsBound) return;
    editEventsBound = true;

    ui.editCategory?.addEventListener('change', (e) => {
      const nextCat = e.target.value;
      editState.focusPhoto = false;
      editState.timeAnchor = 'end';
      editState.feedAmountMl = String(Utils.getDefaultMilkMl());
      editState.feedStartDateKey = ui.editDate?.value || '';
      editState.feedEndDateKey = ui.editDate?.value || '';
      editState.feedStartTimeVal = '';
      editState.feedEndTimeVal = nextCat === 'feed' ? (ui.editTime?.value || Utils.formatTimeHM(Date.now())) : '';
      editState.feedDurVal = '';
      editState.feedEndTouched = false;
      renderEditDynamicFields(nextCat, null);
    });
    ui.editForm?.addEventListener('submit', handleEditSubmit);
    ui.btnCloseEdit?.addEventListener('click', () => modals.close(ui.modalEdit));
    ui.btnCancelEdit?.addEventListener('click', () => modals.close(ui.modalEdit));
    ui.btnDeleteEdit?.addEventListener('click', async () => {
      if (!editState.id || typeof actions.deleteRecordWithUndo !== 'function') return;
      const { records } = getState();
      const rec = records.find((r) => r.id === editState.id);
      if (!rec) return;
      const timeStr = Utils.formatTimeHM(rec.timestamp);
      const yes = await modals.openConfirm({
        title: '確定刪除此筆記錄？',
        desc: timeStr + ' · ' + Utils.formatRecordShortSummary(rec) + '（刪除後 8 秒內可按復原）',
        okText: '刪除',
        cancelText: '保留'
      });
      if (!yes) return;
      await modals.close(ui.modalEdit);
      await actions.deleteRecordWithUndo(rec.id);
    });
    ui.editTime?.addEventListener('input', () => syncEditTimeFields('end'));
    ui.editTime?.addEventListener('change', () => syncEditTimeFields('end'));
    ui.editDate?.addEventListener('change', (e) => {
      syncStaticDateDisplay(ui.editDate, ui.editDateDisplay, e.target.value);
      if (ui.editCategory && ui.editCategory.value === 'feed') {
        editState.feedStartDateKey = e.target.value;
        editState.feedEndDateKey = e.target.value;
        updateTimePreview('feed');
      } else {
        syncEditTimeFields('end');
      }
    });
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
