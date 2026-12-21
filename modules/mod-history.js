/* ==========================================================================
   BB成長記錄表 v1.2 — modules/mod-history.js（分頁 3：過往清單＋Drive 歷史月份）
   1. 頂部來源切換與類別／日期篩選區固定於上方，只有下方記錄清單獨立滾動
   2. 最新日期置頂、當日由早到晚排序，編輯或刪除記錄後自動保留滾動位置
   3. 內置「當日換片相簿」及「☁️ Drive 月度冷封存翻查」
   ========================================================================== */

let ctx = null;
let rootEl = null;

const local = {
  source: 'local', // 'local' | 'drive'
  category: 'all',
  range: 'today',
  selectedDateKey: '',
  searchQuery: '',
  sortOrder: 'desc', // 'asc' (由早到晚) | 'desc' (由晚到早)
  driveLoading: false,
  driveError: '',
  driveMonths: [],
  driveSelectedMonth: '',
  driveMonthRecords: [],
  driveMonthLoading: false,
  savedScrollTop: 0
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

function renderRecordCard(r, isReadOnly) {
  let timeStr = ctx.utils.formatTimeHM(r.timestamp);
  if (r.startTime && r.endTime) {
    const isCrossMidnight = ctx.utils.toLocalDateKey(r.startTime) !== ctx.utils.toLocalDateKey(r.endTime);
    timeStr = ctx.utils.formatTimeHM(r.startTime) + '–' + (isCrossMidnight ? '翌' : '') + ctx.utils.formatTimeHM(r.endTime);
  }

  const actions = [];
  if (r.category === 'diaper' && r.photoId) {
    actions.push(el('button', {
      type: 'button',
      class: 'btn-row-action btn-row-photo',
      'aria-label': '查看換片相片',
      text: '📷',
      onClick: () => ctx.openPhotoViewer({
        photoId: r.photoId,
        metaText: ctx.utils.toLocalDateKey(r.timestamp) + ' ' + timeStr + ' · ' + ctx.utils.formatRecordShortSummary(r),
        fileName: 'diaper_' + ctx.utils.toLocalDateKey(r.timestamp) + '_' + ctx.utils.formatTimeHM(r.timestamp).replace(':', '') + '.jpg'
      })
    }));
  }

  if (!isReadOnly) {
    actions.push(el('button', {
      type: 'button',
      class: 'btn-row-action',
      'aria-label': '編輯記錄',
      text: '編輯',
      onClick: () => ctx.openEditModal({ record: r })
    }));
    actions.push(el('button', {
      type: 'button',
      class: 'btn-row-action btn-row-delete',
      'aria-label': '刪除記錄',
      text: '刪除',
      onClick: async () => {
        const yes = await ctx.openConfirmModal({
          title: '確定刪除此筆記錄？',
          desc: timeStr + ' · ' + ctx.utils.formatRecordShortSummary(r) + '（刪除後 8 秒內可按復原）',
          okText: '刪除',
          cancelText: '保留'
        });
        if (yes) await ctx.deleteRecordWithUndo(r.id);
      }
    }));
  }

  return el('article', { class: 'record-card' + (r.category !== 'feed' ? ' cat-' + r.category : '') }, [
    el('div', { class: 'record-main' }, [
      el('div', { class: 'record-top' }, [
        el('span', { class: 'record-time', text: timeStr }),
        el('span', { class: 'record-primary', text: ctx.utils.formatRecordShortSummary(r) }),
        isReadOnly ? el('span', { class: 'record-badge', text: '封存唯讀' }) : null
      ]),
      r.note ? el('p', { class: 'record-note', text: r.note }) : null
    ]),
    actions.length > 0 ? el('div', { class: 'record-actions' }, actions) : null
  ]);
}

async function loadDriveArchiveList() {
  local.driveLoading = true;
  local.driveError = '';
  render(false);
  const res = await ctx.sync.listDriveArchives();
  local.driveLoading = false;
  if (!res.ok) {
    local.driveError = res.error || '未能讀取 Google Drive 封存清單';
    local.driveMonths = [];
    render(false);
    return;
  }
  local.driveMonths = res.archives || [];
  if (local.driveMonths.length > 0 && !local.driveSelectedMonth) {
    await selectDriveMonth(local.driveMonths[0].month);
  } else {
    render(false);
  }
}

let driveMonthSeq = 0;
async function selectDriveMonth(month, forceRefresh = false) {
  const seq = ++driveMonthSeq;
  local.driveSelectedMonth = month;
  local.driveMonthLoading = true;
  local.driveError = '';
  render(false);
  const res = await ctx.sync.fetchDriveArchiveMonth(month, forceRefresh);
  if (seq !== driveMonthSeq) return;
  local.driveMonthLoading = false;
  if (!res.ok) {
    local.driveError = res.error || '無法讀取該月份封存檔';
    local.driveMonthRecords = [];
  } else {
    local.driveMonthRecords = res.records || [];
  }
  render(false);
}

let isSearchComposing = false;
let searchDebounceTimer = null;
const HISTORY_GROUP_BATCH = 30;
let renderedGroupLimit = HISTORY_GROUP_BATCH;

function buildDiaperPhotoCountMap(records) {
  const map = new Map();
  const list = Array.isArray(records) ? records : [];
  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    if (!r || r.deletedAt || r.category !== 'diaper' || !r.photoId) continue;
    const dk = ctx.utils.toLocalDateKey(r.timestamp);
    if (!dk) continue;
    map.set(dk, (map.get(dk) || 0) + 1);
  }
  return map;
}

