/* ==========================================================================
   BB成長記錄表 v1.2.2 — core/utils-constants.js
   職責：集中管理全站版本、驗證上限設定物件 (LIMITS)、業務選項與香港疫苗來源中繼資料
   零副作用、零外部依賴，並補齊 JSDoc @typedef 供各模組與測試共用
   ========================================================================== */

/**
 * @typedef {Object} BabyRecord
 * @property {string} id
 * @property {number} version
 * @property {'feed'|'sleep'|'diaper'|'health'|'more'} category
 * @property {number} timestamp - Epoch ms (UTC instant)
 * @property {string} note
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {number|null} deletedAt
 * @property {'bottle'|'breast'} [feedMode]
 * @property {'left'|'right'|'both'|null} [breastSide]
 * @property {number} [amountMl]
 * @property {'formula'|'breast_bottle'|'mixed'|'direct'} [milkType]
 * @property {number|null} [startTime]
 * @property {number|null} [endTime]
 * @property {number|null} [durationSec]
 * @property {'night'|'nap'} [sleepKind]
 * @property {'wet'|'dirty'|'both'} [diaperType]
 * @property {'clear'|'pale_yellow'|'dark_yellow'|null} [urineColor]
 * @property {'yellow'|'green'|'brown'|'abnormal'|null} [poopColor]
 * @property {string} [photoId]
 * @property {number|null} [tempC]
 * @property {number|null} [weightKg]
 * @property {number|null} [heightCm]
 * @property {number|null} [headCm]
 * @property {string} [subType]
 * @property {string} [subLabel]
 * @property {string} [subEmoji]
 * @property {string} [detailText]
 * @property {string} [growthId]
 */

/**
 * @typedef {Object} GrowthItem
 * @property {string} id
 * @property {'vaccine'|'milestone'|'solid'} kind
 * @property {string} stage
 * @property {string} title
 * @property {string} foodName
 * @property {string} texture
 * @property {string} allergen
 * @property {number} trialDays
 * @property {string} status
 * @property {'safe'|'watch'|'allergy'|''} reaction
 * @property {string} date - Local calendar key YYYY-MM-DD
 * @property {string} time - Local time HH:MM
 * @property {string} location
 * @property {{lat:number, lng:number}|null} locationCoords
 * @property {string} reaction48h
 * @property {number|null} vaccinatedAt
 * @property {boolean} done
 * @property {boolean} isCustom
 * @property {string} note
 * @property {number} updatedAt
 * @property {number|null} deletedAt
 */

/**
 * @typedef {Object} ValidationResult
 * @property {boolean} valid
 * @property {*} value
 * @property {string} error
 */

export const APP_VERSION = 'v1.2';
export const CORE_BUILD = 'v1.2.2';
export const DATA_VERSION = 2;
export const UNIFIED_DB_NAME = 'baby-tracker-unified.v1';
export const DEFAULT_HOT_DAYS = 60;
export const PHOTO_CACHE_LIMIT = 30;

/**
 * 集中驗證範圍與安全上限設定物件（消除散落硬編碼數字）
 */
export const LIMITS = Object.freeze({
  minMl: 1,
  maxMl: 500,
  maxFeedDurationMin: 240,
  maxDurationMin: 1440,
  maxNoteLen: 120,
  maxLongNoteLen: 500,
  maxDetailLen: 80,
  maxIdLen: 80,
  submitLockMs: 1200,
  tempMin: 34,
  tempMax: 42.5,
  weightMin: 0.5,
  weightMax: 30,
  heightMin: 25,
  heightMax: 130,
  headMin: 20,
  headMax: 65,
  maxPumpSideMl: 500,
  maxPumpTotalMl: 1000,
  minTrialDays: 1,
  maxTrialDays: 14,
  audioMaxUploadBytes: 6 * 1024 * 1024,
  audioMaxRecordSec: 15,
  inviteMaxCodeLen: 1024,
  inviteMaxUrlLen: 300,
  inviteMaxSecretLen: 64
});

