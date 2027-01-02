/* ==========================================================================
   BB成長記錄表 v1.5.8d — core/form-widgets.js（共用表單元件庫・懶加載專用）
   由 mod-record-panels.js、shell-modal-edit.js、mod-diaper.js、mod-diaper-stock.js 共用，
   不於冷啟動載入，確保零首屏負擔並統一所有表單邏輯與驗證規則。
   ========================================================================== */

import * as Utils from './utils.js';

const { el } = Utils;

const DIAPER_TYPES = [
  ['wet', '💧 尿 (濕片)'],
  ['dirty', '💩 大便'],
  ['both', '💧💩 尿＋屎']
];

const URINE_COLORS = [
  ['clear', '透明', 'swatch-clear'],
  ['pale_yellow', '淡黃', 'swatch-pale-yellow'],
  ['dark_yellow', '深黃 🚨', 'swatch-dark-yellow']
];

const POOP_COLORS = [
  ['yellow', '黃色 (正常)', 'swatch-yellow'],
  ['green', '綠色 (正常)', 'swatch-green'],
  ['brown', '啡色 (正常)', 'swatch-brown'],
  ['abnormal', '淺白/紅 🚨', 'swatch-pale']
];

const PUMP_SIDES = [
  ['left', '左邊'],
  ['right', '右邊'],
  ['both', '雙邊']
];

export function createDiaperConditionFields({
  diaperType = 'wet',
  urineColor = 'pale_yellow',
  poopColor = 'yellow',
  detailedHints = false,
  onChangeType,
  onChangeUrine,
  onChangePoop
}) {
  const hasUrine = diaperType === 'wet' || diaperType === 'both';
  const hasPoop = diaperType === 'dirty' || diaperType === 'both';
  const nodes = [
    el('div', { class: 'diaper-type-grid', role: 'group', 'aria-label': '尿片類型' },
      DIAPER_TYPES.map(([k, lbl]) => el('button', {
        type: 'button',
        class: 'diaper-type-btn',
        'aria-pressed': String(diaperType === k),
        text: lbl,
        onClick: () => { if (typeof onChangeType === 'function') onChangeType(k); }
      }))
    )
  ];

  if (hasUrine) {
    const urineItems = [
      el('span', { class: 'field-label', text: '小便顏色' }),
      el('div', { class: 'urine-color-grid', role: 'group', 'aria-label': '小便顏色' },
        URINE_COLORS.map(([k, lbl, sw]) => el('button', {
          type: 'button',
          class: 'urine-color-btn',
          'data-urine': k,
          'aria-pressed': String(urineColor === k),
          onClick: () => { if (typeof onChangeUrine === 'function') onChangeUrine(k); }
        }, [
          el('span', { class: 'swatch ' + sw, 'aria-hidden': 'true' }),
          el('span', { text: lbl })
        ]))
      ),
      urineColor === 'dark_yellow'
        ? el('div', {
            class: 'alert-banner',
            role: 'alert',
            text: detailedHints
              ? '🚨 小便深黃：可能水份或奶量不足，請留意全日濕片有冇達標（參考每日 ≥6 片）及 BB 精神。'
              : '🚨 小便深黃：請留意水份或奶量是否足夠。'
          })
        : null
    ];
    if (detailedHints) nodes.push(el('div', { class: 'poop-section' }, urineItems));
    else urineItems.forEach((n) => { if (n) nodes.push(n); });
  }

  if (hasPoop) {
    const poopItems = [
      el('span', {
        class: 'field-label',
        text: detailedHints ? '大便顏色（參考母嬰健康院便便卡）' : '大便顏色'
      }),
      el('div', { class: 'poop-color-grid', role: 'group', 'aria-label': '大便顏色' },
        POOP_COLORS.map(([k, lbl, sw]) => el('button', {
          type: 'button',
          class: 'poop-color-btn',
          'data-color': k,
          'aria-pressed': String(poopColor === k),
          onClick: () => { if (typeof onChangePoop === 'function') onChangePoop(k); }
        }, [
          el('span', { class: 'swatch ' + sw, 'aria-hidden': 'true' }),
          el('span', { text: lbl })
        ]))
      ),
      poopColor === 'abnormal'
        ? el('div', {
            class: 'alert-banner',
            role: 'alert',
            text: detailedHints
              ? '🚨 便便顏色異常（淺白／灰白／帶紅）：請對照衞生署嬰兒大便顏色卡，及早向母嬰健康院或醫生查詢。'
              : '🚨 便便顏色異常（淺白／帶紅）：請對照衞生署便便卡並盡早諮詢醫護。'
          })
        : null
    ];
    if (detailedHints) nodes.push(el('div', { class: 'poop-section' }, poopItems));
    else poopItems.forEach((n) => { if (n) nodes.push(n); });
  }

  return nodes;
}

