/* ==========================================================================
   BB成長記錄表 v1.5.3 — modules/mod-diaper-stock.js（尿片存貨倉子模組）
   由 modules/mod-diaper.js 拆出：買入加倉彈窗、現存片數調整、換片自動扣數管理
   ========================================================================== */

export function createDiaperStockController({ getCtx, local, el, clear, render }) {
  function isReadOnly() {
    const ctx = getCtx();
    return Boolean(ctx && typeof ctx.getPermissions === 'function' && ctx.getPermissions().diaperReadOnly);
  }

  function openBuyFromPriceModal(priceItem) {
    if (isReadOnly()) return;
    const ctx = getCtx();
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
    if (isReadOnly()) return;
    const ctx = getCtx();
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
    if (isReadOnly()) return;
    const ctx = getCtx();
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
    if (isReadOnly()) return;
    const ctx = getCtx();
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

  function buildStockWarehouseSection(tracker, records, precomputedSnap = null) {
    const ctx = getCtx();
    const readOnly = isReadOnly();
    const now = Date.now();
    const snap = precomputedSnap || ctx.utils.computeDiaperStockStatus(tracker, records, now);
    const active = snap.activeItem;

    const burnDesc = snap.burnRate.isEstimatedDefault
      ? '暫未有近 7 日換片記錄，先按每日 7 片估算'
      : ('按近 7 日實際平均每日換 ' + snap.burnRate.dailyRate + ' 片計算');

    const buildSizeBreakdownBox = () => {
      const rows = [];
      if (active) {
        const activeRowChildren = [
          el('span', { class: 'dp-size-summary-label', text: '使用中：' }),
          el('span', { class: 'dp-tag dp-tag-best', text: active.size + '碼 ' + snap.activeSizePieces + ' 片' })
        ];
        if (snap.activeSizePieces > active.remainingPieces) {
          activeRowChildren.push(el('span', {
            class: 'field-hint',
            text: '同碼合共' + (snap.activeSizeDaysLeft !== null ? (' · 約夠 ' + Math.floor(snap.activeSizeDaysLeft) + ' 日') : '')
          }));
        }
        rows.push(el('div', { class: 'dp-size-summary-row' }, activeRowChildren));
      }
      rows.push(el('div', { class: 'dp-size-summary-row' }, [
        el('span', { class: 'dp-size-summary-label', text: '未用存貨：' }),
        snap.unusedBySize.length > 0
          ? el('div', { class: 'dp-size-summary-chips' },
              snap.unusedBySize.map((row) => el('span', {
                class: 'dp-tag dp-tag-size',
                text: row.size + '碼 ' + row.pieces + ' 片'
              }))
            )
          : el('span', { class: 'field-hint', text: '暫無其他尺碼存貨' })
      ]));
      return el('div', { class: 'dp-size-breakdown' }, rows);
    };

    let headlineNode;
    if (active) {
      const packBreakdown = '約 ' + active.fullPacks + ' 包 + ' + active.loosePieces + ' 散片（每包 ' + active.piecesPerPack + ' 片）';
      const dayEstimateText = active.daysLeft !== null
        ? ('預計夠用約 ' + active.daysLeft + ' 日' + (active.runOutDateKey ? ' · 約用到 ' + ctx.utils.formatDateChineseWithWeekday(active.runOutDateKey) : ''))
        : '';
      const stockedSizesCount = snap.bySize.filter((r) => r.totalPieces > 0).length || snap.bySize.length;

      headlineNode = el('div', {
        class: 'dp-stock-hero' + (active.isLowStock ? ' is-low' : '')
      }, [
        el('div', { class: 'dp-stock-hero-top' }, [
          el('span', {
            class: 'dp-tag ' + (active.isLowStock ? 'dp-tag-warn' : 'dp-tag-best'),
            text: active.isLowStock ? '⚠️ 存貨少過 ' + active.lowStockDays + ' 日，記得趁特價補貨！' : '✅ 現正使用中'
          }),
          el('span', { class: 'field-hint', text: '共 ' + stockedSizesCount + ' 個尺碼 · ' + snap.items.length + ' 款' })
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
        buildSizeBreakdownBox(),
        el('p', { class: 'helper-text', text: '📊 ' + burnDesc })
      ]);
    } else {
      headlineNode = el('div', { class: 'dp-stock-hero is-empty' }, [
        el('strong', { text: '📦 尚未設定「現正使用中」嘅尿片存貨' }),
        el('p', {
          class: 'helper-text',
          text: readOnly
            ? '暫未設定「現正使用中」嘅尿片存貨，請由管理員設定。'
            : (snap.items.length > 0
                ? '請喺下方揀一款尿片撳「設為現正使用」，系統就會自動同換片記錄連動扣數同計夠用日數。'
                : '你可以喺「格價比較」撳「🛒 記低格價＋買入加落存貨倉」，或者喺下方直接新增屋企現有尿片！')
        }),
        snap.unusedBySize.length > 0 ? buildSizeBreakdownBox() : null
      ]);
    }

    const summaryCard = el('div', { class: 'card-block' }, [
      headlineNode,
      el('div', { class: 'dp-autodeduct-row' }, [
        el('div', { class: 'dp-autodeduct-text' }, [
          el('strong', { text: '⚡ 主頁每次記「換片」自動扣 1 片現用存貨' }),
          el('small', { text: '喺過往清單刪除換片記錄亦會自動加返 1 片，兩部電話同時用都唔會扣錯數' })
        ]),
        readOnly
          ? el('span', {
              class: 'dp-tag ' + (snap.autoDeduct ? 'dp-tag-best' : ''),
              text: snap.autoDeduct ? '開啟中 ✓' : '已關閉'
            })
          : el('button', {
              type: 'button',
              class: 'btn-mini ' + (snap.autoDeduct ? 'btn-accent' : ''),
              'aria-pressed': String(snap.autoDeduct),
              text: snap.autoDeduct ? '開啟中 ✓' : '已關閉',
              onClick: async () => {
                const st = ctx.getState();
                const next = ctx.utils.setDiaperAutoDeduct(st.diaperTracker, !snap.autoDeduct, st.records, Date.now());
                await ctx.updateDiaperTracker(
                  next,
                  !snap.autoDeduct ? '⚡ 已開啟換片自動扣減存貨' : '已暫停換片自動扣減存貨'
                );
                render(true);
              }
            })
      ])
    ]);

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
                : (!readOnly
                    ? el('button', {
                        type: 'button',
                        class: 'btn-mini',
                        text: '設為現正使用',
                        onClick: async () => {
                          const st = ctx.getState();
                          const next = ctx.utils.setActiveDiaperStock(st.diaperTracker, stItem.id, st.records, Date.now());
                          await ctx.updateDiaperTracker(next, '✅ 已切換現用尿片為「' + stItem.brand + ' ' + stItem.size + '碼」');
                          render(true);
                        }
                      })
                    : null)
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

        !readOnly
          ? el('div', { class: 'dp-stock-quick-btns' }, [
              el('button', {
                type: 'button',
                class: 'btn-secondary dp-adj-btn',
                text: '+1 包 (+' + stItem.piecesPerPack + ')',
                onClick: async () => {
                  const st = ctx.getState();
                  const next = ctx.utils.adjustDiaperStock(st.diaperTracker, stItem.id, stItem.piecesPerPack, st.records, Date.now());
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
                  const st = ctx.getState();
                  const next = ctx.utils.adjustDiaperStock(st.diaperTracker, stItem.id, -stItem.piecesPerPack, st.records, Date.now());
                  await ctx.updateDiaperTracker(next, '已扣減 1 包');
                  render(true);
                }
              }),
              el('button', {
                type: 'button',
                class: 'btn-secondary dp-adj-btn',
                text: '+1 片',
                onClick: async () => {
                  const st = ctx.getState();
                  const next = ctx.utils.adjustDiaperStock(st.diaperTracker, stItem.id, 1, st.records, Date.now());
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
                  const st = ctx.getState();
                  const next = ctx.utils.adjustDiaperStock(st.diaperTracker, stItem.id, -1, st.records, Date.now());
                  await ctx.updateDiaperTracker(next);
                  render(true);
                }
              })
            ])
          : null,

        !readOnly
          ? el('div', { class: 'dp-card-actions' }, [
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
          : null
      ]));
    });

    if (readOnly) {
      return el('div', { class: 'dp-section-stack' }, [summaryCard, stockList]);
    }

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

  return {
    openBuyFromPriceModal,
    buildStockWarehouseSection
  };
}
