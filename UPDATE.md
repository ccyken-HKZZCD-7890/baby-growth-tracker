# BB成長記錄表 — 更新紀錄 (UPDATE)

> **版本號規則**：
> - `v0.x`：正式發佈前嘅測試及微調版本
> - `v1.0`：正式完成發佈版本（全模組化統一 IndexedDB＋Google 雙雲端架構）
> - `v1.x`：正式版後嘅功能擴充、微調或修復 Bug（目前為 **`v1.5.9`**）
> - `v2.0`+：未來重大跨代架構升級

---

## v1.5.9（2027-01-02）— Phase 3 `server/Code.gs` 增量極速寫入（可選升級・免重新授權・免改網址）
- **`Records` / `Growth` 分頁增量更新（`server/Code.gs`）**：
  - 新增 `readRecordsIndex_`、`readGrowthIndex_`、`writeRowPatches_` 共用批次寫入 helper，同步時只會就地更新有改動嘅列（相鄰列自動合併成單次 `setValues`），並以單次 `setValues` 附加所有新列；唔再每次有 1 條改動就 `clearContents()` 整表重寫幾百至幾千行同重複計 `Utilities.formatDate`。
  - `doPost` 同步階段直接重用讀取時已計算嘅 `maxUpdatedAt`，免額外全表掃描；`handleArchivePurge_` 封存瘦身仍保留完整重排寫入以縮細試算表。
- **`State` 分頁差異寫入（`server/Code.gs`）**：
  - 新增 `readStateWithRaw_` 與 `writeStatePatch_`，`doPost` 及 `handleUpdateRoleConfig_` 只寫入真正有變動嘅設定列（例如只撳咗計時器或只改咗交更便條，只寫 1 列，唔再清空成張 `State` 分頁及重複序列化兩次）。
- **100% 向前相容與安全性不變**：沿用原有試算表欄位與 Apps Script 服務，**無須重新授權、無須更換 `/exec` 網址**；`FAMILY_SECRET` 與 `ADMIN_PASSWORD`（指令碼屬性）機制保持不變，舊版 `Code.gs` 亦繼續正常運作。
- **版本與快取對齊 `v1.5.9`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.9`。

> **電腦更新 `Code.gs` 三步（無須重新授權、家人手機免重連）**：
> 1. 複製 `server/Code.gs` 貼上覆蓋 Apps Script 嘅 `程式碼.gs`，**將 `FAMILY_SECRET` 改回你原本家庭密碼**（`ADMIN_PASSWORD` 繼續留空）。
> 2. 儲存，確認「專案設定 → 指令碼屬性」仍保留原有 `ADMIN_PASSWORD`（未改過則不用動）。
> 3. 「部署」→「管理部署作業」→ 鉛筆編輯 →「版本」揀 **「新版本」** → 按「部署」。

---

## v1.5.8f（2027-01-02）— 修復覆診問題打剔顯示＋按鈕改名「編輯／回覆」（免更新 `Code.gs`）
- **修復覆診問題已問打剔框睇唔到問題（`base.css`）**：
  - 補齊 `.doc-q-row.is-done .growth-check-btn { background: var(--ok); border-color: var(--ok) }`，解決日間白底白剔隱形同夜間深底黑剔睇唔清嘅問題。
- **明確顯示編輯問題入口（`modules/mod-doctor.js`）**：
  - 按鈕文字由「回覆／改回覆」改為 **「編輯／回覆」**（`編輯提問與醫生回覆` 彈窗標題同步更新）。
  - 開啟未打剔問題時游標預設放喺「想問醫生嘅問題」欄，已打剔則放喺「醫生回覆」欄。
- **版本與快取對齊 `v1.5.8f`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.8f`。

---

## v1.5.8e（2027-01-02）— 修復夜間模式列印／匯出 PDF 淺色字睇唔清問題（免更新 `Code.gs`）
- **夜間模式列印強制套用日間白紙深字色板（`base.css`）**：
  - 於 `@media print` 重設 `:root, [data-theme="dark"]` 全部主題色彩變數（`--text: #1a1a1a`、`--text-muted: #444444`、`--surface: #ffffff`、`--surface-alt: #f8f8f8`、`color-scheme: light`）及作息膠囊深色覆寫，徹底解決開啟夜間低藍光模式匯出覆診報告 PDF 時數值／備註變淺白字同便便標籤變黑底嘅問題（不影響任何排版與欄寬）。
- **版本與快取對齊 `v1.5.8e`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.8e`。

---

## v1.5.8d（2027-01-02）— Phase 2b 合併重複表單與共用元件瘦身（免更新 `Code.gs`・唔掂食奶快記）
> **零破壞保證**：本版本**完全無修改**食奶快記主頁（`modules/mod-record.js`）及 `server/Code.gs`；抽出 `core/form-widgets.js` 同時精簡 `mod-record-panels.js` 與 `core/utils-views.js`，首屏啟動總 JS 體積不增反減。
- **抽出共用表單元件庫（`core/form-widgets.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`、`modules/mod-diaper.js`、`modules/mod-diaper-stock.js`）**：
  - 統一 `createDiaperConditionFields()`（尿／屎／尿＋屎＋大小便顏色與警示條）、`createPumpEntryFields()`（泵奶左／右／雙邊＋拉桿＋時長快捷掣）、`validateHealthMetrics()`＋`createHealthMetricFields()`（體溫／體重／身高／頭圍驗證與四格輸入）、`createMoreDetailField()`、`notifyDiaperSavedWithPhotoPrompt()`（大便無附相 Toast「📷 補相」捷徑）及 `createDiaperProductSelectors()`（尿片牌子／系列／尺碼／貼片學習褲選擇器）。
  - 消除快記次頁、編輯彈窗同尿片格價／存貨倉之間過千行重複表單程式碼，日後改動只需改單一來源唔再漏一邊。
- **合併時間線與標籤重複實作（`core/utils-views.js`）**：
  - `getTimelineDataForDate()` 改為直接復用 `getMultiDayTimelineData()`（清走 ~115 行重複掃描邏輯）。
  - `createQuickNoteTagsWidget()` 與 `createMultiSelectItemsWidget()` 合併共用 `createLiveTagChipWidget()`。
- **精簡圖表 SVG 共用繪製輔助（`modules/mod-charts.js`）**：
  - 抽出 `drawSvgYGrid()` 與 `drawSvgXLabel()` 供 5 張 SVG 圖表共用，精簡重複座標與網格繪製程式碼。
- **版本、快取與測試對齊 `v1.5.8d`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.8d` 並把 `./core/form-widgets.js` 加入 `PRECACHE_CORE`；新增 `v1.5.8d-1` 共用表單元件單元測試（總數 99 組）。

---

## v1.5.8c（2027-01-02）— Phase 2a 局部 DOM 更新提速：過往清單、24H 時間線與圖表常駐外殼＋零閃動刷新（免更新 `Code.gs`）
> **零破壞保證**：本版本**完全無修改**食奶快記（`modules/mod-record.js`）、編輯彈窗（`core/shell-modal-edit.js`）及 `server/Code.gs`，與全家手機同步 100% 兼容。
- **過往清單局部更新與增量分頁（`modules/mod-history.js`）**：
  - 頂部來源切換、搜尋框（`#input-hist-search`）、類別／日期篩選掣、日期選擇器與 `.panel-scroll-body` 改為**常駐 DOM**；切換篩選／排序／日期或背景同步只更新按鈕狀態同清單內容，唔再成頁拆毀，天然保留滾動位置同中文輸入焦點。
  - 「載入更多日子」改為 `DocumentFragment` **純增量附加**（唔再重繪已載入日子），並以 `WeakMap` 快取每日換片相片計數。
- **24H 時間線常駐外殼與運算快取（`modules/mod-timeline.js`）**：
  - 固定頂部列（模式切換、日期導覽、全日總計、篩選列、圖例）與滾動容器常駐 DOM；切換類別篩選或開關「🖼️ 匯出圖片」PNG 預覽時，**完全唔重繪 24H 網格或頂部控制項**，並快取同一 `(records, dateKey)` 運算結果。
  - 24 小時作息模式同步改為常駐工具列＋`DocumentFragment` 局部更新列表；無關狀態變動（`records` 參照未變）直接跳過重繪。
- **離線 SVG 圖表卡片級精準更新（`modules/mod-charts.js`）**：
  - 頂部 `最近 7 / 14 / 30 日` 與分類分頁常駐 DOM；切換 **「總奶量 ↔ 每次累計」** 只更新奶量卡片標題、徽章同單一 SVG，**零觸碰換片圖表、奶量參考範圍卡同滾動容器**；切換天數時亦唔重算底部奶量參考範圍卡。
- **版本、快取與測試對齊 `v1.5.8c`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.8c`，新增 `v1.5.8c-1` 至 `v1.5.8c-3` 共 3 組局部 DOM 身分保留測試（總數 98 組）。

---

## v1.5.8b（2027-01-02）— 低風險瘦身與效能優化（清死碼、`WeakMap` O(1) 快取、去 `JSON.stringify` 同步比對及懶加載開機模組・免更新 `Code.gs`）
> **零破壞保證**：本版本**完全無修改**食奶快記（`modules/mod-record.js`）、編輯彈窗（`core/shell-modal-edit.js`）、`server/Code.gs` 及任何同步資料格式，確保與全家手機 100% 無縫兼容。
- **清理 100% 廢棄死碼與冗餘 CSS（刪除 `modules/mod-lullaby.js`、`core/utils-constants.js`、`core/utils-views.js`、`base.css`、`charts-growth.css`）**：
  - 移除從未被引用嘅舊版 `modules/mod-lullaby.js`（323 行）。
  - 移除已於 `v1.5.7s` 退役嘅舊版「今日奶量進度／手動目標」函式（`computeTodayMilkProgress`、`getDailyMilkGoalOverride`、`saveDailyMilkGoalOverride`）及 `.milk-goal-*` CSS；清理無用常數 `CARE_TAGS` 及 11 行廢棄 CSS 樣式。
- **開機首屏懶加載瘦身 117.7 KB（-21.9%）（`core/utils-doctor.js`、`core/utils-views.js`、`modules/mod-doctor.js`、`core/app-shell.js`、`core/shell-modals.js`）**：
  - 將覆診報告與提問複製工具（~420 行／15 KB）由 `core/utils-views.js` 抽離至獨立 **`core/utils-doctor.js`**，僅於進入「覆診／睇醫生」頁時按需載入。
  - 將 `core/whitenoise-engine.js`（16 KB）與 `core/shell-modals.js`（34 KB，連帶延後其相依嘅 `core/shell-modal-edit.js` 56 KB）由 `app-shell.js` 靜態預載改為按需動態 `import()`（外殼保留輕量 `whiteNoiseFacade` 及 4 粒核心彈窗關閉／確認掣預綁定，確保離線快取與所有彈窗正常運作）。
- **核心熱路徑 O(1) 快取與零序列化比對（`core/utils-domain.js`、`core/utils-views.js`、`core/db.js`、`core/sync.js`、`core/app-shell.js`）**：
  - `getActiveRecords()` 與 `buildDailySummaryIndex()` 加入 **`WeakMap` 參照快取**，同一份不可變 `records` 陣列於主頁總覽、圖表、時間線反覆計算時直接 O(1) 命中，資料更新換新陣列自動失效。
  - 新增 `isCleanStoredRecord()` 快速檢查：`db.getAllRecords()` 及 `sync` `onMerged` 遇見已屬潔淨 v2 格式嘅記錄直接跳過重複 `normalizeRecord()`。
  - `syncNow()` 移除 8 對（16 次）`JSON.stringify` 整包序列化比對，改為零配置輕量結構比對（`sameTimers`、`sameHandover`、`sameDiaperTracker`、`sameQuickSettings` 等）。
- **版本、快取與測試對齊 `v1.5.8b`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.8b` 並把 `./core/utils-doctor.js` 加入 `PRECACHE_CORE`；更新與新增效能快取／懶加載測試（總數 95 組）。

