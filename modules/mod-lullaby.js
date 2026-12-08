/* ==========================================================================
   BB成長記錄表 — modules/mod-lullaby.js（兒歌點唱提示模組）
   純靜態內建廣東話／英文經典兒歌，支援隨機抽歌、分類篩選及夜間大字模式
   ========================================================================== */

import { el } from '../core/utils.js';

const CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'cantonese', label: '廣東話' },
  { id: 'lullaby', label: '哄睡安眠' },
  { id: 'play', label: '互動拍手' }
];

const SONGS = [
  {
    id: 'yue-guang-guang',
    title: '月光光',
    lang: 'cantonese',
    mood: 'lullaby',
    langLabel: '廣東話',
    moodLabel: '哄睡安眠',
    tip: '💡 抱住 BB 輕輕左右搖，尾音拉長慢唱最易入睡。',
    lyrics: [
      '月光光，照地堂，',
      '年卅晚，摘檳榔。',
      '檳榔香，摘子薑，',
      '子薑辣，買苦瓜。',
      '苦瓜苦，買豬肚，',
      '豬肚肥，買牛皮。',
      '牛皮薄，買菱角，',
      '菱角尖，買馬鞭。',
      '馬鞭長，起屋樑，',
      '屋樑高，買張刀，',
      '刀切菜，買籮蓋，',
      '籮蓋圓，買隻船。'
    ].join('\n')
  },
  {
    id: 'bird-in-water',
    title: '有隻雀仔跌落水',
    lang: 'cantonese',
    mood: 'play',
    langLabel: '廣東話',
    moodLabel: '互動拍手',
    tip: '💡 唱到「跌落水」可以輕輕託一託 BB 腳仔，逗佢笑。',
    lyrics: [
      '有隻雀仔跌落水，',
      '跌落水，跌落水，',
      '有隻雀仔跌落水，',
      '被水沖去！'
    ].join('\n')
  },
  {
    id: 'pai-pai-zuo',
    title: '排排坐',
    lang: 'cantonese',
    mood: 'play',
    langLabel: '廣東話',
    moodLabel: '互動拍手',
    tip: '💡 拖住 BB 兩隻手仔一齊拍手節奏。',
    lyrics: [
      '排排坐，食果果，',
      '貓兒扭計唔食過，',
      '豬仔乖乖食一個，',
      '食完一個又一個！'
    ].join('\n')
  },
  {
    id: 'rain-heavy',
    title: '落雨大',
    lang: 'cantonese',
    mood: 'play',
    langLabel: '廣東話',
    moodLabel: '互動拍手',
    tip: '💡 手指輕輕喺 BB 肚仔點幾下扮落雨。',
    lyrics: [
      '落雨大，水浸街，',
      '阿哥擔柴上街賣，',
      '阿嫂出街著花鞋，',
      '花鞋花襪花腰帶，',
      '珍珠蝴蝶兩邊排。'
    ].join('\n')
  },
  {
    id: 'twinkle-star',
    title: 'Twinkle, Twinkle, Little Star',
    lang: 'english',
    mood: 'lullaby',
    langLabel: '英文',
    moodLabel: '哄睡安眠',
    tip: '💡 節奏平穩柔和，適合熄燈後做睡前固定儀式。',
    lyrics: [
      'Twinkle, twinkle, little star,',
      'How I wonder what you are!',
      'Up above the world so high,',
      'Like a diamond in the sky.',
      'Twinkle, twinkle, little star,',
      'How I wonder what you are!'
    ].join('\n')
  },
  {
    id: 'wheels-on-bus',
    title: 'The Wheels on the Bus',
    lang: 'english',
    mood: 'play',
    langLabel: '英文',
    moodLabel: '互動拍手',
    tip: '💡 唱到 round and round 可以轉動雙手吸引 BB 視線。',
    lyrics: [
      'The wheels on the bus go round and round,',
      'Round and round, round and round.',
      'The wheels on the bus go round and round,',
      'All through the town!'
    ].join('\n')
  },
  {
    id: 'happy-know-it',
    title: "If You're Happy and You Know It",
    lang: 'english',
    mood: 'play',
    langLabel: '英文',
    moodLabel: '互動拍手',
    tip: '💡 換片或坐車扭計時，用拍手轉移注意力好見效。',
    lyrics: [
      "If you're happy and you know it, clap your hands!",
      "If you're happy and you know it, clap your hands!",
      "If you're happy and you know it,",
      'And you really want to show it,',
      "If you're happy and you know it, clap your hands!"
    ].join('\n')
  },
  {
    id: 'row-your-boat',
    title: 'Row, Row, Row Your Boat',
    lang: 'english',
    mood: 'lullaby',
    langLabel: '英文',
    moodLabel: '哄睡安眠',
    tip: '💡 輕聲重複唱兩三次，配合緩慢呼吸節奏。',
    lyrics: [
      'Row, row, row your boat,',
      'Gently down the stream.',
      'Merrily, merrily, merrily, merrily,',
      'Life is but a dream.'
    ].join('\n')
  }
];

