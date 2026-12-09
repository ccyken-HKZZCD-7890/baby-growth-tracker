/* ==========================================================================
   BB成長記錄表 v1.4 — modules/mod-diaper.js（獨立外掛：尿片格價與存貨倉）
   1. 電話＋電腦通用 Cap 圖自動入資料（支援 Ctrl+V 貼上、剪貼簿讀取、拖放、相簿揀圖、即場影價錢牌）
   2. 雙模識圖：預設免設定本機免費識字（Tesseract.js），另可選填免費 Gemini API Key 升級 AI 高準確識圖（支援一圖多貨批次入數）
   3. 智能單價排行榜：自動換算「$/片」，標示 🏆 同碼最抵 與 🔥 此牌史低，支援一鍵「買入加存貨」與開網店連結
   4. 尿片存貨倉：與日常快記「換片」自動連動扣數（刪記錄自動加返），按近 7 日用量預測夠用幾多日及低存貨提醒
   ========================================================================== */

import {
  extractImageFromClipboardEvent,
  readClipboardImageBlob,
  recognizeByLocalOcr,
  recognizeByGeminiVision,
  getGeminiDailyUsage,
  releaseLocalOcrWorker
} from '../core/diaper-ocr.js';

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
    const unit = p / totalPcs;
    return {
      ready: true,
      totalPcs,
      unitLabel: 'HK$' + unit.toFixed(2) + ' / 片',
      subLabel: '合共 ' + totalPcs + ' 片（$' + p.toFixed(p % 1 === 0 ? 0 : 1) + ' ÷ ' + totalPcs + '）'
    };
  }
  return {
    ready: false,
    totalPcs,
    unitLabel: '輸入價錢同片數即計 $/片',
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
   1. Cap 圖識字主流程（本機免費 OCR ／ Gemini AI 雙模）
   ========================================================================== */

async function handleImageForOcr(fileOrBlob, forceMode) {
  if (!fileOrBlob || local.ocrBusy) return;
  local.lastScannedBlob = fileOrBlob;
  local.ocrBusy = true;
  local.ocrError = '';
  local.ocrFilledBanner = '';
  local.batchCandidates = [];
  local.ocrStatusText = '正在讀取截圖…';
  render(true);

  const targetMode = forceMode || (local.ocrMode === 'gemini' && local.geminiApiKey ? 'gemini' : 'local');

  try {
    let relayCfg = null;
    if (targetMode === 'gemini' && ctx.db && typeof ctx.db.getSyncConfig === 'function') {
      try {
        const sc = await ctx.db.getSyncConfig();
        if (sc && sc.url && sc.secret) {
          relayCfg = { url: sc.url, secret: sc.secret };
        }
      } catch (_) {}
    }

    const res = targetMode === 'gemini'
      ? await recognizeByGeminiVision(fileOrBlob, local.geminiApiKey, (msg) => {
          local.ocrStatusText = msg;
          const statusNode = rootEl && rootEl.querySelector('#dp-ocr-live-msg');
          if (statusNode) statusNode.textContent = msg;
        }, relayCfg)
      : await recognizeByLocalOcr(fileOrBlob, (msg) => {
          local.ocrStatusText = msg;
          const statusNode = rootEl && rootEl.querySelector('#dp-ocr-live-msg');
          if (statusNode) statusNode.textContent = msg;
        });

    local.ocrPreviewUrl = res.previewUrl || '';
    const validItems = (res.items || []).filter((it) => it && it.hasUsefulData);

    if (validItems.length === 0) {
      local.ocrError = '未能從呢張圖搵到清晰嘅尿片價錢或片數，你可以手動填寫，或者裁大價錢部分再試。';
    } else if (validItems.length === 1) {
      applyOcrItemToForm(validItems[0]);
      ctx.toast('✨ 已自動填好 Cap 圖資料，核對後即可儲存！');
    } else {
      local.batchCandidates = validItems.map((it, idx) => ({
        ...it,
        _cid: 'cand_' + idx,
        checked: Boolean(it.brand && Number(it.totalPrice) > 0 && Number(it.piecesPerPack) > 0)
      }));
      applyOcrItemToForm(validItems[0]);
      ctx.toast('✨ 從截圖搵到 ' + validItems.length + ' 款尿片優惠，可一鍵批次儲存！');
    }
  } catch (err) {
    local.ocrError = err && err.message ? err.message : '識圖失敗，請重試或手動輸入';
  } finally {
    local.ocrBusy = false;
    local.ocrStatusText = '';
    render(true);
  }
}

/* ==========================================================================
   2. 儲存、編輯、刪除與買入加倉操作
   ========================================================================== */

async function savePriceEntry({ alsoBuyToStock = false } = {}) {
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

function openBuyFromPriceModal(priceItem) {
  let buyMode = priceItem.packCount > 1 ? 'bundle' : 'pack';
  let qty = 1;

  const renderModalContent = () => {
    const unitPieces = buyMode === 'bundle' ? priceItem.totalPieces : priceItem.piecesPerPack;
    const totalAdded = Math.max(1, qty) * unitPieces;

    const qtyDisplay = el('strong', { class: 'dp-buy-preview-num', text: '+' + totalAdded + ' 片' });
    const body = el('div', { class: 'dp-modal-stack' }, [
      el('p', {
        class: 'helper-text',
        text: priceItem.brand + (priceItem.series ? ' · ' + priceItem.series : '') + ' · ' +
          priceItem.size + '碼（' + ctx.utils.DIAPER_KINDS[priceItem.diaperKind] + '）'
      }),
      priceItem.packCount > 1
        ? el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '買入單位' }, [
            el('button', {
              type: 'button',
              class: 'feed-mode-btn',
              'aria-pressed': String(buyMode === 'bundle'),
              text: '按優惠組數（每組 ' + priceItem.totalPieces + ' 片）',
              onClick: () => { buyMode = 'bundle'; refreshBody(); }
            }),
            el('button', {
              type: 'button',
              class: 'feed-mode-btn',
              'aria-pressed': String(buyMode === 'pack'),
              text: '按單包計（每包 ' + priceItem.piecesPerPack + ' 片）',
              onClick: () => { buyMode = 'pack'; refreshBody(); }
            })
          ])
        : null,
      el('div', { class: 'dp-qty-stepper' }, [
        el('button', {
          type: 'button',
          class: 'btn-secondary dp-step-btn',
          text: '−',
          disabled: qty <= 1,
          onClick: () => { if (qty > 1) { qty -= 1; refreshBody(); } }
        }),
        el('div', { class: 'dp-step-center' }, [
          el('strong', { text: '買入 ' + qty + (buyMode === 'bundle' && priceItem.packCount > 1 ? ' 組' : ' 包') }),
          qtyDisplay
        ]),
        el('button', {
          type: 'button',
          class: 'btn-secondary dp-step-btn',
          text: '＋',
          onClick: () => { if (qty < 30) { qty += 1; refreshBody(); } }
        })
      ]),
      el('div', { class: 'modal-footer' }, [
        el('button', {
          type: 'button',
          class: 'btn-secondary',
          text: '取消',
          onClick: () => ctx.closeDynamicModal()
        }),
        el('button', {
          type: 'button',
          class: 'btn-primary',
          text: '🛒 確認加落存貨倉',
          onClick: async () => {
            const st = ctx.getState();
            const res = ctx.utils.addStockFromPriceItem(st.diaperTracker, priceItem, qty, st.records, Date.now(), buyMode);
            ctx.closeDynamicModal();
            await ctx.updateDiaperTracker(
              res.tracker,
              '🛒 已將 ' + res.addedPieces + ' 片「' + priceItem.brand + ' ' + priceItem.size + '碼」加入存貨倉！'
            );
            render(true);
          }
        })
      ])
    ]);
    return body;
  };

  const container = el('div');
  const refreshBody = () => {
    clear(container);
    container.appendChild(renderModalContent());
  };
  refreshBody();

  ctx.openDynamicModal({
    title: '🛒 按此款買入加存貨',
    content: container
  });
}

