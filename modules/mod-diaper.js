/* ==========================================================================
   BB成長記錄表 v1.4 — modules/mod-diaper.js（獨立外掛：尿片格價與存貨倉）
   1. 電話＋電腦通用 Cap 圖自動入資料（支援 Ctrl+V 貼上、剪貼簿讀取、拖放、相簿揀圖、即場影價錢牌）
   2. 雙模識圖：預設免設定本機免費識字（Tesseract.js），另可選填免費 Gemini API Key 升級 AI 高準確識圖（支援一圖多貨批次入數）
   3. 智能單價排行榜：自動換算「$/片」，標示 🏆 同碼最抵 與 🔥 此牌史低，支援一鍵「買入加存貨」與開網店連結
   4. 尿片存貨倉：與日常快記「換片」自動連動扣數（刪記錄自動加返），按近 7 日用量預測夠用幾多日及低存貨提醒
   ========================================================================== */

import { createDiaperOcrUi } from './mod-diaper-ocr-ui.js';
import { createDiaperStockController } from './mod-diaper-stock.js';

let ctx = null;
let rootEl = null;
let boundPasteHandler = null;

const local = {
  subTab: 'price', // 'price' | 'stock'
  savedScrollTop: 0,

  // OCR state
  ocrConfigLoaded: false,
  ocrMode: 'local', // 'local' | 'gemini'
  activeKeyIndex: 0,
  keySlots: [
    { name: '鎖匙 1', key: '' },
    { name: '鎖匙 2', key: '' }
  ],
  geminiApiKey: '',
  ocrSettingsOpen: false,
  ocrBusy: false,
  ocrStatusText: '',
  ocrError: '',
  ocrPreviewUrl: '',
  ocrFilledBanner: '',
  batchCandidates: [], // when AI finds 2+ items in 1 screenshot
  lastScannedBlob: null,

  // Price form state
  editingPriceId: '',
  priceForm: {
    brand: 'Merries 花王',
    series: '',
    size: 'M',
    diaperKind: 'tape',
    totalPrice: '',
    piecesPerPack: '',
    packCount: '1',
    sourceName: '',
    sourceUrl: '',
    promoNote: ''
  },
  priceFormError: '',

  // Price filter state
  filterSize: 'ALL',
  filterKind: 'ALL',
  filterKeyword: '',
  sortBy: 'unit_asc',

  // Stock add form state
  stockFormOpen: false,
  stockForm: {
    brand: 'Merries 花王',
    series: '',
    size: 'M',
    diaperKind: 'tape',
    piecesPerPack: '64',
    fullPacks: '1',
    loosePieces: '0',
    setAsActive: true
  },
  stockFormError: ''
};

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function captureScrollPos() {
  if (!rootEl) return;
  const scroller = rootEl.querySelector('.panel-scroll-body');
  if (scroller) local.savedScrollTop = scroller.scrollTop;
}

function restoreScrollPos() {
  if (!rootEl) return;
  const scroller = rootEl.querySelector('.panel-scroll-body');
  if (scroller && local.savedScrollTop > 0) {
    scroller.scrollTop = local.savedScrollTop;
  }
}

function resetPriceForm(keepBrandSize = true) {
  const prevBrand = keepBrandSize ? local.priceForm.brand : 'Merries 花王';
  const prevSize = keepBrandSize ? local.priceForm.size : 'M';
  const prevKind = keepBrandSize ? local.priceForm.diaperKind : 'tape';
  local.editingPriceId = '';
  local.priceFormError = '';
  local.priceForm = {
    brand: prevBrand || 'Merries 花王',
    series: '',
    size: prevSize || 'M',
    diaperKind: prevKind || 'tape',
    totalPrice: '',
    piecesPerPack: '',
    packCount: '1',
    sourceName: '',
    sourceUrl: '',
    promoNote: ''
  };
}

function computeLiveFormPreview() {
  const p = Number(String(local.priceForm.totalPrice || '').replace(/[$,\sHKDhkd＄]/g, ''));
  const ppp = Math.round(Number(local.priceForm.piecesPerPack) || 0);
  const packs = Math.max(1, Math.round(Number(local.priceForm.packCount) || 1));
  const totalPcs = ppp > 0 ? ppp * packs : 0;
  if (Number.isFinite(p) && p > 0 && totalPcs > 0) {
    return {
      subLabel: '合共 ' + totalPcs + ' 片（$' + p.toFixed(p % 1 === 0 ? 0 : 1) + ' ÷ ' + totalPcs + '）'
    };
  }
  return {
    subLabel: totalPcs > 0 ? ('合共 ' + totalPcs + ' 片') : '未填片數'
  };
}

