/* ==========================================================================
   BB成長記錄表 v1.4 — core/diaper-ocr.js（獨立懶加載：電話＋電腦 Cap 圖雙模識字引擎）
   1. 只有打開「尿片格價與存貨倉」外掛時才會載入本檔，對日常餵奶／換片快記零負擔
   2. 支援電腦 Ctrl+V / 拖放截圖、iPhone「拷貝並刪除」剪貼簿貼上、相簿揀圖及即場影價錢牌
   3. 模式一（預設免設定）：按需載入開源 Tesseract.js v5（中英雙語）＋香港尿片專屬解析器，閒置 60 秒自動釋放記憶體
   4. 模式二（選填免費 Gemini API Key）：AI 視覺結構化識圖，連包裝袋細字、買多件折實價及一圖多貨批次拆解都支援
   ========================================================================== */

import {
  sanitizeText,
  toLocalDateKey
} from './utils-domain.js';
import {
  normalizeDiaperSize,
  normalizeDiaperKind,
  sanitizeExternalHttpUrl
} from './utils-diaper.js';

const TESSERACT_ESM_URLS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js',
  'https://unpkg.com/tesseract.js@5/dist/tesseract.esm.min.js'
];

const GEMINI_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen'
];

const WORKER_IDLE_RELEASE_MS = 60000;
const OCR_TIMEOUT_MS = 45000;
const GEMINI_TIMEOUT_MS = 28000;
const GEMINI_USAGE_STORAGE_KEY = 'bb_gemini_ocr_usage_v1';

let tesseractModPromise = null;
let activeWorker = null;
let workerBusy = false;
let workerIdleTimer = null;

/* ==========================================================================
   1. 香港尿片牌子、鋪頭與文字正規化規則庫
   ========================================================================== */

const BRAND_RULES = [
  {
    brand: 'Merries 花王',
    re: /merries|花王|妙而舒/i,
    seriesRules: [
      { label: 'First Premium 皇家', re: /first\s*premium|皇家|極上/i },
      { label: '日本版', re: /日本版|日版|日本製/i }
    ]
  },
  {
    brand: 'Pampers 幫寶適',
    re: /pampers|幫寶適|一級幫|奢寵幫|清新幫|ichiban/i,
    seriesRules: [
      { label: '奢寵幫', re: /奢寵幫|prestige/i },
      { label: '一級幫', re: /一級幫|ichiban/i },
      { label: '清新幫', re: /清新幫/i },
      { label: '安睡褲', re: /安睡褲|夜用褲/i }
    ]
  },
  {
    brand: 'Huggies 好奇',
    re: /huggies|好奇/i,
    seriesRules: [
      { label: '鉑金版', re: /platinum|鉑金/i },
      { label: '天然有機', re: /natural|naturemade|天然|有機/i },
      { label: '超乾爽', re: /乾爽/i }
    ]
  },
  {
    brand: 'Moony',
    re: /moony|滿意寶寶/i,
    seriesRules: [
      { label: 'Natural 皇家有機', re: /natural|皇家|有機棉/i }
    ]
  },
  {
    brand: 'Goo.N 大王',
    re: /goo\.?\s*n\b|大王|光羽/i,
    seriesRules: [
      { label: '光羽', re: /光羽/i },
      { label: '敏感肌', re: /敏感肌/i }
    ]
  },
  {
    brand: 'MamyPoko',
    re: /mamypoko|mamy\s*poko|媽咪寶貝/i,
    seriesRules: []
  },
  {
    brand: 'Rascal + Friends',
    re: /rascal/i,
    seriesRules: []
  },
  {
    brand: 'Bambo Nature',
    re: /bambo/i,
    seriesRules: []
  },
  {
    brand: '思詩樂',
    re: /suzuran|思詩樂/i,
    seriesRules: []
  },
  {
    brand: 'Applecrumby',
    re: /applecrumby/i,
    seriesRules: []
  },
  {
    brand: 'Offspring',
    re: /offspring/i,
    seriesRules: []
  },
  {
    brand: 'Bosomi 寶松怡',
    re: /bosomi|寶松怡/i,
    seriesRules: []
  },
  {
    brand: 'Whito',
    re: /\bwhito\b/i,
    seriesRules: []
  }
];

