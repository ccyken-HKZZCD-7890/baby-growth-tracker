/* ==========================================================================
   BB成長記錄表 v1.4 — tests/tests.js（原生 ES Module 瀏覽器自動化測試套件）
   共 51 組單元測試：涵蓋核心驗證、跨午夜拆段、雙機計時防重覆、統一 IndexedDB、
   成長雙向連動、安全白名單、WHO 生長百分位，以及 v1.4 尿片格價、Cap 圖解析與防撞數存貨倉
   ========================================================================== */

import * as Utils from '../core/utils.js';
import {
  findNextDoctorAppointment,
  buildCopiedUncheckedQuestions,
  buildDoctorReportData,
  formatDoctorReportText
} from '../core/utils-doctor.js';
import { createUnifiedDB } from '../core/db.js';
import { createPhotoManager } from '../core/photo.js';
import { makeSeamlessAudioBuffer } from '../core/whitenoise-engine.js';
import { parseDiaperOcrText, getGeminiDailyUsage } from '../core/diaper-ocr.js';
import {
  buildSessionRecordId,
  findCompletedSessionRecord,
  reconcileTimersWithRecords
} from '../core/sync.js';
import {
  AppError,
  runAction,
  createModalStack,
  createToastManager,
  setupServiceWorkerUpdates
} from '../core/shell-ui.js';
import modRecord from '../modules/mod-record.js';
import modHistory from '../modules/mod-history.js';
import modTimeline from '../modules/mod-timeline.js';
import modCharts from '../modules/mod-charts.js';
import modGrowth from '../modules/mod-growth.js';
import modNewbornTodo from '../modules/mod-newborn-todo.js';
import modQuickSettings from '../modules/mod-quick-settings.js';
import modMore from '../modules/mod-more.js';
import modDiaper from '../modules/mod-diaper.js';
import modDoctor from '../modules/mod-doctor.js';
import { createShellModals } from '../core/shell-modals.js';
import { createEditRecordModal } from '../core/shell-modal-edit.js';
import {
  validateHealthMetrics,
  createDiaperConditionFields,
  createPumpEntryFields,
  createDiaperProductSelectors,
  notifyDiaperSavedWithPhotoPrompt
} from '../core/form-widgets.js';

const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || '斷言失敗');
}

function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error((msg || '數值不相符') + '：預期 ' + JSON.stringify(expected) + '，實際 ' + JSON.stringify(actual));
  }
}

/* ==================== 1. Core Version & Validation ==================== */

test('01. 版本號必須正確為 v1.5.8f 且資料庫名稱鎖定 baby-tracker-unified.v1', () => {
  assertEqual(Utils.APP_VERSION, 'v1.5.8f');
  assertEqual(Utils.CORE_BUILD, 'v1.5.8f');
  assertEqual(Utils.UNIFIED_DB_NAME, 'baby-tracker-unified.v1');
});

test('02. 瓶餵奶量驗證：接受 1–500 整數，拒絕 0、小數、超上限；親餵允許 0', () => {
  assertEqual(Utils.validateAmount('120', 'formula').valid, true);
  assertEqual(Utils.validateAmount('0', 'formula').valid, false);
  assertEqual(Utils.validateAmount('12.5', 'formula').valid, false);
  assertEqual(Utils.validateAmount('501', 'formula').valid, false);
  assertEqual(Utils.validateAmount('', 'direct').valid, true);
  assertEqual(Utils.validateAmount('0', 'direct').amountMl, 0);
});

test('03. 親餵左右邊記錄標準化與摘要顯示', () => {
  const rec = Utils.normalizeRecord({
    category: 'feed',
    feedMode: 'breast',
    breastSide: 'right',
    timestamp: Date.now()
  });
  assert(rec && rec.feedMode === 'breast' && rec.milkType === 'direct' && rec.breastSide === 'right');
  assert(Utils.formatRecordShortSummary(rec).includes('親餵（右邊）'));
});

test('04. 換片尿屎異常警報欄位標準化與 photoId 100% 保留', () => {
  const rec = Utils.normalizeRecord({
    category: 'diaper',
    diaperType: 'both',
    urineColor: 'dark_yellow',
    poopColor: 'abnormal',
    photoId: 'dp_20261202_0930_abc123',
    timestamp: Date.now()
  });
  assertEqual(rec.urineColor, 'dark_yellow');
  assertEqual(rec.poopColor, 'abnormal');
  assertEqual(rec.photoId, 'dp_20261202_0930_abc123');
});

test('05. 更多 → 筆記支援 500 字上限，一般類別限制 120 字', () => {
  const longText = '字'.repeat(480);
  const noteRec = Utils.normalizeRecord({
    category: 'more',
    subType: 'note_entry',
    note: longText,
    timestamp: Date.now()
  });
  const feedRec = Utils.normalizeRecord({
    category: 'feed',
    amountMl: 90,
    note: longText,
    timestamp: Date.now()
  });
  assertEqual(noteRec.note.length, 480);
  assertEqual(feedRec.note.length, 120);
});

/* ==================== 2. Midnight Splitting & 24H Proportional Layout ==================== */

test('06. 跨午夜瞓覺自動拆分為兩日獨立片段', () => {
  const start = new Date(2026, 11, 1, 22, 30, 0).getTime();
  const end = new Date(2026, 11, 2, 2, 15, 0).getTime();
  const sleepRec = Utils.normalizeRecord({
    id: 's1',
    category: 'sleep',
    startTime: start,
    endTime: end,
    timestamp: end
  });
  const segs = Utils.splitSleepByLocalDay(sleepRec);
  assertEqual(segs.length, 2);
  assertEqual(segs[0].dateKey, '2026-12-01');
  assertEqual(segs[0].endLabel, '24:00');
  assertEqual(segs[1].dateKey, '2026-12-02');
  assertEqual(segs[1].startLabel, '00:00');
});

test('07. 跨午夜計時食奶：兩日時間線均顯示色塊，但奶量 ml 只計入完成日', () => {
  const start = new Date(2026, 11, 1, 23, 50, 0).getTime();
  const end = new Date(2026, 11, 2, 0, 15, 0).getTime();
  const rec = Utils.normalizeRecord({
    id: 'f_cross',
    category: 'feed',
    amountMl: 150,
    milkType: 'formula',
    startTime: start,
    endTime: end,
    timestamp: end
  });
  const d1 = Utils.getTimelineDataForDate([rec], '2026-12-01');
  const d2 = Utils.getTimelineDataForDate([rec], '2026-12-02');
  assertEqual(d1.events.length, 1);
  assertEqual(d1.summary.totalMilkMl, 0);
  assertEqual(d2.events.length, 1);
  assertEqual(d2.summary.totalMilkMl, 150);
});

test('08. 24H 時間線方案 B 按小時分桶：同鐘點多項活動順序排列且睡眠色帶精準覆蓋跨鐘點', () => {
  const sStart = new Date(2026, 11, 2, 1, 20, 0).getTime();
  const sEnd = new Date(2026, 11, 2, 3, 10, 0).getTime();
  const recs = [
    Utils.normalizeRecord({ id: 'tb_s', category: 'sleep', startTime: sStart, endTime: sEnd, timestamp: sEnd }),
    Utils.normalizeRecord({ id: 'tb_f2', category: 'feed', amountMl: 120, timestamp: new Date(2026, 11, 2, 10, 35, 0).getTime() }),
    Utils.normalizeRecord({ id: 'tb_f1', category: 'diaper', diaperType: 'wet', timestamp: new Date(2026, 11, 2, 10, 10, 0).getTime() })
  ];
  const tl = Utils.getTimelineDataForDate(recs, '2026-12-02');
  const buckets = Utils.buildHourlyTimelineBuckets(tl);
  assertEqual(buckets.length, 24);
  assertEqual(buckets[1].sleepBands.length, 1);
  assertEqual(buckets[2].sleepBands.length, 1);
  assertEqual(buckets[3].sleepBands.length, 1);
  assertEqual(buckets[4].sleepBands.length, 0);
  assertEqual(buckets[10].events.length, 2);
  assertEqual(buckets[10].events[0].record.id, 'tb_f1');
  assertEqual(buckets[10].events[1].record.id, 'tb_f2');
});

/* ==================== 3. Dual-Timer Mutex & History Ordering ==================== */

test('09. 食奶／瞓覺計時器絕對互斥與離線雙開衝突仲裁（保留較早開始項）', () => {
  const t1 = 1700000000000;
  const t2 = 1700000060000;
  const timers = {
    feed: Utils.startTimer(t1),
    sleep: Utils.createIdleTimer(0)
  };
  assertEqual(Utils.canStartTimer(timers, 'sleep').allowed, false);

  const conflict = Utils.resolveDualRunningTimers({
    feed: Utils.startTimer(t1),
    sleep: Utils.startTimer(t2)
  }, t2 + 1000);
  assertEqual(conflict.conflictResolved, true);
  assertEqual(conflict.feed.status, 'running');
  assertEqual(conflict.sleep.status, 'idle');
});

test('10. 過往清單分組：最新日子排最頂，同日由早到晚排序', () => {
  const r1 = Utils.normalizeRecord({ id: 'a', category: 'feed', amountMl: 60, timestamp: new Date(2026, 11, 2, 14, 0).getTime() });
  const r2 = Utils.normalizeRecord({ id: 'b', category: 'feed', amountMl: 90, timestamp: new Date(2026, 11, 2, 8, 0).getTime() });
  const r3 = Utils.normalizeRecord({ id: 'c', category: 'feed', amountMl: 120, timestamp: new Date(2026, 11, 1, 20, 0).getTime() });
  const groups = Utils.groupHistoryByDay([r1, r2, r3]);
  assertEqual(groups[0].dateKey, '2026-12-02');
  assertEqual(groups[0].records[0].id, 'b');
  assertEqual(groups[0].records[1].id, 'a');
  assertEqual(groups[1].dateKey, '2026-12-01');
});

test('11. 當日換片相簿篩選：按時間由早到晚只抽取附相片記錄', () => {
  const d1 = Utils.normalizeRecord({ id: 'd1', category: 'diaper', diaperType: 'wet', photoId: 'p2', timestamp: new Date(2026, 11, 2, 16, 0).getTime() });
  const d2 = Utils.normalizeRecord({ id: 'd2', category: 'diaper', diaperType: 'dirty', photoId: 'p1', timestamp: new Date(2026, 11, 2, 9, 0).getTime() });
  const d3 = Utils.normalizeRecord({ id: 'd3', category: 'diaper', diaperType: 'wet', timestamp: new Date(2026, 11, 2, 12, 0).getTime() });
  const photos = Utils.getDiaperPhotosForDate([d1, d2, d3], '2026-12-02');
  assertEqual(photos.length, 2);
  assertEqual(photos[0].photoId, 'p1');
  assertEqual(photos[1].photoId, 'p2');
});

/* ==================== 4. Soft-Delete, Merge, Archive Purge & 48h Vaccine ==================== */

test('12. 軟刪除、8 秒復原與 Last-Write-Wins 跨機合併', () => {
  const rec = Utils.normalizeRecord({ id: 'x1', category: 'feed', amountMl: 90, timestamp: 1000, updatedAt: 1000 });
  const del = Utils.softDeleteRecord([rec], 'x1', 2000);
  assertEqual(del.deleted.deletedAt, 2000);
  const merged = Utils.mergeRecordsById([rec], [del.deleted]);
  assertEqual(merged.records[0].deletedAt, 2000);
  const restored = Utils.restoreSoftDeletedRecord(merged.records, 'x1', 3000);
  assertEqual(restored[0].deletedAt, null);
});

test('13. 熱冷封存清理與 purgeMeta 防舊機復活機制', () => {
  const now = Date.now();
  const oldTs = now - 90 * 86400 * 1000;
  const rOld = Utils.normalizeRecord({ id: 'old1', category: 'feed', amountMl: 60, timestamp: oldTs, updatedAt: oldTs });
  const rNew = Utils.normalizeRecord({ id: 'new1', category: 'feed', amountMl: 120, timestamp: now - 1000, updatedAt: now - 1000 });
  const rDel = Utils.normalizeRecord({ id: 'del1', category: 'feed', amountMl: 60, timestamp: now - 5000, updatedAt: now - 5000, deletedAt: now - 5000 });

  const cutoff = now - 60 * 86400 * 1000;
  const pruned = Utils.pruneRecordsForArchive([rOld, rNew, rDel], cutoff);
  assertEqual(pruned.kept.length, 1);
  assertEqual(pruned.removedOldCount, 1);
  assertEqual(pruned.removedDeletedCount, 1);

  const afterPurge = Utils.applyRemotePurgeMeta([rOld, rNew, rDel], { purgedAt: now, cutoffMs: cutoff });
  assertEqual(afterPurge.length, 1);
  assertEqual(afterPurge[0].id, 'new1');
});

test('14. 香港疫苗 48 小時針後觀察提示自動偵測', () => {
  const now = Date.now();
  const vac = Utils.normalizeGrowthItem({
    id: 'vac_dtap_1',
    kind: 'vaccine',
    title: '混合疫苗第一次',
    done: true,
    date: Utils.toLocalDateKey(now - 6 * 3600 * 1000),
    vaccinatedAt: now - 6 * 3600 * 1000,
    updatedAt: now
  });
  const alerts = Utils.getRecentVaccine48hAlerts([vac], now);
  assertEqual(alerts.length, 1);
  assert(alerts[0].hoursLeft > 0 && alerts[0].hoursLeft <= 48);
});

test('15. 家庭邀請碼編解碼驗證 (BBSYNC2- Base32 全細楷／WhatsApp 夾雜文字／兼容舊版 BBSYNC1:)', () => {
  const url = 'https://script.google.com/macros/s/AKfycbTest123/exec';
  const code = Utils.encodeFamilyInvite(url, '密碼AbC123');
  assert(code.startsWith('BBSYNC2-'));
  assert(!code.includes(':'));

  const decoded = Utils.decodeFamilyInvite(code);
  assertEqual(decoded.valid, true);
  assertEqual(decoded.url, url);
  assertEqual(decoded.secret, '密碼AbC123');

  const waMsg = '家庭同步邀請碼： ' + code.toLowerCase() + ' 貼落去就得';
  const waDecoded = Utils.decodeFamilyInvite(waMsg);
  assertEqual(waDecoded.valid, true);
  assertEqual(waDecoded.url, url);
  assertEqual(waDecoded.secret, '密碼AbC123');

  const legacyB64 = btoa(JSON.stringify({ url, secret: 'secret888' }));
  const legacyDecoded = Utils.decodeFamilyInvite('BBSYNC1:' + legacyB64);
  assertEqual(legacyDecoded.valid, true);
  assertEqual(legacyDecoded.url, url);
  assertEqual(legacyDecoded.secret, 'secret888');

  const brokenLegacy = Utils.decodeFamilyInvite(('BBSYNC1:' + legacyB64).toLowerCase());
  assertEqual(brokenLegacy.valid, false);
  assert(brokenLegacy.error.includes('BBSYNC2-'));
});

/* ==================== 5. Unified IndexedDB & LRU Photo Cache ==================== */

test('16. 統一 IndexedDB：讀寫日常記錄、成長檔案、相片 30 張 LRU 淘汰且保護待上傳相片', async () => {
  const testDbName = 'baby-tracker-test-' + Date.now();
  const db = createUnifiedDB(testDbName);
  await db.openDb();

  await db.putRecord({ id: 't_rec_1', category: 'feed', amountMl: 120, timestamp: Date.now() });
  const recs = await db.getAllRecords();
  assertEqual(recs.length, 1);
  assertEqual(recs[0].amountMl, 120);

  await db.putGrowthItem({ id: 'vac_bcg', kind: 'vaccine', title: '卡介苗', done: true, date: '2026-12-01' });
  const grs = await db.getAllGrowth();
  assertEqual(grs.length, 1);

  await db.putPhoto({ photoId: 'p_pending', dataUrl: 'data:image/jpeg;base64,AA', pendingUpload: true });
  for (let i = 0; i < 32; i += 1) {
    await db.putPhoto({
      photoId: 'p_up_' + i,
      dataUrl: 'data:image/jpeg;base64,BB',
      pendingUpload: false,
      cachedAt: 1000 + i
    });
  }
  const stats = await db.getPhotoCacheStats();
  assertEqual(stats.pendingCount, 1, '未上傳相片絕不可被 LRU 清除');
  assert(stats.uploadedCount <= 30, '已上傳相片快取應受 30 張上限約束');

  const cleared = await db.clearUploadedPhotoCache();
  assert(cleared > 0);
  const statsAfter = await db.getPhotoCacheStats();
  assertEqual(statsAfter.uploadedCount, 0);
  assertEqual(statsAfter.pendingCount, 1, '一鍵清空快取必須保留未上傳相片');

  if (typeof indexedDB !== 'undefined') {
    try { indexedDB.deleteDatabase(testDbName); } catch (_) {}
  }
});

test('52. compareDraftDiaperPrice：即時計算單價並同過往最平方案自動對比（含編輯排除自身）', () => {
  const incomplete = Utils.compareDraftDiaperPrice([], { size: 'M', diaperKind: 'tape', totalPrice: '', piecesPerPack: '64' });
  assertEqual(incomplete.ready, false);
  assertEqual(incomplete.status, 'incomplete');

  const first = Utils.compareDraftDiaperPrice([], { brand: 'Merries', size: 'M', diaperKind: 'tape', totalPrice: '128', piecesPerPack: '64', packCount: '1' });
  assertEqual(first.ready, true);
  assertEqual(first.status, 'first');
  assertEqual(first.unitPrice, 2);

  const history = [
    { id: 'p1', brand: 'Merries 花王', size: 'M', diaperKind: 'tape', totalPrice: 128, piecesPerPack: 64, packCount: 1, updatedAt: 1000 }, // $2.00
    { id: 'p2', brand: 'Pampers', size: 'M', diaperKind: 'tape', totalPrice: 120, piecesPerPack: 50, packCount: 1, updatedAt: 1100 } // $2.40
  ];

  const cheaper = Utils.compareDraftDiaperPrice(history, { brand: 'Huggies', size: 'M', diaperKind: 'tape', totalPrice: '90', piecesPerPack: '50', packCount: '1' });
  assertEqual(cheaper.status, 'cheaper');
  assertEqual(cheaper.bestPeer.id, 'p1');
  assertEqual(cheaper.diffVsBest, -0.2);

  const tied = Utils.compareDraftDiaperPrice(history, { brand: 'Huggies', size: 'M', diaperKind: 'tape', totalPrice: '100', piecesPerPack: '50', packCount: '1' });
  assertEqual(tied.status, 'tied');

  const pricier = Utils.compareDraftDiaperPrice(history, { brand: 'Pampers', size: 'M', diaperKind: 'tape', totalPrice: '110', piecesPerPack: '50', packCount: '1' });
  assertEqual(pricier.status, 'pricier');
  assertEqual(pricier.bestPeer.id, 'p1');
  assertEqual(pricier.diffVsBest, 0.2);
  assert(pricier.brandBestPeer && pricier.brandBestPeer.id === 'p2', '應識別同牌子歷史最平以判斷是否牌子新低');

  const editingP1 = Utils.compareDraftDiaperPrice(history, { brand: 'Merries 花王', size: 'M', diaperKind: 'tape', totalPrice: '128', piecesPerPack: '64', packCount: '1' }, 'p1');
  assertEqual(editingP1.status, 'cheaper', '編輯 p1 時應排除自身，只同 p2 ($2.40) 比較');
  assertEqual(editingP1.bestPeer.id, 'p2');
});

test('53. createModalStack.openDynamic 同時支援 content 與 bodyNode 參數', () => {
  const dynModal = document.createElement('div');
  dynModal.hidden = true;
  const dynTitle = document.createElement('div');
  const dynBody = document.createElement('div');
  const dynClose = document.createElement('button');

  const stack = createModalStack({
    doc: document,
    dynamicModal: dynModal,
    dynamicTitle: dynTitle,
    dynamicBody: dynBody,
    dynamicClose: dynClose
  });

  const n1 = document.createElement('span');
  n1.textContent = '內容A';
  stack.openDynamic({ title: '測試A', content: n1 });
  assertEqual(dynBody.children.length, 1);
  assertEqual(dynBody.firstChild, n1);

  const n2 = document.createElement('span');
  n2.textContent = '內容B';
  stack.openDynamic({ title: '測試B', bodyNode: n2 });
  assertEqual(dynBody.children.length, 1);
  assertEqual(dynBody.firstChild, n2);
});

/* ==================== 6. Growth Module, Rich Solid Food & Timeline/History Bridge ==================== */

test('17. 分頁一「更多」合併去重：隱藏獨立打針／加固／里程碑，避免與成長檔案重複', () => {
  assert(Array.isArray(Utils.RECORD_MORE_HIDDEN_IDS));
  assert(Utils.RECORD_MORE_HIDDEN_IDS.includes('vaccine'));
  assert(Utils.RECORD_MORE_HIDDEN_IDS.includes('solid'));
  assert(Utils.RECORD_MORE_HIDDEN_IDS.includes('milestone'));
});

test('18. 成長檔案加固試食完整欄位：12 種食材、質地、7 大致敏原與試食日數保留', () => {
  assert(Utils.SOLID_FOOD_PRESETS.length >= 12, '應保留 12 種常用加固食材');
  assert(Utils.SOLID_TEXTURES.length >= 6, '應保留質地與份量標籤');
  assert(Utils.SOLID_ALLERGENS.length >= 7, '應保留 7 大常見食物致敏原');

  const item = Utils.normalizeGrowthItem({
    id: 'solid_egg_01',
    kind: 'solid',
    foodName: '蛋黃',
    texture: '糊狀/蓉狀・1–2 匙',
    allergen: '雞蛋',
    trialDays: 3,
    reaction: 'watch',
    date: '2026-12-02',
    time: '12:30',
    note: '食完精神好'
  });
  assertEqual(item.foodName, '蛋黃');
  assertEqual(item.texture, '糊狀/蓉狀・1–2 匙');
  assertEqual(item.allergen, '雞蛋');
  assertEqual(item.trialDays, 3);
  assertEqual(item.reaction, 'watch');
  assertEqual(item.date, '2026-12-02');
  assertEqual(item.time, '12:30');
});

test('19. 成長檔案自動連動 24H 時間線與過往清單（新增、更新與取消同步軟刪除）', () => {
  const now = new Date(2026, 11, 2, 14, 0, 0).getTime();

  const vacLinked = Utils.buildLinkedRecordFromGrowth({
    id: 'vac_dtap_1',
    kind: 'vaccine',
    stage: '2 個月',
    title: '混合疫苗第一次',
    done: true,
    date: '2026-12-02',
    time: '10:15',
    note: '母嬰健康院'
  }, null, now);
  assert(vacLinked && vacLinked.id === 'gr_rec_vac_dtap_1');
  assertEqual(vacLinked.category, 'more');
  assertEqual(vacLinked.subType, 'vaccine');
  assertEqual(vacLinked.growthId, 'vac_dtap_1');
  assertEqual(Utils.formatTimeHM(vacLinked.timestamp), '10:15');

  const solidLinked = Utils.buildLinkedRecordFromGrowth({
    id: 'solid_egg_01',
    kind: 'solid',
    foodName: '蛋黃',
    texture: '糊狀/蓉狀',
    allergen: '雞蛋',
    trialDays: 2,
    reaction: 'watch',
    date: '2026-12-02',
    time: '12:30'
  }, null, now);
  assert(solidLinked && solidLinked.id === 'gr_rec_solid_egg_01');
  assertEqual(solidLinked.subType, 'solid');
  assert(solidLinked.detailText.includes('蛋黃（觀察中）'));
  assert(solidLinked.detailText.includes('致敏原:雞蛋'));
  assert(solidLinked.detailText.includes('第2日'));

  const tl = Utils.getTimelineDataForDate([vacLinked, solidLinked], '2026-12-02');
  assertEqual(tl.events.length, 2);

  const vacRemoved = Utils.buildLinkedRecordFromGrowth({
    id: 'vac_dtap_1',
    kind: 'vaccine',
    title: '混合疫苗第一次',
    done: false
  }, vacLinked, now + 5000);
  assert(vacRemoved && vacRemoved.deletedAt > 0);
  assertEqual(Utils.getActiveRecords([vacRemoved, solidLinked]).length, 1);
});

/* ==================== 7. v1.1 Additions: Unified Date, HK Vaccines & Location ==================== */

test('20. 跨裝置統一中文日期格式：2026-12-02 永遠顯示「2026年12月2日 (三)」', () => {
  assertEqual(Utils.formatDateChineseWithWeekday('2026-12-02'), '2026年12月2日 (三)');
  assertEqual(Utils.formatDateChineseWithWeekday('2026-01-04'), '2026年1月4日 (日)');
});

test('21. 香港兒童免疫接種計劃完整核對：0–18 個月 14 針＋小學階段 4 針＋自費快捷鍵', () => {
  const infantVacs = Utils.HK_VACCINE_SCHEDULE.filter((v) => v.group === 'infant');
  const schoolVacs = Utils.HK_VACCINE_SCHEDULE.filter((v) => v.group === 'school');
  assertEqual(infantVacs.length, 14);
  assertEqual(schoolVacs.length, 4);
  assert(Utils.HK_PRIVATE_VACCINE_PRESETS.length >= 7);
});

test('22. 疫苗詳情完整欄位保留（改名、地點、座標、48H反應）並連動至時間線／清單', () => {
  const now = new Date(2026, 11, 2, 10, 30, 0).getTime();
  const vac = Utils.normalizeGrowthItem({
    id: 'vac_dtap_1',
    kind: 'vaccine',
    stage: '2 個月',
    title: '六合一混合疫苗（私家）',
    done: true,
    date: '2026-12-02',
    time: '10:30',
    location: '西九龍母嬰健康院',
    locationCoords: { lat: 22.3265, lng: 114.1592 },
    reaction48h: '針口微紅、37.4°C',
    note: '左大腿接種'
  });
  assertEqual(vac.title, '六合一混合疫苗（私家）');
  assertEqual(vac.location, '西九龍母嬰健康院');
  assertEqual(vac.locationCoords.lat, 22.3265);
  assertEqual(vac.reaction48h, '針口微紅、37.4°C');

  const linked = Utils.buildLinkedRecordFromGrowth(vac, null, now);
  assert(linked.detailText.includes('六合一混合疫苗（私家）'));
  assert(linked.detailText.includes('西九龍母嬰健康院'));
  assert(linked.note.includes('48H反應：針口微紅、37.4°C'));
});

/* ==================== 8. v1.1.3 Additions: Cross-Device Timer Anti-Duplicate ==================== */

test('23. 雙機計時固定 Session ID：離線同時儲存同一餐食奶，合併後絕不重複變兩餐', () => {
  const tStart = 1764640000000;
  const fixedId = buildSessionRecordId('feed', tStart);
  assertEqual(fixedId, 'sess_feed_' + tStart);

  const phoneARec = Utils.normalizeRecord({
    id: fixedId,
    category: 'feed',
    amountMl: 120,
    milkType: 'formula',
    startTime: tStart,
    endTime: tStart + 600000,
    timestamp: tStart + 600000,
    updatedAt: tStart + 600000
  });
  const phoneBRec = Utils.normalizeRecord({
    id: fixedId,
    category: 'feed',
    amountMl: 120,
    milkType: 'formula',
    startTime: tStart,
    endTime: tStart + 605000,
    timestamp: tStart + 605000,
    updatedAt: tStart + 605000
  });

  const merged = Utils.mergeRecordsById([phoneARec], [phoneBRec]);
  assertEqual(merged.records.length, 1, '相同計時區段合併後必須只保留 1 筆食奶記錄');
  assertEqual(merged.records[0].id, fixedId);

  const found = findCompletedSessionRecord(merged.records, 'feed', tStart);
  assert(found && found.id === fixedId, '應可精準偵測該計時區段已經完成儲存');
});

test('24. 防殭屍計時器校正：另一部手機已完成儲存後，殘留計時狀態自動歸零', () => {
  const tStart = 1764641000000;
  const completedFeed = Utils.normalizeRecord({
    id: buildSessionRecordId('feed', tStart),
    category: 'feed',
    amountMl: 150,
    milkType: 'formula',
    startTime: tStart,
    endTime: tStart + 900000,
    timestamp: tStart + 900000,
    updatedAt: tStart + 900000
  });

  const staleTimers = {
    feed: Utils.startTimer(tStart),
    sleep: Utils.createIdleTimer(0)
  };

  const reconciled = reconcileTimersWithRecords(staleTimers, [completedFeed], tStart + 910000);
  assertEqual(reconciled.clearedKinds.length, 1);
  assertEqual(reconciled.clearedKinds[0].kind, 'feed');
  assertEqual(reconciled.timers.feed.status, 'idle', '已完成計時嘅殘留計時器必須自動重置為 idle');
});

