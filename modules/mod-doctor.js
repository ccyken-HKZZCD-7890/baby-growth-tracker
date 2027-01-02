/* ==========================================================================
   BB成長記錄表 v1.5.8a — modules/mod-doctor.js（獨立子分頁：覆診／睇醫生日程＋一頁式覆診報告）
   1. 每個覆診預約獨立「想問醫生嘅問題」清單：支援新增、打剔（已問）、記錄醫生回覆、移除
   2. 「複製未問問題去下次」：只將未打剔問題自動帶去下一次未來覆診（自動去重、重設未打剔）
   3. 「一頁式覆診／健康院報告」：支援最近 3 / 7 / 14 / 30 日切換、一鍵複製 WhatsApp 文字及列印／存 PDF
   ========================================================================== */

import { copyTextSafe } from '../core/shell-ui.js';
import {
  findNextDoctorAppointment,
  buildCopiedUncheckedQuestions,
  buildDoctorReportData,
  formatDoctorReportText
} from '../core/utils-doctor.js';

let ctx = null;
let rootEl = null;
let savedScrollTop = 0;

const local = {
  view: 'schedule', // 'schedule' | 'report'
  expandedIds: new Set(),
  autoExpandedOnce: false,
  draftByRecordId: new Map(),
  reportDays: 7,
  reportAppointmentId: ''
};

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

function getFreshDoctorRecord(recordId) {
  if (!ctx || !recordId) return null;
  const records = ctx.getState().records || [];
  return ctx.utils.getActiveRecords(records).find((r) => r && r.id === recordId && r.category === 'more' && r.subType === 'doctor') || null;
}

async function persistDoctorQuestions(recordId, nextQuestions, toastMsg = '') {
  if (!ctx || !recordId) return null;
  const fresh = getFreshDoctorRecord(recordId);
  if (!fresh) return null;
  const cleanQuestions = ctx.utils.normalizeDoctorQuestions(nextQuestions);
  const now = Date.now();
  const saved = await ctx.saveRecord({
    ...fresh,
    doctorQuestions: cleanQuestions,
    updatedAt: Math.max(now, (Number(fresh.updatedAt) || 0) + 1)
  }, toastMsg, { immediate: false });
  return saved;
}

