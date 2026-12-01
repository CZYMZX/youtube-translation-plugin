# 更新日志 (CHANGELOG)

本项目遵循语义化版本规范。

> 版本号曾于 2026-11-06 整体去 1：`1.x.y → 0.x.y`（`1.2.9→0.2.9`、`1.3.0→0.3.0`、`1.4.0→0.4.0`）。
> 历史条目已按同一规则改写；`1.1.0` 以下的旧条目按 `1.0.x → 0.0.x` 处理。
> 未发布 `0.3.1`，也没有 `0.3.0` 的独立快照（其内容已并入 `0.4.0`）。

---

## [0.6.3] - 2026-12-01 (全仓零毛玻璃 YouTube 原生 UI 重构与日译中轻量优化)

### 界面与合成净化（VSR / HDR 非全屏修复）
- **全仓零毛玻璃改造**：彻底移除 `overlay-styles.ts`、`entrypoints/popup/style.css` 与 `entrypoints/options/style.css` 中全部 14 处 `backdrop-filter` 及所有 `will-change` 声明，消除非全屏点击浮窗导致的 VSR 失活与 HDR 色调发灰/阴影叠加问题。
- **YouTube 原生暗色视觉体系**：播放器内嵌浮窗、Popup 面板与 Options 设置页统一采用 YouTube 原生暗色菜单令牌（`rgba(28, 28, 28, 0.9)`、`#0f0f0f` / `#212121` / `#181818`、`12px`/`8px`/`6px`/`999px` 圆角及 `YouTube Noto` / `Roboto` 字体栈），去除厚重阴影、`inset` 高光、`scale()` 缩放与 `200%` 滑块平移动效。
- **回归守卫加固**：升级 `test/test-vsr-styles.js`、`test/test-popup-ui.js` 与 `test/test-options-ui.js`，严格锁死三处样式文件零 `backdrop-filter` 与浮窗零 `will-change`。

### 日译中轻量优化（零运行时依赖）
- **日文断句边界细化（`utils/segmenter.ts`）**：扩展独立多字符句首豁免表并引入 `classifyJapaneseContinuation()` 与 `canReleaseSinglePrefixBoundary()`，减少长句误粘连与伪碎片切分。
- **退化检测与本地无密钥支持（`utils/translator.ts`）**：新增 `detectTranslationDegeneration()`，触发异常重复/退化时自动使用 `temperatureOverride: 0.15` 单句重试并提供 `uncacheableIdx` 降级保护；新增 `isLoopbackBaseUrl()` 支持 `localhost` / `127.0.0.1` / `::1` 免 API Key 本地 OpenAI 兼容端点。
- **场景边界分批与前序上下文（`utils/ai-track-cache.ts`、`entrypoints/content/index.ts`）**：全量翻译分批引入 `sceneGapMs: 4000` 场景断层切分，并通过 `collectBatchContextBefore()`（`maxContextGapMs = 8000`）注入跨批连贯前文提示。
- **回归测试扩容**：`test/test-v061-fixes.js` 新增 20 项回归检查（共 78 项），全仓单元测试总计 1684 项打印通过（约 1772 项底层断言）。

---

## [0.6.2] - 2026-11-30 (全仓体检修复、无障碍加固与工程治理收口)

> 本版汇总 `v0.6.1` 发布后的两项热修（`3b9ec8b`、`1272877`）以及基于 Swarm 7+1 编队全仓体检的全部修复与规范收口；全量 16 个测试套件（1664 打印项）、VSR 零滤镜红线与 Edge/Chrome 零告警双端构建均已通过。

### 修复 · P0 严重隐患与红线

- **Popup 保存静默清空自定义字体库**：`entrypoints/background.ts` 的 `SAVE_SETTINGS` 处理与 `entrypoints/popup/main.ts` 的 `sendSettingsSave()` 均剥离 `customFonts`，并增加 `settingsLoaded` 锁防止读取配置失败时拿 `DEFAULT_SETTINGS` 覆写存储，杜绝最高 20MB 本地自定义字体丢失。
- **歌词轨 `null` event 崩溃防护**：`utils/lyric-track.ts` 在 `eventRawText`、`detectLyricTrack`、`dedupeLyricEvents`、`getColorEventsIndex` 补齐 `if (!ev) continue` 与 `ev?.segs` 判空，避免畸形字幕帧抛 `TypeError` 中断渲染主链。
- **Options 规范表消除原生彩色 Emoji**：`entrypoints/options/index.html`、`entrypoints/options/main.ts` 模板与 `docs/PACK-UPLOAD-SPEC.md` 统一将 `✅` 改为 `必填`，遵循全仓 IconPark 单色 SVG 图标规范。

### 修复 · 后台、缓存与 SPA 桥接

- **播放期抽屉 5 秒自动归位与清缓存闭环**：合入播放期防 `timeupdate` 打断平滑归位（`3b9ec8b`）及设置页清空缓存同步清理页内 AI 精翻 + 浮窗重译 AI 精翻开关（`1272877`）。
- **浮窗重译 AI 精翻防自广播中止**：`background.ts` 中 `broadcastToYouTubeTabs` 支持 `excludeTabId`，`AI_TRACK_CLEAR` 排除发起标签页，防止 `AI_TRACK_CLEARED` 异步回传掐断本页刚启动的 AI 重译任务。
- **SPA 切视频静态轨防串台**：`youtube-bridge.content.ts` 兜底轨途径 4~6 校验 `videoDetails.videoId`，`content/index.ts` 过滤 `v=` 不一致轨道且 `CAPTION_TRACKS_FOUND` 优先采信 URL 视频 ID；同步补全异步边界 `videoSessionId`/`aiRunToken`/`aiStartToken` 复检与歌词轨强制队列重置。
- **跨源句级缓存水合闭环**：后台新增 `HYDRATE_SENTENCE_CACHE` 代理，`content/index.ts` 的 `hydrateSentencesFromCache()` 改走扩展源 IDB 查询并传入完整 `scenarioTag` 与 `glossaryTag`。

### 修复 · 浮层、Popup 与 Options UI

- **浮层交互与布局**：`overlay-styles.ts` 为 `.drawer-sentences-list` 补充 `position: relative` 修复剧本抽屉当前句居中约 90px 向上偏移；为 `.qp-views-slider` 补充 `min-height: 0; flex: 1 1 auto` 修复 `quickPanelHeight === 0` 自适应高度裁剪；`overlay.ts` 修正普通字幕 `.active` 去重守卫、`bgOpacity <= 0` 启用 `.bg-transparent` 三层文字阴影保护、`destroy()` 定时器清理及 `ControlBarButtonManager` 去重防重入。
- **Popup & Options 体验与无障碍**：修复 Options 厂牌输入 Key/Base URL 320ms 保存回声重置 `<details>` 与密码明文态；`#custom-model-dialog` 内置 `.field-error` 消除 Top Layer 遮挡；统一 `maxDurationMs` 滑块下限至 `3000`；8 处裸 `sendMessage` 迁至 `safeSendMessage` 且 `fetchModels`/测速剥离 `customFonts`；补全 Popup 380px 窄屏省略截断、预览字体同步、测试连接切厂牌防串台、术语空条目清理与全套键盘/ARIA 无障碍。

### 修复 · 解析、断句、翻译引擎与术语安全

- **解析与断句链路**：`caption-parser.ts` 使用 `WeakSet` 幂等单趟解码并限制 VTT 仅在 cue 外部跳过 `NOTE/STYLE/REGION`；`segmenter.ts` 日语规则 6/7 补齐 `!wordSplitGuard`、`shouldInsertSpace` 改拼接边界判定并纳入长音符 `ー`（`\u30fc`）、向前合并取 `Math.max`；`asr-timing.ts` `collectOffsetWords` 改二分前缀最大索引、`inferAsrCharTimes` 兼容大小写；`lyric-track.ts` 实现缺失锚点插值并消除零跨度切片。
- **翻译与术语安全**：`translator.ts` 过滤 Gemini `thought: true` 思考分片、空 `modelName` 按同协议厂牌默认模型兜底、支持 1-based 编号偏移安全对齐、`apiKey.trim()`、`validateApiBaseUrl` 剥离 query/hash 及兼容孤立 `</think>`；`prompt-layers.ts` 消解 `music` 场景互斥；`translation-queue.ts` 默认超时对齐 `45000ms`；`glossary.ts` 与 `packs.ts` 补齐含空格 ASCII 词边界与 `64.` 序号防误伤、全控制字符清洗、`Object.hasOwn` 防原型泄露、同包重复 `ja` 拒收与 `loadCustomPacks` 容错。

### 工程治理与构建基建

- **唯一真相源与 Swarm 宪章**：补齐 MIT `LICENSE`、仓内 `AGENTS.md`、重写 `.gemini/rules.md`（消除历史 `backdrop-filter` 冲突，明确 VSR 零滤镜红线）并沉淀 `docs/SWARM-ROUTING.md`（7+1 分组宪章）。
- **构建与测试**：`wxt.config.ts` 启用 `imports: false` 清零 5 条重复自动导入 WARN；`test/test-v061-fixes.js` 扩充至 58 项回归用例，全仓 16 个测试套件合计 1664 打印项。

---

## [0.6.1] - 2026-11-20 (全面代码审计与高危缺陷修复)

> 本版为全仓全面审计修复与安全加固正式发布版本；版本号同步点已升至 `0.6.1`，全量 16 个测试套件（1636 打印项）与 Edge 真机实测均已通过。

### 修复 · 存储、缓存与跨进程通信

- **AI 精翻缓存跨源打通**：`yt_sub_ai_tracks` 读写与清理统一收口到 Background Service Worker 代理（扩展源 IndexedDB），解决内容脚本（`youtube.com`）与高级设置页（`chrome-extension://`）同源隔离导致设置页统计恒为 0、清空与 TTL 清理失效的问题。
- **句子缓存清空彻底生效**：`clearSentenceCache()` 改走 Background `CLEAR_SENTENCE_CACHE` 消息 + `store.clear()` 并同步清理一级 LRU 内存缓存；移除 `translator.ts` 重复无上限 `translationCache`；为 IDB 连接注册 `onversionchange` / `onclose` 杜绝 `onblocked` 阻塞。
- **IPC 剥离大体积自定义字体**：`TRANSLATE_BATCH`、`GET_SETTINGS` 与 `SETTINGS_UPDATED` 广播通过 `stripCustomFonts()` 剥离 `customFonts`（最高 ~27MB base64），内容脚本改由 `storage.onChanged` 按需读取本地字体。
- **存储降级与清洗加固**：`storage.sync` 写失败退回 `local` 时按 `_updatedAt` 取较新一份避免改动静默回滚；`#00000000` 透明预设仅对 `bgColor` 放行；补齐 `wordHighlightColor` / `wordHighlightTransColor` 清洗与 `minWordsPerSentence <= maxWordsPerSentence` 约束。

### 修复 · 翻译引擎、队列与安全

- **端点校验与防跨厂牌 Key 泄漏**：`callOpenAiRaw` / `fetchAvailableModels` 缺 `apiBaseUrl` 时优先查对应厂牌 `defaultBaseUrl`（杜绝将 Claude/Qwen/Kimi/Zhipu Key 误发给 OpenAI），并严格校验端点协议仅允许 `https:` 或本机 `localhost/127.0.0.1`；Gemini 改用 `x-goog-api-key` 请求头传 Key 并校验编码模型名。
- **批量解析与对齐防错位**：`mapRawItemsToSlots` / `parseRetrySingle` 拒绝 `null`/`""`/`false` 隐式转 `0` 覆写第 0 句；检测续翻 `contextBefore` 顺延越界编号；`parseModelJsonArray` 剥离 `<think>` 块并改用括号配平扫描。
- **降级缓存隔离与失败态透传**：Google 免费机翻兜底不再写入付费主模型 30 天持久化缓存；`ai-track-cache` 仅将 `isAi && status==='done'` 计为完成；`TRANSLATE_BATCH` 透传 `failed[]`，队列不再将 `[翻译失败: ...]` 标成 `done`；`TranslationQueue` 切视频立即释放并发槽与旧 timer。
- **术语包 / 场景包安全与精度**：前后端补齐 1MB 文件上限校验，清洗 `ja`/`zh` 换行与控制字符防 System Prompt 注入，纯 ASCII 术语增加词边界检查防 `ARK`/`TNT` 子串误命中。