const SOURCE_RULES = [
  { name: 'HKTVmall', re: /hktvmall|hktv/i },
  { name: '萬寧', re: /mannings|萬寧/i },
  { name: '屈臣氏', re: /watsons|屈臣氏/i },
  { name: '百佳', re: /pns\.hk|parknshop|百佳/i },
  { name: '惠康', re: /wellcome|惠康|market\s*place/i },
  { name: 'AEON', re: /\baeon\b|永旺/i },
  { name: '一田', re: /\byata\b|一田/i },
  { name: 'Donki', re: /donki|don\s*don|驚安/i },
  { name: '松本清', re: /matsumoto|松本清/i },
  { name: '龍豐', re: /lung\s*fung|龍豐/i },
  { name: 'Amazon JP', re: /amazon\.co\.jp|日馬/i },
  { name: 'Amazon', re: /\bamazon\b/i },
  { name: '莎莎', re: /\bsasa\b|莎莎/i },
  { name: 'BB展', re: /bb\s*展|荷花展/i },
  { name: '藥房', re: /藥房|藥行|中西藥/i }
];

function normalizeFullWidthChars(str) {
  return String(str || '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[×✕✖＊]/g, 'x')
    .replace(/[￥＄]/g, '$')
    .replace(/\u3000/g, ' ');
}

/**
 * 解析香港尿片 Cap 圖文字（純函式，支援 HKTVmall／萬寧／屈臣氏／藥房常見寫法如 M64 x 3包、折實價 vs 原價）
 */
export function parseDiaperOcrText(rawInput) {
  const normalized = normalizeFullWidthChars(rawInput);
  const compact = normalized.replace(/\r\n/g, '\n');

  let brand = '';
  let series = '';
  for (let i = 0; i < BRAND_RULES.length; i += 1) {
    const rule = BRAND_RULES[i];
    if (rule.re.test(compact)) {
      brand = rule.brand;
      for (let j = 0; j < rule.seriesRules.length; j += 1) {
        if (rule.seriesRules[j].re.test(compact)) {
          series = rule.seriesRules[j].label;
          break;
        }
      }
      break;
    }
  }

  // Detect diaperKind (貼片 vs 學習褲／褲仔)
  const hasPantWord = /學習褲|拉拉褲|紙尿褲|學行褲|褲仔|夜用褲|安睡褲|跳跳褲|\bpants?\b|\bwalker\b/i.test(compact);
  const hasTapeWord = /紙尿片|貼片|黏貼|初生尿片|\btapes?\b/i.test(compact);

  // Detect shorthand like "M64", "L54 x 3包", "XL 44片", "NB90"
  let size = '';
  let piecesPerPack = 0;
  let packCount = 1;
  let totalPieces = 0;

  const shorthandRe = /(?:^|[\s([【/・·|-]|[^\x00-\x7F])(NB|XXL|2XL|XL|S|M|L)\s*[-/]?\s*(\d{2,3})\s*(?:片|枚|pcs\b)?(?=\s*(?:[x*]|包|袋|箱|裝|\)|\]|】|[^\x00-\x7F]|$))/gi;
  let shMatch;
  while ((shMatch = shorthandRe.exec(compact)) !== null) {
    const candidateCount = Number(shMatch[2]);
    if (candidateCount >= 18 && candidateCount <= 120) {
      size = normalizeDiaperSize(shMatch[1]);
      piecesPerPack = candidateCount;
      break;
    }
  }

  // Explicit size tokens if shorthand didn't already set size
  if (!size) {
    if (/特大碼|\b2XL\b|(?:^|[^A-Za-z])XXL(?:碼|號|[^A-Za-z]|$)/i.test(compact)) size = 'XXL';
    else if (/加大碼|(?:^|[^A-Za-z])XL(?:碼|號|[^A-Za-z]|$)/i.test(compact)) size = 'XL';
    else if (/初生|\bnewborn\b|(?:^|[^A-Za-z])NB(?:碼|號|[^A-Za-z]|$)/i.test(compact)) size = 'NB';
    else if (/大碼|\bsize\s*L\b|(?:^|[\s([【/・·]|[^\x00-\x7F])L\s*(?:碼|號|\)|\]|】|\d{1,2}\s*-\s*\d{1,2}\s*kg)/i.test(compact)) size = 'L';
    else if (/中碼|\bsize\s*M\b|(?:^|[\s([【/・·]|[^\x00-\x7F])M\s*(?:碼|號|\)|\]|】|\d{1,2}\s*-\s*\d{1,2}\s*kg)/i.test(compact)) size = 'M';
    else if (/細碼|小碼|\bsize\s*S\b|(?:^|[\s([【/・·]|[^\x00-\x7F])S\s*(?:碼|號|\)|\]|】|\d{1,2}\s*-\s*\d{1,2}\s*kg)/i.test(compact)) size = 'S';
  }

  let diaperKind = 'tape';
  if (hasPantWord && !hasTapeWord) diaperKind = 'pant';
  else if (hasTapeWord) diaperKind = 'tape';
  else if (size === 'XXL') diaperKind = 'pant';

  // Detect multi-pack expressions: "64片 x 3包", "M64x3", "3包 x 54片"
  const multiPackA = compact.match(/(?:NB|XXL|2XL|XL|S|M|L)?\s*(\d{2,3})\s*(?:片|枚|pcs)?\s*x\s*(\d{1,2})\s*(?:包|袋|件|箱)?/i);
  const multiPackB = compact.match(/(\d{1,2})\s*(?:包|袋)\s*x\s*(\d{2,3})\s*(?:片|枚|pcs)/i);

  if (multiPackA && Number(multiPackA[1]) >= 16 && Number(multiPackA[1]) <= 130 && Number(multiPackA[2]) >= 1 && Number(multiPackA[2]) <= 24) {
    piecesPerPack = Number(multiPackA[1]);
    packCount = Number(multiPackA[2]);
    totalPieces = piecesPerPack * packCount;
  } else if (multiPackB && Number(multiPackB[2]) >= 16 && Number(multiPackB[2]) <= 130 && Number(multiPackB[1]) >= 1 && Number(multiPackB[1]) <= 24) {
    packCount = Number(multiPackB[1]);
    piecesPerPack = Number(multiPackB[2]);
    totalPieces = piecesPerPack * packCount;
  } else {
    // Check explicit total pieces like "共162片" / "162片裝"
    const totalMatch = compact.match(/(?:共|合共|總共)\s*(\d{2,4})\s*(?:片|枚|pcs)/i);
    const packOnlyMatch = compact.match(/(\d{1,2})\s*(?:包裝|包優惠裝|包原箱|包\b)/i) ||
      (/孖裝|兩包/i.test(compact) ? [null, '2'] : null);

    if (packOnlyMatch && Number(packOnlyMatch[1]) >= 2 && Number(packOnlyMatch[1]) <= 24) {
      packCount = Number(packOnlyMatch[1]);
    }

    if (!piecesPerPack) {
      const singlePieceMatch = compact.match(/(\d{2,3})\s*(?:片裝?|枚裝?|pcs\b)/i);
      if (singlePieceMatch && Number(singlePieceMatch[1]) >= 16 && Number(singlePieceMatch[1]) <= 130) {
        piecesPerPack = Number(singlePieceMatch[1]);
      }
    }

    if (totalMatch && Number(totalMatch[1]) >= 20) {
      totalPieces = Number(totalMatch[1]);
      if (!piecesPerPack && packCount >= 1) {
        piecesPerPack = Math.max(1, Math.round(totalPieces / packCount));
      }
    } else if (piecesPerPack > 0) {
      totalPieces = piecesPerPack * packCount;
    }
  }

  // Detect store / sourceName & URL
  let sourceName = '';
  for (let i = 0; i < SOURCE_RULES.length; i += 1) {
    if (SOURCE_RULES[i].re.test(compact)) {
      sourceName = SOURCE_RULES[i].name;
      break;
    }
  }

  const urlMatch = compact.match(/https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/);
  const sourceUrl = urlMatch ? sanitizeExternalHttpUrl(urlMatch[0]) : '';

  // Extract price (prefer promo / discounted price, ignore shipping thresholds & crossed-out original prices)
  let totalPrice = 0;
  let promoNote = '';

  const bundleDealMatch = compact.match(/買\s*(\d{1,2})\s*(?:件|包|箱)[^$\n]{0,12}?(?:HK)?\$\s*(\d{2,4}(?:\.\d{1,2})?)/i);
  const priorityPriceMatch = compact.match(/(?:折實價|優惠價|特價|會員價|網購價|震撼價|現售)\s*[:：]?\s*(?:HK)?\$\s*(\d{2,4}(?:\.\d{1,2})?)/i);
  const avgPackPriceMatch = compact.match(/平均(?:每件|每包)?\s*[:：]?\s*(?:HK)?\$\s*(\d{2,4}(?:\.\d{1,2})?)/i);

  if (bundleDealMatch) {
    const dealQty = Number(bundleDealMatch[1]);
    const dealTotal = Number(bundleDealMatch[2]);
    if (dealTotal >= 35 && dealTotal <= 5000) {
      totalPrice = dealTotal;
      if (dealQty >= 2 && packCount === 1) {
        packCount = dealQty;
        if (piecesPerPack > 0) totalPieces = piecesPerPack * packCount;
      }
      promoNote = '買 ' + dealQty + ' 件優惠';
    }
  } else if (priorityPriceMatch && Number(priorityPriceMatch[1]) >= 25) {
    totalPrice = Number(priorityPriceMatch[1]);
  } else if (avgPackPriceMatch && Number(avgPackPriceMatch[1]) >= 25) {
    const perPack = Number(avgPackPriceMatch[1]);
    totalPrice = Math.round(perPack * Math.max(1, packCount) * 100) / 100;
    if (packCount > 1) promoNote = '平均 $' + perPack + '/包 × ' + packCount + ' 包';
  } else {
    // Generic $ scan excluding 原價 / 滿$X免運 / 減$X / 每片$X
    const genericRe = /(?:HK\s*)?\$\s*(\d{2,4}(?:\.\d{1,2})?)/gi;
    const candidates = [];
    let m;
    while ((m = genericRe.exec(compact)) !== null) {
      const val = Number(m[1]);
      if (!Number.isFinite(val) || val < 30 || val > 4000) continue;
      const before = compact.slice(Math.max(0, m.index - 12), m.index);
      const after = compact.slice(m.index + m[0].length, m.index + m[0].length + 10);
      if (/原價|標準價|建議|零售價|市場價|滿|減|慳|省|贈|券|每片|\/片/.test(before)) continue;
      if (/^\s*(?:\/片|一片|優惠券|現金券|免運)/.test(after)) continue;
      candidates.push(val);
    }
    if (candidates.length > 0) {
      // When an e-commerce page shows both promo price ($139) and crossed-out original price ($189), pick lowest realistic price
      const minExpected = packCount >= 2 ? 45 * packCount : 35;
      const realistic = candidates.filter((v) => v >= minExpected);
      const pool = realistic.length > 0 ? realistic : candidates;
      totalPrice = Math.min(...pool);
    }
  }

  return {
    brand,
    series,
    diaperKind,
    size: size || 'M',
    sizeDetected: Boolean(size),
    totalPrice: totalPrice > 0 ? totalPrice : '',
    piecesPerPack: piecesPerPack > 0 ? piecesPerPack : '',
    packCount: packCount >= 1 ? packCount : 1,
    totalPieces: totalPieces > 0 ? totalPieces : '',
    sourceName,
    sourceUrl,
    promoNote,
    recordedDate: toLocalDateKey(Date.now()),
    hasUsefulData: Boolean(brand || totalPrice > 0 || piecesPerPack > 0 || size || sourceName)
  };
}

/* ==========================================================================
   2. 剪貼簿讀取與單次低記憶體圖片預處理
   ========================================================================== */

export function extractImageFromClipboardEvent(e) {
  const cd = e && e.clipboardData;
  if (!cd) return null;
  if (cd.items && cd.items.length > 0) {
    for (let i = 0; i < cd.items.length; i += 1) {
      const it = cd.items[i];
      if (it && it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) return f;
      }
    }
  }
  if (cd.files && cd.files.length > 0) {
    for (let i = 0; i < cd.files.length; i += 1) {
      if (cd.files[i].type && cd.files[i].type.startsWith('image/')) {
        return cd.files[i];
      }
    }
  }
  return null;
}

