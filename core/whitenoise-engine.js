/* ==========================================================================
   BB成長記錄表 v1.2 — core/whitenoise-engine.js（護耳聲學重造版白噪音與錄音引擎）
   聲學升級重點：
   1. 5 種聲全部經 RMS 均方根標準化＋人耳響度校準＋Soft Limiter 防爆音，切換絕不突襲嚇親 BB
   2. 子宮心跳改採手機喇叭可清晰重現嘅 62 BPM 頻率滑降「噗通、噗通」＋溫柔胎流底聲
   3. 節奏噓聲切除 1500Hz 以下刮地雜音，改為 2.1 秒慢速柔和人聲氣息「噓～」＋靜音換氣位
   4. 粉紅落雨／溫暖風筒／柔化白噪音升級 10 秒等功率無縫循環＋自然微幅呼吸濾波（LFO）
   5. 保留 15/30/60 分鐘最後 30 秒平滑淡出、15 秒爸媽錄音與 Wake Lock 支援
   ========================================================================== */

import { AUDIO_MAX_RECORD_SEC, WHITENOISE_PRESETS } from './utils.js';

const FADE_OUT_WINDOW_MS = 30000;

let audioCtx = null;
let masterGain = null;
let safetyLimiter = null;
let activeNodes = [];
let fallbackAudioEl = null;
let tickIntervalId = null;
let wakeLockSentinel = null;

// Recording state
let mediaRecorder = null;
let mediaStream = null;
let recordChunks = [];
let recordStopTimer = null;
let recordStartMs = 0;

const listeners = new Set();

const state = {
  isPlaying: false,
  sourceType: 'preset', // 'preset' | 'clip'
  activeId: 'pink',
  activeLabel: '🌧️ 粉紅噪音',
  volume: 0.45, // 預設溫和護耳音量 45%
  timerMinutes: 30, // 0 = 無限循環
  stopAtMs: 0,
  isRecording: false,
  recordingElapsedSec: 0
};

function emit() {
  const snap = getEngineState();
  listeners.forEach((fn) => {
    try { fn(snap); } catch (_) {}
  });
}

export function subscribeWhiteNoise(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  try { fn(getEngineState()); } catch (_) {}
  return () => listeners.delete(fn);
}

export function getEngineState() {
  const now = Date.now();
  const remainingMs = (state.isPlaying && state.stopAtMs > 0) ? Math.max(0, state.stopAtMs - now) : 0;
  return {
    isPlaying: state.isPlaying,
    sourceType: state.sourceType,
    activeId: state.activeId,
    activeLabel: state.activeLabel,
    volume: state.volume,
    timerMinutes: state.timerMinutes,
    stopAtMs: state.stopAtMs,
    remainingMs,
    isRecording: state.isRecording,
    recordingElapsedSec: state.recordingElapsedSec
  };
}

/**
 * 將線性推桿 (0.05–1.0) 轉為符合人耳聽覺嘅溫和對數感音量曲線，低音量區更易微調
 */
function toPerceptualGain(vol) {
  const clamped = Math.max(0, Math.min(1, Number(vol) || 0));
  if (clamped <= 0.001) return 0.0001;
  return Math.max(0.0001, Math.pow(clamped, 1.55));
}

async function ensureAudioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) throw new Error('此瀏覽器不支援 Web Audio 音訊播放');
  if (!audioCtx) {
    audioCtx = new Ctx();
    masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0.0001, audioCtx.currentTime);

    // Baby-safe soft-knee limiter prevents sudden loud spikes on any device
    if (typeof audioCtx.createDynamicsCompressor === 'function') {
      safetyLimiter = audioCtx.createDynamicsCompressor();
      safetyLimiter.threshold.setValueAtTime(-10, audioCtx.currentTime);
      safetyLimiter.knee.setValueAtTime(14, audioCtx.currentTime);
      safetyLimiter.ratio.setValueAtTime(6, audioCtx.currentTime);
      safetyLimiter.attack.setValueAtTime(0.005, audioCtx.currentTime);
      safetyLimiter.release.setValueAtTime(0.18, audioCtx.currentTime);
      masterGain.connect(safetyLimiter);
      safetyLimiter.connect(audioCtx.destination);
    } else {
      masterGain.connect(audioCtx.destination);
    }
  }
  if (audioCtx.state === 'suspended') {
    try { await audioCtx.resume(); } catch (_) {}
  }
  return audioCtx;
}