function openEditExactStockModal(stockView) {
  let exactVal = String(stockView.remainingPieces);
  let pppVal = String(stockView.piecesPerPack);
  let errNode = null;

  const inputExact = el('input', {
    id: 'dp-exact-pieces-input',
    type: 'text',
    inputmode: 'numeric',
    value: exactVal,
    onInput: (e) => { exactVal = e.target.value; }
  });

  const inputPpp = el('input', {
    id: 'dp-exact-ppp-input',
    type: 'text',
    inputmode: 'numeric',
    value: pppVal,
    onInput: (e) => { pppVal = e.target.value; }
  });

  errNode = el('p', { class: 'field-error', role: 'alert', hidden: true });

  const form = el('form', {
    class: 'dp-modal-stack',
    novalidate: 'novalidate',
    onSubmit: async (e) => {
      e.preventDefault();
      const nextPieces = Number(exactVal.trim());
      const nextPpp = Number(pppVal.trim());
      if (!Number.isInteger(nextPieces) || nextPieces < 0 || nextPieces > 99999) {
        errNode.textContent = '請輸入 0 或以上嘅整數總片數';
        errNode.hidden = false;
        return;
      }
      if (!Number.isInteger(nextPpp) || nextPpp < 1 || nextPpp > 500) {
        errNode.textContent = '每包片數請輸入 1 至 500 之間嘅整數';
        errNode.hidden = false;
        return;
      }

      const st = ctx.getState();
      const now = Date.now();
      let updated = ctx.utils.adjustDiaperStock(st.diaperTracker, stockView.id, 0, st.records, now, nextPieces);
      updated = {
        ...updated,
        stocks: updated.stocks.map((s) => s.id === stockView.id ? { ...s, piecesPerPack: nextPpp } : s)
      };
      ctx.closeDynamicModal();
      await ctx.updateDiaperTracker(updated, '✅ 已更新「' + stockView.brand + ' ' + stockView.size + '碼」現存為 ' + nextPieces + ' 片');
      render(true);
    }
  }, [
    el('p', {
      class: 'helper-text',
      text: stockView.brand + (stockView.series ? ' · ' + stockView.series : '') + ' · ' + stockView.size + '碼（' + ctx.utils.DIAPER_KINDS[stockView.diaperKind] + '）'
    }),
    el('div', { class: 'modal-grid-2' }, [
      el('div', { class: 'form-field' }, [
        el('label', { for: 'dp-exact-pieces-input', text: '目前屋企實際總片數' }),
        inputExact
      ]),
      el('div', { class: 'form-field' }, [
        el('label', { for: 'dp-exact-ppp-input', text: '每包片數（方便加減整包）' }),
        inputPpp
      ])
    ]),
    errNode,
    el('div', { class: 'modal-footer' }, [
      el('button', {
        type: 'button',
        class: 'btn-secondary',
        text: '取消',
        onClick: () => ctx.closeDynamicModal()
      }),
      el('button', {
        type: 'submit',
        class: 'btn-primary',
        text: '儲存片數'
      })
    ])
  ]);

  ctx.openDynamicModal({
    title: '✏️ 直接修改現存片數',
    content: form,
    focusEl: inputExact
  });
}