export async function readClipboardImageBlob() {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    throw new Error('你目前用緊嘅瀏覽器未支援一鍵讀取剪貼簿圖片，電腦可直接按 Ctrl+V，電話可按「揀 Cap 圖」');
  }
  let items;
  try {
    items = await navigator.clipboard.read();
  } catch (_) {
    throw new Error('未能讀取剪貼簿（請允許貼上權限，或改用「揀 Cap 圖」）');
  }
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const imgType = item.types.find((t) => t.startsWith('image/'));
    if (imgType) {
      return item.getType(imgType);
    }
  }
  throw new Error('剪貼簿入面暫時搵唔到圖片，請先 Cap 圖或複製圖片再試');
}

/**
 * 將截圖單次縮放至最多 maxSide px：按需輸出預覽／AI 用 JPEG Base64 及強化對比度嘅本機 OCR 圖
 */
export function prepareOcrImage(fileOrBlob, maxSide = 1600, { includeOcrPreprocess = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!fileOrBlob) {
      reject(new Error('未選擇任何圖片'));
      return;
    }

    const processLoadedImg = (img, cleanupFn) => {
      try {
        let w = img.naturalWidth || img.width || 1;
        let h = img.naturalHeight || img.height || 1;
        if (w > maxSide || h > maxSide) {
          if (w >= h) {
            h = Math.max(1, Math.round((h * maxSide) / w));
            w = maxSide;
          } else {
            w = Math.max(1, Math.round((w * maxSide) / h));
            h = maxSide;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', includeOcrPreprocess ? { willReadFrequently: true } : undefined);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.84);
        const jpegBase64 = jpegDataUrl.indexOf(',') > -1 ? jpegDataUrl.split(',')[1] : '';

        let ocrDataUrl = '';
        if (includeOcrPreprocess) {
          // Mild grayscale + contrast stretch on same canvas for sharper local Tesseract recognition
          const imgData = ctx.getImageData(0, 0, w, h);
          const d = imgData.data;
          let minLum = 255;
          let maxLum = 0;
          for (let i = 0; i < d.length; i += 16) {
            const lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
            if (lum < minLum) minLum = lum;
            if (lum > maxLum) maxLum = lum;
          }
          const span = Math.max(40, maxLum - minLum);
          for (let i = 0; i < d.length; i += 4) {
            let lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
            lum = Math.max(0, Math.min(255, Math.round(((lum - minLum) * 255) / span)));
            d[i] = lum;
            d[i + 1] = lum;
            d[i + 2] = lum;
          }
          ctx.putImageData(imgData, 0, 0);
          ocrDataUrl = canvas.toDataURL('image/jpeg', 0.9);
        }

        if (typeof cleanupFn === 'function') cleanupFn();
        resolve({
          previewUrl: jpegDataUrl,
          jpegBase64,
          mimeType: 'image/jpeg',
          ocrDataUrl,
          width: w,
          height: h
        });
      } catch (err) {
        if (typeof cleanupFn === 'function') cleanupFn();
        reject(err instanceof Error ? err : new Error('處理截圖失敗'));
      }
    };

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const objUrl = URL.createObjectURL(fileOrBlob);
      const cleanup = () => {
        try { URL.revokeObjectURL(objUrl); } catch (_) {}
      };
      const img = new Image();
      img.onerror = () => {
        cleanup();
        reject(new Error('無法讀取圖片格式，請確認係 PNG / JPG / WebP 截圖'));
      };
      img.onload = () => processLoadedImg(img, cleanup);
      img.src = objUrl;
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('讀取圖片失敗'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('無法解讀圖片格式'));
      img.onload = () => processLoadedImg(img, null);
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(fileOrBlob);
  });
}

