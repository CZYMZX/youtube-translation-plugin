'use strict';

const FIELDS = [
  'sttEngine',
  'bridgeUrl',
  'sttLang',
  'openaiBaseUrl',
  'openaiKey',
  'sttModel',
  'vadSilenceMs',
  'chunkMs',
  'llmBaseUrl',
  'llmKey',
  'llmModel',
  'targetLang',
  'translateBatch',
  'nodeHost',
];

const NUMERIC = new Set(['vadSilenceMs', 'chunkMs', 'translateBatch']);

let settings = null;
let currentTab = null;
let compAvailable = false;

const $ = (id) => document.getElementById(id);

function log(msg) {
  const el = $('log');
  const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  el.textContent = `[${t}] ${msg}\n` + el.textContent;
  if (el.textContent.length > 4000) el.textContent = el.textContent.slice(0, 4000);
}

function setBadge(id, text, cls) {
  const el = $(id);
  el.textContent = text;
  el.className = cls || '';
}

async function loadSettings() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
  settings = res && res.settings ? res.settings : {};
  for (const f of FIELDS) {
    const el = $(f);
    if (!el) continue;
    el.value = settings[f] ?? '';
  }
  $('forceAsr').checked = !!settings.forceAsr;
  syncSttRows();
  syncNodeRows();
}

function syncSttRows() {
  const engine = $('sttEngine').value;
  $('bridgeRow').hidden = engine !== 'bridge';
  $('openaiRow').hidden = engine !== 'openai';
  $('openaiKeyRow').hidden = engine !== 'openai';
  $('sttModelRow').hidden = engine !== 'openai';
}

function syncNodeRows() {
  $('nodeHostRow').hidden = $('nodePreset').value === 'local';
}

function collect() {
  const patch = { forceAsr: $('forceAsr').checked };
  for (const f of FIELDS) {
    const el = $(f);
    if (!el) continue;
    patch[f] = NUMERIC.has(f) ? Number(el.value) || 0 : el.value.trim();
  }
  return patch;
}

async function detectTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab || null;
  if (!tab) {
    setBadge('tabInfo', '无', 'err');
    $('startBtn').disabled = true;
    return;
  }
  const isYt = /^https?:\/\/(www\.|m\.)?youtube\.com\//.test(tab.url || '');
  setBadge('tabInfo', isYt ? 'YouTube ✓' : '非 YouTube', isYt ? 'ok' : 'warn');
  $('startBtn').disabled = !isYt;
}

/** 渐进式：组件装了就用真·起桥按钮，没装就降级成"启动说明"。 */
async function detectComponent() {
  let r = null;
  try { r = await chrome.runtime.sendMessage({ type: 'BRIDGE_COMPONENT' }); } catch { /* noop */ }
  compAvailable = !!(r && r.available);
  setBadge('compInfo', compAvailable ? '已安装 · 可按钮起桥' : '未安装 · 轻量模式',
    compAvailable ? 'ok' : 'warn');
  $('bridgeStartBtn').textContent = compAvailable ? '启动桥' : '启动说明';
  $('bridgeStopBtn').disabled = !compAvailable;
  if (r && r.running) log('起桥组件已安装，桥当前在运行');
  else if (!compAvailable) log('轻量模式：双击 bridge/install-native-host.bat 并重载扩展，即可用按钮直接起桥');
}

async function pingBridge() {
  setBadge('bridgeInfo', '检测中…', 'warn');
  const res = await chrome.runtime.sendMessage({ type: 'PING_BRIDGE' });
  if (res && res.ok) {
    const h = res.health || {};
    const avg = h.stats?.avgMs || 0;
    setBadge('bridgeInfo', h.ready === false ? '预热中…' : `${h.model || 'ok'} · 均 ${avg}ms`,
      h.ready === false ? 'warn' : 'ok');
    setBadge('modeInfo', h.mode ? `${h.mode} · ${h.lang || '?'} · ${h.ready === false ? '预热' : '就绪'}` : '—',
      h.ready === false ? 'warn' : 'ok');
    log(`桥正常：mode=${h.mode} model=${h.model} 均 ${avg}ms 队列 ${h.pending ?? 0}`);
  } else {
    setBadge('bridgeInfo', '不可达', 'err');
    setBadge('modeInfo', '—', '');
    log(`桥不可达：${res && res.error ? res.error : '未知错误'}`);
  }
}

async function startBridge() {
  if (!compAvailable) {
    log('轻量模式：请运行 asr-live-test\\bridge\\start-bridge.bat 启动本地桥');
    log('想让按钮直接起桥：双击 bridge/install-native-host.bat（写 HKCU 注册表），再在 edge://extensions 重新加载扩展');
    return;
  }
  $('bridgeStartBtn').disabled = true;
  setBadge('bridgeInfo', '启动中…', 'warn');
  log('启动常驻 ASR 桥（含 CUDA 预热，约 2 秒）…');
  const r = await chrome.runtime.sendMessage({ type: 'BRIDGE_START' });
  if (r && r.ok) {
    log(r.already ? '桥已在运行（直接复用）' : `桥已启动：${r.health?.mode || '?'} 模式，pid ${r.pid || '?'}`);
    await pingBridge();
  } else {
    setBadge('bridgeInfo', '启动失败', 'err');
    log(`起桥失败：${(r && r.error) || '未知错误'}`);
    log('查看 bridge/bridge.log，或手动运行 start-bridge.bat');
  }
  $('bridgeStartBtn').disabled = false;
}

