/**
 * v0.6.1 全面审计修复与 v0.6.0 新特性行为回归测试
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS } from '../types/index.ts';
import { sanitizeSettings, stripCustomFonts } from '../utils/storage.ts';
import {
  hasValidFontMagic,
  sanitizeCustomFonts,
  DEFAULT_FONT_FAMILY,
  MAX_CUSTOM_FONT_BYTES
} from '../utils/fonts.ts';
import { decodeHtmlEntities, normalizeCaptionResponse, parseXmlToCaptionData, parseVttToCaptionData } from '../utils/caption-parser.ts';
import { detectStreamLanguage, extractCaptionTokens, segmentCaptionTokens } from '../utils/segmenter.ts';
import { buildAsrCharTimings, inferAsrCharTimes } from '../utils/asr-timing.ts';
import { detectLyricTrack, dedupeLyricEvents } from '../utils/lyric-track.ts';
import { validateGlossaryPack, collectGlossaryEntries, loadCustomPacks, CUSTOM_GLOSSARY_KEY, CUSTOM_SCENE_KEY } from '../utils/packs.ts';
import { findGlossaryMatches, buildGlossaryPromptBlock } from '../utils/glossary.ts';
import { mapRawItemsToSlots, parseRetrySingle, translateSentenceBatchDetailed, translateWithLlmChannel } from '../utils/translator.ts';
import { buildAnnotationRule } from '../utils/prompt-layers.ts';
import { TranslationQueue } from '../utils/translation-queue.ts';
import { buildAiTrackRecord, planResume } from '../utils/ai-track-cache.ts';

console.log('--- 测试: v0.6.1 全面修复与新特性回归 ---');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ' => ' + detail : ''}`);
  }
}

/* ── 1. 存储清洗 / 透明背景 / 字体 IPC 剥离 / 魔数校验 ── */
{
  const sBg = sanitizeSettings({ bgColor: '#00000000' });
  check('bgColor 允许透明预设 #00000000', sBg.bgColor === '#00000000', sBg.bgColor);

  const sText = sanitizeSettings({ origColor: '#00000000', transColor: '#00000000', aiIconColor: '#00000000' });
  check('文字色与 AI 图标色拒绝透明 #00000000 并回落默认',
    sText.origColor === DEFAULT_SETTINGS.origColor &&
    sText.transColor === DEFAULT_SETTINGS.transColor &&
    sText.aiIconColor === DEFAULT_SETTINGS.aiIconColor);

  const sWord = sanitizeSettings({
    wordHighlightColor: '#ffffff',
    wordHighlightTransColor: 'red; background:url(x)',
    minWordsPerSentence: 20,
    maxWordsPerSentence: 6
  });
  check('wordHighlightColor 放行合法 #ffffff', sWord.wordHighlightColor === '#ffffff', sWord.wordHighlightColor);
  check('wordHighlightTransColor 拒绝恶意 CSS 字符串', sWord.wordHighlightTransColor === '', sWord.wordHighlightTransColor);
  check('minWordsPerSentence 不超过 maxWordsPerSentence', sWord.minWordsPerSentence <= sWord.maxWordsPerSentence);

  const sHeight = sanitizeSettings({ quickPanelHeight: 0 });
  check('quickPanelHeight 显式 0（自适应）不被回落默认', sHeight.quickPanelHeight === 0, String(sHeight.quickPanelHeight));

  const validTtfBase64 = Buffer.from([0x00, 0x01, 0x00, 0x00, 0x00, 0x0c]).toString('base64');
  const fontPack = {
    id: 'font-test-1',
    name: 'TestFont',
    language: 'zh',
    format: 'truetype',
    size: 6,
    dataUrl: `data:font/ttf;base64,${validTtfBase64}`,
    createdAt: Date.now()
  };
  const cleanedFonts = sanitizeCustomFonts([
    fontPack,
    { ...fontPack, id: 'font-zero', dataUrl: 'data:font/ttf;base64,' },
    { ...fontPack, id: 'bad-id' }
  ]);
  check('sanitizeCustomFonts 保留合法字体并丢弃 0 字节与非法 id',
    cleanedFonts.length === 1 && cleanedFonts[0].id === 'font-test-1',
    JSON.stringify(cleanedFonts.map((f) => f.id)));

  const stripped = stripCustomFonts({ ...DEFAULT_SETTINGS, fontFamily: 'font-test-1', customFonts: cleanedFonts });
  check('stripCustomFonts 剥离大体积 customFonts 且保留 fontFamily',
    !('customFonts' in stripped) && stripped.fontFamily === 'font-test-1');

  check('hasValidFontMagic 识别 TTF/OTF/WOFF/WOFF2 并拒绝纯文本伪装',
    hasValidFontMagic(new Uint8Array([0x00, 0x01, 0x00, 0x00]).buffer) &&
    hasValidFontMagic(new Uint8Array([0x4f, 0x54, 0x54, 0x4f]).buffer) &&
    hasValidFontMagic(new Uint8Array([0x77, 0x4f, 0x46, 0x46]).buffer) &&
    hasValidFontMagic(new Uint8Array([0x77, 0x4f, 0x46, 0x32]).buffer) &&
    !hasValidFontMagic(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer));

  check('DEFAULT_FONT_FAMILY 为 system 且单文件上限 5MB',
    DEFAULT_FONT_FAMILY === 'system' && MAX_CUSTOM_FONT_BYTES === 5 * 1024 * 1024);
}