/* ==========================================================================
   3. 模式一：內置免設定本機 OCR（Tesseract.js v5 + 閒置自動釋放）
   ========================================================================== */

function scheduleWorkerIdleCleanup() {
  if (workerIdleTimer) clearTimeout(workerIdleTimer);
  workerIdleTimer = setTimeout(() => {
    if (!workerBusy) {
      releaseLocalOcrWorker();
    }
  }, WORKER_IDLE_RELEASE_MS);
}

export async function releaseLocalOcrWorker() {
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer);
    workerIdleTimer = null;
  }
  const w = activeWorker;
  activeWorker = null;
  if (w && typeof w.terminate === 'function') {
    try { await w.terminate(); } catch (_) {}
  }
}

async function loadTesseractModule() {
  if (tesseractModPromise) return tesseractModPromise;
  tesseractModPromise = (async () => {
    let lastErr = null;
    for (let i = 0; i < TESSERACT_ESM_URLS.length; i += 1) {
      try {
        const mod = await import(TESSERACT_ESM_URLS[i]);
        return mod.default || mod;
      } catch (err) {
        lastErr = err;
      }
    }
    tesseractModPromise = null;
    throw lastErr || new Error('無法載入本機識字模組（首次使用需連網下載一次中英字庫）');
  })();
  return tesseractModPromise;
}

