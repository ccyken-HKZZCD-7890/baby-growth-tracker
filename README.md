# 🍼 BB成長記錄表 v1.5.7b（香港新手爸媽全模組化離線＋Google 雙雲端免費同步 PWA）

> **目前版本**：`v1.5.7b`（2026-12-22｜iPhone 換片附相自動重連 IndexedDB 與防同步吞掣修復、全庫 5 大提速與 Cache-First 優化、修復 `localTimers`／`stack.size()`／`renderSummary`／`toast` 等問題、「更多」拆出 **`🩺 覆診／睇醫生日程`** 與 **`✅ 新生兒待辦清單`** 獨立子分頁，並將 `mod-lullaby.js` 改名停用）  
> **更新紀錄**：[`UPDATE.md`](./UPDATE.md) ｜ **實測除錯紀錄**：[`BUGFIX.md`](./BUGFIX.md) ｜ **授權條款**：[`LICENSE`](./LICENSE)
>
> **給日後接手維護嘅 AI 提示**：開始修改前請先閱讀本檔 `README.md`、`UPDATE.md` 及 `BUGFIX.md`，嚴守兩層模組隔離架構、零 `innerHTML` 安全鐵則及免重新授權 `Code.gs` 原則。

---

## 1. 核心亮點與最新功能體驗

* **100% 香港繁體中文與本土育兒標準**：採用香港新手爸媽及母嬰健康院日常用語（掃風、濕片、便便卡顏色、kg、cm、衞生署兒童免疫接種計劃連官方來源核對日期、WHO 0–36 個月生長標準）。
* **回歸單手即記初心＋電腦大芒舒適適配**：
  * **手機單手一屏快記**：頂部強制單行不換行，iPhone／Android 一拎上手打開即預設停於「食奶」快記，**首屏免捲動即可撳到「✅ 儲存今餐食奶記錄」**。
  * **電腦大芒專享放大（`>= 900px`）**：主內容自動放闊至 **`1040px`**、全局電腦基準字體與按鈕按比例放大、底欄 5 粒分頁掣置中對齊，日常圖表自動排成 2 欄並排。
  * 支援瓶餵（`30/60/90/120/180/240 ml`）與親餵（左／右／兩邊及上次提示）、食奶／瞓覺互斥計時器（跨分頁常駐不斷線），以及雙手機 0 秒即推＋3 秒極速對數＋固定 Session ID 防重複記錄。
* **📈 獨立 BB 生長百分位曲線模組（`modules/mod-growth-chart.js`・免動後端）**：
  * 支援由 **「🌱 成長檔案 → 📈 曲線」** 或 **「📊 圖表 → 查看百分位生長曲線」** 雙入口直達。
  * 填入一次 BB **出生日期** 與 **性別（👦 男寶／👧 女寶）** 即自動記住並即時換算精確月齡（`X 個月 Y 日 · Z 週`）。
  * 內置 **0–36 個月（體重 kg・身高 cm・頭圍 cm）P3・P50・P97 參考曲線** 及柔和正常區間色帶，支援 `0–6 / 0–12 / 0–24 / 0–36 個月` 視窗與原地指標切換；點擊任何實測圓點即可睇當日精確插值落點並一鍵編輯。
* **五大長列表頁全面固定頂部＋獨立滾動**：
  * **🕒 24H 時間線（方案 B 定案）**：頂部日期列、全日總計與圖例固定不郁；下方 24 小時按活動量**自動垂直撐高、逐行 100% 全闊顯示零省略號**，左欄保留睡眠色帶，並支援離線匯出 PNG 圖片。
  * **📋 過往清單**：固定來源切換（本機熱資料／Google Drive 月度封存）與篩選按鈕，列表獨立滾動；內置當日換片相簿，編輯換片預設隱藏縮圖改按 `👁 睇相` 於最上層開大圖。
  * **📊 純本機離線 SVG 圖表**：固定 `最近 7 / 14 / 30 日` 切換列，單次 O(N) 索引高速運算每日奶量、夜／日睡眠、37.5°C 體溫線、濕片統計及最新生長指標直達卡。
  * **🌱 成長檔案與生長曲線**：由快記「更多 → 🌱 打針／加固」直入，頂部固定返回列、48 小時針後觀察條與 **`🥣 加固（預設）｜🌟 發展｜💉 疫苗｜📈 曲線`** 4 格分頁，全部項目雙向自動連動時間線與過往清單。
