/**
 * MAIN world 注入脚本（document_start）。
 *
 * 只做两件事：
 * 1. 零拷贝截获播放器自己发的 /api/timedtext 响应 —— 直接 GET baseUrl 会返回
 *    200 + 0 字节（缺 BotGuard pot 令牌），所以截获是唯一可靠来源。
 * 2. 回答直播状态（isLive / 广告 / 原声语言），并可按需点亮原生 CC 按钮。
 *
 * 与隔离世界只通过 window.postMessage 通信，带 source 标记，双向都校验：
 *   MAIN → CONTENT : { source:'ATL_TEST_MAIN', type:'TIMEDTEXT' | 'LIVE', ... }
 *   CONTENT → MAIN : { source:'ATL_TEST_CMDS', type:'REQUEST_LIVE' | 'ENABLE_CC' }
 */
(function () {
  'use strict';
  if (window.__atlTestMainHooked) return;
  window.__atlTestMainHooked = true;

  const SRC_OUT = 'ATL_TEST_MAIN';
  const SRC_IN = 'ATL_TEST_CMDS';
  const MAX_BODY = 8 * 1024 * 1024;
  let lastUrl = '';

  function post(type, payload) {
    try {
      window.postMessage(Object.assign({ source: SRC_OUT, type }, payload), '*');
    } catch (err) {
      console.warn('[ATL] postMessage 失败', err);
    }
  }

  function getPlayer() {
    return document.querySelector('#movie_player') || document.querySelector('.html5-video-player');
  }

  function readLive() {
    const out = { isLive: false, isAd: false, srcLang: '', videoId: '' };
    const player = getPlayer();
    if (!player) return out;
    try {
      const pr = typeof player.getPlayerResponse === 'function' ? player.getPlayerResponse() : null;
      const vd = pr && pr.videoDetails;
      if (vd) {
        out.videoId = vd.videoId || '';
        out.srcLang = vd.defaultAudioLanguage || vd.defaultAudioLanguageIso || '';
        out.isLive = !!(vd.isLiveContent || vd.isLive);
      }
      const micro = pr && pr.microformat && pr.microformat.playerMicroformatRenderer;
      const live = micro && micro.liveBroadcastDetails;
      if (live && live.isLiveNow) out.isLive = true;
    } catch (err) {
      /* 播放器还没就绪 */
    }
    try {
      if (typeof player.getProgressState === 'function') {
        const gs = player.getProgressState();
        if (gs && gs.isLive) out.isLive = true;
      }
    } catch (err) {}
    try {
      if (typeof player.getAdState === 'function') out.isAd = player.getAdState() > 0;
    } catch (err) {}
    return out;
  }

  function isTimedtext(url) {
    if (typeof url !== 'string') return false;
    if (url.indexOf('/api/timedtext') === -1) return false;
    // 排除我们自己可能触发的请求，避免回环
    return url.indexOf('from_atl_test=1') === -1;
  }

  function emit(url, body) {
    if (typeof body !== 'string' || body.length < 20) return;
    if (body.length > MAX_BODY) return;
    lastUrl = url;
    post('TIMEDTEXT', { url, body, isLive: readLive().isLive });
  }

  /* ---------- hook fetch ---------- */
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input && input.url;
      const p = origFetch.apply(this, arguments);
      if (isTimedtext(url)) {
        p.then((res) => {
          try {
            res
              .clone()
              .text()
              .then((txt) => emit(url, txt))
              .catch(() => {});
          } catch (err) {}
        }).catch(() => {});
      }
      return p;
    };
  }

  /* ---------- hook XMLHttpRequest ---------- */
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__atlUrl = url;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (isTimedtext(this.__atlUrl)) {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') {
            emit(this.__atlUrl, this.responseText);
          }
        } catch (err) {}
      });
    }
    return origSend.apply(this, arguments);
  };

  /* ---------- 指令 ---------- */
  function enableNativeCaptions() {
    const btn = document.querySelector('.ytp-subtitles-button');
    if (btn && btn.getAttribute('aria-pressed') !== 'true') {
      btn.click();
      return true;
    }
    try {
      const player = getPlayer();
      if (player && typeof player.toggleSubtitles === 'function' && btn && !btn.getAttribute('aria-pressed')) {
        player.toggleSubtitles();
        return true;
      }
    } catch (err) {}
    return !!(btn && btn.getAttribute('aria-pressed') === 'true');
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== SRC_IN) return;
    if (d.type === 'REQUEST_LIVE') {
      post('LIVE', readLive());
    } else if (d.type === 'ENABLE_CC') {
      post('LIVE', Object.assign(readLive(), { ccClicked: enableNativeCaptions() }));
    }
  });

  // 播完一条字幕就顺手带上直播状态，省掉轮询
  setInterval(() => {
    if (lastUrl) post('LIVE', readLive());
  }, 5000);
})();