function clearActiveAudioNodes() {
  for (let i = 0; i < activeNodes.length; i += 1) {
    const n = activeNodes[i];
    try {
      if (typeof n.stop === 'function') n.stop();
    } catch (_) {}
    try {
      if (typeof n.disconnect === 'function') n.disconnect();
    } catch (_) {}
  }
  activeNodes = [];

  if (fallbackAudioEl) {
    try {
      fallbackAudioEl.pause();
      fallbackAudioEl.src = '';
    } catch (_) {}
    fallbackAudioEl = null;
  }
}

/* ==========================================================================
   Acoustic Buffer Synthesis Utilities (Equal-Power Crossfade + RMS Calibration)
   ========================================================================== */

/** Gaussian-like smooth random noise (softer and less harsh than uniform Math.random) */
function smoothRand() {
  return (Math.random() + Math.random() + Math.random() - 1.5) * 0.6667;
}

/** Equal-power crossfade at loop seam so continuous sounds have zero dip or click */
function applyEqualPowerLoopFade(data, sampleRate, fadeSec = 0.25) {
  const fadeSamples = Math.min(Math.floor(sampleRate * fadeSec), Math.floor(data.length / 5));
  for (let i = 0; i < fadeSamples; i += 1) {
    const ratio = i / fadeSamples;
    const gainIn = Math.sin(ratio * Math.PI * 0.5);
    const gainOut = Math.cos(ratio * Math.PI * 0.5);
    const tailIdx = data.length - fadeSamples + i;
    data[i] = data[i] * gainIn + data[tailIdx] * gainOut;
  }
}

/** Normalize RMS level and soft-clip peaks so every preset starts from a calibrated energy floor */
function normalizeBufferRms(data, targetRms = 0.22) {
  let sumSq = 0;
  for (let i = 0; i < data.length; i += 1) {
    sumSq += data[i] * data[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, data.length));
  if (rms < 1e-6) return;
  const scale = targetRms / rms;
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i] * scale;
    // Soft tanh-like saturation keeps peaks gentle
    data[i] = v > 0.92 ? 0.92 + 0.08 * Math.tanh(v - 0.92) : (v < -0.92 ? -0.92 + 0.08 * Math.tanh(v + 0.92) : v);
  }
}

function buildPinkRainBuffer(ctx) {
  const sr = ctx.sampleRate || 44100;
  const durationSec = 10.0;
  const length = Math.floor(sr * durationSec);
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);

  // Warm Paul Kellet pink noise bed (soft steady rainfall)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < length; i += 1) {
    const w = smoothRand();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }

  // Layer ultra-gentle soft raindrop micro-texture (organic rain feel, never clicks)
  const dropCount = 38;
  for (let d = 0; d < dropCount; d += 1) {
    const startIdx = Math.floor(Math.random() * (length - Math.floor(sr * 0.08)));
    const freq = 520 + Math.random() * 580; // soft muffled droplet resonance
    const amp = 0.045 + Math.random() * 0.055;
    const dropLen = Math.floor(sr * 0.045);
    for (let j = 0; j < dropLen; j += 1) {
      const t = j / sr;
      const env = Math.sin((j / dropLen) * Math.PI) * Math.exp(-t / 0.014);
      const pitch = freq * (1 + 0.18 * (j / dropLen));
      out[startIdx + j] += Math.sin(2 * Math.PI * pitch * t) * env * amp;
    }
  }

  applyEqualPowerLoopFade(out, sr, 0.3);
  normalizeBufferRms(out, 0.22);
  return buffer;
}