function fillLocalListContent(listWrap, summaryEl, clearBtn, records, todayKey, resetLimit = true) {
  if (resetLimit) renderedGroupLimit = HISTORY_GROUP_BATCH;
  const targetPhotoDate = local.range === 'yesterday'
    ? ctx.utils.shiftDateKey(todayKey, -1)
    : (local.range === 'date' ? local.selectedDateKey : todayKey);

  const trimmedQ = local.searchQuery.trim().toLowerCase();
  const isSearching = trimmedQ.length > 0;
  const singleAnchorDate = (!isSearching && (local.range === 'today' || local.range === 'yesterday' || local.range === 'date'))
    ? targetPhotoDate
    : '';

  let filtered = ctx.utils.filterRecords(records, {
    category: local.category,
    range: isSearching ? 'all' : local.range,
    selectedDateKey: local.selectedDateKey
  });
  if (isSearching) {
    filtered = filtered.filter((r) => {
      const hay = [
        r.subLabel || '',
        r.detailText || '',
        r.note || '',
        ctx.utils.formatRecordShortSummary(r)
      ].join(' ').toLowerCase();
      return hay.includes(trimmedQ);
    });
  }
  const groups = ctx.utils.groupHistoryByDay(filtered, { anchorDateKey: singleAnchorDate });

  if (clearBtn) clearBtn.hidden = !isSearching;
  if (summaryEl) {
    summaryEl.textContent = isSearching
      ? ('搜尋「' + local.searchQuery.trim() + '」：' + filtered.length + ' 筆（已搵全部熱資料）')
      : ('篩選結果：共 ' + filtered.length + ' 筆（' + (local.sortOrder === 'desc' ? '倒序：新→舊' : '順序：舊→新') + '）');
  }

  clear(listWrap);
  if (groups.length === 0) {
    listWrap.appendChild(el('div', { class: 'empty-state', text: '此範圍暫無符合條件嘅記錄。' }));
    return;
  }
  const photoCountMap = buildDiaperPhotoCountMap(records);
  const orderedGroups = local.sortOrder === 'asc' ? groups.slice().reverse() : groups;
  const sliceGroups = orderedGroups.slice(0, renderedGroupLimit);
  sliceGroups.forEach((grp) => {
    const grpPhotos = photoCountMap.get(grp.dateKey) || 0;
    const dayRecords = local.sortOrder === 'desc' ? grp.records.slice().reverse() : grp.records;
    let grpWet = 0;
    let grpDirty = 0;
    dayRecords.forEach((rec) => {
      if (rec.category === 'diaper') {
        if (rec.diaperType === 'wet' || rec.diaperType === 'both') grpWet += 1;
        if (rec.diaperType === 'dirty' || rec.diaperType === 'both') grpDirty += 1;
      }
    });
    const dayEl = el('div', { class: 'day-group' }, [
      el('div', { class: 'day-header' }, [
        el('span', { text: '📅 ' + ctx.utils.formatDateChineseWithWeekday(grp.dateKey) + (grp.dateKey === todayKey ? '（今日）' : '') }),
        el('span', { class: 'day-header-right' }, [
          (grpWet > 0 || grpDirty > 0) ? el('span', { class: 'day-diaper-count', text: grpWet + '尿 ' + grpDirty + '屎' }) : null,
          grpPhotos > 0 ? el('button', {
            type: 'button',
            class: 'btn-day-gallery-pill',
            text: '📷 睇全日相 (' + grpPhotos + ')',
            onClick: () => ctx.openDiaperGalleryModal(grp.dateKey)
          }) : null,
          el('span', { text: dayRecords.length + ' 筆' })
        ])
      ])
    ]);
    dayRecords.forEach((rec) => dayEl.appendChild(renderRecordCard(rec, false)));
    listWrap.appendChild(dayEl);
  });

  if (orderedGroups.length > renderedGroupLimit) {
    const remaining = orderedGroups.length - renderedGroupLimit;
    listWrap.appendChild(el('button', {
      type: 'button',
      class: 'btn-secondary btn-full',
      text: '載入更多日子（仲有 ' + remaining + ' 日）',
      onClick: () => {
        renderedGroupLimit += HISTORY_GROUP_BATCH;
        fillLocalListContent(listWrap, summaryEl, clearBtn, ctx.getState().records, todayKey, false);
      }
    }));
  }
}