---

## v1.5.8a（2027-01-02）— 睇醫生神器：每單覆診預約獨立「想問醫生嘅問題」＋醫生回覆、複製未問問題去下次及「一頁式覆診／健康院報告」（免更新 `Code.gs`）
- **每單覆診預約獨立「❓ 想問醫生嘅問題」清單（`core/utils-constants.js`、`core/utils-domain.js`、`core/shell-modal-edit.js`、`modules/mod-doctor.js`）**：
  - 直接保存於該筆覆診預約記錄（`doctorQuestions`），經既有 `Records` 自動同步全家手機與 JSON 備份，**無需更新 `server/Code.gs`**。
  - 每條問題支援：行內快速新增（每單預約上限 30 題）、一撳打剔（`✓ 已問`）、彈窗編輯問題並記錄「🩺 醫生回覆」（首次輸入回覆自動打剔）、清除回覆及移除；修改／改期覆診預約時自動保留既有問題清單。
  - 新增 **「📋 複製未問問題去下次」**（`findNextDoctorAppointment()`、`buildCopiedUncheckedQuestions()`）：只帶走未打剔嘅問題到下一次未來覆診預約，自動去重並重設未打剔／空白回覆；若尚未建立下一次預約，會貼心提示一鍵跳去新增預約。
- **新增「📄 一頁式覆診／健康院報告」（`core/utils-views.js`、`modules/mod-doctor.js`、`base.css`）**：
  - 放於「更多 → 覆診／睇醫生日程」頂部及每張預約卡內（唔擠佔主畫面快記），支援自由切換 **`最近 3 / 7 / 14 / 30 日`**（預設 7 日）及切換附帶邊單預約嘅提問清單。
  - 自動整合：BB 性別與精確月齡、食奶統計（日均 ml／餐數／親餵次數＋體重 120–150 ml/kg 與衞生署月齡參考）、睡眠統計（日均總睡／夜睡／日間小睡）、大小便統計與便便顏色分佈（異常色醒目標記）、體溫／發燒（≥37.5°C 明細）與期內食藥紀錄、最新生長指標（體重／身高／頭圍＋WHO 百分位落點）、近期／待打疫苗，以及該預約嘅提問同醫生回覆。
  - 同時支援 **「📋 一鍵複製文字」**（適合貼去 WhatsApp 畀醫生／另一半）及 **「🖨️ 列印／存 PDF」**（專屬 `@media print` 兩欄／三欄一頁排版，自動隱藏導覽列與操作掣）。
- **版本、快取與測試對齊 `v1.5.8a`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.8a`（方便實測 PWA 自動更新／提示機制），新增 `v1.5.8a-1`、`v1.5.8a-2`、`v1.5.8a-3` 共 3 組測試（總數 93 組）。

---

## v1.5.8（2026-12-31）— 2 層家庭權限預留（預設關閉）、快捷設定雲端同步及 `Code.gs v1.5.8`（⚠️ 待電腦部署）

> **⚠️ 新版 `server/Code.gs v1.5.8` 待電腦部署提示**：
> 本版本**預設完全休眠（`roleConfig.enabled = false`）**，即使暫時唔更新 `Code.gs` 或唔設定 `ADMIN_PASSWORD`，現有所有手機依然 100% 正常運作、權限全開、零報錯。日後用電腦想正式啟用 2 層權限時，只需 3 步：
> 1. 開啟 Google Sheets →「擴充功能 → Apps Script」，貼上新版 `server/Code.gs`（保留原本 `FAMILY_SECRET`）。
> 2. 左側「專案設定（齒輪）→ 指令碼屬性」新增 **`ADMIN_PASSWORD`**（管理員密碼，你同另一半共用一組，**切勿寫入 GitHub**）。
> 3. 按「部署 → 管理部署作業 → 編輯 → 版本揀『新版本』→ 部署」（**免重新授權、免改 `/exec` 網址**）。

- **2 層家庭權限核心與向下兼容（`core/utils-constants.js`、`core/utils-views.js`、`core/db.js`、`core/sync.js`、`core/app-shell.js`）**：
  - 區分 **`管理員`**（你＋另一半共用 `ADMIN_PASSWORD`）與 **`一般家人`**（長輩／父母）。
  - 新增 `DEFAULT_ROLE_CONFIG`、`normalizeRoleConfig()`、`mergeRoleConfig()`、`computeEffectivePermissions()`：只有當「已連雙雲端 × 後端為 `v1.5.8` × 已設 `ADMIN_PASSWORD` × 總開關開啟 × 本機未解鎖管理員」五項同時成立，先會啟動家人限制；否則一律維持全開（`role: 'open'`）。
  - `core/sync.js` 新增 `verifyAdminPassword()`、`lockAdminSession()`、`saveRoleConfigToCloud()`；舊版 `Code.gs` 唔識新 action 時會明確提示尚未升級而唔會崩潰。
- **4 項可獨立開關嘅家人限制（`index.html`、`base.css`、`core/shell-ui.js`、`core/shell-modals.js`、`modules/mod-more.js`、`modules/mod-diaper.js`、`modules/mod-diaper-stock.js`、`modules/mod-newborn-todo.js`、`modules/mod-record-panels.js`）**：
  1. **鎖住雙雲端同步／備份／封存**：家人貼完邀請碼即自動套用限制；頂部同步掣改開精簡「🔒 已鎖定」彈窗（保留「立即同步」與管理員解鎖框），並於「分享」彈窗隱藏「☁️ 雙雲端設定」及「全庫 JSON 備份／還原」（保留複製文字／分享／CSV）。
  2. **隱藏快捷設定並同步管理員設定**：隱藏「更多 → 快捷設定」及「管理自定義」掣，改為自動套用管理員雲端同步嘅 `quickSettings`。
  3. **尿片格價與存貨倉唯讀**：顯示唯讀提示橫幅，隱藏 OCR Cap 圖／新增／編輯／刪除／買入加倉／手動清點／`+1/-1` 調整／自動扣數切換掣，只保留查睇格價、排行榜、開網店連結及存貨狀態。
  4. **完全隱藏新生兒待辦清單**：隱藏「更多」入口及直接切換攔截，後端同時過濾回傳內容避免待辦資料傳至家人手機。
- **快捷設定雲端同步與離線備份（`core/utils-views.js`、`core/db.js`、`core/sync.js`、`core/app-shell.js`、`core/shell-modals.js`）**：
  - 新增 `quickSettings`（常用奶量、泵奶拉桿每格、各類快捷備註標籤）雲端同步及 JSON 備份還原；透過 `isApplyingRemoteQuickSettings` 防止套用遠端設定時反向觸發無限同步迴圈。
- **Google Apps Script 後端範本升級 `v1.5.8`（`server/Code.gs`）**：
  - 新增 `ADMIN_PASSWORD = ''` 留空佔位符（優先讀取指令碼屬性）、`verifyAdmin` / `updateRoleConfig` 路由、HMAC/SHA-256 `adminToken` 驗證、`constantTimeEqual_()`、後端 `requireAdminIfLocked_()` 保護備份／還原／冷封存。
  - `State` 工作表由 7 列擴展至 9 列（新增 `roleConfig`、`quickSettings`），並透過 `mergeBagChecklist_()` 確保家人裝置傳上嚟嘅已遮蔽 `newbornTodos: []` 絕對唔會蓋走管理員待辦資料。
- **版本、快取與測試對齊 `v1.5.8`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.8`，新增 `v1.5.8-1` 至 `v1.5.8-4` 共 4 組測試（總數 90 組）。

---

## v1.5.7t（2026-12-30）— Service Worker 自動更新與 `?v=` 快取修復、成長檔案快捷備註、可加減多選項目（日常護理／沖涼／出牙）及拉桿排版修正
- **根治 iOS PWA 舊版卡快取及新增自動更新提示（`sw.js`、`core/shell-ui.js`、`core/app-shell.js`）**：
  - `sw.js` 改用 `toVersionedCacheKey()` 保留 `?v=` 版本參數（唔再斬走版本號），避免舊 Service Worker 攔截新版 JS/CSS 派錯舊檔；並拆開 `PRECACHE_CORE`（核心程式嚴格齊備）與 `PRECACHE_OPTIONAL`（圖示／manifest 盡力快取），同時預快取 `?v=v1.5.7t` 懶加載模組及支援 `SKIP_WAITING` 訊息。
  - 新增 `setupServiceWorkerUpdates()`：改用 `register('./sw.js', { updateViaCache: 'none' })`、啟動與切回前景節流執行 `reg.update()`；偵測到新 SW 接管時，於剛開啟／未填表狀態自動刷新（附冷卻防無限重整），操作中則彈出單行 **`🆕 偵測到新版本`**＋**`按此更新`** Toast。
- **補齊成長檔案快捷備註掣（`modules/mod-growth.js`、`modules/mod-growth-vaccine.js`）**：
  - 連接一直已存在於「快捷備註與常用設定」但未掛載嘅三個分類：**`🥣 加固`（`more:solid`）**、**`🌟 里程碑`（`more:milestone`）** 及 **`💉 打針`（`more:vaccine`）**，與設定頁即時雙向同步。
- **「日常護理／沖涼／出牙」拆分可加減多選項目與零重複特別備註（`core/utils-constants.js`、`core/utils-views.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`、`modules/mod-quick-settings.js`）**：
  - 新增共用 `parseMultiSelectTokens()`、`toggleMultiSelectItemInText()`、`createMultiSelectItemsWidget()` 及 `MORE_MULTI_SELECT_ITEMS`。
  - 「日常護理（`more:care:detail`）」、「沖涼（`more:bath:detail` — 含溫水、洗頭、沐浴露、搽潤膚霜、剪指甲、抹身）」、「出牙（`more:tooth:detail` — 含下門牙、上門牙、側門牙、犬齒、大牙、冒白點、已出牙仔）」均可於設定頁自訂加減（最多 20 粒），並於快記與編輯／補錄彈窗多選；下方備註欄只保留特別情況，徹底消除重複標籤。
  - 清理 `more:pump` 備註內與邊側選擇器重複嘅 `雙邊／左邊／右邊` 預設標籤。
