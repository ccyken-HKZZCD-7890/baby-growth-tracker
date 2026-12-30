/* ==========================================================================
   BB成長記錄表 v1.1 — modules/mod-record.js（分頁 1：日常快記獨立模組）
   升級：
   1. 儲存計時食奶／瞓覺前先執行 3 秒極速對數，若另一部手機已完成即自動攔截防重覆
   2. 計時產出嘅食奶／瞓覺一律採用固定 Session ID (sess_feed_* / sess_sleep_*)，斷網亦 0% 重覆
   3. 3 分鐘內防手殘重複快記食奶提示，避免兩公婆各自手動重複入數
   ========================================================================== */

let ctx = null;
let rootEl = null;
let secondaryPanels = null;
let secondaryPromise = null;

function loadSecondaryPanels() {
  if (secondaryPanels) return Promise.resolve(secondaryPanels);
  if (!secondaryPromise) {
    secondaryPromise = import('./mod-record-panels.js')
      .then(({ createSecondaryRecordPanels }) => {
        secondaryPanels = createSecondaryRecordPanels({
          getCtx: () => ctx,
          local,
          el,
          render
        });
        return secondaryPanels;
      });
  }
  return secondaryPromise;
}

const FEED_DUPLICATE_WINDOW_MS = 3 * 60 * 1000;

const local = {
  mode: 'feed',
  feedMode: 'bottle',
  milkType: 'formula',
  breastSide: 'left',
  diaperType: 'wet',
  urineColor: 'pale_yellow',
  poopColor: 'yellow',
  pendingPhotoCompressed: null,
  pendingPhotoThumbUrl: '',
  activeMoreId: '',
  feedAmountText: '',
  feedAmountDirty: false,
  feedNoteText: '',
  sleepNoteText: '',
  diaperNoteText: '',
  healthInputs: { temp: '', weight: '', height: '', head: '', note: '' },
  noteExpanded: { feed: false },
  moreDrafts: {},
  isCheckingSave: false,
  isCompressingPhoto: false,
  isSavingDiaper: false,
  submitGuard: null
};

function getDefaultFeedAmountText() {
  return ctx && ctx.utils && typeof ctx.utils.getDefaultMilkMl === 'function'
    ? String(ctx.utils.getDefaultMilkMl())
    : '60';
}

function resetFeedAmountToDefault() {
  local.feedAmountText = getDefaultFeedAmountText();
  local.feedAmountDirty = false;
}

function handleDefaultMilkChanged(e) {
  if (!rootEl || !ctx) return;
  const nextMl = e && e.detail && Number.isFinite(e.detail.ml)
    ? e.detail.ml
    : ctx.utils.getDefaultMilkMl();
  if (!local.feedAmountDirty) {
    local.feedAmountText = String(nextMl);
  }
  if (local.mode === 'feed') render();
}

function clear(node) {
  ctx.utils.clearEl(node);
}

function el(tag, attrs, children) {
  return ctx.utils.el(tag, attrs, children);
}

function findRecentFeedNear(records, targetTs, windowMs, excludeId) {
  const active = ctx.utils.getActiveRecords(records);
  for (let i = 0; i < active.length; i += 1) {
    const r = active[i];
    if (!r || r.category !== 'feed') continue;
    if (excludeId && r.id === excludeId) continue;
    if (Math.abs(targetTs - r.timestamp) <= windowMs) {
      return r;
    }
  }
  return null;
}

