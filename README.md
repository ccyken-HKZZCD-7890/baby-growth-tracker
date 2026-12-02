# 🍼 BB成長記錄表（香港新手爸媽全模組化離線＋Google 雙雲端免費同步 PWA）

> **目前版本**：`v1.2`（含 `v1.2.1` 外殼瘦身、`v1.2.2` 核心加速與安全加固、`v1.2.3` 無障礙對比度／單手首屏快記／固定頂部獨立滾動與方案 B 時間線定案）  
> **更新紀錄**：[`UPDATE.md`](./UPDATE.md) ｜ **實測除錯紀錄**：[`BUGFIX.md`](./BUGFIX.md) ｜ **授權條款**：[`LICENSE`](./LICENSE)
>
> **給日後接手維護嘅 AI 提示**：開始修改前請先閱讀本檔 `README.md`、`UPDATE.md` 及 `BUGFIX.md`，嚴守兩層模組隔離架構、零 `innerHTML` 安全鐵則及免重新授權 `Code.gs` 原則。

---

## 1. 核心亮點與最新介面體驗

* **100% 香港繁體中文與本土育兒標準**：採用香港新手爸媽及母嬰健康院日常用語（掃風、濕片、便便卡顏色、kg、cm、衞生署兒童免疫接種計劃連官方來源核對日期）。
* **回歸單手即記初心**：
  * 頂部強制單行不換行，手機一拎上手打開即預設停於「食奶」快記，**首屏免捲動即可撳到「✅ 儲存今餐食奶記錄」**。
  * 支援瓶餵（`30/60/90/120/180/240 ml`）與親餵（左／右／兩邊及上次提示）、食奶／瞓覺互斥計時器（跨分頁常駐不斷線），以及雙手機 0 秒即推＋3 秒極速對數＋固定 Session ID 防重複記錄。
* **固定頂部＋獨立滾動與清晰視圖**：
  * **🕒 24H 時間線（方案 B 定案）**：頂部日期列、全日總計與圖例固定不郁；下方 24 小時按活動量**自動垂直撐高、逐行 100% 全闊顯示零省略號**，左欄保留睡眠色帶，並支援離線匯出 PNG 圖片。
  * **📋 過往清單**：固定來源切換（本機熱資料／Google Drive 月度封存）與全行撐滿篩選按鈕，列表獨立滾動；內置當日換片相簿，編輯換片預設隱藏縮圖改按 `👁 睇相` 於最上層開大圖。
  * **📊 純本機離線 SVG 圖表**：固定 `最近 7 / 14 / 30 日` 切換列，單次 O(N) 索引高速運算；「生長趨勢曲線」切換體重／身高／頭圍採原地局部更新，零跳頂。
  * **🌱 成長檔案**：由快記「更多 → 🌱 打針／加固」直入，按 **`🥣 加固（預設）｜🌟 發展｜💉 疫苗`** 排序，頂置 48 小時針後觀察條、三合一接種地點定位／Google Maps，所有項目雙向自動連動時間線與過往清單。
  * **🧩 育兒工具大堂（底欄「⋯ 更多」）**：外掛式獨立模組入口，撳到先動態載入，零影響核心日常記錄。
* **日間／夜間無障礙視覺與覆診列印**：
  * 日間與夜間模式全面採用 `--on-accent` 確保 WCAG AA 對比度（深色暖橘按鈕配深色字，半夜護眼又清晰）。
  * 全站統一顯示香港中文日期格式 **`2026年12月2日 (三)`**；內置 **`@media print`** 覆診列印／存 PDF 排版，自動隱藏按鈕及防止記錄卡跨頁截斷。

---

## 2. 🔒 私隱政策與零第三方伺服器聲明

BB 嘅健康、換片相片、體溫、疫苗同成長資料極為私密，本專案由架構設計起即奉行 **「零開發者伺服器・數據完全自控」** 原則：

