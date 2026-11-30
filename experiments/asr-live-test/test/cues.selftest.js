#!/usr/bin/env node
/**
 * 无头自检：把 content.js 放进 vm 沙箱，验证增量 cue 的三条核心规则。
 * 不依赖浏览器、不依赖 jsdom。
 *
 * 运行：node test/cues.selftest.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CONTENT_PATH = path.join(__dirname, '..', 'content.js');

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
  const src = fs.readFileSync(CONTENT_PATH, 'utf8');
  const listeners = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    location: { search: '?v=testVIDEO01', pathname: '/watch' },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Array,
    Number,
    String,
    Object,
    Promise,
    RegExp,
    window: {
      __atlTestContentLoaded: false,
      addEventListener: (type, cb) => listeners.push({ type, cb }),
      postMessage: () => {},
    },
    document: {
      readyState: 'loading',
      body: null,
      addEventListener: () => {},
      querySelector: () => null,
    },
    chrome: {
      runtime: {
        sendMessage: () => Promise.resolve({ ok: true }),
        onMessage: { addListener: () => {} },
      },
      storage: { onChanged: { addListener: () => {} } },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'content.js' });
  return sandbox.globalThis.__ATL_TEST_API__;
}

function json3(events) {
  return JSON.stringify({ events });
}

function ev(start, dur, text) {
  return { tStartMs: start, dDurationMs: dur, segs: [{ utf8: text }] };
}

console.log('\n[1] json3 解析');
{
  const api = loadApi();
  const body = json3([
    ev(0, 1500, 'Hello everyone'),
    ev(1500, 1200, ' today we talk'),
    { tStartMs: 3000, dDurationMs: 500, segs: [{ utf8: '  ' }] },
    { tStartMs: 3500, dDurationMs: 500, segs: [{ utf8: '♪♪' }] },
  ]);
  const cues = api.parseJson3(body);
  check('解析出 2 条有效 cue', cues.length === 2, `实际 ${cues.length}`);
  check('时间戳保留', cues[0].startMs === 0 && cues[0].endMs === 1500);
  check('空白与纯音效被丢弃', cues.every((c) => c.text.trim().length > 1));
  check('坏 JSON 返回空数组', api.parseJson3('{not json').length === 0);
}

console.log('\n[2] 滚动窗口去重');
{
  const api = loadApi();
  // 同一时间点的同一句话被反复推送（直播里每 2 秒一次）
  const a = api.ingest([{ startMs: 1000, endMs: 3000, text: '今天我们来聊聊天' }], 'cc');
  const b = api.ingest([{ startMs: 1000, endMs: 3000, text: '今天我们来聊聊天' }], 'cc');
  const c = api.ingest([{ startMs: 1002, endMs: 3000, text: '今天我们来聊聊天' }], 'cc');
  check('首窗新增 1 条', a.added === 1);
  check('重复窗口不新增', b.added === 0 && c.added === 0, `b=${b.added} c=${c.added}`);
  check('重复不产生冗余 cue', api.state.cues.length === 1, `实际 ${api.state.cues.length}`);
}

console.log('\n[3] 文本扩展（前缀变长）');
{
  const api = loadApi();
  api.ingest([{ startMs: 1000, endMs: 3000, text: '今天我们来聊聊' }], 'cc');
  const r = api.ingest([{ startMs: 1000, endMs: 3000, text: '今天我们来聊聊最近的直播设备' }], 'cc');
  check('识别为扩展而非新句', r.revised === 1 && r.added === 0, `added=${r.added} revised=${r.revised}`);
  check('原文被替换为更长版本', api.state.cues[0].text === '今天我们来聊聊最近的直播设备');
  check('扩展后清空旧译文待重译', api.state.cues[0].translation === '');

  const small = api.ingest([{ startMs: 1000, endMs: 3000, text: '今天我们来聊聊最近的直播设备，' }], 'cc');
  check('仅补标点不触发重译', small.revised === 0, `revised=${small.revised}`);
}

console.log('\n[4] 窗口回退（新文本是旧文本前缀）');
{
  const api = loadApi();
  api.ingest([{ startMs: 500, endMs: 2500, text: '这是一句完整的话' }], 'cc');
  const r = api.ingest([{ startMs: 500, endMs: 2500, text: '这是一句' }], 'cc');
  check('回退不新增', r.added === 0);
  check('回退保留更长的旧值', api.state.cues[0].text === '这是一句完整的话', api.state.cues[0].text);
}

console.log('\n[5] 时间轴查找');
{
  const api = loadApi();
  api.ingest(
    [
      { startMs: 0, endMs: 2000, text: 'A' },
      { startMs: 2000, endMs: 4000, text: 'B' },
      { startMs: 6000, endMs: 8000, text: 'C' },
    ],
    'cc'
  );
  check('时间点落在 B 区间', api.pickCue(3000).text === 'B');
  check('句尾 1500ms 内仍显示 B', api.pickCue(5200).text === 'B');
  check('空档超过保留窗口不显示', api.pickCue(9600) === null);
  check('超前 200ms 内可提前显示', api.pickCue(5850).text === 'C');
}

console.log('\n[6] 上限裁剪');
{
  const api = loadApi();
  api.setLastVideoMs(0);
  for (let i = 0; i < 600; i += 1) {
    api.ingest([{ startMs: i * 100, endMs: i * 100 + 90, text: `句${i}` }], 'cc');
  }
  check('cue 数量被压到 400 以内', api.state.cues.length <= 400, `实际 ${api.state.cues.length}`);
  check('保留的是最新的一段', api.state.cues[api.state.cues.length - 1].text === '句599');
}

console.log('\n[7] ASR 结果入流');
{
  const api = loadApi();
  api.ingest([{ startMs: 10000, endMs: 12500, text: '这是听译出来的一句' }], 'asr');
  check('进入 asr 模式', api.state.mode === 'asr');
  check('cue 记录 source', api.state.cues[0].source === 'asr');
}

console.log(`\n汇总: ${pass} 通过, ${fail} 失败\n`);
if (fail > 0) process.exit(1);
