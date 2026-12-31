# BB成長記錄表 — 問題排查與修復紀錄 (BUGFIX)

> **用途**：記錄專案由 `v0.5` 到 `v1.4` 實測與代碼審查期間發現嘅問題、真正成因同已驗證嘅解決方案，方便日後自己同協助維護嘅 AI 快速翻查，避免重覆踩坑。  
> **最新更新日期**：2026-12-30（對應版本 **`v1.5.7t`**／快取 **`baby-tracker-shell-v1.5.7t`**）

---

## 1. 編輯換片記錄後相片連結消失＋補錄換片未支援影相與小便顏色（v0.6 → v0.7 已修復）

* **現象**：
  1. 喺主頁即時記錄換片並附上相片（已成功上傳 Google Drive）後，去「過往清單」或「24H 時間線」修改時間或備註，儲存後筆記錄嘅 `📷` 按鈕消失。
  2. 按「補錄換片」時介面仍係舊版下拉選單，冇小便顏色／深黃 🚨 警報，亦冇得影相／揀相。
* **真正成因**：`v0.6` 升級時只改咗快記頁，漏咗同步升級編輯／補錄表單，送出時冇帶返 `existing.photoId` 同 `urineColor`。
* **修復方法（沿用至 v1.3）**：換片編輯／補錄表單與主頁即時記錄 100% 睇齊，並透過 `core/shell-modals.js` 嘅 `diaperPhotoActions` 預設 100% 保留原本 `photoId`（除非用戶明確按「移除相片」）。

## 2. Google Drive 影相上傳及跨機睇相報錯：`DriveApp` 權限不足（v0.6 實測）

* **現象**：電話 A 本機睇到相，但 Google Drive 見唔到 `BB成長記錄_換片相片` 資料夾；電話 B 按 `📷` 彈紅字 `You do not have permission to call DriveApp.getFoldersByName / createFolder`。
* **真正成因**：早期部署只授權過試算表權限；單獨執行 `doGet` 不會觸發完整 Drive 建立資料夾權限；揀完「新版本」後須按最底藍色「部署」先會生效。
* **長期預防鐵則**：`Code.gs` 嚴格只使用既有 `SpreadsheetApp` 與 `DriveApp` 服務，不引入新權限，日後升級只需部署「新版本」即可免重新授權。

## 3. `tests.html` 版本號斷言紅字（v0.6 → v0.7 已修復，並設常規檢查）

* **現象**：升級新版本後開 `tests.html`，版本號測試仍報紅字。
* **預防措施**：每次升版必須同步對齊 `core/utils-constants.js`（`APP_VERSION`／`CORE_BUILD`）、`index.html`、`sw.js`（`CACHE_NAME`）、`tests.html` 及 `tests/tests.js`。

## 4. Service Worker 舊快取導致新舊檔案混載（v0.5 → v0.6 已修復，v1.3 擴充預快取）

* **修復方法**：`sw.js` 採用 **Network-First（有網優先下載最新檔案，斷網自動回退離線快取）**；每次更新必須遞增 `CACHE_NAME`（現為 `baby-tracker-shell-v1.4.5`）並預快取全部 `core/` 與 `modules/` 檔案（含 `mod-growth-chart.js`、`mod-bag.js` 與 `mod-diaper.js`）。

## 5. 編輯換片彈窗自動彈出縮圖＋多層彈窗誤關底層視窗（v0.8 已修復，v1.2.1 再強化）

* **修復方法**：編輯換片預設隱藏縮圖，改以 **`📷 更換相片｜👁 睇相｜移除相片`** 按需開大圖；`core/shell-ui.js` 嘅 `createModalStack` 為每層彈窗獨立保存焦點與回呼，並實作確認框排隊機制（`confirmQueue`）防止重疊懸掛。

## 6. 成長檔案記錄未連動至時間線／過往清單＋快記入口重複（v1.0 已修復）

* **修復方法**：合併快記「更多」內打針與加固為單一 **`🌱 打針／加固`** 入口直入成長檔案；透過確定性 ID（`gr_rec_<growthId>`）嘅 `buildLinkedRecordFromGrowth()` 實現成長檔案與時間線／清單雙向自動同步。

## 7. 手機與電腦嘅日期選擇器顯示格式不一致（v1.1 已修復）

* **修復方法**：以共用元件 `createUnifiedDateInput()` 表面統一顯示香港中文格式 **`2026年12月2日 (三)`**，透明覆蓋原生 `<input type="date">` 保留原生月曆手感。

## 8. 升級啟動卡死／局部省略導致 CSS 全頁爆框（v1.1 & v1.2.3 實測 → 已設鐵則）

