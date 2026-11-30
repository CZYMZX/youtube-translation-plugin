/**
 * 诊断链路自检：在真机 Edge 里对 YouTube 页面跑一次 DIAGNOSE，
 * 验证「桥 / offscreen / 就绪握手 / 取流 / content 注入」五步能否给出明确结论。
 *
 * 注意：无头浏览器没有用户手势，取流这一步必然失败 —— 这里验的是"失败能被定位"，
 * 不是"取流成功"。
 *
 * 运行：node test/diagnose.mjs   （先启动 bridge，否则桥那步会红）
 */
import puppeteer from '../../../node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-diag-'));

let fail = 0;
const check = (n, c, e) => {
  if (c) console.log('  ✓ ' + n);
  else {
    fail += 1;
    console.log('  ✗ ' + n + (e ? ' — ' + e : ''));
  }
};

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  userDataDir: profile,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--mute-audio'],
});

try {
  let sw = null;
  for (let i = 0; i < 40 && !sw; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    sw = (await browser.targets()).find(
      (t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://')
    );
  }
  if (!sw) throw new Error('扩展未加载，无法诊断');
  const extId = new URL(sw.url()).host;

  const page = await browser.newPage();
  const pageLogs = [];
  page.on('console', (m) => pageLogs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => pageLogs.push(`[pageerror] ${e.message}`));
  // document_idle 要等页面基本加载完；把图片/媒体/字体掐掉，否则页面永远转圈
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    if (['image', 'media', 'font'].includes(r.resourceType())) r.abort().catch(() => {});
    else r.continue().catch(() => {});
  });
  console.log('打开 YouTube 首页（屏蔽媒体资源以让 document_idle 触发）…');
  try {
    await page.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  } catch (e) {
    console.log('  页面加载受限: ' + String(e.message).split('\n')[0]);
  }
  await new Promise((r) => setTimeout(r, 10000));
  console.log('  实际 URL:', page.url());
  const atlLogs = pageLogs.filter((l) => l.includes('ATL'));
  console.log(`  页面 console 中 ATL 相关输出: ${atlLogs.length} 条`);
  for (const l of atlLogs.slice(0, 5)) console.log('    ' + l.slice(0, 160));

  // 必须从扩展页面发消息：SW 发给自己是收不到 onMessage 的
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
  const diag = await popup.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: '*://*.youtube.com/*' });
    if (!tabs.length) return { steps: [], summary: ['没有 YouTube 标签页'] };
    return chrome.runtime.sendMessage({ type: 'DIAGNOSE', tabId: tabs[0].id }).catch((e) => ({ error: String(e) }));
  });

  console.log('\n各环节:');
  for (const s of diag.steps || []) {
    console.log(`  ${s.ok ? '✓' : '✗'} ${s.name}${s.detail ? ' — ' + s.detail : ''}`);
  }
  console.log('  失败环节:', JSON.stringify(diag.summary ?? diag.error));

  const steps = diag.steps || [];
  const byName = (n) => steps.find((s) => s.name === n);

  console.log('\n断言:');
  check('诊断返回了五个环节', steps.length >= 5, steps.map((s) => s.name).join(','));
  check('offscreen 创建成功', byName('offscreen 创建')?.ok === true, byName('offscreen 创建')?.detail);
  check('offscreen 就绪握手成功（PING 能收到）', byName('offscreen 就绪(PING)')?.ok === true, byName('offscreen 就绪(PING)')?.detail);
  check('content script 已注入 YouTube 页', byName('content script')?.ok === true, byName('content script')?.detail);
  check('无手势时取流失败被明确归因', byName('tabCapture 取流')?.ok === false, byName('tabCapture 取流')?.detail);
  check('失败汇总非空（能定位）', Array.isArray(diag.summary) && diag.summary.length > 0, JSON.stringify(diag.summary));
} finally {
  await browser.close();
  fs.rmSync(profile, { recursive: true, force: true });
}

console.log(`\n汇总: ${fail ? fail + ' 项失败' : '全部通过'}`);
process.exit(fail ? 1 : 0);
