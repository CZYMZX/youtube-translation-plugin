/**
 * offscreen 文档：整条 ASR 采集链在这里跑。
 *
 * tab 音频 → AudioContext → passthrough(gain→destination) → AudioWorklet
 *   → 重采样 16k → VAD 切分 → PCM16 WAV → STT（本地桥 / OpenAI 兼容）→ ASR_RESULT
 *
 * 关键点（踩过才知道）：
 * 1. tab 音频被采集后会被从默认输出"摘走"，必须 gain→destination 直通，否则用户听不到声音。
 * 2. AudioContext 建完立刻 resume()，没有它整条链路静默。
 * 3. 窗口末尾的音频要留 preroll，否则句首辅音被切掉。
 */
'use strict';

const TARGET_RATE = 16000;
const FRAME_MS = 20;

const state = {
  ctx: null,
  stream: null,
  source: null,
  worklet: null,
  gain: null,
  srcRate: 48000,
  settings: null,
  running: false,
  // 重采样残留
  rsCarry: new Float32Array(0),
  // VAD / 分段
  segment: [],
  segmentMs: 0,
  voicedMs: 0,
  silenceMs: 0,
  inSpeech: false,
  // 锚点：content 每 500ms 上报一次「视频时间 ↔ 墙钟」，用于把分片映射回时间轴
  anchor: null,
  // 在途请求
  inflight: false,
  backlog: [],
  seq: 0,
  stats: { chunks: 0, sttMs: 0, lastSttMs: 0, dropped: 0 },
};

/* ------------------------------ 工具 ------------------------------ */

function nowWall() {
  return Date.now();
}

function rmsOf(frame) {
  let sum = 0;
  for (let i = 0; i < frame.length; i += 1) sum += frame[i] * frame[i];
  return Math.sqrt(sum / frame.length);
}

function dbFromRms(rms) {
  return rms <= 0 ? -120 : 20 * Math.log10(rms);
}

/** 线性重采样到 16k；跨帧残留用 rsCarry 拼起来，避免每帧接缝处的爆音与丢样 */
function resampleTo16k(input, srcRate) {
  if (srcRate === TARGET_RATE) return input;
  const merged = new Float32Array(state.rsCarry.length + input.length);
  merged.set(state.rsCarry, 0);
  merged.set(input, state.rsCarry.length);

  const ratio = srcRate / TARGET_RATE;
  const outLen = Math.floor(merged.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, merged.length - 1);
    const frac = pos - i0;
    out[i] = merged[i0] * (1 - frac) + merged[i1] * frac;
  }
  const consumed = Math.floor(outLen * ratio);
  state.rsCarry = merged.slice(consumed);
  return out;
}

/** PCM16 单声道 WAV。零依赖，云端 STT 与 crispasr 都吃这个格式。 */
function encodeWav(float32, sampleRate) {
  const n = float32.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, n * 2, true);
  let off = 44;
  for (let i = 0; i < n; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/* ------------------------------ 采集 ------------------------------ */

async function startAudio(streamId, tabId, settingsPatch) {
  if (state.running) return;
  // ★ offscreen 文档里没有 chrome.storage（只给 chrome.runtime 这点 API），
  // 设置必须由 background 随消息带下来，不能自己去读。
  state.settings = mergeSettings(settingsPatch);
  state.tabId = tabId;

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    });
  } catch (err) {
    // 常见三种：streamId 已被消费/过期（一次性）、标签页音频不可用、权限被拒
    throw new Error(
      `getUserMedia(tab) 失败 —— ${err.name || 'Error'}: ${err.message || err}\n` +
        '可能原因：streamId 已被用过（不可复用）/ 已过期 / 该标签页没有音频轨。请重新点「开始听译」。'
    );
  }
  state.stream = stream;

  const ctx = new AudioContext({ sampleRate: 48000 });
  state.ctx = ctx;
  state.srcRate = ctx.sampleRate;
  if (ctx.state === 'suspended') await ctx.resume();

  const source = ctx.createMediaStreamSource(stream);
  state.source = source;

  // ★ passthrough：不加这一段，用户那边视频就没声音了
  const gain = ctx.createGain();
  gain.gain.value = 1;
  source.connect(gain);
  gain.connect(ctx.destination);
  state.gain = gain;

  await ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm-worklet.js'));
  const worklet = new AudioWorkletNode(ctx, 'pcm-tap');
  worklet.port.onmessage = (ev) => handlePcm(ev.data);
  source.connect(worklet);
  state.worklet = worklet;

  state.running = true;
  resetSegment();
  state.rsCarry = new Float32Array(0);
  report({ type: 'ASR_STATE', state: 'running', srcRate: state.srcRate, engine: state.settings.sttEngine });
}

