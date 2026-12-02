# BB成長記錄表 v1.0（全模組化統一 IndexedDB＋Google 雙雲端免費同步 PWA）— 專案說明書 (README)

> **目前版本**：`v1.0`（全模組化架構正式發佈版｜2026-12-02）｜詳細更新紀錄請查閱 **`UPDATE.md`**｜排錯紀錄請查閱 **`BUGFIX.md`**
>
> **本檔案用途**：同時寫畀 **專案擁有人** 同 **日後協助修改程式嘅 AI**。
> 就算日後開咗全新對話、冇晒之前嘅聊天記錄，只要將成個 GitHub 專案交畀 AI 並講一句「請先閱讀 README.md 及 UPDATE.md，我想改……」，AI 就會即刻掌握 `v1.0` 嘅精簡兩層資料夾結構、單一外殼＋原生 ES Module 動態懶加載機制、統一 `IndexedDB`（`baby-tracker-unified.v1`）資料大腦、成長檔案↔時間線雙向自動連動規則、Google 雙雲端零重授權升級規則，以及不可破壞嘅核心設計。

---

## 1. 專案規格與 `v1.0` 核心架構

* **語言與本土標準**：100% **香港繁體中文**（配合香港新手爸媽及母嬰健康院日常用語：掃風、濕片、便便卡顏色、kg、cm、香港兒童免疫接種計劃）。
* **單一輕量外殼＋原生 ES Module 懶加載 (`import()`)**：
  * 全站維持單一入口 `index.html`，頂部摘要、交更便條、跨分頁常駐計時條、多層彈窗堆疊（`modalStack`）與底部 **5 大分頁導覽列**（`🍼 快記`｜`🕒 時間線`｜`📋 過往清單`｜`📊 圖表`｜`⋯ 更多`）常駐記憶體。
  * 每個分頁與成長檔案均為 100% 獨立模組（`modules/mod-*.js`），**撳到先即時動態載入**；二次切換 0 毫秒秒開，**零閃白屏、計時零中斷**。
  * 底部第 5 格 **`⋯ 更多`**（`modules/mod-more.js`）現階段刻意保持純淨預留（無任何跳轉連結），專為日後擴充全新大型獨立模組而設。
* **成長檔案合併單一入口＋自動連動時間線及過往清單**：
  * 快記主頁「更多」內已移除獨立橫幅，並將原有打針、加固合併為單一綠色高亮入口 **`🌱 打針／加固`**，一撳即入 `modules/mod-growth.js`（零重複入口）。
  * 於成長檔案新增、修改、取消或刪除任何 **疫苗接種**、**發展里程碑** 或 **加固試食**，外殼會透過確定性 ID（`gr_rec_<growthId>`）自動同步至日常 `records`，即時出現於 **24H 時間線** 與 **過往清單**（唔會漏記亦唔會重複）。
* **全面統一 `IndexedDB` 資料大腦（徹底告別 5MB `localStorage` 上限）**：
  * 全部資料收歸單一 `IndexedDB` 資料庫 **`baby-tracker-unified.v1`**（6 個儲存區：`records`、`growth`、`state`、`syncQueue`、`photoCache`、`archiveCache`）。
  * 首次開啟時自動偵測 `v0.9` 遺留嘅 `localStorage`（`baby-tracker.records.v2` 等）與舊版 `IndexedDB`（`baby-tracker-growth.v1`、`baby-tracker-photos.v1`），執行 **無損自動遷移**，舊有記錄與同步設定 100% 保留。