### 修复 · 内容脚本、浮层、解析与断句

- **手动续翻与逐词高亮修复**：修复 `aiResumeMode === 'manual'` 下点击「AI 深度精翻」陷入 `prompt_resume` 死循环的问题；修复浮层快捷面板改样式覆盖 `.k-char` span 不重置 `karaokeBuiltKey` 及 `updateSettings` 误拆 ASR 逐词高亮的 Bug；修正抽屉译文类名 `.item-translated` → `.item-translation` 及过滤态反复全量重建 DOM。
- **SPA 切视频与桥接去重**：引入 `videoSessionId` 拦截过期异步字幕/缓存/DOM 回调，前置声明 `lastDomCaptionText` / `manualResumePromptedKey` / `isStartingAiRequest` 消除启动期 TDZ 崩溃；`youtube-bridge` 按 `addEventListener` 引用与播放器 API 就绪态去重原生监听且广告期跳过模拟点击；`ControlBarButtonManager` 补全 `destroy()` 监听解绑并移除残留 `filter` 过渡；`background.ts` 改用 `URL.searchParams.delete('fmt')` 修复首参数回退 URL 破坏。
- **解析、断句、ASR 与歌词轨**：修复 `asr-timing` 路由 2/3 收口倒序、路由 1 假命中与长视频 O(N²)（新增 `WeakMap` 预索引与 DP 上限）；修复 `segmenter` 语种自动检测过低阈值、日语疑问排除死代码、千分位数字劈碎与去重叠负时长；修复 `caption-parser` 自闭合 `<p/>` 吞句、非首属性 `<s>` 丢偏移、`<s>` 词粘连与实体多重解码；修复 `lyric-track` 去重叠回写 `line.endMs` 与 O(L×E) 扫描。

### 修复 · Popup / Options UI 与测试脚本

- 对齐 Popup 与 Options 滑块范围并保留全部 Options 字段，允许停用/删除最后一个术语库；补齐 Popup `--text-sub` / `.color-preset-dot.active` 与 `.popup-container` 切 Tab 滚动复位。
- 修复 Options「恢复默认」防抖回写竞态与静默清空本地字体、新增 `pagehide` flush、字体上传 0 字节/魔数预检与立即落盘、允许手选纯白 `#ffffff` 逐词高亮色、修复降级拖拽 `pointercancel`、新增术语取消残空行与属性选择器转义。
- 修复 `scripts/doc-sync-check.js` / `doc-brief.js` 中文路径解码与命令拼写；新增 `test/test-v061-fixes.js` 回归测试。

---

## [0.6.0] - 2026-11-11 (字幕字体 · 透明背景 · 浮层重构)

> 本版聚焦「字幕观感可控」与「快速面板落地」。版本号同步点（`package.json` /
> `package-lock.json` / `wxt.config.ts` / 三处入口 banner / popup 页脚 / options 页眉）
> 均为 `0.6.0`。

### 新增 · 字幕字体选择与字体库

- 详细设置新增「字幕字体」区块，**按语言分组**（中文 / 日文 / 英文 / 韩文 / 其它），
  切换语言只显示该语言的字体，互不混排。
- 内置常用字体全部走**系统字体栈**（零打包）：中文（系统默认 / 微软雅黑 / 思源黑体 /
  苹方 / 宋体 / 楷体）、日文（Noto Sans JP / 明朝 / メイリオ）、英文（Inter / Roboto /
  Arial / Georgia / Times）、韩文（Noto Sans KR）。字体名用自身字体渲染，所见即所得。
- **支持上传字体**（`.ttf/.otf/.woff/.woff2`，多选），上传时指定语言归属，卡片只出现在
  对应语言页。单文件 ≤ 5MB、累计 ≤ 20MB、最多 24 条；超限逐条提示，不静默失败。
  自定义字体存 `chrome.storage.local`（新增 `unlimitedStorage` 权限），**不进 sync**。
- 字幕应用走 `FontFace` 注册（按 id 去重 + 进行中 Promise 复用），只作用于
  `.original-text` / `.translated-text`，不污染卡片与按钮；注册失败回退系统字体并 `warn`。

### 新增 · 透明背景

- 字幕背景支持「完全透明」（`#00000000`）这一合法预设，三处设置（浮层色块 /
  扩展弹窗棋盘格 / 详细设置「字幕背景透明」开关）**统一口径、双向同步**。
- 透明时自动摘掉卡片的柔和外扩阴影（`0 16px 38px rgba(0,0,0,.55)`）与 1px 描边 ——
  底色透明后那层阴影会变成一圈悬空的黑色雾影。
- 透明时**为字幕文字启用三层叠加阴影**（近距描边 + 中距扩散 + 远距柔散），
  保证在亮色、花色、深色画面上均清晰可读。只用 `text-shadow`，不引入滤镜。

### 重构 · 快速面板

- 移除「目标语言」「翻译场景」两个折叠项，改为**一行只读指示**：
  `已就绪（简体中文 · 音乐视频 · 59 句）`（语言 · 场景 · 句数）。
- 面板高度**可配置**（设置页滑块 0–900px，0 = 自适应，默认 429px），并暴露
  `--qp-height` CSS 变量兜底。
- 修复折叠态出现多余滚动条：旧 `max-height` 把 `bottom:58px` 重复扣减一次，
  1366×768 下上限比内容少 19px。
- 修复全屏/剧场模式下整体位置偏移：定位从 `top` 改回 `bottom: 58px` 贴底，
  三种状态（普通 / 全屏 / 剧场）下距控制栏与右边缘完全一致。
- 次级页（字幕外观）与主面板**同高**，切换不再跳高；展开手风琴时**触发项本身不动**、
  内容向下展开（修 `.qp-view` 子项被 flex 压扁导致的 2px 上移）。

### 变更 · 图标与控制栏

- 全新品牌图标（双气泡无限符号），工具栏 16/32/48/128 按墨迹包围盒重新采样。
- 控制栏按钮去掉磨砂玻璃卡片，只保留白色图标（透明背景、无描边、无发光）。

---



## [0.5.1] - 2026-11-11 (逐词高亮成型 · 真机报错治理)

> 本次提交**首次把 `0.5.0` 的全部内容入库**（`0.5.0` 此前从未单独提交/发版），并叠加本轮的
> 逐词高亮收尾与报错治理；两者合起来构成 `0.5.1`。`0.5.0` 段落的既有条目不再重复。
> 版本号同步点（`package.json` / `package-lock.json` / `wxt.config.ts` / 三处入口 banner /
> popup 页脚 / options 页眉）均为 `0.5.1`。

### 修复 · 真机报错治理（Edge 157 实测，三个场景）

- **无字幕视频的 `youtubei` 403 风暴**：`Fetch youtubei captions failed: Error: HTTP 403`
  从 **14 次降到 0 次**，扩展侧 `console.error` 从 14 降到 **0**。
  - `background.ts`：`throw` 前先读响应体（实测是边缘 `Sorry...` HTML 页，不是业务 JSON），
    4xx 降为 `console.debug`、5xx/网络异常仍 `error`；**WEB 策略提到第一顺位、ANDROID 降为
    最后手段**，每条策略独立 `try/catch`（旧代码 ANDROID 一 throw 连 WEB 都不试）；
    `apiKey` 为空直接 `skipped:true` **不发请求**（旧代码这时会发无 key 的必败请求）。
  - `content/index.ts`：per-videoId 负缓存（`noTracksConfirmed` / `youtubeiBlockedAt`，
    5 分钟过期、**按 vid 隔离、切视频不清**）+ 请求单飞；`CAPTION_TRACKS_FOUND` 里
    `tracks: []` 当作「MAIN world 已确认无轨」的负信号（仅当播放器自报 `video_id` 与地址栏
    一致才认，避免广告/切页误判）。
- **模拟点击原生字幕按钮刷屏**：无轨视频上从 **22 次/16s 降到 0 次**。
  `youtube-bridge.content.ts` 点击前先判有无轨、节流 `1500ms`、单视频上限 `3` 次；
  `content/index.ts` 的 `REQUEST_TRACKS` 限频 `1000ms`，`handleCaptionTracks` 记
  `emptyTrackUrlAt`（同 baseUrl 8s 内跳过，仅零拷贝 8s 未到才允许下一轮）。
- **扩展重载后 `Extension context invalidated` 刷屏**：重载后 10s 内未捕获异常从
  **34 条降到 0**（旧行为每 300ms 一条，直到用户刷新页面）。
  - 新增 `utils/runtime-safe.ts`：`isExtensionAlive()` + `safeSendMessage()`，
    **永不同步抛错、总是消费 `lastError`**（顺带消掉 `Unchecked runtime.lastError`）。
  - 替换 8 处裸 `sendMessage`（`translation-queue.ts` 的 `dispatchBatch`、
    content 的设置保存 / 拉轨 / 抓字幕 / 候选轨 / 单句重试 / AI 全篇 / 直播翻译）。
  - 上下文失效时：清 5 个定时器与 2 个观察器、**主动释放 A1 的请求单飞锁**（否则等于
    永久封死该视频）、作废在途 AI 全篇循环；复用 `showToast` 提示**一次**「插件已更新，
    请刷新页面」；**不自动 reload**（不打断用户正在看的内容）。

### 变更 · 逐词高亮与原文观感

- **逐词推进改为官方词级**：同一词的字符共享 `startMs`，**整词一起亮**（与 YouTube 一致），
  不再按字符逐字跳。10,575 帧比对零偏差、365 个多字符词零拆帧。
- **未播放的词灰色半透明**：`rgba(255,255,255,0.35)`，用**颜色 alpha** 而非 `opacity`
  （`opacity` 会把当前词的光晕一起压淡）。
- **原文未高亮状态降透明度**：`--k-pend` 由纯白改为 `rgba(255,255,255,0.5)`。
  此前未高亮与已高亮的**计算色完全相同（对比度 1.00:1）**，看不出唱到哪；改后 **3.45:1**。
  0.5 是唯一在亮画面最坏情况下「未高亮 vs 背景 ≥3:1」与「已高亮 vs 未高亮 ≥2:1」
  两头都过的取值（0.35 不可读、0.55 分不清）。
  - 已知边界：饱和笔色行（如 `#fe3480`）上两者亮度不可兼得（数学上不可解），
    但色差 ΔE76≈77，肉眼可辨；不影响白/近白原文的常见场景。
- **逐词高亮色默认跟随用户配色**：原文侧跟随 `origColor`、译文侧跟随 `transColor`；
  新增两个设置项 `wordHighlightColor` / `wordHighlightTransColor`，**空串 = 跟随**，
  可各自单独覆盖（`--k-word-hi` / `--k-word-hi-trans` 两个 CSS 变量）。旧默认 `#ffffff`
  迁移为空串（视为「用户没单独改过」）。
- **未翻译的原文与译文走同一份逐字表**：译文归一化后等于原文时直接复用
  `win.charTimings`（同一数组引用），两侧同刻同步；已翻译时译文仍走自己的 token 表，
  不重复套用原文那份。
- **中文译文不再整句同现**：ASR 轨译文按 token（CJK 每字 / 拉丁空格词）在窗口内按进度
  百分比点亮，不再因为「中文比英文短」而落到「整句淡入」分支。

### 新增 · 设置

- 「字幕样式」分区新增**逐词高亮颜色**：**并入「自动字幕逐词显现」下方并折叠**，只有该
  开关开启时才向下展开；默认「跟随原文色 / 跟随译文色」，取消跟随才能单独选色。
