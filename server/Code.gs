/**
 * BB成長記錄表 v1.5.9 — Google Sheets & Drive 多人免費同步後端 (Apps Script)
 *
 * 核心能力：
 * 1. 日常熱資料同步（Records 分頁）＋雙計時互斥＋交更便條（State 分頁）
 * 2. 成長檔案同步（Growth 分頁：香港疫苗・0–3 歲發展里程碑・加固試食）
 * 3. 換片相片自動存取 Google Drive（沿用 BB成長記錄_換片相片 資料夾）
 * 4. 零本機備份：Google Drive「BB成長記錄_雲端資料庫」月度冷封存與全庫快照
 * 5. Google Drive「BB成長記錄_安撫音檔」私人安撫音檔庫
 * 6. [v1.5.8 新增・免重新授權] 2 層權限（管理員：你＋老婆 ｜ 一般家人：父母）＋雲端快捷設定同步：
 *    - roleConfig：總開關預設關閉（enabled: false），未設定 ADMIN_PASSWORD 前全屋維持全開
 *    - quickSettings：同步常用奶量（最多 6 粒）、泵奶拉桿每格 ml 及全部快捷項目／備註標籤
 *    - verifyAdmin / updateRoleConfig：管理員密碼只放 Apps Script「指令碼屬性」，切勿放上 GitHub！
 * 7. [v1.5.9 新增・增量極速寫入] Records / Growth / State 全面改用增量更新：
 *    - 同步只會就地更新有改動嘅列（相鄰列自動合併 batch setValues）及附加新列，不再整表 clearContents 重寫
 *    - 舊版前端／舊版試算表欄位 100% 相容，無須重新授權或更換網址
 *
 * 無痛升級方法（沿用原試算表與 Drive 權限，免重新授權、免改網址、家人手機免重連）：
 * 1. 嚴格只使用原有服務：SpreadsheetApp / DriveApp / LockService / ContentService / Utilities / Session（另用 PropertiesService 讀寫指令碼屬性）
 * 2. 貼上本檔覆蓋程式碼.gs，務必將下方 FAMILY_SECRET 改回你原本設定好嘅家庭密碼（ADMIN_PASSWORD 請留空並改填於指令碼屬性）
 * 3. 儲存 → 確認「專案設定 → 指令碼屬性」已保留 ADMIN_PASSWORD（如已設定則無須改動）
 * 4. 「部署」→「管理部署作業」→ 鉛筆編輯 →「版本」揀「新版本」→ 按「部署」
 * ⚠️ 安全提醒：切勿將已填入真實 FAMILY_SECRET 或 ADMIN_PASSWORD 嘅本檔上傳至公開 GitHub 專案！
 */

const FAMILY_SECRET = '123456'; // ← 改成你哋家庭專用嘅 6–12 位密碼（切勿放上公開 GitHub）
const ADMIN_PASSWORD = ''; // ← 留空！建議填於 Apps Script「專案設定 → 指令碼屬性 → ADMIN_PASSWORD」

const APP_BACKEND_VERSION = 'v1.5.9';
const SHEET_RECORDS = 'Records';
const SHEET_STATE = 'State';
const SHEET_GROWTH = 'Growth';
const PHOTO_FOLDER_NAME = 'BB成長記錄_換片相片';
const CLOUD_DB_FOLDER_NAME = 'BB成長記錄_雲端資料庫';
const AUDIO_FOLDER_NAME = 'BB成長記錄_安撫音檔';
const BACKUP_FILE_NAME = 'backup-latest.json';
const MAX_AUDIO_BYTES = 7 * 1024 * 1024; // 7 MB 上限，確保 Apps Script 穩定讀寫