function openEditQuestionReplyModal(recordId, qItem) {
  if (!ctx || !qItem) return;
  const { el, sanitizeText, LIMITS } = ctx.utils;
  const qMax = (LIMITS && LIMITS.maxDoctorQuestionLen) || 120;
  const aMax = (LIMITS && LIMITS.maxDoctorAnswerLen) || 300;
  let qVal = qItem.question || '';
  let aVal = qItem.answer || '';
  let checkedVal = Boolean(qItem.checked);

  const qCountEl = el('span', { class: 'field-hint', text: Array.from(qVal).length + ' / ' + qMax + ' 字' });
  const aCountEl = el('span', { class: 'field-hint', text: Array.from(aVal).length + ' / ' + aMax + ' 字' });
  const errEl = el('p', { class: 'field-error', role: 'alert', hidden: true });

  const qInput = el('input', {
    id: 'doc-q-edit-input',
    type: 'text',
    maxlength: String(qMax),
    value: qVal,
    placeholder: '輸入想問醫生嘅問題',
    onInput: (e) => {
      qVal = e.target.value;
      qCountEl.textContent = Array.from(qVal).length + ' / ' + qMax + ' 字';
      errEl.hidden = true;
    }
  });

  const aInput = el('textarea', {
    id: 'doc-q-answer-input',
    rows: '4',
    maxlength: String(aMax),
    value: aVal,
    placeholder: '記錄醫生建議、處方、覆診注意或跟進事項…',
    onInput: (e) => {
      aVal = e.target.value;
      aCountEl.textContent = Array.from(aVal).length + ' / ' + aMax + ' 字';
    }
  });

  const checkedBox = el('input', {
    id: 'doc-q-checked-input',
    type: 'checkbox',
    checked: checkedVal,
    onChange: (e) => { checkedVal = Boolean(e.target.checked); }
  });

  const persistEdit = async (overrideAnswer = undefined) => {
    const cleanQ = sanitizeText(qVal, qMax);
    if (!cleanQ) {
      errEl.textContent = '問題內容不可留空';
      errEl.hidden = false;
      qInput.focus();
      return;
    }
    const cleanA = sanitizeText(overrideAnswer !== undefined ? overrideAnswer : aVal, aMax);
    const fresh = getFreshDoctorRecord(recordId);
    if (!fresh) {
      ctx.closeDynamicModal();
      return;
    }
    const list = ctx.utils.normalizeDoctorQuestions(fresh.doctorQuestions);
    const now = Date.now();
    // Auto-check question when user records a doctor's reply for the first time
    const nextChecked = overrideAnswer === ''
      ? checkedVal
      : (cleanA && !qItem.answer ? true : checkedVal);
    const nextList = list.map((item) => (
      item.id === qItem.id
        ? { ...item, question: cleanQ, answer: cleanA, checked: nextChecked, updatedAt: now }
        : item
    ));
    ctx.closeDynamicModal();
    await persistDoctorQuestions(recordId, nextList, cleanA ? '🩺 已儲存醫生回覆' : '✅ 已更新提問');
    render(true);
  };

  const footerBtns = [
    el('button', {
      type: 'button',
      class: 'btn-secondary',
      text: '取消',
      onClick: () => ctx.closeDynamicModal()
    })
  ];
  if (qItem.answer) {
    footerBtns.push(el('button', {
      type: 'button',
      class: 'btn-secondary',
      text: '清除回覆',
      onClick: () => persistEdit('')
    }));
  }
  footerBtns.push(el('button', {
    type: 'submit',
    class: 'btn-primary',
    text: '儲存'
  }));

  const form = el('form', {
    class: 'more-form',
    novalidate: 'novalidate',
    onSubmit: async (e) => {
      e.preventDefault();
      await persistEdit();
    }
  }, [
    el('div', { class: 'form-field' }, [
      el('div', { class: 'amount-header' }, [
        el('label', { for: 'doc-q-edit-input', text: '想問醫生嘅問題' }),
        qCountEl
      ]),
      qInput
    ]),
    el('div', { class: 'form-field' }, [
      el('div', { class: 'amount-header' }, [
        el('label', { for: 'doc-q-answer-input', text: '🩺 醫生回覆／跟進記錄（選填）' }),
        aCountEl
      ]),
      aInput
    ]),
    el('label', { class: 'role-toggle-row' }, [
      el('span', { class: 'role-toggle-label', text: '標記為「✓ 已問」' }),
      checkedBox
    ]),
    errEl,
    el('div', { class: 'modal-footer' }, footerBtns)
  ]);

  ctx.openDynamicModal({
    title: '✏️ 編輯提問與醫生回覆',
    content: form,
    focusEl: qItem.checked ? aInput : qInput
  });
}

async function copyUncheckedToNextAppointment(sourceRec) {
  if (!ctx || !sourceRec) return;
  const freshSource = getFreshDoctorRecord(sourceRec.id) || sourceRec;
  const srcQuestions = ctx.utils.normalizeDoctorQuestions(freshSource.doctorQuestions);
  const uncheckedCount = srcQuestions.filter((q) => !q.checked).length;
  if (uncheckedCount === 0) {
    ctx.toast('今次預約已無未打剔嘅問題');
    return;
  }

  const allRecords = ctx.getState().records || [];
  const nextAppt = findNextDoctorAppointment(allRecords, freshSource, Date.now());
  if (!nextAppt) {
    const yes = await ctx.openConfirmModal({
      title: '尚未建立下一次覆診預約',
      desc: '目前未有比今次更新嘅未來覆診預約。要立即新增下一次預約，再複製呢 ' + uncheckedCount + ' 條未問問題嗎？',
      okText: '立即新增預約',
      cancelText: '遲啲先'
    });
    if (yes) {
      ctx.openEditModal({ defaultCategory: 'more', defaultSubType: 'doctor' });
    }
    return;
  }

  const res = buildCopiedUncheckedQuestions(srcQuestions, nextAppt.doctorQuestions, Date.now());
  if (res.copiedCount === 0) {
    ctx.toast('下次覆診已有齊全部未問問題，無需重複複製');
    return;
  }

  const d = new Date(nextAppt.timestamp);
  const nextDateShort = (d.getMonth() + 1) + '月' + d.getDate() + '日';
  const dupNote = res.skippedDupCount > 0 ? ('（略過 ' + res.skippedDupCount + ' 條重複）') : '';
  await persistDoctorQuestions(
    nextAppt.id,
    res.nextQuestions,
    '📋 已複製 ' + res.copiedCount + ' 條未問問題至 ' + nextDateShort + ' 覆診' + dupNote
  );
  local.expandedIds.add(nextAppt.id);
  render(true);
}