- 该设置**不再检测视频能力**：只要「自动字幕逐词显现」开着就能选色，与视频是否支持
  词级时间戳无关（原先的 `yt_sub_translator_runtime` 能力上报通道已随之移除）。

### 验证

- `npm test` 退出码 0，**1606 打印项**（7 个套件全部 `0 失败`；`✓` 计 1620），
  加不打印的 `parser 14 / settings 62 / vsr-styles 12` 合计约 **1694** 条断言。
- `tsc --noEmit` 0 error；`build:chrome` / `build:edge` 成功。
- VSR 红线：`overlay-styles.ts` 的 `filter` / `backdrop-filter` 声明数均为 **0**。
- 真机回归（Edge 157）：英文 `XGxIE1hr0w4` 30/30 句、日文 `VyV7nxzYEqA` **16/16 轮全中**
  17/17 句（251 tokens / 227 锚点 / 81% 覆盖，与 0.5.0 基线逐位一致）、
  切视频后 `336/336` 句、无字幕 `aqz-KE-bpKQ` 点击 0 次 / youtubei 0 次 / error 0 条。

## [0.5.0] - 2026-11-10 (歌词轨自动适配 · 弹窗切换不再左右跳动)

### 新增

- **歌词轨自动适配（逐字点亮）**：识别到「官方歌词」类字幕且**确实存在当前字高亮**时，
  按演唱进度逐字点亮译文；否则保持关闭，普通 VOD 与 0.4.3 逐字节一致。
  - **自动检测依据是着色笔，不是零宽空格**：同一个 `tStartMs` 会下发两条文本相同、
    `pPenId` 笔组不同的 event（实测 `(3,4)` 与 `(5,6)`），一条画"已唱"、一条画"未唱"，
    已唱部分随帧变长（`O` → `Oka` → `Oka be`）。零宽空格的位置在同句几十帧里**恒定不变**
    （`[0,0,0,1,32,33,33]`），不携带进度，不能用作判据。
  - 判据：`成对时间点数 >= 3` 且 `着色笔种类 >= 2`。实测该轨 606 个时间点成对、20+ 种笔；
    普通 CC 每时刻只有一条 event、或不带 `pPenId` → 判定关闭。
  - **同一段歌词只翻一次**：1238 个 event 折叠为 62 句翻译单元，副歌重复出现时复用译文
    按多个显示窗口渲染。实测翻译请求从 1166 降至 62（约 −94.7%）。
  - 边界：译文短于原文 40% 时退化为整句淡入（避免逐字闪跳）；译文缺失只画原文进度并占位；
    相邻显示窗口重叠时前一句提前 80ms 收尾。

- **浮层面板新增「目标语言」选择**（v0.5.0 追加）：接替旧版被移除的「翻译场景」选择框那一格，
  位置在「双语排版模式」之上。9 种语言下拉（简中 / 繁中 / 英 / 日 / 韩 / 法 / 德 / 西 / 俄），
  改动后自动重译 —— 复用 `SETTINGS_UPDATED` 里 `prevLang !== settings.targetLang` 的既有分支，
  未新增重译逻辑。样式沿用浮层深色令牌，未引入新配色。

### 🔄 变更

- **音乐视频场景提示词改写**：按用户拍板的两条规则重写 `music` 场景文案（`utils/packs.ts#MUSIC_SCENE_PROMPT`，
  唯一生效副本，全仓无第二份）——
  ①**专名保留原文**：人名/地名/机构名/曲名/作品名/品牌名等专名保留原文写法（不音译、不意译），
  **其余内容一律翻译成目标语言**，不得因为「这是歌词」就整句整段留原文；
  **术语库命中的条目以术语库的译名为准**（用户显式指定的专名译法，优先于「保留原文」），
  术语库未命中的专名才按上述口径保留原文。
  ②**长度与韵律对齐原歌词**：字数/词数贴近原句音节数（±2 字）、整段篇幅与原文相当、
  逐行对应不合并不拆分；句子长短、停顿与气口、抑扬与重音起伏、平仄按原词的拍子走。
  目标语言不再写死为中文，统一用「目标语言」表述。
  场景 `id`/`name`/`description`/`hint` 未动，其余四个场景一个字未动。
  **缓存影响**：场景指纹 `s2.music#jmzt0x` → `s2.music#5hh588` ⇒
  **只有选了「音乐视频」场景的用户重译一次**，其余场景零感知。

### 修复

- **弹窗切换页签时左右跳动**：「通用翻译 / 术语 / 断句 / 排版」之间切换时，
  滚动条在 html 视口层按需出现，却没有预留槽位，导致内容被挤左约 5px；折叠后内容变短、
  滚动条消失又整体弹回。现在把滚动统一到 `html`（`overflow-y: scroll` + `scrollbar-gutter: stable`
  + `box-sizing: border-box`），`body` 不再自行滚动，槽位恒定，四个页签的内容宽度实测均为 348px。

### 诚实边界（不写会被误解为"还原了原版"）

- **颜色无法还原**：json3 里没有任何颜色字段，srv3 / vtt 因 `pot` 绑定不可达（换 `fmt` 返回 0 字节）。
  卡拉OK的三态色（已唱/当前/未唱）由浮层自身配色派生，不冒充原版。
- **逐字节奏是估算**：该轨 14288 个 seg 的 `tOffsetMs` 全为 0，没有真实字级时间；
  按字符权重（CJK 1.0 / 拉丁 0.55 / 数字 0.6 / 空格 0.25 / 标点 0.15）在句内均分，
  `estimated` 恒为 true。

### 验证

- `npm test` 退出码 0，**1556 打印项**（本轮 1543 → 1556：音乐视频场景改写 +13；
  此前 `test-lyric-track.js` 128 → 136 条，含 ruby 剥离与高亮判据修正），
  加上不打印的 `parser 14 / settings 62 / vsr-styles 12`，合计约 **1644** 条断言。
- `tsc --noEmit` 0 error；`build:chrome` / `build:edge` 成功。
- VSR 红线：`overlay-styles.ts` 的 `filter` / `backdrop-filter` 声明数均为 **0**。

## [0.4.3] - 2026-11-09 (降级顺序 / 逐级降级 · 并入 0.4.2 全部改动)

> 本版包含 `0.4.2` 的全部改动（`0.4.2` 从未提交、从未发版，故未单独发布，其内容随本版首次发布）。
> 以下先按主题把 `0.4.2` 的改动列全，末节「🆕 本版新增」为本版自己的改动。
> 版本号同步点（`package.json` / `package-lock.json` / `wxt.config.ts` / 三处入口 banner /
> popup 与 options 页脚）均为 `0.4.3`，两个构建产物目录同版本。
> 本轮只做本地准备：**未 commit / tag / push**，仓库 tag 仍停在 `v0.4.1`，待确认后再打。

### ✨ 新增
- **厂牌图标**：接入 LobeHub `@lobehub/icons-static-svg` v1.102.0（MIT）的单色原始 SVG 路径，
  新建 `utils/provider-icons.ts` 收录 8 个品牌；只去掉根 `<svg>` 包装与 `<title>`，未自行绘制，
  图标继承 `currentColor`，深浅两套主题共用一份。
- **翻译场景三入口**：「＋ 新建场景 / 导入 JSON / 用 AI 生成模板」，配可折叠的格式规范；
  术语库在「导入 JSON」下补同一份「用 AI 生成模板」。两份模板以 `# 需求：` 开头，
  含顶层字段表与最小可导入示例，剪贴板不可用时降级为选中 textarea + 手动复制提示。
- **AI 字幕持久化**：新建 `utils/ai-track-cache.ts`，独立 IndexedDB `yt_sub_ai_tracks`；
  `ephemeral-subtitle-store` 不再在 `pagehide` / `beforeunload` 销毁（只 flush）。
  新增设置项 `aiCacheTtlHours`（24 / 168 / 720 / 0，0 = 永久）与 `aiResumeMode`（manual / auto）。
  `planResume` 复用已翻句、只续翻缺句并带上文 2 句；上文只进 user 消息，system prompt 与缓存键未动。
- **厂牌内「测试连通性」**：用弹窗同一口径（`TRANSLATE_BATCH` + 1 句样例 + `noFallback` + `bypassCache`）
  串行真实测延迟，结果显示在模型名后（600 / 1800 三档 + 失败一档），只留在本次会话、不落盘。

### 🔄 变更
- **厂牌化模型**：`utils/models.ts` 重写为 `PROVIDERS`（Google 免费通道 + 7 个厂牌，
  22 个 2026-11 官方型号）；新增 `providerId` / `providerKeys` / `providerBaseUrls`，
  旧 `serviceKeys` / `baseUrls` 迁移后只读。
- **Key 只存本地**：`utils/storage.ts` 拆 sync / local，`apiKey` 与 `providerKeys` 只落
  `local['yt_sub_translator_secrets']`，sync 显式剔除；老数据首次读取搬移并抹掉 sync 里的副本，幂等。
- **空场景补齐**：`utils/packs.ts` 为科普视频 / 音乐视频 / 游戏实况补上 854 / 686 / 870 字提示词
  （原先 `prompt: ''` 回落 general）；vtuber / general 的 prompt 哈希逐字节未变。
- **常规页折叠**：「翻译服务」由 4 段硬编码改为按 `PROVIDERS` 的 8 通道折叠（带厂牌图标）；
  「翻译场景」改折叠，展开后仍是原来那张 `.scenario-grid`，卡片样式不变；两者默认收起、不持久化。
- **自适应**：`--content-max: 1100px`、`--font-base: clamp(14px, 0.18vw + 13.2px, 16px)`、
  三档断点（≥1280 / 1024–1279 / ≤1023 顶部横向页签）；1920 / 1440 / 1280 / 1024 / 800
  五档横向溢出全 0；不用 `transform: scale()`。
- **可读性**：body 14px / 行标题 14px / 说明 12.5px / 表格 12.5px，`--text-muted` 约 7.8:1；
  补齐分段滑块、厂牌展开、details、弹层、列表选中、复制反馈的动效，`prefers-reduced-motion` 归零。
- **弹窗选项与设置页同步（8 通道 / 按厂牌 Key / 模型不混装）**：弹窗服务下拉改由
  `utils/models.ts#PROVIDERS` 动态生成 8 个通道（首项 Google 免费翻译，`value = provider.id`），
  `index.html` 里不再硬编码 4 个 `<option>`；切厂牌一次性写 `providerId` / `service` / `modelName` /
  `apiKey`（取 `providerKeys[providerId]`）/ `apiBaseUrl`（取 `providerBaseUrls[providerId]` 或厂牌官方端点），
  三个输入框随之刷新，不再出现「拿 DeepSeek 的 Key 请求 anthropic 端点」的 401；
  弹窗自带的 `PRESET_MODELS` 删除，模型下拉按 `providerId` 读厂牌清单（在线优先、参考补后、按 id 去重），
  下架型号在弹窗彻底消失；缓存键改为 `cached_models_<providerId>` 并**兼容旧的 `cached_models_<service>`**；
  `:root` 补回 `color-scheme: dark`（8 个 option 的深色可读性），厂牌图标只出现在选中态 `#service-icon`。
  **弹窗一个配置控件都没删**，也不恢复 `storage.onChanged` 实时双向同步。
- **弹窗保留完整配置；设置页补齐 `glossaryEnabled`**：弹窗维持 `v0.4.1` 的完整配置版
  （4 页签：通用与翻译 / 术语与场景 / 断句引擎 / 样式排版），API Key、端点、手填模型、
  4 个断句滑块、取色器、字号 / 不透明度、场景与术语库上传、细开关全部留在弹窗，一项没删；
  「精简成遥控器」的方案**已回退**（`entrypoints/popup/*` 回到 `v0.4.1`）。
  设置页侧新增术语库分区的「注入术语库」开关（`glossaryEnabled`，与弹窗同字段、同默认值）。
