/* ==========================================================================
   BB成長記錄表 v1.3.1 — core/whitenoise-engine.js（精簡護耳無縫循環音檔與錄音引擎）
   核心職責：
   1. 護耳對數音量曲線＋Soft-Knee Limiter 防爆音保護 BB 聽力
   2. 自訂／Google Drive 音檔自動等功率無縫循環（makeSeamlessAudioBuffer：長音檔 2 秒交疊融合，短錄音 0.15 秒除咔聲）
   3. 15 / 30 / 60 分鐘最後 30 秒平滑淡出、15 秒爸媽錄音與純黑模式 Wake Lock
   ========================================================================== */

import { AUDIO_MAX_RECORD_SEC } from './utils.js';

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
let playSeq = 0;
let recordingStarting = false;
let cachedClipId = '';
let cachedSeamlessBuf = null;

const listeners = new Set();

const state = {
  isPlaying: false,
  sourceType: 'clip',
  activeId: '',
  activeLabel: '安撫音檔',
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
export function toPerceptualGain(vol) {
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
   Equal-Power Seamless Loop & Playback Controls
   ========================================================================== */

/**
 * 將自訂音檔首尾做等功率交疊融合（Equal-Power Crossfade），徹底消除循環接位「咔」聲與音量跌落：
 * - ≥ 18 秒嘅環境音檔（如 45–60 秒落雨／風筒／白噪音）：自動交疊首尾 2.0 秒，實現真・無縫無限循環
 * - 2–18 秒嘅短錄音（如 15 秒爸媽噓聲）：只做 0.15 秒輕柔接縫，除爆音但唔會令說話重疊
 */
export function makeSeamlessAudioBuffer(ctx, audioBuf) {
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

    for (let i = 0; i < fadeSamples; i += 1) {
      const ratio = i / fadeSamples;
      const gainIn = Math.sin(ratio * Math.PI * 0.5);
      const gainOut = Math.cos(ratio * Math.PI * 0.5);
      dst[i] = src[i] * gainIn + src[newLen + i] * gainOut;
    }

    dst.set(src.subarray(fadeSamples, newLen), fadeSamples);
  }
  return outBuf;
}

export async function playCustomAudioClip({ id, name, dataUrl }) {
  if (!dataUrl) throw new Error('音檔尚未載入');
  const mySeq = ++playSeq;
  clearActiveAudioNodes();

  const displayName = '🎙️ ' + (name || '自訂安撫音檔');

  let playedViaWebAudio = false;
  try {
    const ctx = await ensureAudioContext();
    if (mySeq !== playSeq) return;
    let seamlessBuf = (id && id === cachedClipId && cachedSeamlessBuf) ? cachedSeamlessBuf : null;
    if (!seamlessBuf) {
      const resp = await fetch(dataUrl);
      if (mySeq !== playSeq) return;
      const arrayBuf = await resp.arrayBuffer();
      if (mySeq !== playSeq) return;
      const rawBuf = await ctx.decodeAudioData(arrayBuf);
      if (mySeq !== playSeq) return;
      seamlessBuf = makeSeamlessAudioBuffer(ctx, rawBuf);
      if (id) {
        cachedClipId = id;
        cachedSeamlessBuf = seamlessBuf;
      }
    }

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
    if (mySeq !== playSeq) return;
    playedViaWebAudio = false;
  }

  if (mySeq !== playSeq) return;

  if (!playedViaWebAudio) {
    const audio = new Audio();
    audio.src = dataUrl;
    audio.loop = true;
    audio.playsInline = true;
    audio.volume = toPerceptualGain(state.volume);
    await audio.play();
    if (mySeq !== playSeq) {
      try { audio.pause(); audio.src = ''; } catch (_) {}
      return;
    }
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
  playSeq += 1;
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
  if (state.isRecording || recordingStarting) return;
  recordingStarting = true;

  if (state.isPlaying) stopWhiteNoise();

  try {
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
  } catch (err) {
    cleanupRecorder();
    throw err;
  } finally {
    recordingStarting = false;
  }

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
    if (wakeLockSentinel) {
      try { await wakeLockSentinel.release(); } catch (_) {}
      wakeLockSentinel = null;
    }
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