* **現象**：曾因輸出檔案時夾雜省略註解（如 `/* ... existing code ... */`），導致 `*,` 逗號誤接落 `input` 規則令全頁每個元件都變 100% 闊度邊框，以及 `[hidden]` 失效。
* **長期預防鐵則**：所有要直接上傳 GitHub 嘅程式碼與 CSS 檔案**一律輸出 100% 完整版、絕不使用任何省略佔位符**；上傳前核對子資料夾路徑（`core/`、`modules/`、`tests/`）。

## 9. 誤將含真實 `FAMILY_SECRET` 密碼嘅 `server/Code.gs` 上傳至公開 GitHub（安全排錯 SOP）

* **3 步補救 SOP**：
  1. 於 Google Apps Script 修改 `FAMILY_SECRET` 為全新密碼 → 儲存 → 管理部署作業 → 編輯 → 揀「新版本」→ 按「部署」（舊密碼即時徹底作廢，`/exec` 網址不變）。
  2. 於 App「雲端同步」輸入新密碼並重發家庭邀請碼。
  3. 公開 GitHub 專案直接刪走 `server/Code.gs`（前端運行時不會讀取 GitHub 上嘅 `Code.gs`）；留意 **`.gitignore` 只對電腦版 Git 生效，GitHub 網頁版拖曳上傳唔會理 `.gitignore`**，拖曳時切勿剔選含真密碼嘅 `server/`。

## 10. 家庭邀請碼經 WhatsApp 傳送後變細楷 `bbsync1:` 驗證失敗（v1.1.2 已修復）

* **修復方法**：`decodeFamilyInvite()` 自動清除零寬字元、忽略大細楷與全形冒號，並支援直接從整段 WhatsApp 訊息氣泡自動抽取邀請碼；同時設網址與密碼安全長度上限。

## 11. 雙手機計時同步有 Delay，且電話 A 完成後電話 B 可重複儲存（v1.1.3 已修復）

* **四重修復方案（免改 `Code.gs`）**：計時 0 秒即推＋動態 8 秒／15 秒加速輪詢＋儲存前 3 秒極速對數攔截＋固定 Session ID（`sess_feed_*` / `sess_sleep_*`）＋防殭屍計時器校正＋3 分鐘手動快記防重覆確認。

## 12. 24H 時間線同鐘點活動一多全部縮成 `01:04 · ...` 睇唔到內容（v1.3 實測已修復）

* **現象**：半小時內連續記錄 3–4 件事（例：餵維 D＋探熱＋食奶＋親餵）時，舊版固定每小時 44px 並硬拆多欄並排，導致方塊過窄只見時間前綴、內容全變 `...`。
* **修復方法（`modules/mod-timeline.js` 方案 B 定案）**：改採「**每小時自動垂直撐高＋逐行 100% 全闊排開**」，任何鐘點無論記幾多件事都零省略號、完整顯示時間、內容與備註，左欄保留睡眠色帶一眼睇到作息，離線 PNG 匯出亦同步跟進。

## 13. 手機編輯／補錄彈窗嘅 iOS 時間欄與日期欄再次重疊截字（v1.3 實測已修復）

* **現象**：iPhone 打開編輯／補錄彈窗時，左邊 `<input type="time">`（「上午11:18」）凸過界撞入右邊日期欄，令 `2026年12月1日 (二)` 被切走成 `2026年12月1日 (...`。
* **真正成因**：iOS Safari 原生時間輸入框內置最低闊度約 180px，喺 390px 手機強行 2 欄並排（每欄僅 ~165px）必定溢出重疊。
* **修復方法（`styles.css`）**：獨立區分 `.modal-grid-datetime`，於 `< 520px` 手機強制單欄上下分列（各自佔 100% 闊度），平板與電腦（`>= 520px`）才恢復左右並排，全站零重疊。

## 14. 長列表頁要碌返最頂先揀到日期／篩選，且切換生長指標彈返頂（v1.3 實測已修復）

* **現象**：
  1. 喺時間線、過往清單、圖表、成長檔案碌落底後，想轉日子或切篩選要由底慢慢碌返最頂。
  2. 喺圖表頁切換「體重 → 身高 → 頭圍」時整頁重繪，畫面即時彈返上頁頂。
* **修復方法（`styles.css`＋5 個模組）**：
  * 建立通用 `.tab-panel.is-fixed-scroll` 佈局（固定 `.panel-fixed-top`＋獨立滾動 `.panel-scroll-body`），套用於 **時間線、過往清單、圖表、成長檔案及獨立生長百分位曲線**，並記憶 `savedScrollTop` 確保打剔／編輯後穩坐原地。
  * 將生長曲線抽出為獨立模組 **`modules/mod-growth-chart.js`**，指標與視窗切換改為原地局部更新零跳動。

