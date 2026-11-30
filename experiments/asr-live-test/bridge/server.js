#!/usr/bin/env node
/**
 * 本地 ASR 桥：把浏览器传上来的 WAV 分片交给 crispasr 转写。
 *
 * 两种模式（config.json 的 mode 切换）：
 *   persistent  默认。启动时拉起一次 `crispasr --server`，模型只加载一次，
 *               之后每片转发到 /v1/audio/transcriptions。实测热调用 0.08–0.12s。
 *   spawn       旧实现。每片 spawn 一次 CLI（约 2.45s），仅作 A/B 对照与退路。
 *
 * 关键实测（RTX 3060 Laptop 6GB, crispasr 0.8.28, qwen3-asr-1.7b-q4_k）：
 *   -l auto 首请求 101s（whisper-tiny 语言检测模型首次下载 + CUDA 预热）
 *   -l zh   首请求 1.24s（CUDA graph warmup），之后 0.086s
 * 所以这里固定 -l <defaultLang> 并在启动后主动 POST 一段静音 WAV 预热。
 *
 * 零依赖，Node 18+（建议 22）。接口：
 *   POST /transcribe?lang=zh  body = WAV 二进制 → { ok, text, segments, ms }
 *   GET  /health                              → { ok, mode, ready, warming, ... }
 *   POST /shutdown                           → 优雅停止（供 native host 调用）
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const PID_PATH = path.join(__dirname, '.bridge.pid');

function loadConfig() {
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  return {
    mode: raw.mode === 'spawn' ? 'spawn' : 'persistent',
    port: Number(raw.port) || 8765,
    host: raw.host || '127.0.0.1',
    asrPort: Number(raw.asrPort) || 8080,
    hotwords: Array.isArray(raw.hotwords) ? raw.hotwords.filter(Boolean) : [],
    warmup: raw.warmup !== false,
    defaultLang: raw.defaultLang || 'zh',
    timeoutMs: Number(raw.timeoutMs) || 20000,
    keepTempFiles: !!raw.keepTempFiles,
    crispasr: {
      exe: raw.crispasr?.exe,
      model: raw.crispasr?.model,
      backend: raw.crispasr?.backend || '',
      gpu: raw.crispasr?.gpu !== false,
      threads: Number(raw.crispasr?.threads) || 4,
    },
  };
}

const cfg = loadConfig();

for (const [label, file] of [['crispasr.exe', cfg.crispasr.exe], ['模型文件', cfg.crispasr.model]]) {
  if (!file || !fs.existsSync(file)) {
    console.error(`[bridge] 找不到${label}: ${file}`);
    console.error('[bridge] 请修改 bridge/config.json 里的路径');
    process.exit(1);
  }
}

const ASR_BASE = `http://127.0.0.1:${cfg.asrPort}`;
const MODEL_NAME = path.basename(cfg.crispasr.model);

let asrChild = null;
let asrLog = [];
let ready = false;
let warming = false;
let chain = Promise.resolve();
let pending = 0;
const stats = { jobs: 0, failures: 0, totalMs: 0, lastMs: 0, modeMs: [] };

function enqueue(job) {
  pending += 1;
  const run = chain.then(job).finally(() => { pending -= 1; });
  chain = run.catch(() => {});
  return run;
}

function pushLog(line) {
  asrLog.push(String(line).trim());
  if (asrLog.length > 200) asrLog.shift();
}

/* ---------------------- 常驻 ASR server ---------------------- */

function buildServerArgs() {
  const args = [
    '--backend', cfg.crispasr.backend,
    '--model', cfg.crispasr.model,
    '--server',
    '--port', String(cfg.asrPort),
    '--host', '127.0.0.1',
    '--ws-port', '-1',
    '--wyoming-port', '-1',
    '--cors-origin', '*',
    '-l', cfg.defaultLang,
  ];
  if (cfg.hotwords.length) args.push('--hotwords', cfg.hotwords.join(','));
  if (!cfg.crispasr.gpu) args.push('--no-gpu');
  return args;
}

function makeSilentWav(seconds = 1) {
  const n = 16000 * 2 * seconds;
  const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
}