let currentContainer = null;

function getFilteredSongs(filterId) {
  if (filterId === 'all') return SONGS;
  if (filterId === 'cantonese') return SONGS.filter((s) => s.lang === 'cantonese');
  return SONGS.filter((s) => s.mood === filterId);
}

export function mount(container, ctx = {}) {
  if (!container) return;
  unmount();
  currentContainer = container;

  const state = {
    filter: 'all',
    openId: SONGS[0].id,
    nightMode: false
  };

  const shell = el('div', { class: 'lullaby-shell' });
  const listEl = el('div', { class: 'lullaby-list' });
  const filtersEl = el('div', { class: 'lullaby-filters', role: 'tablist', 'aria-label': '兒歌分類' });

  const backBtn = el('button', {
    type: 'button',
    class: 'lullaby-btn-ghost',
    text: '← 返回',
    onClick: () => {
      if (typeof ctx.switchTab === 'function') {
        ctx.switchTab('more');
      } else if (window.history.length > 1) {
        window.history.back();
      }
    }
  });

  const nightBtn = el('button', {
    type: 'button',
    class: 'lullaby-btn-ghost',
    text: '🌙 夜間大字',
    'aria-pressed': 'false',
    onClick: () => {
      state.nightMode = !state.nightMode;
      shell.classList.toggle('is-night', state.nightMode);
      nightBtn.setAttribute('aria-pressed', String(state.nightMode));
      nightBtn.textContent = state.nightMode ? '☀️ 日間模式' : '🌙 夜間大字';
    }
  });

  const topbar = el('header', { class: 'lullaby-topbar' }, [
    backBtn,
    el('h1', { class: 'lullaby-topbar-title', text: '🎵 兒歌點唱' }),
    nightBtn
  ]);

  const randomBtn = el('button', {
    type: 'button',
    class: 'lullaby-hero-btn',
    text: '🎲 隨機抽一首兒歌',
    onClick: () => {
      const pool = getFilteredSongs(state.filter);
      if (pool.length === 0) return;
      const candidates = pool.length > 1 ? pool.filter((s) => s.id !== state.openId) : pool;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      state.openId = picked.id;
      renderList(true);
    }
  });

  function renderFilters() {
    filtersEl.replaceChildren();
    for (const cat of CATEGORIES) {
      const active = state.filter === cat.id;
      filtersEl.appendChild(
        el('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': String(active),
          class: active ? 'lullaby-chip is-active' : 'lullaby-chip',
          text: cat.label,
          onClick: () => {
            state.filter = cat.id;
            const visible = getFilteredSongs(state.filter);
            if (visible.length > 0 && !visible.some((s) => s.id === state.openId)) {
              state.openId = visible[0].id;
            }
            renderFilters();
            renderList(false);
          }
        })
      );
    }
  }

  function renderList(scrollToOpen) {
    listEl.replaceChildren();
    const visible = getFilteredSongs(state.filter);
    let openCardNode = null;

    for (const song of visible) {
      const isOpen = state.openId === song.id;
      const card = el('article', {
        class: isOpen ? 'lullaby-card is-open' : 'lullaby-card'
      });

      const headBtn = el(
        'button',
        {
          type: 'button',
          class: 'lullaby-card-head',
          'aria-expanded': String(isOpen),
          onClick: () => {
            state.openId = isOpen ? null : song.id;
            renderList(false);
          }
        },
        [
          el('div', { class: 'lullaby-card-title-wrap' }, [
            el('span', { class: 'lullaby-card-title', text: song.title }),
            el('div', { class: 'lullaby-card-meta' }, [
              el('span', { class: 'lullaby-badge', text: song.langLabel }),
              el('span', {
                class: song.mood === 'lullaby' ? 'lullaby-badge is-sleep' : 'lullaby-badge',
                text: song.moodLabel
              })
            ])
          ]),
          el('span', { class: 'lullaby-chevron', text: isOpen ? '▲ 收起' : '▼ 睇歌詞' })
        ]
      );

      card.appendChild(headBtn);

      if (isOpen) {
        card.appendChild(
          el('div', { class: 'lullaby-card-body' }, [
            el('p', { class: 'lullaby-tip', text: song.tip }),
            el('p', { class: 'lullaby-lyrics', text: song.lyrics })
          ])
        );
        openCardNode = card;
      }

      listEl.appendChild(card);
    }

    if (scrollToOpen && openCardNode) {
      openCardNode.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  renderFilters();
  renderList(false);

  const main = el('main', { class: 'lullaby-main' }, [
    randomBtn,
    filtersEl,
    listEl
  ]);

  shell.appendChild(topbar);
  shell.appendChild(main);
  container.replaceChildren(shell);
}

export function unmount() {
  if (currentContainer) {
    currentContainer.replaceChildren();
    currentContainer = null;
  }
}

export default { render: mount, mount, unmount };
