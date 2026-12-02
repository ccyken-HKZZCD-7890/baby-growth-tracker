# BB成長記錄表 v1.2（v1.2.3 視覺對比度與覆診列印強化版｜全模組化統一 IndexedDB＋Google 雙雲端免費同步 PWA）— 專案說明書 (README)

> **目前版本**：`v1.2`（最新快取 **`v1.2.3`**｜2026-12-02｜全面強化日間／夜間無障礙對比度、380px 窄屏／摺機外屏斷點、跨瀏覽器日期點擊熱區與覆診專用列印樣式）｜詳細更新紀錄請查閱 **`UPDATE.md`**｜排錯紀錄請查閱 **`BUGFIX.md`**
>
> **本檔案用途**：同時寫畀 **專案擁有人** 同 **日後協助修改程式嘅 AI**。日後開全新對話時，只要交低本專案並講「請先閱讀 README.md、UPDATE.md 及 BUGFIX.md，我想改……」，AI 即可即時掌握 `v1.2.3` 嘅兩層模組隔離架構、精簡外殼與核心工具分工、無障礙對比度規範、統一 IndexedDB 結構、Google 雙雲端熱冷分離與外掛大堂設計，絕不破壞現有功能。

---

## 1. 專案規格與核心架構優勢

* **語言與本土標準**：100% **香港繁體中文**，配合香港新手爸媽及母嬰健康院用語（掃風、濕片、便便卡顏色、kg、cm、衞生署最新兒童免疫接種計劃並附官方來源與核對日期）。
* **零安裝純靜態跨裝置兼容與無障礙視覺**：
  * 純 HTML / CSS / 原生 ES Modules JavaScript（`<script type="module">` ＋ 動態 `import()`），**零框架、零打包工具、零外部 CDN**，直接託管於 **GitHub Pages**（使用相對路徑 `./`）。
  * 全站日期選擇器統一顯示香港中文格式 **`2026年12月2日 (三)`**，徹底解決手機與電腦瀏覽器原生日期格式不一致問題，並強化點擊熱區與鍵盤焦點提示。
  * **[v1.2.3 視覺與無障礙強化]** 採用單一分區精簡 `styles.css`、CSS Container Queries (`@container`)、`clamp()` 流體間距、邏輯屬性及 `380px` 超窄屏／摺機外屏斷點；日間與夜間模式全面導入 `--on-accent` 確保 WCAG AA 對比度（深色暖橘按鈕改配深色字，半夜睇唔刺眼亦唔朦），並內置 `forced-colors` 高對比支援與覆診專用 `@media print` 列印／存 PDF 樣式。
* **精簡外殼＋分層純核心＋插件大堂（Plugin Hub）**：
  * 底部 5 大分頁為 **`🍼 快記`｜`🕒 時間線`｜`📋 過往清單`｜`📊 圖表`｜`⋯ 更多`**；成長檔案由快記「更多 → 🌱 打針／加固」直入並自動雙向連動時間線與清單。
  * 底欄「⋯ 更多」作為 **🧩 育兒工具大堂**，現已裝載 **`🌊 白噪音安撫機`**，日後可隨時擴充紅光小夜燈、發燒食藥倒數、媽媽袋 Checklist 等獨立模組，撳到先載入、零拖慢主頁、0% 風險影響日常記錄。
  * **[v1.2.1 外殼瘦身]** 原 960 行 `core/app-shell.js` 拆分為職責單一嘅三兄弟：`core/app-shell.js`、`core/shell-ui.js` 及 `core/shell-modals.js`，配合 1 秒定時器摘要快取大幅減少手機耗電。
  * **[v1.2.2 工具瘦身與安全加速]** 原大型 `core/utils.js` 拆分為 `core/utils-constants.js`、`core/utils-domain.js` 與 `core/utils-views.js`，並保留 `core/utils.js` 為 15 行統一總出口（Barrel），提供單次 O(N) 圖表索引、`WeakMap` 跨日分段快取、白名單安全 `el()` 與 Emoji 安全截字。
* **統一 IndexedDB 資料大腦（`baby-tracker-unified.v1`）**：
  * 徹底擺脫 5 MB `localStorage` 上限，單一 IndexedDB 統一管理日常熱記錄、成長檔案、交更便條、相片 LRU 30 張滾動快取、雲端歷史月份與安撫音檔快取，內置由 `v0.9` 自動無損過戶。
* **雙手機防重覆加速同步＋Google 雙雲端（免重授權）**：
  * 嚴格只使用既有 `SpreadsheetApp` 與 `DriveApp` 服務，升級時只需於 Apps Script 部署「新版本」，**無須重新授權、不改 `/exec` 網址、家人手機免重連**。
  * 內置計時 0 秒即推、動態 8 秒／15 秒輪詢、儲存前 3 秒極速對數攔截、固定 Session ID（`sess_feed_*` / `sess_sleep_*`）防斷網重複、防殭屍計時器及 3 分鐘手輸入防重覆提示。