## 15. 手機單手首屏睇唔到儲存掣 vs 電腦 1920px 大芒顯示偏細（v1.3 實測已修復）

* **現象**：手機端標題列換成兩行且卡片偏鬆，要向下拉先撳到「✅ 儲存今餐食奶記錄」；同時電腦大芒因沿用 780px 窄欄與手機字級，畫面顯得過細。
* **修復方法（`styles.css`）**：
  * 手機端強制頂部單行不換行並壓縮首屏垂直間距，回歸「一拎上手免捲動即撳儲存」初心（維持輸入框 `>= 16px` 防 iOS 縮放）。
  * 專為 **`@media (min-width: 900px)`** 加入電腦大芒適配：主內容放闊至 **`1040px`**、基準字體放大、底欄 5 粒掣置中對齊、日常圖表自動 2 欄並排。

## 16. Google Drive 安撫音檔庫顯示「暫時未有音檔」＋ 2 小時 500MB 大音檔問題（v1.3 實測已解決）

* **現象**：
  1. 已喺 Google Drive `BB成長記錄_安撫音檔` 放入 `.m4a` 音檔，但 App 按「🔄 整理清單」仍顯示「暫時未有音檔」。
  2. 手上真實環境音檔長達 2 小時（~500 MB），超出 Apps Script 7 MB 傳輸上限且手機瀏覽器解碼會爆記憶體。
  3. 數學合成安撫聲聽感偏人工，不適合實戰使用。
* **真正成因與已驗證解決方案**：
  1. **後端版本過舊**：直接開啟 `/exec` 網址檢查發現仍行緊 `"version":"v1.0"`（未包含 `listAudio / getAudio` API）；於 Apps Script 覆蓋 `v1.2` `Code.gs`（保留原 `FAMILY_SECRET`）並部署「新版本」後即刻正常讀取。
  2. **大音檔 30 秒裁剪＋2 秒自動無縫循環**：喺 Windows 用 `ffmpeg -ss 00:05:00 -t 60 -i "原檔.m4a" -vn -c:a aac -b:a 96k "noise_60秒.m4a"` 擷取中間 60 秒（500 MB 秒變 **~723 KB**）；同時於 `core/whitenoise-engine.js` 加上 **`makeSeamlessAudioBuffer()` 2 秒等功率首尾交疊融合**，播通宵完全聽唔出循環接位。
  3. **介面重整**：於 `modules/mod-whitenoise.js` 移除 5 種離線合成聲與相關字眼，將 **Google Drive 私人安撫音檔庫** 升上頂替成主力播放庫。

## 17. `manifest.webmanifest` 誤帶 `.md` 副檔名（v1.3 上傳前實測攔截）

* **現象**：下載純文字設定檔後副檔名變成 `manifest.webmanifest.md`（且 Markdown 匯出有機會混入 `\[` 反斜線），導致瀏覽器搵唔到 PWA 設定檔。
* **解決方法**：上傳 GitHub 前務必確認檔名為純 **`manifest.webmanifest`**（無 `.md`）且入面為標準 JSON（`"icons": [` 無反斜線）；授權檔亦建議命名為標準 **`LICENSE`**。

## 18. 全面代碼審查加固：輪詢重寫試算表、雙向連動疊加、弱網白屏與列印漏事件（v1.3.1 已修復）

* **審查發現與修復重點**：
  1. **後端每 8 秒輪詢無條件清空重寫 `State` 分頁＋重複上下傳全量記錄**：`Code.gs` 加入 `isStateEqual_` 比對與 `recordsUnchanged` 摘要快篩；`sync.js` 本機無異動時免傳全量記錄陣列，大幅減省流量與 Apps Script 鎖定時間。
  2. **疫苗連動記錄往返編輯疊加 `'48H反應：'`＋單邊刪除不同步**：新增 `applyLinkedRecordEditToGrowth()` 與 `applyLinkedRecordDeleteToGrowth()`（連 8 秒復原支援），確保成長檔案與時間線／過往清單雙向完全一致。
  3. **弱網「假連網」卡白屏＋工具大堂播放時高頻重建 DOM**：`sw.js` 加入 3.5 秒 `AbortController` 逾時快退離線快取；`mod-more.js` 改為局部更新文字節點防吞掣；換片相片改為 `URL.createObjectURL` 單次壓縮直存。
  4. **覆診列印隱藏時間線事件**：將 `mod-timeline.js` 全部 inline style 抽回 `styles.css`，並於 `@media print` 豁免 `.tl-event-btn` 與 `.tl-sleep-cont-btn`，確保列印 24H 時間線完整呈現全日記錄。
  5. **防升級瞬間「新 JS ＋ 舊 CSS」混載（Version Skew）＋ 未設出生日曲線置中**：`index.html` 與動態 `import()` 統一加上 `?v=` 版本參數，配合 `sw.js` 安裝時 `new Request(url, { cache: 'reload' })` 繞過舊 HTTP 快取；同時修正 `mod-growth-chart.js` 未設出生日時只按實測數據置中計算 Y 軸範圍，防止單一數據點跌出可視範圍。