export async function recognizeByLocalOcr(fileOrBlob, onProgress) {
  if (workerBusy) {
    throw new Error('上一次識字仲處理緊，請稍等片刻再試');
  }
  const report = typeof onProgress === 'function' ? onProgress : () => {};
  report('正在準備截圖畫面…');
  const prepared = await prepareOcrImage(fileOrBlob, 1600, { includeOcrPreprocess: true });

  report('正在啟動本機中英識字工具（首次用需下載一次字庫，之後會自動快取）…');
  const Tesseract = await loadTesseractModule();

  workerBusy = true;
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer);
    workerIdleTimer = null;
  }

  let timeoutId = null;
  let timedOut = false;
  try {
    const runTask = (async () => {
      if (!activeWorker) {
        const w = await Tesseract.createWorker('chi_tra+eng', 1, {
          logger: (m) => {
            if (!m || !m.status || timedOut) return;
            const pct = Number.isFinite(m.progress) ? Math.round(m.progress * 100) : null;
            if (m.status.includes('loading language') || m.status.includes('initializing')) {
              report('正在準備繁體中文＋英文字庫' + (pct !== null ? '（' + pct + '%）' : '') + '…');
            } else if (m.status.includes('recognizing text')) {
              report('正在讀取截圖文字' + (pct !== null ? '（' + pct + '%）' : '') + '…');
            }
          }
        });
        if (timedOut) {
          try { await w.terminate(); } catch (_) {}
          return '';
        }
        activeWorker = w;
      }
      if (timedOut) return '';
      const ret = await activeWorker.recognize(prepared.ocrDataUrl);
      return ret && ret.data && typeof ret.data.text === 'string' ? ret.data.text : '';
    })();

    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        reject(new Error('識字逾時，請裁細張圖或手動輸入'));
      }, OCR_TIMEOUT_MS);
    });

    const rawText = await Promise.race([runTask, timeoutPromise]);
    const parsed = parseDiaperOcrText(rawText);

    return {
      engine: 'local',
      previewUrl: prepared.previewUrl,
      rawText: sanitizeText(rawText, 600),
      items: [parsed]
    };
  } catch (err) {
    await releaseLocalOcrWorker();
    throw err instanceof Error ? err : new Error('本機識字失敗，請重試或手動輸入');
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    workerBusy = false;
    scheduleWorkerIdleCleanup();
  }
}