/* ==================== 9. v1.2 Additions: White Noise & Drive Audio Validation ==================== */

test('25. 白噪音定時選項、雲端快取上限與自訂音檔等功率無縫循環 (makeSeamlessAudioBuffer)', () => {
  assertEqual(Utils.WHITENOISE_TIMERS.join(','), '0,15,30,60');
  assertEqual(Utils.AUDIO_MAX_RECORD_SEC, 15);
  assertEqual(Utils.DRIVE_AUDIO_CACHE_LIMIT, 8);

  // Fake lightweight AudioContext / AudioBuffer to test equal-power crossfade math
  const sr = 1000;
  const makeFakeBuf = (durSec) => {
    const len = Math.floor(sr * durSec);
    const ch = new Float32Array(len);
    for (let i = 0; i < len; i += 1) ch[i] = 1.0;
    return {
      sampleRate: sr,
      length: len,
      duration: durSec,
      numberOfChannels: 1,
      getChannelData: () => ch
    };
  };
  const fakeCtx = {
    createBuffer: (channels, len, sampleRate) => {
      const data = new Float32Array(len);
      return {
        numberOfChannels: channels,
        length: len,
        duration: len / sampleRate,
        sampleRate,
        getChannelData: () => data
      };
    }
  };

  // Long ambient clip (>= 18s) uses 2.0s crossfade (20s -> 18s)
  const longSeamless = makeSeamlessAudioBuffer(fakeCtx, makeFakeBuf(20));
  assertEqual(longSeamless.length, 18000);
  // Short parent voice clip (< 18s) uses 0.15s crossfade (10s -> 9.85s)
  const shortSeamless = makeSeamlessAudioBuffer(fakeCtx, makeFakeBuf(10));
  assertEqual(shortSeamless.length, 9850);
});

test('26. v1.2 音檔防呆驗證：接受常見音檔（≤6MB），拒絕超過上限或非音檔格式', () => {
  assertEqual(Utils.validateAudioFileMeta('mama_shush.m4a', 240000, 'audio/mp4').valid, true);
  assertEqual(Utils.validateAudioFileMeta('lullaby.mp3', 2 * 1024 * 1024, 'audio/mpeg').valid, true);
  assertEqual(Utils.validateAudioFileMeta('too_big.mp3', 8 * 1024 * 1024, 'audio/mpeg').valid, false);
  assertEqual(Utils.validateAudioFileMeta('report.pdf', 100000, 'application/pdf').valid, false);
  assertEqual(Utils.validateAudioFileMeta('empty.webm', 0, 'audio/webm').valid, false);
});

test('27. v1.2 錄音中繼資料標準化與自動停機倒數格式化 (formatCountdownMS)', () => {
  const clip = Utils.normalizeAudioClipMeta({
    id: 'rec_01',
    name: '媽媽噓聲',
    fileName: 'mama.m4a',
    mimeType: 'audio/mp4',
    durationSec: 15,
    sizeBytes: 185000,
    driveFileId: 'drive_abc123',
    cachedLocally: true
  });
  assertEqual(clip.id, 'rec_01');
  assertEqual(clip.name, '媽媽噓聲');
  assertEqual(clip.durationSec, 15);
  assertEqual(clip.driveFileId, 'drive_abc123');
  assertEqual(Utils.formatCountdownMS(95000), '01:35');
  assertEqual(Utils.formatCountdownMS(0), '00:00');
});

/* ==================== 10. v1.2.1 Additions: Modal Stack, runAction & Timer Pipeline ==================== */

test('28. v1.3.1 多層彈窗堆疊、背景 inert 焦點鎖定與確認框排隊：絕不互覆或穿透底層', async () => {
  const fakeShell = document.createElement('div');
  const mLayer1 = document.createElement('div');
  const mConfirm = document.createElement('div');
  const mTitle = document.createElement('h2');
  const mDesc = document.createElement('p');
  const mOk = document.createElement('button');
  const mCancel = document.createElement('button');
  mLayer1.hidden = true;
  mConfirm.hidden = true;

  const stack = createModalStack({
    appShell: fakeShell,
    confirmModal: mConfirm,
    confirmTitle: mTitle,
    confirmDesc: mDesc,
    confirmOk: mOk,
    confirmCancel: mCancel
  });

  stack.push(mLayer1);
  assertEqual(stack.size(), 1);
  assertEqual(mLayer1.hidden, false);
  assertEqual(Boolean(fakeShell.inert), true, '開啟彈窗時主外殼必須設為 inert 防焦點穿透');
  assertEqual(Boolean(mLayer1.inert), false);

  const p1 = stack.openConfirm({ title: '第一個確認', desc: '確認 A' });
  const p2 = stack.openConfirm({ title: '第二個確認', desc: '確認 B' });
  assertEqual(mTitle.textContent, '第一個確認');
  assertEqual(Boolean(mLayer1.inert), true, '上層確認框開啟時底層彈窗應設為 inert');
  assertEqual(Boolean(mConfirm.inert), false);

  await stack.resolveTopConfirm(true);
  assertEqual(await p1, true, '第一個確認框應正常返回 true');
  assertEqual(mTitle.textContent, '第二個確認', '第二個排隊確認框應自動接續顯示');

  await stack.resolveTopConfirm(false);
  assertEqual(await p2, false, '第二個確認框應正常返回 false');
  assertEqual(stack.size(), 1, '關閉確認框後底層彈窗必須仍保持開啟');
  assertEqual(mLayer1.hidden, false);
  assertEqual(Boolean(mLayer1.inert), false, '回到最上層嘅底層彈窗應恢復可互動');

  await stack.closeTop();
  assertEqual(stack.size(), 0);
  assertEqual(mLayer1.hidden, true);
  assertEqual(Boolean(fakeShell.inert), false, '所有彈窗關閉後主外殼應解除 inert');
});

test('29. v1.2.1 統一非同步錯誤處理包裝 (runAction + AppError)', async () => {
  const messages = [];
  const fakeToast = (m) => messages.push(m);

  const okRes = await runAction(async () => 42, { toast: fakeToast, successMessage: '完成操作' });
  assertEqual(okRes.ok, true);
  assertEqual(okRes.result, 42);
  assertEqual(messages[0], '完成操作');

  const failRes = await runAction(async () => {
    throw new AppError('密碼格式錯誤', 'BAD_SECRET');
  }, { toast: fakeToast });
  assertEqual(failRes.ok, false);
  assertEqual(failRes.error.code, 'BAD_SECRET');
  assertEqual(messages[1], '密碼格式錯誤');
});

test('30. v1.3.1 成長檔案 ↔ 日常記錄雙向更新與刪除同步：防 48H 反應重複疊加並同步取消／軟刪除', () => {
  const baseTs = new Date(2026, 11, 2, 10, 0, 0).getTime();
  const vacOrig = Utils.normalizeGrowthItem({
    id: 'vac_dtap_1',
    kind: 'vaccine',
    stage: '2 個月',
    title: '混合疫苗第一次',
    done: true,
    date: '2026-12-02',
    time: '10:00',
    reaction48h: '針口微紅',
    note: '左大腿',
    updatedAt: baseTs
  });

  const linkedVac = Utils.buildLinkedRecordFromGrowth(vacOrig, null, baseTs);
  assertEqual(linkedVac.note, '48H反應：針口微紅 · 左大腿');

  const editedTs = new Date(2026, 11, 2, 11, 30, 0).getTime();
  const editedRec = Utils.normalizeRecord({
    ...linkedVac,
    timestamp: editedTs,
    updatedAt: editedTs
  });

  const patchedVac = Utils.applyLinkedRecordEditToGrowth(vacOrig, editedRec);
  assertEqual(patchedVac.time, '11:30');
  assertEqual(patchedVac.reaction48h, '針口微紅', '往返編輯後應精準還原 reaction48h');
  assertEqual(patchedVac.note, '左大腿', '往返編輯後不可將 48H反應： 重複寫入純備註');

  const reLinked = Utils.buildLinkedRecordFromGrowth(patchedVac, editedRec, editedTs + 1000);
  assertEqual(reLinked.note, '48H反應：針口微紅 · 左大腿');

  // Deleting preset vaccine record unchecks done; deleting solid food soft-deletes growth item
  const uncheckedVac = Utils.applyLinkedRecordDeleteToGrowth(patchedVac, editedTs + 2000);
  assertEqual(uncheckedVac.done, false);
  assertEqual(uncheckedVac.status, 'pending');

  const solidOrig = Utils.normalizeGrowthItem({
    id: 'solid_pumpkin',
    kind: 'solid',
    foodName: '南瓜蓉',
    reaction: 'safe',
    date: '2026-12-02',
    time: '12:00'
  });
  const deletedSolid = Utils.applyLinkedRecordDeleteToGrowth(solidOrig, editedTs + 3000);
  assert(deletedSolid && deletedSolid.deletedAt > 0, '刪除連動加固記錄必須同步軟刪除加固項目');
});

test('31. v1.2.1 統一計時收斂管線：同時處理雙開衝突與已完成區段歸零', () => {
  const tFeed = 1764650000000;
  const tSleep = tFeed + 30000;
  const doneFeed = Utils.normalizeRecord({
    id: buildSessionRecordId('feed', tFeed),
    category: 'feed',
    amountMl: 120,
    milkType: 'formula',
    startTime: tFeed,
    endTime: tFeed + 600000,
    timestamp: tFeed + 600000,
    updatedAt: tFeed + 600000
  });

  const resolved = Utils.resolveDualRunningTimers({
    feed: Utils.startTimer(tFeed),
    sleep: Utils.startTimer(tSleep)
  }, tSleep + 1000);
  assertEqual(resolved.feed.status, 'running');
  assertEqual(resolved.sleep.status, 'idle');

  const reconciled = reconcileTimersWithRecords({ feed: resolved.feed, sleep: resolved.sleep }, [doneFeed], tFeed + 610000);
  assertEqual(reconciled.timers.feed.status, 'idle');
  assertEqual(reconciled.timers.sleep.status, 'idle');
  assertEqual(reconciled.clearedKinds.length, 1);
});

/* ==================== 11. v1.2.2 Additions: Split Utils, O(N) Index & Security ==================== */

test('32. v1.2.2 DOM 安全白名單 el()：封鎖 innerHTML、javascript: 連結與非白名單屬性／事件', () => {
  let magicCalled = false;
  const node = Utils.el('a', {
    href: 'javascript:void(0)',
    innerHTML: '<img src=x>',
    srcdoc: '<p>bad</p>',
    onMagic: () => { magicCalled = true; },
    'data-safe': 'ok',
    text: '安全文字'
  });
  assertEqual(node.getAttribute('href'), null, '危險 javascript: 連結必須被封鎖');
  assertEqual(node.getAttribute('srcdoc'), null, '危險 srcdoc 屬性必須被封鎖');
  assertEqual(node.textContent, '安全文字');
  assertEqual(node.getAttribute('data-safe'), 'ok');
  node.dispatchEvent(new Event('magic'));
  assertEqual(magicCalled, false, '非白名單事件不可被綁定');

  const safeLink = Utils.el('a', { href: 'https://www.fhs.gov.hk/', text: '官網' });
  assertEqual(safeLink.getAttribute('href'), 'https://www.fhs.gov.hk/');
});

test('33. v1.2.2 Emoji 安全截字（不斷半變亂碼）與香港疫苗官方來源中繼資料', () => {
  const cleaned = Utils.sanitizeText('  \u0000🍼👶🍼👶🍼  ', 3);
  assertEqual(cleaned, '🍼👶🍼');
  assertEqual(Array.from(cleaned).length, 3);
  assert(!cleaned.includes('\uFFFD'), '截字後不可產生損壞字元');

  assert(Utils.HK_VACCINE_META && Utils.HK_VACCINE_META.sourceUrl.startsWith('https://www.fhs.gov.hk/'));
  assert(/^\d{4}-\d{2}-\d{2}$/.test(Utils.HK_VACCINE_META.sourceCheckedAt));
});

test('34. v1.2.2 嚴格資料驗證：親餵鎖定 0ml、缺 kind 成長項拒收（保留舊 foodName 兼容）與統一格式', () => {
  const bf = Utils.normalizeRecord({
    category: 'feed',
    feedMode: 'breast',
    amountMl: 180,
    timestamp: Date.now()
  });
  assert(bf && bf.amountMl === 0, '親餵記錄奶量必須嚴格約束為 0 ml');

  assertEqual(Utils.normalizeGrowthItem({ id: 'bad_g', title: '冇指定類別' }), null, '缺少 kind 且非舊版加固必須拒收');
  const legacySolid = Utils.normalizeGrowthItem({ id: 'legacy_s', foodName: '白米糊', trialDays: '' });
  assert(legacySolid && legacySolid.kind === 'solid' && legacySolid.trialDays === 1, '舊版帶 foodName 記錄應兼容並正確處理空數字');

  const aChk = Utils.validateAmount('120', 'formula');
  assertEqual(aChk.value, 120);
  assertEqual(aChk.amountMl, 120);
  const dChk = Utils.validateDurationMinutes('15');
  assertEqual(dChk.value, 900);
  assertEqual(dChk.durationSec, 900);
  const auChk = Utils.validateAudioFileMeta('lullaby.mp3', 2048, 'audio/mpeg');
  assert(auChk.valid && auChk.value && auChk.value.fileName === 'lullaby.mp3');
});

test('35. v1.2.2 單次 O(N) 按日索引與 30 日圖表一致性（含跨午夜睡眠與跨日餵奶）', () => {
  const sStart = new Date(2026, 11, 1, 22, 0, 0).getTime();
  const sEnd = new Date(2026, 11, 2, 6, 0, 0).getTime();
  const fStart = new Date(2026, 11, 1, 23, 55, 0).getTime();
  const fEnd = new Date(2026, 11, 2, 0, 10, 0).getTime();
  const recs = [
    Utils.normalizeRecord({ id: 'idx_s1', category: 'sleep', startTime: sStart, endTime: sEnd, timestamp: sEnd }),
    Utils.normalizeRecord({ id: 'idx_f1', category: 'feed', amountMl: 150, milkType: 'formula', startTime: fStart, endTime: fEnd, timestamp: fEnd }),
    Utils.normalizeRecord({ id: 'idx_d1', category: 'diaper', diaperType: 'both', timestamp: new Date(2026, 11, 2, 9, 0, 0).getTime() })
  ];

  const idx = Utils.buildDailySummaryIndex(recs);
  const tl1 = Utils.getTimelineDataForDate(recs, '2026-12-01').summary;
  const tl2 = Utils.getTimelineDataForDate(recs, '2026-12-02').summary;

  assertEqual(idx.get('2026-12-01').totalMilkMl, tl1.totalMilkMl);
  assertEqual(idx.get('2026-12-01').totalSleepSec, tl1.totalSleepSec);
  assertEqual(idx.get('2026-12-02').totalMilkMl, tl2.totalMilkMl);
  assertEqual(idx.get('2026-12-02').totalSleepSec, tl2.totalSleepSec);
  assertEqual(idx.get('2026-12-02').wetCount, 1);
  assertEqual(idx.get('2026-12-02').dirtyCount, 1);

  const series = Utils.computeChartSeries(recs, 7, new Date(2026, 11, 2, 12, 0, 0).getTime());
  const todayMilk = series.milkByDay[series.milkByDay.length - 1];
  const todaySleep = series.sleepByDay[series.sleepByDay.length - 1];
  assertEqual(todayMilk.value, 150);
  assertEqual(todaySleep.totalH, 6);
});

test('36. v1.2.2 強化 CSV 匯出安全：抵禦首部空白＋公式注入、換行與 Unicode 控制字元', () => {
  const tricky = Utils.normalizeRecord({
    id: 'csv_sec_1',
    category: 'feed',
    amountMl: 90,
    timestamp: new Date(2026, 11, 2, 10, 0, 0).getTime(),
    note: '  =SUM(A1:A2)\u202E危險'
  });
  const withRawNote = { ...tricky, note: '  =CMD("x")\n換行\u202E文字' };
  const csv = Utils.buildCsv([withRawNote]);
  assert(csv.includes('"\'  =CMD(""x"")'), '首部空白加公式必須前置單引號並雙引號包裹');
  assert(!csv.includes('\u202E'), '危險 Unicode Bidi 控制字元必須被清除');
});

test('37. v1.2.2 家庭邀請碼安全長度上限攔截（阻擋超長 URL、超長密碼與巨型輸入）', () => {
  assertEqual(Utils.decodeFamilyInvite('BBSYNC1:' + 'A'.repeat(1200)).valid, false);

  const hugeUrl = 'https://script.google.com/macros/s/' + 'x'.repeat(320) + '/exec';
  assertEqual(Utils.encodeFamilyInvite(hugeUrl, '123456'), '');

  const hugeSecret = 's'.repeat(80);
  assertEqual(Utils.encodeFamilyInvite('https://script.google.com/macros/s/ok/exec', hugeSecret), '');

  const forgedPayload = btoa(JSON.stringify({
    url: 'https://script.google.com/macros/s/ok/exec',
    secret: hugeSecret
  }));
  assertEqual(Utils.decodeFamilyInvite('BBSYNC1:' + forgedPayload).valid, false);
});

/* ==================== 12. v1.3 Additions: Baby Age & WHO Growth Percentiles ==================== */

test('38. v1.3 BB 精確月齡換算 (calculateBabyAge)：初生、跨月日數與無效／早於出生日攔截', () => {
  const day0 = Utils.calculateBabyAge('2026-12-02', new Date(2026, 11, 2, 12, 0, 0).getTime());
  assertEqual(day0.valid, true);
  assertEqual(day0.totalDays, 0);
  assertEqual(day0.monthsInt, 0);

  const exact3m = Utils.calculateBabyAge('2026-09-02', new Date(2026, 11, 2, 12, 0, 0).getTime());
  assertEqual(exact3m.valid, true);
  assertEqual(exact3m.monthsInt, 3);
  assertEqual(exact3m.remDays, 0);

  const splitAge = Utils.calculateBabyAge('2026-09-15', new Date(2026, 11, 2, 12, 0, 0).getTime());
  assertEqual(splitAge.valid, true);
  assertEqual(splitAge.monthsInt, 2);
  assertEqual(splitAge.remDays, 17);

  const beforeBirth = Utils.calculateBabyAge('2026-12-10', new Date(2026, 11, 2, 12, 0, 0).getTime());
  assertEqual(beforeBirth.valid, false);
  assertEqual(Utils.calculateBabyAge('', Date.now()).valid, false);
});

test('39. v1.3 WHO / 香港母嬰健康院 0–36 個月標準表完整性（男女寶・3 大指標單調遞增且 P3 < P50 < P97）', () => {
  const n = Utils.WHO_GROWTH_MONTHS.length;
  assertEqual(n, 16);
  assertEqual(Utils.WHO_GROWTH_MONTHS[0], 0);
  assertEqual(Utils.WHO_GROWTH_MONTHS[n - 1], 36);

  ['boy', 'girl'].forEach((sex) => {
    ['weightKg', 'heightCm', 'headCm'].forEach((metric) => {
      const std = Utils.WHO_GROWTH_STANDARDS[sex][metric];
      assertEqual(std.p3.length, n);
      assertEqual(std.p50.length, n);
      assertEqual(std.p97.length, n);
      for (let i = 0; i < n; i += 1) {
        assert(std.p3[i] < std.p50[i] && std.p50[i] < std.p97[i], sex + ' ' + metric + ' 百分位序異常');
        if (i > 0) {
          assert(std.p3[i] > std.p3[i - 1], sex + ' ' + metric + ' P3 須隨月齡遞增');
          assert(std.p50[i] > std.p50[i - 1], sex + ' ' + metric + ' P50 須隨月齡遞增');
          assert(std.p97[i] > std.p97[i - 1], sex + ' ' + metric + ' P97 須隨月齡遞增');
        }
      }
    });
  });
});

test('40. v1.3 百分位非整數月齡線性插值與四大落點區間判讀 (interpolateGrowthPercentile)', () => {
  // 男寶體重 2 個月 P50=5.6, 3 個月 P50=6.4 -> 2.5 個月應為 6.0
  const mid = Utils.interpolateGrowthPercentile('boy', 'weightKg', 2.5, 6.2);
  assertEqual(mid.p3, 4.75);
  assertEqual(mid.p50, 6);
  assertEqual(mid.p97, 7.45);
  assertEqual(mid.zone, 'p50_p97');

  assertEqual(Utils.interpolateGrowthPercentile('boy', 'weightKg', 2.5, 4.5).zone, 'below_p3');
  assertEqual(Utils.interpolateGrowthPercentile('boy', 'weightKg', 2.5, 5.5).zone, 'p3_p50');
  assertEqual(Utils.interpolateGrowthPercentile('boy', 'weightKg', 2.5, 8.0).zone, 'above_p97');
});

test('41. v1.3 獨立百分位圖表數據運算：月齡視窗過濾、綁定原始記錄與未設出生日安全降級', () => {
  const recs = [
    Utils.normalizeRecord({ id: 'gc_r1', category: 'health', weightKg: 4.5, timestamp: new Date(2026, 1, 1, 10, 0).getTime() }),
    Utils.normalizeRecord({ id: 'gc_r2', category: 'health', weightKg: 7.0, timestamp: new Date(2026, 4, 1, 10, 0).getTime() }),
    Utils.normalizeRecord({ id: 'gc_r3', category: 'health', weightKg: 9.2, timestamp: new Date(2026, 10, 1, 10, 0).getTime() })
  ];
  const profile = { birthDate: '2026-01-01', sex: 'boy' };

  const chart6 = Utils.computeGrowthPercentileChart(recs, profile, 'weightKg', 6);
  assertEqual(chart6.hasBirthDate, true);
  assertEqual(chart6.points.length, 2, '0–6 個月視窗只應包含 1m 與 4m 兩筆量度');
  assertEqual(chart6.refCurve[chart6.refCurve.length - 1].month, 6);

  const chart12 = Utils.computeGrowthPercentileChart(recs, profile, 'weightKg', 12);
  assertEqual(chart12.points.length, 3);
  assertEqual(chart12.latestPoint.value, 9.2);
  assertEqual(chart12.latestPoint.record.id, 'gc_r3', '圖表圓點必須綁定原記錄以便一鍵編輯');

  const noDobChart = Utils.computeGrowthPercentileChart(recs, { birthDate: '', sex: 'girl' }, 'weightKg', 12);
  assertEqual(noDobChart.hasBirthDate, false);
  assertEqual(noDobChart.points.length, 3);
  assertEqual(noDobChart.points[0].zone, 'no_dob');
});

/* ==================== 13. v1.3.1 Additions: Synced Profile/Bag, Backup Restore & Single-Pass Photo ==================== */

test('42. v1.3.1 BB 基本資料與媽媽袋 Checklist 標準化及跨機 LWW 合併（保留刻意清空場景）', () => {
  const pLocal = { birthDate: '2026-06-01', sex: 'boy', updatedAt: 1000 };
  const pRemote = { birthDate: '2026-06-02', sex: 'girl', updatedAt: 2000 };
  const mergedP = Utils.mergeBabyProfile(pLocal, pRemote);
  assertEqual(mergedP.birthDate, '2026-06-02');
  assertEqual(mergedP.sex, 'girl');

  const defBag = Utils.normalizeBagChecklist(null);
  assertEqual(defBag.activeScenario, 'clinic');
  assert(defBag.lists.clinic.length >= 10);

  const customEmptyClinic = Utils.normalizeBagChecklist({
    activeScenario: 'outing',
    lists: { clinic: [], outing: [{ id: 'x1', title: '防蚊貼', checked: true, isCustom: true }], overnight: [] },
    updatedAt: 5000
  });
  assertEqual(customEmptyClinic.lists.clinic.length, 0, '已有 updatedAt 嘅空清單不應被強制塞回預設項目');
  assertEqual(customEmptyClinic.lists.outing[0].checked, true);

  const mergedBag = Utils.mergeBagChecklist(defBag, customEmptyClinic);
  assertEqual(mergedBag.activeScenario, 'outing');
  assertEqual(mergedBag.lists.outing[0].title, '防蚊貼');
});

test('43. v1.3.1 全庫 JSON／雲端備份匯出與無損合併還原（復原誤刪記錄並保留本機較新資料）', () => {
  const rDeletedLocally = Utils.normalizeRecord({
    id: 'bak_r1',
    category: 'feed',
    amountMl: 120,
    timestamp: 10000,
    updatedAt: 20000,
    deletedAt: 20000
  });
  const rLocalNew = Utils.normalizeRecord({
    id: 'bak_r2',
    category: 'diaper',
    diaperType: 'wet',
    timestamp: 30000,
    updatedAt: 30000
  });

  const backupSnap = Utils.buildFullBackupPayload({
    records: [{ id: 'bak_r1', category: 'feed', amountMl: 120, timestamp: 10000, updatedAt: 10000 }],
    growth: [{ id: 'solid_apple', kind: 'solid', foodName: '蘋果蓉', reaction: 'safe', date: '2026-12-02', updatedAt: 10000 }],
    babyProfile: { birthDate: '2026-05-10', sex: 'girl', updatedAt: 15000 },
    bagChecklist: { activeScenario: 'overnight', lists: Utils.normalizeBagChecklist(null).lists, updatedAt: 15000 }
  });

  const restored = Utils.parseAndMergeBackupSnapshot({
    records: [rDeletedLocally, rLocalNew],
    growth: [],
    babyProfile: { birthDate: '', sex: 'boy', updatedAt: 0 },
    bagChecklist: null
  }, JSON.stringify(backupSnap), 40000);

  assertEqual(restored.valid, true);
  assertEqual(Utils.getActiveRecords(restored.records).length, 2, '應復原備份內被誤刪記錄並保留本機新記錄');
  assertEqual(restored.growth.length, 1);
  assertEqual(restored.babyProfile.birthDate, '2026-05-10');
  assertEqual(restored.bagChecklist.activeScenario, 'overnight');

  assertEqual(Utils.parseAndMergeBackupSnapshot({}, '{bad json', 40000).valid, false);
});

test('44. v1.3.1 過往清單單日篩選錨定：跨午夜睡眠歸入所選日子，唔會彈出隔日標題', () => {
  const sStart = new Date(2026, 11, 1, 23, 0, 0).getTime();
  const sEnd = new Date(2026, 11, 2, 6, 30, 0).getTime();
  const crossSleep = Utils.normalizeRecord({
    id: 'hist_cross_1',
    category: 'sleep',
    startTime: sStart,
    endTime: sEnd,
    timestamp: sEnd
  });
  const nowNoon = new Date(2026, 11, 2, 12, 0, 0).getTime();
  const yesterdayFiltered = Utils.filterRecords([crossSleep], { range: 'yesterday', nowMs: nowNoon });
  assertEqual(yesterdayFiltered.length, 1);

  const groups = Utils.groupHistoryByDay(yesterdayFiltered, { anchorDateKey: '2026-12-01' });
  assertEqual(groups.length, 1);
  assertEqual(groups[0].dateKey, '2026-12-01', '揀昨日時跨夜睡眠應歸入昨日群組而非顯示今日標題');
});

test('45. v1.3.1 IndexedDB deleteStateValue 實體移除孤兒鍵與單次相片壓縮直存', async () => {
  const testDbName = 'baby-tracker-v131-' + Date.now();
  const db = createUnifiedDB(testDbName);
  await db.openDb();

  await db.setStateValue('temp_audio_key', 'data:audio/mp4;base64,AAAA');
  assertEqual(await db.getStateValue('temp_audio_key', ''), 'data:audio/mp4;base64,AAAA');
  await db.deleteStateValue('temp_audio_key');
  assertEqual(await db.getStateValue('temp_audio_key', 'GONE'), 'GONE');

  await db.saveBabyProfile({ birthDate: '2026-08-15', sex: 'girl', updatedAt: 12345 });
  const prof = await db.getBabyProfile();
  assertEqual(prof.birthDate, '2026-08-15');
  assertEqual(prof.sex, 'girl');

  const photoMgr = createPhotoManager({ db, getSync: () => null });
  const savedPh = await photoMgr.saveLocalDiaperPhoto({
    dataUrl: 'data:image/jpeg;base64,QUFBQQ==',
    mimeType: 'image/jpeg'
  }, Date.now());
  assert(savedPh.photoId.startsWith('dp_'));
  const loadedPh = await photoMgr.loadPhotoDataUrl(savedPh.photoId);
  assertEqual(loadedPh.ok, true);
  assertEqual(loadedPh.dataUrl, 'data:image/jpeg;base64,QUFBQQ==');

  if (typeof indexedDB !== 'undefined') {
    try { indexedDB.deleteDatabase(testDbName); } catch (_) {}
  }
});