* **🧩 育兒工具大堂（底欄「⋯ 更多」獨立懶加載外掛・平時零拖慢主頁）**：
  * **🧷 尿片格價與存貨倉（`modules/mod-diaper.js`・`v1.4` 新增）**：支援**電腦直接 `Ctrl+V` 貼上／拖放截圖**及**電話揀 Cap 圖／影價錢牌／iPhone「拷貝並刪除」一鍵貼上**，內置免設定本機中英識字（另可選填免費 Gemini API Key 升級 AI 高準確識圖及一圖多貨批次入數）；自動換算 **`$/片`** 單價並標出 **🏆 同碼最抵** 與 **🔥 此牌最平**；存貨倉支援同日常快記「換片」自動連動扣 1 片（刪記錄自動加返），並按近 7 日換片速度預計仲夠用幾多日。
  * **🌊 白噪音安撫機（`modules/mod-whitenoise.js`）**：主打 **☁️ Google Drive 私人安撫音檔庫置頂**（將 45–60 秒真實落雨／子宮聲 MP3 或 M4A 放入 `BB成長記錄_安撫音檔` 即可全家離線快取播放），內置 **2 秒等功率自動無縫循環（Crossfade）** 播通宵零斷位、**15 秒爸媽錄音**、手機自選音檔、30 秒漸弱停機與 **🌑 純黑防誤觸模式**。
  * **🎒 出街／去健康院媽媽袋 Checklist（`modules/mod-bag.js`）**：內置香港爸媽 3 大常用場景（**🏥 健康院／覆診｜🚶 短途出街｜🌙 全日／過夜**），頂部固定場景切換、即時進度與一鍵 **`🔄 重設今次清單`**，支援自由加減物品與還原預設。
  * **🩺 覆診／睇醫生日程（`modules/mod-doctor.js`・`v1.5.7` 獨立子分頁）**：由「更多」點擊進入獨立頁面，頂部固定「`← 返回更多`」與「`＋ 新增`」，可查看全部未來預約並 **`✏️ 改期`**，及翻查過往睇醫生紀錄。
  * **✅ 新生兒待辦清單（`modules/mod-newborn-todo.js`・`v1.5.7` 獨立子分頁）**：獨立於媽媽袋清單並經既有雲端同步，內置 7 項香港新生兒辦證／手續預設清單，支援打剔、增刪與還原預設。
  * **✅ 新生兒待辦清單（`modules/mod-more.js`・`v1.5.6` 新增）**：獨立於媽媽袋清單（重設媽媽袋唔會清空進度），內置香港新手爸媽 7 項辦證／手續預設清單（出世紙、\$20,000 新生嬰兒獎勵金、母嬰健康院預約系統、證件相、兒童身份證／護照、保險／報稅、屯門會計部找出院數），支援打剔、自由加減、還原預設與雙手機同步。
* **日間／夜間無障礙視覺與覆診列印**：
  * 日間與夜間模式全面採用 `--on-accent` 確保 WCAG AA 對比度（深色暖橘按鈕配深色字，半夜護眼又清晰）。
  * 全站統一顯示香港中文日期格式 **`2026年12月2日 (三)`**；手機編輯彈窗時間與日期自動上下分列防 iOS Safari 重疊；內置 **`@media print`** 覆診列印／存 PDF 排版。

---

## 2. 🔒 私隱政策與零第三方伺服器聲明

BB 嘅健康、換片相片、體溫、疫苗同成長資料極為私密，本專案由架構設計起即奉行 **「零開發者伺服器・數據完全自控」** 原則：