/* ==========================================================================
   4. 模式二：選填免費 Gemini API Key 高準確度 AI 視覺識圖（支援一圖多貨）
   ========================================================================== */

function normalizeAiExtractedItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const brand = sanitizeText(raw.brand || '', 36);
  const series = sanitizeText(raw.series || '', 32);
  const diaperKind = normalizeDiaperKind(
    /pant|褲/i.test(String(raw.diaperKind || '')) ? 'pant' : 'tape'
  );
  const rawSz = String(raw.size || '').trim().toUpperCase();
  const size = rawSz ? normalizeDiaperSize(rawSz) : 'M';
  const totalPrice = Number(raw.totalPrice) > 0 ? Math.round(Number(raw.totalPrice) * 100) / 100 : '';
  const packCount = Math.max(1, Math.min(99, Math.round(Number(raw.packCount) || 1)));
  let piecesPerPack = Math.round(Number(raw.piecesPerPack) || 0);
  let totalPieces = Math.round(Number(raw.totalPieces) || 0);

  if (piecesPerPack > 0 && totalPieces <= 0) totalPieces = piecesPerPack * packCount;
  else if (piecesPerPack <= 0 && totalPieces > 0) piecesPerPack = Math.max(1, Math.round(totalPieces / packCount));

  const sourceName = sanitizeText(raw.sourceName || '', 48);
  const sourceUrl = sanitizeExternalHttpUrl(raw.sourceUrl || '');
  const promoNote = sanitizeText(raw.promoNote || '', 80);

  if (!brand && !totalPrice && !piecesPerPack) return null;
  return {
    brand,
    series,
    diaperKind,
    size,
    sizeDetected: Boolean(rawSz),
    totalPrice,
    piecesPerPack: piecesPerPack > 0 ? piecesPerPack : '',
    packCount,
    totalPieces: totalPieces > 0 ? totalPieces : '',
    sourceName,
    sourceUrl,
    promoNote,
    recordedDate: toLocalDateKey(Date.now()),
    hasUsefulData: true
  };
}