function updateLiveTimersUI(nowMs) {
  if (!rootEl || !ctx) return;
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const { timers } = ctx.getState();

  const feedCard = rootEl.querySelector('#feed-timer-card');
  if (feedCard) {
    const ft = timers.feed;
    const sleepRunning = timers.sleep.status === 'running';
    feedCard.setAttribute('data-state', ft.status);

    const badge = rootEl.querySelector('#feed-timer-badge');
    const digits = rootEl.querySelector('#feed-timer-display');
    const meta = rootEl.querySelector('#feed-timer-meta');
    const btnStart = rootEl.querySelector('#btn-feed-start');
    const btnStop = rootEl.querySelector('#btn-feed-stop');
    const btnCancel = rootEl.querySelector('#btn-feed-cancel');
    const conflictBar = rootEl.querySelector('#feed-conflict-bar');

    if (conflictBar) conflictBar.hidden = !sleepRunning;
    if (badge) {
      badge.textContent = ft.status === 'running' ? '● 計時中' : (ft.status === 'stopped' ? '✓ 已計時' : '○ 待機');
    }
    if (digits) {
      digits.textContent = ctx.utils.formatTimerClock(ctx.utils.getTimerElapsedMs(ft, now), false);
    }
    if (meta) {
      if (ft.status === 'running') {
        meta.textContent = '開始於 ' + ctx.utils.formatTimeHM(ft.startTime) + '（跨手機同步計時中）';
      } else if (ft.status === 'stopped') {
        meta.textContent = ctx.utils.formatTimeHM(ft.startTime) + '–' + ctx.utils.formatTimeHM(ft.endTime) + '，填好奶量按下方儲存';
      } else {
        meta.textContent = '餵奶前可按「開始」，或直接揀奶量即記';
      }
    }
    if (btnStart) {
      btnStart.hidden = ft.status !== 'idle';
      btnStart.disabled = sleepRunning;
    }
    if (btnStop) btnStop.hidden = ft.status !== 'running';
    if (btnCancel) btnCancel.hidden = ft.status === 'idle';
  }

  const sleepCard = rootEl.querySelector('#sleep-timer-card');
  if (sleepCard) {
    const st = timers.sleep;
    const feedRunning = timers.feed.status === 'running';
    sleepCard.setAttribute('data-state', st.status);

    const badge = rootEl.querySelector('#sleep-timer-badge');
    const digits = rootEl.querySelector('#sleep-timer-display');
    const meta = rootEl.querySelector('#sleep-timer-meta');
    const btnStart = rootEl.querySelector('#btn-sleep-start');
    const btnStop = rootEl.querySelector('#btn-sleep-stop');
    const btnCancel = rootEl.querySelector('#btn-sleep-cancel');
    const conflictBar = rootEl.querySelector('#sleep-conflict-bar');

    if (conflictBar) conflictBar.hidden = !feedRunning;
    if (badge) badge.textContent = st.status === 'running' ? '🌙 瞓緊覺' : '○ 清醒中';
    if (digits) {
      digits.textContent = ctx.utils.formatTimerClock(ctx.utils.getTimerElapsedMs(st, now), true);
    }
    if (meta) {
      if (st.status === 'running') {
        meta.textContent = '入睡時間：' + ctx.utils.formatTimeHM(st.startTime) + '（另一位家人部機亦可撳起身交接）';
      } else {
        meta.textContent = 'BB 瞓著時按「開始瞓覺」，跨午夜會自動拆成兩日計算';
      }
    }
    if (btnStart) {
      btnStart.hidden = st.status === 'running';
      btnStart.disabled = feedRunning;
    }
    if (btnStop) btnStop.hidden = st.status !== 'running';
    if (btnCancel) btnCancel.hidden = st.status !== 'running';
  }
}