1. **零開發者伺服器與零追蹤**：本 App 為 100% 純前端靜態網頁（GitHub Pages），**無任何開發者後台伺服器、無廣告、無 Google Analytics 或任何第三方追蹤腳本**。（選用功能說明：① 於疫苗詳情手動點擊 `📍 自動定位` 時，瀏覽器會向公開免費之 OpenStreetMap Nominatim 查詢街道名稱；② 於尿片外掛手動點擊 Cap 圖識字時，預設首次會從公開 CDN 下載開源 Tesseract 字庫並於你部機本機記憶體內離線認字，圖片絕不外傳；若你自行選填免費 Gemini API Key 啟用 AI 識圖，該鎖匙只儲於本機 IndexedDB 絕不同步或匯出，且僅於你按識圖時將該張價錢截圖傳送至 Google Gemini 官方介面解析。）
2. **純單機模式**：如不設定同步，所有文字、相片與清單只會保存在你手機瀏覽器嘅本機 **IndexedDB（`baby-tracker-unified.v1`）**，永不離開你部裝置，並支援匯出／匯入全庫 JSON 離線換機。
3. **私人 Google 雙雲端模式**：啟用同步後，所有數據（含日常記錄、成長檔案、BB 出生資料及媽媽袋 Checklist）只會經你親自部署嘅 Google Apps Script 直接傳送至**你自己私人 Google 帳號**下嘅 Google Sheets 與 Google Drive 資料夾，開發者及任何外人均無法讀取。
4. **安全守則**：
   * 切勿將已填入真實 `FAMILY_SECRET` 家庭密碼嘅 `server/Code.gs` 上傳至公開 GitHub 專案（上傳前端檔案時請手動避開含真密碼嘅 `server/` 資料夾）。
   * 如懷疑家庭密碼外洩，只需於 Google Apps Script 修改 `FAMILY_SECRET` 並部署「新版本」，舊密碼會即時徹底作廢。

---

## 3. 🚀 由零開始安裝、部署與日常上手指南

### A. 零設定快速體驗（純單機離線）
直接喺手機瀏覽器打開已部署嘅 GitHub Pages 網址即可開始記錄，所有資料自動安全保存於本機 IndexedDB；斷網（飛行模式）亦可照常使用。

### B. 自行部署至免費 GitHub Pages（約 3 分鐘）
1. 建立一個新 GitHub Repository（例：`baby-growth-tracker`），按下方兩層資料夾結構上傳所有前端檔案（**切勿上傳含真實密碼嘅 `server/Code.gs`**，並確保檔名為 `manifest.webmanifest` 而非 `.md`）。
2. 進入 Repository 的 **Settings → Pages**，喺 **Build and deployment → Branch** 選擇 **`main` / `/ (root)`** 並按 **Save**。
3. 待 **Actions** 分頁出現綠色剔號後，開啟 `https://<你的用戶名>.github.io/<專案名>/` 即可使用。
4. 建議開啟 `.../tests.html` 確認 **60 / 60 項自動化單元測試全數 PASS**，並於確認穩定後喺 GitHub **Releases** 打 Tag 封存留底。

> **本機開發測試提醒**：本專案採用瀏覽器原生 ES Modules（`<script type="module">`），不可直接雙擊本機 `index.html`（`file://`）打開，請使用 GitHub Pages（`https://`）或本機 HTTP 伺服器（例如 `npx serve .` 或 `python3 -m http.server 8000`）。

