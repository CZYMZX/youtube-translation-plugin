#!/usr/bin/env node
/**
 * 无头自检：offscreen.js 里的音频处理（重采样 / WAV 封装 / VAD 度量）。
 * 这三处出错不会报错，只会让上传的音频是垃圾 —— 必须验。
 *
 * 运行：node test/audio.selftest.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.join(__dirname, '..', 'offscreen.js');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

function loadApi() {
  const src = fs.readFileSync(SRC, 'utf8');
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Blob,
    FormData,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: () => Promise.reject(new Error('no network in test')),
    Date,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    Promise,
    Uint8Array,
    Int16Array,
    Float32Array,
    ArrayBuffer,
    DataView,
    TextEncoder,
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

function readHeader(blob) {
  return blob.arrayBuffer().then((buf) => {
    const dv = new DataView(buf);
    const str = (off, len) => {
      let s = '';
      for (let i = 0; i < len; i += 1) s += String.fromCharCode(dv.getUint8(off + i));
      return s;
    };
    return {
      size: buf.byteLength,
      riff: str(0, 4),
      riffSize: dv.getUint32(4, true),
      wave: str(8, 4),
      fmt: str(12, 4),
      audioFormat: dv.getUint16(20, true),
      channels: dv.getUint16(22, true),
      sampleRate: dv.getUint32(24, true),
      byteRate: dv.getUint32(28, true),
      blockAlign: dv.getUint16(32, true),
      bits: dv.getUint16(34, true),
      data: str(36, 4),
      dataSize: dv.getUint32(40, true),
      firstSamples: [dv.getInt16(44, true), dv.getInt16(46, true), dv.getInt16(48, true)],
    };
  });
}

(async function main() {
  console.log('\n[1] WAV 封装');
  {
    const api = loadApi();
    const n = 16000; // 1 秒
    const pcm = new Float32Array(n);
    for (let i = 0; i < n; i += 1) pcm[i] = Math.sin((2 * Math.PI * 440 * i) / 16000) * 0.5;
    const blob = api.encodeWav(pcm, 16000);
    const h = await readHeader(blob);

    check('RIFF/WAVE 标识正确', h.riff === 'RIFF' && h.wave === 'WAVE');
    check('fmt 块为 PCM', h.fmt === 'fmt ' && h.audioFormat === 1);
    check('单声道', h.channels === 1);
    check('采样率写成 16000', h.sampleRate === 16000, String(h.sampleRate));
    check('位深 16', h.bits === 16);
    check('blockAlign = 2', h.blockAlign === 2);
    check('byteRate = 32000', h.byteRate === 32000, String(h.byteRate));
    check('data 块长度 = 样本数×2', h.dataSize === n * 2, String(h.dataSize));
    check('总长度 = 44 + data', h.size === 44 + n * 2, String(h.size));
    check('RIFF size = 总长 - 8', h.riffSize === h.size - 8);
    check('首样本非零（数据真的写进去了）', h.firstSamples.some((v) => v !== 0));
  }

  console.log('\n[2] 幅值裁剪');
  {
    const api = loadApi();
    const pcm = new Float32Array([2.0, -2.0, 0.5, -0.5]);
    const h = await readHeader(api.encodeWav(pcm, 16000));
    check('超范围正向被夹到 32767', h.firstSamples[0] === 32767, String(h.firstSamples[0]));
  }

  console.log('\n[3] 重采样 48k → 16k');
  {
    const api = loadApi();
    const api2 = api;
    // 通过闭包变量无法直接取，改用调用返回值判断长度比例
    const input48k = new Float32Array(48000).fill(0.1);
    const out = api2.resampleTo16k(input48k, 48000);
    check('输出长度约为输入的 1/3', Math.abs(out.length - 16000) <= 2, String(out.length));
    check('输出仍是 Float32Array', out instanceof Float32Array);

    // 再来两帧，验证残留拼接不丢样、总量不漂移
    const a = api2.resampleTo16k(new Float32Array(4800).fill(0.1), 48000);
    const b = api2.resampleTo16k(new Float32Array(4800).fill(0.1), 48000);
    const total = a.length + b.length;
    check('分帧累加不丢样（9600 输入 → 约 3200 输出）', Math.abs(total - 3200) <= 2, String(total));
  }

  console.log('\n[4] 直通（16k 输入不重采样）');
  {
    const api = loadApi();
    const same = new Float32Array(1600).fill(0.2);
    const out = api.resampleTo16k(same, 16000);
    check('16k 输入原样返回同一对象', out === same);
    check('长度不变', out.length === 1600);
  }

  console.log('\n[5] VAD 度量');
  {
    const api = loadApi();
    const silence = new Float32Array(320); // 20ms 静音
    const loud = new Float32Array(320).fill(0);
    for (let i = 0; i < 320; i += 1) loud[i] = Math.sin((2 * Math.PI * 300 * i) / 16000) * 0.5;

    const dbSilence = api.dbFromRms(api.rmsOf(silence));
    const dbLoud = api.dbFromRms(api.rmsOf(loud));
    check('静音低于 -50dBFS', dbSilence < -50, dbSilence.toFixed(1));
    check('说话声高于 -42dBFS 阈值', dbLoud > -42, dbLoud.toFixed(1));
    check('RMS 落在 0..1', api.rmsOf(loud) > 0.2 && api.rmsOf(loud) < 0.6, api.rmsOf(loud).toFixed(3));
  }

  console.log(`\n汇总: ${pass} 通过, ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
