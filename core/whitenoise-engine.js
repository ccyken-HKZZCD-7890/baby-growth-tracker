/* ==========================================================================
   BB成長記錄表 v1.2 — core/whitenoise-engine.js（跨分頁常駐白噪音與錄音引擎）
   1. 100% 離線 Web Audio API 數學合成（0 KB 音檔、零接縫無限循環）：
      粉紅噪音（柔和落雨）、啡噪音（低頻風筒）、白噪音、子宮心跳、節奏「噓～噓～」
   2. 支援播放爸媽 15 秒錄音及自選／Google Drive 私人音檔（無縫循環＋iOS 兼容降級）
   3. 15 / 30 / 60 分鐘自動漸弱停機（最後 30 秒平滑淡出，唔會突然嚇醒 BB）
   4. 內置 15 秒咪高風錄音器（自動揀選 iPhone Safari / Android 支援格式）
   ========================================================================== */

import { AUDIO_MAX_RECORD_SEC, WHITENOISE_PRESETS } from './utils.js';

const FADE_OUT_WINDOW_MS = 30000;

let audioCtx = null;
let masterGain = null;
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

function ensureAudioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) throw new Error('此瀏覽器不支援 Web Audio 音訊播放');
  if (!audioCtx) {
    audioCtx = new Ctx();
    masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    masterGain.connect(audioCtx.destination);
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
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
   Gentle Baby-Safe Synthesized Buffers (Seamless Crossfade Loops)
   ========================================================================== */

function applySeamlessLoopFade(data, sampleRate) {
  // Crossfade last 0.08s into first 0.08s so loop boundary has zero click
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.08), Math.floor(data.length / 4));
  for (let i = 0; i < fadeSamples; i += 1) {
    const ratio = i / fadeSamples;
    const tailIdx = data.length - fadeSamples + i;
    data[i] = data[i] * ratio + data[tailIdx] * (1 - ratio);
  }
}

function buildNoiseBuffer(ctx, kind) {
  const sampleRate = ctx.sampleRate || 44100;
  const durationSec = kind === 'womb' ? 4.0 : (kind === 'shush' ? 2.4 : 5.0);
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const out = buffer.getChannelData(0);

  if (kind === 'white') {
    for (let i = 0; i < length; i += 1) {
      out[i] = (Math.random() * 2 - 1) * 0.35;
    }
    applySeamlessLoopFade(out, sampleRate);
    return buffer;
  }

  if (kind === 'pink') {
    // Paul Kellet refined pink noise filter (warm rainfall texture)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.065;
      b6 = white * 0.115926;
    }
    applySeamlessLoopFade(out, sampleRate);
    return buffer;
  }

  if (kind === 'brown') {
    let lastOut = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      out[i] = lastOut * 2.2;
    }
    applySeamlessLoopFade(out, sampleRate);
    return buffer;
  }

  if (kind === 'womb') {
    // Soft muffled blood-flow brown bed + 60 BPM gentle lub-dub heartbeat (4 beats per 4.0s)
    let lastOut = 0;
    const beatPeriod = 1.0; // 60 BPM calm resting maternal pulse
    for (let i = 0; i < length; i += 1) {
      const t = i / sampleRate;
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.018 * white) / 1.018;
      const bed = lastOut * 1.4;

      const phase = t % beatPeriod;
      let pulse = 0;
      // "Lub" (primary soft thump at 0.05s)
      if (phase < 0.22) {
        const env1 = Math.sin((phase / 0.22) * Math.PI);
        pulse += Math.sin(2 * Math.PI * 52 * phase) * env1 * env1 * 0.36;
      }
      // "Dub" (secondary softer thump at 0.30s)
      if (phase >= 0.26 && phase < 0.44) {
        const p2 = phase - 0.26;
        const env2 = Math.sin((p2 / 0.18) * Math.PI);
        pulse += Math.sin(2 * Math.PI * 44 * p2) * env2 * env2 * 0.24;
      }
      out[i] = Math.max(-0.9, Math.min(0.9, bed + pulse));
    }
    applySeamlessLoopFade(out, sampleRate);
    return buffer;
  }

  // kind === 'shush': Rhythmic soothing "shhh... shhh..." (2.4s = 2 calm breaths)
  let b0 = 0, b1 = 0, b2 = 0;
  const cycle = 1.2;
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    const phase = t % cycle;
    const white = Math.random() * 2 - 1;
    // Soft pink-ish breath
    b0 = 0.99 * b0 + white * 0.09;
    b1 = 0.96 * b1 + white * 0.15;
    b2 = 0.85 * b2 + white * 0.25;
    const breathNoise = (b0 + b1 + b2 + white * 0.3) * 0.28;

    // Smooth bell envelope: 0.78s gentle "shhh", 0.42s quiet pause
    let env = 0.04;
    if (phase < 0.78) {
      const norm = phase / 0.78;
      env = 0.04 + Math.pow(Math.sin(norm * Math.PI), 1.35) * 0.96;
    }
    out[i] = breathNoise * env;
  }
  applySeamlessLoopFade(out, sampleRate);
  return buffer;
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