### C. 啟用免費 Google 雙雲端多人同步、換片相簿與私人安撫音檔庫（選用）
1. 開啟 [Google Sheets](https://sheets.google.com) 建立一份新空白試算表（例：`BB成長記錄表_資料庫`）。
2. 點選頂部選單 **「擴充功能」→「Apps Script」**，貼上 `v1.4.5` 版 `server/Code.gs` 內容，將 `FAMILY_SECRET` 改為你哋家庭專用嘅 6–12 位密碼並按儲存。
3. 按右上角 **「部署」→「新增部署作業」**（若由舊版升級，請於「管理部署作業 → 編輯 → 版本揀『新版本』→ 部署」）：類型選 **「網頁應用程式」**、執行身分 **「我」**、誰可以存取 **「所有人」**，完成授權並複製 **`https://script.google.com/macros/s/.../exec`** 網址。
4. 打開 App 頂部 **`● 雲端同步`** → 貼上 `/exec` 網址、輸入家庭密碼與裝置名稱 → 按 **「儲存並立即同步」** 即完成！
5. *(前端 `v1.4.5` 向下兼容既有 `v1.2`–`v1.4` 後端；如將 `server/Code.gs` 同步升至 `v1.4.5` 並部署「新版本」，完全免重新授權、免改 `/exec` 網址，即可自動將尿片格價與存貨倉搬入獨立 `Diaper` 試算表分頁！)*

### D. 家人一鍵連線與手機安裝成 App (PWA)
* **家人連線**：主設定人喺「雲端同步」按 **「📩 複製家庭邀請碼」** 傳去 WhatsApp；另一半或陪月只需貼入「雲端同步 → 貼上家庭邀請碼」按 **「連線」**（自動兼容 WhatsApp 細楷 `bbsync1:` 與夾雜文字）。
* **安裝到手機主畫面**：iPhone (Safari) 按「分享 → 加入主畫面」；Android (Chrome) 按右上角選單「安裝應用程式」。

---

## 4. 🛠️ 技術棧與兩層模組化資料夾架構

* **技術棧**：純原生 HTML5、CSS3（`@container`、`clamp()`、CSS Variables、`@media print`）、原生 ES Modules JavaScript（零框架、零打包、零外部 CDN）、IndexedDB、Service Worker（Network-First 離線優先）、Canvas / SVG 離線繪圖、Web Audio API（等功率無縫循環與錄音）、Google Apps Script（`SpreadsheetApp` + `DriveApp`）。

```text
baby-growth-tracker-1.3/             # 專案根目錄（VS Code 側欄顯示名稱；PWA 入口與文件）
├── .agent/                          # AI 代理人設定目錄
│   ├── rules/
│   │   └── project-map.md           # 專案地圖／規則說明
│   └── skills/                      # 自訂技能目錄
├── core/                            # 【系統共用大腦】
│   ├── app-shell.js                 # 分階段啟動、統一計時收斂、動態 import() 與慳電定時器
│   ├── ai-quick-log.js.停用         # [2026-12-09 已停用] AI 一句話快記備份檔
│   ├── db.js                        # 統一 IndexedDB (baby-tracker-unified.v1) 與 v0.9 無損遷移
│   ├── diaper-ocr.js                # 獨立懶加載：電話＋電腦 Cap 圖雙模識字與港式尿片解析器
│   ├── photo.js                     # Canvas 壓縮、LRU 30 張相片快取與 Web Share 存相簿
│   ├── shell-modals.js              # 6 大共用彈窗總管（同步／分享／交更／自定義）
│   ├── shell-modal-edit.js          # [v1.5.3] 懶加載：編輯／補錄、睇相及當日換片相簿
│   ├── shell-ui.js                  # DOM 參照快取、AppError/runAction、防重疊多層彈窗堆疊
│   ├── sync.js                      # Sheets 加速同步＋Drive 相片、月度冷封存與音檔引擎
│   ├── utils-constants.js           # 集中常數、LIMITS、香港疫苗來源與 WHO 0–36 月百分位表
│   ├── utils-diaper.js              # 輕量尿片單價排名、逐項合併與防撞數存貨扣減引擎
│   ├── utils-domain.js              # 白名單安全 DOM、DST 安全日期、Emoji 截字與領域正規化
│   ├── utils-views.js               # WeakMap 分段快取、O(N) 索引、月齡換算、WHO 插值、CSV/備份/邀請碼
│   ├── utils.js                     # Barrel 總出口，統一匯出上述 4 個純核心模組
│   └── whitenoise-engine.js         # 護耳音量限幅、自訂音檔 2 秒等功率無縫循環、錄音與 Wake Lock
├── modules/                         # 【獨立隔離分頁與外掛模組】（撳到先動態載入）
│   ├── mod-bag.js                   # 外掛模組：出街／健康院媽媽袋 Checklist
│   ├── mod-charts.js                # 分頁 4：純本機離線 SVG 統計圖表＋生長曲線直達摘要卡
│   ├── mod-diaper.js                # 外掛模組：尿片格價主表單與排行榜
│   ├── mod-diaper-ocr-ui.js         # [v1.5.3] Cap 圖識字介面與雙鎖匙管理
│   ├── mod-diaper-stock.js          # [v1.5.3] 尿片存貨倉與買入加倉彈窗
│   ├── mod-growth-chart.js          # 獨立 BB 生長百分位曲線（固定頂部＋WHO P3・P50・P97）
│   ├── mod-growth.js                # 成長檔案（加固｜發展）
│   ├── mod-growth-vaccine.js        # [v1.5.3] 香港兒童免疫接種與 GPS 定位子模組
│   ├── mod-history.js               # 分頁 3：過往清單（固定篩選＋換片相簿＋Drive 月度封存）
│   ├── mod-more.js                  # 分頁 5：育兒工具大堂 (Plugin Hub)
│   ├── mod-record.js                # 分頁 1：日常快記（食奶／瞓覺主畫面）
│   ├── mod-record-panels.js         # [v1.5.3] 懶加載：換片／體溫生長／更多面板
│   ├── mod-timeline.js              # 分頁 2：24H 時間線方案 B（固定頂部＋自動撐高＋PNG 匯出）
│   └── mod-whitenoise.js            # 外掛模組：白噪音安撫機（Drive 私人音檔庫置頂＋15 秒錄音）
├── server/                          # 【後端參考範本】（⚠️ 勿傳含真實密碼之 Code.gs）
│   └── Code.gs                      # Google Apps Script 後端範本（免重新授權升級＋Diaper 獨立分頁）
├── tests/                           # 【自動化測試】
│   └── tests.js                     # 60 組自動化單元測試
├── .gitignore                       # Git 忽略清單（保護含真實密碼之 server/Code.gs 與暫存檔）
├── apple-touch-icon.png             # iOS 主畫面圖示
├── base.css                         # 核心樣式（流體尺寸、iPhone一頁睇晒、電腦1040px放大、列印）
├── base.css.bak                     # base.css 備份檔
├── BUGFIX.md                        # 實測除錯紀錄
├── charts-growth.css                # 獨立分拆：圖表與生長曲線專用樣式
├── diaper-plugin.css                # 獨立分拆：尿片格價與存貨倉外掛專用樣式
├── icon-192.png                     # PWA 圖示 (192x192)
├── icon-512.png                     # PWA 圖示 (512x512)
├── index.html                       # 單一輕量外殼（摘要、便條、常駐條、5分頁底欄、多層彈窗）
├── LICENSE                          # MIT 授權條款
├── manifest.webmanifest             # PWA 主畫面設定檔
├── README.md                        # 本專案說明書
├── sw.js                            # 離線優先 Service Worker（預快取全部 core/ 與 modules/）
├── tests.html                       # 瀏覽器免安裝自動化測試入口
└── UPDATE.md                        # 版本更新紀錄


---

## 5. Google 雙雲端試算表與資料夾分工

| 雲端位置 | 名稱 | 用途與權限說明 |
| :--- | :--- | :--- |
| **Google Sheets** | `Records`、`State`、`Growth`、`Diaper` | 多人即時熱資料同步、跨手機計時狀態、交更便條、`purgeMeta` 防復活標記、成長檔案及尿片格價／存貨逐行資料 |
| **Google Drive** | `BB成長記錄_換片相片` | 永久保存換片高清相片（支援跨手機睇相與覆診當日相簿） |
| **Google Drive** | `BB成長記錄_雲端資料庫` | 存放月度冷封存（`archive-YYYY-MM.json`）與雲端全庫快照（`backup-latest.json`） |
| **Google Drive** | `BB成長記錄_安撫音檔` | 私人安撫音檔庫：建議放 45–60 秒 `.m4a`／`.mp3`（≤ 6 MB），全家手機一撳離線無縫循環播放 |

---

## 6. 🛡️ 開發鐵則與自動化測試

1. **防 XSS 安全**：嚴禁使用 `innerHTML` 渲染用戶資料；全站透過 `el()`（白名單屬性與事件＋封鎖 `javascript:` 連結）建構 DOM。
2. **CSV 與邀請碼安全**：CSV 匯出抵禦公式注入（含首部空白＋公式）與 Unicode 控制字元；邀請碼設網址／密碼長度上限並兼容 WhatsApp 自動轉細楷。
3. **跨裝置與無障礙**：輸入框字體嚴格 `>= 16px` 防 iOS 縮放；按鈕沿用 `--on-accent` 保持 WCAG AA 對比度；版本封存建議於 GitHub **Releases** 打 Tag 留底。
4. **免重新授權後端升級**：`Code.gs` 嚴格沿用既有 `SpreadsheetApp` 與 `DriveApp`，升級時只需於 Apps Script「管理部署作業 → 編輯 → 新版本 → 部署」，**不改 `/exec` 網址、家人手機免重連**。
5. **自動化單元測試**：開啟 `.../tests.html` 可即時執行 **60 組自動化測試**（涵蓋奶量驗證、跨午夜拆段與單日分組錨定、計時互斥、固定 Session ID 防重覆、IndexedDB LRU 與孤兒鍵清除、相片單次壓縮直存、成長雙向連動防疊加、彈窗 `inert` 焦點鎖定、全庫備份無損還原、BB 精確月齡換算、WHO 百分位曲線插值，以及 `v1.4` 尿片單價排名、港式 Cap 圖識字解析與防撞數存貨扣減）。