function renderFeedPanel(dashInput) {
  const { records, timers } = ctx.getState();
  const dash = dashInput || ctx.utils.computeDashboardSummary(records, timers, Date.now());
  const errEl = el('p', { id: 'feed-error', class: 'field-error', role: 'alert', hidden: true });
  const saveBtn = el('button', {
    id: 'btn-save-feed',
    type: 'submit',
    class: 'btn-primary-save btn-theme-milk',
    disabled: local.isCheckingSave,
    text: local.isCheckingSave ? '🔄 對數防重覆中…' : '✅ 儲存今餐食奶記錄'
  });

  const mlInput = el('input', {
    id: 'input-ml',
    name: 'amountMl',
    type: 'text',
    inputmode: 'numeric',
    pattern: '[0-9]*',
    autocomplete: 'off',
    placeholder: '0',
    value: local.feedAmountText,
    onInput: (e) => {
      local.feedAmountText = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
      local.feedAmountDirty = true;
      e.target.value = local.feedAmountText;
      errEl.hidden = true;
      syncQuickMlPressed();
    }
  });

  let quickGrid = null;
  function syncQuickMlPressed() {
    if (quickGrid && typeof quickGrid.syncPressed === 'function') quickGrid.syncPressed();
  }

  quickGrid = ctx.utils.createQuickMlPresetsWidget({
    getValue: () => local.feedAmountText,
    setValue: (v) => {
      local.feedAmountText = v;
      local.feedAmountDirty = true;
      mlInput.value = v;
      errEl.hidden = true;
    },
    toast: ctx.toast
  });

  const noteCounter = el('span', { class: 'note-counter', 'aria-live': 'off', text: local.feedNoteText.length + '/120' });
  const noteInput = el('input', {
    id: 'input-feed-note',
    type: 'text',
    maxlength: '120',
    autocomplete: 'off',
    placeholder: '備註（例：掃風好、有少少嘔奶…選填）',
    value: local.feedNoteText,
    onInput: (e) => {
      local.feedNoteText = e.target.value;
      noteCounter.textContent = local.feedNoteText.length + '/120';
    }
  });

  const lastBreastText = dash.latestBreast
    ? '上次親餵：' + (ctx.utils.BREAST_SIDES[dash.latestBreast.breastSide] || '左邊') + ' (' + ctx.utils.formatTimeHM(dash.latestBreast.timestamp) + ')'
    : '上次親餵：--';

  return el('form', {
    class: 'record-form',
    novalidate: 'novalidate',
    onSubmit: async (e) => {
      e.preventDefault();
      errEl.hidden = true;
      if (local.isCheckingSave || !local.submitGuard.tryAcquire()) return;

      // 1. 先驗證輸入（格式不合即時提示，唔使等網路）
      let amountMl = 0;
      let milkType = 'direct';
      if (local.feedMode === 'bottle') {
        const chk = ctx.utils.validateAmount(local.feedAmountText, local.milkType);
        if (!chk.valid) {
          errEl.textContent = chk.error;
          errEl.hidden = false;
          local.submitGuard.releaseInFlight();
          return;
        }
        amountMl = chk.amountMl;
        milkType = local.milkType;
      }

      // 2. 記低提交一刻嘅本機計時狀態（避免對數拉回新狀態前遺失 startTime）
      const snapBefore = ctx.getState();
      const timerBefore = snapBefore.timers.feed;
      const hadTimer = timerBefore.status !== 'idle' && Number.isFinite(timerBefore.startTime) && timerBefore.startTime > 0;
      const sessionStartTime = hadTimer ? timerBefore.startTime : null;
      const sessionStoppedEnd = timerBefore.status === 'stopped' ? timerBefore.endTime : null;

      local.isCheckingSave = true;
      saveBtn.disabled = true;
      saveBtn.textContent = '🔄 雲端對數防重覆中…';

      try {
        // 3. 有網時先花最多 3 秒極速對數，確保知道另一部手機有冇搶先儲存
        await ctx.fastSyncBeforeSave(3000);

        const latestState = ctx.getState();
        const now = Date.now();

        // 4. 線上攔截：如另一位家人已完成同一節計時，即時阻止重複寫入並收起計時器
        if (hadTimer && sessionStartTime) {
          const dupSession = ctx.findCompletedSessionRecord(latestState.records, 'feed', sessionStartTime);
          if (dupSession) {
            if (latestState.timers.feed.status !== 'idle') {
              await ctx.updateTimers({ ...latestState.timers, feed: ctx.utils.resetTimer(now) });
            }
            resetFeedAmountToDefault();
            local.feedNoteText = '';
            local.noteExpanded.feed = false;
            ctx.toast('⚠️ 另一位家人剛才已完成呢餐（' + ctx.utils.formatRecordShortSummary(dupSession) + '），已自動阻止重複記錄！');
            return;
          }
        }

        const startTime = hadTimer ? sessionStartTime : null;
        const endTime = hadTimer ? Math.max(sessionStartTime, sessionStoppedEnd || now) : null;
        const durationSec = startTime && endTime ? Math.max(1, Math.round((endTime - startTime) / 1000)) : null;
        const targetTs = endTime || now;
        const recordId = hadTimer && sessionStartTime
          ? ctx.buildSessionRecordId('feed', sessionStartTime)
          : ctx.utils.generateId('bt');

        // 5. 3 分鐘防重複食奶提醒（連兩公婆各自手動快記都防埋）
        const recentFeed = findRecentFeedNear(latestState.records, targetTs, FEED_DUPLICATE_WINDOW_MS, recordId);
        if (recentFeed) {
          const agoText = ctx.utils.formatSinceLabel(recentFeed.timestamp, now);
          const summary = ctx.utils.formatRecordShortSummary(recentFeed);
          const proceed = await ctx.openConfirmModal({
            title: '⚠️ 剛才已有食奶記錄',
            desc: '系統偵測到 ' + agoText + '（' + ctx.utils.formatTimeHM(recentFeed.timestamp) + '）已經記錄咗「' + summary + '」。確定係新一餐要再儲存？',
            okText: '確定再儲存',
            cancelText: '取消（唔重複記）',
            danger: false
          });
          if (!proceed) {
            if (hadTimer && ctx.getState().timers.feed.status !== 'idle') {
              await ctx.updateTimers({ ...ctx.getState().timers, feed: ctx.utils.resetTimer(Date.now()) });
            }
            return;
          }
        }

        const record = {
          id: recordId,
          category: 'feed',
          feedMode: local.feedMode,
          breastSide: local.feedMode === 'breast' ? local.breastSide : null,
          amountMl,
          milkType,
          startTime,
          endTime,
          durationSec,
          timestamp: targetTs,
          note: local.feedNoteText,
          createdAt: now,
          updatedAt: now,
          deletedAt: null
        };

        await ctx.saveRecord(record, local.feedMode === 'breast'
          ? '✅ 已記錄親餵（' + ctx.utils.BREAST_SIDES[local.breastSide] + '）'
          : '✅ 已記錄食奶 ' + amountMl + ' ml', { immediate: true });

        if (ctx.getState().timers.feed.status !== 'idle') {
          await ctx.updateTimers({ ...ctx.getState().timers, feed: ctx.utils.resetTimer(Date.now()) });
        }

        resetFeedAmountToDefault();
        local.feedNoteText = '';
        local.noteExpanded.feed = false;
      } finally {
        local.isCheckingSave = false;
        local.submitGuard.releaseInFlight();
        render();
      }
    }
  }, [
    el('div', { id: 'feed-conflict-bar', class: 'conflict-banner', role: 'status', hidden: true }, [
      el('span', { text: '🌙 BB 目前瞓緊覺，請先結束瞓覺先開始餵奶計時' }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '去瞓覺頁',
        onClick: () => { local.mode = 'sleep'; render(); }
      })
    ]),

    el('div', { id: 'feed-timer-card', class: 'timer-bar', 'data-state': 'idle' }, [
      el('div', { class: 'timer-info' }, [
        el('div', { class: 'timer-top-row' }, [
          el('span', { id: 'feed-timer-badge', class: 'state-badge', text: '○ 待機' }),
          el('span', { id: 'feed-timer-display', class: 'timer-digits', 'aria-live': 'off', text: '00:00' })
        ]),
        el('p', { id: 'feed-timer-meta', class: 'timer-meta', text: '餵奶前可按「開始」，或直接揀奶量即記' })
      ]),
      el('div', { class: 'timer-controls' }, [
        el('button', {
          id: 'btn-feed-start',
          type: 'button',
          class: 'btn-timer btn-start',
          text: '▶ 開始',
          onClick: async () => {
            const cur = ctx.getState().timers;
            const check = ctx.utils.canStartTimer(cur, 'feed');
            if (!check.allowed) {
              ctx.toast(check.message);
              return;
            }
            await ctx.updateTimers({ ...cur, feed: ctx.utils.startTimer(Date.now()) });
            ctx.toast('🍼 已開始餵奶計時（已即時通知家人手機）');
          }
        }),
        el('button', {
          id: 'btn-feed-stop',
          type: 'button',
          class: 'btn-timer btn-stop',
          hidden: true,
          text: '⏹ 完成',
          onClick: async () => {
            const cur = ctx.getState().timers;
            await ctx.updateTimers({ ...cur, feed: ctx.utils.stopTimer(cur.feed, Date.now()) });
            ctx.toast('⏱ 已停錶，請填奶量或親餵邊並按儲存');
          }
        }),
        el('button', {
          id: 'btn-feed-cancel',
          type: 'button',
          class: 'btn-timer btn-cancel',
          hidden: true,
          text: '✕ 取消',
          onClick: async () => {
            const cur = ctx.getState().timers;
            await ctx.updateTimers({ ...cur, feed: ctx.utils.resetTimer(Date.now()) });
            ctx.toast('已取消餵奶計時');
          }
        })
      ])
    ]),

    el('div', { class: 'card-block' }, [
      el('div', { class: 'feed-mode-toggle', role: 'group', 'aria-label': '餵奶方式' }, [
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(local.feedMode === 'bottle'),
          text: '🍼 飲奶量 (ml)',
          onClick: () => { local.feedMode = 'bottle'; render(); }
        }),
        el('button', {
          type: 'button',
          class: 'feed-mode-btn',
          'aria-pressed': String(local.feedMode === 'breast'),
          text: '🤱 親餵',
          onClick: () => { local.feedMode = 'breast'; render(); }
        })
      ]),

      local.feedMode === 'bottle'
        ? el('div', { class: 'sub-block-stack' }, [
            el('div', { class: 'amount-header' }, [
              el('label', { for: 'input-ml', class: 'field-label', text: '食咗幾多奶 (ml)' }),
              el('button', {
                id: 'btn-feed-set-default',
                type: 'button',
                class: 'btn-mini',
                text: '★ 設為預設（現 ' + ctx.utils.getDefaultMilkMl() + '）',
                onClick: () => {
                  const saved = ctx.utils.saveDefaultMilkMl(local.feedAmountText);
                  if (!saved) {
                    ctx.toast('請先輸入有效奶量（1–500 ml）');
                    return;
                  }
                  local.feedAmountText = String(saved);
                  local.feedAmountDirty = false;
                  ctx.toast('★ 已將預設食奶量設為 ' + saved + ' ml（快記及補錄共用）');
                }
              })
            ]),
            el('div', { class: 'stepper-row' }, [
              el('button', {
                type: 'button',
                class: 'btn-step',
                'aria-label': '減少 10 毫升',
                text: '−10',
                onClick: () => {
                  const cur = Number.parseInt(local.feedAmountText || '0', 10) || 0;
                  const next = ctx.utils.clampMl(cur - 10);
                  local.feedAmountText = next > 0 ? String(next) : '';
                  local.feedAmountDirty = true;
                  mlInput.value = local.feedAmountText;
                  syncQuickMlPressed();
                }
              }),
              el('div', { class: 'ml-input-wrap' }, [
                mlInput,
                el('span', { class: 'unit-label', 'aria-hidden': 'true', text: 'ml' })
              ]),
              el('button', {
                type: 'button',
                class: 'btn-step',
                'aria-label': '增加 10 毫升',
                text: '+10',
                onClick: () => {
                  const cur = Number.parseInt(local.feedAmountText || '0', 10) || 0;
                  const next = ctx.utils.clampMl(cur + 10);
                  local.feedAmountText = String(next);
                  local.feedAmountDirty = true;
                  mlInput.value = local.feedAmountText;
                  syncQuickMlPressed();
                }
              })
            ]),
            quickGrid
          ])
        : el('div', { class: 'sub-block-stack' }, [
            el('div', { class: 'amount-header' }, [
              el('span', { class: 'field-label', text: '親餵邊一邊' }),
              el('span', { class: 'field-hint', text: lastBreastText })
            ]),
            el('div', { class: 'breast-side-grid', role: 'group', 'aria-label': '親餵邊一邊' },
              [
                ['left', '左邊'],
                ['right', '右邊'],
                ['both', '兩邊']
              ].map(([side, lbl]) => el('button', {
                type: 'button',
                class: 'breast-side-btn',
                'aria-pressed': String(local.breastSide === side),
                text: lbl,
                onClick: () => { local.breastSide = side; render(); }
              }))
            )
          ]),

      errEl
    ]),

    el('div', { class: 'card-block' }, [
      local.feedMode === 'bottle'
        ? el('div', { class: 'milk-type-row', role: 'group', 'aria-label': '奶類選擇' }, [
            ['formula', '配方奶'],
            ['breast_bottle', '母乳瓶餵'],
            ['mixed', '混合']
          ].map(([k, lbl]) => el('button', {
            type: 'button',
            class: 'milk-chip',
            'aria-pressed': String(local.milkType === k),
            text: lbl,
            onClick: () => { local.milkType = k; render(); }
          })))
        : null,
      (() => {
        const hasFeedNote = Boolean(String(local.feedNoteText || '').trim());
        const feedNoteOpen = Boolean((local.noteExpanded && local.noteExpanded.feed) || hasFeedNote);
        if (!feedNoteOpen) {
          return el('button', {
            type: 'button',
            class: 'note-toggle-btn',
            'aria-expanded': 'false',
            text: '📝 ＋備註',
            onClick: () => {
              local.noteExpanded.feed = true;
              render();
              const inp = document.getElementById('input-feed-note');
              if (inp) inp.focus();
            }
          });
        }
        return el('div', { class: 'sub-block-stack' }, [
          el('div', { class: 'note-collapse-head' }, [
            el('span', { class: 'field-hint', text: '食奶備註（選填）' }),
            !hasFeedNote
              ? el('button', {
                  type: 'button',
                  class: 'note-collapse-btn',
                  text: '收起',
                  onClick: () => {
                    local.noteExpanded.feed = false;
                    render();
                  }
                })
              : null
          ]),
          el('div', { class: 'note-row' }, [
            el('label', { for: 'input-feed-note', class: 'sr-only', text: '食奶備註（最多 120 字）' }),
            noteInput,
            noteCounter
          ]),
          ctx.utils.createQuickNoteTagsWidget({
            category: 'feed',
            compact: true,
            getValue: () => local.feedNoteText,
            setValue: (v) => {
              local.feedNoteText = v;
              noteInput.value = v;
              noteCounter.textContent = v.length + '/120';
            },
            toast: ctx.toast
          })
        ]);
      })()
    ]),

    el('div', { class: 'submit-area' }, [
      saveBtn,
      el('button', {
        type: 'button',
        class: 'btn-backfill-link',
        'data-backfill': 'feed',
        text: '忘記即記？補錄之前食奶時間 ›',
        onClick: () => ctx.openEditModal({ defaultCategory: 'feed' })
      })
    ])
  ]);
}