- **视频浮层移除「翻译场景」入口**（任务五 · 问题 4）：快捷面板里那个折叠模块
  （`data-accordion="scenario"`，含「VTuber 直播 / 通用日常」两段切换器）整个删除，
  连同它的渲染同步、点击绑定与「切换场景：xxx」toast；剩下三个折叠模块序号顺延为 1/2/3。
  **场景只在扩展弹窗 / 设置页切换**，浮层只保留只读展示（状态行「已就绪 (VTuber直播 · N 句)」）。
  `settings.scenario` 字段与其它调用方一律未动；该模块无专属 CSS，故 `overlay-styles.ts`
  一行未改（VSR 声明数复核仍为 0）。

### 🐛 修复
- **Key 随 sync 跨设备同步**：收敛为只落 local，老数据迁移后抹掉 sync 副本，密钥不再进入云同步面。
- **刷新 / 重开视频整轨重译**：改为读 IDB 缓存复用已翻句、只补缺句并带上文 2 句；
  换轨（源字幕文本变化）与目标语言不一致都会判 `reusable=false`，不复用旧译文。
- **三个空场景回落 general**：补上各自完整提示词，不再拿 general 的人设顶替。
- **参考 / 预置型号混进模型下拉**（问题 2，写最终状态）：用户选了 OpenAI、端点指向中转站，
  下拉里仍混着 `gpt-*` 预置型号，点一个必然 404；获取模型后，参考清单里那些不在实际列表中的型号
  也照旧显示。**最终实现：预置型号完全退出 UI** —— `PROVIDERS[].models` 只作内部参考
  （默认模型 / 归属判断 / 记忆取值），不再渲染成任何列表：弹窗下拉 = `cached_models_<providerId>`
  ∪ 当前设置那一行（+ 未获取时的一行禁用提示），设置页模型行 = 在线缓存 ∪ 自定义模型 ∪ 当前在用那一行
  （无缓存时 0 行 + 空态提示）；「参考清单里有 N 个型号已隐藏」那套四分支逻辑与 `hiddenReferenceCount`
  一并删除，旧的 `/models` 列表测速按钮也删掉（由厂牌内「测试连通性」取代）。
  （中间曾有一版「获取后只隐藏不在实际列表中的参考型号、当前使用中型号例外、空数组不清空」，
  已在同一轮整体撤回，最终以「预置型号完全退出 UI」为准。）
- **常规页通道与 `PROVIDERS` 脱节**：4 段硬编码改为按厂牌渲染，新增 / 下架厂牌不再需要改 HTML。
- **切厂牌后模型被重置**（界面与设置 · 问题 1）：设置里只有一个 `modelName`，切走厂牌时旧选择没有
  地方存，切回来只能落到 `provider.models[0]` —— 于是「DeepSeek 选 `deepseek-v4-pro` → 切 Claude →
  切回 DeepSeek」会掉回 `deepseek-flash`。新增 `providerModelSelections`（providerId → model id）：
  切走前留底、切到新厂牌按「记忆 → 当前型号本就属于它 → 默认模型」取值，弹窗与设置页同一份实现；
  记忆里的值**不校验是否还在参考清单里**（手填 id / 已下架型号都能恢复）。
- **弹窗长列表铺满整页**（问题 3）：「翻译场景」「术语库」改为可折叠分区
  （`<section class="pack-section">` + `aria-expanded` + `grid-template-rows 0fr → 1fr`），
  收起只留一行摘要（场景名 + 共 N 个 / 注入状态 + N 条 + M 个库），折叠状态存
  `chrome.storage.local` 的 `yt_sub_popup_pack_sections`（不进设置对象），刷新后保持；
  功能一项没删，只是被折叠起来。
- **设置页可展开项过渡不一致**（问题 5）：「高级 Base URL」与「文件格式规范（JSON）」两个原生
  `<details>` 此前只有一次淡入、高度是瞬跳，而厂牌面板是平滑展开。给 details 内容包一层
  `.details-body`（grid 0fr → 1fr + opacity，`toggle` 驱动 `.is-open`），五个 disclosure
  （两个 `.fold` / 厂牌面板 / 两个 details）的 `transition-property` 与 `duration` 实测完全一致
  （`grid-template-rows, opacity` · `0.3s, 0.3s`），箭头时长也对齐到 `--dur-base`。

### 🆕 本版新增 · 降级顺序 / 逐级降级

> 需求原话：「默认保持现有行为，即用户未主动选择时可直接降级至谷歌免费翻译；新增『自动降级』开关，
> 开启后允许用户为已配置的厂牌设置优先级顺序，并支持通过上下拖拽直接调整排序。」

- **`fallbackOrder` + 自动降级开关**：新增 `ExtensionSettings.fallbackOrder: string[]`（`providerId`，
  顺序即优先级，高 → 低，默认 `[]`）；开关复用既有的 `autoFallbackToGoogle`（默认 `true`），
  **没有第二个开关字段**，也没写专属保存代码，走 `bindControls()` 的通用 checkbox 分支。
- **默认行为不变**：`autoFallbackToGoogle = true` 且 `fallbackOrder = []` 时与 `0.4.1` 完全一致 ——
  主通道失败直接降级 Google 免费；关掉开关则一次降级都不发生，直接展示该服务的真实报错（`[OPENAI 失败: …]`）。
- **逐级降级链**：顺序非空时按数组顺序逐级试，每级用它自己的 `apiKey` / `apiBaseUrl` / `modelName`
  造临时 settings，译同一批文本**只发一次请求**（不逐句重试，请求量不随句数放大）；
  有任一可用译文即采用该级结果，全部失败再落 Google 免费；Google 也失败才给 `[降级失败: …]`。
- **候选过滤**（`utils/translator.ts#resolveFallbackCandidates`）：丢弃未知 id、跳过当前正在用的厂牌、
  跳过未配 Key 的厂牌（免费通道免 Key）、去重。存储层清洗（`utils/storage.ts#sanitizeFallbackOrder`）
  只留 `utils/models.ts#PROVIDERS` 白名单、去重（保留首次出现的位置）、上限 8，缺项 / 非数组 → `[]`
  （老数据不报错、行为不变）；**不校验「有没有配 Key」** —— Key 可以事后补，优先级是用户偏好，
  不该被存储层悄悄改掉（运行时自己跳过无 Key 的级）。
- **防递归与请求量控制**：降级请求带 `fallbackDepth > 0`，链内禁止再降级（级数 = 候选数 + 1，
  每个厂牌只碰 1 次）；`noFallback: true`（测试连接 / AI 深度全篇）一次降级都不发生，语义不变。
- **不进缓存指纹**：改 `fallbackOrder` **不会**让旧译文失效，所以这一行没有任何「将重新翻译」提示
  （对比：切场景 / 改括注会提示）；降级成功的译文写回主路径缓存键，同一内容第二次 0 请求、不分叉。
- **界面承载**（设置页 · 常规页「翻译服务」下方）：开启后同一行块内展开「降级顺序」列表，一行 = 一级，
  展示顺序即执行顺序。未配 Key 的厂牌**置灰标「未配置 Key · 不生效」但保留**（界面不替用户删条目），
  已配 Key 但还没写进数组的追加在末尾标「未排序」，链尾**固定一行** `Google 免费翻译`（「最终兜底 · 无需 Key」，
  不可拖、不可删、无手柄）。空态给出「还没有可参与降级的厂牌 · 先去上面的厂牌行填写 API Key」与
  「未设置顺序时，失败会直接降级到 Google 免费翻译。」——**不预填任何默认顺序**。
  关掉开关时列表收起但**不写 `fallbackOrder`**（用户排好的顺序留着，下次开启还在）。
  读屏：`aria-expanded` 随开关走 + `aria-controls="fallback-order-panel"`，且只在 JS 里写，HTML 不留静态值。
- **可拖拽排序**：用 Pointer Events（`pointerdown/move/up/cancel`），**不是** HTML5 DnD
  （`dragstart` 在移动端与部分环境下不触发），鼠标 / 触控 / 触控笔一套代码，零第三方依赖。
  手柄 4px 死区（轻点不算拖）、被拖行 `translateY(dy)` 严格跟手、中间行 `translateY(±step)` 平滑让位、
  插入指示线绝对定位且位置只写 `transform`；位移夹取在 `[-from·step, (n-1-from)·step]`（免得骑到标题行上）。
  松手立刻写回 `fallbackOrder`（数组 = 界面行顺序）并重绘重编号；拖拽进行中 `renderFallbackOrder()`
  直接返回，否则 320ms 后的存储回声会把节点换掉、手势当场断。
- **键盘可达**（两套互不依赖）：每行 `<button class="fallback-move" data-move="up|down">`（视觉即 ↑ / ↓），
  边界用 `aria-disabled="true"` + no-op 而**不** `disabled`（disabled 会把焦点丢回 body，连按就断）；
  另给 `Alt+↑ / ↓`，焦点落在行内任意位置也能调顺序。重绘后焦点经 `captureFallbackFocus()` /
  `applyFallbackFocus()` 回到「被移动的那一行」，存储回声那次重绘也不会掉回 body。

### ⚠️ 破坏性 / 需注意
- **多设备 Key 不再同步**：`apiKey` / `providerKeys` 只落本地，同步存储里不再有密钥。
  升级后**每台设备都要重新填一次 Key**（老数据只在本机首次读取时自动搬移，不会跨设备带过去）。
- **三个场景提示词补齐会让选了它们的用户重译一次**：科普视频 / 音乐视频 / 游戏实况的
  `prompt` 由空变成独立文本，缓存键里的 prompt 指纹随之变化，旧译文失效；
  vtuber / general 用户不受影响（哈希未变）。
- **预置型号完全退出 UI**（最终状态，非中间态）：`PROVIDERS[].models` 从此**只作内部参考**
  （默认模型 / 归属判断 / 记忆取值），不再渲染成任何列表 —— 弹窗下拉 = `cached_models_<providerId>`
  ∪ 当前设置那一行（未获取时追加一行禁用提示），设置页模型行 = 在线缓存 ∪ 自定义模型 ∪ 当前在用那一行
  （无缓存时 0 行 + 空态提示）。因此 `deepseek-chat` / `deepseek-reasoner`（2026-07-24 停用）、
  `gpt-4o*`、`gemini-1.5*` 等下架型号不再出现在任何下拉里；**用户手填的 model id 仍保留**，不会被清空。
  （中间曾有一版只隐藏「不在实际列表中的参考型号」并保留「参考清单里有 N 个型号已隐藏」提示，
  该版本已在同一轮内整体撤回，以上为最终实现。）
- **降级顺序不影响译文有效期**：`fallbackOrder` / 自动降级开关都不进缓存指纹，升级后旧译文照常命中、
  不需要重译；本版唯一会触发重译的仍是上面那条「三场景 prompt 补齐」。

### ✅ 验证

**本版（0.4.3）实测**
- `npm test` **EXIT=0**（`npm test > log 2>&1; echo $?`，按退出码判定，未用 grep）。逐套件实测：
  packs 114 · glossary 68 · segmenter 6 · segmenter-lang 85 · scenario 94 · prompt-layers 67 ·
  retry **110** · popup-ui **58** · options-ui **554** · ai-track 104 —— **1260 打印项，0 失败**。
  相对 `0.4.2` 轮次的 1166：`options-ui` 511 → 554（+43，降级顺序列表 / 拖拽 / 键盘 / 空态）、
  `retry` 59 → 110（+51，逐级降级链 12 组用例），其余 8 个套件一条未动；这 94 条全是新增用例，旧断言一条未改。
