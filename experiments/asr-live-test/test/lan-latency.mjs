// 验证：MV3 扩展 service worker 能否访问局域网 ASR 节点，以及网络段实际耗时。
// 不做任何持久化改动：复制扩展副本到临时目录再改 manifest。
import puppeteer from '../../../node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 注意：本机起服务 + 访问本机 LAN IP，属同机回环，跨设备需另测。
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 8766;

const lanIp = (() => {
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal && /^192\.168\./.test(a.address)) return a.address;
    }
  }
  return null;
})();
if (!lanIp) throw new Error('没找到 192.168.x.x 局域网地址');

const server = http.createServer((_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ ok: true, t: Date.now() }));
});
await new Promise((r) => server.listen(PORT, '0.0.0.0', r));

// 两份临时副本做对照：一份去掉 http://*/*，一份保留。都不改本目录文件。
const NEEDED = [
  'manifest.json', 'background.js', 'popup.html', 'popup.js', 'popup.css',
  'offscreen.html', 'offscreen.js', 'pcm-worklet.js', 'injected.js', 'content.js',
];
const NO_HTTP = path.join(os.tmpdir(), 'atl-lan-ext-nohttp');
const WITH_HTTP = path.join(os.tmpdir(), 'atl-lan-ext-withhttp');
for (const dir of [NO_HTTP, WITH_HTTP]) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const f of NEEDED) fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(SRC, f)));
}
const mfNo = JSON.parse(fs.readFileSync(path.join(NO_HTTP, 'manifest.json'), 'utf8'));
mfNo.host_permissions = mfNo.host_permissions.filter((p) => p !== 'http://*/*');
fs.writeFileSync(path.join(NO_HTTP, 'manifest.json'), JSON.stringify(mfNo, null, 2));

async function run(extPath, label) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-lan-profile-'));
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: profile,
    args: [
      `--disable-extensions-except=${extPath}`,
      `--load-extension=${extPath}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  let result;
  try {
    let target = null;
    for (let i = 0; i < 40 && !target; i++) {
      await new Promise((r) => setTimeout(r, 250));
      target = (await browser.targets()).find(
        (t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://')
      );
    }
    if (!target) throw new Error('扩展 SW 未启动');
    const worker = await target.worker();
    result = await worker.evaluate(
      async ({ loopUrl, lanUrl }) => {
        const probe = async (url) => {
          try {
            const t0 = performance.now();
            const r = await fetch(url, { cache: 'no-store' });
            const j = await r.json();
            return { ok: !!j.ok, status: r.status, ms: performance.now() - t0 };
          } catch (e) {
            return { ok: false, error: String(e) };
          }
        };
        const loopback = await probe(loopUrl);
        const lanFirst = await probe(lanUrl);
        const times = [];
        let errors = 0;
        for (let i = 0; i < 20; i++) {
          const r = await probe(lanUrl);
          if (r.ok) times.push(r.ms);
          else errors++;
        }
        times.sort((a, b) => a - b);
        return {
          loopback,
          lanFirst,
          samples: times.length,
          errors,
          p50: times.length ? times[Math.floor(times.length / 2)] : null,
          min: times[0] ?? null,
          max: times[times.length - 1] ?? null,
        };
      },
      {
        loopUrl: `http://127.0.0.1:${PORT}/health`,
        lanUrl: `http://${lanIp}:${PORT}/health`,
      }
    );
  } finally {
    await browser.close();
  }
  console.log(`\n[${label}]  LAN=${lanIp}`);
  console.log('  loopback  :', JSON.stringify(result.loopback));
  console.log('  LAN 首次  :', JSON.stringify(result.lanFirst));
  console.log(`  LAN 20 次 : 成功 ${result.samples} / 失败 ${result.errors} · p50=${fmt(result.p50)}ms min=${fmt(result.min)}ms max=${fmt(result.max)}ms`);
  return result;
}

function fmt(v) {
  return v == null ? '-' : Number(v).toFixed(2);
}

try {
  const before = await run(NO_HTTP, '未声明 http://*/*');
  const after = await run(WITH_HTTP, '声明 http://*/*');
  console.log('\n结论：');
  console.log('  无权限 LAN 可达 =', before.lanFirst.ok, '| 有权限 LAN 可达 =', after.lanFirst.ok);
  console.log('  注：headless 下 LNA / 主机权限可能被默认放行，有头浏览器需另测；');
  console.log('      正式实现仍应显式声明 http://*/*（本插件已声明）。');
} finally {
  server.close();
  for (const dir of [NO_HTTP, WITH_HTTP]) fs.rmSync(dir, { recursive: true, force: true });
}