export function createPumpEntryFields({
  idPrefix = 'pump',
  dataAttrPrefix = 'pump',
  pumpSide = 'both',
  leftMl = '',
  rightMl = '',
  pumpMin = '',
  toast = null,
  onChangeSide,
  onChangeLeft,
  onChangeRight,
  onChangeMin
}) {
  let curSide = pumpSide || 'both';
  let curMin = String(pumpMin || '');

  const leftField = Utils.createPumpMlSliderField({
    id: idPrefix + '-left',
    label: '左邊泵奶 (ml)',
    value: leftMl,
    onChange: (v) => { if (typeof onChangeLeft === 'function') onChangeLeft(v); }
  });
  const rightField = Utils.createPumpMlSliderField({
    id: idPrefix + '-right',
    label: '右邊泵奶 (ml)',
    value: rightMl,
    onChange: (v) => { if (typeof onChangeRight === 'function') onChangeRight(v); }
  });
  const mlStack = el('div', { class: 'pump-ml-stack' }, [leftField, rightField]);

  const sideBtns = [];
  const syncSideUI = () => {
    leftField.hidden = curSide === 'right';
    rightField.hidden = curSide === 'left';
    sideBtns.forEach(([sId, btn]) => {
      btn.setAttribute('aria-pressed', String(curSide === sId));
    });
  };
  const sideAttr = 'data-' + dataAttrPrefix + '-side';
  const sideGrid = el('div', { class: 'breast-side-grid', role: 'group', 'aria-label': '選擇泵奶邊側' },
    PUMP_SIDES.map(([sId, label]) => {
      const btn = el('button', {
        type: 'button',
        class: 'breast-side-btn',
        [sideAttr]: sId,
        'aria-pressed': String(curSide === sId),
        text: label,
        onClick: () => {
          curSide = sId;
          if (typeof onChangeSide === 'function') onChangeSide(curSide);
          syncSideUI();
        }
      });
      sideBtns.push([sId, btn]);
      return btn;
    })
  );
  syncSideUI();

  const minChips = [];
  const syncMinChips = () => {
    const trimmed = curMin.trim();
    minChips.forEach(([val, btn]) => {
      btn.setAttribute('aria-pressed', String(trimmed === String(val)));
    });
  };
  const minInput = el('input', {
    id: idPrefix + '-min',
    type: 'text',
    inputmode: 'numeric',
    placeholder: '其他分鐘（選填）',
    value: curMin,
    onInput: (e) => {
      curMin = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
      if (e.target.value !== curMin) e.target.value = curMin;
      if (typeof onChangeMin === 'function') onChangeMin(curMin);
      syncMinChips();
    }
  });
  const minAttr = 'data-' + dataAttrPrefix + '-min';
  const minChipRow = el('div', { class: 'preset-chips', role: 'group', 'aria-label': '泵奶時間快捷掣' },
    Utils.PUMP_DURATION_PRESETS.map((mins) => {
      const btn = el('button', {
        type: 'button',
        class: 'preset-chip',
        [minAttr]: String(mins),
        'aria-pressed': String(curMin.trim() === String(mins)),
        text: mins + '分鐘',
        onClick: () => {
          curMin = curMin.trim() === String(mins) ? '' : String(mins);
          minInput.value = curMin;
          if (typeof onChangeMin === 'function') onChangeMin(curMin);
          syncMinChips();
        }
      });
      minChips.push([mins, btn]);
      return btn;
    })
  );

  return [
    el('span', { class: 'field-label', text: '邊側' }),
    sideGrid,
    mlStack,
    Utils.createPumpStepControl({ toast }),
    el('div', { class: 'form-field' }, [
      el('label', { for: idPrefix + '-min', text: '泵咗幾耐（選填）' }),
      minChipRow,
      minInput
    ])
  ];
}