function renderSleepPanel() {
  const noteInput = el('input', {
    id: 'input-sleep-note',
    type: 'text',
    maxlength: '120',
    autocomplete: 'off',
    placeholder: '可點上方「溢奶／哭鬧」或自行輸入…',
    value: local.sleepNoteText,
    onInput: (e) => { local.sleepNoteText = e.target.value; }
  });

  const stopSleepBtn = el('button', {
    id: 'btn-sleep-stop',
    type: 'button',
    class: 'btn-primary-save btn-theme-sleep-stop',
    hidden: true,
    disabled: local.isCheckingSave,
    text: local.isCheckingSave ? '🔄 對數防重覆中…' : '☀️ 起身結束並儲存',
    onClick: async () => {
      if (local.isCheckingSave || !local.submitGuard.tryAcquire()) return;
      const snapBefore = ctx.getState();
      const sleepBefore = snapBefore.timers.sleep;
      if (sleepBefore.status !== 'running' || !Number.isFinite(sleepBefore.startTime)) {
        local.submitGuard.releaseInFlight();
        return;
      }
      const sessionStartTime = sleepBefore.startTime;

      local.isCheckingSave = true;
      stopSleepBtn.disabled = true;
      stopSleepBtn.textContent = '🔄 雲端對數防重覆中…';

      try {
        // 先 3 秒極速對數，避免另一部手機已經按咗起身造成雙重瞓覺記錄
        await ctx.fastSyncBeforeSave(3000);

        const latestState = ctx.getState();
        const now = Date.now();
        const dupSession = ctx.findCompletedSessionRecord(latestState.records, 'sleep', sessionStartTime);
        if (dupSession) {
          if (latestState.timers.sleep.status !== 'idle') {
            await ctx.updateTimers({ ...latestState.timers, sleep: ctx.utils.resetTimer(now) });
          }
          local.sleepNoteText = '';
          ctx.toast('⚠️ 另一位家人剛才已按起身（' + ctx.utils.formatRecordShortSummary(dupSession) + '），已自動阻止重複記錄！');
          return;
        }

        const safeEnd = Math.max(sessionStartTime + 1000, now);
        const durationSec = Math.max(1, Math.round((safeEnd - sessionStartTime) / 1000));
        const rec = {
          id: ctx.buildSessionRecordId('sleep', sessionStartTime),
          category: 'sleep',
          startTime: sessionStartTime,
          endTime: safeEnd,
          timestamp: safeEnd,
          durationSec,
          sleepKind: ctx.utils.classifySleepKind(sessionStartTime),
          note: local.sleepNoteText,
          createdAt: now,
          updatedAt: now,
          deletedAt: null
        };

        await ctx.saveRecord(rec, '☀️ 已儲存瞓覺記錄（' + ctx.utils.formatDurationLabel(durationSec) + '）', { immediate: true });
        if (ctx.getState().timers.sleep.status !== 'idle') {
          await ctx.updateTimers({ ...ctx.getState().timers, sleep: ctx.utils.resetTimer(Date.now()) });
        }
        local.sleepNoteText = '';
      } finally {
        local.isCheckingSave = false;
        local.submitGuard.releaseInFlight();
        render();
      }
    }
  });

  return el('div', { class: 'record-form' }, [
    el('div', { id: 'sleep-conflict-bar', class: 'conflict-banner', role: 'status', hidden: true }, [
      el('span', { text: '🍼 目前正進行餵奶計時，請先結束餵奶先開始瞓覺' }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '去食奶頁',
        onClick: () => { local.mode = 'feed'; render(); }
      })
    ]),

    el('div', { id: 'sleep-timer-card', class: 'sleep-hero-card', 'data-state': 'idle' }, [
      el('div', { class: 'sleep-hero-top' }, [
        el('span', { id: 'sleep-timer-badge', class: 'state-badge', text: '○ 清醒中' }),
        el('span', { class: 'helper-pill', text: '跨午夜會自動拆兩段' })
      ]),
      el('div', { id: 'sleep-timer-display', class: 'sleep-big-clock', 'aria-live': 'off', text: '00:00:00' }),
      el('p', { id: 'sleep-timer-meta', class: 'sleep-meta-text', text: 'BB 瞓著時按「開始瞓覺」，跨手機亦可交接起身' }),
      el('div', { class: 'sleep-btn-row' }, [
        el('button', {
          id: 'btn-sleep-start',
          type: 'button',
          class: 'btn-primary-save btn-theme-sleep',
          text: '🌙 開始瞓覺',
          onClick: async () => {
            const cur = ctx.getState().timers;
            const check = ctx.utils.canStartTimer(cur, 'sleep');
            if (!check.allowed) {
              ctx.toast(check.message);
              return;
            }
            await ctx.updateTimers({ ...cur, sleep: ctx.utils.startTimer(Date.now()) });
            ctx.toast('🌙 已開始瞓覺計時（已即時通知家人手機）');
          }
        }),
        stopSleepBtn,
        el('button', {
          id: 'btn-sleep-cancel',
          type: 'button',
          class: 'btn-secondary',
          hidden: true,
          text: '✕ 取消計時',
          onClick: async () => {
            const yes = await ctx.openConfirmModal({
              title: '取消瞓覺計時？',
              desc: '取消後今次瞓覺計時將不會寫入記錄。',
              okText: '取消計時',
              cancelText: '繼續計時'
            });
            if (!yes) return;
            await ctx.updateTimers({ ...ctx.getState().timers, sleep: ctx.utils.resetTimer(Date.now()) });
            ctx.toast('已取消瞓覺計時');
          }
        })
      ])
    ]),

    el('div', { class: 'card-block' }, [
      el('label', { for: 'input-sleep-note', class: 'field-label', text: '瞓覺備註（選填，撳起身時一併寫入）' }),
      ctx.utils.createQuickNoteTagsWidget({
        category: 'sleep',
        getValue: () => local.sleepNoteText,
        setValue: (v) => {
          local.sleepNoteText = v;
          noteInput.value = v;
        },
        toast: ctx.toast
      }),
      noteInput
    ]),
    el('button', {
      type: 'button',
      class: 'btn-backfill-link',
      'data-backfill': 'sleep',
      text: '忘記開計時？補錄之前瞓覺時間 ›',
      onClick: () => ctx.openEditModal({ defaultCategory: 'sleep' })
    })
  ]);
}

