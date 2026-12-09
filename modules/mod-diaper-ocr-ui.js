/* ==========================================================================
   BB成長記錄表 v1.5.3 — modules/mod-diaper-ocr-ui.js（Cap 圖識字介面與雙鎖匙管理）
   由 modules/mod-diaper.js 拆出：剪貼簿／拖放／拍照識別＋AI 雙鎖匙切換＋批次候選
   ========================================================================== */

import {
  extractImageFromClipboardEvent,
  readClipboardImageBlob,
  recognizeByLocalOcr,
  recognizeByGeminiVision,
  getGeminiDailyUsage,
  releaseLocalOcrWorker
} from '../core/diaper-ocr.js';

export function createDiaperOcrUi({
  getCtx,
  getRootEl,
  local,
  el,
  render,
  applyOcrItemToForm,
  saveBatchCandidates
}) {
  async function handleImageForOcr(fileOrBlob, forceMode) {
    const ctx = getCtx();
    const rootEl = getRootEl();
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

  function buildOcrIntakeCard() {
    const ctx = getCtx();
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

  return {
    handleImageForOcr,
    buildOcrIntakeCard,
    extractImageFromClipboardEvent,
    releaseLocalOcrWorker
  };
}
