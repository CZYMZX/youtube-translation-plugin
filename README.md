# YouTube 自动字幕断句翻译器（yt-sub-translator）

Edge / Chrome 浏览器扩展（Manifest V3）。把 YouTube 自动生成字幕（ASR cue）重新组装成完整句子、补齐标点，再按句批量送翻，以双语浮层叠加在播放器上。

当前版本 **0.6.3**，技术栈 WXT 0.21 + TypeScript 5.8，运行时无第三方依赖。

---

## 解决什么问题

| YouTube 自动字幕的毛病 | 本项目的做法 |
| --- | --- |
| 每行 2~4 个词滚动，碎不成句 | 断句引擎：语言分策略 + 停顿/字数/时长约束 + 防劈词守卫 |
| 全小写、无标点 | 语义补标点：首字母大写、陈述补 `.`、疑问补 `?`，`…` 与 `——` 不追加 |
| 碎片直译语义断裂 | 先断句再按批翻译（批量 8 句、逐行 JSON 回填），保证语序与指代 |
| 专名同一场里三种译法 | 术语库三包 + 边界匹配 + 语境门控，只注入本批命中条目 |
| 重复播放反复消耗 Token | IndexedDB 句级缓存 + AI 精翻整轨缓存（Background 跨源代理），同句直接命中 |

## 功能概览

- **断句与词级时间轴**：日语/中文/英语/通用四套断句策略；≥5s 极端停顿无条件切；行级 ASR 按「、」细分；ASR 字符级/词级时间推断与逐词高亮；歌词轨识别与卡拉 OK 点亮。
- **场景化翻译与多级降级**：`vtuber` / `general` / `science` / `music` / `gaming` 场景包，四层 Prompt 装配（`utils/prompt-layers.ts`），支持自定义 JSON 场景包、自定义降级顺序链、Google 免费兜底隔离与 AI 全文深度精翻。
- **术语库**：VTuber 146 / Minecraft 165 / AI 35 三条内置包，单字边界、纯 ASCII 词边界、`needsContext` 逐句门控、长词优先与防注入清洗。
- **字幕浮层与控制栏**：自适应字号、完全透明背景（`#00000000` 配三层 `text-shadow`）、自定义字幕字体库（内置系统字体栈 + 上传字体）、控制栏极简纯白图标、快捷面板（可配高度/贴底定位/次级外观页）、剧本抽屉（支持播放/暂停态 5 秒自动回到当前句）与浮窗重译 AI 精翻开关。
- **高级设置页**：常规 / 服务与模型 / 术语库 / 翻译场景 / 断句引擎 / 字幕样式 / 同步与缓存 / 关于，共 **8 个分区**。

## 目录结构

```text
AGENTS.md                      项目协作总则与双远端规范（唯一真相源入口）
.gemini/rules.md               工作区开发规范与 VSR 工程铁律
entrypoints/
  background.ts                后台：字幕抓取、LLM/IDB 跨源代理、缓存广播与消息路由
  content/
    index.ts                   内容脚本：videoSessionId 会话隔离、字幕调度与缓存水合
    overlay.ts                 浮层渲染：双语字幕、快捷面板、剧本抽屉、逐词高亮
    overlay-styles.ts          浮层样式（VSR 红线所在：filter/backdrop-filter 声明恒为 0）
  popup/                       弹窗：看视频时的快捷设置（4 页签完整配置版）
  options/                     独立设置页（8 分区工作台）
  youtube-bridge.content.ts    主世界桥接：截获播放器字幕响应与广告/切视频去重
utils/
  segmenter.ts                 断句核心
  caption-parser.ts            XML/VTT/JSON3 字幕响应解析
  asr-timing.ts                ASR 词级时间三级路由推断
  lyric-track.ts               歌词轨识别与时间对齐
  translator.ts                提示词装配、批量请求、重试/降级链
  prompt-layers.ts             四层 System Prompt 纯函数模型
  packs.ts                     场景包 / 术语包数据与安全校验
  glossary.ts                  术语匹配与注入块
  models.ts                    主流模型厂牌与默认端点配置
  translation-queue.ts         并发翻译队列与失败重试调度
  db-cache.ts                  IndexedDB 句级缓存接口
  ai-track-cache.ts            AI 深度精翻整轨缓存与续翻计划
  ephemeral-subtitle-store.ts  页内临时字幕状态与落盘防抖
  fonts.ts                     按语言分组的内置字体栈与本地上传字体管理
  storage.ts                   设置读写、清洗与 IPC 字体剥离
  control-bar-button.ts        播放器控制栏按钮注入与销毁
  runtime-safe.ts              扩展重载防失效安全消息封装
  icons.ts / provider-icons.ts 统一 IconPark 与模型厂牌单色矢量图标
  invisible-text.ts            隐藏字符与文本规范化工具
types/                         共享类型契约
test/                          16 个测试文件（tsx 直跑，无外部测试框架）
docs/                          设计记录、Swarm 路由宪章（SWARM-ROUTING.md）与基线锚点
public/                        扩展图标与静态资源
scripts/                       图标生成、doc:check / doc:brief、导出辅助脚本
```

## 快速开始

要求 Node.js ≥ 18。

```bash
npm install

# 开发（自动打开受控浏览器并加载扩展）
npm run dev:edge
npm run dev:chrome

# 构建，产物在 .output/{edge-mv3,chrome-mv3}
npm run build:edge
npm run build:chrome

# 类型检查
npm run compile

# 测试（16 个文件顺序执行，判绿以退出码 0 为准）
npm test; echo $?

# 文档与断言基线校验
npm run doc:check -- --full
```