- **修復泵奶拉桿每格「自訂」框拉寬換行問題（`base.css`）**：提高 `.pump-step-bar .pump-step-input` CSS 權重並設 `flex: 0 0 58px`，避免被全域 `input[type="text"]` 拉到 100% 寬度。
- **版本、快取與測試對齊 `v1.5.7t`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7t`，新增 `v1.5.7t-1`、`v1.5.7t-2`、`v1.5.7t-3` 測試（共 86 組）。

---

## v1.5.7s（2026-12-30）— 圖表底部每日奶量參考（動態衞生署月齡建議）、「快捷備註與常用設定」子頁及泵奶拉桿
- **圖表移除頂部今日進度，改放底部「📋 每日奶量參考範圍」（`core/utils-views.js`、`modules/mod-charts.js`、`charts-growth.css`）**：
  - 新增 `computeDailyMilkReference()`，同時顯示最新體重估算區間（**`120–150 ml/kg`**）及按 `babyProfile.birthDate` 動態切換嘅 **衞生署月齡建議**（初生、1 個月 `550–970 ml`、2–5 個月 `630–1,110 ml`、6–11 個月 `600–800 ml`、12 個月或以上 `360–480 ml`）；未填出生日期時提供 `去設定出生日期 ›` 捷徑。
- **新增「🏷️ 快捷備註與常用設定」子頁並移除各頁齒輪／橫向捲動（`modules/mod-quick-settings.js`、`modules/mod-more.js`、`core/app-shell.js`、`core/utils-views.js`、`modules/mod-record.js`、`base.css`、`sw.js`）**：
  - 懶加載子頁集中管理：**食奶常用奶量快捷掣（最多 6 粒）**、**泵奶拉桿每格數值（預設 `5 ml`，可自訂 `1–50 ml`）** 及 **全部快捷備註分類（每類最多 20 粒，含自定義項目）**；純本機 `localStorage`，**無需重新部署 `server/Code.gs`**。
  - 快記與補錄／編輯彈窗保留所有快捷標籤及常用奶量掣，移除各列右邊 `⚙️ 自訂` / `⚙️ 自訂常用奶量` 齒輪掣；取消 `.qnote-wrap.is-compact` 橫向滑動，全部改為自動向下換行（`flex-wrap: wrap`）。
- **泵奶 `ml` 新增雙向拉桿 Slider Bar（`core/utils-views.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`、`base.css`）**：
  - 新增共用 `createPumpMlSliderField()` 與 `createPumpStepControl()`；快記及補錄泵奶左右邊改為全闊直排輸入框＋`<input type="range">` 拉桿（預設 `0–250 ml`，輸入 `> 250` 自動擴展上限至 `500 ml`），預設每格 **`5 ml`**，支援 `1 / 5 / 10 ml` 或自訂 `1–50 ml` 並即時跨頁連動。
- **版本、快取與測試對齊 `v1.5.7s`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7s` 並預快取 `mod-quick-settings.js`；更新 `v1.5.7q-1` 並新增 `v1.5.7s-1`、`v1.5.7s-2` 測試（共 83 組）。

---

## v1.5.7r（2026-12-30）— 放大全闊單行 Toast、精簡預約提示「📅 已預約」及全站統一改稱「尿＋屎」（適配 iPhone 15）
- **放大全闊單行 Toast（`base.css`）**：
  - 修正原本 `left: 50%; transform: translateX(-50%)` 於 iOS Safari 壓窄成半芒寬／折成 2–4 行之問題；改為 `left: 12px; right: 12px`（桌面版上限 `520px` 置中）、`border-radius: 14px`、`#toast-msg` 強制單行省略，並放大字體（`0.92rem`）與右邊行動按鈕（`min-height: 36px`），同時兼顧 iPhone 15（`393px`）與 Pro Max 單手操作。
- **精簡未來覆診預約提示（`modules/mod-record-panels.js`、`core/shell-modal-edit.js`）**：快記及補錄新增未來覆診預約時，Toast 文字由長句改為 **`📅 已預約`**，配 **`睇覆診日程`** 按鈕一行顯示。
- **全站「尿＋大便」改為「尿＋屎」並防折行（`core/utils-constants.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`、`base.css`）**：
  - `DIAPER_TYPES.both` 與快記／編輯彈窗按鈕統一改為 **`尿＋屎`**（底層仍儲存 `both`，舊記錄及各清單／時間線／CSV 自動同步顯示，**無需重新部署 `server/Code.gs`**）。
  - `.diaper-type-btn` 改用 `clamp(13.5px, 3.6vw, 17px)` 及 `white-space: nowrap`，確保 iPhone 15 上面 3 粒換片按鈕全部單行顯示唔折字。
- **版本、快取與測試對齊 `v1.5.7r`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7r`，更新 `v1.5.7p-2` 並新增 `v1.5.7r-1` 測試（共 81 組）。

---

## v1.5.7q（2026-12-30）— 修復「📷 補相」Toast 直開相機／圖庫、新增「睇覆診日程」Toast、今日奶量參考調低至 120 ml/kg 並移除設定目標掣
- **修復大便換片「📷 補相」Toast 無反應／唔會直接彈相機問題（`index.html`、`core/shell-ui.js`、`core/app-shell.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`）**：
  - 原本 `📷 補相` 僅非同步開啟編輯彈窗，喺 iOS Safari 上未能直接彈出影相／揀相視窗。現新增常駐隱藏 `#toast-photo-picker` 並於點擊手勢內同步觸發 `pickAndAttachDiaperPhoto()`，一撳即彈相機／相片圖庫，揀相後自動壓縮（2048px JPEG 0.8）、儲存並補附返該筆大便換片記錄（**無需重新部署 `server/Code.gs`**）。
- **新增「睇覆診日程」Toast 捷徑（`modules/mod-record-panels.js`、`core/shell-modal-edit.js`）**：
  - 於快記「更多 → 睇醫生」或補錄彈窗新增未來覆診預約後，Toast 附帶 **`睇覆診日程`** 按鈕，一撳直入覆診日程分頁。
- **今日奶量參考調低並移除手動設定掣（`core/utils-views.js`、`modules/mod-charts.js`）**：
  - 自動參考公式由 `150 ml/kg` 下調至 **`120 ml/kg`**，並移除圖表右上角 `⚙️ 設定目標` 按鈕與設定彈窗。
- **版本、快取與測試對齊 `v1.5.7q`（`core/utils-constants.js`、`sw.js`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7q`，更新 `v1.5.7o-1` 並新增 `v1.5.7q-1` 測試（共 80 組）。

---

## v1.5.7p（2026-12-30）— 快記只收食奶備註、一行細字補錄連結、預設奶量雙向相連及大便換片「📷 補相」Toast
- **快記備註預設收起僅保留「食奶」（`modules/mod-record.js`、`modules/mod-record-panels.js`）**：
  - 「食奶」頁保留 `📝 ＋備註` 預設摺疊；「瞓覺」、「換片」、「體溫生長」及「更多」項目（`note_entry` 除外）全部回復常駐展開備註與快捷標籤掣。
- **統一一行細字補錄連結（`modules/mod-record.js`、`modules/mod-record-panels.js`、`base.css`）**：
  - 「瞓覺」與「換片」移除原本全闊灰色補錄掣，改為低調置中單行細字連結（`.btn-backfill-link`）；「食奶」快記底部同步補齊 `忘記即記？補錄之前食奶時間 ›`。
- **快記與補錄共用預設奶量並雙向連動（`core/utils-views.js`、`modules/mod-record.js`、`core/shell-modal-edit.js`）**：
  - 新增 `DEFAULT_MILK_EVENT`（`bb:default-milk-changed`），`saveDefaultMilkMl()` 更新時即時廣播；快記食奶掛載及儲存／重複攔截後自動預填共用預設 `ml`（唔再清空），並於食奶量標題右側提供 `★ 設為預設` 按鈕，與補錄窗雙向同步。
- **大便換片無附相 Toast 新增「📷 補相」捷徑（`core/shell-ui.js`、`core/app-shell.js`、`core/shell-modal-edit.js`、`modules/mod-record-panels.js`、`base.css`）**：
  - `createToastManager` 升級支援動態按鈕文字及 `{ label, onClick }` 物件形式，保留刪除「復原」預設行為並於觸發按鈕時清除舊計時器。
  - 快記及補錄／編輯儲存「大便」或「尿＋大便」且無附相時（手動按「移除相片」後儲存除外），Toast 附帶 **`📷 補相`** 掣，一撳即開返該筆記錄並捲動高亮相片區（`focusPhoto: true`，**無需重新部署 `server/Code.gs`**）。
- **版本、快取與測試對齊 `v1.5.7p`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7p`，新增 `v1.5.7p-1`、`v1.5.7p-2` 測試（共 79 組）。

---

## v1.5.7o（2026-12-30）— 主頁精簡（備註預設摺疊＋超薄交更便條）、過往清單「再記」＋編輯彈窗刪除及圖表「今日奶量進度」
- **改版前備份快照**：已預先建立 GitHub Release **`1.5.7n`**（commit `e13a2ae`）方便隨時還原參考。
- **主頁備註預設摺疊＋超薄空白交更便條（`modules/mod-record.js`、`modules/mod-record-panels.js`、`core/app-shell.js`、`index.html`、`base.css`）**：
  - 「快記」各頁（食奶、瞓覺、換片、體溫生長及更多項目，長筆記 `note_entry` 除外）嘅備註欄與常用備註掣預設摺疊成細掣 **`📝 ＋備註`**，有字時自動展開，清走字後可再按「收起」。「補充品／食藥」嘅藥名快捷掣（`D3 / 益生菌 / DHA / 退燒藥`）維持常駐顯示。
  - 空白交更便條縮為單行虛線細列 `📌 ＋ 交更便條（按此寫今日交帶）` 並收起右邊 `✏️` 掣，寫咗內容先展開為卡片。
- **過往清單「再記」與刪除搬入編輯彈窗（`modules/mod-history.js`、`core/shell-modal-edit.js`、`core/shell-ui.js`、`index.html`）**：
  - 每條記錄原本嘅「刪除」掣改為 **`再記`**，撳後以相同內容開啟 `🔁 再記一筆`（時間自動設為依家，並清除舊 `photoId` / `growthId`）。
  - 「刪除記錄」掣搬入編輯彈窗左下角（保留確認彈窗＋8 秒復原 Toast）。