test('52. compareDraftDiaperPrice：即時計算單價並同過往最平方案自動對比（含編輯排除自身）', () => {
  const incomplete = Utils.compareDraftDiaperPrice([], { size: 'M', diaperKind: 'tape', totalPrice: '', piecesPerPack: '64' });
  assertEqual(incomplete.ready, false);
  assertEqual(incomplete.status, 'incomplete');

  const first = Utils.compareDraftDiaperPrice([], { brand: 'Merries', size: 'M', diaperKind: 'tape', totalPrice: '128', piecesPerPack: '64', packCount: '1' });
  assertEqual(first.ready, true);
  assertEqual(first.status, 'first');
  assertEqual(first.unitPrice, 2);

  const history = [
    { id: 'p1', brand: 'Merries 花王', size: 'M', diaperKind: 'tape', totalPrice: 128, piecesPerPack: 64, packCount: 1, updatedAt: 1000 }, // $2.00
    { id: 'p2', brand: 'Pampers', size: 'M', diaperKind: 'tape', totalPrice: 120, piecesPerPack: 50, packCount: 1, updatedAt: 1100 } // $2.40
  ];

  const cheaper = Utils.compareDraftDiaperPrice(history, { brand: 'Huggies', size: 'M', diaperKind: 'tape', totalPrice: '90', piecesPerPack: '50', packCount: '1' });
  assertEqual(cheaper.status, 'cheaper');
  assertEqual(cheaper.bestPeer.id, 'p1');
  assertEqual(cheaper.diffVsBest, -0.2);

  const tied = Utils.compareDraftDiaperPrice(history, { brand: 'Huggies', size: 'M', diaperKind: 'tape', totalPrice: '100', piecesPerPack: '50', packCount: '1' });
  assertEqual(tied.status, 'tied');

  const pricier = Utils.compareDraftDiaperPrice(history, { brand: 'Pampers', size: 'M', diaperKind: 'tape', totalPrice: '110', piecesPerPack: '50', packCount: '1' });
  assertEqual(pricier.status, 'pricier');
  assertEqual(pricier.bestPeer.id, 'p1');
  assertEqual(pricier.diffVsBest, 0.2);
  assert(pricier.brandBestPeer && pricier.brandBestPeer.id === 'p2', '應識別同牌子歷史最平以判斷是否牌子新低');

  const editingP1 = Utils.compareDraftDiaperPrice(history, { brand: 'Merries 花王', size: 'M', diaperKind: 'tape', totalPrice: '128', piecesPerPack: '64', packCount: '1' }, 'p1');
  assertEqual(editingP1.status, 'cheaper', '編輯 p1 時應排除自身，只同 p2 ($2.40) 比較');
  assertEqual(editingP1.bestPeer.id, 'p2');
});

test('53. createModalStack.openDynamic 同時支援 content 與 bodyNode 參數', () => {
  const dynModal = document.createElement('div');
  dynModal.hidden = true;
  const dynTitle = document.createElement('div');
  const dynBody = document.createElement('div');
  const dynClose = document.createElement('button');

  const stack = createModalStack({
    doc: document,
    dynamicModal: dynModal,
    dynamicTitle: dynTitle,
    dynamicBody: dynBody,
    dynamicClose: dynClose
  });

  const n1 = document.createElement('span');
  n1.textContent = '內容A';
  stack.openDynamic({ title: '測試A', content: n1 });
  assertEqual(dynBody.children.length, 1);
  assertEqual(dynBody.firstChild, n1);

  const n2 = document.createElement('span');
  n2.textContent = '內容B';
  stack.openDynamic({ title: '測試B', bodyNode: n2 });
  assertEqual(dynBody.children.length, 1);
  assertEqual(dynBody.firstChild, n2);
});

/* ==================== 9. v1.4 Diaper Price Comparison, OCR Parser & Stock Warehouse ==================== */

test('46. v1.4 尿片單價計算、同碼最抵／此牌最平排名及危險購物連結攔截', () => {
  const c1 = Utils.validateDiaperPriceInput({
    brand: 'Merries 花王',
    series: '日本版',
    size: 'M',
    diaperKind: 'tape',
    totalPrice: '369',
    piecesPerPack: '64',
    packCount: '3',
    sourceName: 'HKTVmall',
    sourceUrl: 'https://www.hktvmall.com/p/H0888001'
  });
  assertEqual(c1.valid, true);
  assertEqual(c1.value.totalPieces, 192);
  assertEqual(c1.value.unitPrice, 1.922);

  const c2 = Utils.validateDiaperPriceInput({
    brand: 'Pampers 幫寶適',
    series: '一級幫',
    size: 'M',
    diaperKind: 'tape',
    totalPrice: '145',
    piecesPerPack: '60',
    packCount: '1',
    sourceName: '萬寧'
  });
  const c3 = Utils.validateDiaperPriceInput({
    brand: 'Pampers 幫寶適',
    series: '一級幫',
    size: 'M',
    diaperKind: 'tape',
    totalPrice: '264',
    piecesPerPack: '60',
    packCount: '2',
    sourceName: '藥房'
  });

  const ranked = Utils.rankDiaperPrices([c2.value, c1.value, c3.value], { size: 'M', diaperKind: 'tape' });
  assertEqual(ranked.length, 3);
  assertEqual(ranked[0].sourceName, 'HKTVmall', '最平 $1.92/片 應排第一');
  assertEqual(ranked[0].isBestInSize, true);
  assertEqual(ranked[1].sourceName, '藥房', '$2.20/片 應排第二且標示為 Pampers 同牌最平');
  assertEqual(ranked[1].isBrandHistoricalLow, true);

  assertEqual(Utils.sanitizeExternalHttpUrl('javascript:alert(1)'), '');
  assertEqual(Utils.validateDiaperPriceInput({
    brand: 'Merries 花王',
    size: 'M',
    totalPrice: '120',
    piecesPerPack: '64',
    sourceUrl: 'javascript:evil()'
  }).valid, false);
});

test('47. v1.4 香港尿片 Cap 圖文字解析器：支援 M64x3包、拉拉褲、折實價優先與免運門檻過濾', () => {
  const sampleA = [
    'HKTVmall 超級市場',
    'Merries 花王 日本版 嬰兒紙尿片 M64 x 3包 原箱優惠',
    '買滿 $500 免運費 | 原價 $450.00 | 折實價 HK$369.00'
  ].join('\n');
  const parsedA = parseDiaperOcrText(sampleA);
  assertEqual(parsedA.brand, 'Merries 花王');
  assertEqual(parsedA.series, '日本版');
  assertEqual(parsedA.diaperKind, 'tape');
  assertEqual(parsedA.size, 'M');
  assertEqual(parsedA.piecesPerPack, 64);
  assertEqual(parsedA.packCount, 3);
  assertEqual(parsedA.totalPieces, 192);
  assertEqual(parsedA.totalPrice, 369);
  assertEqual(parsedA.sourceName, 'HKTVmall');

  const sampleB = '萬寧 Mannings 獨家：Pampers 幫寶適 一級幫拉拉褲 L碼 44片 會員價 $139 原價 $179';
  const parsedB = parseDiaperOcrText(sampleB);
  assertEqual(parsedB.brand, 'Pampers 幫寶適');
  assertEqual(parsedB.series, '一級幫');
  assertEqual(parsedB.diaperKind, 'pant');
  assertEqual(parsedB.size, 'L');
  assertEqual(parsedB.piecesPerPack, 44);
  assertEqual(parsedB.totalPrice, 139);
  assertEqual(parsedB.sourceName, '萬寧');
});

test('48. v1.4 存貨 Baseline Anchor 自動扣減：新換片 -1、改備註零誤扣、刪記錄 +1、補錄舊片不誤扣', () => {
  const anchor = new Date(2026, 11, 5, 10, 0, 0).getTime();
  let tracker = Utils.normalizeDiaperTracker({
    autoDeduct: true,
    activeStockId: 'ds_m1',
    updatedAt: anchor,
    stocks: [{
      id: 'ds_m1',
      brand: 'Merries 花王',
      size: 'M',
      diaperKind: 'tape',
      piecesPerPack: 64,
      basePieces: 100,
      baseAnchorMs: anchor,
      updatedAt: anchor
    }]
  });

  // 1. Backdated diaper BEFORE anchor -> should NOT deduct
  const oldDiaper = Utils.normalizeRecord({
    id: 'dp_old',
    category: 'diaper',
    diaperType: 'wet',
    timestamp: anchor - 3600000
  });
  // 2. Two new diapers AFTER anchor -> should deduct 2
  const newD1 = Utils.normalizeRecord({
    id: 'dp_n1',
    category: 'diaper',
    diaperType: 'wet',
    timestamp: anchor + 1800000
  });
  const newD2 = Utils.normalizeRecord({
    id: 'dp_n2',
    category: 'diaper',
    diaperType: 'dirty',
    timestamp: anchor + 5400000
  });

  let snap = Utils.computeDiaperStockStatus(tracker, [oldDiaper, newD1, newD2], anchor + 7200000);
  assertEqual(snap.activeItem.remainingPieces, 98, '基準後 2 次換片應剩 98 片，舊補錄不扣數');

  // 3. Editing note on newD1 keeps same record count -> still 98!
  const editedD1 = Utils.normalizeRecord({ ...newD1, note: '已搽護臀膏', updatedAt: anchor + 8000000 });
  snap = Utils.computeDiaperStockStatus(tracker, [oldDiaper, editedD1, newD2], anchor + 8000000);
  assertEqual(snap.activeItem.remainingPieces, 98, '修改換片備註絕不可重覆扣片');

  // 4. Soft-deleting newD2 restores 1 piece -> 99!
  const afterDel = Utils.softDeleteRecord([oldDiaper, editedD1, newD2], 'dp_n2', anchor + 9000000).records;
  snap = Utils.computeDiaperStockStatus(tracker, afterDel, anchor + 9000000);
  assertEqual(snap.activeItem.remainingPieces, 99, '刪除換片記錄應自動加返 1 片');

  // 5. Restoring (8s Undo) deducts again -> 98!
  const afterUndo = Utils.restoreSoftDeletedRecord(afterDel, 'dp_n2', anchor + 9005000);
  snap = Utils.computeDiaperStockStatus(tracker, afterUndo, anchor + 9005000);
  assertEqual(snap.activeItem.remainingPieces, 98, '復原換片記錄應同步扣返 1 片');
});

test('49. v1.4 雙裝置併發 mergeDiaperTracker 逐項合併零覆蓋與舊後端兼容', () => {
  const phoneA = Utils.normalizeDiaperTracker({
    autoDeduct: true,
    activeStockId: 'ds_1',
    updatedAt: 1000,
    prices: [{ id: 'p_a', brand: 'Merries 花王', size: 'M', totalPrice: 125, piecesPerPack: 64, packCount: 1, updatedAt: 2000 }],
    stocks: [{ id: 'ds_1', brand: 'Merries 花王', size: 'M', piecesPerPack: 64, basePieces: 64, baseAnchorMs: 1000, updatedAt: 1000 }]
  });

  const phoneB = Utils.normalizeDiaperTracker({
    autoDeduct: true,
    activeStockId: 'ds_1',
    updatedAt: 2500,
    prices: [{ id: 'p_b', brand: 'Huggies 好奇', size: 'M', totalPrice: 118, piecesPerPack: 60, packCount: 1, updatedAt: 2500 }],
    stocks: [{ id: 'ds_1', brand: 'Merries 花王', size: 'M', piecesPerPack: 64, basePieces: 128, baseAnchorMs: 2500, updatedAt: 2500 }]
  });

  const merged = Utils.mergeDiaperTracker(phoneA, phoneB);
  assertEqual(merged.prices.length, 2, '兩部電話各自新增嘅格價必須同時保留');
  assertEqual(merged.stocks[0].basePieces, 128, '較新調整嘅存貨片數應勝出');

  // Old backend returning null must NOT wipe local tracker
  const safeWithOldGas = Utils.mergeDiaperTracker(merged, null);
  assertEqual(safeWithOldGas.prices.length, 2);
  assertEqual(safeWithOldGas.stocks[0].basePieces, 128);
});

test('50. v1.4 60 日雲端封存基準點結算防跳數與一鍵「買入加存貨」合併', () => {
  const t0 = 1000000;
  const cutoff = 5000000;
  const now = 9000000;

  let tracker = Utils.normalizeDiaperTracker({
    autoDeduct: true,
    activeStockId: 'ds_active',
    updatedAt: t0,
    stocks: [{
      id: 'ds_active',
      brand: 'Moony',
      size: 'S',
      diaperKind: 'tape',
      piecesPerPack: 80,
      basePieces: 160,
      baseAnchorMs: t0,
      updatedAt: t0
    }]
  });

  const recs = [
    Utils.normalizeRecord({ id: 'old_1', category: 'diaper', diaperType: 'wet', timestamp: 2000000 }),
    Utils.normalizeRecord({ id: 'old_2', category: 'diaper', diaperType: 'dirty', timestamp: 3000000 }),
    Utils.normalizeRecord({ id: 'recent_1', category: 'diaper', diaperType: 'wet', timestamp: 6000000 })
  ];

  assertEqual(Utils.computeDiaperStockStatus(tracker, recs, now).activeItem.remainingPieces, 157);

  // Advance checkpoint before purging records < cutoff
  const cp = Utils.advanceDiaperStockCheckpoint(tracker, recs, cutoff, now);
  assertEqual(cp.changed, true);
  const keptAfterPurge = recs.filter((r) => r.timestamp >= cutoff);
  assertEqual(Utils.computeDiaperStockStatus(cp.tracker, keptAfterPurge, now).activeItem.remainingPieces, 157, '封存舊記錄後剩餘片數必須維持 157 不變');

  // Buy 2 packs of Moony S via price item -> adds 160 -> 317!
  const priceMoony = Utils.normalizeDiaperPriceItem({
    brand: 'Moony',
    size: 'S',
    diaperKind: 'tape',
    totalPrice: 120,
    piecesPerPack: 80,
    packCount: 1
  });
  const afterBuy = Utils.addStockFromPriceItem(cp.tracker, priceMoony, 2, keptAfterPurge, now + 1000, 'pack');
  assertEqual(Utils.computeDiaperStockStatus(afterBuy.tracker, keptAfterPurge, now + 1000).activeItem.remainingPieces, 317);
});

test('51. v1.4 全庫 JSON 備份包含尿片格價存貨，且本機 AI 鎖匙獨立隔離不外洩', async () => {
  const testDbName = 'baby-tracker-v14-' + Date.now();
  const db = createUnifiedDB(testDbName);
  await db.openDb();

  await db.saveDiaperOcrConfig({ mode: 'gemini', geminiApiKey: 'AIzaSecretLocalOnlyKey' });
  const ocrCfg = await db.getDiaperOcrConfig();
  assertEqual(ocrCfg.mode, 'gemini');
  assertEqual(ocrCfg.geminiApiKey, 'AIzaSecretLocalOnlyKey');

  const dt = Utils.normalizeDiaperTracker({
    autoDeduct: true,
    activeStockId: 'ds_bk1',
    updatedAt: 5000,
    prices: [{ id: 'dp_bk1', brand: 'Goo.N 大王', size: 'L', diaperKind: 'pant', totalPrice: 115, piecesPerPack: 44, packCount: 1, updatedAt: 5000 }],
    stocks: [{ id: 'ds_bk1', brand: 'Goo.N 大王', size: 'L', diaperKind: 'pant', piecesPerPack: 44, basePieces: 88, baseAnchorMs: 5000, updatedAt: 5000 }]
  });

  const backupPayload = Utils.buildFullBackupPayload({
    records: [],
    growth: [],
    diaperTracker: dt,
    deviceName: '測試機'
  });
  const backupJsonStr = JSON.stringify(backupPayload);
  assert(!backupJsonStr.includes('AIzaSecretLocalOnlyKey'), '匯出之 JSON 備份絕不可包含本機 Gemini API Key');

  // Simulate local soft-deleted price item being restored from backup
  const localDeleted = Utils.normalizeDiaperTracker({
    ...dt,
    prices: [{ ...dt.prices[0], deletedAt: 6000, updatedAt: 6000 }]
  });
  const restored = Utils.parseAndMergeBackupSnapshot({
    records: [],
    growth: [],
    diaperTracker: localDeleted
  }, backupJsonStr, 7000);

  assertEqual(restored.valid, true);
  assertEqual(restored.diaperTracker.prices.filter((p) => !p.deletedAt).length, 1, '應從備份復原被誤刪嘅格價項目');
  assertEqual(restored.diaperTracker.stocks[0].basePieces, 88);

  if (typeof indexedDB !== 'undefined') {
    try { indexedDB.deleteDatabase(testDbName); } catch (_) {}
  }
});

test('52. compareDraftDiaperPrice：即時計算單價並同過往最平方案自動對比（含編輯排除自身）', () => {
  const incomplete = Utils.compareDraftDiaperPrice([], { size: 'M', diaperKind: 'tape', totalPrice: '', piecesPerPack: '64' });
  assertEqual(incomplete.ready, false);
  assertEqual(incomplete.status, 'incomplete');

  const first = Utils.compareDraftDiaperPrice([], { brand: 'Merries', size: 'M', diaperKind: 'tape', totalPrice: '128', piecesPerPack: '64', packCount: '1' });
  assertEqual(first.ready, true);
  assertEqual(first.status, 'first');
  assertEqual(first.unitPrice, 2);

  const history = [
    { id: 'p1', brand: 'Merries 花王', size: 'M', diaperKind: 'tape', totalPrice: 128, piecesPerPack: 64, packCount: 1, updatedAt: 1000 }, // $2.00
    { id: 'p2', brand: 'Pampers', size: 'M', diaperKind: 'tape', totalPrice: 120, piecesPerPack: 50, packCount: 1, updatedAt: 1100 } // $2.40
  ];

  const cheaper = Utils.compareDraftDiaperPrice(history, { brand: 'Huggies', size: 'M', diaperKind: 'tape', totalPrice: '90', piecesPerPack: '50', packCount: '1' });
  assertEqual(cheaper.status, 'cheaper');
  assertEqual(cheaper.bestPeer.id, 'p1');
  assertEqual(cheaper.diffVsBest, -0.2);

  const tied = Utils.compareDraftDiaperPrice(history, { brand: 'Huggies', size: 'M', diaperKind: 'tape', totalPrice: '100', piecesPerPack: '50', packCount: '1' });
  assertEqual(tied.status, 'tied');

  const pricier = Utils.compareDraftDiaperPrice(history, { brand: 'Pampers', size: 'M', diaperKind: 'tape', totalPrice: '110', piecesPerPack: '50', packCount: '1' });
  assertEqual(pricier.status, 'pricier');
  assertEqual(pricier.bestPeer.id, 'p1');
  assertEqual(pricier.diffVsBest, 0.2);
  assert(pricier.brandBestPeer && pricier.brandBestPeer.id === 'p2', '應識別同牌子歷史最平以判斷是否牌子新低');

  const editingP1 = Utils.compareDraftDiaperPrice(history, { brand: 'Merries 花王', size: 'M', diaperKind: 'tape', totalPrice: '128', piecesPerPack: '64', packCount: '1' }, 'p1');
  assertEqual(editingP1.status, 'cheaper', '編輯 p1 時應排除自身，只同 p2 ($2.40) 比較');
  assertEqual(editingP1.bestPeer.id, 'p2');
});

test('53. createModalStack.openDynamic 同時支援 content 與 bodyNode 參數', () => {
  const dynModal = document.createElement('div');
  dynModal.hidden = true;
  const dynTitle = document.createElement('div');
  const dynBody = document.createElement('div');
  const dynClose = document.createElement('button');

  const stack = createModalStack({
    doc: document,
    dynamicModal: dynModal,
    dynamicTitle: dynTitle,
    dynamicBody: dynBody,
    dynamicClose: dynClose
  });

  const n1 = document.createElement('span');
  n1.textContent = '內容A';
  stack.openDynamic({ title: '測試A', content: n1 });
  assertEqual(dynBody.children.length, 1);
  assertEqual(dynBody.firstChild, n1);

  const n2 = document.createElement('span');
  n2.textContent = '內容B';
  stack.openDynamic({ title: '測試B', bodyNode: n2 });
  assertEqual(dynBody.children.length, 1);
  assertEqual(dynBody.firstChild, n2);
});

test('54. getGeminiDailyUsage：回傳今日本地日期與預設零次用量結構', () => {
  const usage = getGeminiDailyUsage();
  assert(usage && typeof usage === 'object');
  assertEqual(usage.date, Utils.toLocalDateKey(Date.now()));
  assert(Number.isFinite(usage.totalCalls) && usage.totalCalls >= 0);
  assert(usage.byModel && typeof usage.byModel === 'object');
});

test('55. resolveTimeSpanLinkage：開始／結束／用時三向自動換算與跨午夜支援', () => {
  const t1000 = new Date(2026, 11, 20, 10, 0, 0, 0).getTime();
  const t1030 = new Date(2026, 11, 20, 10, 30, 0, 0).getTime();

  const fwd = Utils.resolveTimeSpanLinkage({ changedField: 'duration', anchor: 'start', startMs: t1000, endMs: null, durationMin: 30, maxDurationMin: 240 });
  assertEqual(fwd.endMs, t1030);
  assertEqual(fwd.startMs, t1000);

  const bwd = Utils.resolveTimeSpanLinkage({ changedField: 'duration', anchor: 'end', startMs: null, endMs: t1030, durationMin: 30, maxDurationMin: 240 });
  assertEqual(bwd.startMs, t1000);
  assertEqual(bwd.endMs, t1030);

  const diff = Utils.resolveTimeSpanLinkage({ changedField: 'end', anchor: 'start', startMs: t1000, endMs: t1030, durationMin: null, maxDurationMin: 240 });
  assertEqual(diff.durationMin, 30);

  const t2345 = new Date(2026, 11, 19, 23, 45, 0, 0).getTime();
  const t0015 = new Date(2026, 11, 20, 0, 15, 0, 0).getTime();
  const wrapFwd = Utils.resolveTimeSpanLinkage({ changedField: 'duration', anchor: 'start', startMs: t2345, endMs: null, durationMin: 30, maxDurationMin: 240 });
  assertEqual(wrapFwd.endMs, t0015);

  const wrapBwd = Utils.resolveTimeSpanLinkage({ changedField: 'duration', anchor: 'end', startMs: null, endMs: t0015, durationMin: 30, maxDurationMin: 240 });
  assertEqual(wrapBwd.startMs, t2345);

  const cleared = Utils.resolveTimeSpanLinkage({ changedField: 'duration', anchor: 'end', startMs: t1000, endMs: t1030, durationMin: null, maxDurationMin: 240 });
  assertEqual(cleared.startMs, null);
  assertEqual(cleared.endMs, t1030);
  assertEqual(cleared.durationMin, null);
});

/* ==================== Runner ==================== */

async function runAll() {
  const listEl = document.getElementById('test-list');
  const sumEl = document.getElementById('test-summary');
  let passed = 0;
  let failed = 0;

  for (let i = 0; i < tests.length; i += 1) {
    const t = tests[i];
    const row = document.createElement('div');
    const left = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = t.name;
    left.appendChild(title);

    const tag = document.createElement('span');
    tag.className = 'tag';

    try {
      await t.fn();
      passed += 1;
      row.className = 'row pass';
      tag.textContent = '✅ PASS';
    } catch (err) {
      failed += 1;
      row.className = 'row fail';
      tag.textContent = '❌ FAIL';
      const errBox = document.createElement('div');
      errBox.className = 'err';
      errBox.textContent = err && err.message ? err.message : String(err);
      left.appendChild(errBox);
    }

    row.appendChild(left);
    row.appendChild(tag);
    listEl.appendChild(row);
  }

  sumEl.className = 'summary ' + (failed === 0 ? 'pass' : 'fail');
  sumEl.textContent = failed === 0
    ? '🎉 全部 ' + passed + ' / ' + tests.length + ' 項測試全數通過！(' + Utils.APP_VERSION + ' / ' + Utils.CORE_BUILD + ')'
    : '⚠️ 測試完成：通過 ' + passed + ' 項，失敗 ' + failed + ' 項';
}

/* ==================== v1.5.7 Regression Guards ==================== */

test('v1.5.7-1. calculateBabyAge 月底不溢出（1月31日 → 3月1日 = 1個月1日，而非 1個月正）', () => {
  const age = Utils.calculateBabyAge('2026-01-31', new Date(2026, 2, 1, 12, 0, 0, 0));
  assertEqual(age.valid, true);
  assertEqual(age.monthsInt, 1);
  assertEqual(age.remDays, 1);
});

test('v1.5.7-2. el() 白名單保留 capture 屬性，並攔截 data:image/svg+xml URL', () => {
  const inp = Utils.el('input', { type: 'file', accept: 'image/*', capture: 'environment' });
  assertEqual(inp.getAttribute('capture'), 'environment');
  const badLink = Utils.el('a', { href: 'data:image/svg+xml,<svg onload=alert(1)>' });
  assertEqual(badLink.getAttribute('href'), null);
});

test('v1.5.7-3. toggleQuickNoteTagInText 不誤刪包含子字串的詞語（冇發燒 vs 發燒）', () => {
  const next = Utils.toggleQuickNoteTagInText('冇發燒', '發燒');
  assert(next.includes('冇發燒'), '應保留原有「冇發燒」不被子字串誤刪，實際：' + next);
  const removed = Utils.toggleQuickNoteTagInText('冇發燒 發燒', '發燒');
  assertEqual(removed, '冇發燒');
});

test('v1.5.7-4. computeDiaperStockStatus 嚴格遵守 nowMs 上界，不重複扣減未來換片', () => {
  const baseMs = new Date(2026, 5, 1, 10, 0, 0, 0).getTime();
  const tracker = {
    version: 1,
    autoDeduct: true,
    activeStockId: 'stk_1',
    updatedAt: baseMs,
    prices: [],
    stocks: [{
      id: 'stk_1',
      brand: 'Test',
      size: 'M',
      diaperKind: 'tape',
      piecesPerPack: 50,
      basePieces: 50,
      baseAnchorMs: baseMs,
      lowStockDays: 3,
      updatedAt: baseMs
    }]
  };
  const recs = [
    { id: 'd1', category: 'diaper', diaperType: 'wet', timestamp: baseMs + 60000, updatedAt: baseMs + 60000, deletedAt: null },
    { id: 'd2', category: 'diaper', diaperType: 'wet', timestamp: baseMs + 3600000 * 5, updatedAt: baseMs + 3600000 * 5, deletedAt: null }
  ];
  const snap = Utils.computeDiaperStockStatus(tracker, recs, baseMs + 120000);
  assertEqual(snap.activeItem.remainingPieces, 49);
});

test('v1.5.7-5. getMultiDayTimelineData 與逐日 getTimelineDataForDate 結果一致', () => {
  const d1 = '2026-05-10';
  const d2 = '2026-05-11';
  const t1 = new Date(2026, 4, 10, 14, 0, 0, 0).getTime();
  const t2 = new Date(2026, 4, 11, 9, 30, 0, 0).getTime();
  const recs = [
    { id: 'f1', category: 'feed', feedMode: 'bottle', milkType: 'formula', amountMl: 120, timestamp: t1, updatedAt: t1, deletedAt: null },
    { id: 'dp1', category: 'diaper', diaperType: 'wet', timestamp: t2, updatedAt: t2, deletedAt: null }
  ];
  const multi = Utils.getMultiDayTimelineData(recs, [d1, d2]);
  const s1 = Utils.getTimelineDataForDate(recs, d1);
  const s2 = Utils.getTimelineDataForDate(recs, d2);
  assertEqual(multi.get(d1).summary.totalMilkMl, s1.summary.totalMilkMl);
  assertEqual(multi.get(d2).summary.wetCount, s2.summary.wetCount);
});

test('v1.5.7-6. normalizeRecord 瓶餵清除殘留 breastSide，並限制過長食奶計時上限', () => {
  const start = new Date(2026, 5, 1, 8, 0, 0, 0).getTime();
  const end = start + 10 * 3600 * 1000;
  const r = Utils.normalizeRecord({
    id: 'f_cap',
    category: 'feed',
    feedMode: 'bottle',
    breastSide: 'left',
    milkType: 'formula',
    amountMl: 120,
    startTime: start,
    endTime: end,
    timestamp: end
  });
  assertEqual(r.breastSide, null);
  assertEqual(r.durationSec, Utils.LIMITS.maxFeedDurationMin * 60);
});