// Backward-compatible named limit constants
export const MIN_ML = LIMITS.minMl;
export const MAX_ML = LIMITS.maxMl;
export const MAX_DURATION_MIN = LIMITS.maxDurationMin;
export const MAX_NOTE_LEN = LIMITS.maxNoteLen;
export const SUBMIT_LOCK_MS = LIMITS.submitLockMs;
export const AUDIO_MAX_UPLOAD_BYTES = LIMITS.audioMaxUploadBytes;
export const AUDIO_MAX_RECORD_SEC = LIMITS.audioMaxRecordSec;

/* 白噪音安撫機預設選項 */
export const WHITENOISE_TIMERS = Object.freeze([0, 15, 30, 60]);
export const WHITENOISE_PRESETS = Object.freeze([
  { id: 'pink', emoji: '🌧️', label: '粉紅噪音', desc: '柔和落雨聲・最護耳推薦' },
  { id: 'brown', emoji: '💨', label: '啡噪音', desc: '低頻風筒／機艙平穩聲' },
  { id: 'white', emoji: '📻', label: '白噪音', desc: '均勻柔和沙沙安撫聲' },
  { id: 'womb', emoji: '💓', label: '子宮心跳', desc: '模擬胎內低頻規律心跳' },
  { id: 'shush', emoji: '🤫', label: '節奏噓聲', desc: '自動輕柔「噓～噓～」安撫' }
]);

export const HANDOVER_PRESETS = Object.freeze([
  '已食維他命D',
  '已沖涼',
  '下餐試加10ml',
  '留意體溫',
  '已掃風'
]);

export const CATEGORIES = Object.freeze({
  feed: '食奶',
  sleep: '瞓覺',
  diaper: '換片',
  health: '體溫生長',
  more: '更多'
});

export const FEED_MODES = Object.freeze({
  bottle: '飲奶量 (ml)',
  breast: '親餵'
});

export const BREAST_SIDES = Object.freeze({
  left: '左邊',
  right: '右邊',
  both: '兩邊'
});

export const MILK_TYPES = Object.freeze({
  formula: '配方奶',
  breast_bottle: '母乳瓶餵',
  mixed: '混合',
  direct: '親餵'
});

export const DIAPER_TYPES = Object.freeze({
  wet: '尿 (濕片)',
  dirty: '大便',
  both: '尿＋大便'
});

export const URINE_COLORS = Object.freeze({
  clear: '透明',
  pale_yellow: '淡黃',
  dark_yellow: '深黃 🚨'
});

export const POOP_COLORS = Object.freeze({
  yellow: '黃色(正常)',
  green: '綠色(正常)',
  brown: '啡色(正常)',
  abnormal: '淺白/紅 🚨'
});

export const SLEEP_TAGS = Object.freeze(['溢奶', '哭鬧']);
export const CARE_TAGS = Object.freeze(['臍帶乾爽', '臍帶護理', '搽護臀膏', '剪指甲', '抹面/口腔']);

export const BUILTIN_MORE_TYPES = Object.freeze([
  { id: 'care', label: '日常護理', emoji: '🩹' },
  { id: 'note_entry', label: '筆記', emoji: '📝' },
  { id: 'pump', label: '泵奶', emoji: '🤱' },
  { id: 'med', label: '維他命D/食藥', emoji: '💊' },
  { id: 'bath', label: '沖涼', emoji: '🛁' },
  { id: 'vaccine', label: '打針', emoji: '💉' },
  { id: 'solid', label: '加固/副食品', emoji: '🥣' },
  { id: 'milestone', label: '發展里程碑', emoji: '🌟' },
  { id: 'tooth', label: '出牙', emoji: '🦷' },
  { id: 'doctor', label: '睇醫生', emoji: '🩺' }
]);

export const RECORD_MORE_HIDDEN_IDS = Object.freeze(['vaccine', 'solid', 'milestone']);