- **圖表新增「🎯 今日奶量進度」（`core/utils-views.js`、`modules/mod-charts.js`、`charts-growth.css`）**：新增 `computeTodayMilkProgress()`、`getDailyMilkGoalOverride()`、`saveDailyMilkGoalOverride()`，支援按最新體重 `150 ml/kg` 自動推算參考目標或手動自訂 `100–2500 ml`（**無需重新部署 `server/Code.gs`**）。
- **版本、快取與測試對齊 `v1.5.7o`（`core/utils-constants.js`、`sw.js`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7o`，新增 `v1.5.7o-1`、`v1.5.7o-2` 測試（共 77 組）。

---

## v1.5.7n（2026-12-30）— 「補充品／食藥」補充內容與備註兩欄各自提供獨立快捷掣
- **分拆預設快捷標籤（`core/utils-constants.js`）**：新增 `DEFAULT_QUICK_NOTE_TAGS['more:med:detail']`（預設 `['D3', '益生菌', 'DHA', '退燒藥']`）專供「補充內容／項目詳情」（上限 80 字）；`more:med` 備註預設改為 `['跟奶飲', '食晒', '飯後食', '有少少吐']`（原有已自訂嘅 `more:med` 標籤不受影響）。
- **快記＋補錄／編輯兩邊睇齊（`core/utils-views.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`）**：`createQuickNoteTagsWidget()` 新增選填 `ariaLabel`、`placeholder` 參數，並於「補充品／食藥」嘅**補充內容**欄同**備註**欄分別顯示獨立快捷掣與 `⚙️ 自訂`（共用自訂清單，**無需重新部署 `server/Code.gs`**）。
- **版本、快取與測試對齊 `v1.5.7n`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`README.md`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7n`，新增 `v1.5.7n-1` 測試驗證兩欄獨立儲存與提交欄位（共 75 組）。

---

## v1.5.7m（2026-12-30）— 修復補錄／編輯食奶彈窗 ml 數誤觸彈返預設值
- **暫存彈窗內奶量草稿（`core/shell-modal-edit.js`）**：`editState` 新增僅限當次彈窗有效嘅 `feedAmountMl`，手動輸入（`input` / `change`）、撳快捷 ml 掣及切換「飲奶量／親餵」時保留已輸入數值；關閉取消唔會寫入儲存或殘留，下次打開或切換記錄類別時會自動重設為預設值（`Utils.getDefaultMilkMl()`）。
- **避免無謂重畫 DOM（`core/shell-modal-edit.js`）**：
  - 「🍼 飲奶量 (ml)」與「🤱 親餵」掣加入同模式早退保護，已揀中再誤觸唔會重畫輸入框或打斷 iOS 時間捲輪。
  - 「親餵邊」（左邊／右邊／兩邊）改為原地更新 `aria-pressed`，同奶類掣一致，唔會重建時間欄位（**無需重新部署 `server/Code.gs`**）。
- **版本、快取與測試對齊 `v1.5.7m`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7m`，新增 `v1.5.7m-1` 測試驗證誤觸同模式掣、來回切換飲奶量／親餵、揀親餵邊、快捷 ml 掣及重開彈窗重設行為（共 74 組）。

---

## v1.5.7l（2026-12-28）— 新生兒待辦清單即時打剔、合併背景同步及每項獨立備註
- **即時打剔零等待（`modules/mod-newborn-todo.js`、`core/app-shell.js`）**：修正 `saveNewbornTodos()` 儲存落本機 IndexedDB 後漏咗呼叫 `render(true)` 嘅問題，打剔、新增、改備註、移除及還原全部即時更新畫面（離線一樣順）；`updateBagChecklist()` 改用單調遞增 `updatedAt` 並通知 `bag_checklist_updated`，而 `onDataChange()` 只喺外部 `sync_merged` / `backup_restored` 時重畫，避免雙重重繪。
- **連續操作合併同步與防漏傳（`core/sync.js`）**：`markDirtyAndSchedule()` 支援 `delayMs`（清單改用 `2.5` 秒防抖合併連續打剔），補上 `pendingUploadPhotos` 保護免被 `skipPhotos: true` 蓋過待上傳換片相片，並將 `bagChecklist` / `diaperTracker` / `handover` / `babyProfile` 嘅 `updatedAt` 納入 `localMutatedDuringFlight` 與自動補同步排程（**無需重新部署 `server/Code.gs`**）。
- **每項待辦獨立備註（`modules/mod-newborn-todo.js`、`core/utils-views.js`）**：每項右邊新增 **`備註`** 掣開啟編輯彈窗（支援字數提示、一鍵 `清除備註`），底部新增表單亦加入選填備註輸入框；清單備註上限由 `60` 字放寬至 `LIMITS.maxNoteLen`（`120` 字）。
- **版本、快取與測試對齊 `v1.5.7l`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`、`BUGFIX.md`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7l`，新增 `v1.5.7l-1` 測試驗證 120 字備註截斷、免等雲端同步即時打剔及備註編輯／清除流程（共 73 組）。

---

## v1.5.7k（2026-12-26）— 尿片存貨倉同尺碼不同牌子合併計算
- **同碼合併統計（`core/utils-diaper.js`）**：`computeDiaperStockStatus()` 新增 `activeSize`、`activeSizePieces`（合併計算所有同碼唔同牌子剩餘片數）及 `activeSizeDaysLeft`；`unusedBySize` 與 `unusedPiecesAll` 改為只計其他未用尺碼，唔再將現用尺碼嘅另一個牌子重覆拆入「未用存貨」。
- **更新存貨倉、分頁籤與「更多」摘要顯示（`modules/mod-diaper-stock.js`、`modules/mod-diaper.js`、`modules/mod-more.js`）**：
  - 存貨倉主卡「使用中」改為顯示現用尺碼同碼合共片數（多過 1 款同碼時會標示 `同碼合共 · 約夠 X 日`），「未用存貨」只顯示其他尺碼（無其他尺碼時顯示 `暫無其他尺碼存貨`）；上方「現用剩餘」與「預計夠用幾耐」維持顯示現正自動扣減嗰一包／牌子。
  - 「尿片存貨倉」分頁籤改顯示現用尺碼同碼總片數（例如 `NB:178片`）；「更多」大堂卡片喺同碼有多款時會附加 `同碼共 X 片`，並只喺 `未用：` 列出其他尺碼（**無需重新部署 `server/Code.gs`**）。
- **版本與快取對齊 `v1.5.7k`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7k`，並將單元測試更新為 `v1.5.7k-1`（涵蓋同碼多牌子合併、現用歸零及無現用邊界情況，共 72 組）。

---

## v1.5.7j（2026-12-26）— 尿片存貨倉改為按尺碼分開顯示「使用中」與「未用」數量
- **按尺碼分拆統計（`core/utils-diaper.js`）**：`computeDiaperStockStatus()` 新增 `activePieces`、`unusedPiecesAll`、`bySize` 及 `unusedBySize`（依 `NB → S → M → L → XL → XXL` 排序並排除 0 片未用尺碼），同時保留 `totalPiecesAll` 維持向後兼容。
- **更新存貨倉與「更多」摘要顯示（`modules/mod-diaper-stock.js`、`modules/mod-diaper.js`、`modules/mod-more.js`、`diaper-plugin.css`）**：
  - 存貨倉主卡右上角改為顯示 `共 X 個尺碼 · Y 款`，並新增「**使用中**／**未用存貨**」分碼標籤列（未揀現用尿片時亦會顯示未用分碼數量）。
  - 「尿片存貨倉」分頁籤與「更多」大堂卡片不再將唔同碼混合相加，改為顯示現用尺碼剩餘片數及未用分碼摘要（**無需重新部署 `server/Code.gs`**）。
- **版本與快取對齊 `v1.5.7j`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7j`，同步更新 `diaper-plugin.css?v=1.5.7j` 並新增 `v1.5.7j-1` 單元測試（共 72 組）。

---

## v1.5.7i（2026-12-24）— 換片相片壓縮畫質調整為 `2048px / JPEG 0.8`
- **調整預設 JPEG 畫質（`core/utils-constants.js`、`core/photo.js`）**：保持最長邊 `PHOTO_MAX_SIDE = 2048`，將 `PHOTO_JPEG_QUALITY` 由 `0.88` 調至 **`0.8`**（平衡清晰度、空間與上傳速度；舊有相片不受影響，**無需重新部署 `server/Code.gs`**）。
- **版本與快取對齊 `v1.5.7i`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7i`，同步更新 `v1.5.7e-1` 測試斷言。

---

## v1.5.7h（2026-12-24）— 補錄／編輯「泵奶」與快記 100% 睇齊（共用驗證與欄位）
- **抽離共用泵奶常數與邏輯（`core/utils-constants.js`、`core/utils-domain.js`）**：新增 `PUMP_DURATION_PRESETS`（`[10, 15, 20, 30]`）、`buildPumpRecordFields()` 及 `extractPumpDraftFromRecord()`（兼容舊版只寫喺 `detailText` 嘅記錄）。
- **補錄／編輯彈窗與快記完全睇齊（`core/shell-modal-edit.js`、`modules/mod-record-panels.js`）**：
  - 補錄／編輯「更多 → 泵奶」改用同一套 **`左邊`｜`右邊`｜`雙邊`** 切換、單／雙邊 ml 輸入框、**`10/15/20/30 分鐘`** 快捷掣＋選填分鐘輸入框，並自動計出 `startTime–endTime`（`15:07–15:37`）。
  - 兩邊共用同一套驗證與 `detailText` 格式，免改 CSS、**無需重新部署 `server/Code.gs`**。
- **版本與快取對齊 `v1.5.7h`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7h`，新增 `v1.5.7h-1` 單元測試（共 71 組）。

---

## v1.5.7g（2026-12-24）— 泵奶記錄自動計出並顯示開始／結束時間（如 `15:07–15:37`）
- **自動回推開始時間（`modules/mod-record-panels.js`、`core/utils-domain.js`、`core/shell-modal-edit.js`）**：
  - 泵奶快記有填分鐘時，自動寫入 `startTime = 結束時間 − 分鐘`、`endTime` 與 `durationSec`；過往清單、分享文字及 CSV 匯出即自動顯示 **`15:07–15:37`**（支援跨午夜顯示 `翌`）。
  - `normalizeRecord()` 為 `more` 類別補上 `pumpSide`、`startTime`、`endTime`、`durationSec` 驗證與保留（**無需重新部署 `server/Code.gs`**）。
  - 編輯現有泵奶記錄修改時間時，自動保留原本 `pumpSide`/奶量並跟隨新結束時間重算 `startTime`。
- **版本與快取對齊 `v1.5.7g`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7g`，並新增 `v1.5.7g-1` 單元測試（共 70 組測試）。

---