async function deleteStockWithUndo(stockView) {
  const st = ctx.getState();
  const prevTracker = ctx.utils.normalizeDiaperTracker(st.diaperTracker);
  const now = Date.now();

  const nextStocks = prevTracker.stocks.map((s) =>
    s.id === stockView.id
      ? { ...s, deletedAt: now, updatedAt: Math.max(now, s.updatedAt + 1) }
      : s
  );
  const nextActive = prevTracker.activeStockId === stockView.id ? '' : prevTracker.activeStockId;

  await ctx.updateDiaperTracker({
    ...prevTracker,
    activeStockId: nextActive,
    stocks: nextStocks,
    updatedAt: Math.max(now, prevTracker.updatedAt + 1)
  }, '已移除「' + stockView.brand + ' ' + stockView.size + '碼」存貨卡', async () => {
    const restoreNow = Date.now();
    const cur = ctx.utils.normalizeDiaperTracker(ctx.getState().diaperTracker);
    const restoredStocks = cur.stocks.map((s) =>
      s.id === stockView.id
        ? { ...stockView, deletedAt: null, updatedAt: Math.max(restoreNow, s.updatedAt + 1) }
        : s
    );
    await ctx.updateDiaperTracker({
      ...cur,
      activeStockId: cur.activeStockId || (stockView.isActive ? stockView.id : ''),
      stocks: restoredStocks,
      updatedAt: Math.max(restoreNow, cur.updatedAt + 1)
    }, '↩️ 已復原存貨卡');
    render(true);
  });
  render(true);
}

async function addManualStockItem(e) {
  e.preventDefault();
  local.stockFormError = '';
  const f = local.stockForm;
  const brand = ctx.utils.sanitizeText(f.brand || '', 36);
  if (!brand) {
    local.stockFormError = '請揀選或輸入尿片牌子';
    render(true);
    return;
  }

  const ppp = Number(f.piecesPerPack);
  if (!Number.isInteger(ppp) || ppp < 1 || ppp > 500) {
    local.stockFormError = '每包片數請輸入 1 至 500 嘅整數';
    render(true);
    return;
  }

  const packs = Number(f.fullPacks || 0);
  const loose = Number(f.loosePieces || 0);
  if (!Number.isInteger(packs) || packs < 0 || !Number.isInteger(loose) || loose < 0) {
    local.stockFormError = '包數同散片數請輸入 0 或以上整數';
    render(true);
    return;
  }

  const totalPieces = packs * ppp + loose;
  if (totalPieces <= 0) {
    local.stockFormError = '請輸入最少 1 片或 1 包存貨';
    render(true);
    return;
  }

  const st = ctx.getState();
  const curTracker = ctx.utils.normalizeDiaperTracker(st.diaperTracker);
  const now = Date.now();
  const snap = ctx.utils.computeDiaperStockStatus(curTracker, st.records, now);

  const brandKey = brand.toLowerCase();
  const seriesClean = ctx.utils.sanitizeText(f.series || '', 32);
  const existing = snap.items.find((s) =>
    s.brand.trim().toLowerCase() === brandKey &&
    (s.series || '').trim().toLowerCase() === seriesClean.toLowerCase() &&
    s.size === f.size &&
    s.diaperKind === f.diaperKind
  );

  let nextTracker;
  if (existing) {
    const combined = existing.remainingPieces + totalPieces;
    nextTracker = ctx.utils.adjustDiaperStock(curTracker, existing.id, 0, st.records, now, combined);
    nextTracker = {
      ...nextTracker,
      stocks: nextTracker.stocks.map((s) => s.id === existing.id ? { ...s, piecesPerPack: ppp } : s)
    };
    if (f.setAsActive || !nextTracker.activeStockId) {
      nextTracker = ctx.utils.setActiveDiaperStock(nextTracker, existing.id, st.records, now);
    }
  } else {
    const newItem = ctx.utils.normalizeDiaperStockItem({
      id: ctx.utils.generateId('ds'),
      brand,
      series: seriesClean,
      size: f.size,
      diaperKind: f.diaperKind,
      piecesPerPack: ppp,
      basePieces: totalPieces,
      baseAnchorMs: now,
      lowStockDays: 5,
      updatedAt: now,
      deletedAt: null
    });
    nextTracker = {
      ...curTracker,
      stocks: curTracker.stocks.concat([newItem]),
      updatedAt: Math.max(now, curTracker.updatedAt + 1)
    };
    if (f.setAsActive || !nextTracker.activeStockId) {
      nextTracker = ctx.utils.setActiveDiaperStock(nextTracker, newItem.id, st.records, now);
    }
  }

  local.stockFormOpen = false;
  local.stockForm.loosePieces = '0';
  local.stockForm.fullPacks = '1';
  await ctx.updateDiaperTracker(nextTracker, '📦 已將 ' + totalPieces + ' 片「' + brand + ' ' + f.size + '碼」加入存貨倉！');
  render(true);
}

/* ==========================================================================
   3. 分頁畫面建構（左頁：格價比較 ／ 右頁：尿片存貨倉）
   ========================================================================== */