function stopAudio(reason) {
  state.running = false;
  try {
    state.worklet?.disconnect();
    state.source?.disconnect();
    state.gain?.disconnect();
    state.stream?.getTracks().forEach((t) => t.stop());
    state.ctx?.close();
  } catch (err) {
    console.warn('[offscreen] 停止时出错', err);
  }
  state.ctx = null;
  state.stream = null;
  state.worklet = null;
  state.source = null;
  state.gain = null;
  state.inflight = false;
  state.backlog = [];
  resetSegment();
  report({ type: 'ASR_STATE', state: 'stopped', reason });
}

function resetSegment() {
  state.segment = [];
  state.segmentMs = 0;
  state.voicedMs = 0;
  state.silenceMs = 0;
  state.inSpeech = false;
}

function handlePcm(chunk) {
  if (!state.running) return;
  const pcm16k = resampleTo16k(chunk, state.srcRate);
  if (!pcm16k.length) return;

  const settings = state.settings;
  const frameLen = Math.round((TARGET_RATE * FRAME_MS) / 1000);
  const silenceCut = settings.vadSilenceMs;
  const maxChunk = settings.chunkMs;

  for (let i = 0; i + frameLen <= pcm16k.length; i += frameLen) {
    const frame = pcm16k.subarray(i, i + frameLen);
    const db = dbFromRms(rmsOf(frame));
    const voiced = db > -42;
    const loud = db > -50;

    // 静音且未在说话：直接丢，省钱也防 Whisper 对静音编造文本
    if (!state.inSpeech && !voiced) {
      state.silenceMs = 0;
      continue;
    }

    if (voiced) {
      state.inSpeech = true;
      state.silenceMs = 0;
      state.voicedMs += FRAME_MS;
    } else if (state.inSpeech) {
      state.silenceMs += FRAME_MS;
    }

    if (loud || state.inSpeech) {
      state.segment.push(frame.slice());
      state.segmentMs += FRAME_MS;
    }

    if (state.inSpeech && state.silenceMs >= silenceCut) {
      flushSegment('silence');
      continue;
    }
    if (state.segmentMs >= maxChunk) {
      flushSegment('maxlen');
    }
  }
}

function flushSegment(reason) {
  const voiced = state.voicedMs;
  const samples = state.segment;
  resetSegment();
  // 太短的多半是咳嗽/键盘声，不值得花 2.5 秒去识别
  if (voiced < 250 || samples.length === 0) return;

  const total = samples.reduce((acc, f) => acc + f.length, 0);
  const merged = new Float32Array(total);
  let off = 0;
  for (const f of samples) {
    merged.set(f, off);
    off += f.length;
  }

  const wallEndMs = nowWall();
  const durationMs = Math.round((merged.length / TARGET_RATE) * 1000);
  const wallStartMs = wallEndMs - durationMs;

  const job = { merged, wallStartMs, wallEndMs, durationMs, reason };
  state.backlog.push(job);
  // 桥是单并发且每片约 2.5s，积压只会让字幕越来越滞后 —— 直接丢最老的
  if (state.backlog.length > 2) {
    state.backlog.shift();
    state.stats.dropped += 1;
  }
  pump();
}

async function pump() {
  if (state.inflight || !state.backlog.length) return;
  const job = state.backlog.shift();
  state.inflight = true;
  const started = nowWall();
  try {
    const wav = encodeWav(job.merged, TARGET_RATE);
    const result = await callStt(wav);
    const sttMs = nowWall() - started;
    state.stats.chunks += 1;
    state.stats.sttMs += sttMs;
    state.stats.lastSttMs = sttMs;

    const text = (result.text || '').trim();
    if (text) {
      const videoMs = wallToVideoMs(job.wallEndMs);
      report({
        type: 'ASR_RESULT',
        text,
        videoStartMs: Math.max(0, videoMs - job.durationMs),
        videoEndMs: videoMs,
        durationMs: job.durationMs,
        sttMs,
        engine: state.settings.sttEngine,
        wallMs: nowWall(),
      });
    }
  } catch (err) {
    console.error('[offscreen] STT 失败', err);
    report({ type: 'ASR_STATE', state: 'error', reason: String(err.message || err) });
  } finally {
    state.inflight = false;
    pump();
  }
}