* **零本機備份檔：Google 雙雲端熱冷分離策略**：
  * **免重新授權、免改網址、家人手機免重連**：`server/Code.gs` 嚴格沿用現有 `SpreadsheetApp` 與 `DriveApp` 權限及原有 `FAMILY_SECRET`，只需於 Apps Script 部署「新版本」。
  * **熱資料（日常即時記錄）**：常駐本機 `IndexedDB`（建議保留最近 **60 日**純文字記錄，總容量 **< 1 MB**）與 Google Sheets `Records` 分頁，確保 **0.05 秒秒開、飛行模式照用**，並維持多人即時同步。
  * **冷資料月度封存＋雲端全庫快照直上 Google Drive**：取消本機下載 JSON 備份；可按 **超過 60 日（建議）／180 日／365 日** 將舊記錄由 `Code.gs` 直接按月份寫入私人 Google Drive 資料夾 **`BB成長記錄_雲端資料庫`**（`archive-YYYY-MM.json` 與 `backup-latest.json`），並同步清理本機與試算表（寫入 `purgeMeta` 防止其他家人手機令舊資料回流復活）。日後可於「過往清單 → ☁️ Drive 月度封存」按月份即時拉取翻查，亦可隨時喺電腦入 Google Drive 複製留底。
  * **換片相片管理與空間防護**：離線先壓縮暫存 `IndexedDB`，連網自動上傳至 Google Drive **`BB成長記錄_換片相片`**（100% 沿用 `v0.9` 資料夾，舊相無縫續睇）永久保存；本機預設以 LRU 機制**自動保留最近 30 張已上傳相片**方便即開即睇（未上雲端者永不清除），並於「☁️ 雲端同步」提供 **「🧹 清空本機相片快取」** 及睇相大圖 **「📤 存落相簿／分享」**。
* **零安裝純靜態跨裝置兼容**：
  * 純 HTML / CSS / 原生 ES Modules JavaScript，**零框架、零打包工具、零外部 CDN**，直接託管於 **GitHub Pages**（使用相對路徑 `./`）。
  * 採用 **CSS Container Queries (`@container`)**、Intrinsic `auto-fit` 彈性網格、`clamp()` 流體字體及安全區（`env(safe-area-inset-*)`），全面支援 iPhone / iPad / Android 手機、摺機外屏／內屏、平板及橫屏。

---

## 2. 版本號命名規則（AI 每次修改必跟）

* **`v1.0`**：全模組化＋統一 IndexedDB 正式發佈版本
* **`v1.1`、`v1.2` ...**：正式版後嘅日常小改動、微調或修復 Bug
* **`v2.0`+**：日後再有跨代大型架構或重大功能升級
* **每次改版必須同步更新以下位置**：
  1. `core/utils.js` 嘅 `APP_VERSION`（**切勿隨意更改 `UNIFIED_DB_NAME`（`baby-tracker-unified.v1`）**，確保用戶本機 IndexedDB 資料 100% 保留）
  2. `index.html` 嘅版本徽章
  3. `sw.js` 嘅 `CACHE_NAME`（並確認 `PRECACHE_ASSETS` 包含所有新增模組檔）
  4. `server/Code.gs` 嘅 `APP_BACKEND_VERSION`（如後端有改動）
  5. `tests/tests.js` 嘅版本斷言與對應單元測試
  6. `UPDATE.md` 記錄更新內容與日期

---

## 3. 精簡兩層資料夾架構圖（GitHub Pages 上傳與修改隔離指引）