## 19. 尿片存貨雙機離線同時換片撞數、改備註誤扣與 60 日封存跳數預防（v1.4 架構內建防禦）

* **潛在風險**：若存貨直接以 `pieces = pieces - 1` 儲數，兩部電話離線各記一次換片再同步時會互相覆蓋漏扣 1 片；修改舊換片相片／備註亦會誤扣多次；而以時間戳對數時若執行 60 日舊記錄封存清理，舊換片被移走會令剩餘片數無故彈高。
* **根治方案（`core/utils-diaper.js`＋`core/sync.js`）**：
  1. 採用 **`basePieces`（基準片數）＋`baseAnchorMs`（基準時間戳）** 即時計算剩餘片數：無論幾多部電話離線記換片、改備註、刪記錄或按 8 秒復原，對數結果永遠 100% 一致且零重覆扣。
  2. `mergeDiaperTracker` 對格價清單同存貨清單採取 **逐項 ID 獨立合併**，A 機入格價與 B 機改存貨互不覆蓋。
  3. 於執行 60 日雲端封存（`archiveToDriveAndPurge`）前自動呼叫 `advanceDiaperStockCheckpoint()`，先將封存線前已用片數結算寫入 `basePieces` 並推進基準時間，確保封存後片數分毫不差。

## 20. 尿片「直接改總片數」與「按此價加存貨」彈窗空白無內容（v1.4.1 已修復）

* **現象**：喺尿片存貨倉撳「✏️ 直接改總片數」或格價表撳「🛒 按此價加存貨」時，彈窗得標題同關閉掣，中間內容空白冇反應。
* **真正成因**：`core/shell-ui.js` 嘅 `openDynamic()` 預期接收 `content` 參數，但 `modules/mod-diaper.js` 誤傳 `bodyNode`，令表單節點未掛載入彈窗內。
* **修復方法**：`modules/mod-diaper.js` 統一改傳 `content`，並於 `core/shell-ui.js` 內防禦性同時支援 `content || bodyNode`（已納入 `tests/tests.js` Test 53 防迴歸）。

## 21. iPhone 15 Pro 底欄懸空唔貼底（v1.4.4 已修復）

* **現象**：喺 iPhone 15 Pro（主畫面 PWA 或 Safari）打開「快記」等分頁時，底部 5 個分頁導覽列（`.bottom-nav`）會浮喺畫面半空，下面出現一條空白底邊。
* **真正成因**：`.app-shell` 設定咗 `container-type: inline-size`；喺 CSS 規範下，容器查詢屬性會產生 layout containment，令 `.app-shell` 變成內部 `position: fixed` 元件（`.bottom-nav`）嘅定位基準。當內容高度未滿一屏時，`bottom: 0` 會貼喺 `.app-shell` 底部而唔係手機螢幕最底。
* **修復方法**：將 `container-type: inline-size` 移落 `.main-content`（裡面冇 `position: fixed` 元件），並為 `.app-shell` 補上 `min-height: 100dvh`，`.bottom-nav` 即重新貼實手機螢幕最底。

## 22. iPhone Pro / Pro Max（Safari）首屏超出高度、儲存大掣被底欄遮住／要上下碌（v1.4.5 已修復）

* **現象**：喺 iPhone Pro（`393px` 闊）同 Pro Max（`430px` 闊）用 Safari 打開「快記 → 食奶」分頁時，雖然底欄已貼底，但底部「✅ 儲存今餐食奶記錄」大掣仍被 `.bottom-nav` 遮住或要上下碌先撳到。
* **真正成因**：iPhone Safari 扣除頂部 Dynamic Island／狀態列與底部網址列後，實際可用高度僅約 `660–715px`（Pro）及 `760–810px`（Pro Max）。單靠闊度 `clamp(...vw)` 放大字體與按鈕時，垂直總高度會撐高至約 `722px`，超出 Safari 首屏可用高度。
* **修復方法（`base.css`）**：為 `.app-shell` 保留 `padding-block-end: calc(var(--nav-tab-min-h) + 10px + env(safe-area-inset-bottom))`，並新增高度感知規則 `@media (max-width: 520px) and (max-height: 820px)` 收緊 `--content-gap: 4px`、`--card-pad-y: 6px`、`--tap-size: 38px`、`--tap-size-lg: 44px` 及各分條內距，令「食奶」首屏保持約 `594px` 一頁睇晒免捲動。