const APPT_DISMISS_STORAGE_KEY = 'bb_appt_dismissed_v1';
const dismissedApptPopups = new Set();
let isApptReminderOpen = false;

function makeApptDismissKey(item, todayKey) {
  return item.record.id + '_' + item.record.timestamp + '_' + todayKey;
}

function pruneOldDismissedKeys(keys, todayKey) {
  const out = [];
  const dateRe = /_(\d{4}-\d{2}-\d{2})$/;
  for (let i = 0; i < keys.length; i += 1) {
    const k = String(keys[i] || '');
    if (!k) continue;
    const m = dateRe.exec(k);
    if (m && m[1] < todayKey) continue;
    out.push(k);
  }
  return out;
}

function loadDismissedApptKeys(todayKey) {
  const validMem = pruneOldDismissedKeys(Array.from(dismissedApptPopups), todayKey);
  dismissedApptPopups.clear();
  validMem.forEach((k) => dismissedApptPopups.add(k));
  const merged = new Set(dismissedApptPopups);
  try {
    const raw = window.localStorage.getItem(APPT_DISMISS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = pruneOldDismissedKeys(parsed, todayKey);
        valid.forEach((k) => {
          merged.add(k);
          dismissedApptPopups.add(k);
        });
        if (valid.length !== parsed.length) {
          window.localStorage.setItem(APPT_DISMISS_STORAGE_KEY, JSON.stringify(valid));
        }
      }
    }
  } catch (_) {}
  return merged;
}