function multipartWav(wavBuffer, fields) {
  const boundary = '----atl' + Date.now().toString(16);
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="chunk.wav"\r\n` +
    'Content-Type: audio/wav\r\n\r\n'
  ));
  parts.push(wavBuffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { boundary, body: Buffer.concat(parts) };
}

async function postTranscription(wavBuffer, lang, timeoutMs) {
  const { boundary, body } = multipartWav(wavBuffer, {
    model: MODEL_NAME,
    language: lang,
    response_format: 'verbose_json',
  });
  const res = await fetch(`${ASR_BASE}/v1/audio/transcriptions`, {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`crispasr server HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const json = await res.json();
  const segments = (Array.isArray(json.segments) ? json.segments : [])
    .map((s) => ({
      from: Math.round((Number(s.start) || 0) * 1000),
      to: Math.round((Number(s.end) || 0) * 1000),
      text: String(s.text ?? '').trim(),
    }))
    .filter((s) => s.text);
  const text = segments.length
    ? segments.map((s) => s.text).join('').trim()
    : String(json.text ?? '').trim();
  return { text, segments };
}

async function waitForHealth(timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (asrChild && asrChild.exitCode !== null) {
      throw new Error(`crispasr server 提前退出（code ${asrChild.exitCode}）：${asrLog.slice(-3).join(' | ')}`);
    }
    try {
      const r = await fetch(`${ASR_BASE}/health`, { signal: AbortSignal.timeout(1200) });
      if (r.ok) return;
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`crispasr server 在 ${timeoutMs}ms 内未就绪`);
}

async function startAsrServer() {
  const isUp = await fetch(`${ASR_BASE}/health`, { signal: AbortSignal.timeout(800) })
    .then((r) => r.ok).catch(() => false);
  if (isUp) {
    console.log(`[bridge] 复用已运行的 crispasr server（端口 ${cfg.asrPort}）`);
  } else {
    const args = buildServerArgs();
    console.log('[bridge] 启动常驻 ASR server: ' + [cfg.crispasr.exe, ...args].join(' '));
    asrChild = spawn(cfg.crispasr.exe, args, {
      cwd: path.dirname(cfg.crispasr.exe),
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    asrChild.stderr.on('data', (d) => {
      for (const line of d.toString().split('\n')) if (line.trim()) pushLog(line);
    });
    asrChild.on('exit', (code) => pushLog(`crispasr server 退出 code=${code}`));
    await waitForHealth(30000);
  }

  if (cfg.warmup) {
    warming = true;
    const t0 = Date.now();
    try {
      // 首请求会做 CUDA graph warmup；固定语言后实测约 1.2s，不用等 101s
      await postTranscription(makeSilentWav(1), cfg.defaultLang, 120000);
      console.log(`[bridge] 预热完成 ${Date.now() - t0}ms`);
    } catch (err) {
      console.error(`[bridge] 预热失败（仍继续提供服务）: ${err.message}`);
    } finally {
      warming = false;
    }
  }
  ready = true;
}

function killAsrChild() {
  if (!asrChild || asrChild.exitCode !== null) return;
  try { asrChild.kill(); } catch { /* 已退出 */ }
  asrChild = null;
}

/* ------------------------------ 转写 ------------------------------ */

async function transcribePersistent(wavBuffer, lang) {
  const started = Date.now();
  const result = await postTranscription(wavBuffer, lang, cfg.timeoutMs);
  return { ...result, ms: Date.now() - started };
}

async function transcribeViaCli(wavBuffer, lang) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'atl-asr-'));
  const wavPath = path.join(dir, 'chunk.wav');
  const outBase = path.join(dir, 'out');
  await fsp.writeFile(wavPath, wavBuffer);

  const args = [
    '--backend', cfg.crispasr.backend,
    '--model', cfg.crispasr.model,
    '--file', wavPath,
    '--language', lang,
    '--output-json-full',
    '--output-file', outBase,
    '--no-prints',
    '--threads', String(cfg.crispasr.threads),
  ];
  if (!cfg.crispasr.gpu) args.push('--no-gpu');

  const started = Date.now();
  try {
    await runProcess(cfg.crispasr.exe, args, cfg.timeoutMs);
    let json;
    try {
      json = JSON.parse(await fsp.readFile(outBase + '.json', 'utf8'));
    } catch {
      throw new Error('crispasr 未产出 JSON（可能是分片过短或纯静音）');
    }
    const items = Array.isArray(json.transcription) ? json.transcription : [];
    const segments = items
      .map((it) => ({
        from: it?.offsets?.from ?? 0,
        to: it?.offsets?.to ?? 0,
        text: String(it?.text ?? '').trim(),
      }))
      .filter((s) => s.text);
    return { text: segments.map((s) => s.text).join('').trim(), segments, ms: Date.now() - started };
  } finally {
    if (!cfg.keepTempFiles) fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function runProcess(exe, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`crispasr 超时（${timeoutMs}ms）`)); }, timeoutMs);
    child.stdout.on('data', () => {});
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`crispasr 退出码 ${code}: ${stderr.split('\n').slice(-3).join(' ')}`));
    });
  });
}

