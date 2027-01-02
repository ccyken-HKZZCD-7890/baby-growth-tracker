/* ==========================================================================
   BB成長記錄表 v1.5.8c — modules/mod-history.js（分頁 3：過往清單＋Drive 歷史月份）
   1. 頂部來源切換與類別／日期篩選區常駐 DOM，切換篩選／排序／搜尋／同步只局部更新清單不整頁重建
   2. 最新日期置頂，支援順序／倒序切換，背景同步與編輯後天然保留滾動位置與搜尋輸入焦點
   3. 「載入更多日子」改為純增量附加（DocumentFragment），並以 WeakMap 快取每日換片相片計數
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
  driveMonthLoading: false
};

let isSearchComposing = false;
let searchDebounceTimer = null;
const HISTORY_GROUP_BATCH = 30;
let renderedGroupCount = 0;
let lastOrderedGroups = [];
let lastPhotoCountMap = new Map();
let lastTodayKey = '';
let lastLocalRecordsRef = null;
let lastLocalQuerySig = '';

const diaperPhotoCountCache = new WeakMap();

let domShell = null; // { panel, fixedTop, btnLocal, btnDrive, topSlot, scrollBody, activeSource }
let localDom = null; // persistent controls + listWrap for local mode

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function clear(node) {
  ctx.utils.clearEl(node);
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
      class: 'btn-row-action',
      'aria-label': '以相同內容再記一筆',
      text: '再記',
      onClick: () => ctx.openEditModal({ cloneFrom: r })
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

function buildDiaperPhotoCountMap(records) {
  const isArr = Array.isArray(records);
  const len = isArr ? records.length : 0;
  const first = len > 0 ? records[0] : undefined;
  const last = len > 0 ? records[len - 1] : undefined;
  if (isArr) {
    const cached = diaperPhotoCountCache.get(records);
    if (cached && cached.len === len && cached.first === first && cached.last === last) {
      return cached.value;
    }
  }
  const map = new Map();
  const list = isArr ? records : [];
  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    if (!r || r.deletedAt || r.category !== 'diaper' || !r.photoId) continue;
    const dk = ctx.utils.toLocalDateKey(r.timestamp);
    if (!dk) continue;
    map.set(dk, (map.get(dk) || 0) + 1);
  }
  if (isArr) {
    diaperPhotoCountCache.set(records, { len, first, last, value: map });
  }
  return map;
}

function buildDayGroupEl(grp, photoCountMap, todayKey) {
  const grpPhotos = photoCountMap.get(grp.dateKey) || 0;
  const dayRecords = local.sortOrder === 'desc' ? grp.records.slice().reverse() : grp.records;
  let grpWet = 0;
  let grpDirty = 0;
  for (let i = 0; i < dayRecords.length; i += 1) {
    const rec = dayRecords[i];
    if (rec.category === 'diaper') {
      if (rec.diaperType === 'wet' || rec.diaperType === 'both') grpWet += 1;
      if (rec.diaperType === 'dirty' || rec.diaperType === 'both') grpDirty += 1;
    }
  }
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
  for (let i = 0; i < dayRecords.length; i += 1) {
    dayEl.appendChild(renderRecordCard(dayRecords[i], false));
  }
  return dayEl;
}

function appendNextDayGroupBatch(listWrap) {
  if (!listWrap) return;
  const existingMoreBtn = listWrap.querySelector('.hist-load-more-btn');
  if (existingMoreBtn) existingMoreBtn.remove();

  const nextEnd = Math.min(lastOrderedGroups.length, renderedGroupCount + HISTORY_GROUP_BATCH);
  const frag = document.createDocumentFragment();
  for (let i = renderedGroupCount; i < nextEnd; i += 1) {
    frag.appendChild(buildDayGroupEl(lastOrderedGroups[i], lastPhotoCountMap, lastTodayKey));
  }
  renderedGroupCount = nextEnd;

  if (renderedGroupCount < lastOrderedGroups.length) {
    const remaining = lastOrderedGroups.length - renderedGroupCount;
    frag.appendChild(el('button', {
      type: 'button',
      class: 'btn-secondary btn-full hist-load-more-btn',
      text: '載入更多日子（仲有 ' + remaining + ' 日）',
      onClick: () => appendNextDayGroupBatch(listWrap)
    }));
  }
  listWrap.appendChild(frag);
}

function updateLocalView({ resetScroll = false, force = false } = {}) {
  if (!domShell || !localDom || local.source !== 'local') return;
  const { records } = ctx.getState();
  const todayKey = ctx.utils.toLocalDateKey(Date.now());
  if (!ctx.utils.parseLocalDateKey(local.selectedDateKey)) local.selectedDateKey = todayKey;

  const trimmedQ = local.searchQuery.trim().toLowerCase();
  const isSearching = trimmedQ.length > 0;
  const querySig = [
    todayKey,
    local.category,
    local.range,
    local.selectedDateKey,
    trimmedQ,
    local.sortOrder
  ].join('|');

  if (!force && records === lastLocalRecordsRef && querySig === lastLocalQuerySig) {
    return;
  }
  lastLocalRecordsRef = records;
  lastLocalQuerySig = querySig;
  lastTodayKey = todayKey;

  // Sync control states in-place (zero teardown of inputs or buttons)
  localDom.catBtns.forEach((btn, key) => {
    btn.setAttribute('aria-pressed', String(local.category === key));
  });
  localDom.rangeBtns.forEach((btn, key) => {
    btn.setAttribute('aria-pressed', String(local.range === key));
  });
  if (typeof localDom.datePicker.setDateValue === 'function') {
    localDom.datePicker.setDateValue(local.selectedDateKey);
  }
  localDom.sortBtn.setAttribute('aria-pressed', String(local.sortOrder === 'desc'));
  localDom.sortBtn.textContent = local.sortOrder === 'desc' ? '↓ 倒序' : '↑ 順序';
  localDom.clearBtn.hidden = !isSearching;

  const targetPhotoDate = local.range === 'yesterday'
    ? ctx.utils.shiftDateKey(todayKey, -1)
    : (local.range === 'date' ? local.selectedDateKey : todayKey);
  const photoCountMap = buildDiaperPhotoCountMap(records);
  lastPhotoCountMap = photoCountMap;
  const dayPhotosCount = photoCountMap.get(targetPhotoDate) || 0;
  localDom.galleryBtn.className = 'btn-mini btn-diaper-gallery' + (dayPhotosCount > 0 ? ' has-photos' : '');
  localDom.galleryBtn.textContent = '📷 睇當日換片相 (' + dayPhotosCount + ')';
  localDom.targetPhotoDate = targetPhotoDate;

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

  localDom.summaryEl.textContent = isSearching
    ? ('搜尋「' + local.searchQuery.trim() + '」：' + filtered.length + ' 筆（已搵全部熱資料）')
    : ('篩選結果：共 ' + filtered.length + ' 筆（' + (local.sortOrder === 'desc' ? '倒序：新→舊' : '順序：舊→新') + '）');

  const listWrap = localDom.listWrap;
  clear(listWrap);
  renderedGroupCount = 0;

  if (groups.length === 0) {
    lastOrderedGroups = [];
    listWrap.appendChild(el('div', { class: 'empty-state', text: '此範圍暫無符合條件嘅記錄。' }));
  } else {
    lastOrderedGroups = local.sortOrder === 'asc' ? groups.slice().reverse() : groups;
    appendNextDayGroupBatch(listWrap);
  }

  if (resetScroll && domShell.scrollBody) {
    domShell.scrollBody.scrollTop = 0;
  }
}

function buildLocalDom() {
  const todayKey = ctx.utils.toLocalDateKey(Date.now());
  if (!ctx.utils.parseLocalDateKey(local.selectedDateKey)) local.selectedDateKey = todayKey;

  const summaryEl = el('div', { class: 'history-summary' });
  const listWrap = el('div', { class: 'history-list' });

  const refreshLiveSearch = (val) => {
    local.searchQuery = val;
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      updateLocalView({ resetScroll: true });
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
      updateLocalView({ resetScroll: true });
      searchInput.focus();
    }
  });

  const catBtns = new Map();
  const catRow = el('div', { class: 'filter-pills', role: 'group', 'aria-label': '按類別篩選' }, [
    ['all', '全部'],
    ['feed', '食奶'],
    ['sleep', '瞓覺'],
    ['diaper', '換片'],
    ['health', '體溫生長'],
    ['more', '更多']
  ].map(([c, lbl]) => {
    const btn = el('button', {
      type: 'button',
      class: 'hist-cat-pill',
      'aria-pressed': String(local.category === c),
      text: lbl,
      onClick: () => {
        if (local.category === c) return;
        local.category = c;
        updateLocalView({ resetScroll: true });
      }
    });
    catBtns.set(c, btn);
    return btn;
  }));

  const rangeBtns = new Map();
  const rangeRow = el('div', { class: 'filter-pills', role: 'group', 'aria-label': '按日期範圍篩選' }, [
    ['today', '今日'],
    ['yesterday', '昨日'],
    ['7d', '7日'],
    ['all', '全部熱資料'],
    ['date', '📅 指定日子']
  ].map(([rKey, lbl]) => {
    const btn = el('button', {
      type: 'button',
      class: 'hist-range-pill',
      'aria-pressed': String(local.range === rKey),
      text: lbl,
      onClick: () => {
        if (local.range === rKey) return;
        local.range = rKey;
        updateLocalView({ resetScroll: true });
      }
    });
    rangeBtns.set(rKey, btn);
    return btn;
  }));

  const datePicker = ctx.utils.createUnifiedDateInput({
    id: 'input-hist-date',
    value: local.selectedDateKey,
    ariaLabel: '選擇清單特定日子',
    onChange: (nextVal) => {
      if (ctx.utils.parseLocalDateKey(nextVal)) {
        local.selectedDateKey = nextVal;
        local.range = 'date';
        ctx.setSelectedDateKey(local.selectedDateKey);
        updateLocalView({ resetScroll: true });
      }
    }
  });

  const sortBtn = el('button', {
    type: 'button',
    class: 'btn-mini',
    'aria-pressed': String(local.sortOrder === 'desc'),
    text: local.sortOrder === 'desc' ? '↓ 倒序' : '↑ 順序',
    onClick: () => {
      local.sortOrder = local.sortOrder === 'desc' ? 'asc' : 'desc';
      updateLocalView({ resetScroll: true });
    }
  });

  const ref = {
    controls: null,
    listWrap,
    summaryEl,
    searchInput,
    clearBtn,
    catBtns,
    rangeBtns,
    datePicker,
    sortBtn,
    galleryBtn: null,
    targetPhotoDate: todayKey
  };

  const galleryBtn = el('button', {
    type: 'button',
    class: 'btn-mini btn-diaper-gallery',
    text: '📷 睇當日換片相 (0)',
    onClick: () => ctx.openDiaperGalleryModal(ref.targetPhotoDate)
  });
  ref.galleryBtn = galleryBtn;

  ref.controls = el('div', { class: 'history-controls' }, [
    el('div', { class: 'hist-search-row' }, [searchInput, clearBtn]),
    catRow,
    rangeRow,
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
          updateLocalView({ resetScroll: true });
        }
      }),
      el('div', { class: 'date-picker-wrap' }, [
        el('label', { for: 'input-hist-date', class: 'sr-only', text: '選擇清單特定日子' }),
        datePicker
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
          updateLocalView({ resetScroll: true });
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '今日',
        onClick: () => {
          const tk = ctx.utils.toLocalDateKey(Date.now());
          local.selectedDateKey = tk;
          local.range = 'today';
          ctx.setSelectedDateKey(tk);
          updateLocalView({ resetScroll: true });
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini btn-accent',
        text: '+ 補錄',
        onClick: () => {
          const tk = ctx.utils.toLocalDateKey(Date.now());
          ctx.openEditModal({ defaultDateKey: local.range === 'date' ? local.selectedDateKey : tk });
        }
      })
    ]),
    el('div', { class: 'history-summary-row' }, [summaryEl, sortBtn, galleryBtn])
  ]);

  return ref;
}

async function loadDriveArchiveList() {
  local.driveLoading = true;
  local.driveError = '';
  renderDriveIntoShell();
  const res = await ctx.sync.listDriveArchives();
  local.driveLoading = false;
  if (!res.ok) {
    local.driveError = res.error || '未能讀取 Google Drive 封存清單';
    local.driveMonths = [];
    renderDriveIntoShell();
    return;
  }
  local.driveMonths = res.archives || [];
  if (local.driveMonths.length > 0 && !local.driveSelectedMonth) {
    await selectDriveMonth(local.driveMonths[0].month);
  } else {
    renderDriveIntoShell();
  }
}

let driveMonthSeq = 0;
async function selectDriveMonth(month, forceRefresh = false) {
  const seq = ++driveMonthSeq;
  local.driveSelectedMonth = month;
  local.driveMonthLoading = true;
  local.driveError = '';
  renderDriveIntoShell();
  const res = await ctx.sync.fetchDriveArchiveMonth(month, forceRefresh);
  if (seq !== driveMonthSeq) return;
  local.driveMonthLoading = false;
  if (!res.ok) {
    local.driveError = res.error || '無法讀取該月份封存檔';
    local.driveMonthRecords = [];
  } else {
    local.driveMonthRecords = res.records || [];
  }
  renderDriveIntoShell();
}

function renderDriveIntoShell() {
  if (!domShell || local.source !== 'drive') return;
  const { fixedTop, scrollBody } = domShell;
  while (fixedTop.children.length > 1) fixedTop.removeChild(fixedTop.lastChild);
  clear(scrollBody);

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

  if (!ctx.sync || !ctx.sync.isConfigured()) {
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
      onClick: () => {
        if (local.category === c) return;
        local.category = c;
        renderDriveIntoShell();
      }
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
        const frag = document.createDocumentFragment();
        groups.forEach((grp) => {
          const dayEl = el('div', { class: 'day-group' }, [
            el('div', { class: 'day-header' }, [
              el('span', { text: '📦 ' + ctx.utils.formatDateChineseWithWeekday(grp.dateKey) }),
              el('span', { text: grp.records.length + ' 筆（雲端封存）' })
            ])
          ]);
          grp.records.forEach((rec) => dayEl.appendChild(renderRecordCard(rec, true)));
          frag.appendChild(dayEl);
        });
        listWrap.appendChild(frag);
      }
      scrollBody.appendChild(listWrap);
    }
  }
}

function activateSource(nextSource, { resetScroll = true } = {}) {
  if (!domShell) return;
  local.source = nextSource;
  domShell.btnLocal.setAttribute('aria-pressed', String(nextSource === 'local'));
  domShell.btnDrive.setAttribute('aria-pressed', String(nextSource === 'drive'));

  if (nextSource === 'local') {
    if (domShell.activeSource !== 'local' || !localDom) {
      if (!localDom) localDom = buildLocalDom();
      while (domShell.fixedTop.children.length > 1) {
        domShell.fixedTop.removeChild(domShell.fixedTop.lastChild);
      }
      clear(domShell.scrollBody);
      domShell.fixedTop.appendChild(localDom.controls);
      domShell.scrollBody.appendChild(localDom.listWrap);
      domShell.activeSource = 'local';
    }
    updateLocalView({ resetScroll, force: true });
  } else {
    domShell.activeSource = 'drive';
    if (local.driveMonths.length === 0 && !local.driveLoading && ctx.sync && ctx.sync.isConfigured()) {
      loadDriveArchiveList();
    } else {
      renderDriveIntoShell();
    }
    if (resetScroll && domShell.scrollBody) domShell.scrollBody.scrollTop = 0;
  }
}

function ensureShell() {
  if (!rootEl || !ctx) return null;
  if (domShell && domShell.panel && domShell.panel.parentNode === rootEl) return domShell;

  clear(rootEl);
  localDom = null;
  lastLocalRecordsRef = null;
  lastLocalQuerySig = '';

  const btnLocal = el('button', {
    type: 'button',
    class: 'source-switch-btn',
    'aria-pressed': String(local.source === 'local'),
    text: '🔥 本機熱資料',
    onClick: () => {
      if (local.source === 'local') return;
      activateSource('local', { resetScroll: true });
    }
  });
  const btnDrive = el('button', {
    type: 'button',
    class: 'source-switch-btn',
    'aria-pressed': String(local.source === 'drive'),
    text: '☁️ Drive 月度封存',
    onClick: () => {
      if (local.source === 'drive') return;
      activateSource('drive', { resetScroll: true });
    }
  });

  const fixedTop = el('div', { class: 'panel-fixed-top' }, [
    el('div', { class: 'source-switch-bar', role: 'group', 'aria-label': '切換資料來源' }, [btnLocal, btnDrive])
  ]);
  const scrollBody = el('div', { class: 'panel-scroll-body' });
  const panel = el('section', { class: 'tab-panel is-fixed-scroll' }, [fixedTop, scrollBody]);
  rootEl.appendChild(panel);

  domShell = { panel, fixedTop, btnLocal, btnDrive, scrollBody, activeSource: '' };
  return domShell;
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
    local.selectedDateKey = ctx.getState().selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
  },
  mount(container) {
    rootEl = container;
    local.selectedDateKey = ctx.getState().selectedDateKey || local.selectedDateKey || ctx.utils.toLocalDateKey(Date.now());
    ensureShell();
    activateSource(local.source, { resetScroll: true });
  },
  unmount() {
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    domShell = null;
    localDom = null;
    lastLocalRecordsRef = null;
    lastLocalQuerySig = '';
    rootEl = null;
  },
  onDataChange() {
    if (local.source === 'local') {
      updateLocalView({ resetScroll: false });
    }
  }
};