function saveDismissedApptKey(key, todayKey) {
  dismissedApptPopups.add(key);
  try {
    const valid = pruneOldDismissedKeys(Array.from(dismissedApptPopups), todayKey);
    window.localStorage.setItem(APPT_DISMISS_STORAGE_KEY, JSON.stringify(valid));
  } catch (_) {}
}

function isUserTypingInRecordPanel() {
  if (!rootEl) return false;
  const active = document.activeElement;
  if (!active || !rootEl.contains(active)) return false;
  if (active.isContentEditable) return true;
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA';
}

function refreshPassiveStatusUI() {
  if (!rootEl || !ctx) return;
  const { records, timers } = ctx.getState();
  const dash = ctx.utils.computeDashboardSummary(records, timers, Date.now());
  const previewEl = rootEl.querySelector('#last-preview-text');
  if (previewEl) {
    const latest = dash.latestRecord;
    previewEl.textContent = latest
      ? '最新：' + ctx.utils.formatTimeHM(latest.timestamp) + ' · ' + ctx.utils.formatRecordShortSummary(latest)
      : '未有記錄・按此查看過往清單';
  }
  updateLiveTimersUI(Date.now());
}

function showApptReminderModal(upcomingAppts) {
  if (!ctx || !Array.isArray(upcomingAppts) || upcomingAppts.length === 0) return;
  if (isApptReminderOpen || (ctx.hasOpenModals && ctx.hasOpenModals())) return;

  let dismissed = false;
  const persistDismissed = () => {
    if (dismissed) return;
    dismissed = true;
    const todayKey = ctx.utils.toLocalDateKey(Date.now());
    upcomingAppts.forEach((item) => saveDismissedApptKey(makeApptDismissKey(item, todayKey), todayKey));
  };

  const dismissAndClose = () => {
    persistDismissed();
    isApptReminderOpen = false;
    ctx.closeDynamicModal();
  };

  const closeBtn = el('button', {
    type: 'button',
    class: 'btn-primary',
    text: '我知道了，關閉',
    onClick: dismissAndClose
  });

  const body = el('div', { class: 'appt-popup-body' }, [
    el('p', { class: 'helper-text', text: '3 日內有以下已預約嘅覆診，請留意時間：' }),
    el('div', { class: 'appt-popup-list' }, upcomingAppts.map((item) => {
      const badgeCls = 'appt-badge' + (item.daysLeft === 0 ? ' is-today' : (item.daysLeft === 1 ? ' is-soon' : ''));
      return el('div', { class: 'appt-upcoming-row' }, [
        el('span', { class: badgeCls, text: item.relativeLabel }),
        el('div', { class: 'appt-upcoming-main' }, [
          el('strong', { text: item.shortDate + ' ' + item.timeHM }),
          el('span', { class: 'appt-upcoming-summary', text: item.summary })
        ])
      ]);
    })),
    el('div', { class: 'appt-popup-actions' }, [
      el('button', {
        type: 'button',
        class: 'btn-secondary',
        text: '查看／改期',
        onClick: () => {
          dismissAndClose();
          ctx.switchTab('doctor');
        }
      }),
      closeBtn
    ])
  ]);

  isApptReminderOpen = true;
  const opened = ctx.openDynamicModal({
    title: '📅 覆診／睇醫生提醒',
    content: body,
    focusEl: closeBtn,
    onClose: () => {
      isApptReminderOpen = false;
      persistDismissed();
    }
  });
  if (opened === false) {
    isApptReminderOpen = false;
  }
}