function buildQuestionsDrawer(rec) {
  const { el, sanitizeText, generateId, LIMITS } = ctx.utils;
  const qMax = (LIMITS && LIMITS.maxDoctorQuestionLen) || 120;
  const cap = (LIMITS && LIMITS.maxDoctorQuestions) || 30;
  const questions = ctx.utils.normalizeDoctorQuestions(rec.doctorQuestions);
  const uncheckedCount = questions.filter((q) => !q.checked).length;

  const listWrap = el('div', { class: 'doc-q-list' });
  if (questions.length === 0) {
    listWrap.appendChild(el('p', {
      class: 'helper-text',
      text: '仲未加入提問。見醫生前可以喺下面隨手記低，問完即場打剔同填醫生回覆。'
    }));
  } else {
    questions.forEach((qItem) => {
      const toggleChecked = async () => {
        const fresh = getFreshDoctorRecord(rec.id) || rec;
        const curList = ctx.utils.normalizeDoctorQuestions(fresh.doctorQuestions);
        const now = Date.now();
        const nextList = curList.map((x) => (
          x.id === qItem.id ? { ...x, checked: !x.checked, updatedAt: now } : x
        ));
        await persistDoctorQuestions(rec.id, nextList);
        render(true);
      };

      listWrap.appendChild(el('div', { class: 'doc-q-row' + (qItem.checked ? ' is-done' : '') }, [
        el('div', {
          class: 'doc-q-left bag-item-clickable',
          onClick: toggleChecked
        }, [
          el('button', {
            type: 'button',
            class: 'growth-check-btn',
            'aria-label': (qItem.checked ? '取消已問：' : '標記已問：') + qItem.question,
            text: qItem.checked ? '✓' : '',
            onClick: (e) => {
              e.stopPropagation();
              toggleChecked();
            }
          }),
          el('div', { class: 'doc-q-info' }, [
            el('span', {
              class: 'doc-q-title' + (qItem.checked ? ' is-checked-title' : ''),
              text: qItem.question
            }),
            qItem.answer
              ? el('span', { class: 'doc-q-answer', text: '🩺 醫生回覆：' + qItem.answer })
              : null
          ])
        ]),
        el('div', { class: 'growth-item-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn-row-action',
            'aria-label': '編輯問題或記錄醫生回覆：' + qItem.question,
            text: '編輯／回覆',
            onClick: () => openEditQuestionReplyModal(rec.id, qItem)
          }),
          el('button', {
            type: 'button',
            class: 'btn-row-action btn-row-delete',
            'aria-label': '移除問題：' + qItem.question,
            text: '移除',
            onClick: async () => {
              const fresh = getFreshDoctorRecord(rec.id) || rec;
              const curList = ctx.utils.normalizeDoctorQuestions(fresh.doctorQuestions);
              const nextList = curList.filter((x) => x.id !== qItem.id);
              await persistDoctorQuestions(rec.id, nextList, '已移除該條提問');
              render(true);
            }
          })
        ])
      ]));
    });
  }

  const draftVal = local.draftByRecordId.get(rec.id) || '';
  const addInput = el('input', {
    class: 'doc-q-add-input',
    'data-rec-id': rec.id,
    type: 'text',
    maxlength: String(qMax),
    autocomplete: 'off',
    placeholder: '新增想問醫生嘅問題（例：夜晚鼻塞、轉奶粉…）',
    value: draftVal,
    onInput: (e) => { local.draftByRecordId.set(rec.id, e.target.value); }
  });

  const addForm = el('form', {
    class: 'hist-search-row doc-q-add-form',
    onSubmit: async (e) => {
      e.preventDefault();
      const raw = local.draftByRecordId.get(rec.id) || '';
      const cleanQ = sanitizeText(raw, qMax);
      if (!cleanQ) {
        ctx.toast('請先輸入想問醫生嘅問題');
        addInput.focus();
        return;
      }
      const fresh = getFreshDoctorRecord(rec.id) || rec;
      const curList = ctx.utils.normalizeDoctorQuestions(fresh.doctorQuestions);
      if (curList.length >= cap) {
        ctx.toast('每次覆診最多記錄 ' + cap + ' 條問題');
        return;
      }
      const now = Date.now();
      const nextList = curList.concat([{
        id: generateId('dq'),
        question: cleanQ,
        checked: false,
        answer: '',
        createdAt: now,
        updatedAt: now
      }]);
      local.draftByRecordId.set(rec.id, '');
      await persistDoctorQuestions(rec.id, nextList, '❓ 已加入提問');
      render(true);
    }
  }, [
    addInput,
    el('button', {
      type: 'submit',
      class: 'btn-mini btn-accent',
      text: '＋ 新增'
    })
  ]);

  const footerRow = uncheckedCount > 0
    ? el('div', { class: 'doc-q-footer' }, [
        el('span', { class: 'field-hint', text: '尚有 ' + uncheckedCount + ' 條未問' }),
        el('button', {
          type: 'button',
          class: 'btn-mini',
          text: '📋 複製未問問題去下次 (' + uncheckedCount + ')',
          onClick: () => copyUncheckedToNextAppointment(rec)
        })
      ])
    : null;

  return el('div', { class: 'doc-q-drawer' }, [listWrap, addForm, footerRow]);
}