export function validateHealthMetrics({ temp, weight, height, head }) {
  const tChk = Utils.validateDecimalRange(temp, 34, 42.5, '體溫');
  const wChk = Utils.validateDecimalRange(weight, 0.5, 30, '體重');
  const hChk = Utils.validateDecimalRange(height, 25, 130, '身高');
  const hdChk = Utils.validateDecimalRange(head, 20, 65, '頭圍');
  const firstErr = [tChk, wChk, hChk, hdChk].find((c) => !c.valid);
  if (firstErr) return { valid: false, error: firstErr.error };
  if (tChk.value == null && wChk.value == null && hChk.value == null && hdChk.value == null) {
    return { valid: false, error: '請至少輸入體溫、體重、身高或頭圍其中一項' };
  }
  return {
    valid: true,
    fields: {
      tempC: tChk.value,
      weightKg: wChk.value,
      heightCm: hChk.value,
      headCm: hdChk.value
    }
  };
}

const HEALTH_FIELD_DEFS = [
  ['temp', '體溫 (°C)', '例：36.8'],
  ['weight', '體重 (kg)', '例：4.35'],
  ['height', '身高 (cm)', '例：54.5'],
  ['head', '頭圍 (cm)', '例：37.2']
];

export function createHealthMetricFields({
  idPrefix = 'input',
  values = {},
  hints = {},
  showPlaceholders = false,
  onInput = null
}) {
  return el('div', { class: 'health-grid' },
    HEALTH_FIELD_DEFS.map(([key, labelText, placeholder]) => {
      const attrs = {
        id: idPrefix + '-' + key,
        type: 'text',
        inputmode: 'decimal',
        value: values[key] != null ? String(values[key]) : ''
      };
      if (showPlaceholders) {
        attrs.autocomplete = 'off';
        attrs.placeholder = placeholder;
      }
      if (typeof onInput === 'function') {
        attrs.onInput = (e) => onInput(key, e.target.value);
      }
      const hintVal = hints[key];
      const hintNode = !hintVal
        ? null
        : (typeof hintVal === 'string' ? el('span', { class: 'health-sub', text: hintVal }) : hintVal);
      return el('div', { class: 'health-box' }, [
        el('label', { for: attrs.id, text: labelText }),
        el('input', attrs),
        hintNode
      ]);
    })
  );
}

export function createMoreDetailField({
  inputId,
  subType,
  value = '',
  label = '',
  placeholder = '',
  allowMultiSelectWithInput = false,
  toast = null,
  onChange = null
}) {
  const isMed = subType === 'med';
  const multiCfg = allowMultiSelectWithInput ? Utils.MORE_MULTI_SELECT_ITEMS[subType] : null;
  let detailTagsWidget = null;

  const inputAttrs = {
    id: inputId,
    type: 'text',
    maxlength: '80',
    value: value || '',
    onInput: (e) => {
      if (typeof onChange === 'function') onChange(e.target.value);
      if (detailTagsWidget && typeof detailTagsWidget.syncActive === 'function') {
        detailTagsWidget.syncActive();
      }
    }
  };
  if (placeholder) {
    inputAttrs.autocomplete = 'off';
    inputAttrs.placeholder = placeholder;
  }
  const inputEl = el('input', inputAttrs);

  const setVal = (v) => {
    inputEl.value = v;
    if (typeof onChange === 'function') onChange(v);
  };

  if (multiCfg) {
    detailTagsWidget = Utils.createMultiSelectItemsWidget({
      category: multiCfg.category,
      getValue: () => inputEl.value,
      setValue: setVal,
      maxLen: Utils.LIMITS.maxDetailLen,
      ariaLabel: multiCfg.ariaLabel,
      toast
    });
  } else if (isMed) {
    detailTagsWidget = Utils.createQuickNoteTagsWidget({
      category: 'more:med:detail',
      getValue: () => inputEl.value,
      setValue: setVal,
      maxLen: 80,
      ariaLabel: '常用補充品／藥名',
      placeholder: '新增常用藥名／補充品（例：鐵劑、維他命C…）',
      toast
    });
  }

  const labelText = label || (
    multiCfg
      ? (multiCfg.label + '（可點選或自填）')
      : (isMed ? '補充內容（藥名／補充品，最多 80 字）' : '補充內容（例：藥名／食物／奶量 ml）')
  );

  return {
    inputEl,
    fieldEl: el('div', { class: 'form-field' }, [
      el('label', { for: inputId, text: labelText }),
      inputEl,
      detailTagsWidget
    ])
  };
}