test('v1.5.7c-1. computeChartSeries 正確區分瓶餵格與親餵次數（directCount & isDirect）', () => {
  const day = new Date(2026, 11, 22, 12, 0, 0, 0).getTime();
  const recs = [
    { id: 'mf1', category: 'feed', feedMode: 'bottle', milkType: 'formula', amountMl: 90, timestamp: day - 3600000 * 3, updatedAt: day, deletedAt: null },
    { id: 'mf2', category: 'feed', feedMode: 'breast', milkType: 'direct', amountMl: 0, timestamp: day - 3600000 * 2, updatedAt: day, deletedAt: null },
    { id: 'mf3', category: 'feed', feedMode: 'bottle', milkType: 'formula', amountMl: 90, timestamp: day - 3600000 * 1, updatedAt: day, deletedAt: null }
  ];
  const series = Utils.computeChartSeries(recs, 7, day);
  const todayBar = series.milkByDay[series.milkByDay.length - 1];
  assertEqual(todayBar.value, 180);
  assertEqual(todayBar.feedCount, 3);
  assertEqual(todayBar.meals.length, 2);
  assertEqual(todayBar.directCount, 1);
  assertEqual(series.milkCumulative.length, 3);
  assertEqual(series.milkCumulative[0].isDirect, false);
  assertEqual(series.milkCumulative[1].isDirect, true);
  assertEqual(series.milkCumulative[2].isDirect, false);
});

test('v1.5.7d-1. createModalStack.openDynamic 兼容 content/bodyNode/bodyEl、回傳布林並覆寫舊 onClose', async () => {
  const dynModal = document.createElement('div');
  dynModal.hidden = true;
  const dynTitle = document.createElement('div');
  const dynBody = document.createElement('div');
  const dynClose = document.createElement('button');

  const stack = createModalStack({
    doc: document,
    dynamicModal: dynModal,
    dynamicTitle: dynTitle,
    dynamicBody: dynBody,
    dynamicClose: dynClose
  });

  const missingStack = createModalStack({ doc: document });
  assertEqual(missingStack.openDynamic({ title: '無容器' }), false);

  let closed1 = 0;
  let closed2 = 0;
  const n1 = document.createElement('span');
  n1.textContent = '內容1';
  assertEqual(stack.openDynamic({ title: '測試1', content: n1, onClose: () => { closed1 += 1; } }), true);
  assertEqual(dynBody.firstChild, n1);

  const n2 = document.createElement('span');
  n2.textContent = '內容2';
  assertEqual(stack.openDynamic({ title: '測試2', bodyNode: n2, onClose: () => { closed2 += 1; } }), true);
  assertEqual(dynBody.firstChild, n2);

  const n3 = document.createElement('span');
  n3.textContent = '內容3';
  assertEqual(stack.openDynamic({ title: '測試3', bodyEl: n3, onClose: null }), true);
  assertEqual(dynBody.firstChild, n3);

  await stack.closeDynamic();
  assertEqual(closed1, 0, '覆寫後舊 onClose 不可殘留執行');
  assertEqual(closed2, 0, '傳入 onClose: null 後舊 onClose 不可殘留執行');

  const n4 = document.createElement('span');
  n4.textContent = '內容4';
  assertEqual(stack.openDynamic({ title: '測試4', bodyEl: n4, onClose: () => { closed2 += 1; } }), true);
  await stack.closeDynamic();
  assertEqual(closed2, 1, '新 onClose 應於 closeDynamic 時執行一次');
});

test('v1.5.7d-2. mod-record 覆診提醒有內文、closeDynamic 寫入當日已讀、切子頁/重掛唔重彈、唔蓋其他彈窗', async () => {
  const storageKey = 'bb_appt_dismissed_v1';
  const prevRaw = window.localStorage.getItem(storageKey);

  const stage = document.createElement('div');
  const dynModal = document.createElement('div');
  dynModal.hidden = true;
  const dynTitle = document.createElement('h2');
  const dynBody = document.createElement('div');
  const dynClose = document.createElement('button');
  const otherModal = document.createElement('div');
  otherModal.hidden = true;
  document.body.appendChild(stage);
  document.body.appendChild(dynModal);
  document.body.appendChild(otherModal);

  const stack = createModalStack({
    doc: document,
    dynamicModal: dynModal,
    dynamicTitle: dynTitle,
    dynamicBody: dynBody,
    dynamicClose: dynClose
  });

  const now = new Date();
  const apptTs1 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10, 0, 0, 0).getTime();
  const apptTs2 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2, 11, 30, 0, 0).getTime();
  const recId1 = 'test_appt_157d_' + Date.now();
  const recId2 = 'test_appt_157d_b_' + Date.now();
  const summary1 = '測試覆診項目-' + recId1;
  const todayKey = Utils.toLocalDateKey(Date.now());
  const state = {
    records: [{
      id: recId1,
      category: 'more',
      subType: 'doctor',
      detailText: summary1,
      note: '',
      timestamp: apptTs1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      deletedAt: null
    }],
    timers: Utils.createDefaultTimers()
  };

  const mockCtx = {
    utils: Utils,
    getState: () => state,
    switchTab: () => {},
    openEditModal: () => {},
    openConfirmModal: async () => false,
    openDynamicModal: (opts) => stack.openDynamic(opts),
    closeDynamicModal: () => stack.closeDynamic(),
    hasOpenModals: () => stack.hasOpenModals(),
    saveRecord: async () => {},
    updateTimers: async () => {},
    fastSyncBeforeSave: async () => ({ ok: false, skipped: true }),
    buildSessionRecordId,
    findCompletedSessionRecord,
    toast: () => {}
  };

  try {
    modRecord.init(mockCtx);
    modRecord.mount(stage, { mode: 'feed' });

    assertEqual(dynModal.hidden, false, '有 3 日內覆診應於 mount 時開啟提醒彈窗');
    assertEqual(dynBody.children.length, 1, '提醒彈窗必須渲染內容節點而非空白');
    assert(dynBody.textContent.includes(summary1), '彈窗應顯示覆診摘要');
    assert(dynBody.textContent.includes('查看／改期'), '彈窗應顯示查看／改期按鈕');
    assert(dynBody.textContent.includes('我知道了，關閉'), '彈窗應顯示關閉按鈕');

    await stack.closeDynamic();
    assertEqual(dynModal.hidden, true);
    const saved = JSON.parse(window.localStorage.getItem(storageKey) || '[]');
    const expectedKey1 = recId1 + '_' + apptTs1 + '_' + todayKey;
    assert(saved.includes(expectedKey1), '透過 ✕ / 背景 / Esc (closeDynamic) 關閉亦應寫入當日已讀');

    const sleepBtn = stage.querySelector('[data-mode="sleep"]');
    const feedBtn = stage.querySelector('[data-mode="feed"]');
    assert(sleepBtn && feedBtn, '快記頁應有食奶及瞓覺模式切換掣');
    sleepBtn.click();
    feedBtn.click();
    assertEqual(dynModal.hidden, true, '切換快記子頁唔應重彈覆診提醒');

    modRecord.unmount();
    modRecord.mount(stage, { mode: 'feed' });
    assertEqual(dynModal.hidden, true, '同日重新掛載唔應重彈已關閉嘅覆診提醒');

    state.records.push({
      id: recId2,
      category: 'more',
      subType: 'doctor',
      detailText: '第二個預約測試',
      note: '',
      timestamp: apptTs2,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      deletedAt: null
    });
    stack.push(otherModal);
    modRecord.onDataChange('sync_merged');
    assertEqual(dynModal.hidden, true, '其他彈窗開啟時 sync_merged 唔應蓋住或開啟覆診提醒');
    await stack.close(otherModal);
  } finally {
    modRecord.unmount();
    if (stage.parentNode) stage.parentNode.removeChild(stage);
    if (dynModal.parentNode) dynModal.parentNode.removeChild(dynModal);
    if (otherModal.parentNode) otherModal.parentNode.removeChild(otherModal);
    if (prevRaw === null) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, prevRaw);
  }
});

test('v1.5.7e-1. compressImageFile 預設壓縮至 2048px / JPEG 0.8、保留自訂參數且唔放大細相', async () => {
  assertEqual(Utils.PHOTO_MAX_SIDE, 2048);
  assertEqual(Utils.PHOTO_JPEG_QUALITY, 0.8);

  const photoMgr = createPhotoManager({ db: {}, getSync: () => null });
  const makePngBlob = (w, h) => new Promise((resolve, reject) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#c8a040';
    g.fillRect(0, 0, w, h);
    c.toBlob((blob) => {
      c.width = 0;
      c.height = 0;
      if (blob) resolve(blob);
      else reject(new Error('建立測試 PNG Blob 失敗'));
    }, 'image/png');
  });

  const bigBlob = await makePngBlob(3000, 2250);
  const defaultRes = await photoMgr.compressImageFile(bigBlob);
  assertEqual(defaultRes.width, 2048);
  assertEqual(defaultRes.height, 1536);
  assertEqual(defaultRes.mimeType, 'image/jpeg');
  assert(defaultRes.dataUrl.startsWith('data:image/jpeg;base64,'), '輸出應為 JPEG dataUrl');
  assert(defaultRes.base64.length > 0, '輸出應包含有效 base64');

  const customRes = await photoMgr.compressImageFile(bigBlob, 1024, 0.75);
  assertEqual(customRes.width, 1024);
  assertEqual(customRes.height, 768);

  const smallBlob = await makePngBlob(800, 600);
  const smallRes = await photoMgr.compressImageFile(smallBlob);
  assertEqual(smallRes.width, 800, '細過 2048px 嘅相片唔應強行放大');
  assertEqual(smallRes.height, 600, '細過 2048px 嘅相片唔應強行放大');
});

test('v1.5.7g-1. normalizeRecord 保留泵奶 startTime / endTime / durationSec / pumpSide 並攔截無效時段', () => {
  const endMs = new Date(2026, 11, 24, 15, 37, 0, 0).getTime();
  const startMs = endMs - 30 * 60000;
  const rec = Utils.normalizeRecord({
    id: 'pump_test_1',
    category: 'more',
    subType: 'pump',
    subLabel: '泵奶',
    pumpSide: 'both',
    leftMl: 45,
    rightMl: 45,
    amountMl: 90,
    startTime: startMs,
    endTime: endMs,
    timestamp: endMs,
    detailText: '雙邊 30分鐘 · 共 90ml (左45/右45)'
  });
  assertEqual(rec.pumpSide, 'both');
  assertEqual(rec.startTime, startMs);
  assertEqual(rec.endTime, endMs);
  assertEqual(rec.durationSec, 1800);
  assertEqual(Utils.formatTimeHM(rec.startTime) + '–' + Utils.formatTimeHM(rec.endTime), '15:07–15:37');

  const badRec = Utils.normalizeRecord({
    id: 'pump_test_bad',
    category: 'more',
    subType: 'pump',
    pumpSide: 'invalid_side',
    startTime: endMs,
    endTime: startMs,
    timestamp: endMs
  });
  assertEqual(badRec.pumpSide, undefined, '無效 pumpSide 應被過濾');
  assertEqual(badRec.startTime, undefined, '結束早過開始嘅時段應被過濾');
  assertEqual(badRec.endTime, undefined, '結束早過開始嘅時段應被過濾');
});

test('v1.5.7h-1. 共用泵奶 helper (buildPumpRecordFields / extractPumpDraftFromRecord) 統一快記與補錄行為', () => {
  const endMs = new Date(2026, 11, 24, 15, 37, 0, 0).getTime();
  const bothRes = Utils.buildPumpRecordFields({ pumpSide: 'both', leftMl: '45', rightMl: '55', pumpMin: '30', endTs: endMs });
  assertEqual(bothRes.valid, true);
  assertEqual(bothRes.fields.amountMl, 100);
  assertEqual(bothRes.fields.startTime, endMs - 30 * 60000);
  assertEqual(bothRes.fields.detailText, '雙邊 30分鐘 · 共 100ml (左45/右55)');

  const leftRes = Utils.buildPumpRecordFields({ pumpSide: 'left', leftMl: '30', rightMl: '99', pumpMin: '15', endTs: endMs });
  assertEqual(leftRes.valid, true);
  assertEqual(leftRes.fields.rightMl, 0, '單選左邊時右邊必須自動歸零');
  assertEqual(leftRes.fields.amountMl, 30);
  assertEqual(leftRes.fields.detailText, '左邊 15分鐘 · 30ml');

  assertEqual(Utils.buildPumpRecordFields({ pumpSide: 'both', leftMl: '600', rightMl: '0' }).valid, false);
  assertEqual(Utils.buildPumpRecordFields({ pumpSide: 'both', leftMl: '30', rightMl: '30', pumpMin: '200' }).valid, false);
  assertEqual(Utils.buildPumpRecordFields({ pumpSide: 'both', leftMl: '30', rightMl: '30', pumpMin: 'abc' }).valid, false);

  const legacy = Utils.extractPumpDraftFromRecord({
    subType: 'pump',
    detailText: '左邊 15分鐘 · 30ml'
  });
  assertEqual(legacy.pumpSide, 'left');
  assertEqual(legacy.leftMl, '30');
  assertEqual(legacy.pumpMin, '15');

  const legacyBoth = Utils.extractPumpDraftFromRecord({
    subType: 'pump',
    detailText: '雙邊 20分鐘 · 共 90ml (左40/右50)'
  });
  assertEqual(legacyBoth.pumpSide, 'both');
  assertEqual(legacyBoth.leftMl, '40');
  assertEqual(legacyBoth.rightMl, '50');
  assertEqual(legacyBoth.pumpMin, '20');
});

test('v1.5.7k-1. computeDiaperStockStatus 同碼不同牌子合併計入使用中尺碼，未用存貨只列其他尺碼（含無現用與現用歸零狀態）', () => {
  const baseMs = new Date(2026, 11, 26, 10, 0, 0, 0).getTime();
  const nowMs = baseMs + 3600000;
  const tracker = {
    version: 1,
    autoDeduct: true,
    activeStockId: 'ds_s_active',
    updatedAt: baseMs,
    prices: [],
    stocks: [
      { id: 'ds_nb_zero', brand: 'F', size: 'NB', diaperKind: 'tape', piecesPerPack: 60, basePieces: 0, baseAnchorMs: baseMs, lowStockDays: 5, updatedAt: baseMs },
      { id: 'ds_l_u', brand: 'E', size: 'L', diaperKind: 'pant', piecesPerPack: 40, basePieces: 40, baseAnchorMs: baseMs, lowStockDays: 5, updatedAt: baseMs },
      { id: 'ds_m_u2', brand: 'D', size: 'M', diaperKind: 'tape', piecesPerPack: 48, basePieces: 48, baseAnchorMs: baseMs, lowStockDays: 5, updatedAt: baseMs },
      { id: 'ds_m_u1', brand: 'C', size: 'M', diaperKind: 'tape', piecesPerPack: 80, basePieces: 80, baseAnchorMs: baseMs, lowStockDays: 5, updatedAt: baseMs },
      { id: 'ds_s_u', brand: 'B', size: 'S', diaperKind: 'tape', piecesPerPack: 64, basePieces: 64, baseAnchorMs: baseMs, lowStockDays: 5, updatedAt: baseMs },
      { id: 'ds_s_active', brand: 'A', size: 'S', diaperKind: 'tape', piecesPerPack: 50, basePieces: 50, baseAnchorMs: baseMs, lowStockDays: 5, updatedAt: baseMs }
    ]
  };
  const recs = [
    { id: 'dp_j1', category: 'diaper', diaperType: 'wet', timestamp: baseMs + 60000, updatedAt: baseMs + 60000, deletedAt: null },
    { id: 'dp_j2', category: 'diaper', diaperType: 'dirty', timestamp: baseMs + 120000, updatedAt: baseMs + 120000, deletedAt: null }
  ];

  const snap = Utils.computeDiaperStockStatus(tracker, recs, nowMs);
  assertEqual(snap.activeSize, 'S');
  assertEqual(snap.activePieces, 48);
  assertEqual(snap.activeSizePieces, 112);
  assertEqual(snap.unusedPiecesAll, 168);
  assertEqual(snap.totalPiecesAll, 280);
  assertEqual(snap.activeSizePieces + snap.unusedPiecesAll, snap.totalPiecesAll);
  assertEqual(snap.bySize.map((r) => r.size).join(','), 'NB,S,M,L');
  assertEqual(snap.unusedBySize.map((r) => r.size + ':' + r.pieces).join(','), 'M:128,L:40');

  const zeroActiveTracker = {
    ...tracker,
    stocks: tracker.stocks.map((s) => s.id === 'ds_s_active' ? { ...s, basePieces: 0 } : s)
  };
  const zeroActiveSnap = Utils.computeDiaperStockStatus(zeroActiveTracker, recs, nowMs);
  assertEqual(zeroActiveSnap.activePieces, 0);
  assertEqual(zeroActiveSnap.activeSizePieces, 64);
  assertEqual(zeroActiveSnap.unusedBySize.map((r) => r.size + ':' + r.pieces).join(','), 'M:128,L:40');

  const noActiveSnap = Utils.computeDiaperStockStatus({ ...tracker, activeStockId: '' }, recs, nowMs);
  assertEqual(noActiveSnap.activeSize, '');
  assertEqual(noActiveSnap.activePieces, 0);
  assertEqual(noActiveSnap.activeSizePieces, 0);
  assertEqual(noActiveSnap.activeSizeDaysLeft, null);
  assertEqual(noActiveSnap.unusedPiecesAll, 282);
  assertEqual(noActiveSnap.unusedBySize.map((r) => r.size + ':' + r.pieces).join(','), 'S:114,M:128,L:40');
});

test('v1.5.7l-1. 新生兒待辦清單：120 字備註上限、免等雲端同步即時打剔及每項備註新增／清除', async () => {
  const longNote = '預約'.repeat(55); // 110 chars (<= 120)
  const overNote = '超長備註'.repeat(40); // 160 chars (> 120)
  const norm = Utils.normalizeBagChecklist({
    newbornTodosInitialized: true,
    updatedAt: 5000,
    newbornTodos: [
      { id: 'nb_t1', title: '測試項目一', note: longNote + '\n換行', checked: false, isCustom: true },
      { id: 'nb_t2', title: '測試項目二', note: overNote, checked: false, isCustom: true }
    ]
  });
  assertEqual(Array.from(norm.newbornTodos[0].note).length, 113, '110 字加換行空格應完整保留（上限 120 字）');
  assert(!norm.newbornTodos[0].note.includes('\n'), '換行控制字元應轉為空格');
  assertEqual(Array.from(norm.newbornTodos[1].note).length, 120, '超過 120 字應安全截斷至 120 字');

  const merged = Utils.mergeBagChecklist(
    { newbornTodosInitialized: true, updatedAt: 4000, newbornTodos: [] },
    norm
  );
  assertEqual(merged.updatedAt, 5000, 'mergeBagChecklist 應保留較新 updatedAt');

  // Runtime DOM test on modNewbornTodo without triggering cloud sync_merged
  let bagState = Utils.normalizeBagChecklist(null);
  let activeModal = null;
  let closeCount = 0;
  let saveCalls = 0;

  const mockCtx = {
    utils: Utils,
    getState: () => ({ bagChecklist: bagState }),
    updateBagChecklist: async (nextBag) => {
      saveCalls += 1;
      bagState = Utils.normalizeBagChecklist({
        ...nextBag,
        updatedAt: Math.max(Date.now(), (bagState.updatedAt || 0) + 1)
      });
      return bagState;
    },
    switchTab: () => {},
    toast: () => {},
    openConfirmModal: async () => false,
    openDynamicModal: (opts) => { activeModal = opts; return true; },
    closeDynamicModal: () => { closeCount += 1; activeModal = null; }
  };

  const container = document.createElement('div');
  const tick = () => new Promise((r) => setTimeout(r, 0));

  try {
    modNewbornTodo.init(mockCtx);
    modNewbornTodo.mount(container);

    const badge = () => container.querySelector('.chart-badge');
    assertEqual(badge().textContent, '已完成 0/7');

    // 1. Tick first item — must immediately update DOM without sync_merged callback
    const firstCheckBtn = container.querySelector('.growth-check-btn');
    firstCheckBtn.click();
    await tick();
    assertEqual(saveCalls, 1);
    assertEqual(container.querySelector('.growth-check-btn').textContent, '✓', '打剔後必須即時顯示剔號，毋須等待雲端同步');
    assertEqual(badge().textContent, '已完成 1/7');

    // 2. Edit note via per-row 備註 button
    const noteBtns = Array.from(container.querySelectorAll('.btn-row-action')).filter((b) => b.textContent === '備註');
    assert(noteBtns.length === 7, '每項待辦都應有獨立「備註」按鈕');
    noteBtns[0].click();
    assert(activeModal && activeModal.content, '按「備註」應開啟備註彈窗');

    const noteTextarea = activeModal.content.querySelector('#todo-note-input');
    const newNoteText = '已預約 1月8日 10:00 沙田登記處（編號 #A88）';
    noteTextarea.value = newNoteText;
    noteTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    const noteForm = activeModal.content.tagName === 'FORM' ? activeModal.content : activeModal.content.querySelector('form');
    noteForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();

    assertEqual(closeCount, 1);
    assertEqual(bagState.newbornTodos[0].checked, true, '更新備註後必須保留原本打剔狀態');
    assertEqual(bagState.newbornTodos[0].note, newNoteText);
    assertEqual(container.querySelector('.growth-item-sub').textContent, newNoteText, '畫面必須即時顯示新備註');

    // 3. Clear note via 清除備註 button
    const noteBtnsAfter = Array.from(container.querySelectorAll('.btn-row-action')).filter((b) => b.textContent === '備註');
    noteBtnsAfter[0].click();
    const clearBtn = Array.from(activeModal.content.querySelectorAll('button')).find((b) => b.textContent === '清除備註');
    assert(Boolean(clearBtn), '已有備註時彈窗應顯示「清除備註」掣');
    clearBtn.click();
    await tick();

    assertEqual(bagState.newbornTodos[0].note, '', '清除後備註應為空字串');
    assertEqual(bagState.newbornTodos[0].checked, true, '清除備註後仍須保留打剔狀態');
  } finally {
    modNewbornTodo.unmount();
  }
});

test('v1.5.7m-1. 補錄／編輯食奶彈窗：誤觸切換掣與來回切換飲奶量／親餵保留 ml，重開彈窗重設預設', async () => {
  const host = document.createElement('div');
  host.hidden = true;
  const make = (tag, id) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    host.appendChild(node);
    return node;
  };
  const modalEdit = make('div', 'modal-edit');
  const modalEditTitle = make('h2', 'modal-edit-title');
  const editForm = make('form', 'edit-form');
  const editId = make('input', 'edit-id');
  const editCategory = make('select', 'edit-category');
  ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((val) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    editCategory.appendChild(opt);
  });
  const editTimeField = make('div', 'edit-time-field');
  const editTimeLabel = make('label', 'edit-time-label');
  const editTime = make('input', 'edit-time');
  editTime.type = 'time';
  const editDateLabel = make('label', 'edit-date-label');
  const editDateDisplay = make('span', 'edit-date-display');
  const editDate = make('input', 'edit-date');
  editDate.type = 'date';
  const editDynamicFields = make('div', 'edit-dynamic-fields');
  const editNoteLabel = make('label', 'edit-note-label');
  const editNote = make('textarea', 'edit-note');
  const editNoteTagsHost = make('div', 'edit-note-tags-host');
  const editError = make('p', 'edit-error');
  const btnCloseEdit = make('button', 'btn-close-edit');
  const btnCancelEdit = make('button', 'btn-cancel-edit');

  const ui = {
    modalEdit,
    modalEditTitle,
    editForm,
    editId,
    editCategory,
    editTimeField,
    editTimeLabel,
    editTime,
    editDateLabel,
    editDateDisplay,
    editDate,
    editDynamicFields,
    editNoteLabel,
    editNote,
    editNoteTagsHost,
    editError,
    btnCloseEdit,
    btnCancelEdit
  };

  document.body.appendChild(host);

  try {
    const editModal = createEditRecordModal({
      ui,
      modals: { push: () => {}, close: async () => {} },
      getPhoto: () => null,
      getState: () => ({ records: [], customTypes: [] }),
      actions: { toast: () => {}, saveRecord: async () => {}, switchTab: () => {} }
    });
    editModal.bindEditEvents();

    const expectedDefault = String(Utils.getDefaultMilkMl());

    // 1. Open new feed backfill -> initialized to default ml
    editModal.openEditModal({ defaultCategory: 'feed' });
    const mlBefore = document.getElementById('edit-feed-ml');
    assertEqual(mlBefore.value, expectedDefault, '首次開啟補錄食奶應顯示預設奶量');

    // 2. Enter custom ml and start time
    mlBefore.value = '135';
    mlBefore.dispatchEvent(new Event('input', { bubbles: true }));
    const startEl = document.getElementById('edit-feed-start-time');
    startEl.value = '09:10';
    startEl.dispatchEvent(new Event('input', { bubbles: true }));

    // 3. Re-clicking already-active 飲奶量 (ml) must NOT rebuild DOM or reset ml
    const findModeBtn = (lbl) => Array.from(editDynamicFields.querySelectorAll('.feed-mode-btn'))
      .find((b) => b.textContent === lbl);
    findModeBtn('🍼 飲奶量 (ml)').click();
    assert(document.getElementById('edit-feed-ml') === mlBefore, '已揀中「飲奶量」再誤觸唔應重建輸入框');
    assertEqual(document.getElementById('edit-feed-ml').value, '135');

    // 4. Switch to 親餵, pick 右邊 (must not rebuild start time input), switch back to 飲奶量 -> still 135 & 09:10
    findModeBtn('🤱 親餵').click();
    const startInBreast = document.getElementById('edit-feed-start-time');
    const rightBtn = Array.from(editDynamicFields.querySelectorAll('.breast-side-btn'))
      .find((b) => b.textContent === '右邊');
    rightBtn.click();
    assert(document.getElementById('edit-feed-start-time') === startInBreast, '切換親餵邊唔應重建時間輸入框');
    assertEqual(rightBtn.getAttribute('aria-pressed'), 'true');

    findModeBtn('🍼 飲奶量 (ml)').click();
    assertEqual(document.getElementById('edit-feed-ml').value, '135', '切換親餵再返飲奶量應保留已輸入 135 ml');
    assertEqual(document.getElementById('edit-feed-start-time').value, '09:10');

    // 5. Click quick ml chip, switch to 親餵 and back -> preserves chip value
    const firstChip = editDynamicFields.querySelector('.ml-chip');
    const chipVal = firstChip.getAttribute('data-ml');
    firstChip.click();
    findModeBtn('🤱 親餵').click();
    findModeBtn('🍼 飲奶量 (ml)').click();
    assertEqual(document.getElementById('edit-feed-ml').value, chipVal, '撳快捷 ml 掣後切換模式應保留該值');

    // 6. Close/reopen -> resets cleanly to default ml (no leaked draft)
    btnCancelEdit.click();
    editModal.openEditModal({ defaultCategory: 'feed' });
    assertEqual(document.getElementById('edit-feed-ml').value, expectedDefault, '關閉重開補錄彈窗後應重設為預設奶量');
  } finally {
    host.remove();
  }
});

test('v1.5.7n-1. 補充品／食藥：補充內容與備註雙欄獨立快捷掣、自訂不互擾及彈窗提交', async () => {
  const storageKey = 'bb_quick_note_tags_v1';
  const prevRaw = localStorage.getItem(storageKey);
  const host = document.createElement('div');
  host.hidden = true;

  const make = (tag, id) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    host.appendChild(node);
    return node;
  };
  const modalEdit = make('div', 'modal-edit');
  const modalEditTitle = make('h2', 'modal-edit-title');
  const editForm = make('form', 'edit-form');
  const editId = make('input', 'edit-id');
  const editCategory = make('select', 'edit-category');
  ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((val) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    editCategory.appendChild(opt);
  });
  const editTimeField = make('div', 'edit-time-field');
  const editTimeLabel = make('label', 'edit-time-label');
  const editTime = make('input', 'edit-time');
  editTime.type = 'time';
  const editDateLabel = make('label', 'edit-date-label');
  const editDateDisplay = make('span', 'edit-date-display');
  const editDate = make('input', 'edit-date');
  editDate.type = 'date';
  const editDynamicFields = make('div', 'edit-dynamic-fields');
  const editNoteLabel = make('label', 'edit-note-label');
  const editNote = make('textarea', 'edit-note');
  const editNoteTagsHost = make('div', 'edit-note-tags-host');
  const editError = make('p', 'edit-error');
  const btnCloseEdit = make('button', 'btn-close-edit');
  const btnCancelEdit = make('button', 'btn-cancel-edit');

  document.body.appendChild(host);

  try {
    localStorage.removeItem(storageKey);
    assertEqual(Utils.getQuickNoteTags('more:med:detail').join(','), 'D3,益生菌,DHA,退燒藥');
    assertEqual(Utils.getQuickNoteTags('more:med').join(','), '跟奶飲,食晒,飯後食,有少少吐');

    Utils.saveQuickNoteTags('more:med:detail', ['D3', '鐵劑']);
    assertEqual(Utils.getQuickNoteTags('more:med').join(','), '跟奶飲,食晒,飯後食,有少少吐', '自訂補充內容標籤唔應影響備註標籤');
    Utils.resetQuickNoteTags('more:med:detail');

    let savedPayload = null;
    const editModal = createEditRecordModal({
      ui: {
        modalEdit,
        modalEditTitle,
        editForm,
        editId,
        editCategory,
        editTimeField,
        editTimeLabel,
        editTime,
        editDateLabel,
        editDateDisplay,
        editDate,
        editDynamicFields,
        editNoteLabel,
        editNote,
        editNoteTagsHost,
        editError,
        btnCloseEdit,
        btnCancelEdit
      },
      modals: { push: () => {}, close: async () => {} },
      getPhoto: () => null,
      getState: () => ({ records: [], customTypes: [] }),
      actions: {
        toast: () => {},
        saveRecord: async (payload) => { savedPayload = payload; },
        switchTab: () => {}
      }
    });
    editModal.bindEditEvents();
    editModal.openEditModal({ defaultCategory: 'more', defaultSubType: 'med' });

    const d3Btn = Array.from(editDynamicFields.querySelectorAll('.quick-tag-btn'))
      .find((b) => b.textContent === 'D3');
    const milkNoteBtn = Array.from(editNoteTagsHost.querySelectorAll('.quick-tag-btn'))
      .find((b) => b.textContent === '跟奶飲');
    assert(Boolean(d3Btn), '補充內容欄應顯示「D3」快捷掣');
    assert(Boolean(milkNoteBtn), '備註欄應顯示「跟奶飲」快捷掣');

    d3Btn.click();
    assertEqual(document.getElementById('edit-more-detail').value, 'D3');
    assertEqual(editNote.value, '', '撳補充內容快捷掣唔應改動備註欄');

    milkNoteBtn.click();
    assertEqual(editNote.value, '跟奶飲');
    assertEqual(document.getElementById('edit-more-detail').value, 'D3', '撳備註快捷掣唔應改動補充內容欄');

    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));

    assert(Boolean(savedPayload), '提交表單應呼叫 saveRecord');
    assertEqual(savedPayload.subType, 'med');
    assertEqual(savedPayload.detailText, 'D3');
    assertEqual(savedPayload.note, '跟奶飲');
  } finally {
    host.remove();
    if (prevRaw === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, prevRaw);
  }
});