function buildBrownCabinBuffer(ctx) {
  const sr = ctx.sampleRate || 44100;
  const durationSec = 10.0;
  const length = Math.floor(sr * durationSec);
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);

  // Smooth warm brown noise + tiny DC blocker for cozy cabin/hairdryer hum
  let brown = 0;
  let dcPrevIn = 0;
  let dcPrevOut = 0;
  for (let i = 0; i < length; i += 1) {
    const w = smoothRand();
    brown = (brown + 0.022 * w) / 1.022;
    // Remove ultra-low sub-bass DC drift so phone speakers stay clean
    const hp = brown - dcPrevIn + 0.994 * dcPrevOut;
    dcPrevIn = brown;
    dcPrevOut = hp;
    out[i] = hp;
  }

  applyEqualPowerLoopFade(out, sr, 0.3);
  normalizeBufferRms(out, 0.24);
  return buffer;
}

function buildSoftWhiteBuffer(ctx) {
  const sr = ctx.sampleRate || 44100;
  const durationSec = 10.0;
  const length = Math.floor(sr * durationSec);
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);

  // One-pole gently softened Gaussian noise (silky air, never harsh or spiky)
  let prev = 0;
  for (let i = 0; i < length; i += 1) {
    const w = smoothRand();
    prev = prev * 0.45 + w * 0.55;
    out[i] = prev;
  }

  applyEqualPowerLoopFade(out, sr, 0.25);
  normalizeBufferRms(out, 0.20);
  return buffer;
}

/**
 * 子宮心跳（專為手機喇叭聲學調校）：
 * 透過 155→68 Hz 頻率滑降＋溫暖二／三次泛音（Psychoacoustic Missing Fundamental），
 * 令手機小喇叭即使開細聲依然清楚呈現厚實柔和嘅「噗通、噗通」心跳，配極輕胎內血流底聲。
 */
function buildWombHeartbeatBuffer(ctx) {
  const sr = ctx.sampleRate || 44100;
  const beatPeriod = 0.96; // 62.5 BPM calm maternal resting pulse
  const beatCount = 6;
  const durationSec = beatPeriod * beatCount; // 5.76s exact integer beats -> seamless rhythm
  const length = Math.floor(sr * durationSec);
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);

  // Soft muffled placental fluid bed
  let brown = 0;
  let smoothBed = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / sr;
    const w = smoothRand();
    brown = (brown + 0.015 * w) / 1.015;
    smoothBed = smoothBed * 0.92 + brown * 0.08;

    // Offset by 0.10s so loop boundary sits in quiet rest between beats
    const phase = (t - 0.10 + beatPeriod) % beatPeriod;

    // Subtle arterial blood-flow swish right after Lub
    const swishEnv = phase >= 0.05 && phase < 0.62
      ? 0.72 + 0.28 * Math.sin(((phase - 0.05) / 0.57) * Math.PI)
      : 0.72;
    let sample = smoothBed * 1.15 * swishEnv;

    // Beat 1: "Lub" (噗) — warm pitch-dropping drum-like thump (150 Hz -> 68 Hz)
    if (phase < 0.17) {
      const p = phase;
      const tau = 0.042;
      const fEnd = 68;
      const fDrop = 82; // starts at 150 Hz
      const phi = 2 * Math.PI * (fEnd * p + fDrop * tau * (1 - Math.exp(-p / tau)));
      const attack = 1 - Math.exp(-p / 0.011);
      const decay = Math.exp(-p / 0.048);
      const tailFade = p > 0.13 ? Math.cos(((p - 0.13) / 0.04) * Math.PI * 0.5) : 1;
      const env = attack * decay * tailFade;
      const tone = Math.sin(phi) * 0.62 + Math.sin(2 * phi) * 0.28 + Math.sin(3 * phi) * 0.10;
      sample += tone * env * 0.88;
    }

    // Beat 2: "Dub" (通) — slightly lighter & subtly higher thump (175 Hz -> 82 Hz) at +0.26s
    if (phase >= 0.26 && phase < 0.41) {
      const p2 = phase - 0.26;
      const tau2 = 0.036;
      const fEnd2 = 82;
      const fDrop2 = 93; // starts at 175 Hz
      const phi2 = 2 * Math.PI * (fEnd2 * p2 + fDrop2 * tau2 * (1 - Math.exp(-p2 / tau2)));
      const attack2 = 1 - Math.exp(-p2 / 0.010);
      const decay2 = Math.exp(-p2 / 0.040);
      const tailFade2 = p2 > 0.115 ? Math.cos(((p2 - 0.115) / 0.035) * Math.PI * 0.5) : 1;
      const env2 = attack2 * decay2 * tailFade2;
      const tone2 = Math.sin(phi2) * 0.60 + Math.sin(2 * phi2) * 0.30 + Math.sin(3 * phi2) * 0.10;
      sample += tone2 * env2 * 0.64;
    }

    out[i] = sample;
  }

  applyEqualPowerLoopFade(out, sr, 0.06);
  normalizeBufferRms(out, 0.20);
  return buffer;
}

