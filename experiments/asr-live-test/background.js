/**
 * Service worker：权限入口 + 消息路由 + 翻译代理。
 *
 * 职责边界：
 * - tabCapture.getMediaStreamId 必须在这里拿（需要 activeTab / 用户手势）
 * - 翻译请求在这里发（Key 不下发给内容脚本）
 * - offscreen 与 content 之间不能直连（runtime.sendMessage 到不了内容脚本），必须中转
 */
'use strict';

const DEFAULTS = {
  enabled: true,
  forceAsr: false,          // 调试用：即使有 CC 也强制走 ASR
  sttEngine: 'bridge',      // 'bridge' | 'openai'
  bridgeUrl: 'http://127.0.0.1:8765',
  sttLang: 'zh',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiKey: '',
  sttModel: 'whisper-1',
  vadSilenceMs: 600,
  chunkMs: 2500,
  llmBaseUrl: 'http://127.0.0.1:8045/v1',
  llmKey: '',
  llmModel: 'deepseek-chat',
  targetLang: '简体中文',
  translateBatch: 2,
  translateTimeoutMs: 8000,
  nodeHost: '192.168.2.7:8080',
};

const OFFSCREEN_PATH = 'offscreen.html';
const NATIVE_HOST = 'com.yt.asrlive.bridge';
let offscreenCreating = null;
let activeTabId = null;

/* ------------------------- 起桥组件（渐进式） ------------------------- */
/**
 * 组件没安装时 available=false，popup 自动降级为轻量模式（手动 .bat 起桥）。
 * 用一次性 sendNativeMessage 而不是长连接 port：MV3 service worker 会在空闲后被回收，
 * 长连接会随之断开；一次性调用更符合"点按钮执行一条命令"的语义。
 */
async function nativeCall(cmd) {
  try {
    const res = await chrome.runtime.sendNativeMessage(NATIVE_HOST, { cmd, id: Date.now() });
    return { ok: !!res?.ok, available: true, ...(res || {}) };
  } catch (err) {
    const text = String(err?.message || err);
    const missing = /host not found|not found|Failed to connect|Access denied|forbidden|not installed|specified native/i.test(text);
    return { ok: false, available: !missing, missing, error: text };
  }
}

/* ------------------------------ 设置 ------------------------------ */

async function getSettings() {
  const stored = await chrome.storage.local.get('atlSettings');
  return { ...DEFAULTS, ...(stored.atlSettings || {}) };
}

async function setSettings(patch) {
  const cur = await getSettings();
  const next = { ...cur, ...patch };
  await chrome.storage.local.set({ atlSettings: next });
  return next;
}

/* ------------------------------ offscreen ------------------------------ */

async function hasOffscreen() {
  // 不要用 chrome.offscreen.hasDocument()：类型标注 @since Chrome 150
  if (!chrome.runtime.getContexts) return false;
  const ctxs = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return ctxs.length > 0;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return 'exists';
  if (offscreenCreating) {
    await offscreenCreating;
    return 'waited';
  }
  offscreenCreating = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA'],
    justification: '采集当前标签页音频并送入本地/云端语音识别，用于无字幕视频与直播的实时听译。',
  });
  try {
    await offscreenCreating;
    return 'created';
  } catch (err) {
    // 并发创建时 Chrome 会抛这个；此时文档其实已经在了，不算失败
    if (/single offscreen|Only a single/i.test(String(err && err.message))) return 'exists';
    throw err;
  } finally {
    offscreenCreating = null;
  }
}

async function closeOffscreen() {
  try {
    if (await hasOffscreen()) await chrome.offscreen.closeDocument();
  } catch (err) {
    console.warn('[bg] 关闭 offscreen 失败', err);
  }
}

/**
 * createDocument 只保证 HTML 落盘，不保证 offscreen 里的脚本注册好 onMessage。
 * 不等就会撞上 "Could not establish connection. Receiving end does not exist."
 */
async function waitOffscreenReady(timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'PING_OFFSCREEN' });
      if (res && res.ready) return true;
    } catch (err) {
      lastErr = String(err && err.message ? err.message : err);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`offscreen 未就绪（等待 ${timeoutMs}ms 超时）${lastErr ? '：' + lastErr : ''}`);
}

/* ------------------------------ 采集 ------------------------------ */