function renderLocalHistory(fixedTop, scrollBody) {
  const { records } = ctx.getState();
  const todayKey = ctx.utils.toLocalDateKey(Date.now());
  if (!ctx.utils.parseLocalDateKey(local.selectedDateKey)) local.selectedDateKey = todayKey;

  const targetPhotoDate = local.range === 'yesterday'
    ? ctx.utils.shiftDateKey(todayKey, -1)
    : (local.range === 'date' ? local.selectedDateKey : todayKey);
  const dayPhotosCount = ctx.utils.getDiaperPhotosForDate(records, targetPhotoDate).length;

  const summaryEl = el('div', { class: 'history-summary' });
  const listWrap = el('div', { class: 'history-list' });
  const clearBtn = el('button', {
    type: 'button',
    class: 'btn-mini',
    'aria-label': '清除搜尋',
    text: '✕',
    hidden: local.searchQuery.trim().length === 0,
    onClick: () => {
      local.searchQuery = '';
      searchInput.value = '';
      isSearchComposing = false;
      fillLocalListContent(listWrap, summaryEl, clearBtn, ctx.getState().records, todayKey);
      searchInput.focus();
    }
  });

  const refreshLiveSearch = (val) => {
    local.searchQuery = val;
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      fillLocalListContent(listWrap, summaryEl, clearBtn, ctx.getState().records, todayKey, true);
    }, 150);
  };

  const searchInput = el('input', {
    id: 'input-hist-search',
    type: 'search',
    class: 'hist-search-input',
    autocomplete: 'off',
    placeholder: '🔍 搜尋備註／項目（例：甩臍帶、健康院）',
    value: local.searchQuery
  });
  searchInput.addEventListener('compositionstart', () => {
    isSearchComposing = true;
  });
  searchInput.addEventListener('compositionend', (e) => {
    isSearchComposing = false;
    refreshLiveSearch(e.target.value);
  });
  searchInput.addEventListener('input', (e) => {
    if (isSearchComposing || e.isComposing) return;
    refreshLiveSearch(e.target.value);
  });

  const controls = el('div', { class: 'history-controls' }, [
    el('div', { class: 'hist-search-row' }, [
      searchInput,
      clearBtn
    ]),

    el('div', { class: 'filter-pills', role: 'group', 'aria-label': '按類別篩選' }, [
      ['all', '全部'],
      ['feed', '食奶'],
      ['sleep', '瞓覺'],
      ['diaper', '換片'],
      ['health', '體溫生長'],
      ['more', '更多']
    ].map(([c, lbl]) => el('button', {
      type: 'button',
      class: 'hist-cat-pill',
      'aria-pressed': String(local.category === c),
      text: lbl,
      onClick: () => { local.category = c; render(false); }
    }))),

    el('div', { class: 'filter-pills', role: 'group', 'aria-label': '按日期範圍篩選' }, [
      ['today', '今日'],
      ['yesterday', '昨日'],
      ['7d', '7日'],
      ['all', '全部熱資料'],
      ['date', '📅 指定日子']
    ].map(([rKey, lbl]) => el('button', {
      type: 'button',
      class: 'hist-range-pill',
      'aria-pressed': String(local.range === rKey),
      text: lbl,
      onClick: () => { local.range = rKey; render(false); }
    }))),

    el('div', { class: 'date-nav-row' }, [
      el('button', {
        type: 'button',
        class: 'btn-mini',
        'aria-label': '前一日',
        text: '◀',
        onClick: () => {
          local.selectedDateKey = ctx.utils.shiftDateKey(local.selectedDateKey, -1);
          local.range = 'date';
          ctx.setSelectedDateKey(local.selectedDateKey);
          render(false);
        }
      }),
      el('div', { class: 'date-picker-wrap' }, [
        el('label', { for: 'input-hist-date', class: 'sr-only', text: '選擇清單特定日子' }),
        ctx.utils.createUnifiedDateInput({
          id: 'input-hist-date',
          value: local.selectedDateKey,
          ariaLabel: '選擇清單特定日子',
          onChange: (nextVal) => {
            if (ctx.utils.parseLocalDateKey(nextVal)) {
              local.selectedDateKey = nextVal;
              local.range = 'date';
              ctx.setSelectedDateKey(local.selectedDateKey);
              render(false);
            }
          }
        })
      ]),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        'aria-label': '後一日',
        text: '▶',
        onClick: () => {
          local.selectedDateKey = ctx.utils.shiftDateKey(local.selectedDateKey, 1);
          local.range = 'date';
          ctx.setSelectedDateKey(local.selectedDateKey);
          render(false);
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '今日',
        onClick: () => {
          local.selectedDateKey = todayKey;
          local.range = 'today';
          ctx.setSelectedDateKey(todayKey);
          render(false);
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini btn-accent',
        text: '+ 補錄',
        onClick: () => ctx.openEditModal({ defaultDateKey: local.range === 'date' ? local.selectedDateKey : todayKey })
      })
    ]),

    el('div', { class: 'history-summary-row' }, [
      summaryEl,
      el('button', {
        type: 'button',
        class: 'btn-mini',
        'aria-pressed': String(local.sortOrder === 'desc'),
        text: local.sortOrder === 'desc' ? '↓ 倒序' : '↑ 順序',
        onClick: () => {
          local.sortOrder = local.sortOrder === 'desc' ? 'asc' : 'desc';
          render(false);
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini btn-diaper-gallery' + (dayPhotosCount > 0 ? ' has-photos' : ''),
        text: '📷 睇當日換片相 (' + dayPhotosCount + ')',
        onClick: () => ctx.openDiaperGalleryModal(targetPhotoDate)
      })
    ])
  ]);
  fixedTop.appendChild(controls);

  fillLocalListContent(listWrap, summaryEl, clearBtn, records, todayKey);
  scrollBody.appendChild(listWrap);
}