## 23. 取消疫苗／發展剔選後仍顯示「有成長檔案」，且缺少一鍵清空入口（v1.4.5 已修復，2026-12-06）

* **現象**：喺 iPhone Chrome 取消疫苗剔選後，去「● 雲端同步」仍見到「X 項成長檔案」，無法徹底歸零。
* **真正成因**：
  1. `modules/mod-growth.js` 取消剔選時只將項目改為 `status: 'pending'` 並保留 `deletedAt: null` 留喺 IndexedDB。
  2. `core/db.js` 嘅 `getStorageReport()` 統計所有 `!g.deletedAt` 項目，令未完成嘅預設疫苗／發展項目繼續計數。
* **修復方法**：
  1. `modules/mod-growth.js` 取消公家疫苗與發展里程碑剔選時改為寫入 `deletedAt`，並由 `core/db.js` 只統計 `!g.deletedAt && (g.kind === 'solid' || g.isCustom || g.done)`。
  2. 於「● 雲端同步」新增 **`🗑️ 一鍵清空所有成長檔案`**（`index.html`、`core/shell-ui.js`、`core/app-shell.js`、`core/shell-modals.js`），經二次確認後軟刪除全部成長項目與 `gr_rec_*` 連動記錄並同步清除 Google 試算表 `Growth` 分頁。

## 24. 尿片格價與存貨長期累積令 `State` 單格 JSON 過長及逼近 50,000 字元上限（v1.4.5 已優化，2026-12-06 ~ 2026-12-07）

* **風險**：`server/Code.gs` 原先將整個 `diaperTracker` 壓縮成 1 格儲存於 `State` 分頁，隨格價網址與存貨增多會變得難以閱讀，並有撞到 Google 試算表單格 50,000 字元上限風險。
* **解決方案（`server/Code.gs`）**：新增獨立 **`Diaper`** 分頁（一筆一行，含 `id`、`rowType`、`brand`、`series`、`diaperKind`、`size`、`summary`、`sourceOrPack`、`updatedAt`、`deletedAt`、`json`），同步時自動將舊 `State` 資料無損搬遷至 `Diaper` 分頁，`State` 僅留輕量開關設定（`sheetBacked: true`），同時保留 `backup-latest.json` 完整快照還原能力。

## 25. WhatsApp 複製 `BBSYNC1:` 邀請碼連同內容被轉為全細楷導致無法解碼（v1.5.4 已徹底修復，2026-12-20）

* **真正成因**：`BBSYNC1:` 含冒號 `:` 會觸發 iOS / WhatsApp 連結辨識並將整段轉成細楷；而舊版 Base64 編碼區分大細楷，轉細楷後即時損毀。
* **修復方法（`core/utils-views.js`）**：升級為 **`BBSYNC2-`**（改用橫線 `-`＋完全唔分大細楷嘅 **Base32 編碼**），全細楷貼入仍可 100% 還原網址與大細楷／中文密碼，並保留舊版 `BBSYNC1:` 兼容與重產提示（已納入 `tests/tests.js` Test 15）。

## 26. 瀏覽器／Service Worker 仍食住舊 HTTP 快取令「食奶快記」未即時顯示新標籤（v1.5.4 已修復，2026-12-20）

* **真正成因**：`sw.js` 攔截有網請求時預設使用瀏覽器 HTTP 快取，若用戶清除網站資料時未剔選「取消註冊 Service Worker」，舊快取模組可能繼續生效。
* **修復方法（`sw.js`）**：於 `fetchWithTimeout()` 內明確加上 `cache: 'no-cache'`，有網時一律向伺服器核對最新檔案，無網則平滑回退離線快取。

## 27. 時間線「📊 24小時作息」每日標題顯示 `NaN/NaN (undefined)`（v1.5.4c 已修復，2026-12-20）

* **真正成因**：`modules/mod-timeline.js` 嘅 `formatShortDateWithWeekday()` 誤將 `parseLocalDateKey()` 回傳嘅 `Date` 物件當成 `{ y, m, d }` 讀取。
* **修復方法**：直接讀取 `d.getMonth() + 1`、`d.getDate()` 與 `d.getDay()`，回復正常顯示（例：`12/20 (週日)`）。

## 28. 圖表「每日換片（濕片／大便）」卡片喺寬芒變成其他卡片 2 倍闊（v1.5.5 已修復，2026-12-21）