function recordGeminiUsage(model, usageMetadata) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const today = toLocalDateKey(Date.now());
    let store = null;
    try {
      store = JSON.parse(localStorage.getItem(GEMINI_USAGE_STORAGE_KEY) || 'null');
    } catch (_) {}

    if (!store || store.date !== today) {
      store = { date: today, totalCalls: 0, inputTokens: 0, outputTokens: 0, byModel: {} };
    }

    const inTok = Number(usageMetadata && usageMetadata.promptTokenCount) || 0;
    const outTok = Number(usageMetadata && usageMetadata.candidatesTokenCount) || 0;

    store.totalCalls += 1;
    store.inputTokens += inTok;
    store.outputTokens += outTok;
    store.byModel[model] = (store.byModel[model] || 0) + 1;

    localStorage.setItem(GEMINI_USAGE_STORAGE_KEY, JSON.stringify(store));
    return store;
  } catch (_) {
    return null;
  }
}

export function getGeminiDailyUsage() {
  const today = toLocalDateKey(Date.now());
  const empty = { date: today, totalCalls: 0, inputTokens: 0, outputTokens: 0, byModel: {} };
  try {
    if (typeof localStorage === 'undefined') return empty;
    const store = JSON.parse(localStorage.getItem(GEMINI_USAGE_STORAGE_KEY) || 'null');
    return store && store.date === today ? store : empty;
  } catch (_) {
    return empty;
  }
}

function extractJsonFromAiText(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');
    if (firstBracket >= 0 && lastBracket > firstBracket) {
      return JSON.parse(cleaned.slice(firstBracket, lastBracket + 1));
    }
    throw new Error('AI 回傳格式無法解析，請重試');
  }
}

