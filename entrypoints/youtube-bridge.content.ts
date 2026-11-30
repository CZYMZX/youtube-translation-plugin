import { defineContentScript } from 'wxt/utils/define-content-script';

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    console.log(
      '%c[YT-Sub-Translator v0.6.2]%c MAIN-world bridge loaded (Immersive Translate Mode)',
      'background:#2563eb;color:#fff;font-weight:bold;padding:2px 6px;border-radius:3px',
      'color:#16a34a;font-weight:bold;margin-left:4px'
    );

    function getPlayer(): any {
      return document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    }

    /**
     * 规范化清洗字段：只保留真实有效 baseUrl
     * 注意：getOption('captions','tracklist') 返回的是播放器内部音轨对象，通常不含 baseUrl，
     * 若把它当成有效结果会"污染"后续兜底途径，导致最终广播 0 条音轨。
     */
    function normalizeTracks(list: any): any[] {
      if (!Array.isArray(list)) return [];
      return list
        .map((t) => {
          const url = t?.baseUrl || t?.url || '';
          return {
            baseUrl: url,
            name: t?.name || { simpleText: t?.languageName || t?.languageCode || 'Caption' },
            vssId: t?.vssId || '',
            languageCode: t?.languageCode || t?.lang || '',
            kind: t?.kind,
            isTranslatable: t?.isTranslatable ?? true
          };
        })
        .filter((t) => !!t.baseUrl);
    }

    function getCurrentUrlVideoId(): string {
      try {
        const v = new URLSearchParams(window.location.search).get('v');
        if (v) return v;
        const m = window.location.pathname.match(/^\/(?:live|embed)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
        return m ? m[1] : '';
      } catch {
        return '';
      }
    }

    /** SPA 切视频后页面静态对象可能仍滞留首屏旧视频数据，必须匹配当前视频 ID 才可采信 */
    function isPlayerResponseForCurrentVideo(resp: any, player: any): boolean {
      const expectedVid = getCurrentUrlVideoId() || String(player?.getVideoData?.()?.video_id || '');
      const respVid = resp?.videoDetails?.videoId;
      return !!expectedVid && typeof respVid === 'string' && respVid === expectedVid;
    }

    /**
     * 7 重途径全方位抓取 YouTube 播放器字幕音轨
     * 每一路都先校验"是否真的带 baseUrl"，无效则继续下一路。
     */
    function getCaptionTracks(): any[] | null {
      const player = getPlayer();

      const providers: Array<() => any> = [
        // 途径 1: HTML5 播放器官方标准公开 option: 'captions', 'tracklist'
        () => (player && typeof player.getOption === 'function' ? player.getOption('captions', 'tracklist') : null),
        // 途径 2: player.getCaptionTrackList()
        () => (player && typeof player.getCaptionTrackList === 'function' ? player.getCaptionTrackList() : null),
        // 途径 3: player.getPlayerResponse()
        () => player?.getPlayerResponse?.()?.captions?.playerCaptionsTracklistRenderer?.captionTracks,
        // 途径 4: window.ytInitialPlayerResponse（仅当 videoDetails.videoId 匹配当前视频时有效）
        () => {
          const resp = (window as any).ytInitialPlayerResponse;
          return isPlayerResponseForCurrentVideo(resp, player)
            ? resp?.captions?.playerCaptionsTracklistRenderer?.captionTracks
            : null;
        },
        // 途径 5: window.ytplayer?.config?.args?.raw_player_response（校验 videoId）
        () => {
          const cfg = (window as any).ytplayer?.config;
          let rawResp = cfg?.args?.raw_player_response;
          if (typeof rawResp === 'string') {
            rawResp = JSON.parse(rawResp);
          }
          return isPlayerResponseForCurrentVideo(rawResp, player)
            ? rawResp?.captions?.playerCaptionsTracklistRenderer?.captionTracks
            : null;
        },
        // 途径 6: ytd-watch-flexy DOM 节点绑定的 playerData（校验 videoId）
        () => {
          const playerData = (document.querySelector('ytd-watch-flexy') as any)?.playerData;
          return isPlayerResponseForCurrentVideo(playerData, player)
            ? playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks
            : null;
        }
      ];

      for (const getTracks of providers) {
        try {
          const tracks = normalizeTracks(getTracks());
          if (tracks.length > 0) return tracks;
        } catch (e) {}
      }

      return null;
    }

    /**
     * 获取页面宿主当前使用的客户端配置
     */
    function getHostClientInfo() {
      try {
        const ytcfg = (window as any).ytcfg;
        if (ytcfg && typeof ytcfg.get === 'function') {
          return {
            apiKey: ytcfg.get('INNERTUBE_API_KEY') || '',
            clientVersion: ytcfg.get('INNERTUBE_CLIENT_VERSION') || '',
            visitorData: ytcfg.get('VISITOR_DATA') || ''
          };
        }
      } catch (e) {}
      return { apiKey: '', clientVersion: '', visitorData: '' };
    }

    /**
     * 原声语言：用于选择正确的字幕轨，避免把译文轨再翻一遍
     */
    function getSourceLang(): string {
      try {
        const player = getPlayer();
        const initialResp = (window as any).ytInitialPlayerResponse;
        const resp =
          player?.getPlayerResponse?.() ||
          (isPlayerResponseForCurrentVideo(initialResp, player) ? initialResp : null);
        const details = resp?.videoDetails;
        return details?.defaultAudioLanguage || details?.defaultAudioLanguageIso || '';
      } catch (e) {
        return '';
      }
    }

    /**
     * 广告播放期间会切换 videoData.video_id，需让内容脚本忽略，避免清空正片缓存
     */
    function isAdPlaying(): boolean {
      try {
        const player = getPlayer();
        return typeof player?.getAdState === 'function' ? player.getAdState() > 0 : false;
      } catch (e) {
        return false;
      }
    }

    function postToContent(payload: Record<string, unknown>) {
      const origin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
      window.postMessage(payload, origin);
    }

    function broadcastTracks(reason: string) {
      const tracks = getCaptionTracks();
      const player = getPlayer();
      const videoData = player?.getVideoData?.() || null;
      const clientInfo = getHostClientInfo();

      postToContent({
        source: 'YT_SUB_TRANSLATOR_MAIN',
        type: 'CAPTION_TRACKS_FOUND',
        tracks: tracks || [],
        videoData: videoData,
        clientInfo: clientInfo,
        sourceLang: getSourceLang(),
        isAd: isAdPlaying(),
        reason: reason || 'poll'
      });
    }

    /* ── 模拟点击节流（0.5.1 A3）──────────────────────────────────────────────
     * 无轨视频上「模拟点击激活原生字幕按钮」曾刷 22 次/16s（≈0.7s 一次）：
     * 每点一次播放器就白跑一轮 timedtext，最后还是拿不到字幕。
     * 三道闸门：无轨直接放弃 → 间隔 ≥1500ms → 同一视频最多 3 次。
     */
    const TRIGGER_MIN_INTERVAL_MS = 1500;
    /** 内容脚本看门狗恰好也是 1500ms 一轮，留 150ms 抖动容差，否则每隔一轮就被边界卡掉 */
    const TRIGGER_JITTER_TOLERANCE_MS = 150;
    const TRIGGER_MAX_PER_VIDEO = 3;
    /**
     * 「这条视频刚才确实有轨」的记忆窗口。
     * 播放器重建轨道列表（onCaptionsTrackListChanged 连发十几次）的瞬间，
     * getCaptionTracks() 的 6 条途径可能同时返回空 —— 此时若直接 return，
     * 唯一那次 force 重置就会被吞掉，有轨视频会永远拿不到数据（实测）。
     */
    const TRACKS_MEMORY_MS = 10000;
    let lastTriggerAt = 0;
    let triggerVid = '';
    let triggerCountForVid = 0;
    let tracksSeenVid = '';
    let tracksSeenAt = 0;

    /**
     * 借鉴沉浸式翻译核心机制：主动激活/唤醒 YouTube 播放器原生字幕模块
     * 解决“用户未开启原生 CC 时，YouTube 播放器根本不发起 timedtext 请求、导致插件检测不到字幕”的根本痛点
     */
    function triggerSubtitle(force = false) {
      if (isAdPlaying()) return;
      const vid = String(getPlayer()?.getVideoData?.()?.video_id || '');

      // 闸门 1：7 条取轨途径都拿不到 baseUrl → 点按钮不可能点出字幕来，直接放弃。
      // 但「刚看过有轨」的 10s 内允许放行，避开播放器重建轨道列表时的瞬时空窗。
      const tracks = getCaptionTracks();
      const hasTracksNow = !!(tracks && tracks.length > 0);
      if (hasTracksNow) {
        tracksSeenVid = vid;
        tracksSeenAt = Date.now();
      }
      const tracksTrusted =
        hasTracksNow ||
        (!!vid && vid === tracksSeenVid && Date.now() - tracksSeenAt <= TRACKS_MEMORY_MS);
      if (!tracksTrusted) return;

      // 闸门 2 / 3：同一视频限次 + 最小间隔（切视频自动重置）
      if (vid && vid !== triggerVid) {
        triggerVid = vid;
        triggerCountForVid = 0;
        lastTriggerAt = 0;
      }
      if (triggerCountForVid >= TRIGGER_MAX_PER_VIDEO) return;
      const now = Date.now();
      if (now - lastTriggerAt < TRIGGER_MIN_INTERVAL_MS - TRIGGER_JITTER_TOLERANCE_MS) return;

      // 只有**真的点下去**才消耗配额与节流窗口：
      // 按钮已经是按下状态时的非 force 调用是空操作（YouTube 不会因此发请求），
      // 让它白白吃掉 3 次配额，会把真正有用的 force 重置挤掉。
      const spend = () => {
        lastTriggerAt = now;
        triggerCountForVid++;
      };

      const playerEl = document.querySelector('.html5-video-player');
      const btn = (playerEl?.querySelector('.ytp-subtitles-button') || document.querySelector('.ytp-subtitles-button')) as HTMLElement | null;
      if (btn) {
        const isPressed = btn.getAttribute('aria-pressed') === 'true';
        if (!isPressed) {
          spend();
          console.debug('[YT-Sub-Translator] 借鉴沉浸式翻译: 模拟点击激活原生字幕按钮...');
          btn.click();
        } else if (force) {
          spend();
          console.debug('[YT-Sub-Translator] 借鉴沉浸式翻译: 强制重置刷新字幕按钮...');
          btn.click();
          setTimeout(() => {
            if (isAdPlaying()) return;
            const curVid = String(getPlayer()?.getVideoData?.()?.video_id || '');
            if (vid && curVid && curVid !== vid) return;
            if (btn.getAttribute('aria-pressed') !== 'true') {
              btn.click();
            }
          }, 100);
        }
        return;
      }

      const player = getPlayer();
      if (player && typeof player.toggleSubtitles === 'function') {
        spend();
        console.debug('[YT-Sub-Translator] 借鉴沉浸式翻译: 调用 toggleSubtitles 唤醒原生字幕...');
        player.toggleSubtitles();
      }
    }

    // 途径 7: 深度拦截 timedtext 网络流量与真实有效字幕数据 (借鉴沉浸式翻译零拷贝拦截)
    const hookNetwork = () => {
      // 1. Hook XMLHttpRequest (沉浸式翻译核心: 直接截获已完成的 responseText)
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;

      XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]) {
        try {
          (this as any)._timedtextUrl = String(url);
        } catch (e) {}
        return (origOpen as any).apply(this, [method, url, ...rest]);
      };

      XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: any[]) {
        try {
          const urlStr = (this as any)._timedtextUrl || '';
          if (urlStr.includes('/api/timedtext') && !urlStr.includes('from_sub_translator=1')) {
            // 先广播 URL (用于备用)
            postToContent({
              source: 'YT_SUB_TRANSLATOR_MAIN',
              type: 'CAPTURED_TIMEDTEXT_URL',
              url: urlStr
            });

            // 核心突破（借鉴沉浸式翻译）: 监听响应完成，直接截获已下载完毕的 responseText（once 防止 XHR 复用累积监听）
            this.addEventListener(
              'load',
              function () {
                try {
                  if (this.status === 200 && this.responseText && this.responseText.length > 20) {
                    console.log('[YT-Sub-Translator] 借鉴沉浸式翻译: 零拷贝截获 YouTube 播放器原生完成的 timedtext responseText!');
                    postToContent({
                      source: 'YT_SUB_TRANSLATOR_MAIN',
                      type: 'CAPTURED_TIMEDTEXT_RESPONSE',
                      url: urlStr,
                      responseText: this.responseText
                    });
                  }
                } catch (err) {}
              },
              { once: true }
            );
          }
        } catch (e) {}
        return (origSend as any).apply(this, args);
      };

      // 2. Hook window.fetch
      const origFetch = window.fetch;
      window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
        let urlStr = '';
        try {
          if (typeof input === 'string') urlStr = input;
          else if (input instanceof URL) urlStr = input.href;
          else if (input && typeof (input as any).url === 'string') urlStr = (input as any).url;

          if (urlStr.includes('/api/timedtext') && !urlStr.includes('from_sub_translator=1')) {
            postToContent({
              source: 'YT_SUB_TRANSLATOR_MAIN',
              type: 'CAPTURED_TIMEDTEXT_URL',
              url: urlStr
            });
          }
        } catch (e) {}

        const resPromise = origFetch.apply(this, [input, init]);

        if (urlStr && urlStr.includes('/api/timedtext') && !urlStr.includes('from_sub_translator=1')) {
          resPromise.then(async (response) => {
            try {
              if (response.ok) {
                const text = await response.clone().text();
                if (text && text.length > 20) {
                  console.log('[YT-Sub-Translator] 借鉴沉浸式翻译: Fetch 零拷贝截获 timedtext responseText!');
                  postToContent({
                    source: 'YT_SUB_TRANSLATOR_MAIN',
                    type: 'CAPTURED_TIMEDTEXT_RESPONSE',
                    url: urlStr,
                    responseText: text
                  });
                }
              }
            } catch (err) {}
          }).catch(() => {});
        }

        return resPromise;
      };
    };

    try {
      hookNetwork();
    } catch (e) {
      console.warn('[YT-Sub-Translator] Failed to hook timedtext network:', e);
    }

    // 监听 Content Script 的控制指令
    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      if (event.data && event.data.source === 'YT_SUB_TRANSLATOR_CONTENT') {
        if (event.data.action === 'REQUEST_TRACKS') {
          broadcastTracks('request');
        } else if (event.data.action === 'TRIGGER_SUBTITLES') {
          triggerSubtitle(!!event.data.force);
        } else if (event.data.action === 'SEEK_TO') {
          const player = getPlayer();
          if (player && typeof player.seekTo === 'function') {
            player.seekTo(event.data.seconds, true);
          }
        }
      }
    });

    // 挂载播放器内部原生事件监听（按 player 实例 + addEventListener 引用去重，
    // 防止未初始化完的 #movie_player div 因继承 EventTarget.addEventListener 被误判为已绑定）
    const attachedPlayerHandlers = new WeakMap<object, Function>();
    const attachPlayerEventListeners = () => {
      const player = getPlayer();
      if (!player || typeof player !== 'object') return;
      const isPlayerApiReady =
        typeof player.getPlayerResponse === 'function' || typeof player.getVideoData === 'function';
      if (!isPlayerApiReady || typeof player.addEventListener !== 'function') return;
      if (attachedPlayerHandlers.get(player) === player.addEventListener) return;

      try {
        attachedPlayerHandlers.set(player, player.addEventListener);
        player.addEventListener('onCaptionsTrackListChanged', () => {
          console.log('[YT-Sub-Translator] onCaptionsTrackListChanged triggered');
          broadcastTracks('player_captions_list_changed');
        });
        player.addEventListener('onCaptionsChange', () => {
          console.log('[YT-Sub-Translator] onCaptionsChange triggered');
          broadcastTracks('player_captions_changed');
        });
      } catch (e) {}
    };

    // 监听 YouTube SPA 路由与播放器变动事件（连续切页清理上一次延迟探测 timer）
    let navTimers: Array<ReturnType<typeof setTimeout>> = [];
    window.addEventListener('yt-navigate-finish', () => {
      for (const t of navTimers) clearTimeout(t);
      navTimers = [];
      attachPlayerEventListeners();
      broadcastTracks('yt-navigate-finish-immediate');
      navTimers.push(setTimeout(() => broadcastTracks('yt-navigate-finish-500'), 500));
      navTimers.push(
        setTimeout(() => {
          broadcastTracks('yt-navigate-finish-1000');
          triggerSubtitle(false);
        }, 1000)
      );
      navTimers.push(setTimeout(() => broadcastTracks('yt-navigate-finish-2500'), 2500));
    });

    // 周期性轮询检测播放器就绪 (最多持续 15 秒轮询，确保慢速网络和异步字幕就绪)
    let attempts = 0;
    const interval = setInterval(() => {
      attempts++;
      attachPlayerEventListeners();
      const tracks = getCaptionTracks();
      if (tracks && tracks.length > 0) {
        broadcastTracks('polling_ready');
        if (attempts > 10) {
          clearInterval(interval);
        }
      } else if (attempts > 30) {
        clearInterval(interval);
      }
    }, 600);

    // 页面初次加载广播与字幕唤醒
    setTimeout(() => {
      attachPlayerEventListeners();
      broadcastTracks('init');
      triggerSubtitle(false);
    }, 500);
  }
});