export const SOLID_FOOD_PRESETS = Object.freeze([
  '白米糊',
  '南瓜蓉',
  '紅蘿蔔蓉',
  '番薯蓉',
  '蘋果蓉',
  '香蕉蓉',
  '蛋黃',
  '蛋白',
  '三文魚',
  '豆腐',
  '牛肉',
  '蝦'
]);

export const SOLID_TEXTURES = Object.freeze([
  '糊狀/蓉狀',
  '軟粒/碎菜',
  '手指食物',
  '1–2 匙',
  '半碗',
  '1 碗'
]);

export const SOLID_ALLERGENS = Object.freeze([
  '雞蛋',
  '牛奶',
  '魚類',
  '甲殼類/蝦蟹',
  '花生/堅果',
  '大豆',
  '小麥/麩質'
]);

export const SOLID_REACTIONS = Object.freeze({
  safe: '安全無敏',
  watch: '觀察中',
  allergy: '敏感異常 🚨'
});

/* 香港兒童免疫接種計劃官方來源與最後核對紀錄 */
export const HK_VACCINE_META = Object.freeze({
  sourceName: '香港特別行政區衞生署家庭健康服務 — 香港兒童免疫接種計劃',
  sourceUrl: 'https://www.fhs.gov.hk/tc_chi/main_ser/child_health/child_health_recommend.html',
  sourceCheckedAt: '2026-12-02'
});

export const HK_VACCINE_SCHEDULE = Object.freeze([
  { id: 'vac_bcg', stage: '初生', title: '卡介苗 (BCG)', note: '出生醫院接種', group: 'infant' },
  { id: 'vac_hepb_1', stage: '初生', title: '乙型肝炎疫苗 — 第一次', note: '出生醫院接種', group: 'infant' },
  { id: 'vac_hepb_2', stage: '1 個月', title: '乙型肝炎疫苗 — 第二次', note: '母嬰健康院', group: 'infant' },
  { id: 'vac_dtap_1', stage: '2 個月', title: '白喉、破傷風、無細胞型百日咳及滅活小兒麻痺混合疫苗 (DTaP-IPV) — 第一次', note: '俗稱四合一（母嬰健康院免費）', group: 'infant' },
  { id: 'vac_pcv_1', stage: '2 個月', title: '肺炎球菌疫苗 — 第一次', note: 'PCV15（母嬰健康院）', group: 'infant' },
  { id: 'vac_dtap_2', stage: '4 個月', title: '混合疫苗 (DTaP-IPV) — 第二次', note: '母嬰健康院', group: 'infant' },
  { id: 'vac_pcv_2', stage: '4 個月', title: '肺炎球菌疫苗 — 第二次', note: 'PCV15（母嬰健康院）', group: 'infant' },
  { id: 'vac_dtap_3', stage: '6 個月', title: '混合疫苗 (DTaP-IPV) — 第三次', note: '母嬰健康院', group: 'infant' },
  { id: 'vac_hepb_3', stage: '6 個月', title: '乙型肝炎疫苗 — 第三次', note: '母嬰健康院', group: 'infant' },
  { id: 'vac_mmr_1', stage: '12 個月', title: '麻疹、流行性腮腺炎及德國麻疹混合疫苗 (MMR) — 第一次', note: '1 歲檢查', group: 'infant' },
  { id: 'vac_pcv_b', stage: '12 個月', title: '肺炎球菌疫苗 — 加強劑', note: 'PCV15（1 歲檢查）', group: 'infant' },
  { id: 'vac_var_1', stage: '12 個月', title: '水痘疫苗 — 第一次', note: '1 歲檢查', group: 'infant' },
  { id: 'vac_dtap_b', stage: '18 個月', title: '混合疫苗 (DTaP-IPV) — 加強劑', note: '18 個月檢查', group: 'infant' },
  { id: 'vac_mmrv_2', stage: '18 個月', title: '麻疹、流行性腮腺炎、德國麻疹及水痘混合疫苗 (MMRV) — 第二次', note: '18 個月檢查', group: 'infant' },
  { id: 'vac_p1_dtap', stage: '小一', title: '混合疫苗 (DTaP-IPV) — 加強劑', note: '學童免疫注射小組', group: 'school' },
  { id: 'vac_p5_hpv_1', stage: '小五', title: '九價人類乳頭瘤病毒疫苗 (HPV) — 第一次', note: '女學童（學童免疫注射小組）', group: 'school' },
  { id: 'vac_p6_dtap', stage: '小六', title: '白喉(減量)、破傷風、百日咳(減量)及滅活小兒麻痺混合疫苗 (dTap-IPV) — 加強劑', note: '學童免疫注射小組', group: 'school' },
  { id: 'vac_p6_hpv_2', stage: '小六', title: '九價人類乳頭瘤病毒疫苗 (HPV) — 第二次', note: '女學童（學童免疫注射小組）', group: 'school' }
]);