> **上傳提示**：根目錄檔案直接放於 GitHub 專案最外層；`core/`、`modules/`、`tests/` 可直接拖曳整個資料夾上 GitHub 網頁版（會自動保留資料夾層級）。**切勿將已填入真實 `FAMILY_SECRET` 密碼嘅 `server/Code.gs` 上傳至公開 GitHub 專案！**

    baby-growth-tracker/             # GitHub 專案根目錄 — PWA 必要入口
    ├── index.html                   # 單一輕量外殼（頂部摘要＋交更便條＋5 大分頁底欄＋共用彈窗）
    ├── styles.css                   # 全裝置自適應樣式（@container、日間/夜間/高對比/減少動態）
    ├── sw.js                        # 離線 Service Worker（必須放根目錄，預快取全站 core/ 與 modules/）
    ├── manifest.webmanifest         # PWA 主畫面設定檔（App 名稱與圖示）
    ├── icon-192.png                 # PWA 圖示 (192x192，沿用 v0.9)
    ├── icon-512.png                 # PWA 大圖示 (512x512，沿用 v0.9)
    ├── apple-touch-icon.png         # iOS 主畫面圖示 (180x180，沿用 v0.9)
    ├── tests.html                   # 瀏覽器免安裝單元測試頁
    ├── README.md                    # 專案說明書（本檔）
    ├── UPDATE.md                    # 版本更新紀錄
    ├── BUGFIX.md                    # 實測除錯紀錄
    │
    ├── core/                        # 【系統大腦】全站共用邏輯，嚴禁直接寫入特定分頁業務畫面
    │   ├── app-shell.js             # 外殼總控、動態載入器、成長↔日常連動橋接、常駐計時條、彈窗堆疊
    │   ├── db.js                    # 統一 IndexedDB (baby-tracker-unified.v1)＋v0.9 無損遷移＋相片 LRU
    │   ├── sync.js                  # Google Sheets 即時同步＋Drive 相片/月度冷封存/雲端全庫備份引擎
    │   ├── photo.js                 # <canvas> 本機壓縮、Drive 按需讀圖與 Web Share 存落相簿介面
    │   └── utils.js                 # 純邏輯計算、跨午夜拆段、安全 DOM、香港疫苗/里程碑/加固常數與橋接
    │
    ├── modules/                     # 【完全隔離獨立模組】點擊先動態 import() 載入
    │   ├── mod-record.js            # 分頁 1：日常快記（食奶、瞓覺、換片、體溫生長、更多＋合併打針加固入口）
    │   ├── mod-timeline.js          # 分頁 2：24H 單一全闊比例時間線＋離線 PNG 匯出
    │   ├── mod-history.js           # 分頁 3：過往清單＋當日換片相簿＋Google Drive 歷史月份封存翻查
    │   ├── mod-charts.js            # 分頁 4：7/14/30 日純本機離線 SVG 統計圖表
    │   ├── mod-more.js              # 分頁 5：底部「⋯ 更多」預留擴充區（目前純預留、無任何連結）
    │   └── mod-growth.js            # 成長檔案模組（由快記「更多→🌱 打針／加固」進入：疫苗/里程碑/加固試食）
    │
    ├── tests/                       # 【自動化測試】
    │   └── tests.js                 # 19 組自動化單元測試（含 IndexedDB、LRU、加固欄位與成長連動驗證）
    │
    └── server/                      # 【後端範本】（僅作版本保存，前端不會載入，切勿含真實密碼）
        └── Code.gs                  # Sheets (Records/State/Growth) + Drive (相片庫/雲端資料庫)

---

## 4. 已拍板嘅核心設計規則（AI 修改必讀・不可破壞）

1. **分頁一（快記主頁 `modules/mod-record.js`）**：
   * 頂部 4 格即時摘要下方設有 **📌 交更便條**（多人同步、快捷標籤 `已食維他命D`、`已沖涼`、`下餐試加10ml`、`留意體溫`、`已掃風` 及一撳打剔完成）。
   * 5 格模式切換（`食奶`｜`瞓覺`｜`換片`｜`體溫生長`｜`更多`），預設永遠停喺 `食奶`。
   * **食奶**：瓶餵快捷奶量維持 `30`、`60`、`90`、`120`、`180`、`240` ml；親餵改選 `左邊`／`右邊`／`兩邊` 並提示上次親餵邊。
   * **食奶／瞓覺絕對互斥**：兩者不可同時計時（本機 UI 鎖定＋`server/Code.gs` 後端防撞仲裁）。
   * **換片**：小便設 `透明`／`淡黃`／`深黃 🚨`（深黃即時彈警報）；大便異常為 `淺白/紅 🚨`（即時彈警報）；支援附相片（壓縮後暫存 `IndexedDB`，連網自動上傳 Google Drive）及底部補錄。
   * **更多**：內置日常護理、筆記（500 字）、泵奶、維他命D/食藥、沖涼、出牙、睇醫生、自定義項目，以及合併單一綠色按鈕 **`🌱 打針／加固`**（直達 `mod-growth.js`，徹底消除重複入口）。