安装已构建的扩展：浏览器打开 `edge://extensions` 或 `chrome://extensions`，开启开发者模式，选择「加载解压缩的扩展」，指向 `.output/edge-mv3`（或 `chrome-mv3`）。

## 配置

扩展的「高级设置 → 服务与模型」里填 OpenAI 兼容端点、API Key 与模型名。仓库默认值指向作者本机测试端点（`127.0.0.1:8045/v1`），使用前请替换为自己的服务；本仓库不含任何密钥，`npm test` 也不需要网络。

## 质量红线

1. **VSR 兼容（最高红线）**：视频浮层禁用 `filter` / `backdrop-filter`（含 `-webkit-` 前缀）。`test/test-vsr-styles.js` 断言样式声明数为 0；弹窗与设置页不在视频层上，允许正常使用毛玻璃。
2. **令牌一致性**：弹窗与设置页的 `:root` 逐项比对颜色、时长、缓动、圆角，防止改一边忘另一边。
3. **存储与 IPC 隔离**：小设置进 `sync`，大体积自定义字体只进 `local` 且 IPC 广播必须通过 `stripCustomFonts()` 剥离；跨源 IndexedDB 读写由 Background 统一代理。
4. **测试判定看退出码**：16 个测试文件全部使用抛错断言收口，任何一条失败都会让 `npm test` 返回非零退出码。
5. **断言口径**：当前 `npm test` 为 **16 个测试文件**，汇总打印项 **1684**（`packs 123` · `glossary 68` · `segmenter 6` · `segmenter-lang 85` · `scenario 98` · `prompt-layers 67` · `retry 110` · `popup-ui 58` · `options-ui 554` · `ai-track 104` · `lyric-track 202` · `asr-timing 131` · `v061-fixes 78`），另有 `test-parser / test-settings / test-vsr-styles` 不打印汇总行的底层断言，合计约 **1772** 条（以当次 `npm test` 与 `npm run doc:check -- --full` 实测为准）。

## 协作与双远端

- **协同规范**：见 [AGENTS.md](file:///E:/Antigravity/youtube-translation-plugin/AGENTS.md)、[.gemini/rules.md](file:///E:/Antigravity/youtube-translation-plugin/.gemini/rules.md) 与 [docs/SWARM-ROUTING.md](file:///E:/Antigravity/youtube-translation-plugin/docs/SWARM-ROUTING.md)。
- **代码托管**：`origin`（Gitee）与 `github`（GitHub）双远端同步维护。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| `docs/SWARM-ROUTING.md` | 7 Worker + 1 Coordinator Swarm 分组、100% 文件归属与路由宪章 |
| `docs/LIBRARY-BASELINE.json` | 文档版本与实测打印项基线锚点 |
| `docs/SEGMENTER-0.2.6.md` | 第一轮：语言分策略、硬约束前置、标点伪影、噪声过滤 |
| `docs/SEGMENTER-0.2.7.md` | 第二轮：译文语序、防劈词守卫、悬空助词、行级 ASR |
| `docs/SCENARIO-PROMPT-RULES.md` | 翻译场景提示词规则与四层模型演进记录 |
| `docs/TRANSLATOR-RETRY.md` | 批量对齐重试与多级降级链规范 |
| `docs/PROVIDER-MODELS.md` | 主流厂牌模型清单与端点配置 |
| `docs/GLOSSARY-0.2.8.md` | 术语库建立（146 条）与注入策略 |
| `docs/GLOSSARY-0.2.9-accum-A-内置术语库.md` | 三包化与上传规范 |
| `docs/GLOSSARY-0.2.9-accum-B-官方核对.md` | MC 术语按官方语言文件重建、AI 术语核对 |
| `docs/PACK-UPLOAD-SPEC.md` | 术语包 / 场景包上传字段与校验规则 |
| `docs/AI-TRACK-CACHE.md` | AI 深度精翻整轨缓存与续翻设计 |
| `docs/LYRIC-TRACK-0.5.0.md` | 歌词轨识别与卡拉 OK 渲染设计 |
| `docs/UI.md` | 弹窗动效与视觉规范（时长、缓动、弹簧、无障碍） |
| `docs/OPTIONS-0.4.0.md` | 独立设置页的信息架构与实现取舍 |
| `docs/VSR-FIX-0.2.5.md` | RTX VSR 失效根因与实测数据 |
| `docs/VSR-STATUS-SNAPSHOT.md` | VSR 红线现状快照 |
| `docs/REVIEW-FIXES-0.2.4.md` | 全量代码审查修复清单 |
| `docs/LIVE-AND-ASR-0.5.0.md` | 无字幕 ASR 回退 + 直播实时翻译设计（对应分支 `feat/live-asr`） |
| `docs/断句金标集标注任务包.xlsx` | 人工标注任务包（220/150/150 行，尚未标注） |
| `CHANGELOG.md` | 版本变更记录 |

## 版本说明

本项目版本号已整体去 1：`1.x.y → 0.x.y`。看到旧文档里写 `v1.2.9`、`v1.3.0` 等，对应关系为 `v0.2.9`、`v0.3.0`；Minecraft 的 `1.21.4` 等外部版本号不在此列。

## 已知限制

- 仅在 Edge 157 + Windows + RTX 3060 Laptop 上实测，Chrome / Firefox 尚未逐版本验证。
- 断句金标集尚未标注，因此没有绝对的 P/R/F1 基线，只有版本间的相对对比。
- 英文轨断句指标没有历史基线，表现可能弱于中文轨。
- 译文质量取决于所接模型与提示词，术语库只做词表约束，不保证 100% 遵守。
- 韩语未做语法级专项，走通用词计策略。

## 许可

MIT（见 [LICENSE](file:///E:/Antigravity/youtube-translation-plugin/LICENSE)）。
