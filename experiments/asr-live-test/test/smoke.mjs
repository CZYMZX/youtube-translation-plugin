import puppeteer from '../../../node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-profile-'));

let pass = 0, fail = 0;
const check = (n, c, e) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (e ? ' — ' + e : '')); } };

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  userDataDir: profile,
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    '--no-first-run',
    '--no-default-browser-check',
  ],
});

try {
  // 等 service worker 目标出现
  let swTarget = null;
  for (let i = 0; i < 40 && !swTarget; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const targets = await browser.targets();
    swTarget = targets.find((t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://'));
  }
  check('service worker 已启动', !!swTarget, '未找到扩展 SW 目标');
  if (!swTarget) throw new Error('扩展未加载');

  const extId = new URL(swTarget.url()).host;
  console.log('    扩展 ID:', extId);

  const worker = await swTarget.worker();
  const info = await worker.evaluate(() => ({
    hasTabCapture: typeof chrome.tabCapture?.getMediaStreamId === 'function',
    hasOffscreen: typeof chrome.offscreen?.createDocument === 'function',
    hasGetContexts: typeof chrome.runtime.getContexts === 'function',
    perms: chrome.runtime.getManifest().permissions,
    hasMessageHandler: chrome.runtime.onMessage.hasListeners(),
  }));

  check('tabCapture 可用', info.hasTabCapture);
  check('offscreen 可用', info.hasOffscreen);
  check('runtime.getContexts 可用（判存手段）', info.hasGetContexts);
  check('权限包含 tabCapture/offscreen/nativeMessaging',
    ['tabCapture', 'offscreen', 'nativeMessaging'].every((p) => info.perms.includes(p)), JSON.stringify(info.perms));
  check('SW 已注册 onMessage 监听', info.hasMessageHandler);
  check('manifest.key 固定了扩展 ID', extId === 'nklbpacimjjkmkcobphiigcemlbfmogd', extId);

  // 设置读写链路
  const stored = await worker.evaluate(async () => {
    const res = await chrome.runtime.onMessage.hasListeners();
    await chrome.storage.local.set({ atlSettings: { sttEngine: 'bridge', bridgeUrl: 'http://127.0.0.1:8765' } });
    const got = await chrome.storage.local.get('atlSettings');
    return { res, got };
  });
  check('storage.local 读写正常', stored.got?.atlSettings?.sttEngine === 'bridge');

  // offscreen 创建 / 关闭（不带音频流，只验生命周期）
  const off = await worker.evaluate(async () => {
    try {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['USER_MEDIA'],
        justification: '测试',
      });
      const ctxs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
      return { ok: true, n: ctxs.length };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  check('offscreen 文档可创建且被 getContexts 探测到', off.ok && off.n === 1, JSON.stringify(off));

  // 回归：offscreen 里没有 chrome.storage，配置必须靠消息下发。
  // 用一个无效 streamId 触发 START_AUDIO，失败点必须落在 getUserMedia，而不是读 storage。
  const startRes = await worker.evaluate(async () => {
    return chrome.runtime
      .sendMessage({
        type: 'START_AUDIO',
        streamId: 'not-a-real-stream-id',
        tabId: 1,
        settings: {
          sttEngine: 'bridge',
          bridgeUrl: 'http://127.0.0.1:8765',
          sttLang: 'zh',
          vadSilenceMs: 600,
          chunkMs: 2500,
        },
      })
      .catch((e) => ({ ok: false, error: String(e) }));
  });
  const startErr = String((startRes && startRes.error) || '');
  check('START_AUDIO 不再因 chrome.storage 崩溃', !/reading 'local'/.test(startErr), startErr.slice(0, 120));
  check(
    '失败点落在 getUserMedia（说明配置链路已通）',
    /getUserMedia|NotAllowed|InvalidState|Requested device|mediaDevices/i.test(startErr),
    startErr.slice(0, 160)
  );

  await worker.evaluate(() => chrome.offscreen.closeDocument().catch(() => {}));

  // 打开 popup 页面看渲染与报错
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 800));
  const ui = await page.evaluate(() => ({
    title: document.querySelector('h1')?.textContent,
    tabInfo: document.getElementById('tabInfo')?.textContent,
    bridgeInfo: document.getElementById('bridgeInfo')?.textContent,
    compInfo: document.getElementById('compInfo')?.textContent,
    hasBridgeStart: !!document.getElementById('bridgeStartBtn'),
    hasBridgeStop: !!document.getElementById('bridgeStopBtn'),
    hasNodePreset: !!document.getElementById('nodePreset'),
    hasApplyNode: !!document.getElementById('applyNodeBtn'),
    log: document.getElementById('log')?.textContent?.slice(0, 200),
  }));
  check('popup 渲染出标题', ui.title === '实时听译测试台', ui.title);
  check('popup 无未捕获异常', errs.length === 0, errs.slice(0, 2).join(' | '));
  check('起桥按钮与节点预设已集成',
    ui.hasBridgeStart && ui.hasBridgeStop && ui.hasNodePreset && ui.hasApplyNode, JSON.stringify(ui));
  check('组件状态已探测（渐进式降级）',
    /已安装|轻量模式/.test(ui.compInfo || ''), ui.compInfo);

  // native messaging 未注册时必须安静降级，不能抛到 popup 里
  const comp = await page.evaluate(async () => {
    try { return await chrome.runtime.sendMessage({ type: 'BRIDGE_COMPONENT' }); }
    catch (e) { return { error: String(e) }; }
  });
  check('起桥组件探测返回结构化状态', comp && typeof comp.available === 'boolean',
    JSON.stringify(comp).slice(0, 200));
  console.log('    popup 状态:', JSON.stringify(ui));
  console.log('    起桥组件:', JSON.stringify(comp).slice(0, 200));

  // 打开 offscreen 页面本身，确认采集侧脚本无语法/初始化错误
  const off2 = await browser.newPage();
  const errs2 = [];
  off2.on('pageerror', (e) => errs2.push(String(e)));
  await off2.goto(`chrome-extension://${extId}/offscreen.html`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 500));
  check('offscreen 页无脚本错误', errs2.length === 0, errs2.slice(0, 2).join(' | '));
} finally {
  await browser.close();
  fs.rmSync(profile, { recursive: true, force: true });
}

console.log(`\n汇总: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