2. **分頁二（24H 時間線 `modules/mod-timeline.js`）**：單一全闊統一欄（每小時 44px 真實比例），無重疊佔 100%，重疊先自動左右並排；跨午夜自動拆段且食奶 ml 只計完成日；同步顯示成長檔案連動嘅疫苗／里程碑／加固記錄；支援離線 PNG 匯出。
3. **分頁三（過往清單 `modules/mod-history.js`）**：最新日期排最頂、當日由早到晚排序；編輯換片預設**隱藏相片縮圖**，改為 `📷 更換相片`｜`👁 睇相`｜`移除相片` 按需開啟高清大圖；設 `📷 睇當日換片相`／`📷 睇全日相` 開啟順序載入相簿；設 `☁️ Drive 月度封存` 切換翻查歷史月份。
4. **分頁四（統計圖表 `modules/mod-charts.js`）**：7 / 14 / 30 日純本機離線 SVG 圖表（奶量、夜／日睡眠、體溫 37.5°C 參考線、體重／身高／頭圍、換片次數）。
5. **分頁五（預留更多 `modules/mod-more.js`）**：底部第 5 格預留畀日後擴充新功能，目前刻意保持純淨預留、無任何連結。
6. **成長檔案模組（`modules/mod-growth.js`）**：
   * 內置三大分頁：**💉 香港疫苗**（香港兒童免疫接種計劃、48 小時針後觀察提示、自訂私家針劑、接種日期時間）、**🌟 發展里程碑**（衞生署 0–3 歲發展清單與達成日期時間）、**🥣 加固試食**（12 種快捷食材連自動致敏原提示、6 種質地份量組合標籤、7 大常見致敏原、試食第 N 日 3 日敏感追蹤、4 格進度統計摘要及 4 向反應篩選）。
   * 同步至 Google Sheets 獨立 `Growth` 分頁，並透過 `buildLinkedRecordFromGrowth` 自動連動寫入日常 `records`，即時出現於 **24H 時間線** 與 **過往清單**。
7. **安全、彈窗與權限鐵則**：
   * **嚴禁使用 `innerHTML` 渲染任何用戶資料**，一律使用 `document.createElement` 與 `textContent`。
   * 所有輸入框字體 `>= 16px` 並設定 `min-width: 0; max-width: 100%`。
   * 編輯／補錄彈窗預設將「時間」放於首位並優先聚焦；多層彈窗採用 `modalStack` 分層管理。
   * `server/Code.gs` **嚴禁引入需要新 Google 授權嘅服務**（僅限 `SpreadsheetApp`、`DriveApp`、`LockService`、`ContentService`、`Utilities`、`Session`）。

---

## 5. 由 `v0.9` 無痛升級至 `v1.0` 步驟（零重授權・家人手機免重連）

1. **保留退路**：先留低你原本嘅 `v0.9` 完整檔案作備份（或先開全新 GitHub 專案獨立實測，完全唔會影響舊版）。
2. **更新 Google Apps Script 後端**：
   * 打開原有嘅 Google 試算表 →「擴充功能」→「Apps Script」。
   * 貼上新版 `server/Code.gs`（**務必保留你原本改好嘅 `FAMILY_SECRET` 家庭密碼**）→ 按儲存。
   * 按右上角「部署」→「管理部署作業」→ 鉛筆編輯 →「版本」揀「**新版本**」→ 拉落底按「部署」。
   * **無須重新授權、`/exec` 網址完全不變、其他家人手機唔使重連**。
3. **上傳至 GitHub Pages**：
   * 保留原有 3 個圖示檔（`icon-192.png`、`icon-512.png`、`apple-touch-icon.png`）放於根目錄。
   * 按第 3 節資料夾結構，將新版根目錄檔案連同 `core/`、`modules/`、`tests/` 上傳至 GitHub 專案（**切勿上傳含真實密碼嘅 `server/Code.gs`**）。
   * 如係直接覆蓋舊專案，記得清理舊版 `v0.9` 平層檔案（`app.js`、`core.js`、`sync.js`、`photo.js`、`page-*.js`、`growth.html`、`growth-*.js`）。
   * 等 GitHub **Actions** 分頁變為綠色剔號（約 1–2 分鐘）。
4. **自動遷移與驗證**：
   * 喺手機重新整理主畫面 App，見到頂部顯示 **`v1.0`**，系統會自動將 `v0.9` 記錄、成長檔案、相片與同步設定無損過戶至 `baby-tracker-unified.v1` IndexedDB。
   * 打開 `https://你嘅網址/tests.html` 確認 **19 / 19 項測試全數通過**。

> **本機測試提醒**：因 `v1.0` 採用瀏覽器原生 ES Modules（`<script type="module">`），**不可直接喺電腦雙擊 `index.html`（`file://` 協定）打開**，必須透過 **GitHub Pages（`https://`）** 或本機簡易 HTTP 伺服器使用。