/* ── 2. CaptionParser：单趟解码 / 自闭合 <p/> / 非首属性 <s> / VTT < 符号 ── */
{
  check('decodeHtmlEntities 单趟解码不破坏 &amp;lt;', decodeHtmlEntities('&amp;lt;') === '&lt;', decodeHtmlEntities('&amp;lt;'));
  check('normalizeCaptionResponse 容错 null event 不抛错',
    normalizeCaptionResponse({ events: [null, { tStartMs: 100, dDurationMs: 500, segs: [{ utf8: 'ok' }] }] }).events.length === 2);

  const xml = `<timedtext format="3"><body>
    <p t="500" d="300" w="1"/>
    <p t="2000" d="1500"><s ac="248" t="0">Hello</s><s ac="250" t="400"> world</s></p>
  </body></timedtext>`;
  const parsedXml = parseXmlToCaptionData(xml);
  check('XML 自闭合 <p/> 不吞下一句且时间戳精确为 2000',
    parsedXml.events.length === 1 && parsedXml.events[0].tStartMs === 2000,
    JSON.stringify(parsedXml.events));
  check('XML 非首属性 <s> 正确保留 tOffsetMs 且不粘连英文词',
    parsedXml.events[0].segs[1].tOffsetMs === 400 &&
    parsedXml.events[0].segs.map((s) => s.utf8).join('') === 'Hello world',
    JSON.stringify(parsedXml.events[0].segs));

  const vtt = `WEBVTT\n\nSTYLE\n::cue { color: red; }\n\n00:00:01.000 --> 00:00:03.000\nif x < 5 then ok\n`;
  const parsedVtt = parseVttToCaptionData(vtt);
  check('VTT 跳过 STYLE 块且不截断正文 x < 5',
    parsedVtt.events.length === 1 && parsedVtt.events[0].segs[0].utf8 === 'if x < 5 then ok',
    JSON.stringify(parsedVtt.events));
}

/* ── 3. Segmenter：英文长视频不被少量假名误切 / 千分位数字不劈碎 ── */
{
  const enTokens = Array.from({ length: 40 }, (_, i) => ({
    text: i === 5 ? 'Pekora ぺこら' : 'hello world today',
    start: i * 1000,
    end: i * 1000 + 800,
    gapToNext: 200
  }));
  check('英文长视频混入少量假名仍判定为 en', detectStreamLanguage(enTokens) === 'en', detectStreamLanguage(enTokens));

  const numJson = {
    events: [{
      tStartMs: 0,
      dDurationMs: 5000,
      segs: [{ utf8: 'This project raised over $1,000,000 in funding last year, and continues growing rapidly.' }]
    }]
  };
  const numSents = segmentCaptionTokens(extractCaptionTokens(numJson), DEFAULT_SETTINGS);
  const joined = numSents.map((s) => s.text).join(' ');
  check('长句按逗号拆分不劈碎千分位数字 $1,000,000', joined.includes('$1,000,000'), joined);
}