export function notifyDiaperSavedWithPhotoPrompt({
  savedRec,
  baseMsg,
  withPhotoSuffix = '',
  photoWasRemoved = false,
  toast,
  getRecords,
  pickAndAttachDiaperPhoto,
  openEditModal
}) {
  const isPoopWithoutPhoto = savedRec &&
    savedRec.category === 'diaper' &&
    (savedRec.diaperType === 'dirty' || savedRec.diaperType === 'both') &&
    !savedRec.photoId &&
    !photoWasRemoved;

  if (isPoopWithoutPhoto) {
    toast(baseMsg, {
      label: '📷 補相',
      onClick: () => {
        const list = typeof getRecords === 'function' ? getRecords() : [];
        const latest = list.find((r) => r.id === savedRec.id && !r.deletedAt) || savedRec;
        if (typeof pickAndAttachDiaperPhoto === 'function') {
          pickAndAttachDiaperPhoto(latest);
        } else if (typeof openEditModal === 'function') {
          openEditModal({ record: latest, focusPhoto: true });
        }
      }
    });
  } else {
    toast(baseMsg + (savedRec && savedRec.photoId && withPhotoSuffix ? withPhotoSuffix : ''));
  }
}

export function createDiaperProductSelectors({
  brandPresets,
  sizes,
  brand = '',
  series = '',
  size = 'M',
  diaperKind = 'tape',
  idPrefix = 'dp-form',
  brandPlaceholder = '',
  seriesPlaceholder = '例：一級幫、皇家版',
  brandLabel = '',
  sizeLabel = '尺碼 Size',
  kindLabel = '款式',
  showInputLabels = false,
  onSelectBrand,
  onInputBrand,
  onInputSeries,
  onSelectSize,
  onSelectKind
}) {
  const brandChips = el('div', { class: 'dp-chip-row', role: 'group', 'aria-label': '常用尿片牌子' },
    brandPresets.map((b) => el('button', {
      type: 'button',
      class: 'milk-chip',
      'aria-pressed': String(brand === b),
      text: b,
      onClick: () => { if (typeof onSelectBrand === 'function') onSelectBrand(b); }
    }))
  );

  const brandInput = el('input', {
    id: idPrefix + '-brand',
    type: 'text',
    maxlength: '36',
    placeholder: brandPlaceholder,
    value: brand,
    onInput: (e) => { if (typeof onInputBrand === 'function') onInputBrand(e.target.value); }
  });
  const seriesInput = el('input', {
    id: idPrefix + '-series',
    type: 'text',
    maxlength: '32',
    placeholder: seriesPlaceholder,
    value: series,
    onInput: (e) => { if (typeof onInputSeries === 'function') onInputSeries(e.target.value); }
  });

  const brandSeriesRow = el('div', { class: 'modal-grid-2' }, showInputLabels
    ? [
        el('div', { class: 'form-field' }, [el('label', { for: idPrefix + '-brand', text: '牌子' }), brandInput]),
        el('div', { class: 'form-field' }, [el('label', { for: idPrefix + '-series', text: '系列（選填）' }), seriesInput])
      ]
    : [brandInput, seriesInput]
  );

  const sizeKindGrid = el('div', { class: 'dp-size-kind-grid' }, [
    el('div', { class: 'form-field' }, [
      el('span', { class: 'dp-sub-label', text: sizeLabel }),
      el('div', { class: 'dp-size-pills', role: 'group', 'aria-label': '選擇尺碼' },
        sizes.map((sz) => el('button', {
          type: 'button',
          class: 'dp-size-btn',
          'aria-pressed': String(size === sz),
          text: sz,
          onClick: () => { if (typeof onSelectSize === 'function') onSelectSize(sz); }
        }))
      )
    ]),
    el('div', { class: 'form-field' }, [
      el('span', { class: 'dp-sub-label', text: kindLabel }),
      el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '選擇貼片或學習褲' }, [
        ['tape', '🧷 貼片'],
        ['pant', '🩲 學習褲／褲仔']
      ].map(([k, lbl]) => el('button', {
        type: 'button',
        class: 'feed-mode-btn',
        'aria-pressed': String(diaperKind === k),
        text: lbl,
        onClick: () => { if (typeof onSelectKind === 'function') onSelectKind(k); }
      })))
    ])
  ]);

  return {
    brandChips,
    brandSeriesRow,
    brandBlock: brandLabel
      ? el('div', { class: 'form-field' }, [
          el('label', { for: idPrefix + '-brand', text: brandLabel }),
          brandChips,
          brandSeriesRow
        ])
      : null,
    sizeKindGrid,
    brandInput,
    seriesInput
  };
}