function buildAppointmentCard(rec, { isUpcoming, badgeCls = '', relativeLabel = '', dateText, summary }) {
  const { el } = ctx.utils;
  const questions = ctx.utils.normalizeDoctorQuestions(rec.doctorQuestions);
  const totalQ = questions.length;
  const uncheckedQ = questions.filter((q) => !q.checked).length;
  const isExpanded = local.expandedIds.has(rec.id);

  let qBtnLabel = '❓ 加問題';
  if (totalQ > 0) {
    qBtnLabel = uncheckedQ > 0
      ? ('❓ 問題（未問 ' + uncheckedQ + '/' + totalQ + '）')
      : ('✅ 問題（全部 ' + totalQ + ' 已問）');
  }

  return el('div', { class: 'doc-appt-card' }, [
    el('div', { class: 'doc-appt-head' }, [
      isUpcoming ? el('span', { class: badgeCls, text: relativeLabel }) : null,
      el('div', { class: 'appt-upcoming-main' }, [
        el('strong', { text: dateText }),
        el('span', { class: 'appt-upcoming-summary', text: summary })
      ]),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: isUpcoming ? '✏️ 改期' : '✏️ 編輯',
        onClick: () => ctx.openEditModal({ record: rec })
      })
    ]),
    el('div', { class: 'doc-appt-subbar' }, [
      el('button', {
        type: 'button',
        class: 'btn-mini doc-q-toggle-btn' + (isExpanded ? ' is-open' : ''),
        'aria-expanded': String(isExpanded),
        text: qBtnLabel + (isExpanded ? ' ▴' : ' ▾'),
        onClick: () => {
          if (local.expandedIds.has(rec.id)) local.expandedIds.delete(rec.id);
          else local.expandedIds.add(rec.id);
          render(true);
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '📄 覆診報告',
        onClick: () => {
          local.reportAppointmentId = rec.id;
          local.view = 'report';
          render(false);
        }
      })
    ]),
    isExpanded ? buildQuestionsDrawer(rec) : null
  ]);
}

