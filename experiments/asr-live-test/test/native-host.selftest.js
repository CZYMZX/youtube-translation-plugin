'use strict';
/**
 * Native Messaging Host 协议自检。
 * 默认只测协议编解码 + status/log（不启动桥）；加 --e2e 才真跑 start/stop。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const HOST = path.join(ROOT, 'bridge', 'native-host.js');
const E2E = process.argv.includes('--e2e');

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
};

const child = spawn(process.execPath, [HOST], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = Buffer.alloc(0);
const waiters = [];
let stderr = '';

child.stderr.on('data', (d) => { stderr += d.toString(); });
child.stdout.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= 4) {
    const n = buf.readUInt32LE(0);
    if (buf.length < 4 + n) break;
    const raw = buf.subarray(4, 4 + n).toString('utf8');
    buf = buf.subarray(4 + n);
    let msg;
    try { msg = JSON.parse(raw); } catch { continue; }
    const w = waiters.shift();
    if (w) w(msg);
  }
});

function request(msg, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${msg.cmd}`)), timeoutMs);
    waiters.push((m) => { clearTimeout(timer); resolve(m); });
    const body = Buffer.from(JSON.stringify(msg), 'utf8');
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    child.stdin.write(Buffer.concat([head, body]));
  });
}

(async () => {
  check('native-host.js 存在', fs.existsSync(HOST));

  const s1 = await request({ cmd: 'status', id: 1 });
  check('status 返回 available=true', s1.ok === true && s1.available === true, JSON.stringify(s1));
  check('status 带 id 回显', s1.id === 1);

  const lg = await request({ cmd: 'log', id: 2 });
  check('log 命令可用', lg.ok === true && typeof lg.log === 'string');

  const bad = await request({ cmd: 'nope', id: 3 });
  check('未知命令返回错误', bad.ok === false && /unknown cmd/.test(bad.error || ''), JSON.stringify(bad));

  if (E2E) {
    const st = await request({ cmd: 'start', id: 4 }, 30000);
    check('start 能拉起桥', st.ok === true, JSON.stringify(st).slice(0, 300));
    check('桥为 persistent 模式且已就绪', st.health?.mode === 'persistent' && st.health?.ready === true,
      JSON.stringify(st.health || {}).slice(0, 200));

    const s2 = await request({ cmd: 'status', id: 5 });
    check('start 后 status 显示运行中', s2.running === true);

    const sp = await request({ cmd: 'stop', id: 6 }, 20000);
    check('stop 能优雅停止', sp.ok === true && sp.stopped === true, JSON.stringify(sp));

    const s3 = await request({ cmd: 'status', id: 7 });
    check('stop 后 status 显示未运行', s3.running === false);
  } else {
    console.log('  · 跳过 start/stop（加 --e2e 才会启动真实 GPU 进程）');
  }

  child.stdin.end();
  await new Promise((r) => setTimeout(r, 400));
  check('host 无未捕获异常', stderr.trim() === '', stderr.slice(0, 200));
  try { child.kill(); } catch { /* noop */ }

  console.log(`\n汇总: ${pass} 通过, ${fail} 失败`);
  if (fail) process.exit(1);
})().catch((err) => {
  console.error('自检异常: ' + (err.stack || err.message));
  try { child.kill(); } catch { /* noop */ }
  process.exit(1);
});