- `test-parser / test-settings / test-vsr-styles` 不打印逐条汇总，另有 81 条断言
  （14 / **62** / 5，`test-settings.js` 本轮 +12，守 `fallbackOrder` 的白名单清洗、去重、上限 8、
  缺项落空数组、写 sync 与老数据兼容），合计约 **1341** 条；13 个套件全部走抛错断言收口，
  **无 `console.assert` 例外文件**（`test-segmenter.js` / `test-scenario.js` 均已改 `node:assert`，
  失败会真的把 `npm test` 变红）。
- 断言口径由「1166 打印项 / 约 1235 断言」更新为「**1260 打印项 / 约 1341 断言**」，`README.md` 已同步。
- `npx tsc --noEmit` **EXIT=0**。
- `npm run build:chrome` **EXIT=0** → `.output/chrome-mv3`，manifest `version = **0.4.3**`；
  `npm run build:edge` **EXIT=0** → `.output/edge-mv3`，manifest `version = **0.4.3**`
  （双平台同版本，`options_ui.open_in_tab` 仍为 `true`，产物不入库）。
- 版本一致性：5 处同步点（`package.json` / `package-lock.json` 自身两处 / `wxt.config.ts` manifest.version /
  三处入口 banner / popup 与 options 页脚）实测均为 `0.4.3`；`package-lock.json` 仅 2 行改动，
  134 处依赖版本号一处未动。
- 降级顺序的执行链与界面承载的端到端（沿用该功能的交付记录：真 Chrome headless + esbuild + chrome 桩，
  夹具 `D:/edge/_ui/fallback-order/`，不进仓库）：**50 / 50 通过、零 pageerror**（a~h 八项 + 空态 i 组），
  1280 / 800 横向溢出整页与列表 Δ 均为 0。本版升版轮次**未重跑**这套端到端，只重跑了下面三项工程校验。

**0.4.2 轮次留痕（夹具均不进仓库，含当时版本号）**
- 效果截图（真 Chrome headless + esbuild IIFE + chrome 桩，夹具在 `D:\edge\_ui\release-0.4.2\`）：
  弹窗 / 常规页收起与展开 / 服务与模型 / 翻译场景 / 800px 顶部页签共 6 张，零 pageerror。
  弹窗选项同步另有一批（`D:\edge\_ui\popup-sync\`，10 张）：8 通道选中态（deepseek / claude / google 免 Key /
  openai / gemini / qwen / kimi / zhipu）、Claude 下改 Key、旧缓存兼容，同样零 pageerror。
- 界面修复轮另起一套端到端（`D:\edge\_ui\fix5\`，11 张截图 + `report.json`，**38/38 组通过、零 pageerror**）：
  ①弹窗选 `deepseek-v4-pro` → 切 Claude → 切回仍是 `deepseek-v4-pro`，重开弹窗后再切一次仍能恢复；
  ②设置页同场景同结果、与弹窗互通；③7 个厂牌未获取时弹窗下拉 = 1 行当前设置 + 1 行禁用提示，
  设置页 = 仅当前在用（其余 0 行 + 空态），全仓扫描无「非当前设置」的参考型号；
  ④拉到 `gemini-*` 后下拉只有 gemini-\* + 当前设置行；⑤两个折叠区默认收起 / 展开 / 收起不可聚焦 / 刷新保持；
  ⑥五个 disclosure 的 `transition-property`+`duration` 计算值完全一致，`details` 展开高度逐帧采样
  （`0 → 280 → 503 → 611.8 → 688.3 → 728.5`）；⑦两个页面横向溢出 0；
  ⑧既有验收项未回退：8 个分区齐全、术语库首包 146 行、搜索 `ときのそら` → `1 / 146 条`、
  字号 20 → 32 实时预览且落盘、当时两个 manifest 均为 `0.4.2` 且 `open_in_tab=true`。
  桩里的 `GET/SAVE_SETTINGS` 直接转发给**仓库真实的 `utils/storage.ts`**，不是另写一套合并逻辑。
- 浮层移除「翻译场景」入口另起一套端到端（真 Chrome headless + esbuild IIFE 含 shadow DOM +
  模拟 YouTube 播放器页，夹具在 `D:\edge\_ui\overlay-fix\`，**31/31 组通过、零 pageerror**）：
  ①`[data-accordion="scenario"]` / `[data-switcher="scenario"]` / `#qp-badge-scenario` / `[data-scenario]`
  与文本「翻译场景」全部为 0；②剩余三模块顺序为 双语排版模式 → 时间轴同步微调 → 推理思考深度，
  逐个展开（body 40 / 36 / 40px）与收回（0px）正常；③三模块间距一致 8px、无重叠、无空洞、
  面板与主视图横向溢出 0（1280×800 下同样 0）；④只读状态行仍显示 `已就绪 (VTuber直播 · 2 句)`，
  切 general 后同步为「通用模式」，浮层内 0 条 scenario 写入。

**文档自检与已知缺口**
- `git describe --tags` 仍为 `v0.4.1`（本版**不打 tag**，tag 由编排层在提交后统一打，属预期状态）；
  `package.json` / `package-lock.json` / `wxt.config.ts` 均为 `0.4.3`。
- `docs/PROVIDER-MODELS.md` 已改写为「`PROVIDERS[].models` 只是内部参考，不再是 UI 列表」并给出
  「未获取时怎么选模型」的用户路径；`docs/UI.md` §十一 与 `docs/OPTIONS-0.4.0.md` §十六 记录那四项修复；
  `docs/OPTIONS-0.4.0.md` §十七 与 `docs/TRANSLATOR-RETRY.md` §九–§十 记录降级顺序；`docs/UI.md` §十二
  记录其动效与交互。上述文档里出现的 `0.4.2` 是**当时轮次的历史标注**（按口径保留，不改写）；
  `docs/UI.md` §十 与 `docs/OPTIONS-0.4.0.md` §十五 里的「基线 tag `v0.4.1` / 包版本 `0.4.1`」同样是历史快照。
- 已知缺口未变：断句金标集 `docs/断句金标集标注任务包.xlsx` 尚未标注，因此**没有绝对 P/R/F1 基线**，
  只有版本间相对对比；实机覆盖仍只有 Edge 156 + Windows + RTX 3060 Laptop，Chrome / Firefox 未逐版本验证。

> 注：`0.4.2` 从未提交、从未发版，因此**没有独立条目** —— 其全部改动已并入上面的 `0.4.3` 段
> （该段标题已标注「并入 0.4.2 全部改动」），此处不重复计数。

---

## [0.4.1] - 2026-11-06 (六模块：断句 / 翻译 / 术语 / 界面 / 质量)

> 本版收口两批未发布改动：上一轮「五模块复核修复」与本轮六模块改动**一并**发布（`0.4.0` 之后无独立快照，`0.3.x` 亦无）。
> 版本号同步点（`package.json` / `package-lock.json` / `wxt.config.ts` / 三处入口 banner / popup 与 options 页脚 / MAIN-world bridge banner）与两个构建产物目录均为 `0.4.1`；本轮只做升版与记录，提交与打 tag 由编排层统一执行。

### 🧩 断句引擎
- 歧义短词改为**如实保留**：`[音]` / `[笑]` / `SE` 这类单字、短括注不再按噪声剔除（音效长词仍剔除）。
  判据从「字数」改成「内文能否唯一读作非言语音效」—— 短词既可能是语气也可能是音效，猜错会吃掉实义 token。
- 新增**合并环节的时长 / 字数双上限（方案 C，默认生效）**：短碎片合并是累计过程，原先没有上限，
  于是「7.67s 碎片 + 6.68s 句」会缝成 14.35s 的长句。现在并入后若超 `maxDurationMs` 或主循环同一口径的字数/词数上限，
  两段各自保留为独立句（内容不丢、不新造碎片）；两条上限都取自用户设置，不新增硬编码常量。
- **长句方案 A 保留为可选开关**（2× 天花板前置，默认关闭）；**方案 B 否决**，代码仅留作对照，生产路径永不启用。
- 测试修正：`test-segmenter-lang.js` 里「auto 与 en 策略产生差异」原本带 `|| true`（永真、必过），改为真断言；并把第二个事件的起点 2100ms → 2200ms，让「句末助词 + 轻停顿（≥160ms）」真的触发断句。
- 文档 / 注释口径校正：极端停顿阈值写明 `max(5s, 3×超长停顿阈值)`；守卫 B 补全格助词清单（を/が/に/は/も/で/と/へ/や）；行级 ASR token 明确按「、，,」细分。

### 🌐 翻译与场景
- 三类跨场景约束**上移到公共层**（`utils/translator.ts#COMMON_RULES`）：禁用 AI 腔、不增补原文没有的信息。
  所有场景无条件继承（**自定义场景包同样继承**），场景包里不再各写一份 —— 原先用户上传的场景包拿不到这些约束。
- 新增**专名括注开关** `glossaryAnnotation`（默认 `off` = 老行为）：开启后专名统一写「中文译名（日文原文）」，
  同批首现才括注、拉丁字母原名不叠括号、译名自带括号时去重不叠括号；与术语块表头「不得加注原文」冲突处就地声明优先级。
- 新增 **ASR 纠错两档** `asrCorrection`（默认 `normal`）：`strict` 仅当上下文能确证时才改，不确定就保留原文。
- **失败句带前后文单独重试**（不再整轨重译）：首轮行为不变，失败句逐句重发，payload 只 1 条 `text` + `context_before/after`；
  护栏为单句最多 2 次、总预算 8s、端点级故障立刻停手；失败不写缓存、不拿原文顶替。
  顺带修掉 Google 通道把 `[翻译失败: …]` 当译文写进缓存的真实 bug（下次播放会命中一条假译文）。
- 缓存键 `s2` 改为 hash **整段静态骨架**（场景包 + 公共层 + 选项层 + 推理档 + 输出契约）：任一层改字、或切换上面两个新选项即失效。
  修掉 `s1` 只 hash 场景包、公共层文案改了旧译文不失效的漏点。
- 场景守卫测试改为 `check()` 计数器 + 末尾汇总行（`test-scenario.js`），失败项一目了然。
- 翻译缓存键的实际形态写进注释（`scenarioId#promptHash` + `glossaryTag`），说明改 prompt / 改术语库后旧译文如何失效。

### 📚 术语库
- 语境门控**只数普通术语**：门控词彼此不能互证（修掉「幸運 + 修繕」「トークン + 推論」两例误注入），
  门槛改为「同句 ≥1 条普通术语」，`GLOSSARY_MATCHER_REVISION` bump 到 2。
- 缓存标签改为**内容指纹**：每包按 `ja` / `zh` / `category` / `needsContext` 算 djb2 + FNV-1a 双散列，
  「条数不变、只改译名」这类最常见的术语订正也能让旧译文失效；只统计已启用包；`en` / `source` 等元数据刻意不喂。
  原「三包共用一个手工 `GLOSSARY_VERSION`、靠人记着 bump」的做法随之废止。
- 断言收紧为精确值（不再用「存在即通过」这类宽松判断）。
- `needsContext` 语境门控明确为**逐句**判定（按整批会被同批其他句的正常术语「救活」）。
- 单字汉字术语匹配边界补用例：「砂漠」只命中「砂漠→沙漠」，不误命中单字「砂」。
- 上传包规范补明 `needsContext` 仅内置包有效。

### 🖥 高级设置页（2 个新控件 + 8 项缺陷修复）
- 新增两个选项控件（二元分段，放在「术语库」分区顶部）：「ASR 纠错」常规 / 严格、「专名括注」关闭 / 开启；
  选中态同时写入 `aria-pressed`，读屏不再只靠配色区分。
- 「恢复默认」不再维护第二份残缺默认值副本，直接展开 `types/index.ts` 的 `DEFAULT_SETTINGS`
  （原先漏掉 `segmentationLanguage`、三种配色与 API 配置）。