const transcribe = cfg.mode === 'spawn' ? transcribeViaCli : transcribePersistent;

/* ------------------------------ HTTP ------------------------------ */

function sendJson(res, status, body) {
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': buf.length,
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'POST, GET, OPTIONS',
  });
  res.end(buf);
}

function healthBody() {
  const avg = stats.jobs ? Math.round(stats.totalMs / stats.jobs) : 0;
  return {
    ok: true,
    mode: cfg.mode,
    ready: cfg.mode === 'spawn' ? true : ready,
    warming,
    backend: cfg.crispasr.backend,
    model: MODEL_NAME,
    lang: cfg.defaultLang,
    gpu: cfg.crispasr.gpu,
    asrPort: cfg.mode === 'persistent' ? cfg.asrPort : null,
    pending,
    stats: { ...stats, avgMs: avg, modeMs: stats.modeMs.slice(-20) },
  };
}

async function shutdown() {
  killAsrChild();
  try { await fsp.unlink(PID_PATH); } catch { /* 不存在 */ }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'POST, GET, OPTIONS',
    });
    return res.end();
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, healthBody());
  }

  if (req.method === 'POST' && url.pathname === '/shutdown') {
    sendJson(res, 200, { ok: true });
    shutdown().finally(() => setTimeout(() => process.exit(0), 120));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/transcribe') {
    const lang = url.searchParams.get('lang') || cfg.defaultLang;
    const chunks = [];
    let size = 0;
    let aborted = false;

    req.on('data', (d) => {
      size += d.length;
      if (size > 24 * 1024 * 1024) {
        aborted = true;
        sendJson(res, 413, { ok: false, error: '分片超过 24MB' });
        req.destroy();
        return;
      }
      chunks.push(d);
    });

    req.on('end', async () => {
      if (aborted) return;
      const body = Buffer.concat(chunks);
      if (body.length < 44) return sendJson(res, 400, { ok: false, error: 'WAV 数据为空' });

      try {
        const result = await enqueue(() => transcribe(body, lang));
        stats.jobs += 1;
        stats.totalMs += result.ms;
        stats.lastMs = result.ms;
        stats.modeMs.push(result.ms);
        if (stats.modeMs.length > 100) stats.modeMs.shift();
        console.log(`[bridge] ${body.length}B → "${result.text.slice(0, 40)}" (${result.ms}ms, 队列 ${pending})`);
        sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        stats.failures += 1;
        console.error(`[bridge] 转写失败: ${err.message}`);
        sendJson(res, 500, { ok: false, error: String(err.message || err) });
      }
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'not found' });
});

async function main() {
  if (cfg.mode === 'persistent') {
    await startAsrServer();
  } else {
    ready = true;
    console.log('[bridge] spawn 模式（每片重新加载模型，约 2.45s；仅作 A/B 对照）');
  }

  server.listen(cfg.port, cfg.host, () => {
    console.log('[bridge] 本地 ASR 桥已启动');
    console.log(`[bridge]   POST http://${cfg.host}:${cfg.port}/transcribe?lang=zh`);
    console.log(`[bridge]   GET  http://${cfg.host}:${cfg.port}/health`);
    console.log(`[bridge]   mode=${cfg.mode} backend=${cfg.crispasr.backend} model=${MODEL_NAME} lang=${cfg.defaultLang}`);
    if (cfg.hotwords.length) console.log(`[bridge]   hotwords=${cfg.hotwords.join(',')}`);
    fsp.writeFile(PID_PATH, JSON.stringify({
      pid: process.pid, asrPort: cfg.mode === 'persistent' ? cfg.asrPort : null,
      mode: cfg.mode, startedAt: Date.now(),
    })).catch(() => {});
  });
}

process.on('SIGINT', () => shutdown().finally(() => process.exit(0)));
process.on('SIGTERM', () => shutdown().finally(() => process.exit(0)));
process.on('exit', () => { try { killAsrChild(); } catch { /* noop */ } });

main().catch((err) => {
  console.error('[bridge] 启动失败: ' + (err.stack || err.message));
  process.exit(1);
});
