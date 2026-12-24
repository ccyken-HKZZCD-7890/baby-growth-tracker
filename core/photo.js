/* ==========================================================================
   BB成長記錄表 v1.3.1 — core/photo.js（換片相片單次壓縮・低記憶體解碼・LRU 快取・存落相簿）
   ========================================================================== */

import { generateId, toLocalDateKey, formatTimeHM, PHOTO_MAX_SIDE, PHOTO_JPEG_QUALITY } from './utils.js';
import { downloadBlobFile } from './shell-ui.js';

export function createPhotoManager({ db, getSync }) {
  /**
   * Compress image file client-side via Canvas (max side 2048px, JPEG 0.88)
   * Uses URL.createObjectURL first to avoid allocating huge raw Base64 strings in mobile RAM
   */
  function compressImageFile(file, maxSide = PHOTO_MAX_SIDE, quality = PHOTO_JPEG_QUALITY) {
    const targetMaxSide = Number.isFinite(Number(maxSide)) && Number(maxSide) > 0
      ? Math.round(Number(maxSide))
      : PHOTO_MAX_SIDE;
    const targetQuality = Number.isFinite(Number(quality)) && Number(quality) > 0 && Number(quality) <= 1
      ? Number(quality)
      : PHOTO_JPEG_QUALITY;
    return new Promise((resolve, reject) => {
      if (!file) {
        reject(new Error('未選擇相片'));
        return;
      }

      const renderImageToJpeg = (img, cleanupFn) => {
        try {
          let w = img.naturalWidth || img.width || 1;
          let h = img.naturalHeight || img.height || 1;
          if (w > targetMaxSide || h > targetMaxSide) {
            if (w >= h) {
              h = Math.max(1, Math.round((h * targetMaxSide) / w));
              w = targetMaxSide;
            } else {
              w = Math.max(1, Math.round((w * targetMaxSide) / h));
              h = targetMaxSide;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', targetQuality);
          canvas.width = 0;
          canvas.height = 0;
          const base64 = dataUrl.indexOf(',') > -1 ? dataUrl.split(',')[1] : '';
          if (typeof cleanupFn === 'function') cleanupFn();
          resolve({
            dataUrl,
            base64,
            mimeType: 'image/jpeg',
            width: w,
            height: h
          });
        } catch (err) {
          if (typeof cleanupFn === 'function') cleanupFn();
          reject(err instanceof Error ? err : new Error('壓縮相片失敗'));
        }
      };

      const loadViaFileReader = () => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('讀取相片失敗'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('無法解讀相片格式'));
          img.onload = () => renderImageToJpeg(img, null);
          img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
      };

      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objUrl = URL.createObjectURL(file);
        const cleanup = () => {
          try { URL.revokeObjectURL(objUrl); } catch (_) {}
        };
        const img = new Image();
        img.onerror = () => {
          cleanup();
          loadViaFileReader();
        };
        img.onload = () => renderImageToJpeg(img, cleanup);
        img.src = objUrl;
        return;
      }

      loadViaFileReader();
    });
  }

  /**
   * Save diaper photo to Unified IndexedDB photoCache (marked pendingUpload).
   * Accepts either an already-compressed { dataUrl, mimeType } object (zero double-compression) or a raw File.
   */
  async function saveLocalDiaperPhoto(fileOrCompressed, recordTimestamp) {
    if (!fileOrCompressed) throw new Error('未選擇相片');
    const isPrecompressed = typeof fileOrCompressed === 'object' &&
      typeof fileOrCompressed.dataUrl === 'string' &&
      fileOrCompressed.dataUrl.startsWith('data:image/');

    const compressed = isPrecompressed
      ? {
          dataUrl: fileOrCompressed.dataUrl,
          mimeType: fileOrCompressed.mimeType || 'image/jpeg'
        }
      : await compressImageFile(fileOrCompressed, PHOTO_MAX_SIDE, PHOTO_JPEG_QUALITY);

    const ts = Number.isFinite(Number(recordTimestamp)) ? Number(recordTimestamp) : Date.now();
    const datePart = toLocalDateKey(ts) || 'date';
    const timePart = formatTimeHM(ts).replace(':', '');
    const photoId = 'dp_' + datePart.replace(/-/g, '') + '_' + timePart + '_' + generateId('p');
    const fileName = 'diaper_' + datePart + '_' + timePart + '_' + photoId.slice(-8) + '.jpg';

    const savedOk = await db.putPhoto({
      photoId,
      fileName,
      dataUrl: compressed.dataUrl,
      mimeType: compressed.mimeType,
      pendingUpload: true,
      createdAt: Date.now()
    });
    if (!savedOk) {
      throw new Error('本機儲存空間不足或連線中斷，請再試一次');
    }

    return {
      photoId,
      fileName,
      dataUrl: compressed.dataUrl
    };
  }

  /**
   * Load photo Data URL: check IndexedDB photoCache first -> fallback to Google Drive
   */
  async function loadPhotoDataUrl(photoId) {
    if (!photoId) return { ok: false, dataUrl: '', error: '沒有相片編號' };

    const cached = await db.getPhoto(photoId);
    if (cached && cached.dataUrl) {
      return { ok: true, dataUrl: cached.dataUrl, fromCache: true };
    }

    const sync = typeof getSync === 'function' ? getSync() : null;
    if (!sync || !sync.isConfigured()) {
      return { ok: false, dataUrl: '', error: '本機快取已清除，且尚未連線 Google Drive 同步' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, dataUrl: '', error: '目前處於離線狀態，無法從 Google Drive 讀取相片' };
    }

    const remote = await sync.fetchPhoto(photoId);
    if (!remote.ok || !remote.dataUrl) {
      return { ok: false, dataUrl: '', error: remote.error || '無法從 Google Drive 讀取該相片' };
    }

    await db.putPhoto({
      photoId,
      dataUrl: remote.dataUrl,
      driveFileId: remote.fileId || '',
      pendingUpload: false,
      cachedAt: Date.now()
    });

    return { ok: true, dataUrl: remote.dataUrl, fromCache: false };
  }

  /**
   * Save photo to phone album / share via Web Share API (with download fallback)
   */
  async function shareOrSavePhoto(dataUrl, fileName) {
    if (!dataUrl) return { ok: false, error: '沒有可儲存嘅相片' };
    const safeName = fileName || 'bb-diaper-photo.jpg';
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const file = new File([blob], safeName, { type: blob.type || 'image/jpeg' });

      if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'BB 換片相片'
        });
        return { ok: true, method: 'share' };
      }

      downloadBlobFile(blob, safeName);
      return { ok: true, method: 'download' };
    } catch (err) {
      if (err && err.name === 'AbortError') return { ok: false, cancelled: true };
      return { ok: false, error: '儲存相片失敗，可長按圖片直接存入相簿' };
    }
  }

  return {
    compressImageFile,
    saveLocalDiaperPhoto,
    loadPhotoDataUrl,
    shareOrSavePhoto
  };
}
