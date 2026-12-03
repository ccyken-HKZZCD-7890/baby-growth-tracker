/* ==========================================================================
   BB成長記錄表 v1.3 — tests/tests.js（原生 ES Module 瀏覽器自動化測試套件）
   共 41 組單元測試：涵蓋核心驗證、跨午夜拆段、雙機計時防重覆、統一 IndexedDB、
   成長雙向連動、安全白名單、CSV/邀請碼防護及 v1.3 WHO 生長百分位與精確月齡換算
   ========================================================================== */

import * as Utils from '../core/utils.js';
import { createUnifiedDB } from '../core/db.js';
import { createPhotoManager } from '../core/photo.js';
import { makeSeamlessAudioBuffer } from '../core/whitenoise-engine.js';
import {
  buildSessionRecordId,
  findCompletedSessionRecord,
  reconcileTimersWithRecords
} from '../core/sync.js';
import {
  AppError,
  runAction,
  createModalStack
} from '../core/shell-ui.js';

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

test('01. 版本號必須正確為 v1.3.1 且資料庫名稱鎖定 baby-tracker-unified.v1', () => {
  assertEqual(Utils.APP_VERSION, 'v1.3.1');
  assertEqual(Utils.CORE_BUILD, 'v1.3.1');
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

test('15. 家庭邀請碼編解碼驗證 (BBSYNC1:／小寫 bbsync1:／WhatsApp 夾雜文字)', () => {
  const url = 'https://script.google.com/macros/s/AKfycbTest123/exec';
  const code = Utils.encodeFamilyInvite(url, 'secret888');
  assert(code.startsWith('BBSYNC1:'));
  const decoded = Utils.decodeFamilyInvite(code);
  assertEqual(decoded.valid, true);
  assertEqual(decoded.url, url);
  assertEqual(decoded.secret, 'secret888');

  const waMsg = '家庭同步邀請碼： ' + code.replace(/^BBSYNC1:/, 'bbsync1:') + ' 貼落去就得';
  const waDecoded = Utils.decodeFamilyInvite(waMsg);
  assertEqual(waDecoded.valid, true);
  assertEqual(waDecoded.url, url);
  assertEqual(waDecoded.secret, 'secret888');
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

runAll();