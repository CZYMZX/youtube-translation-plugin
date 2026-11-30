#!/usr/bin/env node
/**
 * 端到端自检：把 offscreen.js 生成的 WAV 真的发给本地桥，确认格式与协议对得上。
 * 需要先启动 bridge/start-bridge.bat；桥不可达时自动跳过（不判失败）。
 *
 * 运行：node test/bridge.selftest.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const BRIDGE = process.env.ATL_BRIDGE || 'http://127.0.0.1:8765';

function loadApi() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'offscreen.js'), 'utf8');
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Blob, FormData, AbortController, setTimeout, clearTimeout,
    fetch, Date, Math, JSON, Number, String, Array, Object, Promise,
    Uint8Array, Int16Array, Float32Array, ArrayBuffer, DataView,
    chrome: {
      runtime: {
        getURL: (p) => 'chrome-extension://test/' + p,
        onMessage: { addListener: () => {} },
        sendMessage: () => Promise.resolve(),
      },
      storage: { local: { get: () => Promise.resolve({}) } },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'offscreen.js' });
  return sandbox;
}

(async function main() {
  let health;
  try {
    const res = await fetch(`${BRIDGE}/health`, { signal: AbortSignal.timeout(3000) });
    health = await res.json();
  } catch {
    console.log(`\n跳过：本地桥未启动（${BRIDGE}）`);
    console.log('先运行 bridge\\start-bridge.bat 再重跑本脚本。\n');
    process.exit(0);
  }

  console.log(`\n桥已就绪: ${health.backend} / ${health.model}\n`);
  let pass = 0;
  let fail = 0;
  const check = (n, c, e) => {
    if (c) { pass += 1; console.log('  ✓ ' + n); } else { fail += 1; console.log('  ✗ ' + n + (e ? ' — ' + e : '')); }
  };

  const api = loadApi();

  // 1. 短静音：应当被桥正常处理（可能返回空文本）
  const quiet = api.encodeWav(new Float32Array(8000), 16000);
  const t0 = Date.now();
  const r1 = await fetch(`${BRIDGE}/transcribe?lang=zh`, {
    method: 'POST',
    headers: { 'content-type': 'audio/wav' },
    body: quiet,
  }).then((r) => r.json());
  const ms1 = Date.now() - t0;
  check('静音 WAV 被接受（HTTP + JSON 协议通）', r1.ok === true, JSON.stringify(r1).slice(0, 120));
  check('返回耗时字段', typeof r1.ms === 'number' && r1.ms > 0, String(r1.ms));
  console.log(`    静音片耗时 ${ms1}ms（服务端 ${r1.ms}ms），文本="${(r1.text || '').trim()}"`);

  // 2. 有声片（正弦，只为验证非零长度与格式兼容，不评价识别质量）
  const n = 24000; // 1.5s
  const tone = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const t = i / 16000;
    tone[i] = (Math.sin(2 * Math.PI * 180 * t) * 0.3 + Math.sin(2 * Math.PI * 320 * t) * 0.2) *
      (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t));
  }
  const r2 = await fetch(`${BRIDGE}/transcribe?lang=zh`, {
    method: 'POST',
    headers: { 'content-type': 'audio/wav' },
    body: api.encodeWav(tone, 16000),
  }).then((r) => r.json());
  check('16k/16bit 单声道 WAV 被 crispasr 接受', r2.ok === true, JSON.stringify(r2).slice(0, 120));
  check('返回 segments 数组', Array.isArray(r2.segments), JSON.stringify(r2.segments));
  console.log(`    1.5s 有声片：${r2.ms}ms，文本="${(r2.text || '').trim()}"`);

  // 3. 空 body 必须被拒
  const r3 = await fetch(`${BRIDGE}/transcribe?lang=zh`, {
    method: 'POST',
    headers: { 'content-type': 'audio/wav' },
    body: Buffer.from([1, 2, 3]),
  }).then((r) => r.json());
  check('过短 body 被拒（400）', r3.ok === false, JSON.stringify(r3));

  console.log(`\n汇总: ${pass} 通过, ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