- 预览参数滞后一次输入：`applyPreview()` 改为在 `settings` 合并之后统一重画，删除 `silentPreview` 旁路。
- 预览背景色恒为默认色：`hexToRgba` 第三个捕获组 `[a-fd]` 漏 `\d`，蓝通道含数字的色值静默回退，已改正则。
- 7 个 `aria-labelledby="nav-*"` 悬空：导航按钮补 `id` 与 `aria-controls`，读屏可拿到分区名。
- 未定义令牌 `var(--ease-in-out)`（两页 `:root` 都没有，实际回落到 `ease`）改用字典里的 `--ease-standard`。
- 目标语言补齐 `fr` / `de`，与弹窗的 9 种保持一致。
- 「关于」页不再宣称不存在的 `Alt + T` 快捷键（`wxt.config.ts` 无 `commands` 注册、内容脚本无对应 keydown），改为如实描述点击工具栏图标打开快捷面板。
- 防抖窗口内连改两个开关时，只写最后一个 patch、前一个被静默丢弃：改为累积 `pendingPatch` 后一次落盘。

### 🎬 弹窗
- 删除 `scenarioBadge` 及其 `updateScenarioBadge()`：`popup/index.html` 已无 `#scenario-badge`，属死代码。

### 🧪 质量保障
- `test-segmenter.js` 与 `test-scenario.js` 从 `console.assert` 迁到**抛错断言**：失败即非零退出码，消除「EXIT=0 但其实是假绿」。
  `console.assert` 在 Node 里失败只打印一行、不改变退出码，这个坑从此不再有例外文件。
- 新增 `test/test-retry.js`（59 条断言，注入假通道、不联网），并串入 `package.json` 的 `test` 脚本。

### 🎯 VSR 红线
- `test-vsr-styles.js` 由「正则找关键词」改为「数样式声明数」：`backdrop-filter` / `-webkit-backdrop-filter` 声明数必须为 0；`filter` / `-webkit-filter` 禁令扩到**全部** filter 声明（blur / drop-shadow / grayscale 都会强制离屏合成）。红线是强化，不是放宽。

### ✅ 验证
- `npm test` **EXIT=0**（按退出码判定，未用 grep）。逐套件实测：packs 82 · glossary 68 · segmenter 6 · segmenter-lang 85 · scenario 94 · retry 59 · popup-ui 28 · options-ui 69 —— **491 打印项，0 失败**。
- `test-parser` / `test-settings` / `test-vsr-styles` 不打印逐条汇总，另有 38 条断言（14 / 19 / 5），合计约 **529** 条断言。
  日志中 495 行 `✓` 里有 4 行是各套件末尾的信息性提示（如 segmenter 的「疑问句自动补问号测试通过」），不计入打印项。
- 两个原 `console.assert` 文件已改为抛错断言（`test-segmenter` / `test-scenario`），退出码对它们**开始有效**；本轮不再有「EXIT=0 但断言失败」的例外文件。
- `npx tsc --noEmit` EXIT=0。
- `npm run build:edge` EXIT=0 → `.output/edge-mv3`，manifest `version = 0.4.1`；`npm run build:chrome` EXIT=0 → `.output/chrome-mv3`，manifest `version = 0.4.1`（双平台同版本，产物不入库）。
- 断言口径由「311 打印项 / 约 349 断言」更新为「**491 打印项 / 约 529 断言**」（`0.4.0` 发布当次为 201 / 约 246）。

---

## [0.4.0] - 2026-11-05 (独立高级设置页)

### 🖥 新界面
- 新增 **7 分区高级设置页**（`entrypoints/options/`），独立标签页打开（`options_ui.open_in_tab=true`）。
- 布局参照分栏式设置页：顶栏 58px 固定 + 左侧 250px 分区导航 + 右侧行式设置项（标题/说明 + 右对齐控件）。
- 分区：常规 / 服务与模型 / 术语库 / 断句引擎 / 字幕样式 / 同步与缓存 / 关于。

### ✏️ 术语库编辑器（弹窗放不下的复杂配置）
- 左「包列表」+ 右「条目表格」：搜索（日/中/英）、分类筛选、行内编辑、新增、删除。
- 内置包只读，提供「另存为自定义副本」；支持整包导入 / 导出 JSON。
- 表格行 18ms 错峰入场，操作列完整显示「编辑 / 删除」。

### 🎚 细粒度选项
- 断句：语言策略、停顿阈值、CJK 字数上限、时长上限、拉丁词数上限、标点修补、碎片合并。
- 字幕样式：**实时预览**（字号/背景透明度/垂直位置/三种配色/上下顺序/显示方式即时反映）。
- 服务：API Key、Base URL、模型名、失败降级、`/models` 连通性测试（带延迟徽标）。
- 同步与缓存：时间轴偏移、隐藏原生字幕、清空 IndexedDB 缓存、恢复默认。

### 🔗 与弹窗的整合
- 共用同一份设置与术语库（`utils/storage.ts` / `utils/packs.ts`），通过 `storage.onChanged` 双向同步。
- 弹窗底部新增「高级设置」入口 → `chrome.runtime.openOptionsPage()`；弹窗功能未删减。

### 🎨 动效与无障碍
- 导航标记条 300ms 弹簧滑动、分区入场两级错峰、分段滑块弹簧、保存状态点脉冲。
- 令牌与弹窗同源，并由测试逐项比对（防漂移）。
- 分区支持方向键切换；提供 `:focus-visible` 与 `prefers-reduced-motion` 降级；窄屏（<880px）导航转为横向条。

### 🐛 修复
- 分段控件滑块停在末位（`--seg-index` 被最后一个按钮覆盖）。
- 术语库操作列过窄导致「编辑」按钮被裁切。
- 缓存模块新增 `clearSentenceCache()` 导出，供设置页调用。

### ✅ 验证
- `npm test` EXIT=0：packs 53 · glossary 46 · segmenter 34 · popup-ui 28 · **options-ui 40**。
- 实机：7 分区渲染、首包 146 行、搜索 1/146、字号 20→32 预览与落盘、操作列各 37px、offsetY 82% 对应 155/190px、零 pageerror、无横向溢出。
- chrome / edge 双构建 0.4.0；内容脚本 `backdrop-filter` 仍为 0（VSR 红线保持）。

---

## [0.3.0] - 2026-11-05 (UI 动效与视觉规范重构)

> **版本合并说明**：本版本以 **0.2.9** 为唯一基线，已把原 0.3.0（内置术语库扩充）与原 0.3.1（官方口径核对 + 匹配修复）的**全部功能改动并入 0.2.9 条目**，作为其「累积改动」。因此 0.3.0 与 0.2.9 的功能面**完全一致**，本版本的差异只有 UI。

### 🎨 设计系统（依据 motion-web 规范）
- 新增动效令牌层：时长分四级（90 / 160 / 300 / 600ms）、缓动词典 6 条、`linear()` 弹簧曲线 2 条、错峰间隔 2 档。
- 全面移除 `transition: all`（改前 6 处）：过渡一律显式声明属性，避免连布局属性一起过渡。
- 圆角收敛为三档（12 / 8 / 999）；卡片去掉「表面 + 边框 + 阴影」三重叠加，只保留表面 + 边框。

### ⚙️ 组件动效
- **页签滑块**：0.38s elastic → **300ms 弹簧曲线**（`--spring-soft`，带轻微过冲回弹）。
- **页签入场**：单一 fadeIn → 两级（容器 300ms 位移淡入 + 子项 160ms 逐条错峰 30ms 递增）。
- **开关**：滑块走 `--spring-snappy`；按下反馈由「动画 width」改为 `scaleX`（进合成层，不触发重排）。
- **滑块拇指**：hover 1.06 / active 1.16 弹性缩放。
- **按钮**：按下统一 `scale(0.98)`，取消无差别的整体位移。
- **可点选卡片**：hover 语义改为左侧 2px 标线（`scaleY` 生长），替代「所有卡片一起上浮」。

### ♿ 无障碍
- 补齐 `:focus-visible` 焦点环（2px + 2px offset），鼠标点击不出现。
- 页签补齐 ARIA：`role=tablist / tab / tabpanel` + `aria-selected` + roving tabindex，并支持 ← → ↑ ↓ 与 Home / End。
- 新增 `prefers-reduced-motion: reduce` 降级：入场动画归零并直接呈现最终态，杜绝「停在 from 帧」的常见坑。
- 复选行与分段控件点击目标加高到 30–32px（桌面弹窗场景，非移动端 44px 下限）。

### 📐 视觉层级
- 标题 15.5px（-0.012em 字距）对副标题 10.5px，建立真实的类型对比。
- 分区标题改 eyebrow 式：10.5px + 0.14em 字距 + 降级色。
- 数值徽章启用等宽数字，数字变化时宽度不再抖动。
- 页签高度地板 380 → 320px，缩短页签下方空档（保留稳定区，避免切换时预览块大幅跳动）。

### ✅ 验证
- 新增 `test/test-popup-ui.js` **28 项断言**：令牌分级 / 无 `transition: all` / 焦点环 / reduced-motion / ARIA / 反 AI 味（无紫罗兰渐变、无统一上浮）/ 滑块走弹簧 / 圆角档位 / 内容脚本 VSR 红线。
- `npm test` 全绿（含修正一条自 0.2.9 起失效的陈旧断言：`scenario` 已支持自定义 id，不再强制回退 `general`）。
- 实机校验：令牌解析为 `0.16s` / `0.3s` / `linear(...)`；滑块计算值走弹簧；方向键切换正常；降级模式 8 个子项全部 `opacity=1`；无横向溢出；无 pageerror。
- chrome / edge 双构建 0.3.0；内容脚本 `backdrop-filter` 计数仍为 0（VSR 红线保持）。

---

## [0.2.9] - 2026-11-05 (术语库/翻译场景可扩展：独立页签 + 上传包)

### 🗂 界面重构
- 新增第 4 个顶级页签「**术语与场景**」（与「通用与翻译 / 断句引擎 / 样式排版」同级），页签滑块改为 4 等分。
- 「翻译场景」与「术语库」从「通用与翻译」页迁出，集中管理：场景卡片列表、术语库包列表、注入开关、条目预览、上传规范折叠区。

### 🌏 翻译场景分类化
- 场景由硬编码 if/else 改为**场景包**：内置 VTuber 直播、通用日常（有提示词）；科普视频、音乐视频、游戏实况（0 占位，待上传）。
- 每个场景卡片提供「上传」入口；上传 JSON 场景包后出现在列表，点「使用」即切换并触发重译。
- 场景提示词作为 system prompt 场景段注入；`prompt` 指纹参与翻译缓存键（改 prompt 旧译文失效）。

### 📚 术语库分类化
- 术语库拆为**包**：VTuber / hololive（146 条，默认启用）、MC 游戏术语库（0 占位）、AI 专用术语库（0 占位）。
- 每包独立「启用」开关 + 「上传」入口；自定义包可删除；点击卡片预览术语（前 60 条）。
- 翻译时按启用包合集匹配注入；启用包变化 / 自定义包内容变化均使旧译文缓存失效。

### 📄 上传规范
- 新增 `docs/PACK-UPLOAD-SPEC.md`：术语库与场景的 JSON 结构、字段约束、编写要求、校验规则、常见问题。
- 弹窗内每个区块提供可展开的规范摘要（含示例 JSON）。

### 🐛 修复
- 修复卡片按钮误用 `.btn-sm`（绝对定位图标样式）导致按钮重叠不可见的问题，新增 `.btn-chip` 样式。
- 修复 `glossaryPacks` 未写入设置导致上传后计数不更新的问题。

### ✅ 验证
- `tsc --noEmit` 0 error；`npm test` 全绿（新增 `test-packs.js` 37 项断言：包结构 / 上传校验 / 启用合并 / 场景解析 / 缓存指纹 / 设置清洗）。
- Edge 实测：4 页签切换正常；上传术语库 → 4 个包、总数 146→149、预览 3 条；上传场景 → 6 个场景、点「使用」后 `scenario` 持久化；无 pageerror。
- chrome/edge 双构建 0.2.9。

