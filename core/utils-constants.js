/* ==========================================================================
   BB成長記錄表 v1.3 — core/utils-constants.js
   職責：集中管理全站版本、驗證上限設定物件 (LIMITS)、業務選項、香港疫苗來源及 WHO 生長百分位標準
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

export const APP_VERSION = 'v1.5.8a';
export const CORE_BUILD = 'v1.5.8a';
export const DATA_VERSION = 2;
export const UNIFIED_DB_NAME = 'baby-tracker-unified.v1';
export const PHOTO_CACHE_LIMIT = 30;
export const PHOTO_MAX_SIDE = 2048;
export const PHOTO_JPEG_QUALITY = 0.8;
export const PUMP_DURATION_PRESETS = Object.freeze([10, 15, 20, 30]);
export const DRIVE_AUDIO_CACHE_LIMIT = 8;

export const DEFAULT_ROLE_CONFIG = Object.freeze({
  enabled: false,
  lockSync: true,
  hideQuickSettings: true,
  diaperReadOnly: true,
  hideNewbornTodo: true,
  updatedAt: 0
});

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
  maxDoctorQuestions: 30,
  maxDoctorQuestionLen: 120,
  maxDoctorAnswerLen: 300,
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
  inviteMaxSecretLen: 64,
  maxDiaperPrice: 99999,
  maxDiaperPieces: 9999,
  maxDiaperPacks: 99,
  maxDiaperStockPieces: 99999,
  maxDiaperUrlLen: 500
});

// Backward-compatible named limit constants
export const MAX_DURATION_MIN = LIMITS.maxDurationMin;
export const AUDIO_MAX_RECORD_SEC = LIMITS.audioMaxRecordSec;

/* 白噪音安撫機定時選項 */
export const WHITENOISE_TIMERS = Object.freeze([0, 15, 30, 60]);

/* 媽媽袋 Checklist 預設場景與建議物品 */
export const BAG_SCENARIOS = Object.freeze([
  { id: 'clinic', label: '🏥 健康院', fullTitle: '健康院／覆診 Checklist' },
  { id: 'outing', label: '🚶 短途出街', fullTitle: '短途出街 Checklist' },
  { id: 'overnight', label: '🌙 全日／過夜', fullTitle: '全日／過夜 Checklist' }
]);

export const BAG_DEFAULT_ITEMS = Object.freeze({
  clinic: [
    { id: 'cl_1', title: '針卡（免疫接種記錄）', note: '必帶・母嬰健康院核對用' },
    { id: 'cl_2', title: '出世紙／父母身份證', note: '登記及核實身分用' },
    { id: 'cl_3', title: '預約紙／母嬰健康院手冊', note: '記錄覆診及生長數據' },
    { id: 'cl_4', title: '尿片（3–4 片）', note: '預留足夠等候時間更換' },
    { id: 'cl_5', title: '濕紙巾＋便攜換片墊', note: '健康院換片室使用' },
    { id: 'cl_6', title: '紗巾／口水肩（2 條）', note: '掃風、抹嘴用' },
    { id: 'cl_7', title: '後備衫一套＋防漏污衫膠袋', note: '防爆屎或嘔奶應急' },
    { id: 'cl_8', title: '奶樽、奶粉格／母乳袋', note: '建議預多一餐份量' },
    { id: 'cl_9', title: '暖水壺（＋凍滾水）', note: '隨時開奶用' },
    { id: 'cl_10', title: '薄外套／包被', note: '診所及健康院冷氣較凍' }
  ],
  outing: [
    { id: 'ou_1', title: '尿片（3–4 片）', note: '約每 2–3 小時換一片' },
    { id: 'ou_2', title: '濕紙巾＋紙巾', note: '日常清潔用' },
    { id: 'ou_3', title: '便攜換片墊', note: '商場育嬰室使用' },
    { id: 'ou_4', title: '紗巾／口水肩（2 條）', note: '抹汗、抹嘴、掃風' },
    { id: 'ou_5', title: '後備衫一套＋膠袋', note: '應急更換衣物' },
    { id: 'ou_6', title: '奶樽、奶粉／母乳袋', note: '外出食奶必備' },
    { id: 'ou_7', title: '暖水壺', note: '開奶用' },
    { id: 'ou_8', title: '安撫奶嘴（連收納盒）', note: '車程及外出安撫用' },
    { id: 'ou_9', title: '酒精搓手液／消毒噴霧', note: '餵奶換片前潔手' }
  ],
  overnight: [
    { id: 'ov_1', title: '尿片（8–10 片）', note: '全日及過夜充足份量' },
    { id: 'ov_2', title: '濕紙巾（大包）＋換片墊', note: '清潔及換片用' },
    { id: 'ov_3', title: '後備衫（2–3 套）＋睡衣／睡袋', note: '日夜更換及保暖' },
    { id: 'ov_4', title: '紗巾／口水肩（4 條）＋污衫袋', note: '備用替換' },
    { id: 'ov_5', title: '奶樽（2–3 個）＋奶粉＋暖水壺', note: '可另備迷你奶樽刷／洗潔精' },
    { id: 'ov_6', title: '沖涼液、潤膚膏＋護臀膏', note: '過夜基本護理' },
    { id: 'ov_7', title: '體溫計＋平安藥（如有）', note: '以備不時之需' },
    { id: 'ov_8', title: '加固食物／米糊＋匙羹圍兜', note: '如已開始加固適用' },
    { id: 'ov_9', title: '安撫奶嘴／慣用安撫公仔', note: '幫 BB 適應新環境入睡' },
    { id: 'ov_10', title: 'BB 車雨罩／蚊怕水／薄被', note: '應對戶外天氣變化' }
  ]
});