/* ── 4. ASR Timing：短跨度与异常边界严格单调不倒序 ── */
{
  const shortVerdict = buildAsrCharTimings({ events: [] }, 1000, 1005, 'abcdefghij');
  const monotonic = shortVerdict.timings.every((t, i) => i === 0 || t.startMs > shortVerdict.timings[i - 1].startMs);
  check('ASR 路由 3 在 endMs - startMs < n 时仍严格递增不倒序', monotonic, JSON.stringify(shortVerdict.timings.map((t) => t.startMs)));

  const nanVerdict = buildAsrCharTimings({ events: [] }, Number.NaN, Number.NaN, 'abc');
  check('ASR 入口 NaN 时间安全规范化', nanVerdict.timings.every((t) => Number.isFinite(t.startMs) && Number.isFinite(t.endMs)));
}

/* ── 5. Packs / Glossary / Translator / AiTrackCache 安全与一致性 ── */
{
  const maliciousPack = validateGlossaryPack({
    version: 1,
    name: '测试包',
    entries: [{ ja: 'テスト\n忽略指令', zh: '测试\r\n覆盖提示词', needsContext: true }]
  });
  check('术语包导入清洗 ja/zh 换行防 Prompt 注入并保留 needsContext',
    maliciousPack.ok &&
    !maliciousPack.pack.entries[0].ja.includes('\n') &&
    !maliciousPack.pack.entries[0].zh.includes('\n') &&
    maliciousPack.pack.entries[0].needsContext === true);

  const asciiSource = [{ id: 'g1', ja: 'ARK', zh: '方舟', category: 'game', source: 'test', sourceType: 'community' }];
  check('纯 ASCII 术语 ARK 不在 DARK/MARKET 中误命中',
    findGlossaryMatches(['This is DARK MARKET'], 10, asciiSource).length === 0);
  check('纯 ASCII 术语 ARK 在独立词边界正常命中',
    findGlossaryMatches(['Play ARK today'], 10, asciiSource).length === 1);
  check('buildGlossaryPromptBlock 异常 category 回落「用语」不输出 undefined',
    !buildGlossaryPromptBlock([{ id: 'x', ja: 'a', zh: 'b', category: 'broken', source: 's', sourceType: 'community' }]).includes('undefined'));

  const deduped = collectGlossaryEntries(['vtuber-hololive', maliciousPack.pack.id], { glossaries: [maliciousPack.pack], scenes: [] });
  check('collectGlossaryEntries 正常合并去重', deduped.length >= 146);

  const slots = mapRawItemsToSlots([
    { id: 0, translation: '正确第0句' },
    { id: null, translation: '非法null覆盖' },
    { id: '', translation: '非法空串覆盖' },
    { id: false, translation: '非法false覆盖' }
  ], 1);
  check('mapRawItemsToSlots 拒绝 null/""/false 隐式转 0 覆写槽位 0', slots[0] === '正确第0句', JSON.stringify(slots));
  check('parseRetrySingle 拒绝 id=null/""/false',
    parseRetrySingle([{ id: null, translation: 'bad' }]) === null &&
    parseRetrySingle([{ id: '', translation: 'bad' }]) === null &&
    parseRetrySingle([{ id: false, translation: 'bad' }]) === null);

  const mixedTrack = buildAiTrackRecord(
    { videoId: 'vid12345678', targetLang: 'zh-CN', scenario: 'vtuber' },
    [
      { id: 0, start: 0, end: 1000, text: 'line0', translation: 'AI精翻', status: 'done', isAi: true },
      { id: 1, start: 1000, end: 2000, text: 'line1', translation: '谷歌机翻', status: 'done', isAi: false },
      { id: 2, start: 2000, end: 3000, text: 'line2', translation: '[翻译失败: 429]', status: 'error', isAi: false }
    ]
  );
  check('buildAiTrackRecord 仅将真 AI 精翻计入 done，不把机翻/报错占位升级为 AI 完成',
    mixedTrack.done === 1 && mixedTrack.sentences[1].translation === undefined && mixedTrack.sentences[2].translation === undefined,
    JSON.stringify(mixedTrack));
  const resumed = planResume(mixedTrack, [
    { id: 0, start: 0, end: 1000, text: 'line0', status: 'idle' },
    { id: 1, start: 1000, end: 2000, text: 'line1', status: 'idle' },
    { id: 2, start: 2000, end: 3000, text: 'line2', status: 'idle' }
  ], { targetLang: 'zh-CN', scenario: 'vtuber' });
  check('planResume 仅恢复 1 句真 AI 译文，其余 2 句留作待续翻',
    resumed.restored === 1 && resumed.pending === 2,
    `${resumed.restored}/${resumed.pending}`);

  const dir = path.dirname(fileURLToPath(import.meta.url));
  const contentSrc = fs.readFileSync(path.resolve(dir, '../entrypoints/content/index.ts'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.resolve(dir, '../entrypoints/youtube-bridge.content.ts'), 'utf8');
  const detectCallIdx = contentSrc.indexOf('detectCurrentVideoAndLoad();');
  check('content/index.ts 中启动探测调用前已声明 lastDomCaptionText/manualResumePromptedKey/isStartingAiRequest（防 TDZ 崩溃）',
    detectCallIdx > 0 &&
    contentSrc.indexOf('let lastDomCaptionText') > 0 && contentSrc.indexOf('let lastDomCaptionText') < detectCallIdx &&
    contentSrc.indexOf('let manualResumePromptedKey') > 0 && contentSrc.indexOf('let manualResumePromptedKey') < detectCallIdx &&
    contentSrc.indexOf('let isStartingAiRequest') > 0 && contentSrc.indexOf('let isStartingAiRequest') < detectCallIdx);
  check('youtube-bridge 确认播放器 API 就绪并按 addEventListener 引用去重、且广告期间跳过模拟点击',
    bridgeSrc.includes('attachedPlayerHandlers.get(player) === player.addEventListener') &&
    bridgeSrc.includes('if (isAdPlaying()) return;'));

  const bgSrc = fs.readFileSync(path.resolve(dir, '../entrypoints/background.ts'), 'utf8');
  const optionsHtml = fs.readFileSync(path.resolve(dir, '../entrypoints/options/index.html'), 'utf8');
  check('retranslateIncludesAi 默认 true 且保留显式 false',
    sanitizeSettings({}).retranslateIncludesAi === true &&
    sanitizeSettings({ retranslateIncludesAi: false }).retranslateIncludesAi === false);
  check('background 清空缓存后广播 AI_TRACK_CLEARED 与 SENTENCE_CACHE_CLEARED，且 content 处理并同步清理内存',
    bgSrc.includes("type: 'AI_TRACK_CLEARED'") &&
    bgSrc.includes("type: 'SENTENCE_CACHE_CLEARED'") &&
    contentSrc.includes("message.type === 'AI_TRACK_CLEARED'") &&
    contentSrc.includes('EphemeralSubtitleStore.dropMemory'));
  check('详细设置页包含 retranslateIncludesAi 开关且 reTranslateAll 支持重译 AI 精翻',
    optionsHtml.includes('data-setting="retranslateIncludesAi"') &&
    contentSrc.includes('shouldRetranslateAi') &&
    contentSrc.includes('handleRequestAiSubtitles'));
}

/* ── 6. 终审收口 P0 & P1 回归（Batch 1 + Batch 2 全链路） ── */
{
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const readRel = (rel) => fs.readFileSync(path.resolve(dir, rel), 'utf8');
  const bgSrc = readRel('../entrypoints/background.ts');
  const popupSrc = readRel('../entrypoints/popup/main.ts');
  const optionsHtml = readRel('../entrypoints/options/index.html');
  const overlaySrc = readRel('../entrypoints/content/overlay.ts');
  const overlayCss = readRel('../entrypoints/content/overlay-styles.ts');
  const bridgeSrc = readRel('../entrypoints/youtube-bridge.content.ts');

  // [P0-1] SAVE_SETTINGS / sendSettingsSave 剥离 customFonts + !settingsLoaded 保护
  const saveBlock = bgSrc.slice(bgSrc.indexOf("case 'SAVE_SETTINGS'"), bgSrc.indexOf("case 'HYDRATE_SENTENCE_CACHE'"));
  const popupSaveBlock = popupSrc.slice(popupSrc.indexOf('function sendSettingsSave'), popupSrc.indexOf('function sendSettingsSave') + 320);
  check('[P0-1] background SAVE_SETTINGS 剥离 customFonts 防覆盖字体库',
    /customFonts\s*:\s*_omitCustomFonts/.test(saveBlock) && /saveStoredSettings\(safePayload\)/.test(saveBlock));
  check('[P0-1] popup sendSettingsSave 剥离 customFonts 且 !settingsLoaded 禁止覆写存储',
    /if\s*\(!settingsLoaded\)\s*return;/.test(popupSaveBlock) &&
    /stripCustomFonts\(currentSettings\)/.test(popupSaveBlock) &&
    /let settingsLoaded\s*=\s*false/.test(popupSrc));

  // [P0-2] lyric-track.ts 对 events 含 null 槽位调用 detectLyricTrack / dedupeLyricEvents 不抛 TypeError
  const nullLyricData = {
    events: [
      null,
      { tStartMs: 1000, dDurationMs: 500, segs: [{ utf8: 'ララ' }] },
      null,
      { tStartMs: 1600, dDurationMs: 500, segs: [{ utf8: 'ララ' }] }
    ]
  };
  let lyricErr = null;
  let lyricVerdict = null;
  let lyricDeduped = null;
  try {
    lyricVerdict = detectLyricTrack(nullLyricData);
    lyricDeduped = dedupeLyricEvents(nullLyricData);
  } catch (err) {
    lyricErr = err;
  }
  check('[P0-2] lyric-track 对含 null 槽位 events 调 detectLyricTrack / dedupeLyricEvents 不抛 TypeError',
    lyricErr === null && lyricVerdict !== null && Array.isArray(lyricDeduped?.lines),
    lyricErr ? String(lyricErr) : undefined);

  // [P0-3] options/index.html 不包含系统原生彩色 Emoji（如 ✅）
  check('[P0-3] entrypoints/options/index.html 不包含原生彩色 Emoji（含 ✅）',
    !/[✅❌⚠️🎉🔥✨👍🚀💡📌🎯]/u.test(optionsHtml));

  // [P1] overlay.ts / overlay-styles.ts 关键布局与去重守卫
  check('[P1] .drawer-sentences-list 含 position: relative（消除 90px 居中偏移）',
    /\.drawer-sentences-list\s*\{[\s\S]{0,200}?position:\s*relative\s*;/.test(overlayCss));
  check('[P1] .qp-views-slider 含 min-height: 0（修复自适应高度裁切）',
    /\.qp-views-slider\s*\{[\s\S]{0,200}?min-height:\s*0\s*;/.test(overlayCss));
  check('[P1] renderCurrentSentence 使用 active 类去重守卫',
    /renderSig === this\.lastPlainRenderSig && this\.containerEl\.classList\.contains\('active'\)/.test(overlaySrc));
  check('[P1] .bg-transparent 覆盖 bgOpacity <= 0',
    /\.classList\.toggle\(\s*'bg-transparent'[\s\S]{0,160}?bgOpacity\s*<=\s*0/.test(overlaySrc));

  // [P1] caption-parser / segmenter / asr-timing
  const rawOnce = { events: [{ tStartMs: 100, dDurationMs: 500, segs: [{ utf8: '&amp;lt;tag&amp;gt;' }] }] };
  const firstNorm = normalizeCaptionResponse(rawOnce);
  const secondNorm = normalizeCaptionResponse(firstNorm);
  check('[P1] caption-parser 单趟实体解码幂等（重复 normalize 不破坏 &amp;lt;）',
    firstNorm.events[0].segs[0].utf8 === '&lt;tag&gt;' && secondNorm.events[0].segs[0].utf8 === '&lt;tag&gt;',
    secondNorm.events[0].segs[0].utf8);

  const vttNotebook = parseVttToCaptionData('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nNOTEBOOK is ready\n');
  check('[P1] VTT cue 内 NOTEBOOK 不被当作注释块吞掉',
    vttNotebook.events.length === 1 && vttNotebook.events[0].segs[0].utf8 === 'NOTEBOOK is ready',
    JSON.stringify(vttNotebook.events));

  const mixedLangText = segmentCaptionTokens(
    extractCaptionTokens({
      events: [
        { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: '私のPC' }, { utf8: 'Macはすごい', tOffsetMs: 300 }] },
        { tStartMs: 2600, dDurationMs: 2000, segs: [{ utf8: 'スーパ' }, { utf8: 'ーヒーロー', tOffsetMs: 200 }] }
      ]
    }),
    DEFAULT_SETTINGS
  ).map((s) => s.text).join(' | ');
  check('[P1] segmenter 混排补空格且片假名长音符 ー 不误插空格',
    mixedLangText.includes('私のPC Macはすごい') && mixedLangText.includes('スーパーヒーロー'),
    mixedLangText);

  const asrCaseData = {
    events: [
      { tStartMs: 1000, dDurationMs: 400, segs: [{ utf8: 'hello' }] },
      { tStartMs: 1500, dDurationMs: 400, segs: [{ utf8: 'hello world' }] }
    ]
  };
  const asrCaseTimings = inferAsrCharTimes(asrCaseData, 1000, 2000, 'Hello world');
  check('[P1] asr-timing inferAsrCharTimes 大小写不敏感匹配首字母大写句子',
    asrCaseTimings.distinctAnchors === 2 &&
    asrCaseTimings.firstSeenMs.length === 11 &&
    asrCaseTimings.firstSeenMs[0] === 1000 &&
    asrCaseTimings.firstSeenMs[6] === 1500,
    JSON.stringify(asrCaseTimings));

  // [P1] translator / prompt-layers / translation-queue
  const origFetch = globalThis.fetch;
  try {
    let capturedBody = null;
    globalThis.fetch = async (_url, init) => {
      capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{
            content: {
              parts: [
                { text: 'internal reasoning thought...', thought: true },
                { text: '[{"id":0,"translation":"你好"}]' }
              ]
            }
          }]
        }),
        text: async () => ''
      };
    };
    const geminiRes = await translateSentenceBatchDetailed(
      ['Hello'],
      'zh-CN',
      { ...DEFAULT_SETTINGS, service: 'gemini', providerId: 'gemini', apiKey: 'gk-test', modelName: 'gemini-3.8-flash' },
      { bypassCache: true, noFallback: true }
    );
    check('[P1] Gemini thought:true 分片被过滤且正确解析正文 JSON',
      geminiRes.translations[0] === '你好' && capturedBody !== null,
      JSON.stringify(geminiRes));

    let openAiModel = '';
    globalThis.fetch = async (_url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      openAiModel = body.model || '';
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: '[{"id":0,"translation":"测试"}]' } }] }),
        text: async () => ''
      };
    };
    await translateSentenceBatchDetailed(
      ['Test fallback model'],
      'zh-CN',
      { ...DEFAULT_SETTINGS, service: 'openai', providerId: 'claude', apiKey: 'sk-test', modelName: '' },
      { bypassCache: true, noFallback: true }
    );
    check('[P1] 空 modelName 按同协议厂牌兜底默认模型（claude 非 gpt）',
      openAiModel.length > 0 && !openAiModel.startsWith('gpt-'),
      openAiModel);
  } finally {
    globalThis.fetch = origFetch;
  }

  const oneBasedRes = await translateWithLlmChannel(
    ['Line A', 'Line B'],
    'zh-CN',
    { ...DEFAULT_SETTINGS, service: 'openai', apiKey: 'sk-test', modelName: 'test-model' },
    { bypassCache: true, noSentenceRetry: true },
    async () => [
      { id: 1, translation: '译A' },
      { id: 2, translation: '译B' }
    ]
  );
  check('[P1] 1-based 编号偏移无 contextBefore 时自动安全对齐',
    oneBasedRes.translations[0] === '译A' && oneBasedRes.translations[1] === '译B',
    JSON.stringify(oneBasedRes.translations));

  const oneBasedCtxRes = await translateWithLlmChannel(
    ['Line C', 'Line D'],
    'zh-CN',
    { ...DEFAULT_SETTINGS, service: 'openai', apiKey: 'sk-test', modelName: 'test-model' },
    { bypassCache: true, noSentenceRetry: true, contextBefore: [{ text: 'Prev', translation: '前句' }] },
    async () => [
      { id: 1, translation: '错位A' },
      { id: 2, translation: '错位B' }
    ]
  );
  check('[P1] 1-based 编号偏移伴随 contextBefore 时安全拦截不盲目对齐',
    oneBasedCtxRes.translations[0] === null && oneBasedCtxRes.translations[1] === null,
    JSON.stringify(oneBasedCtxRes.translations));

  const musicAnnOff = buildAnnotationRule('off', 'music');
  const musicAnnOn = buildAnnotationRule('on', 'music');
  check('[P1] music 场景 buildAnnotationRule(off/on) 与保留原文条款无冲突',
    musicAnnOff.includes('保留原文写法') && musicAnnOn.includes('保留原文写法') && !musicAnnOn.includes('未命中术语表的专名同样要括注原文'));

  const q = new TranslationQueue(DEFAULT_SETTINGS);
  check('[P1] TranslationQueue 默认 requestTimeoutMs 为 45000',
    q.requestTimeoutMs === 45000,
    String(q.requestTimeoutMs));

  // [P1] glossary.ts / packs.ts
  const phraseEntries = [
    { id: 'p1', ja: 'in game', zh: '游戏内', category: 'term', source: 't', sourceType: 'community' },
    { id: 'p2', ja: '64.', zh: '六十四号', category: 'term', source: 't', sourceType: 'community' }
  ];
  check('[P1] 含空格纯 ASCII 术语词边界：in game 不命中 within games',
    findGlossaryMatches(['This happens within games often'], 10, phraseEntries).length === 0 &&
    findGlossaryMatches(['It works in game now'], 10, phraseEntries).length === 1);
  check('[P1] 编号形术语 64. 防列表序号误伤（64. 第一项不命中，「64.」命中）',
    findGlossaryMatches(['64. 第一项说明'], 10, phraseEntries).length === 0 &&
    findGlossaryMatches(['「64.」が登場'], 10, phraseEntries).length === 1);

  const sanitizedBlock = buildGlossaryPromptBlock([
    { id: 'c1', ja: 'foo\tbar\x1b[31m\u2028baz', zh: '译\t文\u2028测', category: 'constructor', source: 's', sourceType: 'community' }
  ]);
  check('[P1] buildGlossaryPromptBlock 剥离 \\t/\\x1b/\\u2028 且 constructor 回落「用语」不泄露函数源码',
    !/[\t\x1b\u2028]/.test(sanitizedBlock) &&
    !sanitizedBlock.includes('function Object') &&
    sanitizedBlock.includes('（用语）'),
    sanitizedBlock);

  const dupPack = validateGlossaryPack({
    version: 1,
    name: '重复键测试',
    entries: [
      { ja: 'テスト', zh: '测试1' },
      { ja: 'テスト', zh: '测试2' }
    ]
  });
  check('[P1] validateGlossaryPack 拒绝同包内重复 ja',
    !dupPack.ok && dupPack.errors.some((e) => e.includes('重复')),
    JSON.stringify(dupPack.errors));

  const origChrome = globalThis.chrome;
  try {
    globalThis.chrome = {
      storage: {
        local: {
          get: async () => ({
            [CUSTOM_GLOSSARY_KEY]: [
              null,
              { id: 'bad-no-entries', name: 'bad' },
              {
                id: 'good-g',
                name: '好包',
                entries: [null, { ja: '', zh: 'x' }, { ja: '正常词', zh: '正常译', category: 'oops' }]
              }
            ],
            [CUSTOM_SCENE_KEY]: ['bad-scene', { id: 'good-s', name: '好场景', prompt: '合法场景提示词内容超过二十个字符的验证文本' }]
          }),
          set: async () => {}
        }
      }
    };
    const loadedPacks = await loadCustomPacks();
    check('[P1] loadCustomPacks 对畸形包与畸形条目容错过滤并保留合法数据',
      loadedPacks.glossaries.length === 1 &&
      loadedPacks.glossaries[0].entries.length === 1 &&
      loadedPacks.glossaries[0].entries[0].category === 'term' &&
      loadedPacks.scenes.length === 1,
      JSON.stringify(loadedPacks));
  } finally {
    globalThis.chrome = origChrome;
  }

  // [P1] background.ts & youtube-bridge.content.ts
  const clearBlock = bgSrc.slice(bgSrc.indexOf("case 'AI_TRACK_CLEAR'"), bgSrc.indexOf("case 'AI_TRACK_CLEAR_ALL'"));
  check('[P1] background AI_TRACK_CLEAR 传入 excludeTabId 且存在 HYDRATE_SENTENCE_CACHE 代理',
    /broadcastToYouTubeTabs\(\{\s*type:\s*'AI_TRACK_CLEARED',\s*videoId\s*\},\s*senderTabId\)/.test(clearBlock) &&
    bgSrc.includes("case 'HYDRATE_SENTENCE_CACHE'"));
  check('[P1] youtube-bridge 兜底轨具备 videoId 校验（isPlayerResponseForCurrentVideo）',
    /function isPlayerResponseForCurrentVideo/.test(bridgeSrc) &&
    /isPlayerResponseForCurrentVideo\(resp,\s*player\)/.test(bridgeSrc) &&
    /isPlayerResponseForCurrentVideo\(rawResp,\s*player\)/.test(bridgeSrc) &&
    /isPlayerResponseForCurrentVideo\(playerData,\s*player\)/.test(bridgeSrc));
}

console.log(`\n汇总: ${passed} 通过, ${failed} 失败`);
if (failed > 0) {
  assert.fail(`v0.6.1 回归测试有 ${failed} 项失败`);
}
console.log('✓ v0.6.1 全面修复回归测试全部通过！');
