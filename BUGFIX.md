# BB成長記錄表 — 問題排查與修復紀錄 (BUGFIX)

> **用途**：記錄專案由 `v0.5` 到 `v1.1` 實測期間曾經出現嘅問題、真正成因同已驗證嘅解決方案，方便日後自己同協助維護嘅 AI 快速翻查，避免重覆踩坑。
> **最新更新日期**：2026-12-02（對應版本 `v1.1`／快取 `v1.1.2`）

---

## 1. 編輯換片記錄後相片連結消失＋補錄換片未支援影相與小便顏色（v0.6 → v0.7 已修復）
- **現象**：
  1. 喺主頁即時記錄換片並附上相片（已成功上傳 Google Drive）後，只要去「過往清單」或「24H 時間線」按「改」修改時間或備註，儲存後筆記錄嘅 `📷` 按鈕就會消失（Drive 入面張相仲喺度，但記錄表搵唔返）。
  2. 按「補錄換片」時介面仍係舊版下拉選單，冇小便顏色／深黃 🚨 警報，亦冇得影相／揀相。
- **真正成因**：`v0.6` 升級時只改咗分頁一 `page-record.js`，漏咗同步升級 `page-history.js` 嘅編輯／補錄表單，導致送出 `draft` 時冇帶返 `existing.photoId` 同 `urineColor`，儲存時被標準化函式洗走或重置。
- **修復方法（v0.7 起沿用至 v1.1）**：
  - 換片編輯／補錄表單與主頁即時記錄 100% 睇齊，並預設 100% 保留原本 `photoId`（除非用戶明確按「移除相片」）。
  - 抽出共用 `loadPhotoDataUrl(photoId)` 統一由本機 `IndexedDB` 或 Google Drive 讀取；**無須改動 `Code.gs`**。

---

## 2. Google Drive 影相上傳及跨機睇相報錯：`DriveApp.getFoldersByName` / `DriveApp.createFolder` 權限不足（v0.6 實測）
- **現象**：電話 A 影完相本機睇到（讀本機 `IndexedDB`），但 Google Drive 見唔到 `BB成長記錄_換片相片` 資料夾；電話 B 按 `📷` 彈紅字 `You do not have permission to call DriveApp.getFoldersByName` 或 `DriveApp.createFolder. Required permissions: https://www.googleapis.com/auth/drive`。
- **真正成因**：
  1. 早期部署 `Code.gs` 只授權過 Google 試算表權限；後來貼入新版 `Code.gs` 並只執行 `doGet` 時，因 `doGet` 冇呼叫 `DriveApp`，Google 唔會主動彈出完整 Drive 權限審查視窗。
  2. 只執行 `DriveApp.getFoldersByName` 亦只會觸發唯讀權限，未涵蓋建立資料夾同寫入檔案嘅 `DriveApp.createFolder` 完整權限。
  3. 喺「管理部署作業」揀完「新版本」後，必須拉落最底按藍色 **「部署」** 掣先會真正發佈生效。
- **解決方法（已驗證成功）**：
  1. 喺 Apps Script 臨時加入並執行一次包含 `DriveApp.createFolder('BB成長記錄_換片相片')` 嘅測試函式，完成「進階 → 前往……（不安全）→ 允許」完整 Drive 權限授權。
  2. 刪走臨時測試函式、儲存，喺「管理部署作業」→ 編輯 → 揀「新版本」→ 按最底藍色 **「部署」** 完成發佈。
  3. 喺電話 A 按「🔄 立即同步」補傳，再到電話 B 按「🔄 立即同步」即正常跨機睇相。
- **長期預防鐵則**：`v1.0` 及之後版本嘅 `Code.gs` 嚴格只使用既有 `SpreadsheetApp` 與 `DriveApp` 服務，不引入 `ScriptApp` 等新權限，確保日後每次升級只需部署「新版本」即可免重新授權。

---

## 3. `tests.html` 版本號斷言紅字（v0.6 → v0.7 已修復，並設常規檢查）
- **現象**：升級新版本後開 `tests.html`（就算開無痕視窗），版本號測試依然顯示紅字（例：`Expected "v0.5", got "v0.6"`）。
- **真正成因**：改版時漏咗同步更新 `tests/tests.js` 內嘅預期版本字串。
- **預防措施**：每次發佈新版本必須同步檢查並對齊 5 個位置：`core/utils.js`（`APP_VERSION`）、`index.html`、`sw.js`（`CACHE_NAME`）、`tests.html` 及 `tests/tests.js`。