function applyOcrItemToForm(item) {
  if (!item) return;
  local.editingPriceId = '';
  local.priceFormError = '';
  local.priceForm = {
    brand: item.brand || local.priceForm.brand || 'Merries 花王',
    series: item.series || '',
    size: item.size || local.priceForm.size || 'M',
    diaperKind: item.diaperKind || 'tape',
    totalPrice: item.totalPrice !== '' && item.totalPrice !== undefined ? String(item.totalPrice) : '',
    piecesPerPack: item.piecesPerPack !== '' && item.piecesPerPack !== undefined ? String(item.piecesPerPack) : '',
    packCount: String(item.packCount || 1),
    sourceName: item.sourceName || '',
    sourceUrl: item.sourceUrl || '',
    promoNote: item.promoNote || ''
  };
  local.ocrFilledBanner = '✨ 已從 Cap 圖自動填好以下資料，望一望無誤即可按儲存！';
}

/* ==========================================================================
   2. 儲存、編輯、刪除格價項目
   ========================================================================== */

function isDiaperReadOnly() {
  return Boolean(ctx && typeof ctx.getPermissions === 'function' && ctx.getPermissions().diaperReadOnly);
}

async function savePriceEntry({ alsoBuyToStock = false } = {}) {
  if (isDiaperReadOnly()) {
    ctx.toast('👁 目前為唯讀模式，只有管理員可修改尿片格價與存貨');
    return;
  }
  local.priceFormError = '';
  const check = ctx.utils.validateDiaperPriceInput({
    id: local.editingPriceId || undefined,
    ...local.priceForm
  });

  if (!check.valid) {
    local.priceFormError = check.error;
    render(true);
    return;
  }

  const st = ctx.getState();
  const curTracker = ctx.utils.normalizeDiaperTracker(st.diaperTracker);
  const now = Date.now();
  const cleanItem = { ...check.value, updatedAt: now };

  const existsIdx = curTracker.prices.findIndex((p) => p.id === cleanItem.id);
  const nextPrices = curTracker.prices.slice();
  if (existsIdx >= 0) nextPrices[existsIdx] = cleanItem;
  else nextPrices.unshift(cleanItem);

  let nextTracker = {
    ...curTracker,
    prices: nextPrices,
    updatedAt: Math.max(now, curTracker.updatedAt + 1)
  };

  let toastMsg = local.editingPriceId
    ? ('✅ 已更新格價（' + cleanItem.brand + ' ' + cleanItem.size + '碼 $' + cleanItem.unitPrice.toFixed(2) + '/片）')
    : ('✅ 已記低格價：' + cleanItem.brand + ' ' + cleanItem.size + '碼（$' + cleanItem.unitPrice.toFixed(2) + '/片）');

  if (alsoBuyToStock) {
    const buyRes = ctx.utils.addStockFromPriceItem(nextTracker, cleanItem, 1, st.records, now, 'bundle');
    nextTracker = buyRes.tracker;
    toastMsg = '🛒 已記低格價並加咗 ' + buyRes.addedPieces + ' 片落存貨倉！';
  }

  local.ocrFilledBanner = '';
  resetPriceForm(true);
  await ctx.updateDiaperTracker(nextTracker, toastMsg);
  render(true);
}

async function saveBatchCandidates() {
  if (isDiaperReadOnly()) return;
  const picked = local.batchCandidates.filter((c) => c.checked);
  if (picked.length === 0) {
    ctx.toast('請最少剔選 1 款可完整計算單價嘅貨品');
    return;
  }

  const st = ctx.getState();
  const curTracker = ctx.utils.normalizeDiaperTracker(st.diaperTracker);
  const now = Date.now();
  const addedItems = [];

  for (let i = 0; i < picked.length; i += 1) {
    const chk = ctx.utils.validateDiaperPriceInput(picked[i]);
    if (chk.valid && chk.value) {
      addedItems.push({ ...chk.value, updatedAt: now + i });
    }
  }

  if (addedItems.length === 0) {
    ctx.toast('所選項目缺少價錢或片數，請撳「填入微調」補齊後儲存');
    return;
  }

  const nextTracker = {
    ...curTracker,
    prices: addedItems.concat(curTracker.prices),
    updatedAt: Math.max(now + addedItems.length, curTracker.updatedAt + 1)
  };

  local.batchCandidates = [];
  local.ocrFilledBanner = '';
  await ctx.updateDiaperTracker(nextTracker, '✅ 已一次過存入 ' + addedItems.length + ' 筆格價資料！');
  render(true);
}