* **真正成因**：`charts-growth.css` 設有寬芒規則 `.charts-stack > .chart-card:last-child:nth-child(odd) { grid-column: 1 / -1 }`；圖表原本共 5 張卡（單數），導致最後嘅換片卡橫跨兩欄。
* **修復方法（`modules/mod-charts.js`）**：將圖表拆成 3 個細分頁，令 `🍼 奶與換片` 與 `💤 睡眠與體溫` 各佔 **2 張卡（雙數）**，所有卡片大細回復一致。

## 29. 補錄彈窗撳「★ 設為預設」奶量掣後文字未即時更新（v1.5.5 已修復，2026-12-21）

* **真正成因**：原本撳完觸發整組 `renderEditDynamicFields()` 重繪，容易令用戶以為未生效或影響輸入焦點。
* **修復方法（`core/shell-modal-edit.js`）**：改為直接原地更新掣面文字為 `★ 已設預設（X ml）`，並保留原本輸入內容。

## 30. 過往清單搜尋框於 iPhone 筆劃輸入法打唔到字（變 `丿丿乛乛`）及聚焦時右邊被切出界（v1.5.6 已修復，2026-12-22）

* **真正成因**：① `onInput` 每次都呼叫 `render(false)` 重建整個 `<input>`，打斷 iOS 中文組字緩衝；② `.hist-search-input` 字體為 `0.85rem`（小於 16px），觸發 iOS Safari 聚焦自動放大。
* **修復方法（`modules/mod-history.js`、`base.css`）**：搜尋改為局部更新清單／筆數／清除掣並加 `compositionstart`/`compositionend` 保護；CSS 改為 `flex: 1; min-width: 0; font-size: 16px`。

## 31. 快記「筆記」打字或語音聽寫中途突然彈走兼冇晒字（v1.5.6 已修復，2026-12-22）

* **真正成因**：背景同步完成觸發 `mod-record.js` 成頁重畫，踢走輸入框與鍵盤；而「更多」面板輸入值未有草稿暫存。
* **修復方法（`modules/mod-record.js`、`modules/mod-record-panels.js`）**：`sync_merged` 時若正輸入／錄音或開住「更多」輸入面板，只局部更新計時與底部預覽列；並將「更多」輸入即時寫入 `bb_more_drafts_v1` 草稿，儲存後先清空。

## 32. 當日覆診（例：09:15）過咗鐘後仍重複彈窗提醒（v1.5.6 已修復，2026-12-22）

* **真正成因**：① `getUpcomingDoctorAppointments()` 只判斷日期 `daysLeft >= 0`，未檢查實際時間；② 關閉記錄只存於記憶體 `Set`，切走 PWA 重開即遺失。
* **修復方法（`core/utils-views.js`、`modules/mod-record.js`）**：加入 `r.timestamp <= now` 過時即濾；關閉狀態改寫入 `localStorage`（`bb_appt_dismissed_v1`，綁定記錄 ID＋預約時間＋今日日期）並自動清理舊日期鍵值。

## 33. Google 雙雲端頻繁顯示「同步異常」（v1.5.6 已優化，2026-12-22）

* **真正成因**：原本 15 秒待機／8 秒計時輪詢太密、逾時僅 15 秒，加上 iOS 切走 App 中斷連線，單次失敗即刻轉紅燈。
* **修復方法（`core/sync.js`）**：放寬輪詢至待機 45 秒／計時中 15 秒、逾時延至 25 秒、連續失敗 2 次先轉「同步異常」並退避重試（最高 180 秒）；背景隱藏時嘅靜默中斷唔計失敗。

## 34. v1.5.7 同步拋出 `Can't find variable: localTimers` 及 `stack.size is not a function`（v1.5.7b 已修復，2026-12-22）

