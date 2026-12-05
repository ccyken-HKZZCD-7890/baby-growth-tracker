/* ==========================================================================
   BB成長記錄表 v1.4 — core/utils.js（精簡統一總出口 Barrel）
   已按職責拆分為 4 個獨立純模組，現有 core/ 與 modules/ 檔案無須修改任何 import：
   1. ./utils-constants.js — 常數、LIMITS 驗證上限、JSDoc 型別與香港疫苗來源標準
   2. ./utils-domain.js    — 白名單 DOM、DST 安全日期、Emoji 清理、統一驗證與領域模型
   3. ./utils-diaper.js    — 輕量尿片格價計算、逐項 ID 合併與防撞數存貨扣減引擎
   4. ./utils-views.js     — WeakMap 分段快取、O(N) 圖表索引、時間線、CSV、備份與邀請碼
   ========================================================================== */

export * from './utils-constants.js';
export * from './utils-domain.js';
export * from './utils-diaper.js';
export * from './utils-views.js';