function buildOcrIntakeCard() {
  const filePickerInput = el('input', {
    id: 'dp-input-screenshot',
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onChange: (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) handleImageForOcr(f);
    }
  });

  const cameraInput = el('input', {
    id: 'dp-input-camera',
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    hidden: true,
    onChange: (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) handleImageForOcr(f);
    }
  });

  const usingAi = local.ocrMode === 'gemini' && Boolean(local.geminiApiKey);

  const dropzone = el('div', {
    class: 'dp-ocr-dropzone' + (local.ocrBusy ? ' is-busy' : ''),
    onDragOver: (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    },
    onDragLeave: () => {
      dropzone.classList.remove('is-dragover');
    },
    onDrop: (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && f.type && f.type.startsWith('image/')) {
        handleImageForOcr(f);
      } else {
        ctx.toast('請拖入 PNG / JPG / WebP 截圖檔案');
      }
    }
  }, [
    filePickerInput,
    cameraInput,
    el('div', { class: 'dp-ocr-btn-grid' }, [
      el('button', {
        type: 'button',
        class: 'btn-primary dp-ocr-main-btn',
        disabled: local.ocrBusy,
        text: '🖼️ 揀 Cap 圖',
        onClick: () => filePickerInput.click()
      }),
      el('button', {
        type: 'button',
        class: 'btn-secondary dp-ocr-main-btn',
        disabled: local.ocrBusy,
        text: '📋 貼上 Cap 圖',
        onClick: async () => {
          try {
            const blob = await readClipboardImageBlob();
            await handleImageForOcr(blob);
          } catch (err) {
            ctx.toast(err && err.message ? err.message : '未能讀取剪貼簿截圖');
          }
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-secondary dp-ocr-main-btn',
        disabled: local.ocrBusy,
        text: '📷 影價錢牌',
        onClick: () => cameraInput.click()
      })
    ]),
    el('p', {
      class: 'dp-ocr-tip',
      text: '💡 電腦 Cap 圖後直接按 Ctrl + V 或拖張圖入嚟即得；iPhone Cap 圖可揀「拷貝並刪除」再撳「貼上 Cap 圖」免塞爆相簿。'
    })
  ]);

  // Settings collapsible
  const slotInputs = [0, 1].map((idx) => {
    const slot = local.keySlots[idx] || { name: '鎖匙 ' + (idx + 1), key: '' };
    return {
      nameInput: el('input', {
        type: 'text',
        class: 'dp-key-name-input',
        maxlength: '32',
        placeholder: '鎖匙名稱（例：主號）',
        value: slot.name
      }),
      keyInput: el('input', {
        id: idx === 0 ? 'dp-gemini-key-input' : 'dp-gemini-key-input-2',
        type: 'password',
        autocomplete: 'off',
        placeholder: '貼上免費 AIza... 鎖匙（只儲本機）',
        value: slot.key
      })
    };
  });

  async function persistOcrKeys(nextMode, nextActiveIdx, toastMsg) {
    local.ocrMode = nextMode;
    local.activeKeyIndex = nextActiveIdx === 1 ? 1 : 0;
    local.keySlots = slotInputs.map((pair, idx) => ({
      name: String(pair.nameInput.value || '').trim() || ('鎖匙 ' + (idx + 1)),
      key: String(pair.keyInput.value || '').trim()
    }));
    const saved = await ctx.db.saveDiaperOcrConfig({
      mode: local.ocrMode,
      activeKeyIndex: local.activeKeyIndex,
      keys: local.keySlots
    });
    local.keySlots = saved.keys;
    local.activeKeyIndex = saved.activeKeyIndex;
    local.geminiApiKey = saved.geminiApiKey;
    if (toastMsg) ctx.toast(toastMsg);
    render(true);
  }

  const settingsDetails = el('details', {
    class: 'dp-ocr-settings',
    open: local.ocrSettingsOpen,
    onToggle: (e) => { local.ocrSettingsOpen = Boolean(e.target.open); }
  }, [
    el('summary', {
      class: 'dp-ocr-settings-summary',
      text: '⚙️ 識圖模式：' + (usingAi ? '✨ AI 高準確識圖（已啟用：' + ((local.keySlots[local.activeKeyIndex] || {}).name || '鎖匙') + '）' : '🆓 內置免費識字（免設定）')
    }),
    el('div', { class: 'dp-ocr-settings-body' }, [
      el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '識圖模式選擇' }, [
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(local.ocrMode === 'local'),
          text: '🆓 內置免費識字（免鎖匙）',
          onClick: async () => {
            await persistOcrKeys('local', local.activeKeyIndex);
          }
        }),
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(local.ocrMode === 'gemini'),
          text: '✨ AI 超準識圖（一圖多貨）',
          onClick: async () => {
            await persistOcrKeys('gemini', local.activeKeyIndex);
          }
        })
      ]),
      local.ocrMode === 'gemini'
        ? el('div', { class: 'dp-ai-key-box' }, [
            el('p', {
              class: 'helper-text',
              text: '可存 2 條免費鎖匙並隨時改名同切換啟用，全部只儲喺你呢部機本機：'
            }),
            ...[0, 1].map((idx) => {
              const isAct = local.activeKeyIndex === idx;
              const pair = slotInputs[idx];
              return el('div', { class: 'dp-key-slot' + (isAct ? ' is-active' : '') }, [
                el('div', { class: 'dp-key-slot-head' }, [
                  el('button', {
                    type: 'button',
                    class: 'btn-mini ' + (isAct ? 'btn-accent' : ''),
                    'aria-pressed': String(isAct),
                    text: isAct ? '✓ 啟用中' : '啟用此鎖匙',
                    onClick: async () => {
                      const label = String(pair.nameInput.value || '').trim() || ('鎖匙 ' + (idx + 1));
                      await persistOcrKeys('gemini', idx, '✅ 已切換啟用：' + label);
                    }
                  }),
                  pair.nameInput,
                  el('button', {
                    type: 'button',
                    class: 'btn-mini',
                    text: '清除',
                    onClick: async () => {
                      pair.keyInput.value = '';
                      await persistOcrKeys('gemini', local.activeKeyIndex, '已清除鎖匙 ' + (idx + 1));
                    }
                  })
                ]),
                el('div', { class: 'dp-key-row' }, [pair.keyInput])
              ]);
            }),
            el('div', { class: 'history-summary-row' }, [
              el('a', {
                class: 'dp-ext-link',
                href: 'https://aistudio.google.com/apikey',
                target: '_blank',
                rel: 'noopener noreferrer',
                text: '🔗 免費領取 Google AI 鎖匙（30 秒搞掂）'
              }),
              el('button', {
                type: 'button',
                class: 'btn-mini btn-accent',
                text: '💾 儲存鎖匙設定',
                onClick: async () => {
                  await persistOcrKeys('gemini', local.activeKeyIndex, '✅ 已於本機儲存 AI 識圖鎖匙設定');
                }
              })
            ]),
            (() => {
              const usage = getGeminiDailyUsage();
              const count = usage && Number(usage.totalCalls) ? Number(usage.totalCalls) : 0;
              const breakdown = Object.keys((usage && usage.byModel) || {})
                .map((m) => m + ': ' + usage.byModel[m] + '次')
                .join('・');
              return el('p', {
                class: 'helper-text',
                text: count > 0
                  ? ('📊 今日已用 AI 識圖 ' + count + ' 次' + (breakdown ? '（' + breakdown + '）' : ''))
                  : '📊 今日已用 AI 識圖 0 次（每日凌晨自動歸零）'
              });
            })()
          ])
        : el('p', {
            class: 'helper-text',
            text: '目前使用內置免費識字，張圖完全留喺你部機入面分析，唔使申請任何嘢即可直接用。'
          })
    ])
  ]);

  // Batch multi-item candidates view (if AI extracted 2+ items from one screenshot)
  const batchBox = local.batchCandidates.length > 1
    ? el('div', { class: 'dp-batch-box' }, [
        el('div', { class: 'amount-header' }, [
          el('strong', { class: 'field-label', text: '✨ 呢張截圖一次過搵到 ' + local.batchCandidates.length + ' 款尿片優惠' }),
          el('button', {
            type: 'button',
            class: 'btn-mini',
            text: '收起',
            onClick: () => { local.batchCandidates = []; render(true); }
          })
        ]),
        el('div', { class: 'dp-batch-list' },
          local.batchCandidates.map((cand) => {
            const pNum = Number(cand.totalPrice) || 0;
            const pcs = Number(cand.totalPieces) || (Number(cand.piecesPerPack) || 0) * (Number(cand.packCount) || 1);
            const unitTxt = pNum > 0 && pcs > 0 ? ('$' + (pNum / pcs).toFixed(2) + '/片') : '待補片數/價錢';
            return el('div', { class: 'dp-batch-row' }, [
              el('label', { class: 'dp-batch-label' }, [
                el('input', {
                  type: 'checkbox',
                  checked: cand.checked,
                  onChange: (e) => { cand.checked = Boolean(e.target.checked); }
                }),
                el('span', {
                  text: (cand.brand || '未知牌子') + (cand.series ? ' ' + cand.series : '') + ' · ' +
                    cand.size + '碼(' + ctx.utils.DIAPER_KINDS[cand.diaperKind] + ') · ' +
                    (pNum > 0 ? '$' + pNum : '$?') + ' / ' + (pcs > 0 ? pcs + '片' : '?片') + '（' + unitTxt + '）'
                })
              ]),
              el('button', {
                type: 'button',
                class: 'btn-mini',
                text: '填入微調',
                onClick: () => {
                  applyOcrItemToForm(cand);
                  render(true);
                }
              })
            ]);
          })
        ),
        el('button', {
          type: 'button',
          class: 'btn-primary',
          text: '✅ 一鍵將剔選貨品全部存入格價表',
          onClick: () => saveBatchCandidates()
        })
      ])
    : null;

  return el('div', { class: 'card-block dp-ocr-card' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '📷 Cap 圖自動入資料（電話＋電腦都得）' }),
      local.ocrPreviewUrl
        ? el('button', {
            type: 'button',
            class: 'btn-mini',
            text: '清除截圖提示',
            onClick: () => {
              local.ocrPreviewUrl = '';
              local.ocrError = '';
              local.ocrFilledBanner = '';
              local.batchCandidates = [];
              render(true);
            }
          })
        : null
    ]),
    dropzone,
    local.ocrBusy
      ? el('div', { class: 'dp-ocr-progress', role: 'status', 'aria-live': 'polite' }, [
          el('span', { id: 'dp-ocr-live-msg', text: local.ocrStatusText || '正在辨識截圖文字…' })
        ])
      : null,
    local.ocrError
      ? el('div', { class: 'dp-ocr-error-box', role: 'alert' }, [
          el('span', { text: '⚠️ ' + local.ocrError }),
          usingAi && local.lastScannedBlob
            ? el('button', {
                type: 'button',
                class: 'btn-mini btn-accent',
                text: '改用內置免費識字重試',
                onClick: () => handleImageForOcr(local.lastScannedBlob, 'local')
              })
            : null
        ])
      : null,
    batchBox,
    settingsDetails
  ]);
}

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
      ? el('input', {
          type: 'search',
          placeholder: '🔍 搜尋牌子、系列或鋪頭名…',
          value: local.filterKeyword,
          onInput: (e) => {
            local.filterKeyword = e.target.value;
            render(true);
          }
        })
      : null
  ]);

  const listWrap = el('div', { class: 'dp-price-list' });

  if (ranked.length === 0) {
    listWrap.appendChild(el('div', {
      class: 'empty-state',
      text: totalActiveQuotes === 0
        ? '暫時未有格價記錄。你可以喺上面直接貼張網店／藥房 Cap 圖，或者手動填第一筆價錢！'
        : '呢個篩選條件下未有格價記錄，試下切換「全部尺碼」或清空搜尋字。'
    }));
  } else {
    ranked.forEach((item) => {
      const packDesc = item.packCount > 1
        ? ('$' + item.totalPrice + ' · ' + item.piecesPerPack + '片 × ' + item.packCount + '包（共 ' + item.totalPieces + ' 片）')
        : ('$' + item.totalPrice + ' · 單包 ' + item.totalPieces + ' 片');

      const avgDiffText = item.sizePeerCount >= 2 && item.diffVsAvg < -0.005
        ? ('比同碼均價平 $' + Math.abs(item.diffVsAvg).toFixed(2) + '/片')
        : '';

      listWrap.appendChild(el('article', {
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
        el('div', { class: 'dp-card-actions' }, [
          item.sourceUrl
            ? el('a', {
                class: 'btn-mini dp-link-btn',
                href: item.sourceUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
                text: '🔗 開網頁'
              })
            : null,
          el('button', {
            type: 'button',
            class: 'btn-mini btn-accent',
            text: '🛒 按此價加存貨',
            onClick: () => openBuyFromPriceModal(item)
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
        ])
      ]));
    });
  }

  return el('div', { class: 'dp-section-stack' }, [filterCard, listWrap]);
}

function buildStockWarehouseSection(tracker, records) {
  const now = Date.now();
  const snap = ctx.utils.computeDiaperStockStatus(tracker, records, now);
  const active = snap.activeItem;

  const burnDesc = snap.burnRate.isEstimatedDefault
    ? '暫未有近 7 日換片記錄，先按每日 7 片估算'
    : ('按近 7 日實際平均每日換 ' + snap.burnRate.dailyRate + ' 片計算');

  let headlineNode;
  if (active) {
    const packBreakdown = '約 ' + active.fullPacks + ' 包 + ' + active.loosePieces + ' 散片（每包 ' + active.piecesPerPack + ' 片）';
    const dayEstimateText = active.daysLeft !== null
      ? ('預計夠用約 ' + active.daysLeft + ' 日' + (active.runOutDateKey ? ' · 約用到 ' + ctx.utils.formatDateChineseWithWeekday(active.runOutDateKey) : ''))
      : '';

    headlineNode = el('div', {
      class: 'dp-stock-hero' + (active.isLowStock ? ' is-low' : '')
    }, [
      el('div', { class: 'dp-stock-hero-top' }, [
        el('span', {
          class: 'dp-tag ' + (active.isLowStock ? 'dp-tag-warn' : 'dp-tag-best'),
          text: active.isLowStock ? '⚠️ 存貨少過 ' + active.lowStockDays + ' 日，記得趁特價補貨！' : '✅ 現正使用中'
        }),
        el('span', { class: 'field-hint', text: '全倉合共 ' + snap.totalPiecesAll + ' 片' })
      ]),
      el('strong', {
        class: 'dp-stock-hero-brand',
        text: active.brand + (active.series ? ' · ' + active.series : '') + ' · ' + active.size + '碼（' + ctx.utils.DIAPER_KINDS[active.diaperKind] + '）'
      }),
      el('div', { class: 'dp-stock-hero-metrics' }, [
        el('div', { class: 'dp-hero-metric' }, [
          el('span', { class: 'stat-label', text: '現用剩餘' }),
          el('strong', { class: 'dp-hero-big', text: active.remainingPieces + ' 片' }),
          el('small', { text: packBreakdown })
        ]),
        el('div', { class: 'dp-hero-metric' }, [
          el('span', { class: 'stat-label', text: '預計夠用幾耐' }),
          el('strong', { class: 'dp-hero-big', text: active.daysLeft !== null ? ('約 ' + Math.floor(active.daysLeft) + ' 日') : '--' }),
          el('small', { text: dayEstimateText || burnDesc })
        ])
      ]),
      el('p', { class: 'helper-text', text: '📊 ' + burnDesc })
    ]);
  } else {
    headlineNode = el('div', { class: 'dp-stock-hero is-empty' }, [
      el('strong', { text: '📦 尚未設定「現正使用中」嘅尿片存貨' }),
      el('p', {
        class: 'helper-text',
        text: snap.items.length > 0
          ? '請喺下方揀一款尿片撳「設為現正使用」，系統就會自動同換片記錄連動扣數同計夠用日數。'
          : '你可以喺「格價比較」撳「🛒 記低格價＋買入加落存貨倉」，或者喺下方直接新增屋企現有尿片！'
      })
    ]);
  }

  const summaryCard = el('div', { class: 'card-block' }, [
    headlineNode,
    el('div', { class: 'dp-autodeduct-row' }, [
      el('div', { class: 'dp-autodeduct-text' }, [
        el('strong', { text: '⚡ 主頁每次記「換片」自動扣 1 片現用存貨' }),
        el('small', { text: '喺過往清單刪除換片記錄亦會自動加返 1 片，兩部電話同時用都唔會扣錯數' })
      ]),
      el('button', {
        type: 'button',
        class: 'btn-mini ' + (snap.autoDeduct ? 'btn-accent' : ''),
        'aria-pressed': String(snap.autoDeduct),
        text: snap.autoDeduct ? '開啟中 ✓' : '已關閉',
        onClick: async () => {
          const next = ctx.utils.setDiaperAutoDeduct(tracker, !snap.autoDeduct, records, Date.now());
          await ctx.updateDiaperTracker(
            next,
            !snap.autoDeduct ? '⚡ 已開啟換片自動扣減存貨' : '已暫停換片自動扣減存貨'
          );
          render(true);
        }
      })
    ])
  ]);

  // Stock cards list
  const stockList = el('div', { class: 'dp-stock-list' });
  snap.items.forEach((stItem) => {
    const packSummary = '約 ' + stItem.fullPacks + ' 包 + ' + stItem.loosePieces + ' 散片（每包 ' + stItem.piecesPerPack + ' 片）';
    stockList.appendChild(el('article', {
      class: 'dp-stock-card' + (stItem.isActive ? ' is-active' : '') + (stItem.isLowStock ? ' is-low' : '')
    }, [
      el('div', { class: 'dp-stock-card-head' }, [
        el('div', { class: 'dp-stock-title-wrap' }, [
          el('div', { class: 'dp-badges-line' }, [
            el('span', {
              class: 'dp-tag dp-tag-size',
              text: stItem.size + '碼 · ' + ctx.utils.DIAPER_KINDS[stItem.diaperKind]
            }),
            stItem.isActive
              ? el('span', { class: 'dp-tag dp-tag-best', text: '✅ 現正使用中' })
              : el('button', {
                  type: 'button',
                  class: 'btn-mini',
                  text: '設為現正使用',
                  onClick: async () => {
                    const next = ctx.utils.setActiveDiaperStock(tracker, stItem.id, records, Date.now());
                    await ctx.updateDiaperTracker(next, '✅ 已切換現用尿片為「' + stItem.brand + ' ' + stItem.size + '碼」');
                    render(true);
                  }
                })
          ]),
          el('strong', {
            class: 'dp-price-title',
            text: stItem.brand + (stItem.series ? ' · ' + stItem.series : '')
          }),
          el('span', { class: 'helper-text', text: packSummary })
        ]),
        el('div', { class: 'dp-price-unit-box' }, [
          el('strong', { class: 'dp-unit-big', text: stItem.remainingPieces + ' 片' }),
          el('span', {
            class: 'dp-unit-per',
            text: stItem.daysLeft !== null ? ('約夠 ' + Math.floor(stItem.daysLeft) + ' 日') : '剩餘'
          })
        ])
      ]),

      el('div', { class: 'dp-stock-quick-btns' }, [
        el('button', {
          type: 'button',
          class: 'btn-secondary dp-adj-btn',
          text: '+1 包 (+' + stItem.piecesPerPack + ')',
          onClick: async () => {
            const next = ctx.utils.adjustDiaperStock(tracker, stItem.id, stItem.piecesPerPack, records, Date.now());
            await ctx.updateDiaperTracker(next, '📦 已加 1 包（+' + stItem.piecesPerPack + ' 片）');
            render(true);
          }
        }),
        el('button', {
          type: 'button',
          class: 'btn-secondary dp-adj-btn',
          disabled: stItem.remainingPieces === 0,
          text: '-1 包 (-' + stItem.piecesPerPack + ')',
          onClick: async () => {
            const next = ctx.utils.adjustDiaperStock(tracker, stItem.id, -stItem.piecesPerPack, records, Date.now());
            await ctx.updateDiaperTracker(next, '已扣減 1 包');
            render(true);
          }
        }),
        el('button', {
          type: 'button',
          class: 'btn-secondary dp-adj-btn',
          text: '+1 片',
          onClick: async () => {
            const next = ctx.utils.adjustDiaperStock(tracker, stItem.id, 1, records, Date.now());
            await ctx.updateDiaperTracker(next);
            render(true);
          }
        }),
        el('button', {
          type: 'button',
          class: 'btn-secondary dp-adj-btn',
          disabled: stItem.remainingPieces === 0,
          text: '-1 片',
          onClick: async () => {
            const next = ctx.utils.adjustDiaperStock(tracker, stItem.id, -1, records, Date.now());
            await ctx.updateDiaperTracker(next);
            render(true);
          }
        })
      ]),

      el('div', { class: 'dp-card-actions' }, [
        el('button', {
          type: 'button',
          class: 'btn-row-action',
          text: '✏️ 直接改總片數',
          onClick: () => openEditExactStockModal(stItem)
        }),
        el('button', {
          type: 'button',
          class: 'btn-row-action btn-row-delete',
          text: '移除',
          onClick: () => deleteStockWithUndo(stItem)
        })
      ])
    ]));
  });

  // Add stock manual form (collapsible so warehouse stays super clean)
  const sf = local.stockForm;
  const calcTotalPcs = (Math.max(0, Number(sf.fullPacks) || 0) * Math.max(1, Number(sf.piecesPerPack) || 0)) +
    Math.max(0, Number(sf.loosePieces) || 0);
  const stockCalcHint = el('span', { class: 'chart-badge badge-diaper', text: '合共 ' + calcTotalPcs + ' 片' });
  const updateStockCalcHint = () => {
    const tot = (Math.max(0, Number(sf.fullPacks) || 0) * Math.max(1, Number(sf.piecesPerPack) || 0)) +
      Math.max(0, Number(sf.loosePieces) || 0);
    stockCalcHint.textContent = '合共 ' + tot + ' 片';
  };

  const addStockDetails = el('details', {
    class: 'card-block dp-add-stock-details',
    open: local.stockFormOpen || snap.items.length === 0,
    onToggle: (e) => { local.stockFormOpen = Boolean(e.target.open); }
  }, [
    el('summary', {
      class: 'school-vaccine-summary',
      text: '➕ 手動新增屋企現有／囤貨尿片（按包數＋散片清點）'
    }),
    el('form', {
      class: 'dp-modal-stack school-vaccine-body',
      novalidate: 'novalidate',
      onSubmit: addManualStockItem
    }, [
      el('div', { class: 'dp-chip-row', role: 'group', 'aria-label': '常用牌子' },
        ctx.utils.DIAPER_BRAND_PRESETS.map((b) => el('button', {
          type: 'button',
          class: 'milk-chip',
          'aria-pressed': String(sf.brand === b),
          text: b,
          onClick: () => { sf.brand = b; render(true); }
        }))
      ),
      el('div', { class: 'modal-grid-2' }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-st-brand', text: '牌子' }),
          el('input', {
            id: 'dp-st-brand',
            type: 'text',
            maxlength: '36',
            value: sf.brand,
            onInput: (e) => { sf.brand = e.target.value; }
          })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-st-series', text: '系列（選填）' }),
          el('input', {
            id: 'dp-st-series',
            type: 'text',
            maxlength: '32',
            placeholder: '例：一級幫、皇家版',
            value: sf.series,
            onInput: (e) => { sf.series = e.target.value; }
          })
        ])
      ]),
      el('div', { class: 'dp-size-kind-grid' }, [
        el('div', { class: 'form-field' }, [
          el('span', { class: 'dp-sub-label', text: '尺碼 Size' }),
          el('div', { class: 'dp-size-pills' },
            ctx.utils.DIAPER_SIZES.map((sz) => el('button', {
              type: 'button',
              class: 'dp-size-btn',
              'aria-pressed': String(sf.size === sz),
              text: sz,
              onClick: () => { sf.size = sz; render(true); }
            }))
          )
        ]),
        el('div', { class: 'form-field' }, [
          el('span', { class: 'dp-sub-label', text: '款式' }),
          el('div', { class: 'feed-mode-toggle' }, [
            el('button', {
              type: 'button',
              class: 'feed-mode-btn',
              'aria-pressed': String(sf.diaperKind === 'tape'),
              text: '🧷 貼片',
              onClick: () => { sf.diaperKind = 'tape'; render(true); }
            }),
            el('button', {
              type: 'button',
              class: 'feed-mode-btn',
              'aria-pressed': String(sf.diaperKind === 'pant'),
              text: '🩲 學習褲／褲仔',
              onClick: () => { sf.diaperKind = 'pant'; render(true); }
            })
          ])
        ])
      ]),
      el('div', { class: 'amount-header' }, [
        el('span', { class: 'dp-sub-label', text: '清點屋企現有數量' }),
        stockCalcHint
      ]),
      el('div', { class: 'dp-price-math-grid' }, [
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-st-ppp', text: '每包有幾片' }),
          el('input', {
            id: 'dp-st-ppp',
            type: 'text',
            inputmode: 'numeric',
            value: sf.piecesPerPack,
            onInput: (e) => { sf.piecesPerPack = e.target.value; updateStockCalcHint(); }
          })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-st-packs', text: '未開封幾包' }),
          el('input', {
            id: 'dp-st-packs',
            type: 'text',
            inputmode: 'numeric',
            value: sf.fullPacks,
            onInput: (e) => { sf.fullPacks = e.target.value; updateStockCalcHint(); }
          })
        ]),
        el('div', { class: 'form-field' }, [
          el('label', { for: 'dp-st-loose', text: '已開散片幾片' }),
          el('input', {
            id: 'dp-st-loose',
            type: 'text',
            inputmode: 'numeric',
            value: sf.loosePieces,
            onInput: (e) => { sf.loosePieces = e.target.value; updateStockCalcHint(); }
          })
        ])
      ]),
      el('label', { class: 'dp-batch-label' }, [
        el('input', {
          type: 'checkbox',
          checked: sf.setAsActive,
          onChange: (e) => { sf.setAsActive = Boolean(e.target.checked); }
        }),
        el('span', { text: '設為 BB 現正使用中嘅尿片（換片時自動扣呢款）' })
      ]),
      local.stockFormError
        ? el('p', { class: 'field-error', role: 'alert', text: local.stockFormError })
        : null,
      el('button', {
        type: 'submit',
        class: 'btn-primary',
        text: '📦 加入尿片存貨倉'
      })
    ])
  ]);

  return el('div', { class: 'dp-section-stack' }, [summaryCard, stockList, addStockDetails]);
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
      text: '📦 尿片存貨倉' + (stockSnap.totalPiecesAll > 0 ? ' (' + stockSnap.totalPiecesAll + '片)' : '') + lowBadge,
      onClick: () => {
        if (local.subTab === 'stock') return;
        local.subTab = 'stock';
        render(false);
      }
    })
  ]));

  // 3. Scrollable Content
  if (local.subTab === 'price') {
    scrollBody.appendChild(el('div', { class: 'dp-section-stack' }, [
      buildOcrIntakeCard(),
      buildPriceEntryFormCard(tracker),
      buildPriceRankingSection(tracker)
    ]));
  } else {
    scrollBody.appendChild(buildStockWarehouseSection(tracker, st.records));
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
      if (!rootEl) return;
      const imgFile = extractImageFromClipboardEvent(e);
      if (!imgFile) return;
      e.preventDefault();
      if (local.subTab !== 'price') {
        local.subTab = 'price';
      }
      handleImageForOcr(imgFile);
    };
    document.addEventListener('paste', boundPasteHandler);
  },
  unmount() {
    if (boundPasteHandler) {
      document.removeEventListener('paste', boundPasteHandler);
      boundPasteHandler = null;
    }
    releaseLocalOcrWorker();
    rootEl = null;
  },
  onDataChange(source) {
    if (!rootEl || local.ocrBusy) return;
    if (source === 'sync_merged' || source === 'backup_restored' || source === 'record_saved' || source === 'record_deleted' || source === 'record_restored') {
      render(true);
    }
  }
};