---

## 2. 兩層模組化資料夾架構圖（GitHub Pages 適用）

```text
baby-growth-tracker/                 # 根目錄（PWA 必要靜態入口）
├── index.html                       # 單一輕量外殼（摘要、便條、常駐計時/白噪音列、5分頁底欄、多層彈窗）
├── styles.css                       # [v1.2.3] 全站自適應樣式（WCAG AA 對比、380px 斷點、高對比、覆診列印）
├── sw.js                            # 離線優先 Service Worker（快取 v1.2.3，預快取全部 core/ 與 modules/）
├── manifest.webmanifest             # PWA 主畫面設定檔
├── icon-192.png                     # PWA 圖示 (192x192)
├── icon-512.png                     # PWA 圖示 (512x512)
├── apple-touch-icon.png             # iOS 主畫面圖示
├── tests.html                       # 瀏覽器免安裝自動化測試入口
├── README.md                        # 本專案說明書
├── UPDATE.md                        # 版本更新紀錄
├── BUGFIX.md                        # 實測除錯紀錄
├── core/                            # 【系統共用大腦】
│   ├── app-shell.js                 # 分階段啟動、統一計時收斂、動態 import() 與慳電定時器
│   ├── shell-ui.js                  # DOM 參照快取、AppError/runAction、防重疊多層彈窗堆疊與工具
│   ├── shell-modals.js              # 6 大共用彈窗總管與統一 diaperPhotoActions
│   ├── db.js                        # 統一 IndexedDB (baby-tracker-unified.v1) 與 v0.9 無損遷移器
│   ├── sync.js                      # Sheets 加速同步＋Drive 相片、月度冷封存與私人安撫音檔引擎
│   ├── photo.js                     # Canvas 壓縮、Drive 讀取快取與 Web Share 存落手機相簿
│   ├── whitenoise-engine.js         # 跨分頁常駐 Web Audio 合成、15 秒錄音與 Wake Lock 引擎
│   ├── utils.js                     # 15 行 Barrel 總出口，統一匯出以下 3 個純核心模組
│   ├── utils-constants.js           # 集中常數、LIMITS 驗證上限、JSDoc 型別與香港疫苗來源標準
│   ├── utils-domain.js              # 白名單安全 DOM、DST 安全日期、Emoji 截字與領域正規化
│   └── utils-views.js               # WeakMap 分段快取、O(N) 圖表索引、時間線、CSV 與邀請碼
├── modules/                         # 【獨立隔離分頁與外掛模組】（撳到先載入）
│   ├── mod-record.js                # 分頁 1：日常快記（食奶／瞓覺／換片／體溫生長／更多）
│   ├── mod-timeline.js              # 分頁 2：24H 統一全闊時間線＋離線 PNG 匯出
│   ├── mod-history.js               # 分頁 3：過往清單＋換片相簿＋Drive 月度冷封存翻查
│   ├── mod-charts.js                # 分頁 4：純本機離線 SVG 統計圖表
│   ├── mod-growth.js                # 成長檔案（加固優先｜發展里程碑｜核對版香港疫苗）
│   ├── mod-more.js                  # 分頁 5：🧩 育兒工具大堂 (Plugin Hub)
│   └── mod-whitenoise.js            # 外掛模組：🌊 白噪音安撫機＋Google Drive 私人音檔庫
├── tests/                           # 【自動化測試】
│   └── tests.js                     # 37 組自動化單元測試（含安全白名單、O(N) 圖表索引、CSV 與邀請碼防護）
└── server/                          # 【後端參考範本】（⚠️ 切勿將含真實密碼嘅版本推上公開 GitHub）
    └── Code.gs                      # Google Apps Script v1.2（Sheets 同步＋Drive 三大資料夾讀寫）
```

---

## 3. Google 雙雲端資料夾與試算表分工

| 雲端位置 | 名稱 | 用途與權限說明 |
| :--- | :--- | :--- |
| **Google Sheets** | `Records`、`State`、`Growth` | 多人即時同步熱資料、跨手機計時狀態、交更便條、`purgeMeta` 防復活標記與成長檔案 |
| **Google Drive** | `BB成長記錄_換片相片` | 永久保存換片高清原圖（100% 沿用 `v0.9` 舊資料夾，舊相無縫續睇） |
| **Google Drive** | `BB成長記錄_雲端資料庫` | 存放月度冷封存檔（`archive-YYYY-MM.json`）與雲端全庫快照（`backup-latest.json`），零本機備份檔 |
| **Google Drive** | `BB成長記錄_安撫音檔` | 私人安撫音檔庫：同步爸媽 15 秒錄音給家人手機，亦支援自行喺電腦放入短 MP3／M4A（≤ 6 MB）供全家離線快取循環播放 |