/**
 * offscreen 文档拿不到 chrome.storage，只能靠消息把配置带过去。
 * 这里只挑 STT 需要的字段，翻译 Key 不下发到音频线程。
 */
function pickSttConfig(s) {
  return {
    sttEngine: s.sttEngine,
    bridgeUrl: s.bridgeUrl,
    sttLang: s.sttLang,
    openaiBaseUrl: s.openaiBaseUrl,
    openaiKey: s.openaiKey,
    sttModel: s.sttModel,
    vadSilenceMs: s.vadSilenceMs,
    chunkMs: s.chunkMs,
  };
}

async function probeBridge(bridgeUrl) {
  try {
    const r = await fetch(`${bridgeUrl.replace(/\/+$/, '')}/health`, { signal: AbortSignal.timeout(2500) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** 桥没起时，若已安装起桥组件就自动拉起；没有则给出可操作的手工提示。 */
async function ensureBridge(settings) {
  const url = settings.bridgeUrl.replace(/\/+$/, '');
  let h = await probeBridge(url);
  if (h?.ok && h.ready !== false) return { health: h, started: false };
  if (h?.ok && h.ready === false) throw new Error('桥正在预热（约 2 秒），稍后重试');

  const st = await nativeCall('start');
  if (!st.ok) {
    if (!st.available || st.missing) {
      throw new Error(`桥不可达 ${url}：运行 bridge/start-bridge.bat，或双击 install-native-host.bat 启用「启动桥」按钮`);
    }
    throw new Error(`自动起桥失败：${st.error || '未知错误'}`);
  }
  h = st.health || await probeBridge(url);
  for (let i = 0; i < 12 && !(h?.ok && h.ready !== false); i++) {
    await new Promise((r) => setTimeout(r, 300));
    h = await probeBridge(url);
  }
  if (!(h?.ok && h.ready !== false)) throw new Error('起桥后仍未就绪（查看 bridge/bridge.log）');
  return { health: h, started: true };
}

async function startCapture(tabId, presetStreamId) {
  const trace = [];
  const step = async (name, fn) => {
    trace.push(name);
    try {
      return await fn();
    } catch (err) {
      const msg = String((err && err.message) || err);
      const e = new Error(`[${name}] ${msg}`);
      e.step = name;
      e.trace = trace;
      throw e;
    }
  };

  try {
    const settings = await step('读设置', () => getSettings());

    let bridgeStarted = false;
    if (settings.sttEngine === 'bridge') {
      const r = await step('检查/启动本地桥', () => ensureBridge(settings));
      bridgeStarted = r.started;
    }

    await step('创建 offscreen', () => ensureOffscreen());
    await step('等待 offscreen 就绪', () => waitOffscreenReady());

    const fetchStreamId = async () => {
      if (!chrome.tabCapture || typeof chrome.tabCapture.getMediaStreamId !== 'function') {
        throw new Error('此浏览器没有 tabCapture.getMediaStreamId');
      }
      return chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    };

    // streamId 是一次性的：被消费过、或等太久都会失效。
    // 所以"启动采集"失败时要拿一个全新的重试一次，而不是拿旧的再试。
    const startOnce = async (sid) => {
      const r = await chrome.runtime.sendMessage({
        type: 'START_AUDIO',
        streamId: sid,
        tabId,
        settings: pickSttConfig(settings),
      });
      if (!r) throw new Error('offscreen 无响应');
      if (!r.ok) throw new Error(r.error || 'offscreen 返回失败');
      return r;
    };

    let res;
    try {
      const streamId = await step('取 tab 音频流', async () => presetStreamId || fetchStreamId());
      res = await step('启动采集', () => startOnce(streamId));
    } catch (err) {
      if (presetStreamId) throw err;
      trace.push('重试(新 streamId)');
      await waitOffscreenReady(3000);
      const freshId = await fetchStreamId();
      res = await step('重试启动采集', () => startOnce(freshId));
    }

    activeTabId = tabId;
    return {
      ok: true,
      srcRate: res.srcRate,
      engine: res.engine,
      bridgeStarted,
      trace: trace.join(' → '),
    };
  } catch (err) {
    // 失败后清掉 offscreen，避免下次复用一个半残的文档
    closeOffscreen();
    let error = String((err && err.message) || err);
    if (/activeTab|has not been invoked/i.test(error)) {
      error +=
        '\n→ 浏览器不认为扩展被"调用"过。让 YouTube 标签页保持为当前活动标签，' +
        '先点一下页面再点扩展图标；仍不行就重新加载扩展后重试。';
    }
    if (/getUserMedia|NotAllowed|InvalidState/i.test(error)) {
      error += '\n→ 标签页音频不可用：确认视频正在播放（不是暂停在首帧），且没有别的程序占用该标签页的采集。';
    }
    return {
      ok: false,
      error,
      step: err && err.step,
      trace: trace.join(' → '),
    };
  }
}

async function stopCapture(reason) {
  try {
    await chrome.runtime.sendMessage({ type: 'STOP_AUDIO', reason: reason || 'user' });
  } catch {
    // offscreen 可能已经没了
  }
  activeTabId = null;
  setTimeout(() => {
    closeOffscreen();
  }, 1200);
}

/* ------------------------------ 翻译 ------------------------------ */

function buildSystemPrompt(targetLang) {
  return [
    `你是实时字幕翻译引擎。把用户给出的每条字幕译成${targetLang}。`,
    '要求：',
    '1. 口语化、简短，长度尽量贴近原文，不要解释、不要补充背景。',
    '2. 保留专有名词原样（人名、游戏名、技术名），必要时首个出现处加中文括注。',
    '3. 只输出 JSON 数组，不要任何其他文字。',
    '格式：[{"id":0,"translation":"…"},{"id":1,"translation":"…"}]',
  ].join('\n');
}

function extractJsonArray(text) {
  if (!text) return null;
  const fenced = text.replace(/```json/gi, '```').split('```').filter((s) => s.includes('['));
  const candidate = fenced.length ? fenced[0] : text;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function translateBatch({ texts, context, targetLang }) {
  const settings = await getSettings();
  const lang = targetLang || settings.targetLang;
  if (!Array.isArray(texts) || !texts.length) return { ok: true, translations: [] };

  const payload = texts.map((t, i) => ({ id: i, text: t }));
  const userParts = [];
  if (Array.isArray(context) && context.length) {
    userParts.push('【上文，仅供理解语境，不要翻译】');
    for (const c of context) userParts.push(`- 原文：${c.text}\n  译文：${c.translation || '(未译)'}`);
    userParts.push('');
  }
  userParts.push('【待译字幕】');
  userParts.push(JSON.stringify(payload, null, 0));

  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), settings.translateTimeoutMs);
  try {
    const res = await fetch(`${settings.llmBaseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(settings.llmKey ? { authorization: `Bearer ${settings.llmKey}` } : {}),
      },
      body: JSON.stringify({
        model: settings.llmModel,
        temperature: 0.3,
        messages: [
          { role: 'system', content: buildSystemPrompt(lang) },
          { role: 'user', content: userParts.join('\n') },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      throw new Error(`HTTP ${res.status}: ${body}`);
    }
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content ?? '';
    const arr = extractJsonArray(content);
    if (!arr) throw new Error('模型输出不是 JSON 数组');

    const out = new Array(texts.length).fill('');
    for (const item of arr) {
      const idx = Number(item?.id);
      if (Number.isInteger(idx) && idx >= 0 && idx < out.length) {
        out[idx] = String(item?.translation ?? '').trim();
      }
    }
    return { ok: true, translations: out, ms: Date.now() - started };
  } catch (err) {
    const msg = err.name === 'AbortError' ? `翻译超时（${settings.translateTimeoutMs}ms）` : String(err.message || err);
    return { ok: false, error: msg, translations: new Array(texts.length).fill(''), ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ 消息路由 ------------------------------ */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'GET_SETTINGS':
      getSettings().then((s) => sendResponse({ ok: true, settings: s }));
      return true;

    case 'SET_SETTINGS':
      setSettings(msg.patch || {})
        .then(async (s) => {
          // 通知所有 YouTube 标签页与 offscreen
          const tabs = await chrome.tabs.query({ url: '*://*.youtube.com/*' });
          for (const t of tabs) {
            if (t.id) chrome.tabs.sendMessage(t.id, { type: 'SETTINGS_UPDATED', settings: s }).catch(() => {});
          }
          try {
            await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', settings: pickSttConfig(s) });
          } catch {}
          sendResponse({ ok: true, settings: s });
        })
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;

    case 'START_CAPTURE': {
      const tabId = msg.tabId || sender.tab?.id;
      if (!tabId) {
        sendResponse({ ok: false, error: '缺少 tabId' });
        return true;
      }
      startCapture(tabId, msg.streamId).then(sendResponse);
      return true;
    }

    case 'DIAGNOSE': {
      // 一次性把每个环节单独试一遍，把失败点原样抛回去
      (async () => {
        const out = { steps: [] };
        const push = (name, ok, detail) => out.steps.push({ name, ok, detail: detail || '' });

        const settings = await getSettings();
        push('读设置', true, `engine=${settings.sttEngine}`);

        const comp = await nativeCall('status');
        push('起桥组件', true, comp.available
          ? (comp.running ? '已安装 · 桥运行中' : '已安装 · 桥未运行')
          : '未安装（轻量模式：手动运行 start-bridge.bat）');

        // 1. 桥
        if (settings.sttEngine === 'bridge') {
          try {
            const r = await fetch(`${settings.bridgeUrl.replace(/\/+$/, '')}/health`);
            const j = await r.json();
            push('本地桥 health', !!j.ok, `${j.backend}/${j.model}`);
          } catch (err) {
            push('本地桥 health', false, String(err.message || err));
          }
        }

        // 2. offscreen 创建
        try {
          await ensureOffscreen();
          push('offscreen 创建', true, await hasOffscreen() ? '已存在' : '已创建');
        } catch (err) {
          push('offscreen 创建', false, String(err.message || err));
        }

        // 3. offscreen 就绪
        try {
          await waitOffscreenReady(3000);
          push('offscreen 就绪(PING)', true, '收到 ready');
        } catch (err) {
          push('offscreen 就绪(PING)', false, String(err.message || err));
        }

        // 4. 取流（会真的向浏览器申请一次）
        try {
          const sid = await chrome.tabCapture.getMediaStreamId({ targetTabId: msg.tabId });
          push('tabCapture 取流', true, sid ? `streamId 长度 ${String(sid).length}` : '空');
        } catch (err) {
          push('tabCapture 取流', false, String(err.message || err));
        }

        // 5. content script 是否注入
        try {
          const r = await chrome.tabs.sendMessage(msg.tabId, { type: 'PING_CONTENT' });
          push('content script', !!(r && r.ok), r && r.vid ? `videoId=${r.vid}` : '无响应');
        } catch (err) {
          push('content script', false, '未注入或页面未加载完成（刷新页面再试）');
        }

        out.summary = out.steps.filter((s) => !s.ok).map((s) => s.name);
        sendResponse({ ok: out.summary.length === 0, ...out });
      })();
      return true;
    }

    case 'STOP_CAPTURE':
      stopCapture(msg.reason).then(() => sendResponse({ ok: true }));
      return true;

    case 'TRANSLATE':
      translateBatch(msg).then(sendResponse);
      return true;

    case 'ANCHOR': {
      // content → offscreen，必须中转
      chrome.runtime.sendMessage({ type: 'ANCHOR', ...msg }).catch(() => {});
      return;
    }

    case 'ASR_RESULT':
    case 'ASR_STATE': {
      // offscreen → content，必须中转（runtime.sendMessage 到不了内容脚本）
      const tabId = msg.tabId || activeTabId;
      if (tabId) chrome.tabs.sendMessage(tabId, msg).catch(() => {});
      return;
    }

    case 'BRIDGE_COMPONENT':
      nativeCall('status').then(sendResponse);
      return true;

    case 'BRIDGE_START':
      nativeCall('start')
        .then(async (r) => {
          if (!r.ok) return sendResponse(r);
          const s = await getSettings();
          sendResponse({ ...r, health: r.health || (await probeBridge(s.bridgeUrl)) });
        })
        .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
      return true;

    case 'BRIDGE_STOP':
      nativeCall('stop').then(sendResponse);
      return true;

    case 'PING_BRIDGE': {
      getSettings()
        .then(async (s) => {
          try {
            const res = await fetch(`${s.bridgeUrl.replace(/\/+$/, '')}/health`);
            const json = await res.json();
            sendResponse({ ok: true, health: json });
          } catch (err) {
            sendResponse({ ok: false, error: String(err.message || err) });
          }
        })
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    default:
      return;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeTabId) stopCapture('tab-closed');
});

chrome.runtime.onInstalled.addListener(() => {
  getSettings().then((s) => chrome.storage.local.set({ atlSettings: s }));
});