1. **零第三方伺服器與零追蹤**：本 App 為 100% 純前端靜態網頁（GitHub Pages），**無任何後台伺服器、無廣告、無 Google Analytics 或任何第三方數據收集腳本**。
2. **純單機模式**：如不設定同步，所有文字與相片只會保存在你手機瀏覽器嘅本機 **IndexedDB（`baby-tracker-unified.v1`）**，永不離開你部裝置。
3. **私人 Google 雙雲端模式**：啟用同步後，所有數據只會經你親自部署嘅 Google Apps Script 直接傳送至**你自己私人 Google 帳號**下嘅 Google Sheets 與 Google Drive 資料夾，開發者及任何外人均無法讀取。
4. **安全守則**：
   * 切勿將已填入真實 `FAMILY_SECRET` 家庭密碼嘅 `server/Code.gs` 上傳至公開 GitHub 專案（`.gitignore` 預設已忽略此檔）。
   * 如懷疑家庭密碼外洩，只需於 Google Apps Script 修改 `FAMILY_SECRET` 並部署「新版本」，舊密碼會即時徹底作廢。

---

## 3. 🚀 由零開始安裝、部署與日常上手指南

### A. 零設定快速體驗（純單機離線）
直接喺手機瀏覽器打開已部署嘅 GitHub Pages 網址即可開始記錄，所有資料自動安全保存於本機 IndexedDB；斷網（飛行模式）亦可照常使用。

### B. 自行部署至免費 GitHub Pages（約 3 分鐘）
1. 建立一個新 GitHub Repository（例：`baby-growth-tracker`），按下方兩層資料夾結構上傳所有前端檔案（**勿上傳含真實密碼嘅 `server/Code.gs`**）。
2. 進入 Repository 的 **Settings → Pages**，喺 **Build and deployment → Branch** 選擇 **`main` / `/ (root)`** 並按 **Save**。
3. 待 **Actions** 分頁出現綠色剔號後，開啟 `https://<你的用戶名>.github.io/<專案名>/` 即可使用。
4. 建議開啟 `.../tests.html` 確認 **37 / 37 項自動化單元測試全數 PASS**。

> **本機開發測試提醒**：本專案採用瀏覽器原生 ES Modules（`<script type="module">`），不可直接雙擊本機 `index.html`（`file://`）打開，請使用 GitHub Pages（`https://`）或本機 HTTP 伺服器（例如 `npx serve .` 或 `python3 -m http.server 8000`）。