/**
 * 節奏「噓～噓～」聲（告別刮地聲）：
 * 慢速 2.1 秒自然呼吸節奏（0.28s 柔和起氣 → 0.68s 輕柔呼氣 → 0.44s 漸弱收尾 → 0.70s 安靜換氣），
 * 配合高通 1500Hz 濾走粗糙低中頻，聽感似爸媽輕輕喺耳邊「噓～～」。
 */
function buildSoftShushBuffer(ctx) {
  const sr = ctx.sampleRate || 44100;
  const cycleSec = 2.1; // 慢速平靜呼吸節奏，唔急促唔刮耳
  const cycles = 3;
  const durationSec = cycleSec * cycles; // 6.3s exact breaths
  const length = Math.floor(sr * durationSec);
  const buffer = ctx.createBuffer(1, length, sr);
  const out = buffer.getChannelData(0);

  let lp = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / sr;
    const phase = t % cycleSec;

    // Soft airy breath source
    const w = smoothRand();
    lp = lp * 0.25 + w * 0.75;

    // Gentle exhalation envelope starting at 0.14s, ending at 1.54s (0.70s calm silence between shushes)
    let env = 0;
    if (phase >= 0.14 && phase < 1.54) {
      const p = phase - 0.14; // 0 .. 1.40s
      if (p < 0.28) {
        // Soft raised-cosine attack
        env = 0.5 * (1 - Math.cos((p / 0.28) * Math.PI));
      } else if (p < 0.96) {
        // Gentle sustained breath with slight natural exhale taper
        env = 1.0 - 0.16 * ((p - 0.28) / 0.68);
      } else {
        // Silky exhale fade-out
        env = 0.84 * 0.5 * (1 + Math.cos(((p - 0.96) / 0.44) * Math.PI));
      }
    }

    // Tiny soft room air floor (0.015) so silence between breaths doesn't feel abruptly muted
    out[i] = lp * (0.015 + env * 0.985);
  }

  normalizeBufferRms(out, 0.22);
  return buffer;
}

function buildNoiseBuffer(ctx, kind) {
  if (kind === 'pink') return buildPinkRainBuffer(ctx);
  if (kind === 'brown') return buildBrownCabinBuffer(ctx);
  if (kind === 'white') return buildSoftWhiteBuffer(ctx);
  if (kind === 'womb') return buildWombHeartbeatBuffer(ctx);
  return buildSoftShushBuffer(ctx);
}

/**
 * 替每種聲音建構專屬聲學濾波鏈與響度平衡（確保 5 種聲體感音量一致、全部護耳唔刺耳）
 */
