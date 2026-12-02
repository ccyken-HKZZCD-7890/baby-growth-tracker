/* ==========================================================================
   BB成長記錄表 v1.2 — modules/mod-more.js（底部第 5 分頁：育兒工具大堂 Plugin Hub）
   日後新增獨立外掛模組只需喺度加一張入口卡片，零影響日常快記、時間線、過往清單與圖表
   ========================================================================== */

let ctx = null;
let rootEl = null;
let unsubscribeWn = null;

function render() {
  if (!rootEl || !ctx) return;
  const { el, clearEl, formatCountdownMS } = ctx.utils;
  clearEl(rootEl);

  const wn = ctx.whitenoise ? ctx.whitenoise.getEngineState() : { isPlaying: false };
  const wnStatusText = wn.isPlaying
    ? ('🔊 播放中：' + wn.activeLabel + (wn.remainingMs > 0 ? ' · 餘 ' + formatCountdownMS(wn.remainingMs) : ''))
    : '5 種離線護耳聲 · 15 秒爸媽錄音 · Google Drive 音檔庫';

  const panel = el('section', { class: 'tab-panel' }, [
    el('div', { class: 'card-block' }, [
      el('div', { class: 'amount-header' }, [
        el('strong', { class: 'field-label', text: '🧩 育兒工具大堂' }),
        el('span', { class: 'field-hint', text: '撳到先載入・零拖慢主頁' })
      ]),
      el('div', { class: 'hub-grid' }, [
        el('button', {
          type: 'button',
          class: 'hub-card' + (wn.isPlaying ? ' is-active' : ''),
          'aria-label': '開啟白噪音安撫機',
          onClick: () => ctx.switchTab('whitenoise')
        }, [
          el('div', { class: 'hub-card-left' }, [
            el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '🌊' }),
            el('div', { class: 'hub-card-text' }, [
              el('strong', { text: '白噪音安撫機' }),
              el('small', { text: wnStatusText })
            ])
          ]),
          el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: wn.isPlaying ? '● ›' : '›' })
        ])
      ])
    ]),

    el('div', { class: 'more-reserved-card' }, [
      el('div', { class: 'more-reserved-icon', 'aria-hidden': 'true', text: '✨' }),
      el('h2', { class: 'more-reserved-title', text: '預留更多擴充位' }),
      el('p', {
        class: 'more-reserved-desc',
        text: '日後可隨時於此加裝半夜紅光小夜燈、發燒食藥倒數計時器、出街媽媽袋 Checklist 或兒歌歌詞簿，全部獨立隔離唔影響日常記錄。'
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
      unsubscribeWn = ctx.whitenoise.subscribeWhiteNoise(() => render());
    }
  },
  unmount() {
    if (unsubscribeWn) {
      unsubscribeWn();
      unsubscribeWn = null;
    }
    rootEl = null;
  },
  onDataChange() {
    // Hub does not depend on daily record mutations
  }
};