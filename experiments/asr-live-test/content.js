/**
 * 内容脚本：字幕源汇合 + 增量 cue 管理 + 浮层 + 翻译调度。
 *
 * 两条源共用同一套 cue 结构：
 *   - CC 源：injected.js 截获的 /api/timedtext（json3），可能滚动重复，需要去重合并
 *   - ASR 源：offscreen 转写出来的分片文本，带 video 时间区间
 *
 * 直播的关键不是"拿到字幕"，而是"窗口会重复、会变短、会回退"，所以判重逻辑
 * 不能是"token 数变多"（主插件 content/index.ts:696 就是踩了这个坑）。
 */
(function () {
  'use strict';
  if (window.__atlTestContentLoaded) return;
  window.__atlTestContentLoaded = true;

  const SRC_IN = 'ATL_TEST_MAIN';
  const SRC_OUT = 'ATL_TEST_CMDS';
  const MAX_CUES = 400;
  const MAX_AGE_MS = 180000;
  const SAME_START_TOL_MS = 120;
  const LEAD_IN_MS = 200;
  const HOLD_MS = 1500;

  const st = {
    settings: null,
    cues: [],
    mode: 'idle', // idle | cc | asr
    isLive: false,
    srcLang: '',
    lastVideoMs: 0,
    translating: 0,
    asrState: 'idle',
    lastSttMs: 0,
    lastTransMs: 0,
    ccRequested: false,
    tick: 0,
  };

  /* ------------------------------ 基础 ------------------------------ */

  function getVideo() {
    return (
      document.querySelector('ytd-watch-flexy video') ||
      document.querySelector('#movie_player video') ||
      document.querySelector('video')
    );
  }

  function videoId() {
    return new URLSearchParams(location.search).get('v') || location.pathname;
  }

  function postMain(type, extra) {
    window.postMessage(Object.assign({ source: SRC_OUT, type }, extra || {}), '*');
  }

  function sendBg(msg) {
    return chrome.runtime
      .sendMessage(msg)
      .then((r) => r || {})
      .catch((err) => ({ ok: false, error: String(err) }));
  }

  /* ------------------------------ 解析 ------------------------------ */

  function parseJson3(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return [];
    }
    const events = Array.isArray(data.events) ? data.events : [];
    const out = [];
    for (const ev of events) {
      if (!ev || !Array.isArray(ev.segs)) continue;
      const t = ev.segs
        .map((s) => (s && s.utf8) || '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!t) continue;
      // 纯音效/署名行噪声，和主插件的 isNoiseToken 思路一致，这里只做最简过滤
      if (/^[\s♪♫\-–—]+$/.test(t)) continue;
      const startMs = Number(ev.tStartMs) || 0;
      const dur = Number(ev.dDurationMs) || 0;
      out.push({ startMs, endMs: startMs + dur, text: t });
    }
    return out;
  }

  /* ------------------------------ 增量 cue ------------------------------ */

  function norm(s) {
    return String(s || '')
      .replace(/\s+/g, '')
      .trim();
  }

  function findSameStart(startMs) {
    for (let i = st.cues.length - 1; i >= 0; i -= 1) {
      const c = st.cues[i];
      if (Math.abs(c.startMs - startMs) <= SAME_START_TOL_MS) return c;
      if (c.startMs < startMs - SAME_START_TOL_MS) break;
    }
    return null;
  }

  /** 返回 {added, revised}，同时把文本被扩展的句子重新排队翻译 */
  function ingest(rawCues, source) {
    let added = 0;
    let revised = 0;

    for (const raw of rawCues) {
      const startMs = Math.round(raw.startMs);
      const text = String(raw.text || '').trim();
      if (!text) continue;

      const existing = findSameStart(startMs);
      if (existing) {
        const a = norm(existing.text);
        const b = norm(text);
        if (a === b) continue; // 滚动窗口最常见的重复
        if (b.startsWith(a)) {
          existing.text = text;
          existing.endMs = Math.max(existing.endMs, Math.round(raw.endMs) || existing.endMs);
          // 只在增量足够大时才重译，否则每加一个字符就发一次请求
          if (b.length - a.length >= 6) {
            existing.translation = '';
            existing.status = 'idle';
            revised += 1;
          }
          continue;
        }
        if (a.startsWith(b)) continue; // 窗口回退，保留更长的旧值
        // 起点相近但内容互不为前缀 → 是另一句话（相邻短句间隔可能小于容差），
        // 不能丢，落到下面当新句插入
      }

      st.cues.push({
        startMs,
        endMs: Math.round(raw.endMs) || startMs + 2000,
        text,
        translation: '',
        status: 'idle',
        source,
        createdAt: Date.now(),
      });
      added += 1;
    }

    if (added || revised) {
      st.cues.sort((x, y) => x.startMs - y.startMs);
      prune();
    }
    if (st.mode === 'idle' && (added || revised)) {
      st.mode = source === 'asr' ? 'asr' : 'cc';
    }
    return { added, revised };
  }

  function prune() {
    const cutoff = st.lastVideoMs - MAX_AGE_MS;
    while (st.cues.length > MAX_CUES || (st.cues.length && st.cues[0].startMs < cutoff)) {
      if (st.cues.length <= 20) break;
      st.cues.shift();
    }
  }

  function pickCue(t) {
    if (!st.cues.length) return null;
    let lo = 0;
    let hi = st.cues.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (st.cues[mid].startMs <= t + LEAD_IN_MS) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    for (let i = idx; i >= 0 && i >= idx - 3; i -= 1) {
      const c = st.cues[i];
      if (t >= c.startMs - LEAD_IN_MS && t <= c.endMs + HOLD_MS) return c;
    }
    return null;
  }

  /* ------------------------------ 浮层 ------------------------------ */

  let ui = null;

  function buildUI() {
    if (ui || !document.body) return;
    const host = document.createElement('div');
    host.id = 'atl-test-overlay-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000;';
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .wrap {
          position: fixed; left: 50%; bottom: 92px; transform: translateX(-50%);
          max-width: min(84vw, 1100px); min-width: 240px;
          background: rgba(15, 23, 42, 0.82); border-radius: 10px;
          padding: 10px 18px; text-align: center; color: #e2e8f0;
          font-family: "Microsoft YaHei", system-ui, sans-serif;
          opacity: 0; transition: opacity 160ms ease; pointer-events: none;
        }
        .wrap.on { opacity: 1; }
        .orig { font-size: 17px; line-height: 1.45; color: #e2e8f0; }
        .trans { font-size: 19px; line-height: 1.5; color: #38bdf8; margin-top: 2px; min-height: 1.2em; }
        .trans.pending { opacity: 0.55; }
        .hud {
          position: fixed; left: 12px; top: 74px; pointer-events: none;
          background: rgba(2, 6, 23, 0.78); color: #94a3b8; border-radius: 6px;
          padding: 6px 10px; font: 11px/1.5 Consolas, monospace; white-space: pre;
        }
        .hud b { color: #38bdf8; font-weight: 600; }
        .hud .live { color: #f87171; }
      </style>
      <div class="wrap" id="wrap">
        <div class="orig" id="orig"></div>
        <div class="trans" id="trans"></div>
      </div>
      <div class="hud" id="hud"></div>
    `;
    ui = {
      wrap: root.getElementById('wrap'),
      orig: root.getElementById('orig'),
      trans: root.getElementById('trans'),
      hud: root.getElementById('hud'),
      lastKey: '',
    };
  }

  function render(cue) {
    if (!ui) return;
    const key = cue ? `${cue.startMs}|${cue.text}|${cue.translation}|${cue.status}` : 'none';
    if (key === ui.lastKey) return;
    ui.lastKey = key;

    if (!cue) {
      if (st.asrState === 'running' && st.mode === 'asr') {
        ui.wrap.classList.add('on');
        ui.orig.textContent = '正在听译…';
        ui.trans.textContent = '';
        ui.trans.classList.remove('pending');
      } else {
        ui.wrap.classList.remove('on');
      }
      return;
    }

    ui.wrap.classList.add('on');
    ui.orig.textContent = cue.text;
    if (cue.translation) {
      ui.trans.textContent = cue.translation;
      ui.trans.classList.remove('pending');
    } else if (cue.status === 'translating') {
      ui.trans.textContent = '翻译中…';
      ui.trans.classList.add('pending');
    } else {
      ui.trans.textContent = '';
      ui.trans.classList.remove('pending');
    }
  }

  function updateHud() {
    if (!ui) return;
    const pending = st.cues.filter((c) => !c.translation).length;
    const liveTag = st.isLive ? '<span class="live">● LIVE</span>' : '○ VOD';
    ui.hud.innerHTML =
      `${st.mode === 'asr' ? '听译' : st.mode === 'cc' ? 'CC' : '待机'} | ${liveTag}\n` +
      `句 <b>${st.cues.length}</b>  待译 <b>${pending}</b>\n` +
      `STT <b>${st.lastSttMs || '-'}</b>ms  译 <b>${st.lastTransMs || '-'}</b>ms`;
  }

  /* ------------------------------ 翻译 ------------------------------ */

  async function pumpTranslate() {
    const s = st.settings;
    if (!s || st.translating >= 1) return;
    const t = st.lastVideoMs;
    const batch = Math.max(1, Math.min(3, Number(s.translateBatch) || 2));

    const cands = st.cues
      .filter((c) => !c.translation && c.status === 'idle' && c.startMs <= t + 2500 && c.startMs >= t - 40000)
      .slice(0, batch);
    if (!cands.length) return;

    st.translating += 1;
    st.lastTransMs = 0;

    const idxs = cands.map((c) => st.cues.indexOf(c));
    for (const c of cands) c.status = 'translating';

    // 上文只给最近 2 句已译句，既不进缓存键也不改 prompt 骨架
    const firstIdx = idxs[0];
    const context = st.cues
      .slice(Math.max(0, firstIdx - 2), firstIdx)
      .filter((c) => c.translation)
      .map((c) => ({ text: c.text, translation: c.translation }));

    const started = Date.now();
    const res = await sendBg({
      type: 'TRANSLATE',
      texts: cands.map((c) => c.text),
      context,
      targetLang: s.targetLang,
    });
    const ms = Date.now() - started;
    st.lastTransMs = ms;
    st.translating -= 1;

    if (res && res.ok && Array.isArray(res.translations)) {
      cands.forEach((c, i) => {
        const tr = (res.translations[i] || '').trim();
        if (tr) {
          c.translation = tr;
          c.status = 'done';
          c.endToEndMs = Date.now() - c.createdAt;
        } else {
          c.status = 'error';
        }
      });
    } else {
      cands.forEach((c) => {
        c.status = 'error';
      });
      console.warn('[ATL] 翻译失败:', res && res.error);
    }
    ui && (ui.lastKey = '__force__');
  }

  /* ------------------------------ 心跳与主循环 ------------------------------ */

  let anchorTimer = null;
  let tickTimer = null;

  function startLoops() {
    if (anchorTimer) return;
    anchorTimer = setInterval(() => {
      const v = getVideo();
      if (!v) return;
      sendBg({
        type: 'ANCHOR',
        videoMs: Math.round(v.currentTime * 1000),
        wallMs: Date.now(),
        rate: v.playbackRate || 1,
      });
    }, 500);

    tickTimer = setInterval(() => {
      const v = getVideo();
      if (!v) return;
      st.lastVideoMs = Math.round(v.currentTime * 1000);
      st.tick += 1;
      const cue = pickCue(st.lastVideoMs);
      render(cue);
      void pumpTranslate();
      if (st.tick % 5 === 0) updateHud();
    }, 200);
  }

  /* ------------------------------ 消息 ------------------------------ */

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== SRC_IN) return;

    if (d.type === 'TIMEDTEXT') {
      if (st.settings && st.settings.forceAsr) return; // 调试：强制走 ASR
      if (st.mode === 'asr' && st.asrState === 'running') return; // ASR 已在跑，别双写
      const cues = parseJson3(d.body);
      if (cues.length) ingest(cues, 'cc');
      st.isLive = !!d.isLive;
    } else if (d.type === 'LIVE') {
      st.isLive = !!d.isLive;
      if (d.srcLang) st.srcLang = d.srcLang;
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'PING_CONTENT') {
      sendResponse({ ok: true, vid: videoId(), cues: st.cues.length, mode: st.mode });
      return true;
    }
    if (msg.type === 'ASR_RESULT') {
      st.asrState = 'running';
      st.lastSttMs = msg.sttMs || 0;
      if (msg.text) {
        ingest(
          [{ startMs: msg.videoStartMs, endMs: msg.videoEndMs, text: msg.text }],
          'asr'
        );
      }
    } else if (msg.type === 'ASR_STATE') {
      st.asrState = msg.state;
      if (msg.state === 'running') st.mode = 'asr';
      if (msg.state === 'stopped' || msg.state === 'error') {
        if (st.mode === 'asr') st.mode = 'idle';
        ui && (ui.lastKey = '__force__');
      }
      updateHud();
    } else if (msg.type === 'SETTINGS_UPDATED') {
      st.settings = msg.settings;
      requestCcIfNeeded();
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.atlSettings) {
      st.settings = { ...st.settings, ...(changes.atlSettings.newValue || {}) };
    }
  });

  /* ------------------------------ 启动 ------------------------------ */

  function requestCcIfNeeded() {
    if (st.settings && st.settings.forceAsr) return;
    if (st.ccRequested) return;
    st.ccRequested = true;
    // 不点亮原生 CC，播放器根本不会去拉 timedtext
    postMain('ENABLE_CC');
    setTimeout(() => postMain('REQUEST_LIVE'), 300);
  }

  async function boot() {
    const res = await sendBg({ type: 'GET_SETTINGS' });
    st.settings = (res && res.settings) || {};
    buildUI();
    startLoops();
    requestCcIfNeeded();
    setInterval(() => postMain('REQUEST_LIVE'), 5000);
    updateHud();
    console.log('[ATL] 测试插件已挂载', videoId());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  // 测试接缝：隔离世界里暴露给 Node 无头用例（也不污染页面全局）
  globalThis.__ATL_TEST_API__ = {
    parseJson3,
    ingest,
    pickCue,
    prune,
    state: st,
    setLastVideoMs: (ms) => {
      st.lastVideoMs = ms;
    },
  };

  // SPA 换视频：清空 cue 与 UI 状态
  let lastVid = videoId();
  setInterval(() => {
    const vid = videoId();
    if (vid !== lastVid) {
      lastVid = vid;
      st.cues = [];
      st.mode = 'idle';
      st.ccRequested = false;
      ui && (ui.lastKey = '__force__');
      postMain('REQUEST_LIVE');
      requestCcIfNeeded();
    }
  }, 1000);
})();