function maybeShowApptReminder(nowMs = Date.now()) {
  if (!rootEl || !ctx || isApptReminderOpen) return false;
  if (ctx.hasOpenModals && ctx.hasOpenModals()) return false;
  if (local.isCheckingSave || local.isSavingDiaper || local.isCompressingPhoto) return false;
  if (isUserTypingInRecordPanel()) return false;
  if ((local.mode === 'more' && local.activeMoreId) || (local.mode === 'diaper' && local.pendingPhotoCompressed)) {
    return false;
  }

  const todayKey = ctx.utils.toLocalDateKey(nowMs);
  const dismissedKeys = loadDismissedApptKeys(todayKey);
  const upcomingAppts = ctx.utils.getUpcomingDoctorAppointments(ctx.getState().records, nowMs, 3)
    .filter((item) => !dismissedKeys.has(makeApptDismissKey(item, todayKey)));

  if (upcomingAppts.length === 0) return false;
  showApptReminderModal(upcomingAppts);
  return true;
}

function handleVisibilityChange() {
  if (document.hidden || !rootEl || !ctx) return;
  maybeShowApptReminder();
}

function render() {
  if (!rootEl || !ctx) return;
  clear(rootEl);

  const { records, timers } = ctx.getState();
  const dash = ctx.utils.computeDashboardSummary(records, timers, Date.now());

  const panel = el('section', { class: 'tab-panel' });

  const modes = [
    ['feed', '食奶'],
    ['sleep', '瞓覺'],
    ['diaper', '換片'],
    ['health', '體溫生長'],
    ['more', '更多']
  ];
  panel.appendChild(el('div', { class: 'mode-bar', role: 'group', 'aria-label': '選擇快記項目類別' },
    modes.map(([mId, lbl]) => el('button', {
      type: 'button',
      class: 'mode-btn',
      'data-mode': mId,
      'aria-pressed': String(local.mode === mId),
      text: lbl,
      onClick: () => {
        local.mode = mId;
        render();
      }
    }))
  ));

  const modeBody = el('div', { class: 'mode-panel' });
  if (local.mode === 'feed') modeBody.appendChild(renderFeedPanel(dash));
  else if (local.mode === 'sleep') modeBody.appendChild(renderSleepPanel());
  else if (secondaryPanels) {
    if (local.mode === 'diaper') modeBody.appendChild(secondaryPanels.renderDiaperPanel());
    else if (local.mode === 'health') modeBody.appendChild(secondaryPanels.renderHealthPanel());
    else modeBody.appendChild(secondaryPanels.renderMorePanel());
  } else {
    modeBody.appendChild(el('div', { class: 'empty-state', text: '正在載入面板…' }));
    loadSecondaryPanels().then(() => render()).catch(() => {});
  }
  panel.appendChild(modeBody);

  const latest = dash.latestRecord;
  const previewText = latest
    ? '最新：' + ctx.utils.formatTimeHM(latest.timestamp) + ' · ' + ctx.utils.formatRecordShortSummary(latest)
    : '未有記錄・按此查看過往清單';

  panel.appendChild(el('button', {
    type: 'button',
    class: 'last-preview-btn',
    'aria-label': '跳去過往清單查看最新記錄',
    onClick: () => ctx.switchTab('history')
  }, [
    el('span', { id: 'last-preview-text', text: previewText }),
    el('span', { 'aria-hidden': 'true', text: '›' })
  ]));

  rootEl.appendChild(panel);
  updateLiveTimersUI(Date.now());
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
    local.submitGuard = ctx.utils.createSubmitGuard();
    resetFeedAmountToDefault();
  },
  mount(container, opts = {}) {
    rootEl = container;
    if (!local.feedAmountDirty) {
      resetFeedAmountToDefault();
    }
    if (opts && opts.mode && ['feed', 'sleep', 'diaper', 'health', 'more'].includes(opts.mode)) {
      local.mode = opts.mode;
    }
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    if (ctx && ctx.utils && ctx.utils.DEFAULT_MILK_EVENT) {
      window.removeEventListener(ctx.utils.DEFAULT_MILK_EVENT, handleDefaultMilkChanged);
      window.addEventListener(ctx.utils.DEFAULT_MILK_EVENT, handleDefaultMilkChanged);
    }
    render();
    maybeShowApptReminder();
    setTimeout(() => { loadSecondaryPanels().catch(() => {}); }, 600);
  },
  unmount() {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (ctx && ctx.utils && ctx.utils.DEFAULT_MILK_EVENT) {
      window.removeEventListener(ctx.utils.DEFAULT_MILK_EVENT, handleDefaultMilkChanged);
    }
    rootEl = null;
  },
  onDataChange(source) {
    if (local.isCheckingSave || local.isSavingDiaper) return;
    if (source === 'sync_merged' && (
      isUserTypingInRecordPanel() ||
      (local.mode === 'more' && local.activeMoreId) ||
      (local.mode === 'diaper' && (local.pendingPhotoCompressed || local.isCompressingPhoto))
    )) {
      refreshPassiveStatusUI();
      return;
    }
    render();
    if (source === 'sync_merged' || source === 'backup_restored') {
      maybeShowApptReminder();
    }
  },
  onTick(nowMs) {
    updateLiveTimersUI(nowMs);
  }
};