## v1.5.7f（2026-12-24）— 泵奶快記新增「左／右／雙邊」切換與 `10 / 15 / 20 / 30 分鐘` 快捷掣
- **加快泵奶輸入體驗（`modules/mod-record-panels.js`）**：
  - 新增 **`左邊`｜`右邊`｜`雙邊`**（預設）切換掣，揀單邊時自動收起另一邊 ml 欄位防誤填，並沿用現有 `.breast-side-grid` / `.preset-chips` 樣式（免改 CSS）。
  - 新增 **`10分鐘`、`15分鐘`、`20分鐘`、`30分鐘`** 快捷掣（再撳取消）＋ 選填自訂分鐘輸入框（1–180 分鐘），唔洗開計時器即可一鍵入好。
  - 本機草稿（`bb_more_drafts_v1`）同步記低 `pumpSide` 同 `pumpMin`，背景同步唔會踢走已揀選項。
  - 過往清單／時間線主摘要自動顯示為 `雙邊 20分鐘 · 共 120ml (左60/右60)`、`左邊 15分鐘 · 30ml` 等清晰格式，唔再需要手動打去備註（**無需重新部署 `server/Code.gs`**）。
- **版本與快取對齊 `v1.5.7f`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7f`。

---

## v1.5.7e（2026-12-24）— 換片相片壓縮升級至 2048px / JPEG 0.88
- **集中管理相片壓縮參數（`core/utils-constants.js`）**：新增 `PHOTO_MAX_SIDE = 2048` 與 `PHOTO_JPEG_QUALITY = 0.88`（經 `core/utils.js` 統一匯出），方便日後隨時微調或還原。
- **提升新影換片相片清晰度（`core/photo.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`）**：`compressImageFile()` 預設改用 `2048px / JPEG 0.88`（保留自訂參數兼容及數值防呆，唔會將細相強行放大）；`saveLocalDiaperPhoto()`、快記換片與編輯換片統一改用預設參數。
- **舊相與後端兼容**：Google Drive 舊有 `1200px` 相片完全唔受影響，新舊並存正常顯示；**無需重新部署 `server/Code.gs`**。
- **版本與快取對齊 `v1.5.7e`（`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7e`，並新增 `v1.5.7e-1` 相片壓縮單元測試。

---

## v1.5.7d（2026-12-22）— 修復覆診提醒彈窗空白內容及切換「快記」分頁重複彈出
- **修復覆診提醒彈窗內容空白（`core/shell-ui.js`、`modules/mod-record.js`）**：`mod-record.js` 誤傳 `bodyEl` 而 `openDynamic()` 只支援 `content`/`bodyNode`，導致彈窗只見標題無內文同關閉按鈕；已改傳 `content` 並讓 `openDynamic()` 兼容 `bodyEl` 及重置 `onClose` 回呼。
- **修復其他手機「快記」每轉一頁重複彈出（`modules/mod-record.js`、`core/app-shell.js`）**：補上 `onClose` 持久化當日已讀（按 `✕`／背景／`Esc`／按鈕均記錄）、將提醒檢查由 `render()` 移至 `mount()`／`visibilitychange`／`sync_merged` 與 `backup_restored`，並加入 `hasOpenModals()` 與輸入保護避免蓋住其他彈窗或輸入框；同步清理記憶體內過期日期鍵值。
- **版本與快取對齊 `v1.5.7d`（`core/utils-constants.js`、`sw.js`、`index.html`、`tests.html`、`tests/tests.js`）**：修正 `index.html` 殘留嘅 `app-shell.js?v=1.5.7b`，並遞增 Service Worker `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7d`（**無需重部署 `Code.gs`**）。

---

## v1.5.7b（2026-12-22）— iPhone 換片附相防失靈強化、單元測試第 28 項修復與全庫提速重構
- **iPhone 換片附相「冇反應」全面修復（`core/db.js`、`core/photo.js`、`modules/mod-record.js`、`modules/mod-record-panels.js`）**：
  - `core/db.js` 監聽 `db.onclose` / `db.onversionchange`，並加入 `withDbRetry` 自動重連機制，解決 iOS Safari 開相機返 App 時靜默斬斷 IndexedDB 連線問題；`putRecord` / `putPhoto` 失敗如實回傳 `null`/`false`。
  - `core/photo.js` 壓縮完即釋放 Canvas 記憶體（`width=0; height=0`），`URL.createObjectURL` 失敗自動回退 `FileReader`；儲存失敗拋出明確錯誤。
  - `modules/mod-record.js` 背景同步（`sync_merged`）遇見換片面板已附相／壓縮中／儲存中時不再重畫拆表單吞掣。
  - `modules/mod-record-panels.js` 揀相即清空 `input.value`、加「⏳ 正在壓縮相片…」與「⏳ 正在儲存…」按鈕狀態，儲存失敗同時彈底部 Toast（避免細芒睇唔到表單內錯誤）。
- **修復單元測試第 28 項（`core/shell-ui.js`）**：補回 `createModalStack().size()`，66/66 單元測試回復一致。
- **v1.5.7 全面優化與重構（已含於本版）**：
  - 修復 `clearAllGrowth()` 嘅 `renderSummary` Crash、`shell-modal-edit.js` 嘅 `toast` 誤指 DOM 元素、同步 `dirty` 競態、相片/疫苗/加固 ID 截斷撞碼、尿片格價搜尋 IME 斷焦、`calculateBabyAge` 月底溢出、`toggleQuickNoteTagInText` 誤刪子字串、白噪音刪除唔停聲及防重入、覆診彈窗走 `openDynamicModal`、iOS 16px 防放大與 `theme-color` 衝突等問題。
  - 5 大運行提速：`sw.js` 靜態資源改 Cache-First 統一快取鍵；`db.js` 加 `pendingPhotoIds` 免輪詢讀幾 MB 相片並改單次 `getAllStateEntries()` 啟動；`sync.js` 跳過無變更重寫／重繪並修復 `localTimers` 變數名；`mod-timeline.js` 改用單次 O(N) `getMultiDayTimelineData`；`mod-history.js` 加 O(N) 相片計數 Map＋搜尋防抖＋每批 30 日分頁；`mod-charts.js` 按需計算與快取；`core/diaper-ocr.js` Gemini 路徑跳過像素前處理；`core/shell-modal-edit.js` 相簿改 3 路並發；`server/Code.gs` 鎖定 `Asia/Hong_Kong`、唯讀與 `geminiProxy` 唔搶全域鎖、相片 `fileId` 直讀及單次 `setValues` 寫表。
  - 「更多」嘅 **`🩺 覆診／睇醫生日程`**（`modules/mod-doctor.js`）與 **`✅ 新生兒待辦清單`**（`modules/mod-newborn-todo.js`）拆為獨立子分頁（附 `← 返回更多` 固定頂欄）。
  - 清理死碼與抽共用 helper（`mergeByIdLww`、`captureScrollPos`、`svgEl`），並將 `modules/mod-lullaby.js` 改名停用為 `mod-lullaby.js.停用`。
  - *註：如先前已為 `v1.5.7` 部署過新版 `server/Code.gs`，今次 `v1.5.7b` **無需重部署 `Code.gs`**。*

---

## v1.5.6（2026-12-22）— 過往搜尋筆劃輸入修復、筆記打字防彈草稿、覆診精準過時、同步減壓防誤報、24H隱藏空白格及「更多」覆診與新生兒待辦卡
- **修復 iPhone 筆劃／中文搜尋組字中斷與自動放大（`modules/mod-history.js`、`base.css`）**：搜尋打字改為只局部更新清單／筆數／清除掣，唔再重畫 `<input>`，並加入 `compositionstart` / `compositionend` 組字保護；同時將搜尋框字體升至 `16px` 及加返 `flex: 1`，杜絕 iOS 聚焦時自動放大令右邊切出界。
- **快記「筆記」打字／語音聽寫防彈＋本機草稿留底（`modules/mod-record.js`、`modules/mod-record-panels.js`）**：背景同步（`sync_merged`）遇見用戶正喺輸入框打字／錄音或開住「更多」輸入面板時，改為只更新底部預覽與計時，唔再重畫成頁踢走鍵盤；「更多」嘅筆記、詳情、備註、泵奶量即時暫存於 `bb_more_drafts_v1`，儲存成功先清空。
- **編輯彈窗「筆記／備註」改為多行文字框（`index.html`、`core/shell-modal-edit.js`）**：`#edit-note` 由單行 `<input>` 改做 `<textarea>`；編輯「筆記」時自動放大至 **7 行**（500 字），一般備註維持 **2 行**（120 字）。
- **覆診提醒精準到分鐘過時＋當日關閉寫入本機（`core/utils-views.js`、`modules/mod-record.js`）**：`getUpcomingDoctorAppointments()` 改為剔除 `r.timestamp <= now`（例：09:15 覆診於 09:16 起即停彈）；撳「我知道了，關閉」後寫入 `localStorage`（綁定記錄 ID＋時間＋今日日期），同日內切走再開唔再重複彈，改期或翌日未到期先會再提。
- **同步引擎減壓與背景中斷防誤報（`core/sync.js`）**：待機輪詢由 15 秒放寬至 **45 秒**、計時中由 8 秒改為 **15 秒**（按開始／停止仍即時推送，儲存前保留 3 秒極速對數）；逾時由 15 秒延長至 **25 秒**；連續失敗 **2 次**先顯示「同步異常」並自動退避（最高 180 秒）；iOS 背景切出／鎖屏造成嘅靜默中斷唔再計入失敗。
- **24H 詳細時間線自動隱藏空白鐘數（`modules/mod-timeline.js`）**：冇事件又冇續瞓嘅空白小時自動收起，成日無符合條件記錄時顯示空白提示。
- **底部「更多」新增兩張獨立工具卡（`modules/mod-more.js`、`modules/mod-bag.js`、`core/utils-constants.js`、`core/utils-views.js`、`core/shell-modal-edit.js`）**：
  - **`🩺 覆診／睇醫生日程`**：封面即時預覽下次覆診（3 日內亮橙框），撳開可查看全部未來預約並「改期」、一鍵「＋ 新增覆診」（`openEditModal` 支援 `defaultSubType`），及翻查最近 10 筆過往睇醫生紀錄。
  - **`✅ 新生兒待辦清單`**：獨立於媽媽袋清單並經既有雲端同步，內置 7 項香港新生兒辦證／手續預設清單（出世紙、\$20,000 新生嬰兒獎勵金、母嬰健康院預約系統、證件相、兒童身份證／護照、保險／報稅、問屯門會計部找出院數），支援打剔、增刪與還原預設（**免改動／免重部署 `server/Code.gs`**）。