async function stopBridge() {
  if (!compAvailable) return;
  const r = await chrome.runtime.sendMessage({ type: 'BRIDGE_STOP' });
  log(r && r.ok ? (r.already ? '桥本来就没运行' : '桥已停止') : `停止失败：${(r && r.error) || '未知错误'}`);
  await pingBridge();
}

/** 三种节点预设，覆盖本机 / 局域网桥 / Mac mini crispasr 直连。 */
function nodePatch() {
  const preset = $('nodePreset').value;
  const host = ($('nodeHost').value || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (preset === 'local') {
    return { sttEngine: 'bridge', bridgeUrl: 'http://127.0.0.1:8765' };
  }
  if (!host) return null;
  if (preset === 'lan') {
    return { sttEngine: 'bridge', bridgeUrl: `http://${host}` };
  }
  // crispasr --server 的端点是 /v1/audio/transcriptions，offscreen 会再拼 /audio/transcriptions
  return {
    sttEngine: 'openai',
    openaiBaseUrl: `http://${host}/v1`,
    openaiKey: '',
    sttModel: 'qwen3-asr-1.7b-q4_k.gguf',
  };
}

async function applyNode() {
  const patch = nodePatch();
  if (!patch) { log('请先填节点地址（host:port），例如 192.168.2.7:8080'); return; }
  for (const [k, v] of Object.entries(patch)) {
    const el = $(k);
    if (el) el.value = v;
  }
  syncSttRows();
  const res = await chrome.runtime.sendMessage({ type: 'SET_SETTINGS', patch });
  if (res && res.ok) settings = res.settings;
  log((res && res.ok ? '节点已应用：' : '节点应用失败：') + JSON.stringify(patch));
  await pingBridge();
}

async function start() {
  if (!currentTab) return;
  $('startBtn').disabled = true;
  setBadge('capInfo', '启动中…', 'warn');
  log('开始启动流程…');

  // 优先在 popup 里取流：popup 的点击是最可靠的用户手势上下文
  let streamId = null;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: currentTab.id });
    log('popup 已取到 tab 音频流');
  } catch (err) {
    log(`popup 取流失败，改由后台尝试：${err.name || 'Error'}: ${err.message || err}`);
  }

  const res = await chrome.runtime.sendMessage({
    type: 'START_CAPTURE',
    tabId: currentTab.id,
    streamId,
  });

  if (res && res.ok) {
    setBadge('capInfo', '运行中', 'ok');
    if (res.bridgeStarted) log('桥原本没运行，已自动起桥');
    log(`采集已启动（${res.engine || '?'}，采样 ${res.srcRate || '?'}Hz）`);
    log(`流程：${res.trace || ''}`);
  } else {
    setBadge('capInfo', `失败${res && res.step ? '·' + res.step : ''}`, 'err');
    log(`启动失败${res && res.step ? `（步骤：${res.step}）` : ''}：${(res && res.error) || '未知错误'}`);
    if (res && res.trace) log(`已完成：${res.trace}`);
    $('startBtn').disabled = false;
    await diagnose(true);
  }
}

async function diagnose(silent) {
  if (!currentTab) {
    log('诊断需要先切到 YouTube 标签页');
    return;
  }
  $('diagBtn').disabled = true;
  if (!silent) setBadge('capInfo', '诊断中…', 'warn');
  log('—— 开始逐环节诊断 ——');
  const res = await chrome.runtime.sendMessage({ type: 'DIAGNOSE', tabId: currentTab.id });
  if (!res) {
    log('诊断失败：后台无响应（试试重新加载扩展）');
  } else {
    for (const s of res.steps || []) {
      log(`${s.ok ? '✓' : '✗'} ${s.name}${s.detail ? ' — ' + s.detail : ''}`);
    }
    if ((res.summary || []).length === 0) {
      log('全部环节通过。若采集仍失败，多半是 streamId 过期，重开一次 popup 再点开始。');
      if (!silent) setBadge('capInfo', '诊断通过', 'ok');
    } else {
      log(`卡在：${res.summary.join('、')}`);
      if (!silent) setBadge('capInfo', `诊断·${res.summary[0]}`, 'err');
    }
  }
  $('diagBtn').disabled = false;
}

async function stop() {
  await chrome.runtime.sendMessage({ type: 'STOP_CAPTURE', reason: 'popup' });
  setBadge('capInfo', '已停止', '');
  $('startBtn').disabled = false;
  log('采集已停止');
}

async function pollStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'NOOP' }).catch(() => null);
    void res;
  } catch {
    /* content script 可能还没注入 */
  }
}

function bind() {
  $('sttEngine').addEventListener('change', syncSttRows);
  $('nodePreset').addEventListener('change', syncNodeRows);
  $('startBtn').addEventListener('click', start);
  $('stopBtn').addEventListener('click', stop);
  $('pingBtn').addEventListener('click', pingBridge);
  $('bridgeStartBtn').addEventListener('click', startBridge);
  $('bridgeStopBtn').addEventListener('click', stopBridge);
  $('applyNodeBtn').addEventListener('click', applyNode);
  $('diagBtn').addEventListener('click', diagnose);
  $('saveBtn').addEventListener('click', async () => {
    const patch = collect();
    const res = await chrome.runtime.sendMessage({ type: 'SET_SETTINGS', patch });
    if (res && res.ok) {
      settings = res.settings;
      log('设置已保存，页面已收到更新');
    } else {
      log('保存失败');
    }
  });
}

(async function init() {
  bind();
  await loadSettings();
  await detectTab();
  await detectComponent();
  await pingBridge();
  pollStatus();
})();