function applyEffectiveGain(targetVol, rampSec = 0.12) {
  const safe = Math.max(0.0001, Math.min(1, Number(targetVol) || 0.0001));
  if (audioCtx && masterGain) {
    try {
      const nowT = audioCtx.currentTime;
      masterGain.gain.cancelScheduledValues(nowT);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), nowT);
      masterGain.gain.linearRampToValueAtTime(safe, nowT + rampSec);
    } catch (_) {}
  }
  if (fallbackAudioEl) {
    try {
      fallbackAudioEl.volume = Math.max(0, Math.min(1, Number(targetVol) || 0));
    } catch (_) {}
  }
}

/* ==========================================================================
   Public Playback Controls
   ========================================================================== */

export async function playPresetSound(presetId) {
  const preset = WHITENOISE_PRESETS.find((p) => p.id === presetId) || WHITENOISE_PRESETS[0];
  const ctx = ensureAudioContext();
  clearActiveAudioNodes();

  const buffer = buildNoiseBuffer(ctx, preset.id);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;

  // Baby-safe gentle EQ filter to soften harsh piercing frequencies
  const filter = ctx.createBiquadFilter();
  if (preset.id === 'white') {
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, ctx.currentTime);
  } else if (preset.id === 'pink') {
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, ctx.currentTime);
  } else if (preset.id === 'brown') {
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(650, ctx.currentTime);
  } else if (preset.id === 'womb') {
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(260, ctx.currentTime);
  } else {
    // shush bandpass around soft consonant warmth
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1650, ctx.currentTime);
    filter.Q.setValueAtTime(0.75, ctx.currentTime);
  }

  src.connect(filter);
  filter.connect(masterGain);
  activeNodes.push(src, filter);

  state.isPlaying = true;
  state.sourceType = 'preset';
  state.activeId = preset.id;
  state.activeLabel = preset.emoji + ' ' + preset.label;
  state.stopAtMs = state.timerMinutes > 0 ? Date.now() + state.timerMinutes * 60000 : 0;

  masterGain.gain.cancelScheduledValues(ctx.currentTime);
  masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
  src.start(0);
  applyEffectiveGain(state.volume, 0.7);

  startTickLoop();
  emit();
}

export async function playCustomAudioClip({ id, name, dataUrl }) {
  if (!dataUrl) throw new Error('音檔尚未載入');
  clearActiveAudioNodes();

  const displayName = '🎙️ ' + (name || '自訂安撫音檔');

  // Try Web Audio decodeAudioData first for 100% gapless seamless looping
  let playedViaWebAudio = false;
  try {
    const ctx = ensureAudioContext();
    const resp = await fetch(dataUrl);
    const arrayBuf = await resp.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.loop = true;
    src.connect(masterGain);
    activeNodes.push(src);

    masterGain.gain.cancelScheduledValues(ctx.currentTime);
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    src.start(0);
    applyEffectiveGain(state.volume, 0.5);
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
    audio.volume = state.volume;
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
    applyEffectiveGain(0.0001, 0.25);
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
    applyEffectiveGain(state.volume, 0.1);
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