- **清理專案目錄**：已將 `.停用`／`.未用` 4 個舊檔移至專案外 `L:\下載\AI\停用檔案備份\` 並附 `檔案說明.txt`，避免 GitHub 網頁版手動拖拉誤傳。

---

## v1.5.5（2026-12-21）— 預約覆診必關彈窗提醒、圖表細分頁與逐餐奶量圖、過往清單搜尋與排序、自訂 6 粒常用奶量
- **「睇醫生」單版預約覆診＋3 日內必關彈窗提醒（`core/utils-views.js`、`modules/mod-record-panels.js`、`modules/mod-record.js`、`base.css`）**：取消兩版切換，直接填地點／覆診項目與選填日期時間（預設今日／而家）；若揀未來時間自動當作預約覆診並同步至家人手機。覆診前 3 日起進入「快記」即彈出獨立提醒視窗（撳背景唔會熄，須撳「我知道了，關閉」或「查看／改期」），同一次開 App 關後不重複彈，並避免未來預約蓋過底部「最新：」預覽。
- **圖表拆為 3 個細分頁＋每日奶量逐餐分格與換片柱狀圖（`modules/mod-charts.js`、`core/utils-views.js`、`base.css`）**：
  - 頂部新增細分頁：**`🍼 奶與換片`**（預設開頁即睇）／**`💤 睡眠與體溫`**／**`📈 生長`**，並解決原本 5 張卡（單數）令「每日換片」喺寬芒拉闊至 2 倍大嘅排版問題。
  - **每日總奶量**改為**每餐獨立分格**按時間由底疊上（幼白線分隔），以顏色區分**配方奶／母乳瓶餵／混合**，同時顯示每日**飲奶次數**（包親餵），並附 **`總奶量`／`每次累計`** 切換掣。
  - **每日換片**升級為濕片／大便並列柱狀圖，並保留平均每日尿／屎數。
- **過往清單搜尋、順序／倒序與每日尿屎數（`modules/mod-history.js`、`base.css`）**：頂部新增搜尋框（例：`甩臍帶`），輸入關鍵字即自動搜尋全部熱資料（清空還原原定範圍）；加入 **`↓ 倒序`／`↑ 順序`** 切換掣；每日標題隔離顯示 `X尿 Y屎`。
- **24H 詳細時間線分類篩選（`modules/mod-timeline.js`）**：頂部新增 **`✨ 全部`／`🍼 食奶`／`🧷 換片`／`💤 瞓覺`** 篩選膠囊掣，淨睇食奶／換片時自動隱藏睡眠色帶。
- **快記與補錄共用自訂常用奶量（最多 6 粒）＋預設 60 ml（`core/utils-views.js`、`modules/mod-record.js`、`core/shell-modal-edit.js`、`base.css`）**：補錄預設奶量由 `120` 改為 **`60 ml`**，附 **`★ 設為預設`** 掣（撳完即時更新掣面文字）；兩邊共用 `⚙️ 自訂常用奶量`（增／刪／還原、自動細到大排序、上限 6 粒防爆版），並保留快記大粒單手掣與補錄 **6 粒一排** 緊湊樣式（**免改動／免重部署 `server/Code.gs`**）。

---

## v1.5.4c（2026-12-20）— `BBSYNC2-` 邀請碼防細楷、補錄三向自動計時、24小時作息視圖、分項自訂備註與瘦身清理
- **徹底修復 WhatsApp 邀請碼變細楷損毀（`core/utils-views.js`、`index.html`、`tests/tests.js`）**：全新 **`BBSYNC2-`** 格式改用橫線 `-` 取代冒號 `:` 並採用完全唔分大細楷嘅 **Base32 編碼**，就算成條邀請碼俾 WhatsApp／iOS 轉晒全細楷亦能 100% 準確還原網址及中文／大細楷密碼；同時保留舊版 `BBSYNC1:` 兼容與損毀提示。
- **補錄／編輯「開始・結束・用時」三向自動計時（`core/utils-domain.js`、`core/shell-modal-edit.js`、`core/shell-ui.js`、`index.html`）**：食奶（瓶餵＋親餵，兩格時間均選填且預設結束＝現在，附 `10/15/20/30/45分`＋`清空時間` 快捷掣）與瞓覺支援填是但兩樣自動計埋第三樣並支援跨午夜；換片、體溫生長、更多維持單一時間。
- **時間線新增「📊 24小時作息」多日橫條視圖（`modules/mod-timeline.js`、`base.css`）**：可於「📋 24H 詳細時間線」與「📊 24小時作息」間切換，支援 `✨ 全部總覽`／`🍼 食奶`／`💤 瞓覺`／`🧷 換尿片` 篩選與 `7日`／`14日` 切換，點擊色塊／圓點可編輯、點擊日期可跳返詳細時間線；修正日間模式變數配色及 `NaN/NaN (undefined)` 日期顯示。
- **全類別連「更多」子項目獨立自訂常用備註標籤（`core/utils-constants.js`、`core/utils-views.js`、`modules/mod-record.js`、`modules/mod-record-panels.js`、`core/shell-modal-edit.js`、`base.css`）**：`維他命D/食藥` 改名為 **`補充品/食藥`**；快記與補錄共用 `⚙️ 自訂` 標籤列，每個「更多」子項目各有獨立預設標籤（支援新增、移除、還原預設與雙邊即時同步）。
- **精簡清理與離線快取對齊 `v1.5.4c`（`sw.js`、`core/utils-constants.js`、`core/shell-modal-edit.js`、`tests/tests.js`、`tests.html`）**：移除重複 `Test 54`、刪除廢置 `SLEEP_TAGS`、合併食奶跨午夜判斷為 `resolveFeedCrossMidnightEnd()`；`sw.js` 有網時改帶 `cache: 'no-cache'` 強制核對最新檔案（**免改動／免重部署 `server/Code.gs`**）。

---

## v1.5.3（2026-12-10）— 四大過千行 JS 模組拆細＋首屏懶加載加速（零功能減少）
- **四大模組安全拆細（零功能遺漏、免郁 `Code.gs`）**：
  - `modules/mod-diaper.js`（1,970 → 955 行）拆出 `modules/mod-diaper-ocr-ui.js`（Cap 圖／雙鎖匙介面）及 `modules/mod-diaper-stock.js`（存貨倉）。
  - `modules/mod-record.js`（1,303 → 767 行）拆出 `modules/mod-record-panels.js`（換片／體溫／更多面板），**改為首屏繪製後 600ms 懶加載預熱**，加快開 App 首屏速度。
  - `core/shell-modals.js`（1,215 → 570 行）拆出 `core/shell-modal-edit.js`（編輯／睇相／當日相簿），**改為開啟時先懶加載**，減少首屏解析超過 1,180 行 JS。
  - `modules/mod-growth.js`（1,204 → 655 行）拆出 `modules/mod-growth-vaccine.js`（香港免疫接種與 GPS 定位）。
- **離線預快取與版本對齊 `v1.5.3`（`sw.js`、`index.html`、`core/utils-constants.js`、`tests.html`、`tests/tests.js`）**：全部 5 個新增子模組已納入 `sw.js` 預快取。

---

## v1.5.2（2026-12-10）— 全部 CSS 精簡瘦身（減 86% 行數・零功能改動）＋ 快取版本對齊
- **三大 CSS 樣式檔精簡可讀瘦身（`base.css`、`charts-growth.css`、`diaper-plugin.css`）**：清走 5 個已停用白噪音合成器死碼（`wn-preset-*`）、合併相鄰重複規則、將每條規則精簡為單行可讀格式並移除無用註解，總行數由 **4,400 行減至 631 行（-86%）**、總體積由 **81,232 Bytes 減至 69,628 Bytes（-14%）**，並經程式逐一核對全部有效 class 名稱零遺漏及括號 100% 對稱。
- **版本與離線快取對齊 `v1.5.2`（`core/utils-constants.js`、`index.html`、`sw.js`、`tests.html`、`tests/tests.js`）**：快取升至 `baby-tracker-shell-v1.5.2`（無須改動或重部署 Google 試算表後端 `Code.gs`）。

---

## v1.5（2026-12-08｜2026-12-09 停用 AI 一句話快記）— AI 識圖雙鎖匙管理（AI 拆單已改為 `.停用` 留底）
- **停用「✨ AI 一句話懶人快記」（2026-12-09）**：已將 `core/ai-quick-log.js` 及 `ai-quick-log.css` 更名為 `.停用` 留底，並從 `index.html`、`core/app-shell.js` 及 `sw.js`（快取升至 `baby-tracker-shell-v1.5.1`）移除接入，方便日後有需要時隨時恢復。
- **保留「AI 識圖（尿片格價）」雙鎖匙管理（`core/db.js`、`modules/mod-diaper.js`、`diaper-plugin.css`）**：繼續保留 2 格本機鎖匙（可自訂名稱、隨時切換啟用、互不搶額度，並自動保留舊版鎖匙至鎖匙 1；所有 API Key 嚴格只儲本機 IndexedDB 不外傳，無須重部署 `Code.gs`）。

---

## v1.4.5（2026-12-06 ~ 2026-12-07）— iPhone Pro / Pro Max「一頁睇晒」首屏優化、`.gitignore` 密碼保護、成長檔案清空與專屬 `Diaper` 試算表分頁
- **iPhone Pro / Pro Max 首屏「一頁睇晒」修正（2026-12-06｜`base.css`）**：針對 iPhone Safari 扣除頂部 Dynamic Island 及底部網址列後可用高度較緊（Pro 約 `660–715px`、Pro Max 約 `760–810px`），收緊 `--content-gap`、`--card-pad-y` 與 `.app-shell` 底部安全距 `padding-block-end: calc(var(--nav-tab-min-h) + 10px + env(safe-area-inset-bottom))`，並新增高度感知規則 `@media (max-width: 520px) and (max-height: 820px)`，確保「食奶」分頁一打開即見並按到「✅ 儲存今餐食奶記錄」，唔使上下碌亦唔會被底欄遮住（無須重部署 Google 試算表後端 `Code.gs`）。
- **新增 `.gitignore` 密碼與暫存檔保護（2026-12-06｜`.gitignore`）**：自動忽略含真實 `FAMILY_SECRET` 密碼嘅 `server/Code.gs`、`.env*`、`.clasp.json`、`*.bk`、`*.csv` 及系統／編輯器暫存檔，防止用電腦 Git 推送上 GitHub 時誤洩漏密碼（若使用 GitHub 網頁版拖曳上傳，仍須手動避開 `server/`）。
- **取消疫苗／發展剔選唔再計成長檔案＋「🗑️ 一鍵清空所有成長檔案」（2026-12-06｜`modules/mod-growth.js`、`core/db.js`、`index.html`、`core/shell-ui.js`、`core/app-shell.js`、`core/shell-modals.js`）**：於「發展」及「公家疫苗」取消剔選時即時標記軟刪除並只統計已完成／自訂／加固項目；同時於「● 雲端同步」彈窗加入二次確認 **`🗑️ 一鍵清空所有成長檔案`** 按鈕，一次清除全部成長項目及時間線連動記錄（並同步清走 Google 試算表 `Growth` 分頁），不影響日常食奶／瞓覺／換片及生長曲線數值。
- **Google 試算表後端新增專屬 `Diaper` 分頁＋自動搬遷（2026-12-06 ~ 2026-12-07｜`server/Code.gs` 升至 `v1.4.5`）**：將「🧷 尿片格價與存貨倉」逐項資料由 `State` 單格 JSON 抽離至獨立 **`Diaper`** 分頁（一筆一行，共 11 欄），徹底避開 Google 試算表單格 50,000 字元上限；`State` 僅保留輕量開關設定並自動無損搬遷舊資料（沿用原權限與 `/exec` 網址，於 Apps Script 部署「新版本」即生效）。
- **統一全專案版本號至 `v1.4.5`（2026-12-06｜`core/utils-constants.js`、`index.html`、`sw.js`、`tests.html`、`tests/tests.js`）**：對齊 `APP_VERSION`、`CORE_BUILD`、畫面版本徽章、模組載入 `?v=1.4.5`、Service Worker 快取註解與測試斷言，消除舊快取混載。

---

## v1.4.4（2026-12-06）— 修復 iPhone 15 Pro 底欄唔貼底問題＋iPhone 15 Pro / Pro Max 老人家大字大掣適配
- **修復 iPhone 15 Pro 底欄懸空唔貼底（`styles.css`）**：將 `container-type: inline-size` 由 `.app-shell` 移入 `.main-content`，並為 `.app-shell` 加上 `min-height: 100dvh`，解除 `.bottom-nav` `position: fixed` 被外層容器截斷嘅限制，確保喺 Safari 同主畫面 PWA 均穩固貼實畫面最底。
- **大芒 iPhone 老人家大字大掣適配（`styles.css`）**：新增兩級高芒手機響應式比例（`390px+` 及 `410px+`），針對 iPhone 15 Pro 及 15 Pro Max 放大頂部統計數值、交更便條、奶量快捷掣、換片顏色按鈕、儲存主掣同底欄圖示文字，同時善用垂直空間減少底下大片空白，唔使放大鏡都一望即中（無須重部署 Google 試算表後端 `Code.gs`）。

---

## v1.4.3（2026-12-05）— AI 識圖支援 `gemini-4-hydrogen` 自動備援、思考輸出過濾與今日用量統計
- **主備 AI 識圖自動接力（`core/diaper-ocr.js`）**：主模型 `gemini-3.8-flash` 遇上爆額（429）、忙碌（503）或逾時時，自動無縫切換至 **`gemini-4-hydrogen`** 繼續辨識（超時放寬至 35 秒）；同時加入思考區塊過濾，只抽取最後正式 JSON 輸出，確保識圖結果穩定準確。
- **今日 AI 用量統計（`core/diaper-ocr.js`、`modules/mod-diaper.js`）**：於本機按本地日期記錄每日 AI 識圖次數與模型分佈，並於識圖設定面板內直接顯示（無須重部署 Google 試算表後端 `Code.gs`）。

---

## v1.4.2（2026-12-05）— 更新 Gemini AI 識圖模型至 `gemini-3.8-flash`
- **更新 AI 識圖模型（`core/diaper-ocr.js`）**：因應 Google 停用舊版 `gemini-2.0-flash`，將 `GEMINI_MODELS` 首選更新為 **`gemini-3.8-flash`**（備援 `gemini-2.5-flash`），解決 AI 識圖回報模型已下線錯誤（無須重部署 `Code.gs`）。

---

## v1.4.1（2026-12-05）— 尿片存貨彈窗修復、輸入即比對最優格價與放大核心數字
- **修復「直接改總片數」與「按此價加存貨」彈窗空白無反應（`core/shell-ui.js`、`modules/mod-diaper.js`）**：修正動態彈窗呼叫參數不一致（`bodyNode` 與 `content`），確保撳入即顯示輸入框與加減包數／片數按鈕。
- **輸入即比對最優方案（`core/utils-diaper.js`、`modules/mod-diaper.js`）**：於「核對／輸入格價資料」表單內價錢與片數下方即時顯示大字 **`HK$X.XX / 片`**，自動同過往同尺碼款式最平記錄比對差價與百分比，若非最平會直接列出 **🏆 同碼最優方案**（牌子、鋪頭、單價與網店連結），唔使向下捲動手動對比。
- **核心數字放大易睇（`styles.css`）**：放大即時單價（`1.55rem`）、存貨倉大字剩餘片數／夠用日數（`1.48rem`）及排行榜單價（`1.32rem`）。
- **測試與快取同步（`tests/tests.js`、`sw.js`）**：快取升至 `baby-tracker-shell-v1.4.1`，單元測試擴充至 **53 組全數 PASS**（無須重部署 Google Apps Script `Code.gs`）。

---

## v1.4（2026-12-05）— 新增獨立外掛「🧷 尿片格價與存貨倉」：電話＋電腦雙模 Cap 圖自動入數、`$/片` 排行榜與換片自動扣存貨
- **新增獨立懶加載外掛「🧷 尿片格價與存貨倉」（`modules/mod-diaper.js`、`core/utils-diaper.js`、`core/diaper-ocr.js`、`modules/mod-more.js`）**：
  - **極速零負擔隔離設計**：重型牌子規則庫與雙模 Cap 圖識字引擎（`core/diaper-ocr.js`）只有撳入尿片外掛時先至載入，閒置 60 秒或離開分頁即自動釋放記憶體，對日常餵奶／換片首屏啟動零負擔。
  - **電話＋電腦通用 Cap 圖雙模自動入數**：支援電腦 `Ctrl+V` 直接貼上／拖放截圖、iPhone「拷貝並刪除」後一鍵讀取剪貼簿、相簿揀圖及即場影價錢牌；內置免設定本機中英識字（Tesseract.js v5＋香港超市／藥房／HKTVmall 規則解析器），另支援選填免費 Gemini API Key 升級 AI 視覺識圖（連包裝袋圖案片數、買多件折實價及單張截圖多款貨品批次入數都支援；API Key 嚴格只存本機 IndexedDB 不外傳）。
  - **智能「`$/片`」格價排行榜與一鍵入倉**：分清「貼片 vs 學習褲／褲仔」及 `NB`–`XXL` 尺碼，即時換算每片單價並自動標示 **🏆 同碼最抵** 與 **🔥 此牌最平**；支援安全外開網店連結（嚴格過濾非 `http/https` 協定）及一鍵「🛒 按此價買入加存貨」。
  - **防雙機撞數存貨倉（Baseline Anchor 基準點設計）**：設定「現正使用中」尿片後，主頁快記「換片」自動扣 1 片、刪除記錄自動加返、修改備註絕不重覆扣；按近 7 日實際換片速度預計夠用日數與預計用完日期，少於安全日數自動於存貨倉及「更多」大堂入口卡亮起補貨提示。
- **雙雲端逐項合併、60 日封存結算與全鏈路同步（`server/Code.gs`、`core/sync.js`、`core/db.js`、`sw.js`、`tests/tests.js`）**：
  - `server/Code.gs` 升至 `v1.4`（沿用既有 `SpreadsheetApp`＋`DriveApp` 免重新授權），`prices` 與 `stocks` 採用逐項 ID Last-Write-Wins 合併防止雙機互相覆蓋；執行 60 日雲端封存前自動結算推進存貨基準點防跳數；全庫快照與 JSON 匯出／還原全面納入尿片資料。
  - `sw.js` 升至 `baby-tracker-shell-v1.4`（預快取全部 30 個核心與外掛資源）；`tests/tests.js` 擴充至 **51 組自動化單元測試全數 PASS**。

---

## v1.3.1（2026-12-04）— 雙雲端增量極速同步、跨機同步出生資料與媽媽袋、雲端／JSON 全庫還原及全站體驗加固
- **雙雲端增量省流同步與免無謂重寫 `State`（`server/Code.gs`、`core/sync.js`、`core/db.js`、`core/app-shell.js`）**：
  - 後端 `Code.gs` 升至 `v1.3.1`（沿用既有 `SpreadsheetApp`＋`DriveApp`，免重新授權、向下兼容舊版前端）：比對合併前後 `State` 有變更先寫入，徹底消除每 8 秒輪詢無條件 `clearContents()` 重寫試算表問題。
  - 新增 `recordsUnchanged` 摘要對數機制：背景輪詢若本機與雲端無變動，免除上下傳全量 `records` JSON 及免重寫本機 IndexedDB，並加入飛行期間本機異動防覆蓋保護。
  - 將 **BB 出生日期與性別（`babyProfile`）** 及 **媽媽袋 Checklist（`bagChecklist`）** 納入跨手機雙雲端自動同步。
- **補齊「雲端快照還原」與「本機全庫 JSON 離線備份／匯入還原」（`index.html`、`core/shell-modals.js`、`core/utils-views.js`）**：
  - 於「雲端同步」新增 **「📥 從 Google Drive 雲端快照 (`backup-latest.json`) 還原資料」**；於「分享」新增 **「📦 匯出全庫 JSON」** 與 **「📥 匯入 JSON 還原」**，支援復原誤刪記錄並保留本機較新資料，單機換電話亦 100% 無損搬家。
- **修復成長檔案 ↔ 日常記錄雙向連動邊界問題（`core/utils-domain.js`、`core/app-shell.js`）**：
  - 新增 `applyLinkedRecordEditToGrowth()`，解決喺時間線／過往清單編輯疫苗記錄後往返儲存導致 `'48H反應：...'` 重複疊加問題。
  - 新增 `applyLinkedRecordDeleteToGrowth()` 並整合 8 秒復原列，喺過往清單刪除（或復原）連動記錄時自動同步取消／軟刪除（或還原）成長檔案對應項目。
- **離線弱網保護、記憶體優化、無障礙與程式碼瘦身**：
  - **Service Worker 弱網快退（`sw.js`）**：升至 `baby-tracker-shell-v1.3.1`，加入 **3.5 秒 Network Timeout**，地鐵／健康院地庫「假連網」時即時回退離線快取零白屏。
  - **換片相片單次壓縮（`core/photo.js`、`modules/mod-record.js`、`core/shell-modals.js`）**：改用 `URL.createObjectURL` 降低大相解碼記憶體峰值，並直接重用預覽壓縮結果，儲存時零二次壓縮。
  - **白噪音與工具大堂優化（`core/whitenoise-engine.js`、`modules/mod-more.js`、`modules/mod-whitenoise.js`）**：移除引擎內約 420 行已停用合成器冗餘代碼；修復工具大堂播放時每 500ms 全頁重建 DOM 問題；雲端音檔快取改用 `deleteStateValue` 實體清鍵並設 8 首 LRU 上限。
  - **清單跨夜分組、曲線標籤、時間線樣式與無障礙（`modules/mod-history.js`、`modules/mod-growth-chart.js`、`modules/mod-timeline.js`、`styles.css`、`manifest.webmanifest`）**：修正「昨日／指定日子」跨夜睡眠分組標題並標示 `翌HH:mm`；修正生長曲線點選舊點徽章為 `所選：`；開啟彈窗時自動為背景加上 `inert` 鎖定焦點並支援底欄方向鍵導覽；抽離時間線全部 inline style 至 `styles.css` 並確保 `@media print` 覆診列印完整保留時間線事件；拆分 `manifest.webmanifest` 圖示 `any` 與 `maskable`。
  - **自動化測試擴充**：`tests/tests.js` 擴充至 **45 組單元測試全數 PASS**。

---

## v1.3（2026-12-02）— 獨立 BB 生長百分位曲線模組、媽媽袋 Checklist、白噪音 Drive 音檔庫置頂與電腦大芒適配（免動後端）
- **新增獨立懶加載模組「📈 BB 生長百分位曲線」（`modules/mod-growth-chart.js`、`core/utils-constants.js`、`core/utils-views.js`）**：
  - **BB 基本資料與即時月齡換算**：於曲線頂部填入一次 BB **出生日期**（統一中文日期選擇器）與 **性別（👦 男寶／👧 女寶）**，自動保存於統一 IndexedDB `state` store（無須修改 `Code.gs`），並即時換算顯示目前精確月齡（例：`2 個月 17 日 · 11.1 週`）。
  - **WHO／香港母嬰健康院 0–36 個月標準曲線**：內置男寶與女寶 **體重 (kg)、身高／身長 (cm)、頭圍 (cm)** 三項 **P3・P50・P97** 標準數據表，繪製柔和 P3–P97 正常區間色帶及三條參考線；採用非整數月齡線性插值，任何日子量度均能精準計算當日落點區間（低於 P3／P3–P50／P50–P97／高於 P97）。
  - **全互動零跳頂體驗**：支援 **體重／身高／頭圍** 原地局部切換與 **`0–6 / 0–12 / 0–24 / 0–36 個月`** 月齡視窗縮放（首次按 BB 月齡自動揀選最適視窗）；點選任何實測圓點即可查看當日落點詳情並一鍵開啟編輯視窗；原生支援覆診列印（`@media print`）。
  - **雙入口無縫銜接**：`modules/mod-growth.js` 頂部升級為 4 格分頁（`🥣 加固 ｜ 🌟 發展 ｜ 💉 疫苗 ｜ 📈 曲線`）；`modules/mod-charts.js` 則改為最新體重／身高／頭圍摘要卡配直達按鈕。
- **新增獨立外掛「🎒 出街／去健康院媽媽袋 Checklist」（`modules/mod-bag.js`、`modules/mod-more.js`、`core/app-shell.js`）**：
  - 掛載於底欄 **「⋯ 更多 → 🧩 育兒工具大堂」**，撳到先動態載入，100% 離線儲存於統一 IndexedDB `state` store（零後端改動）。
  - 內置香港新手爸媽 3 大常用場景：**`🏥 健康院`（覆診／打針必帶針卡、出世紙、預約紙等）｜`🚶 短途出街`｜`🌙 全日／過夜`**。
  - 頂部固定場景切換、即時進度徽章（`已執 X / Y 件`）及一鍵 **`🔄 重設今次清單`**，支援自由新增／移除自訂物品及一鍵還原預設建議清單。
- **白噪音安撫機重整：Google Drive 私人音檔庫置頂＋自訂音檔 2 秒無縫循環（`core/whitenoise-engine.js`、`modules/mod-whitenoise.js`、`core/app-shell.js`）**：
  - 移除 5 種離線即時合成安撫聲及所有相關字眼，將 **「☁️ Google Drive 私人安撫音檔庫」** 升上原本位置成為主力播放庫，主控播放掣支援一鍵續播上次／首個音檔，保留 **15 秒爸媽錄音、手機自選 MP3／M4A、30 秒漸弱停機與純黑防誤觸模式**。
  - 音訊引擎新增 **自訂音檔自動等功率無縫循環（Equal-Power Crossfade）**：對 ≥18 秒環境音檔（如從大檔剪出嘅 45–60 秒 `.m4a` / `.mp3`）自動將首尾 2 秒平滑融合，播通宵零斷位零「咔」聲；短錄音則採 0.15 秒防爆音接縫。
- **全站固定頂部獨立滾動＋電腦大芒放大適配（`styles.css`、`mod-timeline.js`、`mod-history.js`、`mod-charts.js`、`mod-growth.js`、`mod-growth-chart.js`）**：
  - **24H 時間線方案 B 定案**：每小時自動垂直撐高、活動 100% 全闊逐行顯示零省略號，左欄保留睡眠色帶，並同步離線 PNG 匯出。
  - **五大長列表頁全面固定頂部**：**時間線**（日期列與總計）、**過往清單**（來源與篩選列）、**圖表**（7/14/30 日切換列）、**成長檔案**（返回列、48H 觀察條與 4 格分頁）及 **生長百分位曲線**（返回列）全部改為固定頂部、只有下方內容獨立滾動並記住滾動位置，操作打剔或編輯後絕不彈返最頂。
  - **電腦大芒專享放大適配（`@media (min-width: 900px)`）**：在不影響手機單手首屏快記前提下，電腦主體放闊至 **`1040px`**、放大全站電腦基準字體與按鈕、底部 5 粒導覽掣置中對齊主體闊度，並將日常圖表自動排為 2 欄並排。
  - **單手一屏初心與手機編輯防重疊**：頂部強制單行不換行，iPhone 一開即見並按到「✅ 儲存今餐食奶記錄」；修正手機編輯／補錄彈窗 iOS `<input type="time">` 與日期欄重疊截字問題（手機窄屏自動上下分列）。
- **離線快取、授權與測試升級**：`sw.js` 升至 **`baby-tracker-shell-v1.3c`**（預快取 `modules/mod-growth-chart.js` 與 `modules/mod-bag.js`）；`tests/tests.js` 擴充至 **41 組自動化單元測試**（新增第 38–41 項月齡換算與 WHO 百分位回歸測試）；新增 `LICENSE`；**完全無須改動 `server/Code.gs`**。

---

## v1.2.3（2026-12-02）— `styles.css` 日間／夜間無障礙對比度強化、窄屏斷點與覆診列印支援（免動後端與 JS）
- **日間與夜間模式 WCAG AA 對比度全面升級（`styles.css`）**：
  - 日間主色微調為 `#b34d1c`（對比度升至 **5.26:1**），並新增 `--on-accent` 語意變數（日間 `#ffffff`／夜間 `#18110d`），徹底改善夜間模式暖色按鈕白字偏朦問題。