---

## 4. Service Worker 舊快取導致新舊檔案混載（v0.5 → v0.6 已修復，v1.0 擴充預快取）
- **現象**：更新 GitHub Pages 後即刻開網頁，有機會出現部分檔案已係新版但核心 JS 仲讀緊舊快取，導致畫面異常或測試失敗。
- **修復方法**：
  - `sw.js` 採用 **Network-First（有網優先下載最新檔案，斷網自動回退離線快取）**。
  - 每次更新必須遞增 `sw.js` 頂部嘅 `CACHE_NAME`（現已升至 `baby-tracker-shell-v1.1.2`），並於安裝階段預快取全部 `core/` 與 `modules/` 檔案，確保離線切換分頁不斷鏈。

---

## 5. 編輯換片彈窗自動彈出縮圖＋多層彈窗誤關底層視窗（v0.8 已修復，v1.0 承襲）
- **現象**：
  1. 點入編輯換片記錄時畫面會直接彈出便便相縮圖，喺公眾場合較尷尬。
  2. 於編輯框或當日換片相簿入面開大圖睇相後，按返回或 `Esc` 會連底層編輯框一併關閉；同時一次過並行讀取多張 Drive 相片亦容易觸發 Apps Script 鎖定排隊逾時。
- **修復方法**：
  - 編輯換片預設隱藏縮圖，改以 **`📷 更換相片｜👁 睇相｜移除相片`** 按需開啟全尺寸高清大圖。
  - 引入 **`modalStack` 彈窗堆疊** 與分層 `z-index`（相簿 Layer 1 → 高清睇相 Layer 2 → 確認視窗 Layer 3），關閉最上層大圖後準確返回底層視窗；當日相簿改採**由早到晚順序載入**，徹底避免 Apps Script 鎖定衝突。

---

## 6. 成長檔案記錄未連動至時間線／過往清單＋快記入口重複（v1.0 實測微調已修復）
- **現象**：
  1. 初版 `v1.0` 喺快記「更多」同時保留咗「打針／加固」同跳去「成長檔案」橫幅，造成重複入口。
  2. 喺成長檔案填寫打針、里程碑或加固試食後，只存喺 `Growth` 分頁，冇顯示於 **24H 時間線** 同 **過往清單**；且初版簡化咗 `v0.9` 加固試食嘅快捷食材與致敏原欄位。
- **修復方法**：
  - 還原 `v0.9` 完整加固試食欄位（12 種快捷食材、6 種質地份量、7 大致敏原、試食第 N 日與統計摘要）。
  - 隱藏快記「更多」內獨立嘅打針／加固項目，合併成單一 **`🌱 打針／加固`** 按鈕直達成長檔案；底欄第 5 格釋出為純預留擴充嘅 **`⋯ 更多`**（`modules/mod-more.js`）。
  - 於 `core/utils.js` 建立確定性 ID（`gr_rec_<growthId>`）嘅 `buildLinkedRecordFromGrowth()` 橋接機制，所有成長項目新增、修改或取消打剔均自動雙向同步至日常 `records`（即時呈現於時間線及清單且絕不重複）。

---

## 7. 手機與電腦嘅日期選擇器顯示格式不一致（v1.1 已修復）
- **現象**：同一個網頁，手機（香港中文系統）日期欄顯示 `2026年12月2日`，但電腦（英文系統或美式地區設定）會強制顯示 `12/02/2026`，容易睇錯月同日。
- **真正成因**：瀏覽器原生 `<input type="date">` 嘅顯示格式由作業系統／瀏覽器地區語言決定，唔會理會 HTML 嘅 `lang="zh-Hant-HK"`。
- **修復方法（v1.1）**：
  - 新增 `formatDateChineseWithWeekday()` 與 `createUnifiedDateInput()` 共用元件，表面統一顯示香港中文格式 **`2026年12月2日 (三)`**，透明覆蓋原生日期輸入框以保留點擊彈出原生月曆嘅流暢手感，全站時間線、過往清單、編輯彈窗、相簿與成長檔案 100% 一致。

---