async function deletePriceWithUndo(priceItem) {
  if (isDiaperReadOnly()) return;
  const st = ctx.getState();
  const prevSnapshot = ctx.utils.normalizeDiaperTracker(st.diaperTracker);
  const now = Date.now();

  const nextPrices = prevSnapshot.prices.map((p) =>
    p.id === priceItem.id
      ? { ...p, deletedAt: now, updatedAt: Math.max(now, p.updatedAt + 1) }
      : p
  );

  const nextTracker = {
    ...prevSnapshot,
    prices: nextPrices,
    updatedAt: Math.max(now, prevSnapshot.updatedAt + 1)
  };

  await ctx.updateDiaperTracker(nextTracker, '已刪除「' + priceItem.brand + ' ' + priceItem.size + '碼」格價', async () => {
    const restoreNow = Date.now();
    const cur = ctx.utils.normalizeDiaperTracker(ctx.getState().diaperTracker);
    const restoredPrices = cur.prices.map((p) =>
      p.id === priceItem.id
        ? { ...priceItem, deletedAt: null, updatedAt: Math.max(restoreNow, p.updatedAt + 1) }
        : p
    );
    await ctx.updateDiaperTracker({
      ...cur,
      prices: restoredPrices,
      updatedAt: Math.max(restoreNow, cur.updatedAt + 1)
    }, '↩️ 已復原格價記錄');
    render(true);
  });
  render(true);
}

const ocrUi = createDiaperOcrUi({
  getCtx: () => ctx,
  getRootEl: () => rootEl,
  local,
  el,
  render,
  applyOcrItemToForm,
  saveBatchCandidates
});

const stockCtrl = createDiaperStockController({
  getCtx: () => ctx,
  local,
  el,
  clear,
  render
});

/* ==========================================================================
   3. 分頁畫面建構（左頁：格價比較 ／ 右頁：尿片存貨倉）
   ========================================================================== */

function renderLiveVerdictInto(container, tracker) {
  if (!container) return;
  clear(container);

  const cmp = ctx.utils.compareDraftDiaperPrice(
    tracker && tracker.prices ? tracker.prices : [],
    local.priceForm,
    local.editingPriceId
  );

  if (!cmp.ready) {
    container.className = 'dp-live-verdict';
    container.appendChild(el('p', {
      class: 'dp-verdict-placeholder',
      text: '💡 輸入總價同片數後，會即時顯示每片幾錢，並自動同過往同尺碼記錄比較最抵方案。'
    }));
    return;
  }

  const kindLabel = ctx.utils.DIAPER_KINDS[cmp.diaperKind] || '貼片';
  const rawPrice = Number(String(local.priceForm.totalPrice || '').replace(/[$,\sHKDhkd＄]/g, ''));
  const priceTxt = Number.isFinite(rawPrice) ? ('$' + rawPrice.toFixed(rawPrice % 1 === 0 ? 0 : 1)) : '';
  const breakdownTxt = '合共 ' + cmp.totalPieces + ' 片 · ' + priceTxt + ' ÷ ' + cmp.totalPieces;

  let cardModifier = 'is-ready';
  let headlineText = '✨ 呢個尺碼款式（' + cmp.size + '碼·' + kindLabel + '）嘅第 1 筆記錄！';
  let subCompareText = '';
  let optimalBox = null;
  let brandLowNote = null;

  const best = cmp.bestPeer;
  if (cmp.status === 'cheaper' && best) {
    cardModifier = 'is-best';
    const absDiff = Math.abs(cmp.diffVsBest).toFixed(2);
    const pctTxt = Math.abs(cmp.pctVsBest) >= 1 ? ('（平咗 ' + Math.abs(cmp.pctVsBest) + '%）') : '';
    headlineText = '🏆 今次最抵！比之前同碼最平仲平 $' + absDiff + '/片' + pctTxt;
    subCompareText = '原本同碼最平：' + best.brand + (best.series ? ' · ' + best.series : '') +
      ' $' + best.unitPrice.toFixed(2) + '/片' + (best.sourceName ? '（' + best.sourceName + '）' : '');
  } else if (cmp.status === 'tied' && best) {
    cardModifier = 'is-best';
    headlineText = '🤝 同現有同碼最平打和（$' + best.unitPrice.toFixed(2) + '/片）';
    subCompareText = '同級最平：' + best.brand + (best.series ? ' · ' + best.series : '') +
      (best.sourceName ? '（' + best.sourceName + '）' : '');
  } else if (cmp.status === 'pricier' && best) {
    cardModifier = 'is-pricier';
    const absDiff = Math.abs(cmp.diffVsBest).toFixed(2);
    const pctTxt = Math.abs(cmp.pctVsBest) >= 1 ? ('（貴 ' + Math.abs(cmp.pctVsBest) + '%）') : '';
    headlineText = '⚠️ 比同碼最平貴 $' + absDiff + '/片' + pctTxt;

    optimalBox = el('div', { class: 'dp-verdict-optimal' }, [
      el('div', { class: 'dp-verdict-optimal-row' }, [
        el('div', { class: 'dp-verdict-optimal-info' }, [
          el('strong', {
            class: 'dp-verdict-optimal-title',
            text: '🏆 同碼最優方案：' + best.brand + (best.series ? ' · ' + best.series : '')
          }),
          el('span', {
            class: 'dp-verdict-optimal-meta',
            text: (best.sourceName ? ('📍 ' + best.sourceName + ' · ') : '') +
              '$' + best.totalPrice + ' / ' + best.totalPieces + '片'
          })
        ]),
        el('div', { class: 'dp-verdict-optimal-right' }, [
          el('strong', { class: 'dp-verdict-optimal-price', text: '$' + best.unitPrice.toFixed(2) + '/片' }),
          best.sourceUrl
            ? el('a', {
                class: 'btn-mini dp-link-btn',
                href: best.sourceUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
                text: '🔗 開網頁'
              })
            : null
        ])
      ])
    ]);

    if (cmp.brandBestPeer && cmp.unitPrice < cmp.brandBestPeer.unitPrice - 0.0005) {
      brandLowNote = el('p', {
        class: 'dp-verdict-brand-note',
        text: '🔥 但係「' + String(local.priceForm.brand || '').trim() + '」呢個牌子嘅新低價（之前最平 $' + cmp.brandBestPeer.unitPrice.toFixed(2) + '/片）'
      });
    }
  }

  container.className = 'dp-live-verdict ' + cardModifier;
  container.appendChild(el('div', { class: 'dp-verdict-top' }, [
    el('strong', { class: 'dp-verdict-price', text: 'HK$' + cmp.unitPrice.toFixed(2) + ' / 片' }),
    el('span', { class: 'dp-verdict-sub', text: breakdownTxt })
  ]));
  container.appendChild(el('p', { class: 'dp-verdict-headline', text: headlineText }));
  if (subCompareText) {
    container.appendChild(el('p', { class: 'dp-verdict-sub', text: subCompareText }));
  }
  if (brandLowNote) {
    container.appendChild(brandLowNote);
  }
  if (optimalBox) {
    container.appendChild(optimalBox);
  }
}