function renderScheduleView(snap) {
  const { el, formatTimeHM } = ctx.utils;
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
      el('span', { text: snap.upcoming.length > 0 ? ('即將有 ' + snap.upcoming.length + ' 個預約') : '管理預約、提問清單與覆診報告' })
    ]),
    el('button', {
      type: 'button',
      class: 'btn-mini btn-accent',
      text: '＋ 新增',
      onClick: () => ctx.openEditModal({ defaultCategory: 'more', defaultSubType: 'doctor' })
    })
  ]));

  scrollBody.appendChild(el('button', {
    type: 'button',
    class: 'hub-card doc-report-banner-btn',
    'aria-label': '開啟一頁式覆診／健康院報告',
    onClick: () => {
      if (!local.reportAppointmentId) {
        if (snap.upcoming.length > 0) local.reportAppointmentId = snap.upcoming[0].record.id;
        else if (snap.past.length > 0) local.reportAppointmentId = snap.past[0].id;
      }
      local.view = 'report';
      render(false);
    }
  }, [
    el('div', { class: 'hub-card-left' }, [
      el('span', { class: 'hub-card-emoji', 'aria-hidden': 'true', text: '📄' }),
      el('div', { class: 'hub-card-text' }, [
        el('strong', { text: '一頁式覆診／健康院報告' }),
        el('small', { text: '自動整合近 3/7/14/30 日奶量、睡眠、發燒、WHO 曲線及提問 · 可複製或存 PDF' })
      ])
    ]),
    el('span', { class: 'hub-card-arrow', 'aria-hidden': 'true', text: '›' })
  ]));

  const upcomingCard = el('div', { class: 'card-block' }, [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'field-label', text: '📅 即將覆診／預約（' + snap.upcoming.length + '）' })
    ])
  ]);

  if (snap.upcoming.length === 0) {
    upcomingCard.appendChild(el('p', {
      class: 'helper-text',
      text: '目前未有未來覆診預約，可按右上角「＋ 新增」加入；或直接按上面「📄 一頁式覆診報告」匯出近 7 日數據。'
    }));
  } else {
    const listWrap = el('div', { class: 'doc-appt-list' });
    snap.upcoming.forEach((item) => {
      const badgeCls = 'appt-badge' + (item.daysLeft === 0 ? ' is-today' : (item.daysLeft === 1 ? ' is-soon' : ''));
      listWrap.appendChild(buildAppointmentCard(item.record, {
        isUpcoming: true,
        badgeCls,
        relativeLabel: item.relativeLabel,
        dateText: item.shortDate + ' ' + item.timeHM,
        summary: item.summary
      }));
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
    const pastWrap = el('div', { class: 'doc-appt-list' });
    snap.past.slice(0, 30).forEach((r) => {
      const d = new Date(r.timestamp);
      const dateStr = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + formatTimeHM(r.timestamp);
      const summary = (r.detailText || r.note || '睇醫生').trim();
      pastWrap.appendChild(buildAppointmentCard(r, {
        isUpcoming: false,
        dateText: dateStr,
        summary
      }));
    });
    pastCard.appendChild(pastWrap);
  }
  scrollBody.appendChild(pastCard);

  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  return { panel, scrollBody };
}

function renderReportView(snap) {
  const { el, formatTimeHM } = ctx.utils;
  const st = ctx.getState();
  const allAppts = snap.upcoming.map((u) => u.record).concat(snap.past.slice(0, 20));
  let selectedAppt = local.reportAppointmentId
    ? allAppts.find((r) => r && r.id === local.reportAppointmentId) || null
    : null;
  if (local.reportAppointmentId && !selectedAppt) {
    local.reportAppointmentId = '';
  }

  const report = buildDoctorReportData({
    records: st.records || [],
    growth: st.growth || [],
    babyProfile: st.babyProfile || null,
    days: local.reportDays,
    appointmentRecord: selectedAppt,
    nowMs: Date.now()
  });

  const panel = el('section', { class: 'tab-panel is-fixed-scroll doc-report-panel' });
  const fixedTop = el('div', { class: 'panel-fixed-top doc-screen-only' });
  const scrollBody = el('div', { class: 'panel-scroll-body' });

  fixedTop.appendChild(el('div', { class: 'growth-top-bar' }, [
    el('button', {
      type: 'button',
      class: 'btn-mini',
      text: '← 返回日程',
      onClick: () => {
        local.view = 'schedule';
        render(false);
      }
    }),
    el('div', { class: 'growth-top-title' }, [
      el('strong', { text: '📄 一頁式覆診報告' }),
      el('span', { text: '最近 ' + report.rangeDays + ' 日 · 複製文字或存 PDF' })
    ])
  ]));

  // Range pills + appointment selector + export buttons (screen only)
  const rangeRow = el('div', { class: 'doc-report-controls' }, [
    el('div', { class: 'dp-chip-row', role: 'group', 'aria-label': '選擇覆診報告日數範圍' },
      [3, 7, 14, 30].map((d) => el('button', {
        type: 'button',
        class: 'milk-chip',
        'aria-pressed': String(local.reportDays === d),
        text: '最近 ' + d + ' 日',
        onClick: () => {
          if (local.reportDays === d) return;
          local.reportDays = d;
          render(false);
        }
      }))
    ),
    allAppts.length > 0
      ? el('select', {
          class: 'doc-report-appt-select',
          'aria-label': '選擇附帶問題清單嘅覆診預約',
          onChange: (e) => {
            local.reportAppointmentId = e.target.value || '';
            render(false);
          }
        }, [
          el('option', {
            value: '',
            selected: !local.reportAppointmentId,
            text: '不附帶特定預約提問'
          })
        ].concat(allAppts.map((r) => {
          const d = new Date(r.timestamp);
          const qCnt = ctx.utils.normalizeDoctorQuestions(r.doctorQuestions).length;
          const lbl = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + formatTimeHM(r.timestamp) +
            ' · ' + ((r.detailText || r.note || '覆診').trim().slice(0, 18)) +
            (qCnt > 0 ? ('（' + qCnt + '題）') : '');
          return el('option', {
            value: r.id,
            selected: local.reportAppointmentId === r.id,
            text: lbl
          });
        })))
      : null,
    el('div', { class: 'share-btn-grid' }, [
      el('button', {
        type: 'button',
        class: 'btn-mini btn-accent',
        text: '📋 一鍵複製文字',
        onClick: async () => {
          const text = formatDoctorReportText(report);
          const ok = await copyTextSafe(text);
          ctx.toast(ok ? '📋 已複製覆診報告文字，可直接貼去 WhatsApp！' : '複製失敗，請重試');
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn-mini',
        text: '🖨️ 列印／存 PDF',
        onClick: () => {
          if (typeof window !== 'undefined' && typeof window.print === 'function') {
            window.print();
          } else {
            ctx.toast('此瀏覽器不支援直接列印，建議改用「📋 一鍵複製文字」');
          }
        }
      })
    ])
  ]);
  fixedTop.appendChild(rangeRow);

  // Printable 1-page consultation report sheet
  const sheet = el('article', { class: 'card-block doc-report-sheet' });

  // Report Header
  sheet.appendChild(el('header', { class: 'doc-report-head' }, [
    el('div', { class: 'doc-report-head-top' }, [
      el('strong', { class: 'doc-report-title', text: '🩺 BB 覆診／健康院摘要報告' }),
      el('span', { class: 'chart-badge badge-milk', text: '最近 ' + report.rangeDays + ' 日' })
    ]),
    el('div', { class: 'doc-report-meta' }, [
      el('span', { text: '📅 期間：' + report.rangeLabel }),
      el('span', {
        text: '👶 ' + report.baby.sexLabel + (report.baby.birthDate ? (' · 出生 ' + report.baby.birthDate + ' · ' + report.baby.age.label) : ' · 未設定出生日期')
      }),
      report.appointment
        ? el('span', {
            class: 'doc-report-appt-line',
            text: '🏥 預約：' + report.appointment.dateLabel + ' ' + report.appointment.timeHM + '｜' + report.appointment.summary
          })
        : null
    ])
  ]));

  // 4-Box KPI Grid (Milk / Sleep / Diaper / Temp+Med)
  const kpiGrid = el('div', { class: 'doc-report-kpi-grid' });

  // 1. Milk box
  const milkLines = [];
  if (report.milk.daysWithData > 0) {
    milkLines.push(el('strong', { class: 'doc-kpi-big', text: report.milk.avgDailyMl + ' ml / 日' }));
    milkLines.push(el('span', {
      class: 'doc-kpi-sub',
      text: '日均 ' + report.milk.avgFeedsPerDay + ' 餐（期內 ' + report.milk.totalFeeds + ' 餐' +
        (report.milk.totalDirectFeeds > 0 ? (' · 親餵 ' + report.milk.totalDirectFeeds + ' 次') : '') + '）'
    }));
  } else {
    milkLines.push(el('span', { class: 'doc-kpi-empty', text: '期內暫無食奶記錄' }));
  }
  if (report.milk.ref && report.milk.ref.weightKg) {
    milkLines.push(el('small', {
      class: 'doc-kpi-ref',
      text: '體重參考 (' + report.milk.ref.weightKg + 'kg)：' + report.milk.ref.weightLowMl + '–' + report.milk.ref.weightHighMl + ' ml/日'
    }));
  }
  if (report.milk.ref && report.milk.ref.dhRangeText) {
    milkLines.push(el('small', {
      class: 'doc-kpi-ref',
      text: '衞生署：' + report.milk.ref.dhRangeText
    }));
  }
  kpiGrid.appendChild(el('div', { class: 'doc-kpi-card' }, [
    el('span', { class: 'doc-kpi-label', text: '🍼 食奶統計' }),
    ...milkLines
  ]));

  // 2. Sleep box
  kpiGrid.appendChild(el('div', { class: 'doc-kpi-card' }, [
    el('span', { class: 'doc-kpi-label', text: '🌙 睡眠統計' }),
    report.sleep.daysWithData > 0
      ? el('strong', { class: 'doc-kpi-big', text: report.sleep.avgTotalHrs + ' 小時 / 日' })
      : el('span', { class: 'doc-kpi-empty', text: '期內暫無睡眠記錄' }),
    report.sleep.daysWithData > 0
      ? el('span', { class: 'doc-kpi-sub', text: '夜睡 ' + report.sleep.avgNightHrs + 'h · 日間小睡 ' + report.sleep.avgDayHrs + 'h（共 ' + report.sleep.daysWithData + ' 日）' })
      : null
  ]));

  // 3. Diaper box
  const poopNodes = report.diaper.poopColorSummary.length > 0
    ? el('div', { class: 'doc-tag-wrap' }, report.diaper.poopColorSummary.map((p) => el('span', {
        class: 'doc-mini-tag' + (p.isAbnormal ? ' is-warn' : ''),
        text: p.label + ' ' + p.count
      })))
    : null;
  kpiGrid.appendChild(el('div', { class: 'doc-kpi-card' }, [
    el('span', { class: 'doc-kpi-label', text: '🧷 大小便統計' }),
    report.diaper.daysWithData > 0
      ? el('strong', { class: 'doc-kpi-big', text: report.diaper.avgWetPerDay + ' 尿 · ' + report.diaper.avgDirtyPerDay + ' 屎 / 日' })
      : el('span', { class: 'doc-kpi-empty', text: '期內暫無換片記錄' }),
    report.diaper.daysWithData > 0
      ? el('span', { class: 'doc-kpi-sub', text: '期內合共 ' + report.diaper.totalWet + ' 濕片 · ' + report.diaper.totalDirty + ' 次大便' })
      : null,
    poopNodes
  ]));

  // 4. Temp & fever box
  const tempChildren = [el('span', { class: 'doc-kpi-label', text: '🌡️ 體溫與發燒' })];
  if (report.health.tempCount > 0) {
    tempChildren.push(el('strong', {
      class: 'doc-kpi-big' + (report.health.feverCount > 0 ? ' is-danger' : ''),
      text: '最高 ' + report.health.maxTempC.toFixed(1) + '°C'
    }));
    tempChildren.push(el('span', {
      class: 'doc-kpi-sub',
      text: '量度 ' + report.health.tempCount + ' 次' + (report.health.feverCount > 0 ? (' · ⚠️ ≥37.5°C 共 ' + report.health.feverCount + ' 次') : ' · 全部正常')
    }));
    if (report.health.feverEvents.length > 0) {
      tempChildren.push(el('ul', { class: 'doc-compact-list' }, report.health.feverEvents.map((ev) => el('li', {
        text: ev.dateKey.slice(5) + ' ' + ev.timeHM + ' ' + ev.tempC.toFixed(1) + '°C' + (ev.note ? '（' + ev.note + '）' : '')
      }))));
    }
  } else {
    tempChildren.push(el('span', { class: 'doc-kpi-empty', text: '期內無量度體溫記錄' }));
  }
  kpiGrid.appendChild(el('div', { class: 'doc-kpi-card' }, tempChildren));

  sheet.appendChild(kpiGrid);

  // Meds section (only if med records exist in range)
  if (report.health.medEvents.length > 0) {
    sheet.appendChild(el('section', { class: 'doc-report-sec' }, [
      el('strong', { class: 'doc-report-sec-title', text: '💊 期內食藥／補充品紀錄' }),
      el('ul', { class: 'doc-compact-list' }, report.health.medEvents.map((m) => el('li', {
        text: m.dateKey.slice(5) + ' ' + m.timeHM + ' · ' + ([m.detailText, m.note].filter(Boolean).join(' — ') || '食藥／補充品')
      })))
    ]));
  }

  // Growth Latest Metrics (WHO)
  const gl = report.health.growthLatest;
  const growthItems = [
    { label: '體重', unit: 'kg', data: gl.weightKg },
    { label: '身高', unit: 'cm', data: gl.heightCm },
    { label: '頭圍', unit: 'cm', data: gl.headCm }
  ].filter((x) => x.data);

  sheet.appendChild(el('section', { class: 'doc-report-sec' }, [
    el('strong', { class: 'doc-report-sec-title', text: '📏 最新生長指標（WHO 參考）' }),
    growthItems.length > 0
      ? el('div', { class: 'doc-growth-row' }, growthItems.map((g) => el('div', { class: 'doc-growth-pill' }, [
          el('strong', { text: g.label + ' ' + g.data.value + ' ' + g.unit }),
          el('small', { text: g.data.dateKey + (g.data.ageAtMeasure ? (' · ' + g.data.ageAtMeasure) : '') }),
          g.data.band && g.data.band.zoneLabel
            ? el('small', { class: 'doc-kpi-ref', text: g.data.band.zoneLabel })
            : null
        ])))
      : el('p', { class: 'helper-text', text: '暫未有體重／身高／頭圍記錄。' })
  ]));

  // Vaccines (if any completed or scheduled)
  if (report.vaccines.recentDone.length > 0 || report.vaccines.upcoming.length > 0) {
    const vacNodes = [];
    if (report.vaccines.recentDone.length > 0) {
      vacNodes.push(el('p', {
        class: 'doc-report-line',
        text: '• 近期已打：' + report.vaccines.recentDone.map((v) => v.title + (v.date ? ' (' + v.date + ')' : '')).join('、')
      }));
    }
    if (report.vaccines.upcoming.length > 0) {
      vacNodes.push(el('p', {
        class: 'doc-report-line',
        text: '• 已約待打：' + report.vaccines.upcoming.map((v) => v.title + ' (' + v.date + ')').join('、')
      }));
    }
    sheet.appendChild(el('section', { class: 'doc-report-sec' }, [
      el('strong', { class: 'doc-report-sec-title', text: '💉 疫苗紀錄' }),
      ...vacNodes
    ]));
  }

  // Doctor Questions & Answers section
  const qSecChildren = [
    el('div', { class: 'amount-header' }, [
      el('strong', { class: 'doc-report-sec-title', text: '❓ 想問醫生嘅問題（' + report.questions.length + ' 題）' }),
      selectedAppt
        ? el('button', {
            type: 'button',
            class: 'btn-mini doc-screen-only',
            text: '✏️ 管理問題／填回覆',
            onClick: () => {
              local.expandedIds.add(selectedAppt.id);
              local.view = 'schedule';
              render(false);
            }
          })
        : null
    ])
  ];

  if (report.questions.length === 0) {
    qSecChildren.push(el('p', {
      class: 'helper-text',
      text: selectedAppt
        ? '此覆診預約暫未加入提問，可按右邊「✏️ 管理問題／填回覆」新增。'
        : '暫未選擇覆診預約或未有提問。'
    }));
  } else {
    qSecChildren.push(el('ol', { class: 'doc-report-q-list' }, report.questions.map((q) => el('li', {
      class: 'doc-report-q-item' + (q.checked ? ' is-done' : '')
    }, [
      el('div', { class: 'doc-report-q-line' }, [
        el('span', { class: 'doc-report-q-status', text: q.checked ? '[✓ 已問]' : '[未問]' }),
        el('span', { text: q.question })
      ]),
      q.answer
        ? el('div', { class: 'doc-q-answer', text: '🩺 醫生回覆：' + q.answer })
        : null
    ]))));
  }
  sheet.appendChild(el('section', { class: 'doc-report-sec' }, qSecChildren));

  scrollBody.appendChild(sheet);
  panel.appendChild(fixedTop);
  panel.appendChild(scrollBody);
  return { panel, scrollBody };
}

function render(preserveScroll = true) {
  if (!rootEl || !ctx) return;
  const { clearEl, captureScrollPos } = ctx.utils;
  if (preserveScroll) savedScrollTop = captureScrollPos(rootEl);
  else savedScrollTop = 0;

  clearEl(rootEl);
  const snap = getDoctorScheduleSnapshot();

  // Auto-expand nearest upcoming appointment on first mount so questions are immediately visible
  if (!local.autoExpandedOnce && snap.upcoming.length > 0) {
    local.expandedIds.add(snap.upcoming[0].record.id);
    local.autoExpandedOnce = true;
  }

  const built = local.view === 'report' ? renderReportView(snap) : renderScheduleView(snap);
  rootEl.appendChild(built.panel);
  if (savedScrollTop > 0 && built.scrollBody) {
    built.scrollBody.scrollTop = savedScrollTop;
  }
}

export default {
  init(sharedCtx) {
    ctx = sharedCtx;
  },
  mount(container, opts = {}) {
    rootEl = container;
    if (opts && opts.view === 'report') {
      local.view = 'report';
      if (opts.appointmentId) local.reportAppointmentId = opts.appointmentId;
    } else {
      local.view = 'schedule';
    }
    render(false);
  },
  unmount() {
    rootEl = null;
  },
  onDataChange() {
    const ae = document.activeElement;
    if (ae && ae.classList && ae.classList.contains('doc-q-add-input')) return;
    render(true);
  }
};