## 8. `v1.1` 啟動卡死於「正在啟動統一 IndexedDB 資料大腦…」＋`tests.html` 仍停於舊版 19 項（v1.1 實測 → 已修復）
- **現象**：
  1. 升級 `v1.1` 上傳後，主頁停喺「正在啟動統一 IndexedDB 資料大腦…」冇反應。
  2. 打開 `tests.html` 依然只見舊版 19 項測試，未見 `v1.1` 新增嘅第 20–22 項。
- **真正成因**：
  1. 生成 `v1.1` 局部修補時，`index.html` 與 `core/app-shell.js` 中間部分事件綁定與彈窗標籤意外截斷，導致 ES Module 載入出現語法錯誤而無法執行 `bootstrap()`。
  2. 兩層資料夾架構下，自動化測試檔位於子資料夾 **`tests/tests.js`**；喺 GitHub 網頁版上傳若直接拖去根目錄，唔會覆蓋到 `tests/` 入面嘅舊檔。
- **修復與上傳核對要點**：
  - 輸出完整版 `index.html` 與 `core/app-shell.js` 並遞增 `sw.js` 快取版本。
  - 上傳 GitHub 時必須核對路徑：**根目錄**（`index.html`、`styles.css`、`sw.js`、`tests.html`）、**`core/`**、**`modules/`**、**`tests/tests.js`**；完成 Actions 部署後按 `Ctrl + F5` 強制重整確認頂部版本徽章與 `tests.html` 顯示 **22 / 22 PASS (v1.1)**。
  - 另於 `styles.css` 第一行加上統一版本與檔名標題註解，方便開檔即時辨認。

---

## 9. 誤將含真實 `FAMILY_SECRET` 密碼嘅 `server/Code.gs` 上傳至公開 GitHub（安全排錯 SOP）
- **現象**：唔小心將已經改好真實家庭密碼嘅 `Code.gs` 推上公開（Public）GitHub 專案，即使再改返 `123456` 覆蓋上傳，GitHub Commit 歷史紀錄仍會見到舊密碼。
- **風險評估**：`Code.gs` 並無包含 Google 帳號密碼、試算表連結或 `/exec` 同步網址，外人單憑舊字串無法存取資料，但仍應即時作廢舊密碼。
- **已驗證 3 步補救 SOP**：
  1. 打開 Google Apps Script → 將 `FAMILY_SECRET` 改為全新家庭密碼 → 儲存 →「部署」→「管理部署作業」→ 揀「新版本」→ 按「部署」（**舊密碼即時徹底作廢**，`/exec` 網址不變、免重新授權）。
  2. 於 App「雲端同步」輸入新密碼儲存並重發家庭邀請碼予家人。
  3. 直接於公開 GitHub 專案刪除 `server/Code.gs`（網頁版 App 運行時**完全不會讀取** GitHub 上嘅 `Code.gs`，該檔僅作本地及 Apps Script 備份）。

---

## 10. 家庭邀請碼經 WhatsApp 傳送後 `BBSYNC1:` 變細楷 `bbsync1:` 導致驗證失敗（v1.1.2 已修復）
- **現象**：複製出嚟嘅邀請碼明明係大楷 `BBSYNC1:...`，但經 WhatsApp 傳給家人再複製貼入 App 時，開頭變成細楷 `bbsync1:...`（有時仲連埋前後對話文字或隱形字元），App 報錯「邀請碼必須以 BBSYNC1: 開頭」。
- **真正成因**：WhatsApp 同手機系統將英文字加冒號（`BBSYNC1:`）誤當成網址協議（URL Scheme），自動將協議名轉成細楷；而舊版 `decodeFamilyInvite()` 嚴格比對 `indexOf('BBSYNC1:') === 0`。
- **修復方法（v1.1.2）**：
  - 升級 `core/utils.js` 嘅 `decodeFamilyInvite()`：自動清除零寬隱形字元、忽略前綴大細楷（`BBSYNC1:` / `bbsync1:`）及全形冒號（`：`），更支援直接從整段 WhatsApp 訊息氣泡自動抽取出邀請碼並還原 Base64 補位。
  - 於 `index.html` 邀請碼輸入框加上 `autocapitalize="off" autocorrect="off" spellcheck="false"` 防止鍵盤篡改。
  - `tests/tests.js` 第 15 項新增模擬 WhatsApp 細楷＋夾雜中文字串嘅回歸測試，並將 `sw.js` 快取升至 `baby-tracker-shell-v1.1.2`。