### C. 啟用免費 Google 雙雲端多人同步與換片相簿（選用）
1. 開啟 [Google Sheets](https://sheets.google.com) 建立一份新空白試算表（例：`BB成長記錄表_資料庫`）。
2. 點選頂部選單 **「擴充功能」→「Apps Script」**，貼上 `server/Code.gs` 內容，將第 20 行 `FAMILY_SECRET` 改為你哋家庭專用嘅 6–12 位密碼並按儲存。
3. 按右上角 **「部署」→「新增部署作業」**：
   * 類型選 **「網頁應用程式」**
   * 執行身分：**「我」**
   * 誰可以存取：**「所有人」**（受你的 `FAMILY_SECRET` 密碼保護）
   * 完成 Google 帳號權限審查授權（如系統提示未驗證應用程式，按「進階 → 前往…… → 允許」），複製產生嘅 **`https://script.google.com/macros/s/.../exec`** 網址。
4. 打開 App 頂部 **`● 雲端同步`** → 貼上 `/exec` 網址、輸入剛才嘅家庭密碼與裝置名稱（例：`媽媽手機`）→ 按 **「儲存並立即同步」** 即完成！

### D. 家人一鍵連線與手機安裝成 App (PWA)
* **家人連線**：主設定人喺「雲端同步」按 **「📩 複製家庭邀請碼」** 傳去 WhatsApp；另一半或陪月只需喺自己手機打開 App →「雲端同步」→ 直接貼上邀請碼（就算連埋前後中文字或變咗細楷 `bbsync1:` 都識自動解讀）→ 按 **「連線」**。
* **安裝到手機主畫面**：
  * **iPhone (Safari)**：按底部「分享」圖示 → **「加入主畫面」**。
  * **Android (Chrome)**：按右上角選單 → **「安裝應用程式」／「加到主畫面」**。

### E. 日常使用與覆診小貼士
* **交更便條**：頂部 `📌 交更便條` 可寫低「已食維他命D、下餐加 10ml」等交帶，家人一撳打剔即時同步。
* **定期空間保養**：打開「雲端同步」可一鍵清空已上傳 Drive 嘅本機相片快取，或將超過 60 日舊記錄按月封存上 Google Drive（日後可喺「過往清單 → ☁️ Drive 月度封存」隨時翻查）。
* **母嬰健康院覆診**：喺過往清單按 **`📷 睇當日換片相`** 順序畀醫生睇全日便便相；或於電腦打開 App 按 `Ctrl + P` 直接列印／另存清晰 PDF。

---

## 4. 🛠️ 技術棧與兩層模組化資料夾架構

* **技術棧**：純原生 HTML5、CSS3（`@container`、`clamp()`、CSS Variables、`@media print`）、原生 ES Modules JavaScript（零框架、零打包、零外部 CDN）、IndexedDB、Service Worker（Network-First 離線優先）、Canvas / SVG 離線繪圖、Web Audio API、Google Apps Script（`SpreadsheetApp` + `DriveApp`）。

```text
baby-growth-tracker/                 # 根目錄（PWA 必要靜態入口與專案文件）
├── index.html                       # 單一輕量外殼（摘要、便條、常駐條、5分頁底欄、多層彈窗）
├── styles.css                       # 全站自適應樣式（WCAG AA 高對比、單手首屏、固定頂部滾動、列印）
├── sw.js                            # 離線優先 Service Worker（預快取全部 core/ 與 modules/）
├── manifest.webmanifest             # PWA 主畫面設定檔
├── icon-192.png                     # PWA 圖示 (192x192)
├── icon-512.png                     # PWA 圖示 (512x512)
├── apple-touch-icon.png             # iOS 主畫面圖示
├── tests.html                       # 瀏覽器免安裝自動化測試入口
├── README.md                        # 本專案說明書
├── UPDATE.md                        # 版本更新紀錄
├── BUGFIX.md                        # 實測除錯紀錄
├── LICENSE                          # MIT 授權條款
├── .gitignore                       # Git 忽略規則（防意外提交含密碼之 Code.gs 與系統雜檔）
├── core/                            # 【系統共用大腦】
│   ├── app-shell.js                 # 分階段啟動、統一計時收斂、動態 import() 與慳電定時器
│   ├── shell-ui.js                  # DOM 參照快取、AppError/runAction、防重疊多層彈窗堆疊
│   ├── shell-modals.js              # 6 大共用彈窗總管與統一 diaperPhotoActions
│   ├── db.js                        # 統一 IndexedDB (baby-tracker-unified.v1) 與 v0.9 無損遷移
│   ├── sync.js                      # Sheets 加速同步＋Drive 相片、月度冷封存與音檔引擎
│   ├── photo.js                     # Canvas 壓縮、LRU 30 張相片快取與 Web Share 存相簿
│   ├── whitenoise-engine.js         # 跨分頁常駐 Web Audio 合成、錄音與 Wake Lock 引擎
│   ├── utils.js                     # 15 行 Barrel 總出口，統一匯出以下 3 個純核心模組
│   ├── utils-constants.js           # 集中常數、LIMITS 驗證上限、JSDoc 型別與香港疫苗標準
│   ├── utils-domain.js              # 白名單安全 DOM、DST 安全日期、Emoji 截字與領域正規化
│   └── utils-views.js               # WeakMap 分段快取、O(N) 圖表索引、時間線、CSV 與邀請碼
├── modules/                         # 【獨立隔離分頁與外掛模組】（撳到先動態載入）
│   ├── mod-record.js                # 分頁 1：日常快記（食奶／瞓覺／換片／體溫生長／更多）
│   ├── mod-timeline.js              # 分頁 2：24H 時間線方案 B（固定頂部＋自動撐高＋PNG 匯出）
│   ├── mod-history.js               # 分頁 3：過往清單（固定篩選＋換片相簿＋Drive 月度封存）
│   ├── mod-charts.js                # 分頁 4：純本機離線 SVG 圖表（固定天數＋曲線原地切換）
│   ├── mod-growth.js                # 成長檔案（加固優先｜發展里程碑｜核對版香港疫苗）
│   ├── mod-more.js                  # 分頁 5：🧩 育兒工具大堂 (Plugin Hub)
│   └── mod-whitenoise.js            # 外掛模組：🌊 白噪音安撫機＋Drive 私人音檔庫
├── tests/                           # 【自動化測試】
│   └── tests.js                     # 37 組自動化單元測試
└── server/                          # 【後端參考範本】（⚠️ 由 .gitignore 保護，勿傳真密碼）
    └── Code.gs                      # Google Apps Script 後端範本（免重新授權升級）
```

---

## 5. Google 雙雲端試算表與資料夾分工

| 雲端位置 | 名稱 | 用途與權限說明 |
| :--- | :--- | :--- |
| **Google Sheets** | `Records`、`State`、`Growth` | 多人即時熱資料同步、跨手機計時狀態、交更便條、`purgeMeta` 防復活標記與成長檔案 |
| **Google Drive** | `BB成長記錄_換片相片` | 永久保存換片高清相片（支援跨手機睇相與覆診當日相簿） |
| **Google Drive** | `BB成長記錄_雲端資料庫` | 存放月度冷封存（`archive-YYYY-MM.json`）與雲端全庫快照（`backup-latest.json`） |
| **Google Drive** | `BB成長記錄_安撫音檔` | 私人安撫音檔庫，供家人同步自錄音檔或自行於電腦放入短音檔離線快取播放 |

---

## 6. 🛡️ 開發鐵則與自動化測試

1. **防 XSS 安全**：嚴禁使用 `innerHTML` 渲染用戶資料；全站透過 `el()`（白名單屬性與事件＋封鎖 `javascript:` 連結）建構 DOM。
2. **CSV 與邀請碼安全**：CSV 匯出抵禦公式注入（含首部空白＋公式）與 Unicode 控制字元；邀請碼設網址／密碼長度上限並兼容 WhatsApp 自動轉細楷。
3. **跨裝置與無障礙**：輸入框字體嚴格 `>= 16px` 防 iOS 縮放；按鈕沿用 `--on-accent` 保持 WCAG AA 對比度；版本封存建議於 GitHub **Releases** 打 Tag 留底。
4. **免重新授權後端升級**：`Code.gs` 嚴格沿用既有 `SpreadsheetApp` 與 `DriveApp`，升級時只需於 Apps Script「管理部署作業 → 編輯 → 新版本 → 部署」，**不改 `/exec` 網址、家人手機免重連**。
5. **自動化單元測試**：開啟 `.../tests.html` 可即時執行 **37 組自動化測試**（涵蓋奶量驗證、跨午夜拆段、計時互斥、固定 Session ID 防重覆、IndexedDB LRU 淘汰、成長雙向連動、DOM 白名單、O(N) 圖表索引與安全防護）。

---

## 7. 📸 介面截圖（選填展示區）

> 你可隨時於 Repository 建立 `docs/screenshots/` 資料夾放入手機實機截圖（記得裁走個人隱私資料），並取消下方註解即可喺 GitHub 首頁顯示：
> <!-- ![快記首屏](./docs/screenshots/record.png) ![24H 時間線](./docs/screenshots/timeline.png) ![統計圖表](./docs/screenshots/charts.png) -->