function buildPriceEntryFormCard(tracker) {
  const f = local.priceForm;
  const live = computeLiveFormPreview();

  const totalPcsHintEl = el('span', {
    class: 'field-hint',
    text: live.subLabel
  });

  const liveVerdictBox = el('div', {
    class: 'dp-live-verdict',
    role: 'status',
    'aria-live': 'polite'
  });
  renderLiveVerdictInto(liveVerdictBox, tracker);

  const refreshLivePreviewOnly = () => {
    const nextLive = computeLiveFormPreview();
    totalPcsHintEl.textContent = nextLive.subLabel;
    renderLiveVerdictInto(liveVerdictBox, tracker);
  };

  const brandInput = el('input', {
    id: 'dp-form-brand',
    type: 'text',
    maxlength: '36',
    placeholder: '例：Merries 花王、Pampers 幫寶適…',
    value: f.brand,
    onInput: (e) => {
      f.brand = e.target.value;
      refreshLivePreviewOnly();
    }
  });

  const storeInput = el('input', {
    id: 'dp-form-source',
    type: 'text',
    maxlength: '48',
    placeholder: '例：HKTVmall、萬寧、荃灣某某藥房…',
    value: f.sourceName,
    onInput: (e) => { f.sourceName = e.target.value; }
  });

  return el('form', {
    class: 'card-block dp-form-card',
    novalidate: 'novalidate',
    onSubmit: (e) => {
      e.preventDefault();
      savePriceEntry({ alsoBuyToStock: false });
    }
  }, [
    el('div', { class: 'amount-header' }, [
      el('strong', {
        class: 'field-label',
        text: local.editingPriceId ? '✏️ 修改格價記錄' : '📝 核對／輸入格價資料'
      })
    ]),

    local.ocrFilledBanner
      ? el('div', { class: 'dp-ocr-filled-banner', text: local.ocrFilledBanner })
      : null,

    // Brand quick chips + input
    el('div', { class: 'form-field' }, [
      el('label', { for: 'dp-form-brand', text: '牌子（撳一下快選，或直接打字）' }),
      el('div', { class: 'dp-chip-row', role: 'group', 'aria-label': '常用尿片牌子' },
        ctx.utils.DIAPER_BRAND_PRESETS.map((b) => el('button', {
          type: 'button',
          class: 'milk-chip',
          'aria-pressed': String(f.brand === b),
          text: b,
          onClick: () => {
            f.brand = b;
            render(true);
          }
        }))
      ),
      el('div', { class: 'modal-grid-2' }, [
        brandInput,
        el('input', {
          id: 'dp-form-series',
          type: 'text',
          maxlength: '32',
          placeholder: '系列（選填：例 一級幫、奢寵幫、皇家版）',
          value: f.series,
          onInput: (e) => { f.series = e.target.value; }
        })
      ])
    ]),

    // Size & Tape/Pant row
    el('div', { class: 'dp-size-kind-grid' }, [
      el('div', { class: 'form-field' }, [
        el('span', { class: 'dp-sub-label', text: '尿片尺碼 Size' }),
        el('div', { class: 'dp-size-pills', role: 'group', 'aria-label': '選擇尺碼' },
          ctx.utils.DIAPER_SIZES.map((sz) => el('button', {
            type: 'button',
            class: 'dp-size-btn',
            'aria-pressed': String(f.size === sz),
            text: sz,
            onClick: () => {
              f.size = sz;
              render(true);
            }
          }))
        )
      ]),
      el('div', { class: 'form-field' }, [
        el('span', { class: 'dp-sub-label', text: '款式（貼片同褲仔片數唔同）' }),
        el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '選擇貼片或學習褲' }, [
          el('button', {
            type: 'button',
            class: 'feed-mode-btn',
            'aria-pressed': String(f.diaperKind === 'tape'),
            text: '🧷 貼片',
            onClick: () => { f.diaperKind = 'tape'; render(true); }
          }),
          el('button', {
            type: 'button',
            class: 'feed-mode-btn',
            'aria-pressed': String(f.diaperKind === 'pant'),
            text: '🩲 學習褲／褲仔',
            onClick: () => { f.diaperKind = 'pant'; render(true); }
          })
        ])
      ])
    ]),

    // Price, Pieces per pack, Pack count
    el('div', { class: 'form-field' }, [
      el('div', { class: 'amount-header' }, [
        el('label', { for: 'dp-form-price', text: '價錢與片數（自動除開計每片幾錢）' }),
        totalPcsHintEl
      ]),
      el('div', { class: 'dp-price-math-grid' }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-form-price', text: '折實總價 ($)' }),
          el('input', {
            id: 'dp-form-price',
            type: 'text',
            inputmode: 'decimal',
            placeholder: '例：369',
            value: f.totalPrice,
            onInput: (e) => {
              f.totalPrice = e.target.value;
              refreshLivePreviewOnly();
            }
          })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-form-ppp', text: '每包片數' }),
          el('input', {
            id: 'dp-form-ppp',
            type: 'text',
            inputmode: 'numeric',
            placeholder: '例：64',
            value: f.piecesPerPack,
            onInput: (e) => {
              f.piecesPerPack = e.target.value;
              refreshLivePreviewOnly();
            }
          })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-form-packs', text: '包數' }),
          el('input', {
            id: 'dp-form-packs',
            type: 'text',
            inputmode: 'numeric',
            placeholder: '1',
            value: f.packCount,
            onInput: (e) => {
              f.packCount = e.target.value;
              refreshLivePreviewOnly();
            }
          })
        ])
      ])
    ]),

    liveVerdictBox,

    // Store / Website / Promo note
    el('div', { class: 'form-field' }, [
      el('label', { for: 'dp-form-source', text: '入手地方（鋪頭名或網店）' }),
      el('div', { class: 'dp-chip-row', role: 'group', 'aria-label': '常用入手鋪頭' },
        ctx.utils.DIAPER_SOURCE_PRESETS.map((src) => el('button', {
          type: 'button',
          class: 'milk-chip',
          'aria-pressed': String(f.sourceName === src),
          text: src,
          onClick: () => {
            f.sourceName = src;
            render(true);
          }
        }))
      ),
      storeInput,
      el('div', { class: 'modal-grid-2' }, [
        el('input', {
          id: 'dp-form-url',
          type: 'url',
          placeholder: '網頁 Link（選填：https://... 方便一撳返去買）',
          value: f.sourceUrl,
          onInput: (e) => { f.sourceUrl = e.target.value; }
        }),
        el('input', {
          id: 'dp-form-promo',
          type: 'text',
          maxlength: '80',
          placeholder: '備註（選填：例 買3件折實價、送濕紙巾）',
          value: f.promoNote,
          onInput: (e) => { f.promoNote = e.target.value; }
        })
      ])
    ]),

    local.priceFormError
      ? el('p', { class: 'field-error', role: 'alert', text: local.priceFormError })
      : null,

    local.editingPriceId
      ? el('div', { class: 'dp-form-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-secondary',
            text: '取消修改',
            onClick: () => {
              resetPriceForm(true);
              render(true);
            }
          }),
          el('button', {
            type: 'submit',
            class: 'btn-primary',
            text: '💾 儲存格價修改'
          })
        ])
      : el('div', { class: 'dp-form-actions' }, [
          el('button', {
            type: 'submit',
            class: 'btn-primary',
            text: '✅ 淨係記低格價'
          }),
          el('button', {
            type: 'button',
            class: 'btn-secondary dp-btn-buy-save',
            text: '🛒 記低格價＋買入加落存貨倉',
            onClick: () => savePriceEntry({ alsoBuyToStock: true })
          })
        ])
  ]);
}