function connectPresetChain(ctx, src, presetId) {
  const presetGain = ctx.createGain();
  const createdNodes = [src, presetGain];

  const attachFilterLfo = (targetFilter, rateHz, depthHz) => {
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(rateHz, ctx.currentTime);
    lfoGain.gain.setValueAtTime(depthHz, ctx.currentTime);
    lfo.connect(lfoGain);
    lfoGain.connect(targetFilter.frequency);
    lfo.start(0);
    createdNodes.push(lfo, lfoGain);
  };

  if (presetId === 'pink') {
    // 柔和落雨：去低頻悶聲 + 溫潤低通 + 超慢自然雨勢呼吸起伏
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(140, ctx.currentTime);
    hp.Q.setValueAtTime(0.6, ctx.currentTime);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1350, ctx.currentTime);
    lp.Q.setValueAtTime(0.55, ctx.currentTime);

    attachFilterLfo(lp, 0.11, 180);
    presetGain.gain.setValueAtTime(0.52, ctx.currentTime);

    src.connect(hp);
    hp.connect(lp);
    lp.connect(presetGain);
    presetGain.connect(masterGain);
    createdNodes.push(hp, lp);
    return createdNodes;
  }

  if (presetId === 'brown') {
    // 溫暖風筒／機艙：防破音高通 + 200Hz 暖身補償 + 440Hz 深低通（零沙沙聲）
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(75, ctx.currentTime);
    hp.Q.setValueAtTime(0.7, ctx.currentTime);

    const warm = ctx.createBiquadFilter();
    warm.type = 'peaking';
    warm.frequency.setValueAtTime(210, ctx.currentTime);
    warm.Q.setValueAtTime(0.9, ctx.currentTime);
    warm.gain.setValueAtTime(3.2, ctx.currentTime);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(440, ctx.currentTime);
    lp.Q.setValueAtTime(0.65, ctx.currentTime);

    attachFilterLfo(lp, 0.08, 45);
    presetGain.gain.setValueAtTime(0.82, ctx.currentTime);

    src.connect(hp);
    hp.connect(warm);
    warm.connect(lp);
    lp.connect(presetGain);
    presetGain.connect(masterGain);
    createdNodes.push(hp, warm, lp);
    return createdNodes;
  }

  if (presetId === 'white') {
    // 柔化護耳白噪音：壓低 2.5–3.5kHz 刺耳區＋降低響度電平，徹底解決比其他聲大聲嚇親問題
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(260, ctx.currentTime);
    hp.Q.setValueAtTime(0.6, ctx.currentTime);

    const notch = ctx.createBiquadFilter();
    notch.type = 'peaking';
    notch.frequency.setValueAtTime(3000, ctx.currentTime);
    notch.Q.setValueAtTime(0.8, ctx.currentTime);
    notch.gain.setValueAtTime(-6.5, ctx.currentTime);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1950, ctx.currentTime);
    lp.Q.setValueAtTime(0.55, ctx.currentTime);

    presetGain.gain.setValueAtTime(0.32, ctx.currentTime);

    src.connect(hp);
    hp.connect(notch);
    notch.connect(lp);
    lp.connect(presetGain);
    presetGain.connect(masterGain);
    createdNodes.push(hp, notch, lp);
    return createdNodes;
  }

  if (presetId === 'womb') {
    // 子宮心跳：保留 80–480Hz 清晰心跳泛音並切走所有高頻沙沙聲
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(65, ctx.currentTime);
    hp.Q.setValueAtTime(0.7, ctx.currentTime);

    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.setValueAtTime(165, ctx.currentTime);
    body.Q.setValueAtTime(1.0, ctx.currentTime);
    body.gain.setValueAtTime(3.5, ctx.currentTime);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, ctx.currentTime);
    lp.Q.setValueAtTime(0.65, ctx.currentTime);

    presetGain.gain.setValueAtTime(0.95, ctx.currentTime);

    src.connect(hp);
    hp.connect(body);
    body.connect(lp);
    lp.connect(presetGain);
    presetGain.connect(masterGain);
    createdNodes.push(hp, body, lp);
    return createdNodes;
  }

  // presetId === 'shush': 人聲輕氣音「噓～」（切走 1500Hz 以下刮地雜音＋柔化高頻氣聲）
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(1550, ctx.currentTime);
  hp.Q.setValueAtTime(0.75, ctx.currentTime);

  const formant = ctx.createBiquadFilter();
  formant.type = 'peaking';
  formant.frequency.setValueAtTime(2800, ctx.currentTime);
  formant.Q.setValueAtTime(1.2, ctx.currentTime);
  formant.gain.setValueAtTime(3.2, ctx.currentTime);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(4200, ctx.currentTime);
  lp.Q.setValueAtTime(0.7, ctx.currentTime);

  presetGain.gain.setValueAtTime(0.30, ctx.currentTime);

  src.connect(hp);
  hp.connect(formant);
  formant.connect(lp);
  lp.connect(presetGain);
  presetGain.connect(masterGain);
  createdNodes.push(hp, formant, lp);
  return createdNodes;
}