function renderDriveArchiveHistory(fixedTop, scrollBody) {
  const box = el('div', { class: 'drive-archive-panel' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '☁️ Google Drive 月度冷封存翻查' }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '🔄 重新整理清單',
        onClick: () => loadDriveArchiveList()
      })
    ]),
    el('p', {
      class: 'helper-text',
      text: '直接從 Google Drive「BB成長記錄_雲端資料庫」按需讀取舊月份 JSON，睇完唔會永久佔用手機空間。'
    })
  ]);

  if (!ctx.sync.isConfigured()) {
    fixedTop.appendChild(box);
    scrollBody.appendChild(el('div', { class: 'empty-state' }, [
      el('p', { text: '尚未設定 Google 雙雲端同步，暫無法讀取 Drive 月度封存。' }),
      el('button', { type: 'button', class: 'btn-primary', text: '前往設定同步', onClick: () => ctx.openCloudModal() })
    ]));
    return;
  }

  if (local.driveLoading) {
    box.appendChild(el('p', { class: 'helper-text', text: '正在連線 Google Drive 搜尋月度封存檔…' }));
  } else if (local.driveError) {
    box.appendChild(el('p', { class: 'field-error', text: local.driveError }));
  } else if (local.driveMonths.length > 0) {
    box.appendChild(el('div', { class: 'drive-month-pills', role: 'group', 'aria-label': '選擇歷史封存月份' },
      local.driveMonths.map((m) => el('button', {
        type: 'button',
        class: 'drive-month-btn',
        'aria-pressed': String(local.driveSelectedMonth === m.month),
        text: m.month,
        onClick: () => selectDriveMonth(m.month)
      }))
    ));
  }

  if (local.driveSelectedMonth) {
    box.appendChild(el('div', { class: 'filter-pills', role: 'group', 'aria-label': '按類別篩選封存記錄' }, [
      ['all', '全部'],
      ['feed', '食奶'],
      ['sleep', '瞓覺'],
      ['diaper', '換片'],
      ['health', '體溫生長'],
      ['more', '更多']
    ].map(([c, lbl]) => el('button', {
      type: 'button',
      class: 'hist-cat-pill',
      'aria-pressed': String(local.category === c),
      text: lbl,
      onClick: () => { local.category = c; render(false); }
    }))));
  }

  fixedTop.appendChild(box);

  if (!local.driveLoading && !local.driveError && local.driveMonths.length === 0) {
    scrollBody.appendChild(el('div', { class: 'empty-state', text: 'Google Drive 暫未有月度冷封存檔（當你於「☁️ 雲端同步」執行過一次封存，舊月份就會顯示於此）。' }));
    return;
  }

  if (local.driveSelectedMonth) {
    if (local.driveMonthLoading) {
      scrollBody.appendChild(el('div', { class: 'module-loading-state', text: '正在從 Google Drive 載入 ' + local.driveSelectedMonth + ' 封存記錄…' }));
    } else {
      const filtered = ctx.utils.getActiveRecords(local.driveMonthRecords).filter((r) =>
        local.category === 'all' || r.category === local.category
      );
      const groups = ctx.utils.groupHistoryByDay(filtered);
      const listWrap = el('div', { class: 'history-list' });
      if (groups.length === 0) {
        listWrap.appendChild(el('div', { class: 'empty-state', text: local.driveSelectedMonth + ' 沒有符合篩選條件嘅封存記錄。' }));
      } else {
        groups.forEach((grp) => {
          const dayEl = el('div', { class: 'day-group' }, [
            el('div', { class: 'day-header' }, [
              el('span', { text: '📦 ' + ctx.utils.formatDateChineseWithWeekday(grp.dateKey) }),
              el('span', { text: grp.records.length + ' 筆（雲端封存）' })
            ])
          ]);
          grp.records.forEach((rec) => dayEl.appendChild(renderRecordCard(rec, true)));
          listWrap.appendChild(dayEl);
        });
      }
      scrollBody.appendChild(listWrap);
    }
  }
}