export const NEWBORN_TODO_DEFAULT_ITEMS = Object.freeze([
  { id: 'nb_1', title: '辦理出生登記及領取出世紙', note: 'BB 出世後 42 日內辦理（免費），可網上預約' },
  { id: 'nb_2', title: '申請 $20,000 新生嬰兒獎勵金', note: '須於出世後 6 個月內連同出生登記／網上提交' },
  { id: 'nb_3', title: '登記母嬰健康院預約系統', note: '帶出世紙、父母身份證及出院紙／針卡' },
  { id: 'nb_4', title: '幫 BB 影證件相', note: '申請回港證、護照或身份證備用' },
  { id: 'nb_5', title: '申請兒童身份證／特區護照／回港證', note: '視乎外遊或北上需要辦理' },
  { id: 'nb_6', title: '處理醫療保險／公司福利／報稅免稅額', note: '幫 BB 加保、申請子女免稅額及陪產假' },
  { id: 'nb_7', title: '問屯門會計部找出院數', note: '' }
]);

export const CATEGORIES = Object.freeze({
  feed: '食奶',
  sleep: '瞓覺',
  diaper: '換片',
  health: '體溫生長',
  more: '更多'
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
  both: '尿＋屎'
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

export const DEFAULT_QUICK_NOTE_TAGS = Object.freeze({
  feed: Object.freeze(['掃風好', '少少嘔奶', '食得快', '半夜餵']),
  sleep: Object.freeze(['溢奶', '哭鬧', '自己訓著', '要抱睡']),
  diaper: Object.freeze(['份量多', '有少少稀', '紅屁股', '搽護臀膏']),
  health: Object.freeze(['耳探', '精神好', '打針後', '微燒']),
  more: Object.freeze(['D3', '益生菌', '剪指甲', '沖涼']),
  'more:care:detail': Object.freeze(['臍帶護理', '搽護臀膏', '搽潤膚霜', '剪指甲', '抹面/口腔', '清鼻屎']),
  'more:care': Object.freeze(['臍帶乾爽', '皮膚偏乾', '輕微紅疹', '有少少喊']),
  'more:pump': Object.freeze(['冰袋儲存', '冷藏', '即飲', '有少少塞奶']),
  'more:med': Object.freeze(['跟奶飲', '食晒', '飯後食', '有少少吐']),
  'more:med:detail': Object.freeze(['D3', '益生菌', 'DHA', '退燒藥']),
  'more:bath:detail': Object.freeze(['溫水', '洗頭', '沐浴露', '搽潤膚霜', '剪指甲', '抹身']),
  'more:bath': Object.freeze(['好開心玩水', '有喊扭計', '皮膚偏乾', '有紅點/濕疹']),
  'more:vaccine': Object.freeze(['左大脾', '右大脾', '精神好', '留意發燒']),
  'more:solid': Object.freeze(['食晒', '食咗一半', '冇過敏', '下次再試']),
  'more:milestone': Object.freeze(['首次做到', '做得好穩', '有拍片']),
  'more:tooth:detail': Object.freeze(['下門牙', '上門牙', '側門牙', '犬齒', '大牙', '冒白點', '已出牙仔']),
  'more:tooth': Object.freeze(['流口水多', '愛咬嘢', '牙肉紅腫', '扭計煩躁', '微燒']),
  'more:doctor': Object.freeze(['健康院', '兒科診所', '覆診', '冇發燒'])
});
export const CARE_TAGS = DEFAULT_QUICK_NOTE_TAGS['more:care:detail'];

export const MORE_MULTI_SELECT_ITEMS = Object.freeze({
  care: Object.freeze({
    category: 'more:care:detail',
    label: '點選護理項目（可多選）',
    ariaLabel: '日常護理快捷項目'
  }),
  bath: Object.freeze({
    category: 'more:bath:detail',
    label: '點選沖涼項目（可多選）',
    ariaLabel: '沖涼快捷項目'
  }),
  tooth: Object.freeze({
    category: 'more:tooth:detail',
    label: '點選出牙項目（可多選）',
    ariaLabel: '出牙快捷項目'
  })
});

export const BUILTIN_MORE_TYPES = Object.freeze([
  { id: 'care', label: '日常護理', emoji: '🩹' },
  { id: 'note_entry', label: '筆記', emoji: '📝' },
  { id: 'pump', label: '泵奶', emoji: '🤱' },
  { id: 'med', label: '補充品/食藥', emoji: '💊' },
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

/* ==========================================================================
   WHO / 香港母嬰健康院 0–36 個月兒童生長標準百分位參考數據 (P3 / P50 / P97)
   ========================================================================== */
export const WHO_GROWTH_MONTHS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 21, 24, 30, 36]);

export const WHO_GROWTH_STANDARDS = Object.freeze({
  boy: {
    weightKg: {
      p3:  [2.5, 3.4, 4.4, 5.1, 5.6, 6.1, 6.4, 7.0, 7.5, 7.8, 8.4, 8.9, 9.4, 9.8, 10.7, 11.4],
      p50: [3.3, 4.5, 5.6, 6.4, 7.0, 7.5, 7.9, 8.6, 9.2, 9.6, 10.3, 10.9, 11.5, 12.2, 13.3, 14.3],
      p97: [4.3, 5.7, 7.0, 7.9, 8.6, 9.2, 9.7, 10.5, 11.2, 11.8, 12.7, 13.5, 14.3, 15.1, 16.6, 18.0]
    },
    heightCm: {
      p3:  [46.3, 51.1, 54.7, 57.6, 60.0, 61.9, 63.6, 66.5, 69.0, 71.3, 74.4, 77.2, 79.8, 81.7, 85.5, 89.0],
      p50: [49.9, 54.7, 58.4, 61.4, 63.9, 65.9, 67.6, 70.6, 73.3, 75.7, 79.1, 82.3, 85.1, 87.1, 91.9, 96.1],
      p97: [53.4, 58.4, 62.2, 65.3, 67.8, 69.9, 71.6, 74.7, 77.6, 80.2, 83.9, 87.3, 90.5, 92.6, 98.3, 103.1]
    },
    headCm: {
      p3:  [32.1, 35.1, 37.0, 38.3, 39.4, 40.3, 41.0, 42.2, 43.1, 43.8, 44.6, 45.2, 45.6, 46.0, 46.6, 47.1],
      p50: [34.5, 37.3, 39.1, 40.5, 41.6, 42.6, 43.3, 44.5, 45.4, 46.1, 46.9, 47.4, 47.9, 48.3, 48.9, 49.5],
      p97: [36.9, 39.5, 41.3, 42.7, 43.9, 44.8, 45.6, 46.9, 47.8, 48.5, 49.3, 49.9, 50.4, 50.8, 51.4, 51.9]
    }
  },
  girl: {
    weightKg: {
      p3:  [2.4, 3.2, 4.0, 4.6, 5.1, 5.5, 5.8, 6.3, 6.8, 7.1, 7.7, 8.2, 8.7, 9.2, 10.1, 10.9],
      p50: [3.2, 4.2, 5.1, 5.8, 6.4, 6.9, 7.3, 7.9, 8.5, 8.9, 9.6, 10.2, 10.9, 11.5, 12.7, 13.9],
      p97: [4.2, 5.4, 6.5, 7.4, 8.1, 8.7, 9.2, 10.0, 10.7, 11.3, 12.2, 13.0, 13.8, 14.6, 16.2, 17.8]
    },
    heightCm: {
      p3:  [45.6, 50.0, 53.2, 55.8, 58.0, 59.9, 61.5, 64.3, 66.8, 69.2, 72.4, 75.2, 77.9, 80.3, 84.0, 87.6],
      p50: [49.1, 53.7, 57.1, 59.8, 62.1, 64.0, 65.7, 68.7, 71.5, 74.0, 77.5, 80.7, 83.7, 86.4, 90.7, 95.1],
      p97: [52.7, 57.4, 60.9, 63.8, 66.2, 68.2, 70.0, 73.2, 76.1, 78.9, 82.7, 86.2, 89.6, 92.5, 97.4, 102.5]
    },
    headCm: {
      p3:  [31.7, 34.3, 36.1, 37.3, 38.3, 39.1, 39.8, 40.9, 41.8, 42.5, 43.3, 43.9, 44.4, 44.8, 45.5, 46.1],
      p50: [33.9, 36.5, 38.3, 39.5, 40.6, 41.5, 42.2, 43.4, 44.3, 44.9, 45.7, 46.2, 46.7, 47.2, 47.9, 48.5],
      p97: [36.1, 38.7, 40.5, 41.8, 42.9, 43.8, 44.6, 45.8, 46.7, 47.4, 48.2, 48.8, 49.3, 49.7, 50.4, 51.0]
    }
  }
});