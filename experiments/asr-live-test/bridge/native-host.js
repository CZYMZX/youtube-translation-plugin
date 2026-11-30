#!/usr/bin/env node
/**
 * Chrome/Edge Native Messaging Host：让扩展的按钮能真正启动/停止本地 ASR 桥。
 *
 * 协议（Chrome stdio native messaging）：
 *   stdin  = 4 字节小端长度 + UTF-8 JSON
 *   stdout = 4 字节小端长度 + UTF-8 JSON
 *   所有日志必须写文件，stdout 只能承载协议数据。
 *
 * 每次 sendNativeMessage 都会拉起一个新的 host 进程，所以状态不放在内存里：
 * 桥是否运行看 HTTP /health，进程 PID 看 .bridge.pid。
 * 桥用 detached 方式启动，关掉 popup 后依然常驻。
 *
 * 命令：status / start / stop / log
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = __dirname;
const SERVER_JS = path.join(ROOT, 'server.js');
const LOG_FILE = path.join(ROOT, 'bridge.log');
const PID_FILE = path.join(ROOT, '.bridge.pid');
const BASE = 'http://127.0.0.1:8765';
const MAX_MSG = 1024 * 1024;

function wlog(msg) {
  try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] [host] ${msg}\n`); } catch { /* noop */ }
}

function send(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readPid() {
  try { return JSON.parse(fs.readFileSync(PID_FILE, 'utf8')); } catch { return null; }
}

async function health() {
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1200) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function cmdStatus() {
  const h = await health();
  return {
    ok: true,
    available: true,
    running: !!h,
    health: h,
    pid: readPid(),
  };
}

async function cmdStart() {
  const existing = await health();
  if (existing) return { ok: true, already: true, health: existing, pid: readPid() };

  if (!fs.existsSync(SERVER_JS)) return { ok: false, error: `missing ${SERVER_JS}` };

  let logFd;
  try { logFd = fs.openSync(LOG_FILE, 'a'); } catch { logFd = 'ignore'; }
  const child = spawn(process.execPath, [SERVER_JS], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', logFd, logFd],
  });
  child.unref();
  if (typeof logFd === 'number') { try { fs.closeSync(logFd); } catch { /* noop */ } }
  wlog(`spawned bridge pid=${child.pid}`);

  // 常驻模式含约 1s 的 CUDA 预热，留 15s 余量
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const h = await health();
    if (h) return { ok: true, started: true, health: h, pid: child.pid };
  }
  return { ok: false, error: 'bridge did not become ready within 15s', pid: child.pid };
}

async function cmdStop() {
  const h = await health();
  if (!h) return { ok: true, already: true };

  try {
    await fetch(`${BASE}/shutdown`, { method: 'POST', signal: AbortSignal.timeout(3000) });
  } catch { /* 下面走强杀兜底 */ }

  for (let i = 0; i < 20; i++) {
    await sleep(200);
    if (!(await health())) return { ok: true, stopped: true };
  }

  const meta = readPid();
  if (meta?.pid) {
    try { process.kill(meta.pid); } catch { /* 已退出 */ }
    wlog(`forced kill pid=${meta.pid}`);
  }
  await sleep(500);
  return { ok: !(await health()), stopped: true, forced: true };
}

function cmdLog() {
  let text = '';
  try { text = fs.readFileSync(LOG_FILE, 'utf8'); } catch { /* noop */ }
  return { ok: true, log: text.split('\n').slice(-40).join('\n') };
}

let queue = Promise.resolve();
let buf = Buffer.alloc(0);

function handle(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return send({ ok: false, error: 'bad json' }); }
  queue = queue.then(async () => {
    let out;
    try {
      switch (msg.cmd) {
        case 'status': out = await cmdStatus(); break;
        case 'start': out = await cmdStart(); break;
        case 'stop': out = await cmdStop(); break;
        case 'log': out = cmdLog(); break;
        default: out = { ok: false, error: `unknown cmd: ${msg.cmd}` };
      }
    } catch (err) {
      out = { ok: false, error: String(err.message || err) };
      wlog(`cmd ${msg.cmd} failed: ${out.error}`);
    }
    send({ ...out, id: msg.id });
  });
}

process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const n = buf.readUInt32LE(0);
    if (n > MAX_MSG) {
      buf = Buffer.alloc(0);
      send({ ok: false, error: 'message too large' });
      break;
    }
    if (buf.length < 4 + n) break;
    const raw = buf.subarray(4, 4 + n).toString('utf8');
    buf = buf.subarray(4 + n);
    handle(raw);
  }
});

process.stdin.on('end', () => {
  // 桥是 detached 独立进程，host 退出不主动停止它
  queue.finally(() => process.exit(0));
});