export async function recognizeByGeminiVision(fileOrBlob, apiKey, onProgress, relayCfg = null) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('尚未填入 Gemini API Key，請先喺識圖設定貼上鎖匙或改用「內置免費識字」');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('目前離線中，AI 識圖需要連網；你可切換用已快取嘅內置識字或手動填寫');
  }

  const report = typeof onProgress === 'function' ? onProgress : () => {};
  report('正在壓縮截圖並交由 AI 分析價錢與片數…');
  const prepared = await prepareOcrImage(fileOrBlob, 1080, { includeOcrPreprocess: false });

  const prompt = [
    '你係香港超市、藥房及網店（HKTVmall、萬寧、屈臣氏、百佳、惠康、一田、AEON、Amazon JP）尿片格價助手。',
    '請從呢張截圖或價錢牌相片中，抽取所有見到嘅嬰兒尿片／學習褲貨品資料，嚴格回傳 JSON 物件：',
    '{"items":[{"brand":"香港慣用牌子名，如 Merries 花王 / Pampers 幫寶適 / Huggies 好奇 / Moony / Goo.N 大王 / MamyPoko","series":"系列如 一級幫 / 奢寵幫 / 鉑金版，無則空字串","diaperKind":"tape 或 pant（貼片填 tape，學習褲/拉拉褲/褲仔填 pant）","size":"NB / S / M / L / XL / XXL","totalPrice":數字折實總價(忽略劃走原價及滿額免運門檻),"piecesPerPack":每包片數整數(可讀取包裝袋圖案上印住嘅片數),"packCount":包數整數(單包填1，原箱或買3件填3),"totalPieces":總片數整數,"sourceName":"鋪頭或網店名，如 HKTVmall / 萬寧","sourceUrl":"如圖中有完整 https 網址則填，否則空字串","promoNote":"簡短優惠說明如 買3件折實價，無則空字串"}]}'
  ].join('\n');

  let lastErr = null;
  const hasRelay = Boolean(relayCfg && relayCfg.url && relayCfg.secret);

  for (let mIdx = 0; mIdx < GEMINI_MODELS.length; mIdx += 1) {
    const model = GEMINI_MODELS[mIdx];
    const hasNextModel = mIdx < GEMINI_MODELS.length - 1;
    const requestPayload = {
      contents: [{
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: prepared.mimeType,
              data: prepared.jpegBase64
            }
          }
        ]
      }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    };

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS) : null;

    try {
      let respStatus = 0;
      let data = null;

      const callDirectGemini = async () => {
        const directEndpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
        const directResp = await fetch(directEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller ? controller.signal : undefined,
          body: JSON.stringify(requestPayload)
        });
        return {
          status: directResp.status,
          data: await directResp.json().catch(() => ({}))
        };
      };

      if (hasRelay) {
        const relayResp = await fetch(relayCfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          redirect: 'follow',
          signal: controller ? controller.signal : undefined,
          body: JSON.stringify({
            action: 'geminiProxy',
            secret: relayCfg.secret,
            apiKey: key,
            model,
            payload: requestPayload
          })
        });
        if (!relayResp.ok) {
          throw new Error('中轉伺服器連線失敗（HTTP ' + relayResp.status + '）');
        }
        const relayJson = await relayResp.json();
        if (!relayJson || !relayJson.ok) {
          throw new Error((relayJson && relayJson.error) || '中轉伺服器回應失敗');
        }
        if (typeof relayJson.status === 'number') {
          respStatus = relayJson.status;
          data = relayJson.body || {};
        } else {
          // 舊版 Code.gs 尚未加入 geminiProxy，改為直接呼叫測試
          const directRes = await callDirectGemini();
          respStatus = directRes.status;
          data = directRes.data;
        }
      } else {
        const directRes = await callDirectGemini();
        respStatus = directRes.status;
        data = directRes.data;
      }

      if (respStatus < 200 || respStatus >= 300) {
        const errDetail = (data && data.error && data.error.message)
          ? String(data.error.message)
          : ('HTTP ' + respStatus);

        if (
          respStatus === 401 ||
          respStatus === 403 ||
          (respStatus === 400 && /api[\s_-]*key|invalid.*key|permission/i.test(errDetail))
        ) {
          const authErr = new Error('Gemini API Key 無效或無權限（請檢查鎖匙有冇貼錯）');
          authErr.fatal = true;
          throw authErr;
        }

        if ((respStatus === 429 || respStatus === 404 || respStatus === 503 || respStatus === 400) && hasNextModel) {
          report('主模型暫時額滿或未能回應，正在自動切換至備用 AI 模型重試…');
          lastErr = new Error(errDetail);
          continue;
        }

        if (respStatus === 429) {
          throw new Error('今日免費 AI 識圖額度（主＋備用模型）已暫時用完，請隔一陣再試或改用內置免費識字');
        }
        throw new Error('AI 識圖服務回應異常：' + errDetail);
      }
      const parts = data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        Array.isArray(data.candidates[0].content.parts)
        ? data.candidates[0].content.parts
        : [];

      // 避開 thinking 模型（如 Gemini 4 Hydrogen）回傳嘅思考過程區塊，只拎最後一段正式 JSON 輸出
      const answerParts = parts.filter((p) => p && !p.thought && typeof p.text === 'string' && p.text.trim());
      const answerPart = answerParts.length > 0 ? answerParts[answerParts.length - 1] : parts[0];
      const textPart = answerPart && typeof answerPart.text === 'string' ? answerPart.text : '';

      if (!textPart) {
        throw new Error('AI 未能從圖片讀到尿片資料');
      }

      const parsedObj = extractJsonFromAiText(textPart);
      const rawArr = Array.isArray(parsedObj)
        ? parsedObj
        : (parsedObj && Array.isArray(parsedObj.items) ? parsedObj.items : [parsedObj]);
      const items = rawArr.map(normalizeAiExtractedItem).filter(Boolean);

      const dailyUsage = recordGeminiUsage(model, data.usageMetadata);

      return {
        engine: 'gemini',
        model,
        previewUrl: prepared.previewUrl,
        rawText: '',
        items,
        dailyUsage
      };
    } catch (err) {
      if (err && err.fatal) {
        throw err;
      }
      if (err && err.name === 'AbortError') {
        lastErr = new Error('AI 識圖連線逾時，請檢查網絡或改用內置免費識字');
        if (hasNextModel) {
          report('主模型回應逾時，正在切換至備用 AI 模型…');
          continue;
        }
        break;
      }
      lastErr = err;
      if (!hasNextModel) break;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastErr || new Error('AI 識圖失敗');
}