function startTickLoop() {
  if (tickIntervalId) window.clearInterval(tickIntervalId);
  tickIntervalId = window.setInterval(() => {
    if (!state.isPlaying) return;
    const now = Date.now();
    if (state.stopAtMs > 0) {
      const rem = state.stopAtMs - now;
      if (rem <= 0) {
        stopWhiteNoise();
        return;
      }
      // Smooth 30-second gentle fade-out before timer stops
      if (rem <= FADE_OUT_WINDOW_MS) {
        const factor = Math.max(0.001, rem / FADE_OUT_WINDOW_MS);
        applyEffectiveGain(state.volume * factor, 0.25);
      }
    }
    emit();
  }, 500);
}

function applyEffectiveGain(targetVol, rampSec = 0.14) {
  const perceptual = toPerceptualGain(targetVol);
  if (audioCtx && masterGain) {
    try {
      const nowT = audioCtx.currentTime;
      masterGain.gain.cancelScheduledValues(nowT);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), nowT);
      masterGain.gain.linearRampToValueAtTime(perceptual, nowT + rampSec);
    } catch (_) {}
  }
  if (fallbackAudioEl) {
    try {
      fallbackAudioEl.volume = Math.max(0, Math.min(1, perceptual));
    } catch (_) {}
  }
}

/* ==========================================================================
   Public Playback Controls
   ========================================================================== */

export async function playPresetSound(presetId) {
  const preset = WHITENOISE_PRESETS.find((p) => p.id === presetId) || WHITENOISE_PRESETS[0];
  const ctx = await ensureAudioContext();
  clearActiveAudioNodes();

  const buffer = buildNoiseBuffer(ctx, preset.id);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;

  activeNodes = connectPresetChain(ctx, src, preset.id);

  state.isPlaying = true;
  state.sourceType = 'preset';
  state.activeId = preset.id;
  state.activeLabel = preset.emoji + ' ' + preset.label;
  state.stopAtMs = state.timerMinutes > 0 ? Date.now() + state.timerMinutes * 60000 : 0;

  masterGain.gain.cancelScheduledValues(ctx.currentTime);
  masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
  src.start(0);
  // Gentle 0.8s fade-in so switching sounds never startles baby
  applyEffectiveGain(state.volume, 0.8);

  startTickLoop();
  emit();
}

/**
 * 將自訂音檔首尾做等功率交疊融合（Equal-Power Crossfade），徹底消除循環接位「咔」聲與音量跌落：
 * - ≥ 18 秒嘅環境音檔（如 45–60 秒落雨／風筒／白噪音）：自動交疊首尾 2.0 秒，實現真・無縫無限循環
 * - 2–18 秒嘅短錄音（如 15 秒爸媽噓聲）：只做 0.15 秒輕柔接縫，除爆音但唔會令說話重疊
 */
function makeSeamlessAudioBuffer(ctx, audioBuf) {
  if (!audioBuf || audioBuf.duration < 2) return audioBuf;
  const sr = audioBuf.sampleRate;
  const len = audioBuf.length;
  const targetFadeSec = audioBuf.duration >= 18 ? 2.0 : 0.15;
  const fadeSamples = Math.min(Math.floor(sr * targetFadeSec), Math.floor(len * 0.2));
  if (fadeSamples < 64) return audioBuf;

  const newLen = len - fadeSamples;
  const outBuf = ctx.createBuffer(audioBuf.numberOfChannels, newLen, sr);

  for (let ch = 0; ch < audioBuf.numberOfChannels; ch += 1) {
    const src = audioBuf.getChannelData(ch);
    const dst = outBuf.getChannelData(ch);

    // 首段 fadeSamples：尾段由 1→0 淡出，同時首段由 0→1 淡入（sin²+cos²=1 等功率無縫銜接）
    for (let i = 0; i < fadeSamples; i += 1) {
      const ratio = i / fadeSamples;
      const gainIn = Math.sin(ratio * Math.PI * 0.5);
      const gainOut = Math.cos(ratio * Math.PI * 0.5);
      dst[i] = src[i] * gainIn + src[newLen + i] * gainOut;
    }

    // 其餘中段直接拷貝，結尾 (newLen - 1) 剛好無縫接回 dst[0] (= src[newLen])
    for (let i = fadeSamples; i < newLen; i += 1) {
      dst[i] = src[i];
    }
  }
  return outBuf;
}