function buildPriceRankingSection(tracker) {
  const ranked = ctx.utils.rankDiaperPrices(tracker.prices, {
    size: local.filterSize,
    diaperKind: local.filterKind,
    keyword: local.filterKeyword,
    sortBy: local.sortBy
  });

  const totalActiveQuotes = tracker.prices.filter((p) => p && !p.deletedAt).length;

  const filterCard = el('div', { class: 'card-block dp-filter-card' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '🏆 格價排行榜（預設由每片最平排起）' }),
      el('span', { class: 'chart-badge badge-diaper', text: '共 ' + ranked.length + ' 筆' })
    ]),
    el('div', { class: 'dp-chip-row', role: 'group', 'aria-label': '按尺碼篩選' },
      [['ALL', '全部尺碼']].concat(ctx.utils.DIAPER_SIZES.map((s) => [s, s + '碼'])).map(([val, lbl]) =>
        el('button', {
          type: 'button',
          class: 'milk-chip',
          'aria-pressed': String(local.filterSize === val),
          text: lbl,
          onClick: () => { local.filterSize = val; render(true); }
        })
      )
    ),
    el('div', { class: 'dp-filter-sub-row' }, [
      el('div', { class: 'dp-chip-row', role: 'group', 'aria-label': '按款式篩選' }, [
        ['ALL', '全部款式'],
        ['tape', '🧷 貼片'],
        ['pant', '🩲 褲仔']
      ].map(([val, lbl]) => el('button', {
        type: 'button',
        class: 'milk-chip',
        'aria-pressed': String(local.filterKind === val),
        text: lbl,
        onClick: () => { local.filterKind = val; render(true); }
      }))),
      el('select', {
        class: 'dp-sort-select',
        'aria-label': '排序方式',
        onChange: (e) => { local.sortBy = e.target.value; render(true); }
      }, [
        el('option', { value: 'unit_asc', selected: local.sortBy === 'unit_asc', text: '按 $/片 由平到貴' }),
        el('option', { value: 'date_desc', selected: local.sortBy === 'date_desc', text: '按最新記錄日期' }),
        el('option', { value: 'total_asc', selected: local.sortBy === 'total_asc', text: '按總價由低到高' })
      ])
    ]),
    totalActiveQuotes >= 3
      ? (() => {
          let composing = false;
          const inp = el('input', {
            type: 'search',
            placeholder: '🔍 搜尋牌子、系列或鋪頭名…',
            value: local.filterKeyword
          });
          inp.addEventListener('compositionstart', () => { composing = true; });
          inp.addEventListener('compositionend', (e) => {
            composing = false;
            local.filterKeyword = e.target.value;
            fillPriceListInto(listWrap, tracker);
          });
          inp.addEventListener('input', (e) => {
            if (composing || e.isComposing) return;
            local.filterKeyword = e.target.value;
            fillPriceListInto(listWrap, tracker);
          });
          return inp;
        })()
      : null
  ]);

  const listWrap = el('div', { class: 'dp-price-list' });

  const fillPriceListInto = (container, curTracker) => {
    clear(container);
    const curRanked = ctx.utils.rankDiaperPrices(curTracker.prices, {
      size: local.filterSize,
      diaperKind: local.filterKind,
      keyword: local.filterKeyword,
      sortBy: local.sortBy
    });
    const curTotal = curTracker.prices.filter((p) => p && !p.deletedAt).length;
    if (curRanked.length === 0) {
      container.appendChild(el('div', {
        class: 'empty-state',
        text: curTotal === 0
          ? '暫時未有格價記錄。你可以喺上面直接貼張網店／藥房 Cap 圖，或者手動填第一筆價錢！'
          : '呢個篩選條件下未有格價記錄，試下切換「全部尺碼」或清空搜尋字。'
      }));
      return;
    }
    curRanked.forEach((item) => {
      const packDesc = item.packCount > 1
        ? ('$' + item.totalPrice + ' · ' + item.piecesPerPack + '片 × ' + item.packCount + '包（共 ' + item.totalPieces + ' 片）')
        : ('$' + item.totalPrice + ' · 單包 ' + item.totalPieces + ' 片');

      const avgDiffText = item.sizePeerCount >= 2 && item.diffVsAvg < -0.005
        ? ('比同碼均價平 $' + Math.abs(item.diffVsAvg).toFixed(2) + '/片')
        : '';

      container.appendChild(el('article', {
        class: 'dp-price-card' + (item.isBestInSize ? ' is-best' : '')
      }, [
        el('div', { class: 'dp-price-main' }, [
          el('div', { class: 'dp-price-info' }, [
            el('div', { class: 'dp-badges-line' }, [
              item.isBestInSize
                ? el('span', {
                    class: 'dp-tag dp-tag-best',
                    text: item.sizePeerCount >= 2 ? '🏆 同碼最抵' : '🏆 目前最抵'
                  })
                : null,
              item.isBrandHistoricalLow
                ? el('span', { class: 'dp-tag dp-tag-brandlow', text: '🔥 此牌最平' })
                : null,
              el('span', {
                class: 'dp-tag dp-tag-size',
                text: item.size + '碼 · ' + ctx.utils.DIAPER_KINDS[item.diaperKind]
              }),
              item.sourceName
                ? el('span', { class: 'dp-tag dp-tag-store', text: '📍 ' + item.sourceName })
                : null
            ]),
            el('strong', {
              class: 'dp-price-title',
              text: item.brand + (item.series ? ' · ' + item.series : '')
            }),
            el('span', { class: 'dp-price-pack', text: packDesc }),
            (avgDiffText || item.promoNote)
              ? el('span', {
                  class: 'dp-price-promo',
                  text: [avgDiffText, item.promoNote].filter(Boolean).join(' · ')
                })
              : null,
            el('span', {
              class: 'dp-price-date',
              text: '記錄日期：' + ctx.utils.formatDateChineseWithWeekday(item.recordedDate)
            })
          ]),
          el('div', { class: 'dp-price-unit-box' }, [
            el('strong', { class: 'dp-unit-big', text: '$' + item.unitPrice.toFixed(2) }),
            el('span', { class: 'dp-unit-per', text: '每片' })
          ])
        ]),
        (() => {
          const readOnly = isDiaperReadOnly();
          const btns = [
            item.sourceUrl
              ? el('a', {
                  class: 'btn-mini dp-link-btn',
                  href: item.sourceUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  text: '🔗 開網頁'
                })
              : null
          ];
          if (!readOnly) {
            btns.push(
              el('button', {
                type: 'button',
                class: 'btn-mini btn-accent',
                text: '🛒 按此價加存貨',
                onClick: () => stockCtrl.openBuyFromPriceModal(item)
              }),
              el('button', {
                type: 'button',
                class: 'btn-row-action',
                text: '編輯',
                onClick: () => {
                  local.editingPriceId = item.id;
                  local.ocrFilledBanner = '';
                  local.priceForm = {
                    brand: item.brand,
                    series: item.series || '',
                    size: item.size,
                    diaperKind: item.diaperKind,
                    totalPrice: String(item.totalPrice),
                    piecesPerPack: String(item.piecesPerPack),
                    packCount: String(item.packCount),
                    sourceName: item.sourceName || '',
                    sourceUrl: item.sourceUrl || '',
                    promoNote: item.promoNote || ''
                  };
                  local.savedScrollTop = 0;
                  render(false);
                }
              }),
              el('button', {
                type: 'button',
                class: 'btn-row-action btn-row-delete',
                text: '刪除',
                onClick: () => deletePriceWithUndo(item)
              })
            );
          }
          return btns.some(Boolean) ? el('div', { class: 'dp-card-actions' }, btns) : null;
        })()
      ]));
    });
  };
  fillPriceListInto(listWrap, tracker);

  return el('div', { class: 'dp-section-stack' }, [filterCard, listWrap]);
}