### 📦 累积改动（原 0.3.0 / 0.3.1 并入本节）

**A · 内置术语库扩充（原 0.3.0）**
- MC 游戏术语库 0 → 74 条、AI 专用术语库 0 → 35 条，两包默认不启用（避免非对应语境误伤）。
- 三包结构成型：VTuber/hololive 146 · MC · AI，均可独立启用与上传。

**B · MC 术语库按官方语言文件重建（原 0.3.1）**
- 用 Minecraft 1.21.4 官方 `ja_jp / zh_cn / en_us` 语言文件逐条核对旧 74 条：62 条一致，**1 处真错**（`ヒツジ` 羊 → 绵羊），6 处日文写法偏差。
- 改为**按官方 key 生成**：74 → **165 条**（方块 44 / 物品 36 / 生物 54 / 机制 28 / 维度 3），来源标注 `sourceType: official`。
- 附带发现：药水效果官方译名与口语不同（`移動速度上昇 → 迅捷`、`採掘速度上昇 → 急迫`）。

**C · 术语匹配修复（原 0.3.1）**
- 单字术语（土/石/砂/氷/弓/矢/盾/毒）因「≥2 字」规则永不生效 → 改为**单字汉字边界匹配**（`土を掘る` 命中、`土曜日/宝石/弓道` 不误命中）。
- `修繕` 在日常生活句被当成附魔 → 新增 `needsContext` + **按句**语境门控；按整批判定会被同批其他句子「救活」，已验证改为逐句后修复。
- AI 术语库经维基 API 核对：28/35 有中文对应条目；`学習` 过宽移除、改 `事前学習 → 预训练`；`トークン/推論/エージェント` 标 `needsContext`。
- 测试：packs 53 · glossary 46 · segmenter 34 全绿。

---
---

## [0.2.8] - 2026-11-04 (VTuber / hololive 术语库)

### 📖 新增术语库功能
- **入口**：设置面板「通用与翻译」新增折叠卡片「术语库」（复用 API 配置卡交互样式），徽章显示条目数，支持关键词搜索与分类筛选（主播/团体/游戏/歌曲/用语）。
- **注入策略**：每批翻译仅注入本批实际命中的术语（≤40 条，按词长降序），强制统一译名并禁止括注原文；关闭开关则完全不注入。
- **数据**：146 条（主播 80 / 团体 19 / 游戏 16 / 歌曲 12 / 用语 19），来源逐条标注：hololive 官网名册与音乐页、中文/日文维基百科；未核实译名不收录。
- **缓存**：术语库版本号参与翻译缓存键，术语更新后旧译文自动失效，避免新旧译名混用（升级后首次翻译会重新请求一次）。
- **设置**：新增 `glossaryEnabled`（默认开启），随 `sanitizeSettings` 清洗。

### ✅ 验证
- 新增 `test/test-glossary.js` 23 项断言（结构/匹配/prompt 块/缓存键/清洗），全量测试通过。
- Edge 实测 popup：徽章 146 条、搜索「そら」→ときのそら、分类「游戏」→《我的世界》正常，无 pageerror。
- 同句翻译对比（用户 API）：无术语库把「ときのそら」译成“时之歌（ときのそら）”，有术语库正确输出“时乃空”。
- 双构建 0.2.8，VSR 红线（backdrop-filter = 0）保持。

---

## [0.2.7] - 2026-11-04 (译文语序优化：防劈词/悬空助词/行级 ASR 适配)

### 🎯 修复源语→目标语语序差异导致的译文割裂
- **守卫 A·防劈词回退（双向）**：切点处若下一 token 为 ≤2 字平假名接续形态（「ん」「や」「けど」…）或当前组末 token 停在未完成活用形（「つけ」「た」）上，延迟切分——修复「配信つけ | たんやけど」级词中切断；多字 token 走前缀表 + 完整词豁免。
- **守卫 B·悬空助词防断**：组末以格助词（を/が/に…）收尾不切（下一 token 为合法新句开头除外）；源标点与极端停顿不受限，忠实原声。
- **停顿规则分级**：超长停顿（≥800ms+）受守卫约束，极端停顿（≥5s）仍无条件切断（保留 33 秒静音防吞句能力）。
- **安全阀**：2×上限强制切断 + 合并 1.5×上限，杜绝守卫导致的无限吞句。
- **行级 ASR 适配**：>40 字整行 token（无句读、仅顿号）在解析层按「、」细分，全轨最长句 76 → 60 字。
- **句首伪影**：剥离句首「、」（ASR token 边界所致）。

### 📊 真实轨效果（Vivi 直播）
- 「…配信つけ。/たんやけど、…」→「…配信つけたんやけど。」；全轨 4060 句 / 最长 60 字；34 项测试全绿。
- 用户 API（gemini-3.5-flash-lite，VTuber prompt）实测：修复行的译文语义完整度与「〜たんやけど」类语气保留明显提升。
- 详见 `docs/SEGMENTER-0.2.7.md`。

---

## [0.2.6] - 2026-11-04 (语言分策略断句引擎)

### 🌏 语言分策略断句
- **自动语言检测**：按 token 流统计假名/谚文/汉字/拉丁字符，自动判定 `ja / zh / ko / en / generic`，也可在设置面板强制指定。
- **日语策略**：句末助词/敬语结语（です・ました・だよ・ね・よ…，剥离尾部标点后匹配）+ 接续助词（けど・から・ので…）+ 新句叹词（じゃあ・そして…）+ 疑问终助词「か」（含かも/から等排除名单）。
- **中文策略**：仅用标点（。！？…）+ 停顿 + 字数/时长硬上限，不再误套日语助词规则。
- **英语策略**：标点（含 Mr./e.g. 缩写保护）+ 词数 + 从句连词 + 疑问起始词。
- **通用策略**：标点 + 停顿兜底，适配其他语言。

### 🔧 断句硬约束（修复错误断句/漏断句）
- **超长停顿无条件断句**（>= max(2×停顿阈值, 800ms)）：修复原「组内不足 4 字则永不断句」导致 68 秒静音被吞的短路 bug。
- **单句时长硬上限**：达到 `maxDurationMs` 强制切断，不再要求「停顿/连词」配合。
- **CJK 字数硬上限**：由硬编码 24/32 字改为用户可设置（默认 28 字），上限即切断。

### 🧹 标点与噪声清理
- 修复「，。」伪影：补句号前剥离尾部逗号/顿号；省略号「…」与破折号「——」视为句末不再追加标点。
- ASR 噪声过滤：`[Music]`、`（拍手）`等纯括号音效标记与「翻译人员:」署名行不再进入断句与翻译。
- 纯标点句（如仅剩「。」）直接丢弃。
- CJK 内部空格归一（`あ、 こんばんは` → `あ、こんばんは`）。

### 🧩 碎句合并与时间轴
- **短碎片自动合并**（可关闭）：无终止标点且 <6 字（拉丁 <3 词）的碎片在 900ms 内并入相邻句。
- **相邻句时间轴去重叠**：end 不再越过下一句 start。
- **显示抢占修复**：重叠/宽限窗口内浮层与翻译队列统一「最近开始优先」，避免上一句赖着不走。
- **停顿信号重建**：gap 按原始结束点计算，重叠滚动字幕不再丢失停顿信息。

### ⚙️ 新增设置项（断句引擎标签页，样式与现有界面一致）
- 断句语言策略：自动 / 日语 / 中文 / 英语 / 通用（胶囊切换器）。
- 单句最大字数（中日韩）：16~48 字滑块。
- 单句最大时长：4~12 秒滑块（原隐藏设置显性化）。
- 短碎片自动合并：开关。
- 「单句最大单词数」标注为仅作用英语等空格分词语言。

### 📊 真实数据回归（TED 中文字幕轨 363 tokens）
| 指标 | v0.2.5 | v0.2.6 |
|---|---|---|
| `，。` 标点伪影 | 22 句 | **0 句** |
| 相邻句时间重叠 | 2.0% | **0%** |
| >7.4s 长句占比 | 18.9% | **5.7%** |
| ≥32 字长句占比 | 40.5% | **28.3%** |
| <6 字碎片率 | 2.7% | **1.3%** |
| 语言检测 | — | zh（正确） |

### ✅ 验证
- `tsc --noEmit` 0 error；`npm test` 全部通过（新增 `test-segmenter-lang.js` 26 项断言：语言检测/长静音/时长硬切/字数上限/标点伪影/噪声过滤/碎句合并/日语助词/疑问か/缩写保护/时间轴）。
- Chrome/Edge 双构建 0.2.6，产物 `backdrop-filter` 保持 0（VSR 红线）。
- Edge 真实运行：popup 5 个语言选项与 3 个新控件渲染正常、设置持久化正确；YouTube 页面内容脚本运行无 pageerror，字幕框无 `backdrop-filter`/`filter`。

---

## [0.2.5] - 2026-11-04 (RTX VSR 兼容修复版)

### 🎯 修复开启插件后 NVIDIA RTX VSR 失效
- **根因**：浮层使用 `backdrop-filter` 毛玻璃，强制 Chromium 将视频与页面内容合成，NVIDIA VSR 无法走视频叠加层而被关闭。
- **移除全部毛玻璃**：删除 `overlay-styles.ts` 中 15 条 `backdrop-filter` / `-webkit-backdrop-filter`（状态徽章、字幕框、工具坞、快捷面板、AI 提示条、抽屉、预览等），改用高不透明度 `rgba()` 背景 + 边框/阴影。
- **移除视频上层 `filter`**：AI 徽章 `drop-shadow` 删除；控制栏按钮的 `drop-shadow/grayscale` 改为 `box-shadow/opacity`。
- **实测对照**（RTX 3060 Laptop / Edge 156 / 同片段）：无滤镜 89.7W / 43.8% / 2082MHz；注入 `backdrop-filter` 后 42.8W / 27.8% / 1605MHz；移除后 98.4W / 48.1% / 2088MHz。
- **防回归**：新增 `test/test-vsr-styles.js`，禁止样式再次引入 `backdrop-filter` 与视频上层 `filter: blur/drop-shadow`；`overlay-styles.ts` 顶部加入 VSR 红线注释。
- **保留透明宿主验证**：覆盖整块播放器的透明 host 本身不影响 VSR，问题仅在毛玻璃。

---

## [0.2.4] - 2026-11-04 (全量代码审查修复版)

### 🔐 安全边界
- **消息来源校验**：内容脚本只接受 `event.source === window` 且同源的 `YT_SUB_TRANSLATOR_MAIN` 消息，页面脚本无法再伪造字幕数据。
- **URL 白名单**：后台 `FETCH_CAPTIONS` 仅允许 `https://*.youtube.com/api/timedtext`，并校验发送者必须来自 YouTube 标签页，关闭任意 URL 抓取面。
- **XSS/HTML 注入消除**：popup 的测试结果、模型列表错误、浮层状态徽章、快捷面板状态全部改为 `textContent` + 固定 SVG 图标构建。
- **权限收敛**：移除 `http://*/*`，保留 `https://*/*` 以支持自定义 OpenAI 兼容端点。

### 🎯 正确性
- **AI 精翻跨视频串写修复**：引入 `aiRunToken` 与 `runVideoId/runSentences` 快照，切视频立即中止旧循环，落盘使用启动时视频 ID。
- **音轨选择按原声语言**：`defaultAudioLanguage` → ASR 轨语言 → 历史偏好三级推断；目标语言轨 -120 分，派生翻译轨 -60 分，避免二次翻译。
- **缓存键补全模型维度**：`service:model:scenario:reasoning:targetLang:text`，不再 `toLowerCase()`；大模型返回条目不完整时抛错并拒绝写缓存。
- **提示词注入防护**：system prompt 明确字幕文本仅作翻译素材，不执行其中指令。
- **DOM 音轨解析**：用括号配对扫描替换非贪婪正则，修复 `name.runs` 嵌套数组导致的截断。