test('v1.5.7o-1. 每日奶量參考範圍：按體重 120–150 ml/kg 上下限估算，並確認已退役手動目標死碼已移除', () => {
  const nowMs = new Date(2026, 11, 30, 15, 0, 0, 0).getTime();
  const yestMs = new Date(2026, 11, 29, 15, 0, 0, 0).getTime();

  assertEqual(Utils.computeTodayMilkProgress, undefined, '退役嘅 computeTodayMilkProgress 應已清理');
  assertEqual(Utils.saveDailyMilkGoalOverride, undefined, '退役嘅 saveDailyMilkGoalOverride 應已清理');

  const noWeight = Utils.computeDailyMilkReference([], null, nowMs);
  assertEqual(noWeight.weightKg, null);
  assertEqual(noWeight.weightLowMl, null);

  const withWeight = Utils.computeDailyMilkReference(
    [{ id: 'h1', category: 'health', weightKg: 4.8, timestamp: yestMs, deletedAt: null }],
    { birthDate: '2026-10-01', sex: 'boy' },
    nowMs
  );
  assertEqual(withWeight.weightKg, 4.8);
  assertEqual(withWeight.weightLowMl, 580, '4.8 kg × 120 ml/kg 四捨五入至 10 ml 應為 580 ml');
  assertEqual(withWeight.weightHighMl, 720, '4.8 kg × 150 ml/kg 四捨五入至 10 ml 應為 720 ml');
  assert(Boolean(withWeight.dhRangeText && withWeight.dhStage !== 'unknown'), '有出生日期應回傳衞生署月齡參考範圍');
});

test('v1.5.7o-2. 編輯彈窗刪除＋再記一筆（cloneFrom）清除舊相／重置時間，以及主頁備註預設摺疊', async () => {
  const host = document.createElement('div');
  host.hidden = true;
  const make = (tag, id) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    host.appendChild(node);
    return node;
  };
  const modalEdit = make('div', 'modal-edit');
  const modalEditTitle = make('h2', 'modal-edit-title');
  const editForm = make('form', 'edit-form');
  const editId = make('input', 'edit-id');
  const editCategory = make('select', 'edit-category');
  ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((val) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    editCategory.appendChild(opt);
  });
  const editTimeField = make('div', 'edit-time-field');
  const editTimeLabel = make('label', 'edit-time-label');
  const editTime = make('input', 'edit-time');
  editTime.type = 'time';
  const editDateLabel = make('label', 'edit-date-label');
  const editDateDisplay = make('span', 'edit-date-display');
  const editDate = make('input', 'edit-date');
  editDate.type = 'date';
  const editDynamicFields = make('div', 'edit-dynamic-fields');
  const editNoteLabel = make('label', 'edit-note-label');
  const editNote = make('textarea', 'edit-note');
  const editNoteTagsHost = make('div', 'edit-note-tags-host');
  const editError = make('p', 'edit-error');
  const btnCloseEdit = make('button', 'btn-close-edit');
  const btnCancelEdit = make('button', 'btn-cancel-edit');
  const btnDeleteEdit = make('button', 'btn-delete-edit');

  const yestMs = Date.now() - 86400000;
  const todayKey = Utils.toLocalDateKey(Date.now());
  const oldFeed = {
    id: 'bt_old_feed',
    category: 'feed',
    feedMode: 'bottle',
    milkType: 'breast_bottle',
    amountMl: 130,
    note: '掃風好',
    timestamp: yestMs,
    startTime: yestMs - 15 * 60000,
    endTime: yestMs,
    durationSec: 900,
    createdAt: yestMs,
    updatedAt: yestMs,
    deletedAt: null
  };
  const oldDiaper = {
    id: 'bt_old_dp',
    category: 'diaper',
    diaperType: 'dirty',
    poopColor: 'yellow',
    photoId: 'dp_old_photo',
    note: '份量多',
    timestamp: yestMs,
    createdAt: yestMs,
    updatedAt: yestMs,
    deletedAt: null
  };

  let deletedId = '';
  let savedRec = null;
  let confirmCalls = 0;

  document.body.appendChild(host);

  try {
    const editModal = createEditRecordModal({
      ui: {
        modalEdit,
        modalEditTitle,
        editForm,
        editId,
        editCategory,
        editTimeField,
        editTimeLabel,
        editTime,
        editDateLabel,
        editDateDisplay,
        editDate,
        editDynamicFields,
        editNoteLabel,
        editNote,
        editNoteTagsHost,
        editError,
        btnCloseEdit,
        btnCancelEdit,
        btnDeleteEdit
      },
      modals: {
        push: () => {},
        close: async () => {},
        openConfirm: async () => { confirmCalls += 1; return true; }
      },
      getPhoto: () => null,
      getState: () => ({ records: [oldFeed, oldDiaper], customTypes: [] }),
      actions: {
        toast: () => {},
        saveRecord: async (payload) => { savedRec = payload; },
        deleteRecordWithUndo: async (id) => { deletedId = id; },
        switchTab: () => {}
      }
    });
    editModal.bindEditEvents();

    // 1. Edit mode shows delete button and triggers deleteRecordWithUndo after confirm
    editModal.openEditModal({ record: oldFeed });
    assertEqual(btnDeleteEdit.hidden, false, '編輯模式應顯示「刪除記錄」掣');
    btnDeleteEdit.click();
    await new Promise((r) => setTimeout(r, 0));
    assertEqual(confirmCalls, 1);
    assertEqual(deletedId, 'bt_old_feed');

    // 2. Clone mode hides delete button, sets title, prefills content with today's date, creates new id
    editModal.openEditModal({ cloneFrom: oldFeed });
    assertEqual(btnDeleteEdit.hidden, true, '再記模式唔應顯示「刪除記錄」掣');
    assertEqual(modalEditTitle.textContent, '🔁 再記一筆');
    assertEqual(editDate.value, todayKey, '再記一筆應自動用今日日期');
    assertEqual(document.getElementById('edit-feed-ml').value, '130');
    assertEqual(editNote.value, '掃風好');

    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    assert(Boolean(savedRec) && savedRec.id !== 'bt_old_feed', '再記一筆必須建立新記錄 ID');
    assertEqual(savedRec.amountMl, 130);
    assertEqual(savedRec.milkType, 'breast_bottle');
    assertEqual(savedRec.note, '掃風好');

    // 3. Cloning diaper strips old photoId
    savedRec = null;
    editModal.openEditModal({ cloneFrom: oldDiaper });
    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    assert(Boolean(savedRec) && !savedRec.photoId, '再記換片唔應複製舊 photoId');
    assertEqual(savedRec.diaperType, 'dirty');
    assertEqual(savedRec.note, '份量多');
  } finally {
    host.remove();
  }

  // 4. Quick Log feed note defaults to collapsed ＋備註 and expands on click
  const recHost = document.createElement('div');
  document.body.appendChild(recHost);
  try {
    modRecord.init({
      utils: Utils,
      getState: () => ({ records: [], timers: Utils.createDefaultTimers(), customTypes: [] }),
      toast: () => {},
      switchTab: () => {},
      saveRecord: async () => ({}),
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test',
      openConfirmModal: async () => false,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    });
    modRecord.mount(recHost, { mode: 'feed' });
    assertEqual(Boolean(recHost.querySelector('#input-feed-note')), false, '食奶備註欄預設應摺疊');
    const toggleBtn = recHost.querySelector('.note-toggle-btn');
    assert(Boolean(toggleBtn) && toggleBtn.textContent.includes('＋備註'), '預設應顯示「＋備註」細掣');
    toggleBtn.click();
    assert(Boolean(recHost.querySelector('#input-feed-note')), '撳「＋備註」後應即時展開輸入框');
    const collapseBtn = recHost.querySelector('.note-collapse-btn');
    if (collapseBtn) collapseBtn.click();
  } finally {
    modRecord.unmount();
    recHost.remove();
  }
});

test('v1.5.7p-1. 快記只收食奶備註、一行細字補錄連結及快記預設奶量雙向相連', async () => {
  const defaultKey = 'bb_default_milk_ml_v1';
  const prevDefault = localStorage.getItem(defaultKey);
  const waitForEl = async (root, sel, maxWaitMs = 1500) => {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const found = root.querySelector(sel);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 20));
    }
    return root.querySelector(sel);
  };

  const recHost = document.createElement('div');
  document.body.appendChild(recHost);
  const openedEdits = [];
  const savedRecords = [];
  const toasts = [];
  const state = { records: [], timers: Utils.createDefaultTimers(), customTypes: [] };

  try {
    Utils.saveDefaultMilkMl(120);
    modRecord.init({
      utils: Utils,
      getState: () => state,
      toast: (msg, action) => toasts.push({ msg, action }),
      switchTab: () => {},
      saveRecord: async (rec) => {
        savedRecords.push(rec);
        state.records.unshift(rec);
        return rec;
      },
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test_p1',
      openEditModal: (opts) => openedEdits.push(opts),
      openConfirmModal: async () => true,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    });
    modRecord.mount(recHost, { mode: 'feed' });

    // Feed: note collapsed, default ml prefilled, backfill link present
    assertEqual(Boolean(recHost.querySelector('#input-feed-note')), false, '食奶備註欄應維持預設摺疊');
    assert(Boolean(recHost.querySelector('.note-toggle-btn')), '食奶頁應顯示「＋備註」細掣');
    const mlInput = recHost.querySelector('#input-ml');
    assert(Boolean(mlInput), '食奶頁應有奶量輸入框');
    assertEqual(mlInput.value, '120', '快記食奶應自動預填共用預設奶量');

    const feedBackfill = recHost.querySelector('.btn-backfill-link[data-backfill="feed"]');
    assert(Boolean(feedBackfill), '食奶頁應有一行細字補錄連結');
    feedBackfill.click();
    assertEqual(openedEdits[openedEdits.length - 1].defaultCategory, 'feed');

    // Live sync from Backfill default update while untouched
    Utils.saveDefaultMilkMl(150);
    assertEqual(recHost.querySelector('#input-ml').value, '150', '外部更新預設奶量時快記未修改應即時連動');

    // Manual edit + ★ 設為預設 updates shared default
    const curMl = recHost.querySelector('#input-ml');
    curMl.value = '165';
    curMl.dispatchEvent(new Event('input', { bubbles: true }));
    const setDefBtn = recHost.querySelector('#btn-feed-set-default');
    assert(Boolean(setDefBtn), '快記食奶應提供「★ 設為預設」掣');
    setDefBtn.click();
    assertEqual(Utils.getDefaultMilkMl(), 165, '快記撳「★ 設為預設」應寫入共用預設');

    // Submit bottle feed resets ml back to shared default (not empty)
    const editMl = recHost.querySelector('#input-ml');
    editMl.value = '190';
    editMl.dispatchEvent(new Event('input', { bubbles: true }));
    recHost.querySelector('form.record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));
    assertEqual(savedRecords.length, 1);
    assertEqual(savedRecords[0].amountMl, 190);
    assertEqual(recHost.querySelector('#input-ml').value, '165', '儲存食奶後應還原為共用預設奶量');

    // Sleep: note expanded, single-line backfill link replaces btn-secondary btn-full
    recHost.querySelector('[data-mode="sleep"]').click();
    assert(Boolean(recHost.querySelector('#input-sleep-note')), '瞓覺備註欄應常駐展開');
    assertEqual(Boolean(recHost.querySelector('.note-toggle-btn')), false, '瞓覺頁唔應有「＋備註」摺疊掣');
    assertEqual(Boolean(recHost.querySelector('.btn-secondary.btn-full')), false, '瞓覺頁舊大粒補錄掣應已移除');
    const sleepBackfill = recHost.querySelector('.btn-backfill-link[data-backfill="sleep"]');
    assert(Boolean(sleepBackfill), '瞓覺頁應有一行細字補錄連結');
    sleepBackfill.click();
    assertEqual(openedEdits[openedEdits.length - 1].defaultCategory, 'sleep');

    // Diaper: note expanded, single-line backfill link replaces btn-secondary btn-full
    recHost.querySelector('[data-mode="diaper"]').click();
    const diaperNote = await waitForEl(recHost, '#input-diaper-note');
    assert(Boolean(diaperNote), '換片備註欄應常駐展開');
    assertEqual(Boolean(recHost.querySelector('.note-toggle-btn')), false, '換片頁唔應有「＋備註」摺疊掣');
    assertEqual(Boolean(recHost.querySelector('.btn-secondary.btn-full')), false, '換片頁舊大粒補錄掣應已移除');
    const diaperBackfill = recHost.querySelector('.btn-backfill-link[data-backfill="diaper"]');
    assert(Boolean(diaperBackfill), '換片頁應有一行細字補錄連結');
    diaperBackfill.click();
    assertEqual(openedEdits[openedEdits.length - 1].defaultCategory, 'diaper');

    // Health: note expanded
    recHost.querySelector('[data-mode="health"]').click();
    assert(Boolean(recHost.querySelector('#input-health-note')), '體溫生長備註欄應常駐展開');
    assertEqual(Boolean(recHost.querySelector('.note-toggle-btn')), false, '體溫生長頁唔應有「＋備註」摺疊掣');

    // More -> med: note expanded
    recHost.querySelector('[data-mode="more"]').click();
    const medBtn = Array.from(recHost.querySelectorAll('.more-item-btn')).find((b) => b.textContent.includes('補充品'));
    assert(Boolean(medBtn), '更多頁應有「補充品／食藥」掣');
    medBtn.click();
    assert(Boolean(recHost.querySelector('#input-more-note')), '更多項目備註欄應常駐展開');
    assertEqual(Boolean(recHost.querySelector('.note-toggle-btn')), false, '更多項目唔應有「＋備註」摺疊掣');
  } finally {
    modRecord.unmount();
    recHost.remove();
    if (prevDefault === null) localStorage.removeItem(defaultKey);
    else localStorage.setItem(defaultKey, prevDefault);
  }
});

test('v1.5.7p-2. Toast 動態按鈕與快記／補錄大便換片無附相「📷 補相」捷徑', async () => {
  // 1. Toast manager dynamic label + backward-compatible default '復原'
  const toastEl = document.createElement('div');
  toastEl.hidden = true;
  const toastMsg = document.createElement('span');
  const toastUndo = document.createElement('button');
  toastUndo.hidden = true;
  const mgr = createToastManager({ toast: toastEl, toastMsg, toastUndo });

  let undoHits = 0;
  mgr.toast('已刪除', () => { undoHits += 1; });
  assertEqual(toastUndo.hidden, false);
  assertEqual(toastUndo.textContent, '復原');
  await mgr.triggerUndo();
  assertEqual(undoHits, 1);
  assertEqual(toastEl.hidden, true);

  let photoHits = 0;
  mgr.toast('✅ 已記錄', { label: '📷 補相', onClick: () => { photoHits += 1; } });
  assertEqual(toastUndo.hidden, false);
  assertEqual(toastUndo.textContent, '📷 補相');
  await mgr.triggerUndo();
  assertEqual(photoHits, 1);
  assertEqual(toastEl.hidden, true);

  // 2. Quick log diaper: dirty & both without photo emit 📷 補相, wet does not
  const waitForEl = async (root, sel, maxWaitMs = 1500) => {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const found = root.querySelector(sel);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 20));
    }
    return root.querySelector(sel);
  };
  const recHost = document.createElement('div');
  document.body.appendChild(recHost);
  const qToasts = [];
  const qOpened = [];
  const qState = { records: [], timers: Utils.createDefaultTimers(), customTypes: [] };
  try {
    const mockCtxP2 = {
      utils: Utils,
      getState: () => qState,
      toast: (msg, action) => qToasts.push({ msg, action }),
      switchTab: () => {},
      saveRecord: async (rec) => {
        qState.records.unshift(rec);
        return rec;
      },
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test_p2',
      openEditModal: (opts) => qOpened.push(opts),
      openConfirmModal: async () => false,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    };
    const submitDiaperType = async (label) => {
      modRecord.init(mockCtxP2);
      modRecord.mount(recHost, { mode: 'diaper' });
      await waitForEl(recHost, '.diaper-type-btn');
      const prevLen = qToasts.length;
      Array.from(recHost.querySelectorAll('.diaper-type-btn')).find((b) => b.textContent.includes(label)).click();
      recHost.querySelector('form.record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
      assertEqual(qToasts.length, prevLen + 1, label + ' 儲存後應發出新 Toast');
      return qToasts[qToasts.length - 1];
    };

    const dirtyToast = await submitDiaperType('大便');
    assert(Boolean(dirtyToast.action) && dirtyToast.action.label === '📷 補相', '快記大便無附相應出「📷 補相」Toast');
    dirtyToast.action.onClick();
    assertEqual(qOpened[qOpened.length - 1].focusPhoto, true);
    assertEqual(qOpened[qOpened.length - 1].record.diaperType, 'dirty');

    const bothToast = await submitDiaperType('尿＋屎');
    assert(Boolean(bothToast.action) && bothToast.action.label === '📷 補相', '快記尿＋屎無附相應出「📷 補相」Toast');

    const wetToast = await submitDiaperType('尿 (濕片)');
    assertEqual(Boolean(wetToast.action), false, '快記純濕片唔應出「📷 補相」Toast');
  } finally {
    modRecord.unmount();
    recHost.remove();
  }

  // 3. Edit/Backfill modal: dirty without photo emits 📷 補相 & opens with is-photo-focus; wet & removed photo do not
  const host = document.createElement('div');
  host.hidden = true;
  const make = (tag, id) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    host.appendChild(node);
    return node;
  };
  const modalEdit = make('div', 'modal-edit');
  const modalEditTitle = make('h2', 'modal-edit-title');
  const editForm = make('form', 'edit-form');
  const editId = make('input', 'edit-id');
  const editCategory = make('select', 'edit-category');
  ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((val) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    editCategory.appendChild(opt);
  });
  const editTimeField = make('div', 'edit-time-field');
  const editTimeLabel = make('label', 'edit-time-label');
  const editTime = make('input', 'edit-time');
  editTime.type = 'time';
  const editDateLabel = make('label', 'edit-date-label');
  const editDateDisplay = make('span', 'edit-date-display');
  const editDate = make('input', 'edit-date');
  editDate.type = 'date';
  const editDynamicFields = make('div', 'edit-dynamic-fields');
  const editNoteLabel = make('label', 'edit-note-label');
  const editNote = make('textarea', 'edit-note');
  const editNoteTagsHost = make('div', 'edit-note-tags-host');
  const editError = make('p', 'edit-error');
  const btnCloseEdit = make('button', 'btn-close-edit');
  const btnCancelEdit = make('button', 'btn-cancel-edit');
  const btnDeleteEdit = make('button', 'btn-delete-edit');

  const mToasts = [];
  const mState = { records: [], customTypes: [] };
  document.body.appendChild(host);
  try {
    const editModal = createEditRecordModal({
      ui: {
        modalEdit, modalEditTitle, editForm, editId, editCategory,
        editTimeField, editTimeLabel, editTime, editDateLabel, editDateDisplay,
        editDate, editDynamicFields, editNoteLabel, editNote, editNoteTagsHost,
        editError, btnCloseEdit, btnCancelEdit, btnDeleteEdit
      },
      modals: { push: () => {}, close: async () => {}, openConfirm: async () => true },
      getPhoto: () => null,
      getState: () => mState,
      actions: {
        toast: (msg, action) => mToasts.push({ msg, action }),
        saveRecord: async (payload) => {
          mState.records.unshift(payload);
          return payload;
        },
        deleteRecordWithUndo: async () => {},
        switchTab: () => {}
      }
    });
    editModal.bindEditEvents();

    // Backfill dirty without photo
    editModal.openEditModal({ defaultCategory: 'diaper' });
    Array.from(editDynamicFields.querySelectorAll('.diaper-type-btn')).find((b) => b.textContent.includes('大便')).click();
    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    const bfDirtyToast = mToasts[mToasts.length - 1];
    assert(Boolean(bfDirtyToast.action) && bfDirtyToast.action.label === '📷 補相', '補錄大便無附相應出「📷 補相」Toast');
    bfDirtyToast.action.onClick();
    assert(Boolean(document.getElementById('edit-diaper-photo-box')?.classList.contains('is-photo-focus')), '點擊「📷 補相」應高亮相片區');

    // Backfill wet diaper does not trigger action
    editModal.openEditModal({ defaultCategory: 'diaper' });
    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    assertEqual(Boolean(mToasts[mToasts.length - 1].action), false, '補錄純濕片唔應出「📷 補相」Toast');

    // Edit dirty diaper that had photo, remove photo manually, save -> must NOT prompt 📷 補相
    const withPhoto = {
      id: 'dp_with_photo_p2',
      category: 'diaper',
      diaperType: 'dirty',
      poopColor: 'yellow',
      photoId: 'photo_existing_p2',
      note: '',
      timestamp: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      deletedAt: null
    };
    mState.records.push(withPhoto);
    editModal.openEditModal({ record: withPhoto });
    const removeBtn = Array.from(editDynamicFields.querySelectorAll('button')).find((b) => b.textContent.includes('移除相片'));
    assert(Boolean(removeBtn), '有相片記錄應顯示「移除相片」掣');
    removeBtn.click();
    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    assertEqual(Boolean(mToasts[mToasts.length - 1].action), false, '手動移除相片後儲存唔應再彈「📷 補相」Toast');
  } finally {
    host.remove();
  }
});