function render(preserveScroll = true) {
  if (!rootEl || !ctx) return;
  if (preserveScroll) captureScrollPos();
  else local.savedScrollTop = 0;

  clear(rootEl);

  const st = ctx.getState();
  const tracker = ctx.utils.normalizeDiaperTracker(st.diaperTracker);
  const stockSnap = ctx.utils.computeDiaperStockStatus(tracker, st.records, Date.now());
  const activeQuoteCount = tracker.prices.filter((p) => p && !p.deletedAt).length;
  const lowBadge = stockSnap.activeItem && stockSnap.activeItem.isLowStock ? ' ⚠️' : '';

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });
  const fixedTop = el('div', { class: 'panel-fixed-top' });
  const scrollBody = el('div', { class: 'panel-scroll-body' });

  // 1. Pinned Top Back Header
  fixedTop.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '← 返回更多',
      onClick: () => ctx.switchTab('more')
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '🧷 尿片格價與存貨倉' }),
      el('span', { text: 'Cap 圖自動入價 · 計每片幾錢 · 換片自動扣存貨' })
    ])
  ]));

  // 2. Pinned Sub-Tab Switcher
  let stockTabBadge = '';
  if (stockSnap.activeItem) {
    stockTabBadge = ' (' + stockSnap.activeItem.size + ':' + stockSnap.activeSizePieces + '片)';
  } else if (stockSnap.unusedBySize.length === 1) {
    stockTabBadge = ' (' + stockSnap.unusedBySize[0].size + ':' + stockSnap.unusedBySize[0].pieces + '片)';
  } else if (stockSnap.unusedBySize.length > 1) {
    stockTabBadge = ' (' + stockSnap.unusedBySize.length + '個碼)';
  }

  fixedTop.appendChild(el('div', { class: 'growth-tabs dp-tabs-2', role: 'tablist', 'aria-label': '切換格價或存貨倉' }, [
    el('button', {
      type: 'button',
      class: 'growth-tab-btn',
      role: 'tab',
      'aria-selected': String(local.subTab === 'price'),
      text: '🏷️ 格價比較' + (activeQuoteCount > 0 ? ' (' + activeQuoteCount + ')' : ''),
      onClick: () => {
        if (local.subTab === 'price') return;
        local.subTab = 'price';
        render(false);
      }
    }),
    el('button', {
      type: 'button',
      class: 'growth-tab-btn',
      role: 'tab',
      'aria-selected': String(local.subTab === 'stock'),
      text: '📦 尿片存貨倉' + stockTabBadge + lowBadge,
      onClick: () => {
        if (local.subTab === 'stock') return;
        local.subTab = 'stock';
        render(false);
      }
    })
  ]));

  // 3. Scrollable Content
  const readOnly = isDiaperReadOnly();
  const contentChildren = [];
  if (readOnly) {
    contentChildren.push(el('div', {
      class: 'storage-banner dp-readonly-banner',
      role: 'status',
      text: '👁 家人唯讀模式：可查睇格價及存貨，新增或調整數量請由管理員處理。'
    }));
  }
  if (local.subTab === 'price') {
    if (!readOnly) {
      contentChildren.push(ocrUi.buildOcrIntakeCard());
      contentChildren.push(buildPriceEntryFormCard(tracker));
    }
    contentChildren.push(buildPriceRankingSection(tracker));
    scrollBody.appendChild(el('div', { class: 'dp-section-stack' }, contentChildren));
  } else {
    contentChildren.push(stockCtrl.buildStockWarehouseSection(tracker, st.records, stockSnap));
    scrollBody.appendChild(el('div', { class: 'dp-section-stack' }, contentChildren));
  }

  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);

  if (preserveScroll) restoreScrollPos();
}