export async function playCustomAudioClip({ id, name, dataUrl }) {
  if (!dataUrl) throw new Error('音檔尚未載入');
  clearActiveAudioNodes();

  const displayName = '🎙️ ' + (name || '自訂安撫音檔');

  // Try Web Audio decodeAudioData first for 100% gapless equal-power seamless looping
  let playedViaWebAudio = false;
  try {
    const ctx = await ensureAudioContext();
    const resp = await fetch(dataUrl);
    const arrayBuf = await resp.arrayBuffer();
    const rawBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    const seamlessBuf = makeSeamlessAudioBuffer(ctx, rawBuf);

    const src = ctx.createBufferSource();
    src.buffer = seamlessBuf;
    src.loop = true;
    src.connect(masterGain);
    activeNodes.push(src);

    masterGain.gain.cancelScheduledValues(ctx.currentTime);
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    src.start(0);
    applyEffectiveGain(state.volume, 0.6);
    playedViaWebAudio = true;
  } catch (_) {
    playedViaWebAudio = false;
  }

  // Fallback to native HTMLAudioElement (helps with certain iOS Safari codecs)
  if (!playedViaWebAudio) {
    const audio = new Audio();
    audio.src = dataUrl;
    audio.loop = true;
    audio.playsInline = true;
    audio.volume = toPerceptualGain(state.volume);
    await audio.play();
    fallbackAudioEl = audio;
  }

  state.isPlaying = true;
  state.sourceType = 'clip';
  state.activeId = id || 'custom';
  state.activeLabel = displayName;
  state.stopAtMs = state.timerMinutes > 0 ? Date.now() + state.timerMinutes * 60000 : 0;

  startTickLoop();
  emit();
}

export function stopWhiteNoise() {
  if (!state.isPlaying && activeNodes.length === 0 && !fallbackAudioEl) return;

  if (tickIntervalId) {
    window.clearInterval(tickIntervalId);
    tickIntervalId = null;
  }

  state.isPlaying = false;
  state.stopAtMs = 0;

  if (audioCtx && masterGain && activeNodes.length > 0) {
    applyEffectiveGain(0, 0.25);
    const nodesToStop = activeNodes.slice();
    activeNodes = [];
    window.setTimeout(() => {
      for (let i = 0; i < nodesToStop.length; i += 1) {
        try { if (typeof nodesToStop[i].stop === 'function') nodesToStop[i].stop(); } catch (_) {}
        try { if (typeof nodesToStop[i].disconnect === 'function') nodesToStop[i].disconnect(); } catch (_) {}
      }
    }, 280);
  } else {
    clearActiveAudioNodes();
  }

  if (fallbackAudioEl) {
    try {
      fallbackAudioEl.pause();
      fallbackAudioEl.src = '';
    } catch (_) {}
    fallbackAudioEl = null;
  }

  emit();
}

export function setWhiteNoiseVolume(nextVol) {
  const safe = Math.max(0.05, Math.min(1, Number(nextVol) || 0.45));
  state.volume = Math.round(safe * 100) / 100;
  if (state.isPlaying) {
    applyEffectiveGain(state.volume, 0.12);
  }
  emit();
  return state.volume;
}

export function setWhiteNoiseTimer(minutes) {
  const m = Math.max(0, Math.min(180, Math.round(Number(minutes) || 0)));
  state.timerMinutes = m;
  if (state.isPlaying) {
    state.stopAtMs = m > 0 ? Date.now() + m * 60000 : 0;
  }
  emit();
  return state.timerMinutes;
}