test('v1.5.7q-1. 補相直開 picker、新覆診預約「睇覆診日程」Toast 及圖表移除設定目標並用 120 ml/kg', async () => {
  // 1. Quick Log: 📷 補相 calls pickAndAttachDiaperPhoto synchronously; future doctor appt emits 睇覆診日程
  const recHost = document.createElement('div');
  document.body.appendChild(recHost);
  const pickedIds = [];
  const toasts = [];
  const toastActions = [];
  const switched = [];
  const state = { records: [], timers: Utils.createDefaultTimers(), customTypes: [] };

  try {
    const mockCtxQ1 = {
      utils: Utils,
      getState: () => state,
      toast: (msg, action) => toasts.push({ msg, action }),
      switchTab: (tab) => switched.push(tab),
      pickAndAttachDiaperPhoto: (rec) => pickedIds.push(rec.id),
      saveRecord: async (rec, msg, opts = {}) => {
        state.records.unshift(rec);
        if (msg || opts.toastAction) toastActions.push({ msg, action: opts.toastAction || null });
        return rec;
      },
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test_q1',
      openEditModal: () => { throw new Error('有 pickAndAttachDiaperPhoto 時應直接開 picker 而非先開編輯窗'); },
      openConfirmModal: async () => false,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    };
    modRecord.init(mockCtxQ1);
    modRecord.mount(recHost, { mode: 'diaper' });
    await new Promise((r) => setTimeout(r, 40));

    Array.from(recHost.querySelectorAll('.diaper-type-btn')).find((b) => b.textContent.includes('大便')).click();
    recHost.querySelector('form.record-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));

    const poopToast = toasts[toasts.length - 1];
    assert(Boolean(poopToast && poopToast.action && poopToast.action.label === '📷 補相'), '快記大便應發出「📷 補相」Toast');
    poopToast.action.onClick();
    assertEqual(pickedIds.length, 1, '點擊「📷 補相」應直接呼叫 pickAndAttachDiaperPhoto');

    // Quick Log: future doctor appointment emits 睇覆診日程 (re-init to reset submitGuard)
    modRecord.init(mockCtxQ1);
    modRecord.mount(recHost, { mode: 'more' });
    const docBtn = Array.from(recHost.querySelectorAll('.more-item-btn')).find((b) => b.textContent.includes('睇醫生'));
    assert(Boolean(docBtn), '更多頁應有「睇醫生」項目');
    docBtn.click();
    const tomorrowKey = Utils.shiftDateKey(Utils.toLocalDateKey(Date.now()), 1);
    const dateInp = recHost.querySelector('#more-doctor-date');
    const timeInp = recHost.querySelector('#more-doctor-time');
    assert(Boolean(dateInp && timeInp), '睇醫生表單應有日期及時間欄');
    dateInp.value = tomorrowKey;
    timeInp.value = '10:30';
    recHost.querySelector('form.more-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));
    const docToast = toastActions[toastActions.length - 1];
    assert(Boolean(docToast && docToast.action && docToast.action.label === '睇覆診日程'), '新未來覆診預約應發出「睇覆診日程」Toast');
    docToast.action.onClick();
    assertEqual(switched[switched.length - 1], 'doctor', '點擊「睇覆診日程」應切換至 doctor 分頁');
  } finally {
    modRecord.unmount();
    recHost.remove();
  }

  // 2. Charts: no ⚙️ 設定目標 button, always displays 120 ml/kg reference
  const chartHost = document.createElement('div');
  document.body.appendChild(chartHost);
  const nowMs = Date.now();
  try {
    modCharts.init({
      utils: Utils,
      getState: () => ({
        records: [
          { id: 'w1', category: 'health', weightKg: 5.0, timestamp: nowMs - 86400000, deletedAt: null },
          { id: 'f1', category: 'feed', milkType: 'formula', amountMl: 300, timestamp: nowMs - 3600000, deletedAt: null }
        ],
        timers: Utils.createDefaultTimers()
      }),
      toast: () => {},
      switchTab: () => {},
      openDynamicModal: () => {},
      closeDynamicModal: () => {}
    });
    modCharts.mount(chartHost);
    assertEqual(chartHost.textContent.includes('設定目標'), false, '圖表不應再顯示「設定目標」按鈕');
    assertEqual(chartHost.textContent.includes('今日奶量進度'), false, '圖表不應再顯示「今日奶量進度」條');
    assert(chartHost.textContent.includes('120–150 ml/kg'), '圖表應顯示 120–150 ml/kg 參考文案');
    assert(chartHost.textContent.includes('600–750 ml'), '5.0 kg × 120–150 ml/kg 應顯示 600–750 ml 參考範圍');
  } finally {
    modCharts.unmount();
    chartHost.remove();
  }
});

test('v1.5.7r-1. 全站統一改用「尿＋屎」及快記／補錄未來覆診精簡提示「📅 已預約」', async () => {
  // 1. Constants & summary formatting
  assertEqual(Utils.DIAPER_TYPES.both, '尿＋屎', 'DIAPER_TYPES.both 應為「尿＋屎」');
  const summary = Utils.formatRecordShortSummary({
    category: 'diaper',
    diaperType: 'both',
    urineColor: 'pale_yellow',
    poopColor: 'yellow'
  });
  assert(summary.includes('尿＋屎'), '記錄摘要應顯示「尿＋屎」');
  assertEqual(summary.includes('尿＋大便'), false, '記錄摘要不應再顯示「尿＋大便」');

  // 2. Quick Log diaper label & future doctor toast text
  const recHost = document.createElement('div');
  document.body.appendChild(recHost);
  const toastActions = [];
  const state = { records: [], timers: Utils.createDefaultTimers(), customTypes: [] };
  try {
    modRecord.init({
      utils: Utils,
      getState: () => state,
      toast: () => {},
      switchTab: () => {},
      saveRecord: async (rec, msg, opts = {}) => {
        state.records.unshift(rec);
        toastActions.push({ msg, action: opts.toastAction || null });
        return rec;
      },
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test_r1',
      openEditModal: () => {},
      openConfirmModal: async () => false,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    });
    modRecord.mount(recHost, { mode: 'diaper' });
    await new Promise((r) => setTimeout(r, 40));
    const bothBtn = Array.from(recHost.querySelectorAll('.diaper-type-btn')).find((b) => b.textContent.includes('尿＋屎'));
    assert(Boolean(bothBtn) && bothBtn.textContent === '💧💩 尿＋屎', '快記換片掣應顯示「💧💩 尿＋屎」');

    recHost.querySelector('[data-mode="more"]').click();
    if (!recHost.querySelector('#more-doctor-date')) {
      Array.from(recHost.querySelectorAll('.more-item-btn')).find((b) => b.textContent.includes('睇醫生')).click();
    }
    const tomorrowKey = Utils.shiftDateKey(Utils.toLocalDateKey(Date.now()), 1);
    recHost.querySelector('#more-doctor-date').value = tomorrowKey;
    recHost.querySelector('#more-doctor-time').value = '09:45';
    recHost.querySelector('form.more-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));
    const lastQuick = toastActions[toastActions.length - 1];
    assertEqual(lastQuick.msg, '📅 已預約', '快記新覆診預約 Toast 文字應精簡為「📅 已預約」');
    assert(Boolean(lastQuick.action) && lastQuick.action.label === '睇覆診日程', '快記新覆診預約應保留「睇覆診日程」按鈕');
  } finally {
    modRecord.unmount();
    recHost.remove();
  }

  // 3. Edit/Backfill modal diaper label & future doctor toast text
  const host = document.createElement('div');
  host.hidden = true;
  const make = (tag, id) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    host.appendChild(node);
    return node;
  };
  const modalEdit = make('div', 'modal-edit');
  const modalEditTitle = make('h2', 'modal-edit-title');
  const editForm = make('form', 'edit-form');
  const editId = make('input', 'edit-id');
  const editCategory = make('select', 'edit-category');
  ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((val) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val;
    editCategory.appendChild(opt);
  });
  const editTimeField = make('div', 'edit-time-field');
  const editTimeLabel = make('label', 'edit-time-label');
  const editTime = make('input', 'edit-time');
  editTime.type = 'time';
  const editDateLabel = make('label', 'edit-date-label');
  const editDateDisplay = make('span', 'edit-date-display');
  const editDate = make('input', 'edit-date');
  editDate.type = 'date';
  const editDynamicFields = make('div', 'edit-dynamic-fields');
  const editNoteLabel = make('label', 'edit-note-label');
  const editNote = make('textarea', 'edit-note');
  const editNoteTagsHost = make('div', 'edit-note-tags-host');
  const editError = make('p', 'edit-error');
  const btnCloseEdit = make('button', 'btn-close-edit');
  const btnCancelEdit = make('button', 'btn-cancel-edit');
  const btnDeleteEdit = make('button', 'btn-delete-edit');

  const mToasts = [];
  const mState = { records: [], customTypes: [] };
  document.body.appendChild(host);
  try {
    const editModal = createEditRecordModal({
      ui: {
        modalEdit, modalEditTitle, editForm, editId, editCategory,
        editTimeField, editTimeLabel, editTime, editDateLabel, editDateDisplay,
        editDate, editDynamicFields, editNoteLabel, editNote, editNoteTagsHost,
        editError, btnCloseEdit, btnCancelEdit, btnDeleteEdit
      },
      modals: { push: () => {}, close: async () => {}, openConfirm: async () => true },
      getPhoto: () => null,
      getState: () => mState,
      actions: {
        toast: (msg, action) => mToasts.push({ msg, action }),
        saveRecord: async (payload) => {
          mState.records.unshift(payload);
          return payload;
        },
        deleteRecordWithUndo: async () => {},
        switchTab: () => {}
      }
    });
    editModal.bindEditEvents();

    editModal.openEditModal({ defaultCategory: 'diaper' });
    const editBothBtn = Array.from(editDynamicFields.querySelectorAll('.diaper-type-btn')).find((b) => b.textContent.includes('尿＋屎'));
    assert(Boolean(editBothBtn) && editBothBtn.textContent === '💧💩 尿＋屎', '補錄／編輯換片掣應顯示「💧💩 尿＋屎」');

    editModal.openEditModal({ defaultCategory: 'more', defaultSubType: 'doctor' });
    editDate.value = Utils.shiftDateKey(Utils.toLocalDateKey(Date.now()), 2);
    editTime.value = '11:00';
    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    const lastModal = mToasts[mToasts.length - 1];
    assertEqual(lastModal.msg, '📅 已預約', '補錄新覆診預約 Toast 文字應精簡為「📅 已預約」');
    assert(Boolean(lastModal.action) && lastModal.action.label === '睇覆診日程', '補錄新覆診預約應保留「睇覆診日程」按鈕');
  } finally {
    host.remove();
  }
});

test('v1.5.7s-1. computeDailyMilkReference 體重 120–150 ml/kg＋按月齡動態衞生署建議，並置於圖表最底', () => {
  const nowMs = new Date(2026, 11, 30, 12, 0, 0, 0).getTime();
  const recs = [{ id: 'w1', category: 'health', weightKg: 5.0, timestamp: nowMs - 86400000, deletedAt: null }];

  // Unset birthDate
  const rUnset = Utils.computeDailyMilkReference(recs, { birthDate: '' }, nowMs);
  assertEqual(rUnset.weightLowMl, 600);
  assertEqual(rUnset.weightHighMl, 750);
  assertEqual(rUnset.dhStage, 'unknown');
  assertEqual(rUnset.hasBirthDate, false);

  // Newborn (10 days old)
  const rNewborn = Utils.computeDailyMilkReference(recs, { birthDate: '2026-12-20' }, nowMs);
  assertEqual(rNewborn.dhStage, 'newborn');
  assert(rNewborn.dhRangeText.includes('550–970'));

  // 1 month old
  const rM1 = Utils.computeDailyMilkReference(recs, { birthDate: '2026-11-15' }, nowMs);
  assertEqual(rM1.dhStage, 'm1');
  assert(rM1.dhRangeText.includes('550–970'));

  // 3 months old
  const rM3 = Utils.computeDailyMilkReference(recs, { birthDate: '2026-09-15' }, nowMs);
  assertEqual(rM3.dhStage, 'm2_5');
  assert(rM3.dhRangeText.includes('630–1,110'));

  // 8 months old
  const rM8 = Utils.computeDailyMilkReference(recs, { birthDate: '2026-04-15' }, nowMs);
  assertEqual(rM8.dhStage, 'm6_11');
  assert(rM8.dhRangeText.includes('600–800'));

  // 14 months old
  const rM14 = Utils.computeDailyMilkReference(recs, { birthDate: '2025-10-15' }, nowMs);
  assertEqual(rM14.dhStage, 'm12_plus');
  assert(rM14.dhRangeText.includes('360–480'));

  // Verify card is LAST card in modCharts milk_diaper stack
  const chartHost = document.createElement('div');
  document.body.appendChild(chartHost);
  try {
    modCharts.init({
      utils: Utils,
      getState: () => ({
        records: recs,
        timers: Utils.createDefaultTimers(),
        babyProfile: { birthDate: '2026-09-15', sex: 'boy', updatedAt: nowMs }
      }),
      toast: () => {},
      switchTab: () => {},
      openDynamicModal: () => {},
      closeDynamicModal: () => {}
    });
    modCharts.mount(chartHost);
    const cards = chartHost.querySelectorAll('.charts-stack > .chart-card');
    assert(cards.length >= 3, '奶量／換片圖表分頁應有至少 3 張卡片');
    const lastCard = cards[cards.length - 1];
    assert(lastCard.classList.contains('milk-ref-card'), '最後一張卡片必須係每日奶量參考卡');
    assert(lastCard.textContent.includes('600–750 ml'));
    assert(lastCard.textContent.includes('630–1,110 ml'));
    assertEqual(chartHost.textContent.includes('今日奶量進度'), false);
    assertEqual(chartHost.textContent.includes('設定目標'), false);
  } finally {
    modCharts.unmount();
    chartHost.remove();
  }
});

test('v1.5.7s-2. 快捷設定子頁（奶量 6 粒／標籤 20 粒）、各頁移除齒輪及泵奶拉桿雙向連動', async () => {
  const mlKey = 'bb_quick_ml_presets_v1';
  const tagKey = 'bb_quick_note_tags_v1';
  const stepKey = 'bb_pump_slider_step_v1';
  const prevMl = localStorage.getItem(mlKey);
  const prevTags = localStorage.getItem(tagKey);
  const prevStep = localStorage.getItem(stepKey);

  const recHost = document.createElement('div');
  const setHost = document.createElement('div');
  const editHost = document.createElement('div');
  editHost.hidden = true;
  document.body.appendChild(recHost);
  document.body.appendChild(setHost);
  document.body.appendChild(editHost);

  try {
    localStorage.removeItem(mlKey);
    localStorage.removeItem(tagKey);
    localStorage.removeItem(stepKey);

    // 1. Quick Log: no .qnote-edit-btn / no .qml-gear-btn, quick ml & tags still work
    modRecord.init({
      utils: Utils,
      getState: () => ({ records: [], timers: Utils.createDefaultTimers(), customTypes: [] }),
      toast: () => {},
      switchTab: () => {},
      saveRecord: async (rec) => rec,
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test_s2',
      openEditModal: () => {},
      openConfirmModal: async () => false,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    });
    modRecord.mount(recHost, { mode: 'feed' });
    assertEqual(Boolean(recHost.querySelector('.qml-gear-btn')), false, '食奶快記不應再顯示「⚙️ 自訂常用奶量」齒輪');
    const toggleBtn = recHost.querySelector('.note-toggle-btn');
    if (toggleBtn) toggleBtn.click();
    assertEqual(Boolean(recHost.querySelector('.qnote-edit-btn')), false, '食奶快記備註不應再顯示「⚙️ 自訂」齒輪');
    assert(recHost.querySelectorAll('.quick-tag-btn').length >= 1, '食奶快捷標籤仍應正常顯示');
    const collapseBtn = recHost.querySelector('.note-collapse-btn');
    if (collapseBtn) collapseBtn.click();

    // 2. Quick Log Pump: slider default step=5, dragging updates input, typing >250 expands max to 500, step live-syncs
    modRecord.mount(recHost, { mode: 'more' });
    await new Promise((r) => setTimeout(r, 40));
    const pumpBtn = Array.from(recHost.querySelectorAll('.more-item-btn')).find((b) => b.textContent.includes('泵奶'));
    if (!recHost.querySelector('#more-pump-left')) pumpBtn.click();
    const leftInput = recHost.querySelector('#more-pump-left');
    const leftSlider = recHost.querySelector('.pump-range-slider');
    assert(Boolean(leftInput && leftSlider), '快記泵奶應顯示拉桿與數字輸入框');
    assertEqual(leftSlider.step, '5', '泵奶拉桿預設每格應為 5 ml');
    leftSlider.value = '85';
    leftSlider.dispatchEvent(new Event('input', { bubbles: true }));
    assertEqual(leftInput.value, '85', '拉動拉桿應即時更新泵奶 ml 輸入框');
    leftInput.value = '320';
    leftInput.dispatchEvent(new Event('input', { bubbles: true }));
    assertEqual(leftSlider.max, '500', '手動輸入超過 250 ml 應自動擴展拉桿上限至 500');
    assertEqual(leftSlider.value, '320');
    Utils.savePumpSliderStep(10);
    assertEqual(leftSlider.step, '10', '更新步進值應即時同步拉桿 step');

    // 3. Edit Modal: no gear buttons, pump slider syncs
    const make = (tag, id) => {
      const node = document.createElement(tag);
      if (id) node.id = id;
      editHost.appendChild(node);
      return node;
    };
    const modalEdit = make('div', 'modal-edit');
    const modalEditTitle = make('h2', 'modal-edit-title');
    const editForm = make('form', 'edit-form');
    const editId = make('input', 'edit-id');
    const editCategory = make('select', 'edit-category');
    ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((val) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val;
      editCategory.appendChild(opt);
    });
    const editTimeField = make('div', 'edit-time-field');
    const editTimeLabel = make('label', 'edit-time-label');
    const editTime = make('input', 'edit-time');
    editTime.type = 'time';
    const editDateLabel = make('label', 'edit-date-label');
    const editDateDisplay = make('span', 'edit-date-display');
    const editDate = make('input', 'edit-date');
    editDate.type = 'date';
    const editDynamicFields = make('div', 'edit-dynamic-fields');
    const editNoteLabel = make('label', 'edit-note-label');
    const editNote = make('textarea', 'edit-note');
    const editNoteTagsHost = make('div', 'edit-note-tags-host');
    const editError = make('p', 'edit-error');
    const btnCloseEdit = make('button', 'btn-close-edit');
    const btnCancelEdit = make('button', 'btn-cancel-edit');
    const btnDeleteEdit = make('button', 'btn-delete-edit');

    const editModal = createEditRecordModal({
      ui: {
        modalEdit, modalEditTitle, editForm, editId, editCategory,
        editTimeField, editTimeLabel, editTime, editDateLabel, editDateDisplay,
        editDate, editDynamicFields, editNoteLabel, editNote, editNoteTagsHost,
        editError, btnCloseEdit, btnCancelEdit, btnDeleteEdit
      },
      modals: { push: () => {}, close: async () => {}, openConfirm: async () => false },
      getPhoto: () => null,
      getState: () => ({ records: [], customTypes: [] }),
      actions: { toast: () => {}, saveRecord: async (p) => p, deleteRecordWithUndo: async () => {}, switchTab: () => {} }
    });
    editModal.bindEditEvents();
    editModal.openEditModal({ defaultCategory: 'feed' });
    assertEqual(Boolean(editHost.querySelector('.qml-gear-btn')), false, '補錄食奶不應再顯示齒輪掣');
    assertEqual(Boolean(editHost.querySelector('.qnote-edit-btn')), false, '補錄備註不應再顯示齒輪掣');
    editModal.openEditModal({ defaultCategory: 'more', defaultSubType: 'pump' });
    const editSlider = editHost.querySelector('.pump-range-slider');
    assert(Boolean(editSlider), '補錄泵奶應顯示拉桿');
    assertEqual(editSlider.step, '10', '補錄泵奶拉桿應共用最新步進值 10');

    // 4. Quick Settings subpage enforces max 6 quick ml presets, max 20 tags, and updates pump step
    const sToasts = [];
    modQuickSettings.init({
      utils: Utils,
      getState: () => ({ customTypes: [] }),
      switchTab: () => {},
      toast: (msg) => sToasts.push(msg)
    });
    modQuickSettings.mount(setHost);

    // Default already has 6 ML presets -> adding a 7th must be rejected
    const mlInp = setHost.querySelector('#qset-ml-input');
    mlInp.value = '210';
    mlInp.dispatchEvent(new Event('input', { bubbles: true }));
    mlInp.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    assertEqual(Utils.getQuickMlPresets().length, 6, '常用奶量最多只可設 6 粒');
    assert(sToasts[sToasts.length - 1].includes('最多'), '超過 6 粒應顯示上限提示');

    // Pump step pill updates shared value
    setHost.querySelector('.pump-step-pill[data-pump-step="1"]').click();
    assertEqual(Utils.getPumpSliderStep(), 1);

    // Adding tags stops at 20 per category
    const baseTags = Utils.getQuickNoteTags('feed');
    const fill = baseTags.slice();
    let idx = 1;
    while (fill.length < 20) {
      fill.push('標籤' + idx);
      idx += 1;
    }
    Utils.saveQuickNoteTags('feed', fill);
    modQuickSettings.onDataChange();
    const tagInp = setHost.querySelector('#qset-tag-input');
    tagInp.value = '第二十一粒';
    tagInp.dispatchEvent(new Event('input', { bubbles: true }));
    tagInp.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    assertEqual(Utils.getQuickNoteTags('feed').length, 20, '每個分類快捷備註最多只可設 20 粒');
  } finally {
    modRecord.unmount();
    modQuickSettings.unmount();
    recHost.remove();
    setHost.remove();
    editHost.remove();
    if (prevMl === null) localStorage.removeItem(mlKey);
    else localStorage.setItem(mlKey, prevMl);
    if (prevTags === null) localStorage.removeItem(tagKey);
    else localStorage.setItem(tagKey, prevTags);
    if (prevStep === null) localStorage.removeItem(stepKey);
    else localStorage.setItem(stepKey, prevStep);
  }
});

test('v1.5.7t-1. 成長檔案補齊加固、里程碑及打針快捷備註掣', async () => {
  const tagKey = 'bb_quick_note_tags_v1';
  const prevTags = localStorage.getItem(tagKey);
  const host = document.createElement('div');
  document.body.appendChild(host);
  let capturedModal = null;

  try {
    localStorage.removeItem(tagKey);
    modGrowth.init({
      utils: Utils,
      getState: () => ({ growth: [] }),
      toast: () => {},
      switchTab: () => {},
      saveGrowthItem: async (item) => item,
      openConfirmModal: async () => false,
      openDynamicModal: (opts) => { capturedModal = opts; return true; },
      closeDynamicModal: () => { capturedModal = null; }
    });

    // 1. Solid tab shows more:solid quick note chips
    modGrowth.mount(host, { subTab: 'solid' });
    const solidTagBtn = Array.from(host.querySelectorAll('.quick-tag-btn'))
      .find((b) => b.textContent === '食晒');
    assert(Boolean(solidTagBtn), '加固試食應顯示「食晒」快捷備註掣');
    solidTagBtn.click();
    assertEqual(host.querySelector('#solid-note-input').value, '食晒', '點按加固快捷備註應填入 #solid-note-input');

    // 2. Milestone tab shows more:milestone quick note chips when expanded
    modGrowth.mount(host, { subTab: 'milestone' });
    const dateBtn = Array.from(host.querySelectorAll('.btn-row-action'))
      .find((b) => b.textContent === '日期');
    assert(Boolean(dateBtn), '發展里程碑應有「日期」展開掣');
    dateBtn.click();
    const msTagBtn = Array.from(host.querySelectorAll('.quick-tag-btn'))
      .find((b) => b.textContent === '首次做到');
    assert(Boolean(msTagBtn), '發展里程碑備註應顯示「首次做到」快捷掣');
    msTagBtn.click();
    assertEqual(host.querySelector('#milestone-note-input').value, '首次做到', '點按里程碑快捷備註應填入備註欄');

    // 3. Vaccine detail modal shows more:vaccine quick note chips
    modGrowth.mount(host, { subTab: 'vaccine' });
    const vacDetailBtn = Array.from(host.querySelectorAll('.btn-row-action'))
      .find((b) => b.textContent === '詳情');
    assert(Boolean(vacDetailBtn), '疫苗列應有「詳情」按鈕');
    vacDetailBtn.click();
    assert(Boolean(capturedModal && capturedModal.content), '點按疫苗詳情應開啟動態彈窗');
    const vacTagBtn = Array.from(capturedModal.content.querySelectorAll('.quick-tag-btn'))
      .find((b) => b.textContent === '左大脾');
    assert(Boolean(vacTagBtn), '疫苗詳情備註應顯示「左大脾」快捷掣');
    vacTagBtn.click();
    assertEqual(capturedModal.content.querySelector('#vac-modal-note').value, '左大脾', '點按疫苗快捷備註應填入 #vac-modal-note');
  } finally {
    modGrowth.unmount();
    host.remove();
    if (prevTags === null) localStorage.removeItem(tagKey);
    else localStorage.setItem(tagKey, prevTags);
  }
});

test('v1.5.7t-2. 日常護理／沖涼／出牙可自訂多選項目＋零重複特別備註，並清理泵奶冗餘標籤', async () => {
  const tagKey = 'bb_quick_note_tags_v1';
  const prevTags = localStorage.getItem(tagKey);
  const recHost = document.createElement('div');
  const setHost = document.createElement('div');
  const editHost = document.createElement('div');
  editHost.hidden = true;
  document.body.appendChild(recHost);
  document.body.appendChild(setHost);
  document.body.appendChild(editHost);

  const savedRecs = [];

  try {
    localStorage.removeItem(tagKey);

    // 1. Verify zero overlap between :detail items and special note tags
    ['care', 'bath', 'tooth'].forEach((subId) => {
      const items = Utils.DEFAULT_QUICK_NOTE_TAGS['more:' + subId + ':detail'];
      const notes = Utils.DEFAULT_QUICK_NOTE_TAGS['more:' + subId];
      assert(Array.isArray(items) && items.length > 0, subId + ' 應有預設可多選項目');
      const overlap = items.filter((x) => notes.includes(x));
      assertEqual(overlap.length, 0, subId + ' 項目與備註不應重複：' + overlap.join(','));
    });

    // 2. Verify pump note defaults drop redundant 雙邊/左邊/右邊
    const pumpNotes = Utils.DEFAULT_QUICK_NOTE_TAGS['more:pump'];
    assertEqual(pumpNotes.includes('雙邊'), false, '泵奶備註不應重複「雙邊」');
    assertEqual(pumpNotes.includes('左邊'), false, '泵奶備註不應重複「左邊」');
    assertEqual(pumpNotes.includes('右邊'), false, '泵奶備註不應重複「右邊」');

    // 3. Quick Log: bath & tooth multi-select items join with 、 into detailText, special note into note
    modRecord.init({
      utils: Utils,
      getState: () => ({ records: [], timers: Utils.createDefaultTimers(), customTypes: [] }),
      toast: () => {},
      switchTab: () => {},
      saveRecord: async (rec) => { savedRecs.push(rec); return rec; },
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test_t2',
      openEditModal: () => {},
      openConfirmModal: async () => false,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    });
    modRecord.mount(recHost, { mode: 'more' });
    await new Promise((r) => setTimeout(r, 40));

    Array.from(recHost.querySelectorAll('.more-item-btn')).find((b) => b.textContent.includes('沖涼')).click();
    const getBathChip = (lbl) => Array.from(recHost.querySelectorAll('.preset-chip')).find((b) => b.textContent === lbl);
    assert(Boolean(getBathChip('溫水') && getBathChip('剪指甲')), '沖涼應顯示「溫水」同「剪指甲」多選項目掣');
    getBathChip('溫水').click();
    getBathChip('剪指甲').click();
    assertEqual(getBathChip('溫水').getAttribute('aria-pressed'), 'true');
    assertEqual(getBathChip('剪指甲').getAttribute('aria-pressed'), 'true');
    const bathNoteTag = Array.from(recHost.querySelectorAll('.quick-tag-btn')).find((b) => b.textContent === '好開心玩水');
    assert(Boolean(bathNoteTag), '沖涼備註應顯示特別情況標籤');
    bathNoteTag.click();
    recHost.querySelector('form.more-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    const savedBath = savedRecs[savedRecs.length - 1];
    assertEqual(savedBath.detailText, '溫水、剪指甲', '沖涼多選項目應以「、」寫入 detailText');
    assertEqual(savedBath.note, '好開心玩水', '沖涼特別備註應寫入 note');

    // Tooth multi-select
    modRecord.init({
      utils: Utils,
      getState: () => ({ records: [], timers: Utils.createDefaultTimers(), customTypes: [] }),
      toast: () => {},
      switchTab: () => {},
      saveRecord: async (rec) => { savedRecs.push(rec); return rec; },
      updateTimers: async () => {},
      fastSyncBeforeSave: async () => {},
      findCompletedSessionRecord: () => null,
      buildSessionRecordId: () => 'sess_test_t2b',
      openEditModal: () => {},
      openConfirmModal: async () => false,
      openDynamicModal: () => false,
      closeDynamicModal: () => {},
      hasOpenModals: () => true
    });
    modRecord.mount(recHost, { mode: 'more' });
    await new Promise((r) => setTimeout(r, 40));
    const toothBtn = Array.from(recHost.querySelectorAll('.more-item-btn')).find((b) => b.textContent.includes('出牙'));
    if (!recHost.querySelector('[aria-label="出牙快捷項目"]')) toothBtn.click();
    const lowerChip = Array.from(recHost.querySelectorAll('.preset-chip')).find((b) => b.textContent === '下門牙');
    const dotChip = Array.from(recHost.querySelectorAll('.preset-chip')).find((b) => b.textContent === '冒白點');
    assert(Boolean(lowerChip && dotChip), '出牙應顯示「下門牙」同「冒白點」多選項目掣');
    lowerChip.click();
    dotChip.click();
    recHost.querySelector('form.more-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    assertEqual(savedRecs[savedRecs.length - 1].detailText, '下門牙、冒白點');

    // 4. Quick Settings adds/removes customizable item in more:bath:detail & live-updates Quick Log
    modQuickSettings.init({
      utils: Utils,
      getState: () => ({ customTypes: [] }),
      switchTab: () => {},
      toast: () => {}
    });
    modQuickSettings.mount(setHost);
    const bathDetailCatBtn = setHost.querySelector('.qset-cat-btn[data-qcat="more:bath:detail"]');
    assert(Boolean(bathDetailCatBtn), '快捷設定應有「沖涼項目」分類');
    bathDetailCatBtn.click();
    const tagInp = setHost.querySelector('#qset-tag-input');
    tagInp.value = '浸草藥';
    tagInp.dispatchEvent(new Event('input', { bubbles: true }));
    tagInp.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    assert(Utils.getQuickNoteTags('more:bath:detail').includes('浸草藥'), '新增自訂沖涼項目應即時儲存');

    const bathBtnAgain = Array.from(recHost.querySelectorAll('.more-item-btn')).find((b) => b.textContent.includes('沖涼'));
    bathBtnAgain.click();
    assert(Boolean(Array.from(recHost.querySelectorAll('.preset-chip')).find((b) => b.textContent === '浸草藥')), '快記沖涼應即時顯示新加入項目');

    // 5. Edit modal preserves legacy bath detailText and syncs multi-select chip pressed state
    const make = (tag, id) => {
      const node = document.createElement(tag);
      if (id) node.id = id;
      editHost.appendChild(node);
      return node;
    };
    const editModal = createEditRecordModal({
      ui: {
        modalEdit: make('div', 'modal-edit'),
        modalEditTitle: make('h2', 'modal-edit-title'),
        editForm: make('form', 'edit-form'),
        editId: make('input', 'edit-id'),
        editCategory: (() => {
          const s = make('select', 'edit-category');
          ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((val) => {
            const o = document.createElement('option');
            o.value = val;
            o.textContent = val;
            s.appendChild(o);
          });
          return s;
        })(),
        editTimeField: make('div', 'edit-time-field'),
        editTimeLabel: make('label', 'edit-time-label'),
        editTime: (() => { const i = make('input', 'edit-time'); i.type = 'time'; return i; })(),
        editDateLabel: make('label', 'edit-date-label'),
        editDateDisplay: make('span', 'edit-date-display'),
        editDate: (() => { const i = make('input', 'edit-date'); i.type = 'date'; return i; })(),
        editDynamicFields: make('div', 'edit-dynamic-fields'),
        editNoteLabel: make('label', 'edit-note-label'),
        editNote: make('textarea', 'edit-note'),
        editNoteTagsHost: make('div', 'edit-note-tags-host'),
        editError: make('p', 'edit-error'),
        btnCloseEdit: make('button', 'btn-close-edit'),
        btnCancelEdit: make('button', 'btn-cancel-edit'),
        btnDeleteEdit: make('button', 'btn-delete-edit')
      },
      modals: { push: () => {}, close: async () => {}, openConfirm: async () => false },
      getPhoto: () => null,
      getState: () => ({ records: [], customTypes: [] }),
      actions: { toast: () => {}, saveRecord: async (p) => p, deleteRecordWithUndo: async () => {}, switchTab: () => {} }
    });
    editModal.bindEditEvents();
    editModal.openEditModal({
      record: {
        id: 'legacy_bath_1',
        category: 'more',
        subType: 'bath',
        subLabel: '沖涼',
        subEmoji: '🛁',
        detailText: '溫水、自訂舊紀錄',
        note: '',
        timestamp: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deletedAt: null
      }
    });
    assertEqual(editHost.querySelector('#edit-more-detail').value, '溫水、自訂舊紀錄', '編輯舊沖涼記錄必須保留原有 detailText');
    const editWarmChip = Array.from(editHost.querySelectorAll('.preset-chip')).find((b) => b.textContent === '溫水');
    assertEqual(editWarmChip.getAttribute('aria-pressed'), 'true', '編輯彈窗多選晶片應與原有 detailText 同步亮起');
  } finally {
    modRecord.unmount();
    modQuickSettings.unmount();
    recHost.remove();
    setHost.remove();
    editHost.remove();
    if (prevTags === null) localStorage.removeItem(tagKey);
    else localStorage.setItem(tagKey, prevTags);
  }
});

test('v1.5.7t-3. setupServiceWorkerUpdates 支援 updateViaCache:none、防首次安裝誤重整、冷卻及更新 Toast', async () => {
  const makeFakeStorage = () => {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); }
    };
  };
  const makeMockSw = (initialController) => {
    const listeners = new Map();
    const posted = [];
    const registerCalls = [];
    let updateCalls = 0;
    const waitingWorker = { postMessage: (m) => posted.push(m) };
    const reg = {
      waiting: null,
      installing: null,
      update: async () => { updateCalls += 1; },
      addEventListener: () => {}
    };
    return {
      sw: {
        controller: initialController,
        register: async (url, opts) => {
          registerCalls.push({ url, opts });
          return reg;
        },
        addEventListener: (ev, fn) => {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
        },
        removeEventListener: (ev, fn) => {
          const arr = listeners.get(ev) || [];
          listeners.set(ev, arr.filter((x) => x !== fn));
        }
      },
      reg,
      waitingWorker,
      posted,
      registerCalls,
      getUpdateCalls: () => updateCalls,
      emit: (ev) => {
        (listeners.get(ev) || []).forEach((fn) => fn());
      }
    };
  };

  // 1. First install (controller === null) must NOT reload or toast on controllerchange
  const first = makeMockSw(null);
  let firstReloads = 0;
  const firstToasts = [];
  const doc1 = new EventTarget();
  const h1 = setupServiceWorkerUpdates({
    swContainer: first.sw,
    toast: (m, a) => firstToasts.push({ m, a }),
    canAutoReload: () => true,
    reloadPage: () => { firstReloads += 1; },
    storage: makeFakeStorage(),
    doc: doc1
  });
  await new Promise((r) => setTimeout(r, 10));
  assertEqual(first.registerCalls[0].url, './sw.js');
  assertEqual(first.registerCalls[0].opts.updateViaCache, 'none', '必須使用 updateViaCache: none 註冊');
  assertEqual(first.getUpdateCalls(), 1, '啟動時應主動呼叫 reg.update()');
  first.emit('controllerchange');
  assertEqual(firstReloads, 0, '首次安裝不應自動重新整理');
  assertEqual(firstToasts.length, 0, '首次安裝不應彈更新 Toast');
  h1.dispose();

  // 2. Upgrade (controller !== null): auto-reloads once, respects cooldown, shows toast when busy
  const upg = makeMockSw({ state: 'activated' });
  upg.reg.waiting = upg.waitingWorker;
  let reloads = 0;
  const toasts = [];
  let curNow = 100000;
  let allowAuto = true;
  const store = makeFakeStorage();
  const h2 = setupServiceWorkerUpdates({
    swContainer: upg.sw,
    toast: (m, a) => toasts.push({ m, a }),
    canAutoReload: () => allowAuto,
    reloadPage: () => { reloads += 1; },
    storage: store,
    doc: new EventTarget(),
    now: () => curNow,
    reloadCooldownMs: 15000
  });
  await new Promise((r) => setTimeout(r, 10));
  assert(upg.posted.some((m) => m && m.type === 'SKIP_WAITING'), '應向 waiting worker 發送 SKIP_WAITING');
  upg.emit('controllerchange');
  assertEqual(reloads, 1, '空閒升級應自動重整 1 次');

  // Second controllerchange inside cooldown -> must NOT auto-reload, show Toast instead
  curNow += 3000;
  const h3 = setupServiceWorkerUpdates({
    swContainer: upg.sw,
    toast: (m, a) => toasts.push({ m, a }),
    canAutoReload: () => true,
    reloadPage: () => { reloads += 1; },
    storage: store,
    doc: new EventTarget(),
    now: () => curNow,
    reloadCooldownMs: 15000
  });
  await new Promise((r) => setTimeout(r, 10));
  upg.emit('controllerchange');
  assertEqual(reloads, 1, '冷卻期內不應重複自動重整');
  const lastToast = toasts[toasts.length - 1];
  assert(Boolean(lastToast && lastToast.m.includes('新版本') && lastToast.a.label === '按此更新'), '冷卻期或忙碌時應彈「按此更新」Toast');
  lastToast.a.onClick();
  assertEqual(reloads, 2, '點擊「按此更新」應立即重整頁面');
  h3.dispose();

  // Busy user (canAutoReload === false)
  allowAuto = false;
  curNow += 30000;
  upg.emit('controllerchange');
  assertEqual(reloads, 2, '用戶填表／忙碌時不應強制自動重整');
  h2.dispose();
});