---

## 4. 核心功能模組與不可破壞鐵則

1. **分頁 1（快記 `modules/mod-record.js`）**：
   * 預設停於「食奶」，支援瓶餵（`30/60/90/120/180/240 ml`）與親餵（`左邊/右邊/兩邊` 及上次提示）；雙計時器絕對互斥防撞，儲存前先 3 秒極速對數＋固定 Session ID 防重複＋3 分鐘手動防重覆確認。
   * 換片支援小便 `透明/淡黃/深黃 🚨`、大便 `淺白/紅 🚨` 即時警示及壓縮影相上 Drive；「更多」將打針與加固合併成單一 **`🌱 打針／加固`** 入口直入成長檔案。
2. **分頁 2（24H 時間線 `modules/mod-timeline.js`）**：單一全闊統一欄（每小時 44px 真實比例），重疊先並排，跨午夜自動拆段且奶量只計完成日，附離線 PNG 匯出。
3. **分頁 3（過往清單 `modules/mod-history.js`）**：最新日期置頂、每日由早到晚排序；篩選按鈕列平均撐滿全行；編輯換片預設隱藏縮圖改以 `👁 睇相` 按需開啟大圖（`createModalStack` 多層彈窗）；內置當日換片相簿及 `☁️ Drive 月度封存` 翻查。
4. **分頁 4（統計圖表 `modules/mod-charts.js`）**：7 / 14 / 30 日純本機離線 SVG 趨勢圖（以單次 O(N) 按日索引快速計算奶量、夜／日睡眠、37.5°C 體溫線、體重／身高／頭圍、濕片統計）。
5. **成長檔案（`modules/mod-growth.js`）**：分頁由左至右為 **`🥣 加固`（預設）｜`🌟 發展`｜`💉 疫苗`**，頂置 48 小時針後觀察條；疫苗還原獨立詳情彈窗（可改針名、三合一地點定位／Google Maps、48H 反應、小學摺疊區＋7 項自費針快捷鍵）；全部記錄雙向自動同步至 24H 時間線與過往清單。
6. **分頁 5（育兒工具大堂 `modules/mod-more.js` → 白噪音安撫機 `modules/mod-whitenoise.js`）**：
   * 0 KB 離線 Web Audio API 數學合成 5 種護耳聲（粉紅噪音、啡噪音、白噪音、子宮心跳、節奏「噓～噓～」），支援 15 / 30 / 60 分鐘最後 30 秒平滑淡出、純黑省電防誤觸模式（Wake Lock＋雙擊解鎖）、15 秒爸媽錄音／手機自揀音檔及 Google Drive 私人音檔庫同步。
7. **安全、無障礙與版本鐵則**：
   * 嚴禁 `innerHTML` 渲染用戶資料（`el()` 內置屬性與事件白名單並封鎖 `javascript:` 連結）；CSV 匯出抵禦公式注入與 Bidi 控制字元；邀請碼設長度安全上限。
   * 全站輸入框 `>= 16px` 防 iOS 縮放；日間／夜間按鈕必須沿用 `--on-accent` 保持 WCAG AA 對比度；每次發佈穩定版可於 GitHub **Releases** 建立版本標籤封存。

---

## 5. `v1.2.2` → `v1.2.3` 無痛升級步驟（純樣式強化・免動後端與 JS）

1. **無須改動 Google Apps Script 及任何 JS／HTML 檔案**：`v1.2.3` 屬純 CSS 視覺對比度、窄屏斷點、日期點擊區與列印支援強化，**免重新部署後端、家人手機零重連**。
2. **上傳至 GitHub Pages（根目錄）**：
   * 覆蓋 **`styles.css`**、**`README.md`**、**`UPDATE.md`**。
   * 手動將 **`sw.js`** 第 6 行 `CACHE_NAME` 改為 **`'baby-tracker-shell-v1.2.3'`**。
3. 待 GitHub **Actions** 變綠剔後重新整理頁面，切換「日間／夜間模式」檢查深色暖橙按鈕清晰度，並可於電腦按 `Ctrl + P` 預覽覆診列印／存 PDF 排版；確認無誤後即可於 GitHub **Releases** 加上 `v1.2.3` 封存標籤。

> **本機測試提醒**：因採用瀏覽器原生 ES Modules（`<script type="module">`），不可直接雙擊本機 `index.html`（`file://`）打開，必須透過 **GitHub Pages（`https://`）** 或本機簡易 HTTP 伺服器運行。