function render(preserveScroll = false) {
  if (!rootEl || !ctx) return;
  if (preserveScroll) captureScrollPos();
  else local.savedScrollTop = 0;

  clear(rootEl);

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });
  const fixedTop = el('div', { class: 'panel-fixed-top' });
  const scrollBody = el('div', { class: 'panel-scroll-body' });

  // Fixed Source Switch: Hot Local IndexedDB vs Cold Drive Archives
  fixedTop.appendChild(el('div', { class: 'source-switch-bar', role: 'group', 'aria-label': '切換資料來源' }, [
    el('button', {
      type: 'button',
      class: 'source-switch-btn',
      'aria-pressed': String(local.source === 'local'),
      text: '🔥 本機熱資料',
      onClick: () => { local.source = 'local'; render(false); }
    }),
    el('button', {
      type: 'button',
      class: 'source-switch-btn',
      'aria-pressed': String(local.source === 'drive'),
      text: '☁️ Drive 月度封存',
      onClick: () => {
        local.source = 'drive';
        if (local.driveMonths.length === 0 && !local.driveLoading) {
          loadDriveArchiveList();
        } else {
          render(false);
        }
      }
    })
  ]));

  if (local.source === 'local') renderLocalHistory(fixedTop, scrollBody);
  else renderDriveArchiveHistory(fixedTop, scrollBody);

  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);

  if (preserveScroll && local.savedScrollTop > 0) {
    scrollBody.scrollTop = local.savedScrollTop;
  }
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
    local.selectedDateKey = ctx.getState().selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
  },
  mount(container) {
    rootEl = container;
    local.selectedDateKey = ctx.getState().selectedDateKey || local.selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
    render(false);
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    if (local.source === 'local') render(true);
  }
};