function doGet(e) {
  return jsonOut({
    ok: true,
    version: APP_BACKEND_VERSION,
    message: 'BB成長記錄表 v1.5.9 雙雲端同步服務運作中 (請透過 App POST 同步)'
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return jsonOut({ ok: false, error: '伺服器忙碌，請幾秒後自動重試' });
  }

  try {
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(rawBody);

    if (!body || !constantTimeEqual_(String(body.secret || ''), String(FAMILY_SECRET))) {
      return jsonOut({ ok: false, error: '家庭同步密碼錯誤' });
    }

    // Route actions (100% backward compatible with v0.9–v1.5.7t + v1.5.8 2-tier roles & quickSettings)
    if (body.action === 'verifyAdmin') return handleVerifyAdmin_(body);
    if (body.action === 'updateRoleConfig') return handleUpdateRoleConfig_(body);
    if (body.action === 'uploadPhoto') return handleUploadPhoto_(body);
    if (body.action === 'getPhoto') return handleGetPhoto_(body);
    if (body.action === 'archivePurge') return handleArchivePurge_(body);
    if (body.action === 'syncGrowth') return handleSyncGrowth_(body);
    if (body.action === 'cloudBackup') return handleCloudBackup_(body);
    if (body.action === 'getCloudBackup') return handleGetCloudBackup_(body);
    if (body.action === 'listArchives') return handleListArchives_();
    if (body.action === 'getArchive') return handleGetArchive_(body);
    if (body.action === 'listAudio') return handleListAudio_();
    if (body.action === 'uploadAudio') return handleUploadAudio_(body);
    if (body.action === 'getAudio') return handleGetAudio_(body);
    if (body.action === 'deleteAudio') return handleDeleteAudio_(body);

    // Default action: sync hot Records & State
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const recSheet = ensureRecordsSheet_(ss);
    const stateSheet = ensureStateSheet_(ss);

    // 1. Read existing records & state (including purgeMeta to stop stale clients resurrecting purged rows)
    const recIndex = readRecordsIndex_(recSheet);
    const serverMap = recIndex.map;
    const stateIndex = readStateWithRaw_(stateSheet);
    const serverState = stateIndex.state;
    const purgeMeta = serverState.purgeMeta || { purgedAt: 0, cutoffMs: 0 };
    const roleConfig = normalizeRoleConfig_(serverState.roleConfig);
    const adminConfigured = Boolean(getAdminPassword_());
    const isAdmin = isAdminRequest_(body);
    const restrictionsActive = Boolean(adminConfigured && roleConfig.enabled && !isAdmin);
    const allowQuickSettingsWrite = !restrictionsActive || !roleConfig.hideQuickSettings;
    const allowDiaperWrite = !restrictionsActive || !roleConfig.diaperReadOnly;
    const allowTodoWrite = !restrictionsActive || !roleConfig.hideNewbornTodo;
    const hideTodoRead = Boolean(restrictionsActive && roleConfig.hideNewbornTodo);

    // 2. Merge incoming records (Last-Write-Wins by updatedAt; skip items already purged by archivePurge)
    const incoming = Array.isArray(body.records) ? body.records : [];
    const updatedIdsMap = {};
    const addedIdsMap = {};
    let dirtyRecords = false;
    let serverMaxUpdatedAt = recIndex.maxUpdatedAt;

    for (var i = 0; i < incoming.length; i++) {
      var item = incoming[i];
      if (!item || typeof item.id !== 'string' || !item.id) continue;
      var incUpdated = Number(item.updatedAt) || 0;

      // Prevent stale phones from re-uploading purged tombstones or archived old records
      if (purgeMeta.purgedAt > 0 && incUpdated <= purgeMeta.purgedAt) {
        if (item.deletedAt) continue;
        var itemRefTs = Number(item.endTime || item.timestamp) || 0;
        if (purgeMeta.cutoffMs > 0 && itemRefTs < purgeMeta.cutoffMs) continue;
      }

      var existing = serverMap[item.id];
      if (!existing || incUpdated > (Number(existing.updatedAt) || 0)) {
        serverMap[item.id] = item;
        if (incUpdated > serverMaxUpdatedAt) serverMaxUpdatedAt = incUpdated;
        if (Object.prototype.hasOwnProperty.call(recIndex.rowById, item.id)) {
          updatedIdsMap[item.id] = true;
        } else {
          addedIdsMap[item.id] = true;
        }
        dirtyRecords = true;
      }
    }

    if (dirtyRecords) {
      applyRecordsPatch_(recSheet, recIndex, updatedIdsMap, addedIdsMap);
    }

    // 3. Merge timers, custom types, handover note, babyProfile, bagChecklist, diaperTracker, roleConfig & quickSettings
    const timerMergeRes = mergeTimers_(serverState.timers, body.timers);
    const mergedTimers = timerMergeRes.timers;
    const mergedCustom = allowQuickSettingsWrite
      ? mergeCustomTypes_(serverState.customTypes, body.customTypes)
      : serverState.customTypes;
    const mergedHandover = mergeHandover_(serverState.handover, body.handover);
    const mergedBabyProfile = mergeTimestampedObj_(serverState.babyProfile, body.babyProfile);
    const mergedBagChecklist = mergeBagChecklist_(serverState.bagChecklist, body.bagChecklist, allowTodoWrite);
    const mergedDiaperTracker = allowDiaperWrite
      ? mergeDiaperTracker_(serverState.diaperTracker, body.diaperTracker)
      : serverState.diaperTracker;
    const mergedRoleConfig = roleConfig; // roleConfig updates go strictly through updateRoleConfig (admin-only)
    const mergedQuickSettings = allowQuickSettingsWrite
      ? mergeTimestampedObj_(serverState.quickSettings, body.quickSettings)
      : serverState.quickSettings;

    const nextState = {
      timers: mergedTimers,
      customTypes: mergedCustom,
      handover: mergedHandover,
      purgeMeta: purgeMeta,
      babyProfile: mergedBabyProfile,
      bagChecklist: mergedBagChecklist,
      diaperTracker: mergedDiaperTracker,
      roleConfig: mergedRoleConfig,
      quickSettings: mergedQuickSettings
    };

    const nextStateRows = serializeStateRows_(nextState);
    writeStatePatch_(stateSheet, stateIndex, nextStateRows);

    const clientBagChecklist = filterBagChecklistForClient_(mergedBagChecklist, hideTodoRead);
    const serverAuth = {
      supportsRoles: true,
      adminConfigured: adminConfigured,
      isAdmin: isAdmin
    };

    // 4. Authoritative record digest & lightweight unchanged response when client is up-to-date
    const allKeys = Object.keys(serverMap);

    var clientHasKnownDigest = body.knownMaxUpdatedAt !== undefined && body.knownRecordCount !== undefined;
    var isRecordsUnchanged = !dirtyRecords &&
      clientHasKnownDigest &&
      Number(body.knownRecordCount) === allKeys.length &&
      Number(body.knownMaxUpdatedAt) === serverMaxUpdatedAt &&
      Number(body.knownPurgedAt || 0) === (Number(purgeMeta.purgedAt) || 0);

    if (isRecordsUnchanged) {
      return jsonOut({
        ok: true,
        version: APP_BACKEND_VERSION,
        serverTime: Date.now(),
        recordsUnchanged: true,
        serverRecordCount: allKeys.length,
        serverMaxUpdatedAt: serverMaxUpdatedAt,
        timers: mergedTimers,
        customTypes: mergedCustom,
        handover: mergedHandover,
        babyProfile: mergedBabyProfile,
        bagChecklist: clientBagChecklist,
        diaperTracker: mergedDiaperTracker,
        roleConfig: mergedRoleConfig,
        quickSettings: mergedQuickSettings,
        serverAuth: serverAuth,
        purgeMeta: purgeMeta,
        conflictWarning: timerMergeRes.conflictWarning || ''
      });
    }

    const allRecords = allKeys.map(function (k) { return serverMap[k]; });
    return jsonOut({
      ok: true,
      version: APP_BACKEND_VERSION,
      serverTime: Date.now(),
      recordsUnchanged: false,
      serverRecordCount: allKeys.length,
      serverMaxUpdatedAt: serverMaxUpdatedAt,
      records: allRecords,
      timers: mergedTimers,
      customTypes: mergedCustom,
      handover: mergedHandover,
      babyProfile: mergedBabyProfile,
      bagChecklist: clientBagChecklist,
      diaperTracker: mergedDiaperTracker,
      roleConfig: mergedRoleConfig,
      quickSettings: mergedQuickSettings,
      serverAuth: serverAuth,
      purgeMeta: purgeMeta,
      conflictWarning: timerMergeRes.conflictWarning || ''
    });
  } catch (err) {
    return jsonOut({ ok: false, error: '同步處理失敗：' + String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

/* ==========================================================================
   Drive Folder Helpers
   ========================================================================== */

function getOrCreateFolderByName_(folderName) {
  var it = DriveApp.getFoldersByName(folderName);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(folderName);
}

function writeJsonFileInFolder_(folder, fileName, dataObj) {
  var content = JSON.stringify(dataObj);
  var existing = folder.getFilesByName(fileName);
  if (existing.hasNext()) {
    var file = existing.next();
    file.setContent(content);
    return file;
  }
  return folder.createFile(fileName, content, MimeType.PLAIN_TEXT);
}

function readJsonFileInFolder_(folder, fileName) {
  var existing = folder.getFilesByName(fileName);
  if (!existing.hasNext()) return null;
  try {
    var text = existing.next().getBlob().getDataAsString('UTF-8');
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

/* ==========================================================================
   v1.2 Private Soothing Audio Library (Google Drive: BB成長記錄_安撫音檔)
   ========================================================================== */

function guessAudioMimeType_(fileName, fallbackMime) {
  var m = String(fallbackMime || '').toLowerCase();
  if (m.indexOf('audio/') === 0) return m;
  var lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.aac')) return 'audio/aac';
  return m || 'audio/mpeg';
}

function isSupportedAudioFile_(file) {
  var name = String(file.getName() || '').toLowerCase();
  var mime = String(file.getMimeType() || '').toLowerCase();
  if (mime.indexOf('audio/') === 0) return true;
  if (/\.(mp3|m4a|wav|ogg|webm|aac|mp4|caf)$/i.test(name)) return true;
  return false;
}

function findAudioFileInFolder_(folder, fileId) {
  var targetId = String(fileId || '').trim();
  if (!targetId) return null;
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (f.getId() === targetId) return f;
  }
  return null;
}

function handleListAudio_() {
  try {
    var folder = getOrCreateFolderByName_(AUDIO_FOLDER_NAME);
    var files = folder.getFiles();
    var list = [];

    while (files.hasNext()) {
      var f = files.next();
      if (!isSupportedAudioFile_(f)) continue;
      var name = f.getName() || '未命名音檔';
      list.push({
        fileId: f.getId(),
        name: name,
        mimeType: guessAudioMimeType_(name, f.getMimeType()),
        sizeBytes: f.getSize(),
        updatedAt: f.getLastUpdated().getTime(),
        description: f.getDescription() || ''
      });
    }

    list.sort(function (a, b) {
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    return jsonOut({
      ok: true,
      version: APP_BACKEND_VERSION,
      folderName: AUDIO_FOLDER_NAME,
      files: list
    });
  } catch (err) {
    return jsonOut({ ok: false, error: '讀取 Google Drive 安撫音檔清單失敗：' + String(err && err.message ? err.message : err) });
  }
}

function handleUploadAudio_(body) {
  try {
    var b64 = String(body.base64 || '');
    if (!b64) return jsonOut({ ok: false, error: '音檔內容不完整' });
    // Base64 length rough check before decoding
    if (b64.length > Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 1024) {
      return jsonOut({ ok: false, error: '音檔體積超過 7 MB 上限，請縮短錄音或壓縮 MP3 後再上傳' });
    }

    var bytes = Utilities.base64Decode(b64);
    if (bytes.length > MAX_AUDIO_BYTES) {
      return jsonOut({ ok: false, error: '音檔超過 7 MB 上限，請壓縮後再上傳' });
    }

    var folder = getOrCreateFolderByName_(AUDIO_FOLDER_NAME);
    var rawName = String(body.fileName || ('soothe_' + Date.now() + '.webm')).replace(/[\\/:*?"<>|]/g, '_').trim();
    if (!rawName) rawName = 'soothe_' + Date.now() + '.webm';
    var mimeType = guessAudioMimeType_(rawName, body.mimeType);

    var existing = folder.getFilesByName(rawName);
    var file;
    var blob = Utilities.newBlob(bytes, mimeType, rawName);
    if (existing.hasNext()) {
      // Avoid overwriting a different recording with same name: replace cleanly if clipId matches, otherwise suffix
      var prev = existing.next();
      var clipId = String(body.clipId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (clipId && (prev.getDescription() || '').indexOf('clipId:' + clipId) !== -1) {
        prev.setTrashed(true);
        file = folder.createFile(blob);
      } else {
        var dotIdx = rawName.lastIndexOf('.');
        var uniqueName = dotIdx > 0
          ? rawName.slice(0, dotIdx) + '_' + String(Date.now()).slice(-4) + rawName.slice(dotIdx)
          : rawName + '_' + String(Date.now()).slice(-4);
        file = folder.createFile(Utilities.newBlob(bytes, mimeType, uniqueName));
      }
    } else {
      file = folder.createFile(blob);
    }

    var metaDesc = [
      body.clipId ? 'clipId:' + String(body.clipId).replace(/[^a-zA-Z0-9_-]/g, '') : '',
      body.durationSec ? 'dur:' + Math.round(Number(body.durationSec) || 0) : '',
      body.deviceName ? 'by:' + String(body.deviceName).slice(0, 20) : ''
    ].filter(Boolean).join('|');
    if (metaDesc) file.setDescription(metaDesc);

    return jsonOut({
      ok: true,
      version: APP_BACKEND_VERSION,
      folderName: AUDIO_FOLDER_NAME,
      fileId: file.getId(),
      name: file.getName(),
      mimeType: guessAudioMimeType_(file.getName(), file.getMimeType()),
      sizeBytes: file.getSize(),
      updatedAt: file.getLastUpdated().getTime()
    });
  } catch (err) {
    return jsonOut({ ok: false, error: '上傳音檔至 Google Drive 失敗：' + String(err && err.message ? err.message : err) });
  }
}

function handleGetAudio_(body) {
  try {
    var fileId = String(body.fileId || '').trim();
    if (!fileId) return jsonOut({ ok: false, error: '缺少音檔編號' });
    var folder = getOrCreateFolderByName_(AUDIO_FOLDER_NAME);
    // Strict folder check so only files inside BB成長記錄_安撫音檔 can be retrieved
    var file = findAudioFileInFolder_(folder, fileId);
    if (!file) return jsonOut({ ok: false, error: '喺「' + AUDIO_FOLDER_NAME + '」搵唔到該音檔' });

    if (file.getSize() > MAX_AUDIO_BYTES) {
      return jsonOut({ ok: false, error: '該音檔超過 7 MB，無法經同步讀取，建議轉為 128kbps MP3 或 15–60 秒循環段' });
    }

    var mimeType = guessAudioMimeType_(file.getName(), file.getMimeType());
    var base64 = Utilities.base64Encode(file.getBlob().getBytes());
    return jsonOut({
      ok: true,
      fileId: file.getId(),
      name: file.getName(),
      mimeType: mimeType,
      sizeBytes: file.getSize(),
      dataUrl: 'data:' + mimeType + ';base64,' + base64
    });
  } catch (err) {
    return jsonOut({ ok: false, error: '讀取雲端音檔失敗：' + String(err && err.message ? err.message : err) });
  }
}

function handleDeleteAudio_(body) {
  try {
    var fileId = String(body.fileId || '').trim();
    if (!fileId) return jsonOut({ ok: false, error: '缺少音檔編號' });
    var folder = getOrCreateFolderByName_(AUDIO_FOLDER_NAME);
    var file = findAudioFileInFolder_(folder, fileId);
    if (!file) return jsonOut({ ok: false, error: '搵唔到該雲端音檔（可能已被刪除）' });
    file.setTrashed(true);
    return jsonOut({ ok: true, fileId: fileId });
  } catch (err) {
    return jsonOut({ ok: false, error: '刪除雲端音檔失敗：' + String(err && err.message ? err.message : err) });
  }
}

/* ==========================================================================
   Cold Archive & Cloud Snapshot Backup (Google Drive: BB成長記錄_雲端資料庫)
   ========================================================================== */

function saveCloudSnapshotInternal_(ss, deviceName) {
  var recSheet = ensureRecordsSheet_(ss);
  var stateSheet = ensureStateSheet_(ss);
  var growthSheet = ensureGrowthSheet_(ss);

  var recMap = readRecordsMap_(recSheet);
  var growthMap = readGrowthMap_(growthSheet);
  var stateObj = readState_(stateSheet);

  var activeRecords = Object.keys(recMap).map(function (k) { return recMap[k]; }).filter(function (r) {
    return r && !r.deletedAt;
  });
  var activeGrowth = Object.keys(growthMap).map(function (k) { return growthMap[k]; }).filter(function (g) {
    return g && !g.deletedAt;
  });

  var now = Date.now();
  var snapshot = {
    version: APP_BACKEND_VERSION,
    exportedAt: now,
    exportedBy: String(deviceName || '未命名裝置').slice(0, 24),
    recordCount: activeRecords.length,
    growthCount: activeGrowth.length,
    records: activeRecords,
    growth: activeGrowth,
    state: stateObj
  };

  var folder = getOrCreateFolderByName_(CLOUD_DB_FOLDER_NAME);
  writeJsonFileInFolder_(folder, BACKUP_FILE_NAME, snapshot);
  return {
    fileName: BACKUP_FILE_NAME,
    updatedAt: now,
    recordCount: activeRecords.length,
    growthCount: activeGrowth.length
  };
}

function mergeMonthlyArchivesToDrive_(oldRecordsList) {
  if (!oldRecordsList || oldRecordsList.length === 0) return [];
  var tz = Session.getScriptTimeZone() || 'Asia/Hong_Kong';
  var byMonth = {};

  for (var i = 0; i < oldRecordsList.length; i++) {
    var rec = oldRecordsList[i];
    if (!rec || !rec.id || rec.deletedAt) continue;
    var refTs = Number(rec.endTime || rec.timestamp) || Date.now();
    var monthKey = Utilities.formatDate(new Date(refTs), tz, 'yyyy-MM');
    if (!byMonth[monthKey]) byMonth[monthKey] = [];
    byMonth[monthKey].push(rec);
  }

  var folder = getOrCreateFolderByName_(CLOUD_DB_FOLDER_NAME);
  var months = Object.keys(byMonth).sort();
  var now = Date.now();

  for (var m = 0; m < months.length; m++) {
    var month = months[m];
    var fileName = 'archive-' + month + '.json';
    var prev = readJsonFileInFolder_(folder, fileName);
    var mergedMap = {};

    if (prev && Array.isArray(prev.records)) {
      for (var p = 0; p < prev.records.length; p++) {
        var pr = prev.records[p];
        if (pr && pr.id) mergedMap[pr.id] = pr;
      }
    }

    var incoming = byMonth[month];
    for (var j = 0; j < incoming.length; j++) {
      var nr = incoming[j];
      var existing = mergedMap[nr.id];
      if (!existing || (Number(nr.updatedAt) || 0) >= (Number(existing.updatedAt) || 0)) {
        mergedMap[nr.id] = nr;
      }
    }

    var mergedList = Object.keys(mergedMap).map(function (k) { return mergedMap[k]; });
    mergedList.sort(function (a, b) { return (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0); });

    writeJsonFileInFolder_(folder, fileName, {
      version: APP_BACKEND_VERSION,
      month: month,
      updatedAt: now,
      count: mergedList.length,
      records: mergedList
    });
  }

  return months;
}

function handleArchivePurge_(body) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var recSheet = ensureRecordsSheet_(ss);
  var stateSheet = ensureStateSheet_(ss);
  var preState = readState_(stateSheet);
  var denied = requireAdminIfLocked_(body, preState);
  if (denied) return denied;

  var serverMap = readRecordsMap_(recSheet);
  if (Array.isArray(body.records)) {
    for (var i = 0; i < body.records.length; i++) {
      var item = body.records[i];
      if (!item || typeof item.id !== 'string' || !item.id) continue;
      var ex = serverMap[item.id];
      if (!ex || (Number(item.updatedAt) || 0) > (Number(ex.updatedAt) || 0)) {
        serverMap[item.id] = item;
      }
    }
    writeRecordsMap_(recSheet, serverMap);
  }

  var saveToDrive = body.saveToDrive !== false;
  var backupInfo = null;
  if (saveToDrive) {
    backupInfo = saveCloudSnapshotInternal_(ss, body.deviceName);
  }

  var serverState = readState_(stateSheet);
  var cutoffMs = Number(body.cutoffMs) || 0;
  var now = Date.now();

  var keptMap = {};
  var toArchiveOld = [];
  var removedOld = 0;
  var removedDeleted = 0;

  Object.keys(serverMap).forEach(function (k) {
    var rec = serverMap[k];
    if (!rec) return;
    if (rec.deletedAt) {
      removedDeleted += 1;
      return;
    }
    var refTs = Number(rec.endTime || rec.timestamp) || 0;
    if (cutoffMs > 0 && refTs < cutoffMs) {
      removedOld += 1;
      toArchiveOld.push(rec);
      return;
    }
    keptMap[k] = rec;
  });

  var archivedMonths = [];
  if (saveToDrive && toArchiveOld.length > 0) {
    archivedMonths = mergeMonthlyArchivesToDrive_(toArchiveOld);
  }

  writeRecordsMap_(recSheet, keptMap);

  var newPurgeMeta = {
    purgedAt: now,
    cutoffMs: cutoffMs,
    by: String(body.deviceName || '未命名裝置').slice(0, 24)
  };
  var mergedDiaperOnPurge = mergeDiaperTracker_(serverState.diaperTracker, body.diaperTracker);
  writeState_(stateSheet, {
    timers: serverState.timers || {},
    customTypes: serverState.customTypes || [],
    handover: serverState.handover || { text: '', author: '', done: false, updatedAt: 0 },
    purgeMeta: newPurgeMeta,
    babyProfile: serverState.babyProfile || { birthDate: '', sex: 'boy', updatedAt: 0 },
    bagChecklist: serverState.bagChecklist || null,
    diaperTracker: mergedDiaperOnPurge,
    roleConfig: normalizeRoleConfig_(serverState.roleConfig),
    quickSettings: serverState.quickSettings || null
  });

  var keptList = Object.keys(keptMap).map(function (k) { return keptMap[k]; });
  return jsonOut({
    ok: true,
    version: APP_BACKEND_VERSION,
    serverTime: now,
    records: keptList,
    diaperTracker: mergedDiaperOnPurge,
    purgeMeta: newPurgeMeta,
    removedOldCount: removedOld,
    removedDeletedCount: removedDeleted,
    archivedMonths: archivedMonths,
    backupInfo: backupInfo
  });
}

function handleCloudBackup_(body) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var stateSheet = ensureStateSheet_(ss);
  var denied = requireAdminIfLocked_(body, readState_(stateSheet));
  if (denied) return denied;
  var backupInfo = saveCloudSnapshotInternal_(ss, body.deviceName);
  return jsonOut({
    ok: true,
    version: APP_BACKEND_VERSION,
    folderName: CLOUD_DB_FOLDER_NAME,
    fileName: backupInfo.fileName,
    updatedAt: backupInfo.updatedAt,
    recordCount: backupInfo.recordCount,
    growthCount: backupInfo.growthCount
  });
}

function handleGetCloudBackup_(body) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var stateSheet = ensureStateSheet_(ss);
  var denied = requireAdminIfLocked_(body, readState_(stateSheet));
  if (denied) return denied;
  var folder = getOrCreateFolderByName_(CLOUD_DB_FOLDER_NAME);
  var parsed = readJsonFileInFolder_(folder, BACKUP_FILE_NAME);
  if (!parsed || !Array.isArray(parsed.records)) {
    return jsonOut({ ok: false, error: 'Google Drive「' + CLOUD_DB_FOLDER_NAME + '」內尚未有 ' + BACKUP_FILE_NAME + ' 備份檔' });
  }
  return jsonOut({
    ok: true,
    version: APP_BACKEND_VERSION,
    folderName: CLOUD_DB_FOLDER_NAME,
    fileName: BACKUP_FILE_NAME,
    snapshot: parsed
  });
}

function handleListArchives_() {
  var folder = getOrCreateFolderByName_(CLOUD_DB_FOLDER_NAME);
  var files = folder.getFiles();
  var archives = [];
  var backupMeta = null;

  while (files.hasNext()) {
    var f = files.next();
    var name = f.getName() || '';
    var m = name.match(/^archive-(\d{4}-\d{2})\.json$/);
    if (m) {
      archives.push({
        month: m[1],
        fileName: name,
        updatedAt: f.getLastUpdated().getTime(),
        sizeBytes: f.getSize()
      });
    } else if (name === BACKUP_FILE_NAME) {
      backupMeta = {
        fileName: name,
        updatedAt: f.getLastUpdated().getTime(),
        sizeBytes: f.getSize()
      };
    }
  }

  archives.sort(function (a, b) {
    return a.month < b.month ? 1 : (a.month > b.month ? -1 : 0);
  });

  return jsonOut({
    ok: true,
    folderName: CLOUD_DB_FOLDER_NAME,
    archives: archives,
    backupMeta: backupMeta
  });
}

function handleGetArchive_(body) {
  var month = String(body.month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return jsonOut({ ok: false, error: '月份格式無效（須為 YYYY-MM）' });
  }
  var folder = getOrCreateFolderByName_(CLOUD_DB_FOLDER_NAME);
  var fileName = 'archive-' + month + '.json';
  var parsed = readJsonFileInFolder_(folder, fileName);
  if (!parsed || !Array.isArray(parsed.records)) {
    return jsonOut({ ok: false, error: '雲端搵唔到 ' + month + ' 嘅封存檔' });
  }
  return jsonOut({
    ok: true,
    month: month,
    updatedAt: Number(parsed.updatedAt) || Date.now(),
    records: parsed.records
  });
}

/* ==========================================================================
   Growth Tab Sync (HK Vaccines, Milestones, Solid Foods)
   ========================================================================== */

function handleSyncGrowth_(body) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureGrowthSheet_(ss);
  var index = readGrowthIndex_(sheet);
  var serverMap = index.map;
  var incoming = Array.isArray(body.items) ? body.items : [];
  var updatedIdsMap = {};
  var addedIdsMap = {};
  var dirty = false;

  for (var i = 0; i < incoming.length; i++) {
    var item = incoming[i];
    if (!item || typeof item.id !== 'string' || !item.id) continue;
    var incUpd = Number(item.updatedAt) || 0;
    var prev = serverMap[item.id];
    if (!prev || incUpd > (Number(prev.updatedAt) || 0)) {
      serverMap[item.id] = item;
      if (Object.prototype.hasOwnProperty.call(index.rowById, item.id)) {
        updatedIdsMap[item.id] = true;
      } else {
        addedIdsMap[item.id] = true;
      }
      dirty = true;
    }
  }

  if (dirty) {
    applyGrowthPatch_(sheet, index, updatedIdsMap, addedIdsMap);
  }

  var allItems = Object.keys(serverMap).map(function (k) { return serverMap[k]; });
  return jsonOut({
    ok: true,
    serverTime: Date.now(),
    items: allItems
  });
}

/* ==========================================================================
   Sheets Helpers (Records / State / Growth)
   ========================================================================== */

function ensureRecordsSheet_(ss) {
  var sheet = ss.getSheetByName(SHEET_RECORDS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_RECORDS);
    sheet.appendRow(['id', 'category', 'localDate', 'localTime', 'summary', 'updatedAt', 'deletedAt', 'json']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureStateSheet_(ss) {
  var sheet = ss.getSheetByName(SHEET_STATE);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_STATE);
    sheet.appendRow(['key', 'json']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureGrowthSheet_(ss) {
  var sheet = ss.getSheetByName(SHEET_GROWTH);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_GROWTH);
    sheet.appendRow(['id', 'kind', 'date', 'title', 'status', 'updatedAt', 'deletedAt', 'json']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function writeRowPatches_(sheet, updates, newRows, colCount, lastRow, headerRow) {
  var safeLastRow = Number(lastRow) || 0;
  if ((updates.length > 0 || newRows.length > 0) && safeLastRow < 1 && headerRow) {
    sheet.getRange(1, 1, 1, colCount).setValues([headerRow]);
    safeLastRow = 1;
  }

  if (updates.length > 0) {
    updates.sort(function (a, b) { return a.row - b.row; });
    var runStart = updates[0].row;
    var runRows = [updates[0].values];

    for (var i = 1; i < updates.length; i++) {
      if (updates[i].row === runStart + runRows.length) {
        runRows.push(updates[i].values);
      } else {
        sheet.getRange(runStart, 1, runRows.length, colCount).setValues(runRows);
        runStart = updates[i].row;
        runRows = [updates[i].values];
      }
    }
    sheet.getRange(runStart, 1, runRows.length, colCount).setValues(runRows);
  }

  if (newRows.length > 0) {
    sheet.getRange(safeLastRow + 1, 1, newRows.length, colCount).setValues(newRows);
  }
}

function formatRecordRow_(rec, tz) {
  var d = new Date(Number(rec.timestamp) || Date.now());
  var dateStr = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  var timeStr = Utilities.formatDate(d, tz, 'HH:mm');
  var summary = buildRowSummary_(rec);
  return [
    rec.id,
    rec.category || '',
    dateStr,
    timeStr,
    summary,
    Number(rec.updatedAt) || 0,
    rec.deletedAt ? Number(rec.deletedAt) : '',
    JSON.stringify(rec)
  ];
}

function readRecordsIndex_(sheet) {
  var map = {};
  var rowById = {};
  var maxUpdatedAt = 0;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return { map: map, rowById: rowById, lastRow: lastRow, maxUpdatedAt: 0 };
  }
  var values = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
  for (var i = 0; i < values.length; i++) {
    var jsonStr = values[i][7];
    if (!jsonStr) continue;
    try {
      var rec = JSON.parse(jsonStr);
      if (rec && rec.id) {
        var upd = Number(rec.updatedAt) || 0;
        var prev = map[rec.id];
        if (!prev || upd >= (Number(prev.updatedAt) || 0)) {
          map[rec.id] = rec;
          rowById[rec.id] = i + 2;
        }
        if (upd > maxUpdatedAt) maxUpdatedAt = upd;
      }
    } catch (_) {}
  }
  return { map: map, rowById: rowById, lastRow: lastRow, maxUpdatedAt: maxUpdatedAt };
}

function readRecordsMap_(sheet) {
  return readRecordsIndex_(sheet).map;
}

function applyRecordsPatch_(sheet, index, updatedIdsMap, addedIdsMap) {
  var tz = Session.getScriptTimeZone() || 'Asia/Hong_Kong';
  var updates = [];
  var newRows = [];
  var updatedKeys = Object.keys(updatedIdsMap);
  var addedKeys = Object.keys(addedIdsMap);

  for (var i = 0; i < updatedKeys.length; i++) {
    var uid = updatedKeys[i];
    var rowNum = index.rowById[uid];
    if (rowNum) {
      updates.push({ row: rowNum, values: formatRecordRow_(index.map[uid], tz) });
    }
  }
  for (var j = 0; j < addedKeys.length; j++) {
    var aid = addedKeys[j];
    newRows.push(formatRecordRow_(index.map[aid], tz));
  }

  writeRowPatches_(
    sheet,
    updates,
    newRows,
    8,
    index.lastRow,
    ['id', 'category', 'localDate', 'localTime', 'summary', 'updatedAt', 'deletedAt', 'json']
  );
}

function writeRecordsMap_(sheet, map) {
  var list = Object.keys(map).map(function (k) { return map[k]; });
  list.sort(function (a, b) { return (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0); });

  var tz = Session.getScriptTimeZone() || 'Asia/Hong_Kong';
  var rows = list.map(function (rec) { return formatRecordRow_(rec, tz); });

  sheet.clearContents();
  sheet.appendRow(['id', 'category', 'localDate', 'localTime', 'summary', 'updatedAt', 'deletedAt', 'json']);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, 8).setValues(rows);
  }
}

function formatGrowthRow_(it) {
  return [
    it.id,
    it.kind || '',
    it.date || '',
    it.title || it.foodName || '',
    it.deletedAt ? '[已刪除]' : (it.status || it.reaction || ''),
    Number(it.updatedAt) || 0,
    it.deletedAt ? Number(it.deletedAt) : '',
    JSON.stringify(it)
  ];
}

function readGrowthIndex_(sheet) {
  var map = {};
  var rowById = {};
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return { map: map, rowById: rowById, lastRow: lastRow };
  }
  var values = sheet.getRange(2, 1, lastRow - 1, 8).getValues();
  for (var i = 0; i < values.length; i++) {
    var jsonStr = values[i][7];
    if (!jsonStr) continue;
    try {
      var item = JSON.parse(jsonStr);
      if (item && item.id) {
        var upd = Number(item.updatedAt) || 0;
        var prev = map[item.id];
        if (!prev || upd >= (Number(prev.updatedAt) || 0)) {
          map[item.id] = item;
          rowById[item.id] = i + 2;
        }
      }
    } catch (_) {}
  }
  return { map: map, rowById: rowById, lastRow: lastRow };
}

function readGrowthMap_(sheet) {
  return readGrowthIndex_(sheet).map;
}

function applyGrowthPatch_(sheet, index, updatedIdsMap, addedIdsMap) {
  var updates = [];
  var newRows = [];
  var updatedKeys = Object.keys(updatedIdsMap);
  var addedKeys = Object.keys(addedIdsMap);

  for (var i = 0; i < updatedKeys.length; i++) {
    var uid = updatedKeys[i];
    var rowNum = index.rowById[uid];
    if (rowNum) {
      updates.push({ row: rowNum, values: formatGrowthRow_(index.map[uid]) });
    }
  }
  for (var j = 0; j < addedKeys.length; j++) {
    var aid = addedKeys[j];
    newRows.push(formatGrowthRow_(index.map[aid]));
  }

  writeRowPatches_(
    sheet,
    updates,
    newRows,
    8,
    index.lastRow,
    ['id', 'kind', 'date', 'title', 'status', 'updatedAt', 'deletedAt', 'json']
  );
}

function writeGrowthMap_(sheet, map) {
  var list = Object.keys(map).map(function (k) { return map[k]; });
  list.sort(function (a, b) { return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0); });

  var rows = list.map(formatGrowthRow_);

  sheet.clearContents();
  sheet.appendRow(['id', 'kind', 'date', 'title', 'status', 'updatedAt', 'deletedAt', 'json']);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, 8).setValues(rows);
  }
}

function buildRowSummary_(r) {
  if (r.deletedAt) return '[已刪除]';
  if (r.category === 'feed') return (r.amountMl > 0 ? r.amountMl + 'ml' : '親餵') + (r.note ? ' ' + r.note : '');
  if (r.category === 'sleep') return '瞓覺 ' + Math.round((Number(r.durationSec) || 0) / 60) + '分';
  if (r.category === 'diaper') return '換片:' + (r.diaperType || '') + (r.poopColor ? '(' + r.poopColor + ')' : '');
  if (r.category === 'health') {
    var p = [];
    if (r.tempC) p.push(r.tempC + '°C');
    if (r.weightKg) p.push(r.weightKg + 'kg');
    if (r.heightCm) p.push(r.heightCm + 'cm');
    if (r.headCm) p.push('頭' + r.headCm + 'cm');
    return p.join(' ');
  }
  return (r.subLabel || r.subType || '更多') + (r.detailText ? ' ' + r.detailText : '');
}

function readStateWithRaw_(sheet) {
  var result = {
    timers: {},
    customTypes: [],
    handover: { text: '', author: '', done: false, updatedAt: 0 },
    purgeMeta: { purgedAt: 0, cutoffMs: 0 },
    babyProfile: { birthDate: '', sex: 'boy', updatedAt: 0 },
    bagChecklist: null,
    diaperTracker: null,
    roleConfig: normalizeRoleConfig_(null),
    quickSettings: null
  };
  var rowByKey = {};
  var rawByKey = {};
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return { state: result, rowByKey: rowByKey, rawByKey: rawByKey, lastRow: lastRow };
  }
  var vals = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (var i = 0; i < vals.length; i++) {
    var key = vals[i][0];
    var raw = vals[i][1];
    if (typeof key === 'string' && key) {
      rowByKey[key] = i + 2;
      rawByKey[key] = raw === undefined || raw === null ? '' : String(raw);
    }
    try {
      if (key === 'timers' && raw) result.timers = JSON.parse(raw);
      if (key === 'customTypes' && raw) result.customTypes = JSON.parse(raw);
      if (key === 'handover' && raw) result.handover = JSON.parse(raw);
      if (key === 'purgeMeta' && raw) result.purgeMeta = JSON.parse(raw);
      if (key === 'babyProfile' && raw) result.babyProfile = JSON.parse(raw);
      if (key === 'bagChecklist' && raw) result.bagChecklist = JSON.parse(raw);
      if (key === 'diaperTracker' && raw) result.diaperTracker = JSON.parse(raw);
      if (key === 'roleConfig' && raw) result.roleConfig = normalizeRoleConfig_(JSON.parse(raw));
      if (key === 'quickSettings' && raw) result.quickSettings = JSON.parse(raw);
    } catch (_) {}
  }
  return { state: result, rowByKey: rowByKey, rawByKey: rawByKey, lastRow: lastRow };
}

function readState_(sheet) {
  return readStateWithRaw_(sheet).state;
}

function serializeStateRows_(state) {
  return [
    ['timers', JSON.stringify((state && state.timers) || {})],
    ['customTypes', JSON.stringify((state && state.customTypes) || [])],
    ['handover', JSON.stringify((state && state.handover) || { text: '', author: '', done: false, updatedAt: 0 })],
    ['purgeMeta', JSON.stringify((state && state.purgeMeta) || { purgedAt: 0, cutoffMs: 0 })],
    ['babyProfile', JSON.stringify((state && state.babyProfile) || { birthDate: '', sex: 'boy', updatedAt: 0 })],
    ['bagChecklist', JSON.stringify((state && state.bagChecklist) || null)],
    ['diaperTracker', JSON.stringify((state && state.diaperTracker) || null)],
    ['roleConfig', JSON.stringify(normalizeRoleConfig_(state && state.roleConfig))],
    ['quickSettings', JSON.stringify((state && state.quickSettings) || null)]
  ];
}

function isStateEqual_(prev, next) {
  var a = serializeStateRows_(prev);
  var b = serializeStateRows_(next);
  for (var i = 0; i < a.length; i++) {
    if (a[i][1] !== b[i][1]) return false;
  }
  return true;
}

function writeStatePatch_(sheet, index, nextRows) {
  var updates = [];
  var newRows = [];
  for (var i = 0; i < nextRows.length; i++) {
    var key = nextRows[i][0];
    var val = nextRows[i][1];
    if (Object.prototype.hasOwnProperty.call(index.rowByKey, key)) {
      if (index.rawByKey[key] !== val) {
        updates.push({ row: index.rowByKey[key], values: [key, val] });
      }
    } else {
      newRows.push([key, val]);
    }
  }
  if (updates.length > 0 || newRows.length > 0) {
    writeRowPatches_(sheet, updates, newRows, 2, index.lastRow, ['key', 'json']);
    return true;
  }
  return false;
}

function writeState_(sheet, state) {
  var rows = serializeStateRows_(state);
  sheet.clearContents();
  sheet.appendRow(['key', 'json']);
  sheet.getRange(2, 1, rows.length, 2).setValues(rows);
}

/* ==========================================================================
   v1.5.8 2-Tier Admin/Family Auth Helpers (Password stored in Script Properties)
   ========================================================================== */

function getAdminPassword_() {
  try {
    var prop = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
    if (prop && String(prop).trim()) return String(prop).trim();
  } catch (_) {}
  return String(ADMIN_PASSWORD || '').trim();
}

function constantTimeEqual_(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  var len = Math.max(sa.length, sb.length);
  var diff = sa.length ^ sb.length;
  for (var i = 0; i < len; i++) {
    var ca = i < sa.length ? sa.charCodeAt(i) : 0;
    var cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function computeAdminToken_(adminPwd) {
  var raw = String(adminPwd || '') + '::' + String(FAMILY_SECRET || '') + '::bb_admin_v1';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var v = (bytes[i] + 256) % 256;
    hex += (v < 16 ? '0' : '') + v.toString(16);
  }
  return hex;
}

function isAdminRequest_(body) {
  var adminPwd = getAdminPassword_();
  if (!adminPwd || !body) return false;
  var expectedToken = computeAdminToken_(adminPwd);
  if (body.adminToken && constantTimeEqual_(String(body.adminToken).trim(), expectedToken)) return true;
  if (body.adminPassword && constantTimeEqual_(String(body.adminPassword).trim(), adminPwd)) return true;
  return false;
}

function normalizeRoleConfig_(raw) {
  var p = raw && typeof raw === 'object' ? raw : {};
  var upd = Number(p.updatedAt);
  return {
    enabled: p.enabled === true,
    lockSync: p.lockSync !== false,
    hideQuickSettings: p.hideQuickSettings !== false,
    diaperReadOnly: p.diaperReadOnly !== false,
    hideNewbornTodo: p.hideNewbornTodo !== false,
    updatedAt: isFinite(upd) && upd > 0 ? Math.floor(upd) : 0
  };
}

function requireAdminIfLocked_(body, serverState) {
  var adminPwd = getAdminPassword_();
  if (!adminPwd) return null;
  var cfg = normalizeRoleConfig_(serverState && serverState.roleConfig);
  if (cfg.enabled && cfg.lockSync && !isAdminRequest_(body)) {
    return jsonOut({ ok: false, code: 'ADMIN_REQUIRED', error: '此操作僅限管理員執行' });
  }
  return null;
}

function mergeBagChecklist_(serverBag, clientBag, allowTodoWrite) {
  var merged = mergeTimestampedObj_(serverBag, clientBag);
  if (!allowTodoWrite && merged && typeof merged === 'object') {
    var sOk = serverBag && typeof serverBag === 'object';
    return {
      activeScenario: merged.activeScenario,
      lists: merged.lists,
      newbornTodos: (sOk && Array.isArray(serverBag.newbornTodos)) ? serverBag.newbornTodos : [],
      newbornTodosInitialized: sOk ? Boolean(serverBag.newbornTodosInitialized) : false,
      updatedAt: Number(merged.updatedAt) || (sOk ? Number(serverBag.updatedAt) : 0) || 0
    };
  }
  return merged;
}

function filterBagChecklistForClient_(bag, hideTodos) {
  if (!hideTodos || !bag || typeof bag !== 'object') return bag;
  return {
    activeScenario: bag.activeScenario,
    lists: bag.lists,
    newbornTodos: [],
    newbornTodosInitialized: true,
    updatedAt: Number(bag.updatedAt) || 0
  };
}

function handleVerifyAdmin_(body) {
  var adminPwd = getAdminPassword_();
  if (!adminPwd) {
    return jsonOut({
      ok: false,
      code: 'ADMIN_NOT_CONFIGURED',
      error: 'Apps Script 尚未設定 ADMIN_PASSWORD（請到「專案設定 → 指令碼屬性」新增）',
      serverAuth: { supportsRoles: true, adminConfigured: false, isAdmin: false }
    });
  }
  if (!isAdminRequest_(body)) {
    return jsonOut({
      ok: false,
      code: 'ADMIN_PASSWORD_INVALID',
      error: '管理員密碼錯誤',
      serverAuth: { supportsRoles: true, adminConfigured: true, isAdmin: false }
    });
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var serverState = readState_(ensureStateSheet_(ss));
  return jsonOut({
    ok: true,
    version: APP_BACKEND_VERSION,
    adminToken: computeAdminToken_(adminPwd),
    roleConfig: normalizeRoleConfig_(serverState.roleConfig),
    quickSettings: serverState.quickSettings || null,
    bagChecklist: serverState.bagChecklist || null,
    serverAuth: { supportsRoles: true, adminConfigured: true, isAdmin: true }
  });
}

function handleUpdateRoleConfig_(body) {
  var adminPwd = getAdminPassword_();
  if (!adminPwd) {
    return jsonOut({
      ok: false,
      code: 'ADMIN_NOT_CONFIGURED',
      error: 'Apps Script 尚未設定 ADMIN_PASSWORD',
      serverAuth: { supportsRoles: true, adminConfigured: false, isAdmin: false }
    });
  }
  if (!isAdminRequest_(body)) {
    return jsonOut({
      ok: false,
      code: 'ADMIN_REQUIRED',
      error: '需要管理員身分先可修改權限設定',
      serverAuth: { supportsRoles: true, adminConfigured: true, isAdmin: false }
    });
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var stateSheet = ensureStateSheet_(ss);
  var stateIndex = readStateWithRaw_(stateSheet);
  var serverState = stateIndex.state;
  var prevCfg = normalizeRoleConfig_(serverState.roleConfig);
  var incoming = normalizeRoleConfig_(body.roleConfig);
  var nextCfg = {
    enabled: incoming.enabled,
    lockSync: incoming.lockSync,
    hideQuickSettings: incoming.hideQuickSettings,
    diaperReadOnly: incoming.diaperReadOnly,
    hideNewbornTodo: incoming.hideNewbornTodo,
    updatedAt: Math.max(Date.now(), prevCfg.updatedAt + 1)
  };
  serverState.roleConfig = nextCfg;
  writeStatePatch_(stateSheet, stateIndex, [['roleConfig', JSON.stringify(nextCfg)]]);
  return jsonOut({
    ok: true,
    version: APP_BACKEND_VERSION,
    roleConfig: nextCfg,
    serverAuth: { supportsRoles: true, adminConfigured: true, isAdmin: true }
  });
}

function mergeTimestampedObj_(serverObj, clientObj) {
  var sOk = serverObj && typeof serverObj === 'object';
  var cOk = clientObj && typeof clientObj === 'object';
  if (!sOk && !cOk) return null;
  if (!sOk) return clientObj;
  if (!cOk) return serverObj;
  return (Number(clientObj.updatedAt) || 0) > (Number(serverObj.updatedAt) || 0) ? clientObj : serverObj;
}

function mergeHandover_(serverH, clientH) {
  var s = serverH && typeof serverH === 'object' ? serverH : { text: '', author: '', done: false, updatedAt: 0 };
  var c = clientH && typeof clientH === 'object' ? clientH : { text: '', author: '', done: false, updatedAt: 0 };
  return (Number(c.updatedAt) || 0) > (Number(s.updatedAt) || 0) ? c : s;
}

function mergeTimers_(serverTimers, clientTimers) {
  var out = {};
  var keys = ['feed', 'sleep'];
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var s = serverTimers && serverTimers[k] ? serverTimers[k] : { status: 'idle', startTime: null, endTime: null, updatedAt: 0 };
    var c = clientTimers && clientTimers[k] ? clientTimers[k] : { status: 'idle', startTime: null, endTime: null, updatedAt: 0 };
    out[k] = (Number(c.updatedAt) || 0) > (Number(s.updatedAt) || 0) ? c : s;
  }

  var conflictWarning = '';
  if (out.feed.status === 'running' && out.sleep.status === 'running') {
    var now = Date.now();
    if ((Number(out.feed.startTime) || 0) <= (Number(out.sleep.startTime) || 0)) {
      out.sleep = { status: 'idle', startTime: null, endTime: null, updatedAt: Math.max(now, (Number(out.sleep.updatedAt) || 0) + 1) };
      conflictWarning = '另一位家人正進行餵奶計時，已自動阻止同時開始瞓覺';
    } else {
      out.feed = { status: 'idle', startTime: null, endTime: null, updatedAt: Math.max(now, (Number(out.feed.updatedAt) || 0) + 1) };
      conflictWarning = '另一位家人正進行瞓覺計時，已自動阻止同時開始餵奶';
    }
  }

  return { timers: out, conflictWarning: conflictWarning };
}

function mergeCustomTypes_(serverList, clientList) {
  var map = {};
  var all = (Array.isArray(serverList) ? serverList : []).concat(Array.isArray(clientList) ? clientList : []);
  for (var i = 0; i < all.length; i++) {
    var item = all[i];
    if (!item || !item.id) continue;
    var prev = map[item.id];
    if (!prev || (Number(item.updatedAt) || 0) > (Number(prev.updatedAt) || 0)) {
      map[item.id] = item;
    }
  }
  return Object.keys(map).map(function (k) { return map[k]; });
}

function mergeDiaperTracker_(serverObj, clientObj) {
  var sOk = serverObj && typeof serverObj === 'object';
  var cOk = clientObj && typeof clientObj === 'object';
  if (!sOk && !cOk) return null;
  if (!sOk) return clientObj;
  if (!cOk) return serverObj;

  var prices = mergeCustomTypes_(serverObj.prices, clientObj.prices);
  var stocks = mergeCustomTypes_(serverObj.stocks, clientObj.stocks);
  var sUpd = Number(serverObj.updatedAt) || 0;
  var cUpd = Number(clientObj.updatedAt) || 0;
  var useClientTop = cUpd > sUpd;

  return {
    version: 1,
    autoDeduct: useClientTop ? clientObj.autoDeduct !== false : serverObj.autoDeduct !== false,
    activeStockId: useClientTop ? String(clientObj.activeStockId || '') : String(serverObj.activeStockId || clientObj.activeStockId || ''),
    updatedAt: Math.max(sUpd, cUpd),
    prices: prices,
    stocks: stocks
  };
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ==========================================================================
   Diaper Photo Upload & Retrieval (Google Drive: BB成長記錄_換片相片)
   ========================================================================== */

function handleUploadPhoto_(body) {
  try {
    var photoId = String(body.photoId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!photoId || !body.base64) return jsonOut({ ok: false, error: '相片資料不完整' });
    var folder = getOrCreateFolderByName_(PHOTO_FOLDER_NAME);
    var fileName = String(body.fileName || (photoId + '.jpg')).replace(/[\\/:*?"<>|]/g, '_');
    var existing = folder.getFilesByName(fileName);
    var file = existing.hasNext()
      ? existing.next()
      : folder.createFile(Utilities.newBlob(Utilities.base64Decode(String(body.base64)), String(body.mimeType || 'image/jpeg'), fileName));
    file.setDescription('photoId:' + photoId);
    return jsonOut({ ok: true, photoId: photoId, fileId: file.getId() });
  } catch (err) {
    return jsonOut({ ok: false, error: '上載相片至 Google Drive 失敗：' + String(err && err.message ? err.message : err) });
  }
}

function handleGetPhoto_(body) {
  try {
    var photoId = String(body.photoId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!photoId) return jsonOut({ ok: false, error: '缺少相片編號' });
    var folder = getOrCreateFolderByName_(PHOTO_FOLDER_NAME);
    var files = folder.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      if ((f.getDescription() || '').indexOf('photoId:' + photoId) !== -1 || (f.getName() || '').indexOf(photoId) !== -1) {
        return jsonOut({
          ok: true,
          photoId: photoId,
          fileId: f.getId(),
          dataUrl: 'data:' + (f.getMimeType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(f.getBlob().getBytes())
        });
      }
    }
    return jsonOut({ ok: false, error: '搵唔到該張相片' });
  } catch (err) {
    return jsonOut({ ok: false, error: '讀取相片失敗：' + String(err && err.message ? err.message : err) });
  }
}