- **跨瀏覽器日期點擊熱區、高對比與覆診列印**：
  - 為 `.unified-date-wrap` 補上 `:focus-within` 鍵盤焦點外框與完整點擊覆蓋區；補齊 `forced-colors: active` 及母嬰健康院覆診專用 `@media print` 列印樣式。

---

## v1.2.2（2026-12-02）— `core/utils.js` 3 檔＋1 總出口瘦身、O(N) 圖表加速、安全加固與篩選列排版修正（免動後端）
- **「3 檔＋1 總出口」重構 `core/utils.js`**：拆分為 `utils-constants.js`、`utils-domain.js`、`utils-views.js` 並將 `utils.js` 精簡為 15 行統一出口（既有 15 檔零改動）。
- **效能與安全強化**：引入 `WeakMap` 跨午夜分段快取與單次 O(N) 按日索引加速 30 日圖表；`el()` 加入屬性與事件白名單封鎖 `javascript:` 與 `innerHTML`；Emoji 安全截字；強化 CSV 防公式／控制字元注入與邀請碼長度上限；測試擴充至 **37 組**。

---

## v1.2.1（2026-12-02）— 外殼核心瘦身重構、防重疊彈窗堆疊與慳電效能強化（免動後端）
- **拆解 `core/app-shell.js`**：抽出 `core/shell-ui.js`（DOM 參照快取、`AppError`／`runAction`、強化版 `modalStack` 與確認框排隊）與 `core/shell-modals.js`（6 大共用彈窗與 `diaperPhotoActions`）；統一計時收斂（`persistTimerState`）、分階段啟動與 1 秒定時器慳電快取優化；測試擴充至 **31 組**。

