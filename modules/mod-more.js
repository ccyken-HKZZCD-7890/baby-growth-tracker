/* ==========================================================================
   BB成長記錄表 v1.3.1 — modules/mod-more.js（底部第 5 分頁：育兒工具大堂 Plugin Hub）
   掛載獨立懶加載工具：
   1. 🌊 白噪音安撫機（Google Drive 私人音檔庫＋15 秒爸媽錄音＋漸弱停機＋純黑防誤觸）
   2. 🎒 出街／去健康院媽媽袋 Checklist（3 種常用場景＋雙雲端同步＋一鍵重設＋自訂物品）
   效能強化：白噪音播放倒數時只局部更新文字與樣式，零全頁 DOM 重建防吞掣
   ========================================================================== */

let ctx = null;
let rootEl = null;
let unsubscribeWn = null;
let wnCardEl = null;
let wnSubEl = null;
let wnArrowEl = null;

function formatWnCardStatus(wn) {
  if (wn && wn.isPlaying) {
    return '🔊 播放中：' + wn.activeLabel + (wn.remainingMs > 0 ? ' · 餘 ' + ctx.utils.formatCountdownMS(wn.remainingMs) : '');
  }
  return 'Google Drive 私人音檔庫 · 15 秒爸媽錄音 · 漸弱停機';
}

function updateWnCardLive(wnState) {
  if (!wnCardEl || !wnSubEl || !wnArrowEl) return;
  const wn = wnState || (ctx.whitenoise ? ctx.whitenoise.getEngineState() : { isPlaying: false });
  wnCardEl.className = 'hub-card' + (wn.isPlaying ? ' is-active' : '');
  wnSubEl.textContent = formatWnCardStatus(wn);
  wnArrowEl.textContent = wn.isPlaying ? '● ›' : '›';
}

function render() {
  if (!rootEl || !ctx) return;
  const { el, clearEl } = ctx.utils;
  clearEl(rootEl);

  const wn = ctx.whitenoise ? ctx.whitenoise.getEngineState() : { isPlaying: false };
  wnSubEl = el('small', { text: formatWnCardStatus(wn) });
  wnArrowEl = el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: wn.isPlaying ? '● ›' : '›' });
  wnCardEl = el('button', {
    type: 'button',
    class: 'hub-card' + (wn.isPlaying ? ' is-active' : ''),
    'aria-label': '開啟白噪音安撫機',
    onClick: () => ctx.switchTab('whitenoise')
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🌊' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '白噪音安撫機' }),
        wnSubEl
      ])
    ]),
    wnArrowEl
  ]);

  const panel = el('section', { class: 'tab-panel' }, [
    el('div', { class: 'card-block' }, [
      el('div', { class: 'amount-header' }, [
        el('strong', { class: 'field-label', text: '🧩 育兒工具大堂' }),
        el('span', { class: 'field-hint', text: '撳到先載入・零拖慢主頁' })
      ]),
      el('div', { class: 'hub-grid' }, [
        wnCardEl,

        el('button', {
          type: 'button',
          class: 'hub-card',
          'aria-label': '開啟出街及去健康院媽媽袋 Checklist',
          onClick: () => ctx.switchTab('bag')
        }, [
          el('div', { class: 'hub-card-left' }, [
            el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🎒' }),
            el('div', { class: 'hub-card-text' }, [
              el('strong', { text: '出街／健康院媽媽袋 Checklist' }),
              el('small', { text: '健康院覆診 · 短途出街 · 全日過夜 · 家人同步' })
            ])
          ]),
          el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: '›' })
        ])
      ])
    ]),

    el('div', { class: 'more-reserved-card' }, [
      el('div', { class: 'more-reserved-icon', 'aria-hidden': 'true', text: '✨' }),
      el('h2', { class: 'more-reserved-title', text: '預留更多擴充位' }),
      el('p', {
        class: 'more-reserved-desc',
        text: '日後可隨時於此加裝半夜紅光小夜燈、發燒食藥倒數計時器或 0–3 個月黑白視覺卡，全部獨立隔離唔影響日常記錄。'
      })
    ])
  ]);

  rootEl.appendChild(panel);
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  mount(container) {
    rootEl = container;
    render();
    if (unsubscribeWn) unsubscribeWn();
    if (ctx.whitenoise && typeof ctx.whitenoise.subscribeWhiteNoise === 'function') {
      unsubscribeWn = ctx.whitenoise.subscribeWhiteNoise((snap) => updateWnCardLive(snap));
    }
  },
  unmount() {
    if (unsubscribeWn) {
      unsubscribeWn();
      unsubscribeWn = null;
    }
    wnCardEl = null;
    wnSubEl = null;
    wnArrowEl = null;
    rootEl = null;
  },
  onDataChange() {
    // Hub does not depend on daily record mutations
  }
};