* **真正成因**：① `core/sync.js` 比較 `stateChanged` 時誤寫未定義變數 `localTimers` 等（應為 `latestLocal.*`），加上新版 Cache-First `sw.js` 留住舊快取令部分裝置持續報錯；② 清理死碼時誤刪 `createModalStack().size()`（`tests/tests.js` 第 28 項使用中）。
* **修復方法（`core/sync.js`、`core/shell-ui.js`、`sw.js`）**：全部改回 `latestLocal.*`、補回 `size: () => stack.length`，並遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7b` 強制所有裝置更新。

## 35. iPhone 換片附相後撳「即時記錄換片」冇反應或記唔到（v1.5.7b 已修復，2026-12-22）

* **真正成因**：① iPhone 開相機／相簿返 App 會觸發 `visibilitychange` 背景同步，`mod-record.js` 未保護換片附相狀態而重畫表單吞走點擊；② iOS WebKit 有機會喺背景強制關閉 IndexedDB 連線，原本冇 `onclose` / 自動重連；③ 壓相與儲存期間無按鈕狀態、錯誤文字被相片預覽推走睇唔到；④ Canvas 未釋放記憶體且 `createObjectURL` 失敗無 `FileReader` 後備。
* **修復方法（`core/db.js`、`core/photo.js`、`modules/mod-record.js`、`modules/mod-record-panels.js`）**：加入 `onclose`/`onversionchange`＋`withDbRetry` 自動重連並如實回傳寫入失敗；壓相釋放 Canvas 並加 `FileReader` 後備；換片附相／壓縮中／儲存中保護表單唔被同步重畫；補齊「壓縮中／儲存中」按鈕狀態、即時清空 `input.value` 及錯誤 Toast。

## 36. 其他手機打開「快記」覆診提醒彈窗空白無內容，兼每轉一頁重複彈出（v1.5.7d 已修復，2026-12-22）

* **真正成因**：① `modules/mod-record.js` 改用 `ctx.openDynamicModal()` 時誤傳 `bodyEl`，但 `core/shell-ui.js` 嘅 `openDynamic()` 只讀取 `content` 或 `bodyNode`，令彈窗內文同底部「查看／改期」「我知道了，關閉」按鈕全部消失；② 用戶只能按右上角 `✕`、背景或 `Esc` 關閉，而 `showApptReminderModal()` 冇傳 `onClose` 回呼，關閉狀態唔會寫入 `bb_appt_dismissed_v1`；③ `render()` 每次重繪（包括切換食奶／瞓覺／換片／體溫生長／更多）都直接再呼叫彈窗且無防重入／其他彈窗檢查。主手機因舊版已記低當日已讀 key 所以未即時重現。
* **修復方法（`core/shell-ui.js`、`core/app-shell.js`、`modules/mod-record.js`、`sw.js`）**：`openDynamic()` 兼容 `bodyEl`、回傳開啟結果並覆寫 `entry.onClose` 防舊回呼殘留；`appContext` 補出 `hasOpenModals()`；提醒改傳 `content`、`focusEl` 同 `onClose`（任何方式關閉都寫入當日已讀），並由 `render()` 移至 `mount()`、`visibilitychange` 及 `sync_merged`/`backup_restored` 檢查；同步遞增 `CACHE_NAME` 至 `baby-tracker-shell-v1.5.7d` 及對齊 `index.html` 殘留嘅 `app-shell.js?v=1.5.7b`。

## 37. 新生兒待辦清單打剔慢，需等待雲端同步完成先顯示剔號（v1.5.7l 已修復，2026-12-28）

* **真正成因**：① `modules/mod-newborn-todo.js` 嘅 `saveNewbornTodos()` 儲存完本機 IndexedDB 後漏咗呼叫 `render(true)`，而 `core/app-shell.js` 嘅 `updateBagChecklist()` 亦無通知重繪，令畫面要等到雲端同步覆返嚟觸發 `sync_merged` 時先出現剔號（離線直頭唔郁）；② `core/sync.js` 預設只等 `600ms` 就同步一次，且延遲分支漏傳 `skipPhotos: true`，連續打剔易密密觸發同步；③ `localMutatedDuringFlight` 未涵蓋 `bagChecklist` 等單例狀態 `updatedAt`。
* **修復方法（`modules/mod-newborn-todo.js`、`core/app-shell.js`、`core/sync.js`、`core/utils-views.js`）**：`saveNewbornTodos()` 儲存後即刻 `render(true)`，`onDataChange()` 只於外部 `sync_merged` / `backup_restored` 重畫；`updateBagChecklist()` 改用單調遞增 `updatedAt` 並以 `delayMs: 2500` + `skipPhotos: true` 合併連續打剔；`core/sync.js` 新增 `pendingUploadPhotos` 保護及單例狀態 flight 偵測補同步；同時新增每項待辦獨立「備註」編輯彈窗與底部選填備註，上限放寬至 `120` 字。

## 38. iOS 補錄食奶輸入 ml 後再改時間／誤觸切換掣時，奶量偶爾彈返預設值（v1.5.7m 已修復，2026-12-30）

* **真正成因**：① `core/shell-modal-edit.js` 嘅 `editState` 未暫存當次彈窗輸入嘅 `ml` 數，每次重畫 `renderEditDynamicFields('feed', record)` 都會用 `record.amountMl` 或 `Utils.getDefaultMilkMl()` 重建 `#edit-feed-ml`；② 「🍼 飲奶量 (ml)」／「🤱 親餵」掣緊貼時間捲輪下方且無同模式早退保護，iOS 17 收起原生時間捲輪時誤觸一下即觸發整組重畫並抹走已輸入奶量；③ 親餵邊（左邊／右邊／兩邊）掣亦會觸發整組重畫。
* **修復方法（`core/shell-modal-edit.js`）**：`editState` 新增僅限當次彈窗有效嘅 `feedAmountMl`（開彈窗或切換類別時重設為預設值，關閉取消唔寫入儲存或殘留）；`input` / `change` / 快捷 ml 掣及切換至親餵前同步寫入 `feedAmountMl`；「飲奶量／親餵」加同模式早退保護；「親餵邊」改為原地更新 `aria-pressed` 唔再重建時間欄位。