/* ==========================================================================
   15-Second Parent Voice Recorder (Cross-Platform iOS Safari + Android)
   ========================================================================== */

function pickSupportedRecorderMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus'
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
  }
  return '';
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('讀取錄音資料失敗'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

export function isRecordingSupported() {
  return Boolean(
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

export async function startParentVoiceRecording(onCompleted, onError) {
  if (!isRecordingSupported()) {
    throw new Error('此瀏覽器不支援網頁錄音，你可改用手機「語音備忘錄」錄音再經「揀選音檔」匯入');
  }
  if (state.isRecording) return;

  // Pause white noise while recording so mic captures clean parent voice
  if (state.isPlaying) stopWhiteNoise();

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  });

  const mimeType = pickSupportedRecorderMime();
  recordChunks = [];
  mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);

  mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) recordChunks.push(e.data);
  };

  mediaRecorder.onerror = () => {
    cleanupRecorder();
    if (typeof onError === 'function') onError(new Error('錄音中途發生異常'));
  };

  mediaRecorder.onstop = async () => {
    const durationSec = Math.max(1, Math.min(AUDIO_MAX_RECORD_SEC, Math.round((Date.now() - recordStartMs) / 1000)));
    const finalMime = (mediaRecorder && mediaRecorder.mimeType) || mimeType || 'audio/webm';
    const blob = new Blob(recordChunks, { type: finalMime });
    cleanupRecorder();

    if (!blob || blob.size === 0) {
      if (typeof onError === 'function') onError(new Error('錄音內容為空，請再試一次'));
      return;
    }

    try {
      const dataUrl = await blobToDataUrl(blob);
      const base64 = dataUrl.indexOf(',') > -1 ? dataUrl.split(',')[1] : '';
      const ext = finalMime.includes('mp4') ? 'm4a' : (finalMime.includes('ogg') ? 'ogg' : 'webm');
      if (typeof onCompleted === 'function') {
        onCompleted({
          dataUrl,
          base64,
          mimeType: finalMime.split(';')[0],
          ext,
          durationSec,
          sizeBytes: blob.size
        });
      }
    } catch (err) {
      if (typeof onError === 'function') onError(err);
    }
  };

  recordStartMs = Date.now();
  state.isRecording = true;
  state.recordingElapsedSec = 0;
  mediaRecorder.start(250);
  emit();

  if (recordStopTimer) window.clearInterval(recordStopTimer);
  recordStopTimer = window.setInterval(() => {
    if (!state.isRecording) {
      window.clearInterval(recordStopTimer);
      recordStopTimer = null;
      return;
    }
    const elapsed = Math.floor((Date.now() - recordStartMs) / 1000);
    state.recordingElapsedSec = Math.min(AUDIO_MAX_RECORD_SEC, elapsed);
    emit();
    if (elapsed >= AUDIO_MAX_RECORD_SEC) {
      stopParentVoiceRecording();
    }
  }, 250);
}

export function stopParentVoiceRecording() {
  if (recordStopTimer) {
    window.clearInterval(recordStopTimer);
    recordStopTimer = null;
  }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch (_) {}
  } else {
    cleanupRecorder();
  }
}

function cleanupRecorder() {
  if (recordStopTimer) {
    window.clearInterval(recordStopTimer);
    recordStopTimer = null;
  }
  if (mediaStream) {
    try {
      mediaStream.getTracks().forEach((t) => t.stop());
    } catch (_) {}
    mediaStream = null;
  }
  mediaRecorder = null;
  recordChunks = [];
  state.isRecording = false;
  state.recordingElapsedSec = 0;
  emit();
}

/* ==========================================================================
   Screen Wake Lock Helper (For Pure Black Anti-Misclick Mode)
   ========================================================================== */

export async function requestBlackoutWakeLock() {
  if (typeof navigator === 'undefined' || !navigator.wakeLock) return false;
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
    return true;
  } catch (_) {
    return false;
  }
}

export async function releaseBlackoutWakeLock() {
  if (!wakeLockSentinel) return;
  try {
    await wakeLockSentinel.release();
  } catch (_) {}
  wakeLockSentinel = null;
}