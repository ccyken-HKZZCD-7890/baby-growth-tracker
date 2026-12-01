# BB成長記錄表 — 更新紀錄 (UPDATE)

> **版本號規則**：
> - `v0.x`：正式發佈前嘅測試及微調版本
> - `v1.0`：正式完成發佈版本（全模組化統一 IndexedDB＋Google 雙雲端架構）
> - `v1.x`：正式版後嘅小修改、微調或修復 Bug
> - `v2.0`+：正式版後嘅重大架構或大型新功能升級

---

## v1.0（2026-12-02）— 正式版：全模組化動態懶加載、統一 IndexedDB 資料大腦與 Google Drive 熱冷分離
- **精簡兩層模組化架構（零框架、零打包、GitHub Pages 原生支援）**：
  - 轉為單一輕量外殼（`index.html` ＋ `core/app-shell.js`）配搭原生 ES Modules 動態 `import()` 懶加載；5 大分頁（`modules/mod-record.js`、`mod-timeline.js`、`mod-history.js`、`mod-charts.js`、`mod-growth.js`）完全隔離，撳分頁先載入、二次切換零閃屏秒開，跨分頁常駐計時條絕不中斷。
  - 原 `v0.9` 獨立嘅 `growth.html` 正式無縫融入為底部第 5 分頁「🌱 成長」。
  - `sw.js` 升至 `baby-tracker-shell-v1.0`，安裝時預快取全部 `core/` 與 `modules/` 檔案，確保飛機模式首次點入未開過嘅分頁一樣順利載入。
- **全面統一 `IndexedDB` 資料大腦（`core/db.js`，資料庫 `baby-tracker-unified.v1`）**：
  - 徹底告別 5MB `localStorage` 容量限制與容量預警，將日常熱記錄、成長檔案、共用狀態、離線佇列、相片快取及歷史月度快取全面收歸單一 IndexedDB。
  - 內置由 `v0.9`（`localStorage` ＋ 舊版 `growth.v1` ＋ 舊版 `photos.v1`）**自動無損過戶機制**，升級免手動匯入。
- **零本機備份檔＋Google Drive 雙雲端熱冷分離（免重授權・免改網址・家人手機免重連）**：
  - `server/Code.gs` 嚴格沿用現有 `SpreadsheetApp` 與 `DriveApp` 權限，新增自動建立 Google Drive **`BB成長記錄_雲端資料庫`** 資料夾，支援：
    1. **月度冷封存（60 / 180 / 365 日可選）**：自動將舊記錄按月寫入 `archive-YYYY-MM.json` 並更新全庫快照 `backup-latest.json`，同時清理本機與試算表並寫入 `purgeMeta` 防復活。
    2. **一鍵雲端全庫備份**：直上 Google Drive，唔再佔用手機下載位，亦方便隨時於電腦複製保存。
    3. **歷史月份翻查**：於「過往清單 → ☁️ Drive 月度封存」按需拉取舊月份記錄及原圖相片。
- **換片相片空間保養強化**：
  - 本機 `photoCache` 採 **30 張已上傳相片 LRU 滾動快取**（未上傳雲端者絕不自動清除），並於「☁️ 雲端同步」提供 **「🧹 清空本機相片快取」**，高清睇相視窗亦新增 **「📤 存落相簿／分享」**。
- **自動化測試升級**：新增原生 ES Module 測試套件 `tests.html` ＋ `tests/tests.js`（共 **16 組**，涵蓋統一 IndexedDB、30 張相片 LRU 保護、跨午夜拆段、互斥計時及封存防復活）。

---

## v0.9（2026-12-01）— 一鍵封存防復活、獨立 IndexedDB 成長檔案模組、交更便條與容量預警
- 新增「一鍵封存舊資料」、獨立 `growth.html` 成長檔案模組、頂部「📌 交更便條」與 3,500 筆容量預警。