test('v1.5.8-1. 2 層權限：DEFAULT_ROLE_CONFIG 預設休眠、五條件齊備才限制家人、管理員全開', () => {
  assertEqual(Utils.DEFAULT_ROLE_CONFIG.enabled, false, '總開關預設必須關閉');
  const normNull = Utils.normalizeRoleConfig(null);
  assertEqual(normNull.enabled, false);
  assertEqual(normNull.lockSync, true);
  assertEqual(normNull.hideQuickSettings, true);
  assertEqual(normNull.diaperReadOnly, true);
  assertEqual(normNull.hideNewbornTodo, true);
  assertEqual(normNull.updatedAt, 0);

  const merged = Utils.mergeRoleConfig(
    { enabled: false, updatedAt: 100 },
    { enabled: true, lockSync: true, hideQuickSettings: false, diaperReadOnly: true, hideNewbornTodo: true, updatedAt: 200 }
  );
  assertEqual(merged.enabled, true);
  assertEqual(merged.hideQuickSettings, false);

  const openBase = {
    roleConfig: { enabled: true, lockSync: true, hideQuickSettings: true, diaperReadOnly: true, hideNewbornTodo: true, updatedAt: 500 },
    isAdmin: false,
    syncConfigured: true,
    serverSupportsRoles: true,
    adminConfigured: true
  };

  // Missing any single prerequisite -> stays completely open
  assertEqual(Utils.computeEffectivePermissions({ ...openBase, syncConfigured: false }).role, 'open');
  assertEqual(Utils.computeEffectivePermissions({ ...openBase, serverSupportsRoles: false }).role, 'open');
  assertEqual(Utils.computeEffectivePermissions({ ...openBase, adminConfigured: false }).role, 'open');
  assertEqual(Utils.computeEffectivePermissions({ ...openBase, roleConfig: { ...openBase.roleConfig, enabled: false } }).role, 'open');

  // Admin always has unrestricted access
  const adminPerms = Utils.computeEffectivePermissions({ ...openBase, isAdmin: true });
  assertEqual(adminPerms.role, 'admin');
  assertEqual(adminPerms.restrictionsActive, false);
  assertEqual(adminPerms.lockSync, false);
  assertEqual(adminPerms.hideQuickSettings, false);
  assertEqual(adminPerms.diaperReadOnly, false);
  assertEqual(adminPerms.hideNewbornTodo, false);

  // Family with all 5 conditions active -> restrictions enforced, canShare stays true
  const famPerms = Utils.computeEffectivePermissions(openBase);
  assertEqual(famPerms.role, 'family');
  assertEqual(famPerms.restrictionsActive, true);
  assertEqual(famPerms.lockSync, true);
  assertEqual(famPerms.hideQuickSettings, true);
  assertEqual(famPerms.diaperReadOnly, true);
  assertEqual(famPerms.hideNewbornTodo, true);
  assertEqual(famPerms.canShare, true);

  // Equal-timestamp recovery for admin unlocking after family mode scrubbed todos
  const recovered = Utils.mergeBagChecklist(
    { updatedAt: 500, newbornTodos: [], newbornTodosInitialized: true },
    { updatedAt: 500, newbornTodos: [{ id: 'nb_1', title: '出世紙', note: '預約', checked: true }], newbornTodosInitialized: true }
  );
  assertEqual(recovered.newbornTodos.length, 1, '相同 updatedAt 時應保留含 newbornTodos 嘅較完整清單');
  assertEqual(recovered.newbornTodos[0].title, '出世紙');
});

test('v1.5.8-2. quickSettings 雲端同步與備份還原：套用遠端時唔反向派發 dirty event', () => {
  const keys = [
    'bb_quick_ml_presets_v1',
    'bb_pump_slider_step_v1',
    'bb_quick_note_tags_v1',
    'bb_quick_settings_updated_v1'
  ];
  const prev = {};
  keys.forEach((k) => { prev[k] = localStorage.getItem(k); });

  let dirtyEvents = 0;
  const onDirty = () => { dirtyEvents += 1; };
  window.addEventListener(Utils.QUICK_SETTINGS_DIRTY_EVENT, onDirty);

  try {
    keys.forEach((k) => localStorage.removeItem(k));
    const remoteQs = Utils.normalizeQuickSettings({
      mlPresets: [60, 90, 120, 150],
      pumpStep: 10,
      noteTags: { feed: ['飲清光', '掃風順'], 'more:med:detail': ['D3', '鈣水'] },
      updatedAt: 50000
    });

    // Applying remote snapshot must NOT fire QUICK_SETTINGS_DIRTY_EVENT
    Utils.applyQuickSettingsToLocal(remoteQs);
    assertEqual(dirtyEvents, 0, '套用遠端 quickSettings 唔應反向觸發同步 dirty event');

    const localSnap = Utils.readLocalQuickSettingsSnapshot();
    assertEqual(localSnap.mlPresets.join(','), '60,90,120,150');
    assertEqual(localSnap.pumpStep, 10);
    assertEqual(localSnap.noteTags.feed.join(','), '飲清光,掃風順');
    assertEqual(localSnap.updatedAt, 50000);

    // Local mutation MUST fire dirty event
    Utils.savePumpSliderStep(5);
    assertEqual(dirtyEvents, 1, '本地修改快捷設定應派發 dirty event');

    // mergeQuickSettings picks newer timestamp
    const merged = Utils.mergeQuickSettings(
      { mlPresets: [30, 60], pumpStep: 5, noteTags: {}, updatedAt: 1000 },
      remoteQs
    );
    assertEqual(merged.pumpStep, 10);
    assertEqual(merged.updatedAt, 50000);

    // Backup payload & merge roundtrip includes quickSettings
    const payload = Utils.buildFullBackupPayload({
      records: [],
      growth: [],
      quickSettings: remoteQs,
      deviceName: '測試機'
    });
    assertEqual(payload.state.quickSettings.pumpStep, 10);
    const parsed = Utils.parseAndMergeBackupSnapshot(
      { records: [], growth: [], quickSettings: { mlPresets: null, pumpStep: 5, noteTags: {}, updatedAt: 100 } },
      JSON.stringify(payload),
      Date.now()
    );
    assertEqual(parsed.valid, true);
    assertEqual(parsed.quickSettings.mlPresets.join(','), '60,90,120,150');
    assertEqual(parsed.quickSettings.pumpStep, 10);
    assertEqual(parsed.quickSettings.updatedAt, 50000);
  } finally {
    window.removeEventListener(Utils.QUICK_SETTINGS_DIRTY_EVENT, onDirty);
    keys.forEach((k) => {
      if (prev[k] === null) localStorage.removeItem(k);
      else localStorage.setItem(k, prev[k]);
    });
  }
});

test('v1.5.8-3. 家人模式 UI 隔離：更多頁、待辦頁、尿片唯讀（格價＋存貨倉）及快記更多面板', async () => {
  const famPerms = Utils.computeEffectivePermissions({
    roleConfig: { enabled: true, lockSync: true, hideQuickSettings: true, diaperReadOnly: true, hideNewbornTodo: true, updatedAt: 1000 },
    isAdmin: false,
    syncConfigured: true,
    serverSupportsRoles: true,
    adminConfigured: true
  });
  let currentPerms = famPerms;
  let todoWriteCalls = 0;
  let diaperWriteCalls = 0;

  const baseNow = Date.now();
  const sampleTracker = {
    version: 1,
    autoDeduct: true,
    activeStockId: 'ds_ro_1',
    updatedAt: baseNow,
    prices: [{
      id: 'dp_ro_1',
      brand: 'Merries 花王',
      series: '',
      size: 'M',
      diaperKind: 'tape',
      totalPrice: 200,
      piecesPerPack: 50,
      packCount: 1,
      totalPieces: 50,
      unitPrice: 4,
      sourceName: 'HKTVmall',
      sourceUrl: 'https://www.hktvmall.com/',
      promoNote: '',
      recordedDate: Utils.toLocalDateKey(baseNow),
      updatedAt: baseNow,
      deletedAt: null
    }],
    stocks: [{
      id: 'ds_ro_1',
      brand: 'Merries 花王',
      series: '',
      size: 'M',
      diaperKind: 'tape',
      piecesPerPack: 50,
      basePieces: 50,
      baseAnchorMs: baseNow,
      lowStockDays: 5,
      updatedAt: baseNow,
      deletedAt: null
    }]
  };

  const mockCtx = {
    utils: Utils,
    db: {},
    whitenoise: { getEngineState: () => ({ isPlaying: false }) },
    getPermissions: () => currentPerms,
    getState: () => ({
      records: [],
      customTypes: [],
      timers: Utils.createDefaultTimers(),
      bagChecklist: Utils.normalizeBagChecklist(null),
      diaperTracker: sampleTracker
    }),
    switchTab: () => {},
    toast: () => {},
    openEditModal: () => {},
    openCustomManagerModal: () => {},
    openConfirmModal: async () => false,
    openDynamicModal: () => true,
    closeDynamicModal: () => {},
    hasOpenModals: () => false,
    saveRecord: async () => {},
    updateTimers: async () => {},
    updateBagChecklist: async () => { todoWriteCalls += 1; },
    updateDiaperTracker: async () => { diaperWriteCalls += 1; },
    fastSyncBeforeSave: async () => ({ ok: false, skipped: true }),
    buildSessionRecordId,
    findCompletedSessionRecord
  };

  const host = document.createElement('div');
  document.body.appendChild(host);

  try {
    // 1. mod-more: hides todo & quick-settings, marks diaper card read-only
    modMore.init(mockCtx);
    modMore.mount(host);
    assert(!host.textContent.includes('新生兒待辦清單'), '家人模式應隱藏新生兒待辦卡');
    assert(!host.textContent.includes('快捷備註與常用設定'), '家人模式應隱藏快捷設定卡');
    assert(host.textContent.includes('👁 唯讀'), '家人模式尿片卡應顯示唯讀標記');
    modMore.unmount();

    // 2. mod-newborn-todo: shows locked panel
    modNewbornTodo.init(mockCtx);
    modNewbornTodo.mount(host);
    assert(host.textContent.includes('僅限管理員查閱'), '直接進入新生兒待辦應顯示鎖定提示');
    assertEqual(host.querySelectorAll('.growth-check-btn').length, 0, '鎖定時不可渲染待辦清單打剔掣');
    assertEqual(todoWriteCalls, 0);
    modNewbornTodo.unmount();

    // 3. mod-diaper: price tab read-only keeps external link, hides OCR/form/buy/edit/delete
    await modDiaper.init(mockCtx);
    modDiaper.mount(host);
    assert(Boolean(host.querySelector('.dp-readonly-banner')), '格價頁應顯示唯讀橫幅');
    assert(!host.querySelector('#dp-form-brand'), '唯讀模式應隱藏新增格價表單');
    assert(Boolean(host.querySelector('a.dp-link-btn')), '唯讀模式應保留網店連結');
    const priceBtnTexts = Array.from(host.querySelectorAll('button')).map((b) => b.textContent);
    assert(!priceBtnTexts.some((t) => t.includes('按此價加存貨')), '唯讀模式應隱藏買入加存貨掣');
    assert(!priceBtnTexts.includes('編輯') && !priceBtnTexts.includes('刪除'), '唯讀模式應隱藏編輯／刪除掣');

    // Switch to stock tab -> hides auto-deduct toggle, +/- buttons, edit/delete, manual add form
    const stockTab = Array.from(host.querySelectorAll('[role="tab"]')).find((b) => b.textContent.includes('存貨倉'));
    stockTab.click();
    assert(!host.querySelector('.dp-stock-quick-btns'), '唯讀模式存貨倉應隱藏 +1/-1 調整掣');
    assert(!host.querySelector('.dp-add-stock-details'), '唯讀模式存貨倉應隱藏手動新增表單');
    assert(!host.querySelector('.dp-autodeduct-row button'), '唯讀模式應將自動扣數切換掣改為靜態標籤');
    assertEqual(diaperWriteCalls, 0);
    modDiaper.unmount();

    // 4. mod-record more sub-panel: hides ⚙ 管理自定義
    modRecord.init(mockCtx);
    modRecord.mount(host, { mode: 'more' });
    const recBtnTexts = Array.from(host.querySelectorAll('button')).map((b) => b.textContent);
    assert(!recBtnTexts.some((t) => t.includes('管理自定義')), '家人模式快記更多頁應隱藏「⚙ 管理自定義」');
    modRecord.unmount();

    // Switch back to open/admin -> cards & button reappear
    currentPerms = Utils.computeEffectivePermissions();
    modMore.init(mockCtx);
    modMore.mount(host);
    assert(host.textContent.includes('新生兒待辦清單'), '管理員／開放模式應顯示新生兒待辦卡');
    assert(host.textContent.includes('快捷備註與常用設定'), '管理員／開放模式應顯示快捷設定卡');
    modMore.unmount();
  } finally {
    modMore.unmount();
    modNewbornTodo.unmount();
    modDiaper.unmount();
    modRecord.unmount();
    host.remove();
  }
});

test('v1.5.8-4. shell-modals：鎖定同步開解鎖彈窗、驗證解鎖並切換至管理面板，以及分享窗隱藏雲端／備份', async () => {
  const host = document.createElement('div');
  host.hidden = true;
  const make = (tag, id) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    host.appendChild(node);
    return node;
  };
  const modalSync = make('div', 'modal-sync');
  modalSync.hidden = true;
  const btnCloseSync = make('button', 'btn-close-sync');
  const syncStatusBox = make('div', 'sync-status-box');
  const storageReportBox = make('div', 'storage-report-box');
  const syncRoleSection = make('div', 'sync-role-section');
  const roleStatusBox = make('div', 'role-status-box');
  const roleAdminUnlockBox = make('div', 'role-admin-unlock-box');
  const inputAdminPassword = make('input', 'input-admin-password');
  const btnVerifyAdmin = make('button', 'btn-verify-admin');
  const roleControlsBox = make('div', 'role-controls-box');
  const chkRoleEnabled = make('input', 'chk-role-enabled'); chkRoleEnabled.type = 'checkbox';
  const chkRoleLockSync = make('input', 'chk-role-lock-sync'); chkRoleLockSync.type = 'checkbox';
  const chkRoleHideQuick = make('input', 'chk-role-hide-quick'); chkRoleHideQuick.type = 'checkbox';
  const chkRoleDiaperRo = make('input', 'chk-role-diaper-ro'); chkRoleDiaperRo.type = 'checkbox';
  const chkRoleHideTodo = make('input', 'chk-role-hide-todo'); chkRoleHideTodo.type = 'checkbox';
  const btnSaveRoleCfg = make('button', 'btn-save-role-cfg');
  const btnLockAdmin = make('button', 'btn-lock-admin');

  const modalShare = make('div', 'modal-share');
  modalShare.hidden = true;
  const btnCloseShare = make('button', 'btn-close-share');
  const shareRangeInfo = make('div', 'share-range-info');
  const btnShareGotoCloud = make('button', 'btn-share-goto-cloud');
  const shareBackupSection = make('div', 'share-backup-section');

  const modalDynamic = make('div', 'modal-dynamic');
  modalDynamic.hidden = true;
  const dynamicTitle = make('h2', 'modal-dynamic-title');
  const dynamicBody = make('div', 'modal-dynamic-body');
  const dynamicClose = make('button', 'btn-close-dynamic');

  document.body.appendChild(host);

  const stack = createModalStack({
    doc: document,
    dynamicModal: modalDynamic,
    dynamicTitle,
    dynamicBody,
    dynamicClose
  });

  const st = {
    records: [],
    selectedDateKey: Utils.toLocalDateKey(Date.now()),
    roleConfig: { enabled: true, lockSync: true, hideQuickSettings: true, diaperReadOnly: true, hideNewbornTodo: true, updatedAt: 100 },
    serverAuth: { supportsRoles: true, adminConfigured: true, isAdmin: false }
  };
  const cfg = {
    url: 'https://script.google.com/macros/s/test/exec',
    secret: '123456',
    deviceName: 'Test',
    lastSyncAt: Date.now(),
    lastBackupAt: 0,
    serverSupportsRoles: true,
    adminConfigured: true,
    isAdmin: false
  };
  const mockSync = {
    isConfigured: () => true,
    getConfig: () => cfg,
    getLastError: () => '',
    syncNow: async () => ({ ok: true })
  };
  const mockDb = {
    getSyncConfig: async () => cfg,
    getStorageReport: async () => ({
      activeRecords: 0,
      growthCount: 0,
      textKb: 1,
      softDeletedRecords: 0,
      photoStats: { uploadedCount: 0, limit: 30, approxMb: 0, pendingCount: 0 }
    })
  };
  const getPermissions = () => Utils.computeEffectivePermissions({
    roleConfig: st.roleConfig,
    isAdmin: st.serverAuth.isAdmin,
    syncConfigured: true,
    serverSupportsRoles: st.serverAuth.supportsRoles,
    adminConfigured: st.serverAuth.adminConfigured
  });

  const hub = createShellModals({
    ui: {
      modalSync,
      btnCloseSync,
      syncStatusBox,
      storageReportBox,
      syncRoleSection,
      roleStatusBox,
      roleAdminUnlockBox,
      inputAdminPassword,
      btnVerifyAdmin,
      roleControlsBox,
      chkRoleEnabled,
      chkRoleLockSync,
      chkRoleHideQuick,
      chkRoleDiaperRo,
      chkRoleHideTodo,
      btnSaveRoleCfg,
      btnLockAdmin,
      modalShare,
      btnCloseShare,
      shareRangeInfo,
      btnShareGotoCloud,
      shareBackupSection
    },
    modals: stack,
    db: mockDb,
    getSync: () => mockSync,
    getPhoto: () => null,
    getState: () => st,
    actions: {
      getPermissions,
      verifyAdminPassword: async (pwd) => {
        if (pwd !== 'secret-admin') return { ok: false, error: '管理員密碼錯誤' };
        st.serverAuth.isAdmin = true;
        cfg.isAdmin = true;
        return { ok: true };
      },
      lockAdminSession: async () => {
        st.serverAuth.isAdmin = false;
        cfg.isAdmin = false;
        return { ok: true };
      },
      updateRoleConfig: async (next) => {
        st.roleConfig = Utils.normalizeRoleConfig(next);
        return { ok: true, roleConfig: st.roleConfig };
      },
      toast: () => {}
    }
  });

  try {
    hub.bindModalEvents();

    // 1. Share modal hides cloud & JSON backup when lockSync is active
    hub.openShareModal();
    assertEqual(btnShareGotoCloud.hidden, true, '鎖定同步時分享窗應隱藏「雙雲端設定」入口');
    assertEqual(shareBackupSection.hidden, true, '鎖定同步時分享窗應隱藏全庫 JSON 備份區');
    await stack.close(modalShare);

    // 2. Locked sync modal opens dynamic unlock dialog (NOT #modal-sync)
    await hub.openSyncModal();
    assertEqual(modalSync.hidden, true, '鎖定同步時不可直接開啟 #modal-sync');
    assertEqual(modalDynamic.hidden, false, '鎖定同步時應改開管理員解鎖彈窗');
    const pwdEl = dynamicBody.querySelector('#locked-admin-pwd-input');
    const formEl = dynamicBody.querySelector('form');
    assert(Boolean(pwdEl && formEl), '解鎖彈窗必須提供密碼欄與表單');

    // Wrong password shows error
    pwdEl.value = 'wrong';
    formEl.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    assertEqual(modalSync.hidden, true);
    assert(dynamicBody.textContent.includes('管理員密碼錯誤'), '錯密碼應顯示錯誤訊息');

    // Valid password unlocks and opens #modal-sync with role controls visible
    pwdEl.value = 'secret-admin';
    formEl.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    assertEqual(modalDynamic.hidden, true);
    assertEqual(modalSync.hidden, false, '解鎖成功應開啟完整 #modal-sync');
    assertEqual(roleControlsBox.hidden, false, '管理員模式應顯示 5 項權限開關');
    assertEqual(chkRoleEnabled.checked, true);

    // Share modal now shows cloud & backup controls again for admin
    await stack.close(modalSync);
    hub.openShareModal();
    assertEqual(btnShareGotoCloud.hidden, false, '管理員模式分享窗應顯示「雙雲端設定」入口');
    assertEqual(shareBackupSection.hidden, false, '管理員模式分享窗應顯示全庫 JSON 備份區');
    await stack.close(modalShare);
  } finally {
    host.remove();
  }
});

test('v1.5.8a-1. 覆診提問正規化、保留於 normalizeRecord、搵下次預約及只複製未打剔問題（自動去重）', () => {
  const now = new Date(2027, 0, 2, 10, 0, 0, 0).getTime();
  const rec = Utils.normalizeRecord({
    id: 'doc_1',
    category: 'more',
    subType: 'doctor',
    detailText: '健康院覆診',
    timestamp: now + 86400000,
    doctorQuestions: [
      { id: 'q1', question: '  夜晚鼻塞點處理？  ', checked: false, answer: '' },
      { id: 'q2', question: '係咪可以轉 2 號奶粉？', checked: true, answer: '滿 6 個月再轉' },
      { id: 'q_empty', question: '   ', checked: false, answer: '' }
    ]
  });
  assertEqual(rec.doctorQuestions.length, 2, '空白問題應被過濾');
  assertEqual(rec.doctorQuestions[0].question, '夜晚鼻塞點處理？');
  assertEqual(rec.doctorQuestions[1].checked, true);
  assertEqual(rec.doctorQuestions[1].answer, '滿 6 個月再轉');

  // Non-doctor more record should NOT keep doctorQuestions
  const nonDoc = Utils.normalizeRecord({
    id: 'care_1',
    category: 'more',
    subType: 'care',
    timestamp: now,
    doctorQuestions: [{ id: 'q1', question: '不應存在' }]
  });
  assertEqual(nonDoc.doctorQuestions, undefined);

  // findNextDoctorAppointment picks earliest future appointment strictly after source
  const pastDoc = { id: 'doc_past', category: 'more', subType: 'doctor', timestamp: now - 86400000, deletedAt: null };
  const nextDoc1 = { id: 'doc_next1', category: 'more', subType: 'doctor', timestamp: now + 2 * 86400000, deletedAt: null };
  const nextDoc2 = { id: 'doc_next2', category: 'more', subType: 'doctor', timestamp: now + 5 * 86400000, deletedAt: null };
  const all = [nextDoc2, pastDoc, rec, nextDoc1];
  assertEqual(findNextDoctorAppointment(all, pastDoc, now).id, 'doc_1', '過往預約應搵到最近一個未來預約');
  assertEqual(findNextDoctorAppointment(all, rec, now).id, 'doc_next1', '未來預約應搵到排喺自己之後最近嗰個預約');
  assertEqual(findNextDoctorAppointment(all, nextDoc2, now), null, '最後一個預約之後無更新預約應回傳 null');

  // buildCopiedUncheckedQuestions: only copies !checked, deduplicates, resets checked & answer
  const copyRes = buildCopiedUncheckedQuestions(
    [
      { id: 'q1', question: '夜晚鼻塞點處理？', checked: false, answer: '舊草稿' },
      { id: 'q2', question: '已問完嘅問題', checked: true, answer: '醫生已覆' },
      { id: 'q3', question: '皮膚少少紅點', checked: false, answer: '' }
    ],
    [
      { id: 't1', question: '皮膚少少紅點', checked: false, answer: '' }
    ],
    now
  );
  assertEqual(copyRes.sourceUncheckedCount, 2);
  assertEqual(copyRes.copiedCount, 1, '只應複製未打剔且唔重複嘅 1 條問題');
  assertEqual(copyRes.skippedDupCount, 1, '應略過目標預約已有嘅重複問題');
  assertEqual(copyRes.nextQuestions.length, 2);
  assertEqual(copyRes.nextQuestions[1].question, '夜晚鼻塞點處理？');
  assertEqual(copyRes.nextQuestions[1].checked, false);
  assertEqual(copyRes.nextQuestions[1].answer, '', '複製去下次時應清空舊回覆');
});