### ⚡ 性能
- **观察器节流**：播放器 observer 150ms 节流；字幕 observer 限缩到 `#movie_player` 容器并 200ms 节流，直播聊天不再刷屏。
- **抽屉增量渲染**：关闭时不构建 DOM；打开时一次性渲染，之后只更新变化行的译文；搜索 180ms 防抖；高亮走 `Map` 索引且仅抽屉打开时执行。
- **临时字幕存储**：`sessionStorage` 写入改为 1.5s 防抖，捕获配额异常并降级纯内存，消除长视频 O(n²) 序列化。
- **IndexedDB**：批量读按 200 key 分块；新增 `updatedAt` 索引与 30 天 TTL 清理；内存缓存上限 8000 条；处理 `onblocked`。
- **时间轴查找**：浮层与翻译队列均改为二分查找，移除 `timeupdate` 中的重复按钮全页查询。

### 🛡️ 健壮性
- **设置读取**：超时记录告警并回退 local/默认值，不再静默锁定默认配置；保存串行化，新增字段清洗与范围夹取。
- **翻译队列**：20s 超时、代际校验、每句最多 2 次重试，消息丢失不再永久卡 `translating`；重断句后的旧结果直接丢弃。
- **后台抓取**：统一 12s 超时；InnerTube 改为 ANDROID 优先并补齐 visitorData/客户端头。
- **广告后自愈**：广告耗尽看门狗后，正片播放中自动重新探测（最多 2 次），解决“广告结束仍无字幕”。
- **弹窗保存**：`pagehide/visibilitychange` 立即 flush 防抖中的设置；所有消息回调检查 `lastError`。

### 🧹 结构与测试
- 删除无人引用的 `entrypoints/content/bridge.ts`（85 行）与 4 个未使用的 db-cache API。
- 三个翻译通道的缓存逻辑收敛为 `planBatch/commitBatch`，减少约 140 行重复。
- `overlay.ts` 样式表外置为 `overlay-styles.ts`，单文件 3212 → 约 2050 行。
- 新增 `tsx` 与 `npm test`，补充字幕解析、设置清洗用例，修复原有测试无法运行的问题。
- README/CHANGELOG 更正 v0.2.1 中与实现不符的描述（`loadModule`、页面同源 fetch）。

---

## [0.2.3] - 2026-11-04 (字幕检索致命崩溃修复版)

### 🚨 修复内容脚本启动即崩溃 (P1)
- **TDZ 崩溃根除**：`setupPlayerAndOverlay()` 在启动阶段就会执行 `pipTextTrack = null`，但 `let pipTextTrack` 的声明位于其后，触发 `ReferenceError: Cannot access 'pipTextTrack' before initialization`，导致 `main()` 在第 69 行整体中断——消息监听、`timeupdate`、URL 看门狗、DOM 字幕兜底全部未注册，表现为「插件图标在、字幕永远为空」。现将声明前移至所有启动路径之前。

### 🎯 字幕音轨广播修复
- **内部 tracklist 污染修复**：`getOption('captions','tracklist')` 返回的是播放器内部音轨对象（无 `baseUrl`），旧逻辑因其非空而跳过后续 5 重兜底，最终广播 0 条音轨。新增 `normalizeTracks()`，每一路来源都必须真正带 `baseUrl` 才被采纳。

### 🛡️ timedtext 鉴权变更适配
- **承认 `pot` 令牌事实**：YouTube 现要求 timedtext 请求携带 `pot`，直接请求 `captionTracks.baseUrl` 只会得到 `HTTP 200 + 0 字节`。保留「零拷贝截获播放器自身响应」为主数据源，候选音轨兜底从「全量 41 条」收敛为最多 3 条，避免触发 429。
- **单飞锁**：新增 `trackCascadeActive`，防止重复广播引发多条并发拉取瀑布。
- **视频 ID 校验与覆盖策略**：截获响应按 `v=` 校验，杜绝广告字幕串台；并允许后续更完整的字幕覆盖先到的分片（`lastCaptionTokenCount`）。
- **ANDROID 兜底客户端版本**：`19.09.37` 已被服务端 400 拒绝，升级为 `20.10.38`。

---

## [0.2.1] - 2026-11-04 (沉浸式极速字幕秒开版)

### ⚡ 沉浸式极速字幕秒开机制 (Sub-100ms Caption Sniffer)
- **主动唤醒字幕引擎 (`warmUpCaptionsModule`)**：在播放器就绪、视频切换与就绪的第一时间调用 `movie_player.loadModule('captions')`，使懒加载音轨在 50ms 内静默激活并生成 `tracklist`。
- **页面同源直连 fetch (毫秒级直出)**：彻底抛弃易被 403 拦截且延迟高的 Background 消息中转，改由 Content Script 直接在当前页面携带合法 Cookie 发起同源 fetch，延迟从原先的 1.5s~3s 暴降至 **30ms~80ms**，100% 杜绝 403 权限拒绝。
- **响应体零拷贝截获 (0ms 接管)**：通过 Fetch/XHR Hook 直接拦截并克隆 YouTube 播放器自身正在下载的 timedtext 响应体，0 毫秒零额外网络请求瞬间接管展示。
- **音轨智能评分重构**：惩罚 YouTube 自动翻译的二次派生机翻轨（-200 权重），优先原声真实 ASR 音轨（+150 权重）。
- **视频级内存缓存**：同标签页切集、快退 0 毫秒瞬间秒开。

---

## [0.2.0] - 2026-11-04 (自适应布局与画中画持久化版)

### 📐 画面尺寸与位置自适应重构 (Responsive Subtitle & Bottom Anchoring)
- **字体大小随画面尺寸智能缩放**：采用 `ResizeObserver` 观察播放器，基于开方因子 `Math.sqrt(playerWidth / 854)` 动态缩放字幕字号、容器内边距和圆角；小窗口精致细腻，1080P/2K/4K 全屏自动放大至舒适比例。
- **基于底部的响应式定位 (Bottom Anchoring)**：彻底弃用旧版从顶部计算的固定百分比（`top: offsetY%`），升级为底层 `style.bottom` 响应式定位，彻底解决小窗口位置合适但在全屏时浮在半空中的失调缺陷。
- **拖拽微调适配**：拖拽柄直接基于底部距底偏移进行计算，拖拽顺滑，全屏与小屏切换位置始终精准。

### 🚀 沉浸式进度条智能平滑避让 (Progress Bar Dynamic Lift)
- **控制栏动态感知**：通过 `MutationObserver` 监听播放器 `.ytp-autohide` 状态。
- **弹性上浮动画**：当用户唤出控制栏和进度条时，字幕以贝塞尔曲线平滑浮起 52px~68px 避让进度条；控制栏隐藏时自动平滑回落贴底，绝无遮挡。

### 🖼️ 原生画中画 (Picture-in-Picture) 双语字幕投射
- **HTML5 TextTrack 原生桥接**：当视频进入操作系统画中画小窗时，自动注入并激活双语 `VTTCue`；画中画小窗口亦能同步观看双语字幕，退出画中画自动停用恢复。

### 💾 IndexedDB 二级持久化缓存体系
- **跨会话持久化存储**：引入 IndexedDB 本地数据库存储已翻译句子与整轨；再次播放相同视频或刷新页面时，0 毫秒秒开已翻译双语字幕，0 API 消耗、0 Token 开销。

### 🛡️ 大模型退避重试与可选平滑降级 (Backoff & Configurable Fallback)
- **指数退避重试**：大模型接口调用引入指数退避与随机抖动（Jitter），从容应对 429 限流和偶发网络波动。
- **自主控制降级**：Popup 与快捷面板新增「大模型异常时自动平滑降级至 Google 免费翻译」开关，用户可按需开启无缝兜底，或关闭开关直接排查模型真实错误。

---

## [0.1.0] - 2026-11-03

### 🎨 视觉与图标全面重构 (Monochrome Glassmorphism & IconPark)
- **纯净黑白毛玻璃体系**：除字幕播放框与译文颜色可由用户自主调色外，主面板、快捷控制面板、剧本全文抽屉全面统一为黑白深邃毛玻璃质感，移除早期的粉紫色高饱和度彩色渐变。
- **ByteDance IconPark 单色矢量化**：全站彻底清除系统彩色 Emoji，所有图标统一接入 ByteDance IconPark 48x48 线性单色矢量 SVG 规范（包括 `ICON_HOURGLASS`、`ICON_CHECK`、`ICON_ALERT` 等）。
- **沙漏专属物理微动效**：状态栏与拉取中的沙漏挂载专属旋转动画 `@keyframes hourglassFlip`（翻转 180° 停顿沙流，再翻转 180° 停顿沙流，2.4s 循环），并彻底将“正在多通道检测字幕...”等文字颜色由突兀亮蓝色恢复为统一的 `#e4e4e7` 黑白质感。
- **极简 5px 细滚动条**：为扩展 Popup 及全文字幕抽屉定制统一的 5px 半透明滑块，彻底消除 Windows 原生粗白滚动条。

### 🎛️ 扩展弹出面板 (Popup) 优化
- **翻译服务引擎详细参数手风琴折叠**：
  - 将 API Key、Base URL、模型选择/拉取与延迟测试整体封装为手风琴折叠卡片 (`#ai-config-section`)；
  - 默认紧凑折叠，头部动态显示「已就绪/未配置」状态徽标及当前所选模型名称，点击随时丝滑展开/收起。
- **彻底消除 Tab 切换左右晃动 (Scrollbar Layout Shift)**：
  - `html` 与 `body` 采用 `scrollbar-gutter: stable;` 与 `overflow-y: scroll;`；
  - 标签页切换时平滑重置滚动顶部，彻底解决因短页面（断句引擎）与长页面（样式排版）滚动条有无导致的横向跳动。

### 📑 视频剧本全文抽屉 (Transcript Drawer) 升级
- **彻底消除抽屉弹出时视频向左弹动**：
  - 根除原生 `Element.scrollIntoView()` 冒泡引起的浏览器横向滚动穿透，改用纯内部 `drawerListEl.scrollTo(...)` 精准居中；
  - 宿主容器注入 `overflow: hidden;`，完全隔离抽屉在播放器右侧的溢出渲染。
- **「5s回到当前句」浮动胶囊弹窗**：
  - 优化回溯倒计时为 5 秒（`5s` → `4s` → `3s` → `2s` → `1s` → 自动平滑滑回当前句）；
  - 弹窗采用纯净黑白深色磨砂与白色微光高光描边，图标替换为 ByteDance IconPark 官方 `Stopwatch` 矢量秒表图标。
- **当前句高亮选择框动态变色**：
  - 当前播放句的高亮选中边框、微光背景与呼吸发光效果通过 CSS 自定义变量动态绑定至用户设定的译文颜色 (`transColor`)；
  - 与取色器/预设色实时联动，支持任意自定义颜色。

### 🎛️ 快捷控制面板 (QuickPanel) 交互重构
- **稳定外壳与向下平滑展开**：
  - 锁定弹窗外壳稳定高度（`min(470px, calc(100% - 68px))`），彻底解决用户展开选项时弹窗整体向上突变上移的物理缺陷；
  - 折叠项（双语排版模式、时间轴微调、场景、推理深度）采用 CSS Grid `0fr -> 1fr` 弹性向下平滑推开动效，被点击项的屏幕绝对坐标保持纹丝不动；
  - 超出弹窗范围自动启用统一的 5px 细毛玻璃垂直滚动条。

---

## [0.0.4] - 2026-11-02
- 快捷面板支持折叠手风琴子界面与二级滑块菜单。
- 引入 smooth-option-switcher 平滑物理滑块选项切换器。
- 修复 Shadow DOM 盒模型 border-box，解决选择框与滑块超出底框的溢出问题。

---

## [0.0.0] - 2026-10-26
- 初版发布：ASR 自动断句拆分、标点修复、上下文批量翻译、多大模型端点接入。
