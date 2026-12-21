/* ==========================================================================
   BB成長記錄表 v1.5.7 — modules/mod-doctor.js（獨立子分頁：覆診／睇醫生日程）
   由「更多」大堂分頁進入，固定頂部「← 返回更多」與新增按鈕，下方獨立滾動
   ========================================================================== */

let ctx = null;
let rootEl = null;
let savedScrollTop = 0;

function getDoctorScheduleSnapshot() {
  if (!ctx) return { upcoming: [], past: [] };
  const now = Date.now();
  const records = ctx.getState().records || [];
  const upcoming = ctx.utils.getUpcomingDoctorAppointments(records, now, Infinity);
  const past = ctx.utils.getActiveRecords(records)
    .filter((r) => r && r.category === 'more' && r.subType === 'doctor' && Number.isFinite(r.timestamp) && r.timestamp <= now)
    .sort((a, b) => b.timestamp - a.timestamp);
  return { upcoming, past };
}

function render(preserveScroll = true) {
  if (!rootEl || !ctx) return;
  const { el, clearEl, formatTimeHM, captureScrollPos } = ctx.utils;
  if (preserveScroll) savedScrollTop = captureScrollPos(rootEl);
  else savedScrollTop = 0;

  clearEl(rootEl);
  const snap = getDoctorScheduleSnapshot();

  const panel = el('section', { class: 'tab-panel is-fixed-scroll' });
  const fixedTop = el('div', { class: 'panel-fixed-top' });
  const scrollBody = el('div', { class: 'panel-scroll-body' });

  fixedTop.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '← 返回更多',
      onClick: () => ctx.switchTab('more')
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '🩺 覆診／睇醫生日程' }),
      el('span', { text: snap.upcoming.length > 0 ? ('即將有 ' + snap.upcoming.length + ' 個預約') : '管理預約與翻查過往睇醫生紀錄' })
    ]),
    el('button', {
      type: 'button',
      class: 'btn-mini btn-accent',
      text: '＋ 新增',
      onClick: () => ctx.openEditModal({ defaultCategory: 'more', defaultSubType: 'doctor' })
    })
  ]));

  const upcomingCard = el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '📅 即將覆診／預約（' + snap.upcoming.length + '）' })
    ])
  ]);

  if (snap.upcoming.length === 0) {
    upcomingCard.appendChild(el('p', {
      class: 'helper-text',
      text: '目前未有未來覆診預約，可按右上角「＋ 新增」加入。'
    }));
  } else {
    const listWrap = el('div', { class: 'appt-upcoming-list' });
    snap.upcoming.forEach((item) => {
      const badgeCls = 'appt-badge' + (item.daysLeft === 0 ? ' is-today' : (item.daysLeft === 1 ? ' is-soon' : ''));
      listWrap.appendChild(el('div', { class: 'appt-upcoming-row' }, [
        el('span', { class: badgeCls, text: item.relativeLabel }),
        el('div', { class: 'appt-upcoming-main' }, [
          el('strong', { text: item.shortDate + ' ' + item.timeHM }),
          el('span', { class: 'appt-upcoming-summary', text: item.summary })
        ]),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '✏️ 改期',
          onClick: () => ctx.openEditModal({ record: item.record })
        })
      ]));
    });
    upcomingCard.appendChild(listWrap);
  }
  scrollBody.appendChild(upcomingCard);

  const pastCard = el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '📋 過往睇醫生紀錄（' + snap.past.length + '）' })
    ])
  ]);
  if (snap.past.length === 0) {
    pastCard.appendChild(el('p', {
      class: 'helper-text',
      text: '暫無過往睇醫生紀錄。'
    }));
  } else {
    const pastWrap = el('div', { class: 'appt-upcoming-list' });
    snap.past.slice(0, 30).forEach((r) => {
      const d = new Date(r.timestamp);
      const dateStr = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + formatTimeHM(r.timestamp);
      const summary = (r.detailText || r.note || '睇醫生').trim();
      pastWrap.appendChild(el('div', { class: 'appt-upcoming-row' }, [
        el('div', { class: 'appt-upcoming-main' }, [
          el('strong', { text: dateStr }),
          el('span', { class: 'appt-upcoming-summary', text: summary })
        ]),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '✏️ 編輯',
          onClick: () => ctx.openEditModal({ record: r })
        })
      ]));
    });
    pastCard.appendChild(pastWrap);
  }
  scrollBody.appendChild(pastCard);

  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  rootEl.appendChild(panel);
  if (savedScrollTop > 0) scrollBody.scrollTop = savedScrollTop;
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  mount(container) {
    rootEl = container;
    render(false);
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    render(true);
  }
};