export default {
  async init(sharedCtx) {
    ctx = sharedCtx;
    if (!local.ocrConfigLoaded && ctx.db && typeof ctx.db.getDiaperOcrConfig === 'function') {
      const cfg = await ctx.db.getDiaperOcrConfig();
      local.ocrMode = cfg.mode === 'gemini' ? 'gemini' : 'local';
      local.activeKeyIndex = cfg.activeKeyIndex === 1 ? 1 : 0;
      local.keySlots = Array.isArray(cfg.keys) ? cfg.keys : local.keySlots;
      local.geminiApiKey = cfg.geminiApiKey || '';
      local.ocrConfigLoaded = true;
    }
  },
  mount(container) {
    rootEl = container;
    render(false);

    if (boundPasteHandler) {
      document.removeEventListener('paste', boundPasteHandler);
    }
    boundPasteHandler = (e) => {
      if (!rootEl || isDiaperReadOnly()) return;
      const imgFile = ocrUi.extractImageFromClipboardEvent(e);
      if (!imgFile) return;
      e.preventDefault();
      if (local.subTab !== 'price') {
        local.subTab = 'price';
      }
      ocrUi.handleImageForOcr(imgFile);
    };
    document.addEventListener('paste', boundPasteHandler);
  },
  unmount() {
    if (boundPasteHandler) {
      document.removeEventListener('paste', boundPasteHandler);
      boundPasteHandler = null;
    }
    ocrUi.releaseLocalOcrWorker();
    local.ocrPreviewUrl = '';
    local.lastScannedBlob = null;
    rootEl = null;
  },
  onDataChange(source) {
    if (!rootEl || local.ocrBusy) return;
    if (source === 'permissions_updated' || source === 'sync_merged' || source === 'backup_restored' || source === 'record_saved' || source === 'record_deleted' || source === 'record_restored') {
      render(true);
    }
  }
};