test('v1.5.8a-2. buildDoctorReportData 與 formatDoctorReportText 整合近 3/7/14/30 日數據、發燒、WHO 及提問', () => {
  const now = new Date(2027, 0, 2, 14, 0, 0, 0).getTime();
  const h = (hrsAgo) => now - hrsAgo * 3600000;
  const recs = [
    { id: 'r_f1', category: 'feed', feedMode: 'bottle', milkType: 'formula', amountMl: 150, timestamp: h(3), updatedAt: h(3), deletedAt: null },
    { id: 'r_f2', category: 'feed', feedMode: 'breast', milkType: 'direct', amountMl: 0, breastSide: 'both', timestamp: h(6), updatedAt: h(6), deletedAt: null },
    { id: 'r_s1', category: 'sleep', startTime: h(10), endTime: h(8), timestamp: h(8), durationSec: 7200, sleepKind: 'nap', updatedAt: h(8), deletedAt: null },
    { id: 'r_d1', category: 'diaper', diaperType: 'both', urineColor: 'pale_yellow', poopColor: 'abnormal', timestamp: h(4), updatedAt: h(4), deletedAt: null },
    { id: 'r_h1', category: 'health', tempC: 38.2, weightKg: 6.2, heightCm: 62.5, headCm: 40.5, note: '輕微發燒', timestamp: h(2), updatedAt: h(2), deletedAt: null },
    { id: 'r_m1', category: 'more', subType: 'med', detailText: '退燒藥', note: '2.5ml', timestamp: h(1), updatedAt: h(1), deletedAt: null }
  ];
  const growth = [
    { id: 'v_done', kind: 'vaccine', title: '卡介苗 (BCG)', date: '2026-10-05', done: true, updatedAt: h(100), deletedAt: null },
    { id: 'v_next', kind: 'vaccine', title: '四合一混合疫苗', date: '2027-01-15', done: false, updatedAt: h(10), deletedAt: null }
  ];
  const appt = {
    id: 'doc_rep_1',
    category: 'more',
    subType: 'doctor',
    detailText: '4個月健康院檢查',
    timestamp: now + 3 * 86400000,
    doctorQuestions: [
      { id: 'q1', question: '出牙痕點紓緩？', checked: false, answer: '' },
      { id: 'q2', question: '每日 D3 劑量', checked: true, answer: '每日 400 IU' }
    ]
  };
  const report = buildDoctorReportData({
    records: recs,
    growth,
    babyProfile: { birthDate: '2026-10-01', sex: 'boy', updatedAt: 1 },
    days: 7,
    appointmentRecord: appt,
    nowMs: now
  });

  assertEqual(report.rangeDays, 7);
  assertEqual(report.milk.totalMilkMl, 150);
  assertEqual(report.milk.totalDirectFeeds, 1);
  assertEqual(report.diaper.abnormalPoopCount, 1);
  assertEqual(report.health.feverCount, 1);
  assertEqual(report.health.maxTempC, 38.2);
  assertEqual(report.health.medEvents.length, 1);
  assertEqual(report.health.growthLatest.weightKg.value, 6.2);
  assert(Boolean(report.health.growthLatest.weightKg.band && report.health.growthLatest.weightKg.band.zoneLabel), '應計算 WHO 百分位區間');
  assertEqual(report.vaccines.recentDone.length, 1);
  assertEqual(report.vaccines.upcoming.length, 1);
  assertEqual(report.questions.length, 2);
  assertEqual(report.uncheckedQuestionCount, 1);

  const text = formatDoctorReportText(report);
  assert(text.includes('最近 7 日'), '文字報告應顯示日數範圍');
  assert(text.includes('38.2°C'), '文字報告應列出發燒紀錄');
  assert(text.includes('退燒藥'), '文字報告應列出期內用藥');
  assert(text.includes('出牙痕點紓緩？'), '文字報告應附帶未問問題');
  assert(text.includes('每日 400 IU'), '文字報告應附帶醫生回覆');
});

test('v1.5.8a-3. mod-doctor 互動流程：加問題、打剔、記醫生回覆、複製未問去下次、報告切換及改期保留問題', async () => {
  const now = Date.now();
  const appt1 = Utils.normalizeRecord({
    id: 'doc_ui_1',
    category: 'more',
    subType: 'doctor',
    detailText: '今次兒科覆診',
    timestamp: now + 2 * 86400000,
    doctorQuestions: [
      { id: 'q_done', question: '已問完問題', checked: true, answer: '正常' }
    ]
  });
  const appt2 = Utils.normalizeRecord({
    id: 'doc_ui_2',
    category: 'more',
    subType: 'doctor',
    detailText: '下月健康院覆診',
    timestamp: now + 10 * 86400000,
    doctorQuestions: []
  });
  const state = {
    records: [appt1, appt2],
    growth: [],
    babyProfile: { birthDate: '2026-10-01', sex: 'girl', updatedAt: 1 },
    customTypes: []
  };
  let activeModal = null;
  const toasts = [];
  const tick = () => new Promise((r) => setTimeout(r, 0));

  const mockCtx = {
    utils: Utils,
    getState: () => state,
    saveRecord: async (payload, msg) => {
      const clean = Utils.normalizeRecord(payload);
      const next = state.records.slice();
      const idx = next.findIndex((r) => r.id === clean.id);
      if (idx >= 0) next[idx] = clean;
      else next.push(clean);
      state.records = next;
      if (msg) toasts.push(msg);
      return clean;
    },
    switchTab: () => {},
    openEditModal: () => {},
    openConfirmModal: async () => false,
    openDynamicModal: (opts) => { activeModal = opts; return true; },
    closeDynamicModal: () => { activeModal = null; },
    toast: (m) => toasts.push(m)
  };

  const host = document.createElement('div');
  document.body.appendChild(host);

  try {
    modDoctor.init(mockCtx);
    modDoctor.mount(host);

    // 1. Add new unchecked question to appt1 (nearest upcoming is auto-expanded)
    const addInp = host.querySelector('.doc-q-add-input[data-rec-id="doc_ui_1"]');
    assert(Boolean(addInp), '最近一次即將覆診應預設展開提問抽屜');
    addInp.value = '夜晚有少少流鼻水';
    addInp.dispatchEvent(new Event('input', { bubbles: true }));
    addInp.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();

    const rec1AfterAdd = state.records.find((r) => r.id === 'doc_ui_1');
    assertEqual(rec1AfterAdd.doctorQuestions.length, 2);
    assertEqual(rec1AfterAdd.doctorQuestions[1].question, '夜晚有少少流鼻水');
    assertEqual(rec1AfterAdd.doctorQuestions[1].checked, false);

    // 2. Copy ONLY unchecked question to appt2
    const copyBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.includes('複製未問問題去下次'));
    assert(Boolean(copyBtn), '有未問問題時應顯示「複製未問問題去下次」按鈕');
    copyBtn.click();
    await tick();

    const rec2AfterCopy = state.records.find((r) => r.id === 'doc_ui_2');
    assertEqual(rec2AfterCopy.doctorQuestions.length, 1, '只應帶走未打剔嘅 1 條問題到下次預約');
    assertEqual(rec2AfterCopy.doctorQuestions[0].question, '夜晚有少少流鼻水');
    assertEqual(rec2AfterCopy.doctorQuestions[0].checked, false);

    // 3. Record doctor reply on appt1's new question -> auto-checks it
    const replyBtns = Array.from(host.querySelectorAll('.doc-q-row button')).filter((b) => b.textContent === '編輯／回覆');
    assert(replyBtns.length >= 2, '問題應顯示「編輯／回覆」掣');
    replyBtns[1].click();
    assert(Boolean(activeModal && activeModal.content), '按編輯／回覆應開啟編輯提問與醫生回覆彈窗');
    const ansInput = activeModal.content.querySelector('#doc-q-answer-input');
    ansInput.value = '滴生理鹽水觀察三日';
    ansInput.dispatchEvent(new Event('input', { bubbles: true }));
    activeModal.content.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();

    const rec1AfterReply = state.records.find((r) => r.id === 'doc_ui_1');
    const repliedQ = rec1AfterReply.doctorQuestions.find((q) => q.question === '夜晚有少少流鼻水');
    assertEqual(repliedQ.answer, '滴生理鹽水觀察三日');
    assertEqual(repliedQ.checked, true, '首次填寫醫生回覆應自動標記為已問');

    // 4. Switch to one-page report view & change range to 30 days
    const reportBtn = host.querySelector('.doc-report-banner-btn');
    reportBtn.click();
    assert(Boolean(host.querySelector('.doc-report-sheet')), '應顯示一頁式覆診報告');
    assert(host.textContent.includes('滴生理鹽水觀察三日'), '覆診報告應顯示該預約嘅醫生回覆');
    const btn30 = Array.from(host.querySelectorAll('.milk-chip')).find((b) => b.textContent === '最近 30 日');
    btn30.click();
    assert(host.textContent.includes('最近 30 日'), '切換 30 日範圍應即時更新報告');

    // 5. Editing appointment via shell-modal-edit preserves existing doctorQuestions
    const editHost = document.createElement('div');
    editHost.hidden = true;
    const mk = (tag, id) => { const n = document.createElement(tag); if (id) n.id = id; editHost.appendChild(n); return n; };
    const editCat = mk('select', 'edit-category');
    ['feed', 'sleep', 'diaper', 'health', 'more'].forEach((v) => { const o = document.createElement('option'); o.value = v; o.textContent = v; editCat.appendChild(o); });
    const editUi = {
      modalEdit: mk('div', 'modal-edit'),
      modalEditTitle: mk('h2', 'modal-edit-title'),
      editForm: mk('form', 'edit-form'),
      editId: mk('input', 'edit-id'),
      editCategory: editCat,
      editTimeField: mk('div', 'edit-time-field'),
      editTimeLabel: mk('label', 'edit-time-label'),
      editTime: (() => { const i = mk('input', 'edit-time'); i.type = 'time'; return i; })(),
      editDateLabel: mk('label', 'edit-date-label'),
      editDateDisplay: mk('span', 'edit-date-display'),
      editDate: (() => { const i = mk('input', 'edit-date'); i.type = 'date'; return i; })(),
      editDynamicFields: mk('div', 'edit-dynamic-fields'),
      editNoteLabel: mk('label', 'edit-note-label'),
      editNote: mk('textarea', 'edit-note'),
      editNoteTagsHost: mk('div', 'edit-note-tags-host'),
      editError: mk('p', 'edit-error'),
      btnCloseEdit: mk('button', 'btn-close-edit'),
      btnCancelEdit: mk('button', 'btn-cancel-edit'),
      btnDeleteEdit: mk('button', 'btn-delete-edit')
    };
    document.body.appendChild(editHost);
    try {
      const editModal = createEditRecordModal({
        ui: editUi,
        modals: { push: () => {}, close: async () => {}, openConfirm: async () => false },
        getPhoto: () => null,
        getState: () => state,
        actions: { toast: () => {}, saveRecord: mockCtx.saveRecord, deleteRecordWithUndo: async () => {}, switchTab: () => {} }
      });
      editModal.bindEditEvents();
      editModal.openEditModal({ record: state.records.find((r) => r.id === 'doc_ui_1') });
      editUi.editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await tick();
      const rec1AfterEdit = state.records.find((r) => r.id === 'doc_ui_1');
      assertEqual(rec1AfterEdit.doctorQuestions.length, 2, '改期／編輯覆診預約後必須完整保留原有問題與醫生回覆');
    } finally {
      editHost.remove();
    }
  } finally {
    modDoctor.unmount();
    host.remove();
  }
});

test('v1.5.8b-1. WeakMap O(1) 快取（getActiveRecords／buildDailySummaryIndex）與 isCleanStoredRecord 快速路徑', () => {
  const now = new Date(2027, 0, 2, 12, 0, 0, 0).getTime();
  const r1 = Utils.normalizeRecord({ id: 'cache_f1', category: 'feed', milkType: 'formula', amountMl: 120, timestamp: now - 3600000 });
  const r2 = Utils.normalizeRecord({ id: 'cache_del', category: 'diaper', diaperType: 'wet', timestamp: now - 1800000, deletedAt: now - 1000 });
  const listA = [r1, r2];

  const act1 = Utils.getActiveRecords(listA);
  const act2 = Utils.getActiveRecords(listA);
  assert(act1 === act2, '同一份 records 陣列參照應命中 WeakMap 快取回傳相同結果');
  assertEqual(act1.length, 1);

  const idx1 = Utils.buildDailySummaryIndex(listA);
  const idx2 = Utils.buildDailySummaryIndex(listA);
  assert(idx1 === idx2, '同一份 records 陣列參照嘅每日索引應命中 WeakMap 快取');

  const r3 = Utils.normalizeRecord({ id: 'cache_f2', category: 'feed', milkType: 'formula', amountMl: 90, timestamp: now - 600000 });
  const listB = [r3, r1, r2];
  const actB = Utils.getActiveRecords(listB);
  assert(actB !== act1 && actB.length === 2, '換上新陣列參照時 WeakMap 必須即時重算不殘留舊值');
  const idxB = Utils.buildDailySummaryIndex(listB);
  assert(idxB !== idx1, '換上新陣列參照時每日索引必須重新建立');

  // isCleanStoredRecord fast-path checks
  assertEqual(Utils.isCleanStoredRecord(r1), true, 'normalizeRecord 產出嘅 v2 記錄應通過 isCleanStoredRecord 快速驗證');
  assertEqual(Utils.isCleanStoredRecord(r2), true, '軟刪除嘅正規 v2 記錄亦應通過 isCleanStoredRecord');
  assertEqual(Utils.isCleanStoredRecord({ id: 'legacy', category: 'feed', timestamp: now }), false, '缺 schemaVersion／updatedAt 嘅舊資料不可走快速路徑');
  assertEqual(Utils.isCleanStoredRecord({ ...r1, category: 'unknown_cat' }), false, '非法 category 不可走快速路徑');
  assertEqual(Utils.isCleanStoredRecord(null), false);
});

test('v1.5.8b-2. 覆診工具已抽離首屏 Utils 且 shell-modals 支援 skipCoreModalBindings 防重複綁定', () => {
  assertEqual(Utils.buildDoctorReportData, undefined, '覆診報告函式已抽離至 core/utils-doctor.js，不應留於首屏 Utils');
  assertEqual(Utils.findNextDoctorAppointment, undefined, '覆診預約搜尋函式已抽離至 core/utils-doctor.js');
  assertEqual(typeof buildDoctorReportData, 'function');
  assertEqual(typeof findNextDoctorAppointment, 'function');

  let closeDynamicClicks = 0;
  let confirmCalls = 0;
  const mkBtn = () => document.createElement('button');
  const fakeUi = {
    btnCloseDynamic: mkBtn(),
    btnCloseConfirm: mkBtn(),
    btnConfirmCancel: mkBtn(),
    btnConfirmOk: mkBtn()
  };
  const modals = {
    closeDynamic: () => { closeDynamicClicks += 1; },
    resolveTopConfirm: () => { confirmCalls += 1; },
    close: () => {},
    push: () => {},
    openDynamic: () => {},
    openConfirm: async () => false
  };
  const hub = createShellModals({
    ui: fakeUi,
    modals,
    db: {},
    getSync: () => null,
    getPhoto: () => null,
    getState: () => ({ records: [], growth: [], customTypes: [], handover: Utils.createEmptyHandover(0) }),
    actions: { toast: () => {}, getPermissions: () => Utils.computeEffectivePermissions({}) }
  });
  hub.bindModalEvents({ skipCoreModalBindings: true });
  fakeUi.btnCloseDynamic.click();
  fakeUi.btnConfirmOk.click();
  fakeUi.btnConfirmCancel.click();
  assertEqual(closeDynamicClicks, 0, 'skipCoreModalBindings=true 時不應重複綁定 btnCloseDynamic');
  assertEqual(confirmCalls, 0, 'skipCoreModalBindings=true 時不應重複綁定確認掣');
});

test('v1.5.8c-1. 過往清單（mod-history）常駐外殼：切篩選／排序／背景同步唔拆搜尋框與滾動層，載入更多純增量附加', () => {
  const now = Date.now();
  const recs = [];
  // Build 35 days of records so "載入更多日子" (>30) appears in 'all' range
  for (let d = 0; d < 35; d += 1) {
    const ts = now - d * 86400000;
    recs.push(Utils.normalizeRecord({ id: 'h_f_' + d, category: 'feed', milkType: 'formula', amountMl: 120, timestamp: ts }));
    if (d === 0) {
      recs.push(Utils.normalizeRecord({ id: 'h_d_0', category: 'diaper', diaperType: 'wet', photoId: 'ph_1', timestamp: ts - 60000 }));
    }
  }
  const st = { records: recs, selectedDateKey: Utils.toLocalDateKey(now) };
  const host = document.createElement('div');
  document.body.appendChild(host);
  try {
    modHistory.init({
      utils: Utils,
      sync: { isConfigured: () => false },
      getState: () => st,
      setSelectedDateKey: (dk) => { st.selectedDateKey = dk; },
      openEditModal: () => {},
      openPhotoViewer: () => {},
      openDiaperGalleryModal: () => {},
      openCloudModal: () => {}
    });
    modHistory.mount(host);

    const scroller0 = host.querySelector('.panel-scroll-body');
    const search0 = host.querySelector('#input-hist-search');
    assert(Boolean(scroller0 && search0), '應掛載滾動容器與搜尋框');

    // Switch to 'all' range -> triggers pagination (>30 days)
    const allRangeBtn = Array.from(host.querySelectorAll('.hist-range-pill')).find((b) => b.textContent.includes('全部熱資料'));
    allRangeBtn.click();
    assert(host.querySelector('.panel-scroll-body') === scroller0, '切日期範圍唔應該重建滾動容器');
    assert(host.querySelector('#input-hist-search') === search0, '切日期範圍唔應該重建搜尋框');

    const firstDayGroup0 = host.querySelector('.day-group');
    const loadMoreBtn = host.querySelector('.hist-load-more-btn');
    assert(Boolean(firstDayGroup0 && loadMoreBtn), '超過 30 日應顯示載入更多日子按鈕');
    assertEqual(host.querySelectorAll('.day-group').length, 30);

    // Click load more -> existing day-group DOM node must remain identical (append-only)
    loadMoreBtn.click();
    assertEqual(host.querySelectorAll('.day-group').length, 35, '按載入更多應追加餘下 5 日');
    assert(host.querySelector('.day-group') === firstDayGroup0, '載入更多日子應純增量附加，唔重繪原有日子卡片');

    // Filter category & background onDataChange keep exact same search input & scroller
    const feedCatBtn = Array.from(host.querySelectorAll('.hist-cat-pill')).find((b) => b.textContent === '食奶');
    feedCatBtn.click();
    assert(host.querySelector('#input-hist-search') === search0, '切類別篩選唔應該重建搜尋框');
    st.records = recs.concat([Utils.normalizeRecord({ id: 'h_new', category: 'feed', milkType: 'formula', amountMl: 150, timestamp: now + 1000 })]);
    modHistory.onDataChange();
    assert(host.querySelector('.panel-scroll-body') === scroller0, '背景同步更新資料後應保留原本滾動容器');
    assert(host.querySelector('#input-hist-search') === search0, '背景同步更新資料後應保留原本搜尋輸入框');
  } finally {
    modHistory.unmount();
    host.remove();
  }
});

test('v1.5.8c-2. 24H 時間線（mod-timeline）常駐外殼：切篩選／換日／開關 PNG 預覽唔拆固定列或重繪 24H 網格', () => {
  const now = Date.now();
  const todayKey = Utils.toLocalDateKey(now);
  const st = {
    records: [
      Utils.normalizeRecord({ id: 'tl_f1', category: 'feed', milkType: 'formula', amountMl: 140, timestamp: now - 3600000 }),
      Utils.normalizeRecord({ id: 'tl_d1', category: 'diaper', diaperType: 'wet', timestamp: now - 1800000 })
    ],
    selectedDateKey: todayKey
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  try {
    modTimeline.init({
      utils: Utils,
      getState: () => st,
      setSelectedDateKey: (dk) => { st.selectedDateKey = dk; },
      openEditModal: () => {},
      toast: () => {}
    });
    modTimeline.mount(host);

    const scroller0 = host.querySelector('.panel-scroll-body');
    const dateNav0 = host.querySelector('.date-nav-card');
    const legend0 = host.querySelector('.tl-legend');
    const grid0 = host.querySelector('.tl-grid-card');
    assert(Boolean(scroller0 && dateNav0 && legend0 && grid0));

    // Toggle PNG export preview & close -> 24H grid card MUST stay exact same DOM node
    const pngBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.includes('匯出圖片'));
    pngBtn.click();
    assert(Boolean(host.querySelector('.png-preview-wrap')), '按匯出圖片應顯示離線 PNG 預覽');
    assert(host.querySelector('.tl-grid-card') === grid0, '開啟 PNG 預覽唔應該重繪下方 24H 時間線網格');
    assert(host.querySelector('.date-nav-card') === dateNav0, '開啟 PNG 預覽唔應該重建頂部日期列');

    const closePngBtn = Array.from(host.querySelectorAll('.png-preview-wrap button')).find((b) => b.textContent.includes('關閉'));
    closePngBtn.click();
    assertEqual(host.querySelector('.png-preview-wrap'), null);
    assert(host.querySelector('.tl-grid-card') === grid0, '關閉 PNG 預覽唔應該重繪下方 24H 時間線網格');

    // Click detail filter -> fixed top & scrollBody stay identical
    const feedFilterBtn = Array.from(host.querySelectorAll('.rt-filter-btn')).find((b) => b.textContent.includes('食奶'));
    feedFilterBtn.click();
    assert(host.querySelector('.panel-scroll-body') === scroller0, '切類別篩選唔應該重建滾動容器');
    assert(host.querySelector('.tl-legend') === legend0, '切類別篩選唔應該重建圖例');

    // Click previous day -> dateNavCard & scroller stay identical
    const prevBtn = host.querySelector('button[aria-label="前一日"]');
    prevBtn.click();
    assert(host.querySelector('.date-nav-card') === dateNav0, '按前一日唔應該重建日期列');
    assert(host.querySelector('.panel-scroll-body') === scroller0, '按前一日唔應該重建滾動容器');

    // Switch back to today & reset filter for clean state
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '今日')?.click();
    Array.from(host.querySelectorAll('.rt-filter-btn')).find((b) => b.textContent.includes('全部'))?.click();
  } finally {
    modTimeline.unmount();
    host.remove();
  }
});

test('v1.5.8c-3. 離線圖表（mod-charts）卡片級局部更新：切總奶量／累計只重繪奶量 SVG，唔郁換片圖表與參考範圍卡', () => {
  const now = Date.now();
  const st = {
    records: [
      Utils.normalizeRecord({ id: 'ch_f1', category: 'feed', milkType: 'formula', amountMl: 120, timestamp: now - 7200000 }),
      Utils.normalizeRecord({ id: 'ch_f2', category: 'feed', milkType: 'formula', amountMl: 140, timestamp: now - 3600000 }),
      Utils.normalizeRecord({ id: 'ch_d1', category: 'diaper', diaperType: 'wet', timestamp: now - 1800000 }),
      Utils.normalizeRecord({ id: 'ch_w1', category: 'health', weightKg: 5.5, timestamp: now - 86400000 })
    ],
    timers: Utils.createDefaultTimers(),
    babyProfile: { birthDate: '2026-10-01', sex: 'boy', updatedAt: 1 }
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  try {
    modCharts.init({
      utils: Utils,
      getState: () => st,
      switchTab: () => {}
    });
    modCharts.mount(host);

    const scroller0 = host.querySelector('.panel-scroll-body');
    const rangeBar0 = host.querySelector('.chart-range-bar');
    const cards0 = host.querySelectorAll('.charts-stack > .chart-card');
    assertEqual(cards0.length, 3);
    const milkSvg0 = cards0[0].querySelector('svg');
    const diaperSvg0 = cards0[1].querySelector('svg');
    const refCard0 = cards0[2];

    // 1. Toggle 總奶量 -> 每次累計: ONLY milk SVG changes; diaper SVG, refCard, rangeBar, scroller MUST stay identical
    const cumBtn = Array.from(host.querySelectorAll('.chart-milk-toggle button')).find((b) => b.textContent === '每次累計');
    cumBtn.click();
    assert(host.querySelector('.panel-scroll-body') === scroller0, '切累計模式唔應該重建滾動容器');
    assert(host.querySelector('.chart-range-bar') === rangeBar0, '切累計模式唔應該重建頂部天數列');
    assert(cards0[0].querySelector('svg') !== milkSvg0, '切累計模式應替換奶量 SVG');
    assert(cards0[1].querySelector('svg') === diaperSvg0, '切累計模式唔應該重繪換片圖表 SVG');
    assert(host.querySelector('.milk-ref-card') === refCard0, '切累計模式唔應該重建底部奶量參考卡');

    // 2. Switch 7日 -> 14日: scroller, rangeBar, refCard stay identical while diaper SVG updates
    const btn14 = Array.from(host.querySelectorAll('.chart-range-pill')).find((b) => b.textContent.includes('14'));
    btn14.click();
    assert(host.querySelector('.panel-scroll-body') === scroller0, '切 14 日唔應該重建滾動容器');
    assert(host.querySelector('.milk-ref-card') === refCard0, '切 14 日唔應該重建底部奶量參考卡');
    assert(cards0[1].querySelector('svg') !== diaperSvg0, '切 14 日應更新換片圖表 SVG');

    // Reset back to daily + 7d
    Array.from(host.querySelectorAll('.chart-milk-toggle button')).find((b) => b.textContent === '總奶量')?.click();
    Array.from(host.querySelectorAll('.chart-range-pill')).find((b) => b.textContent.includes('7'))?.click();
  } finally {
    modCharts.unmount();
    host.remove();
  }
});

test('v1.5.8d-1. 共用表單庫（core/form-widgets.js）：體溫驗證、換片顏色、泵奶邊側時長、尿片選擇器與補相提示', () => {
  // 1. validateHealthMetrics
  assertEqual(validateHealthMetrics({}).valid, false, '全空應拒絕');
  assertEqual(validateHealthMetrics({ temp: '45' }).valid, false, '超高體溫應拒絕');
  const hOk = validateHealthMetrics({ temp: '36.8', weight: '6.2', height: '', head: '' });
  assertEqual(hOk.valid, true);
  assertEqual(hOk.fields.tempC, 36.8);
  assertEqual(hOk.fields.weightKg, 6.2);
  assertEqual(hOk.fields.heightCm, null);

  // 2. createDiaperConditionFields
  let pickedType = '';
  const dWrap = document.createElement('div');
  createDiaperConditionFields({
    diaperType: 'both',
    urineColor: 'dark_yellow',
    poopColor: 'abnormal',
    detailedHints: true,
    onChangeType: (k) => { pickedType = k; }
  }).forEach((n) => dWrap.appendChild(n));
  assertEqual(dWrap.querySelectorAll('.alert-banner').length, 2, '深黃尿＋異常便應同時顯示兩個警示橫幅');
  dWrap.querySelectorAll('.diaper-type-btn')[1].click();
  assertEqual(pickedType, 'dirty');

  // 3. createPumpEntryFields
  let side = 'both';
  let min = '';
  const pWrap = document.createElement('div');
  createPumpEntryFields({
    idPrefix: 'test-pump',
    dataAttrPrefix: 'test-pump',
    pumpSide: side,
    leftMl: '60',
    rightMl: '50',
    pumpMin: min,
    onChangeSide: (v) => { side = v; },
    onChangeMin: (v) => { min = v; }
  }).forEach((n) => pWrap.appendChild(n));
  pWrap.querySelector('[data-test-pump-side="left"]').click();
  assertEqual(side, 'left');
  pWrap.querySelector('[data-test-pump-min="15"]').click();
  assertEqual(min, '15');

  // 4. createDiaperProductSelectors
  let chosenSize = 'M';
  let chosenKind = 'tape';
  const dpSel = createDiaperProductSelectors({
    brandPresets: Utils.DIAPER_BRAND_PRESETS,
    sizes: Utils.DIAPER_SIZES,
    brand: 'Merries',
    size: chosenSize,
    diaperKind: chosenKind,
    idPrefix: 'dp-test',
    onSelectSize: (s) => { chosenSize = s; },
    onSelectKind: (k) => { chosenKind = k; }
  });
  dpSel.sizeKindGrid.querySelectorAll('.dp-size-btn')[3].click();
  dpSel.sizeKindGrid.querySelectorAll('.feed-mode-btn')[1].click();
  assertEqual(chosenSize, Utils.DIAPER_SIZES[3]);
  assertEqual(chosenKind, 'pant');

  // 5. notifyDiaperSavedWithPhotoPrompt
  let capturedAction = null;
  let pickedRec = null;
  notifyDiaperSavedWithPhotoPrompt({
    savedRec: { id: 'd_test', category: 'diaper', diaperType: 'both', photoId: null },
    baseMsg: '✅ 已記錄',
    toast: (_, act) => { capturedAction = act; },
    getRecords: () => [{ id: 'd_test', category: 'diaper', diaperType: 'both', deletedAt: null }],
    pickAndAttachDiaperPhoto: (r) => { pickedRec = r; }
  });
  assert(Boolean(capturedAction && capturedAction.label.includes('補相')), '大便無附相應觸發 📷 補相 捷徑');
  capturedAction.onClick();
  assertEqual(pickedRec.id, 'd_test');
});

runAll();