export const HK_PRIVATE_VACCINE_PRESETS = Object.freeze([
  '季節性流感疫苗（6個月起每年）',
  '六合一混合疫苗 (DTaP-IPV-Hib-HepB)',
  '五合一混合疫苗 (DTaP-IPV-Hib)',
  '口服輪狀病毒疫苗',
  'B型腦膜炎雙球菌疫苗 (MenB)',
  '甲型肝炎疫苗',
  '呼吸道合胞病毒 (RSV) 單株抗體'
]);

export const HK_MILESTONES_PRESETS = Object.freeze([
  { id: 'ms_2m_1', stage: '2 個月', title: '俯臥時能短暫抬頭' },
  { id: 'ms_2m_2', stage: '2 個月', title: '目光跟隨移動物件及望著人臉' },
  { id: 'ms_2m_3', stage: '2 個月', title: '對逗弄發出社交性微笑' },
  { id: 'ms_4m_1', stage: '4 個月', title: '俯臥時前臂撐起，抬頭達 90 度' },
  { id: 'ms_4m_2', stage: '4 個月', title: '雙手合攏於胸前把玩、伸手抓玩具' },
  { id: 'ms_4m_3', stage: '4 個月', title: '聽到聲音會轉頭尋找並發出咯咯笑聲' },
  { id: 'ms_6m_1', stage: '6 個月', title: '能從仰臥翻身至俯臥（轉身）' },
  { id: 'ms_6m_2', stage: '6 個月', title: '雙手支撐下可短暫坐穩' },
  { id: 'ms_6m_3', stage: '6 個月', title: '會將玩具由一隻手轉交另一隻手' },
  { id: 'ms_9m_1', stage: '9 個月', title: '不需扶托能自己坐穩並向前爬行' },
  { id: 'ms_9m_2', stage: '9 個月', title: '用拇指與食指捏起細小物件' },
  { id: 'ms_9m_3', stage: '9 個月', title: '叫名字有反應，懂揮手拜拜或拍手' },
  { id: 'ms_12m_1', stage: '12 個月', title: '能扶著傢俬站立及打橫行幾步' },
  { id: 'ms_12m_2', stage: '12 個月', title: '開始講有意義嘅單字（如爸爸、媽媽）' },
  { id: 'ms_12m_3', stage: '12 個月', title: '理解簡單指令（如「畀媽媽」）' },
  { id: 'ms_18m_1', stage: '18 個月', title: '能平穩獨立行走及嘗試自己用匙羹' },
  { id: 'ms_18m_2', stage: '18 個月', title: '會指認身體部分或熟悉物件' },
  { id: 'ms_24m_1', stage: '24 個月', title: '能跑、踢波及說出 2–3 字詞組' },
  { id: 'ms_36m_1', stage: '36 個月', title: '能雙腳離地跳、講簡單完整句子及與人互動' }
]);