/** 分片是墙钟时间，必须映射回 video.currentTime 才能和时间轴对齐 */
function wallToVideoMs(wallMs) {
  const a = state.anchor;
  if (!a) return 0;
  const rate = a.rate && a.rate > 0 ? a.rate : 1;
  return Math.round(a.videoMs + (wallMs - a.wallMs) * rate);
}

/* ------------------------------ STT ------------------------------ */

async function callStt(wavBlob) {
  const s = state.settings;
  if (s.sttEngine === 'openai') return callOpenAiStt(wavBlob, s);
  return callBridge(wavBlob, s);
}

async function callBridge(wavBlob, s) {
  const url = `${s.bridgeUrl.replace(/\/+$/, '')}/transcribe?lang=${encodeURIComponent(s.sttLang || 'zh')}`;
  const ctrl = new AbortController();
  // 常驻桥热调用约 0.1s；8s 足够覆盖异常，又不会让直播链路拖尾
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav' },
      body: wavBlob,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`桥返回 HTTP ${res.status}`);
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || '桥转写失败');
    return { text: json.text || '' };
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAiStt(wavBlob, s) {
  const form = new FormData();
  form.append('file', wavBlob, 'chunk.wav');
  form.append('model', s.sttModel || 'whisper-1');
  if (s.sttLang) form.append('language', s.sttLang);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${s.openaiBaseUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${s.openaiKey}` },
      body: form,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`STT HTTP ${res.status}: ${(await res.text()).slice(0, 120)}`);
    const json = await res.json();
    return { text: json.text || '' };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ 设置与消息 ------------------------------ */

const DEFAULTS = {
  sttEngine: 'bridge',
  bridgeUrl: 'http://127.0.0.1:8765',
  sttLang: 'zh',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiKey: '',
  sttModel: 'whisper-1',
  vadSilenceMs: 600,
  chunkMs: 2500,
};

function mergeSettings(patch) {
  return { ...DEFAULTS, ...(patch || {}) };
}

function report(msg) {
  // offscreen → SW → content。不能直接用 runtime.sendMessage 打给内容脚本。
  chrome.runtime.sendMessage({ ...msg, __from: 'offscreen', tabId: state.tabId }).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'PING_OFFSCREEN':
      sendResponse({ ok: true, ready: true, running: state.running, srcRate: state.srcRate });
      return true;
    case 'START_AUDIO':
      startAudio(msg.streamId, msg.tabId, msg.settings)
        .then(() => sendResponse({ ok: true, srcRate: state.srcRate, engine: state.settings?.sttEngine }))
        .catch((err) => {
          const detail = `${err && err.name ? err.name + ': ' : ''}${String((err && err.message) || err)}`;
          report({ type: 'ASR_STATE', state: 'error', reason: detail });
          sendResponse({ ok: false, error: detail });
        });
      return true;
    case 'STOP_AUDIO':
      stopAudio(msg.reason || 'user');
      sendResponse({ ok: true });
      return true;
    case 'ANCHOR':
      // content 每 500ms 上报：视频时间 + 墙钟 + 倍速
      state.anchor = { videoMs: msg.videoMs, wallMs: msg.wallMs, rate: msg.rate || 1 };
      sendResponse({ ok: true });
      return true;
    case 'UPDATE_SETTINGS':
      state.settings = mergeSettings(msg.settings);
      sendResponse({ ok: true });
      return true;
    case 'GET_ASR_STATS':
      sendResponse({ ok: true, stats: state.stats, backlog: state.backlog.length, running: state.running });
      return true;
    default:
      return;
  }
});

// 初始配置由 background 在 START_AUDIO 里下发；在收到之前用默认值兜底
state.settings = mergeSettings(null);