---

## v1.2（2026-12-02）— 育兒工具大堂 (Plugin Hub) ＋ 獨立外掛「🌊 白噪音安撫機」與 Google Drive 私人音檔庫
- 底欄第 5 格升級為「🧩 育兒工具大堂」（`modules/mod-more.js`），掛載獨立懶加載外掛模組 **`🌊 白噪音安撫機`**（`core/whitenoise-engine.js`、`modules/mod-whitenoise.js`），支援 5 種 0 KB 離線合成安撫聲、30 秒漸弱自動停機、純黑防誤觸模式、15 秒錄音及 Google Drive **`BB成長記錄_安撫音檔`** 私人音檔庫（免重新授權）；測試擴充至 **27 組**。

---

## v1.1.3（2026-12-02）— 雙手機計時同步加速與四重防重覆食奶／瞓覺保護
- 計時 0 秒即推＋動態 8 秒／15 秒加速輪詢＋同步瘦身；加入儲存前 3 秒極速對數攔截、固定 Session ID（`sess_feed_*` / `sess_sleep_*`）、防殭屍計時器校正與 3 分鐘手動快記防重覆確認；測試擴充至 **24 組**。

---

## v1.1.2（2026-12-02）— 實測熱修：WhatsApp 邀請碼兼容細楷、啟動修復與文件齊全
- `decodeFamilyInvite()` 兼容細楷 `bbsync1:`、全形冒號及成句 WhatsApp 對話貼入；修復啟動與補齊 `BUGFIX.md` 至第 10 項。

---

## v1.1（2026-12-02）— 核對版香港疫苗表、還原疫苗詳情彈窗（三合一地點定位）、加固優先排序與全站統一中文日期
- 核對衞生署 0–18 個月 14 針＋小學 4 針摺疊區＋7 項自費針快捷鍵；還原獨立疫苗詳情彈窗（含自動定位＋Google Maps＋常用地點）；成長分頁改為加固優先並頂置 48H 觀察條；全站日期統一顯示 `2026年12月2日 (三)`；測試擴充至 **22 組**。

---

## v1.0（2026-12-02）— 正式版：全模組化動態懶加載、統一 IndexedDB 資料大腦、成長雙向連動與 Google Drive 熱冷分離
- 兩層原生 ES Modules 動態懶加載架構；統一 IndexedDB（`baby-tracker-unified.v1`）連 `v0.9` 自動無損過戶與 30 張相片 LRU 快取；Google Drive `BB成長記錄_雲端資料庫` 雲端快照與月度冷封存；成長檔案雙向連動 24H 時間線與過往清單；測試 19 組。

---

## v0.1 – v0.9（2026-11-30 至 2026-12-01）— 初版至公開測試前演進
- 由單頁離線食奶記錄表逐步演進至 4 分頁全能育兒表、24H 全闊時間線、純本機 SVG 圖表、Google Sheets 免費同步、Drive 換片相簿、多層彈窗堆疊、交更便條及獨立成長檔案模組。