## 39. iOS 主畫面 PWA 卡死舊版需重加、成長檔案缺快捷備註及泵奶「自訂」框拉寬（v1.5.7t 已修復，2026-12-30）

* **現象**：① iPhone 主畫面 PWA 重開多次仍停於舊版，需刪除並重新加入主畫面先升到 `v1.5.7s`；② 「快捷備註與常用設定」內已有 `里程碑／加固／打針` 分類，但成長檔案實際畫面未顯示快捷掣；③ 泵奶拉桿每格「自訂」輸入框被拉寬至整行，把 `ml` 擠落下一行。
* **真正成因**：① iOS 主畫面 PWA 擁有與 Safari 獨立嘅儲存與 Service Worker 容器，加上舊 `sw.js` 用 `toCleanCacheKey()` 斬走 `?v=` 版本參數（令舊 SW 攔截新版 JS/CSS 派錯舊快取）、全量 `Promise.all` 預快取偶發超時即放棄升級，以及 `core/app-shell.js` 未設 `{ updateViaCache: 'none' }` 與 `controllerchange` 自動刷新／提示；② `modules/mod-growth.js` 與 `modules/mod-growth-vaccine.js` 未呼叫 `createQuickNoteTagsWidget()`；③ `base.css` 全域 `input[type="text"]` 權重（`0,1,1`）蓋過 `.pump-step-input`（`0,1,0`）。
* **修復方法（`sw.js`、`core/shell-ui.js`、`core/app-shell.js`、`modules/mod-growth.js`、`modules/mod-growth-vaccine.js`、`base.css`）**：改用 `toVersionedCacheKey()` 保留 `?v=` 鍵、拆開核心／可選資源預快取並補齊 `SKIP_WAITING`；新增 `setupServiceWorkerUpdates()`（`updateViaCache: 'none'`＋切回前景 `update()`＋安全自動刷新或「🆕 偵測到新版本・按此更新」Toast）；補齊 `more:solid`、`more:milestone`、`more:vaccine` 快捷備註掣；提高 `.pump-step-bar .pump-step-input` 權重並設 `flex: 0 0 58px`；同時將日常護理／沖涼／出牙拆分為可自訂多選項目（`:detail`）與零重複特別備註，並清理泵奶冗餘標籤。

## 40. 2 層權限升級期間嘅舊後端兼容與家人遮蔽 `newbornTodos` 防覆寫（v1.5.8 預防性設計，2026-12-31）

* **潛在風險**：① 若前端先上 `v1.5.8` 而 `server/Code.gs` 仍停留於舊版，或尚未設定 `ADMIN_PASSWORD`，舊版 GAS 會把未知 `action` 當成普通同步回傳 `ok: true`（但無 `serverAuth`），若前端未檢查會誤以為解鎖成功或把所有手機意外鎖死；② 當啟用「隱藏新生兒待辦清單」後，後端會將回傳畀家人手機嘅 `newbornTodos` 遮蔽為 `[]`，若家人編輯「媽媽袋清單」並上傳整個 `bagChecklist` 物件，無保護嘅後端會用 `[]` 蓋走管理員嘅真實待辦清單；③ 遠端套用 `quickSettings` 時若觸發本地 dirty event，會引發雙機無限同步迴圈。
* **修復／防禦方法（`core/utils-views.js`、`core/sync.js`、`server/Code.gs`、`core/app-shell.js`）**：① `computeEffectivePermissions()` 規定必須同時滿足 `syncConfigured && serverSupportsRoles && adminConfigured && cfg.enabled && !isAdmin` 才生效，預設一律 `open`；`verifyAdminPassword()` 與 `saveRoleConfigToCloud()` 明確檢查 `res.serverAuth.supportsRoles === true`；② `server/Code.gs` 新增 `mergeBagChecklist_(serverBag, clientBag, allowTodoWrite)`，當 `!allowTodoWrite` 時保留伺服器原有 `newbornTodos` 與 `newbornTodosInitialized`，絕不被家人手機覆寫；③ `applyQuickSettingsToLocal()` 全程包住 `isApplyingRemoteQuickSettings` 旗標，阻止套用遠端快捷設定時反向派發 `QUICK_SETTINGS_DIRTY_EVENT`。