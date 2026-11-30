# Swarm 协作分组与路由宪章（Swarm Routing）

> 本文档在 WorkBuddy 原 6 分组体系（`.codebuddy/ROUTING.md`）基础上完成全仓代码审计与架构升级，作为 Antigravity Swarm（及任何多智能体协作）在 `E:\Antigravity\youtube-translation-plugin` 的唯一官方分派规范。

---

## 一、从 WorkBuddy 6 组到 Antigravity 7+1 组的审计结论

### 1.1 原样保留的精华（无优化余地）
1. **`glossary-keeper` 独立分组**：拥有完全独立的官方译名口径（Minecraft 1.21.4 官方语言文件）、宁漏勿错门控原则、`needsContext` 逐句门控与防注入清洗规则，与译文风格润色心智模型完全隔离，**原样保留**。
2. **五级路由判定顺序**：显式点名 → 路径命中 → 症状命中 → 关键词打分 → 冲突时「上游优先」（断句 > 翻译 > 术语 > 展示层），**原样保留**。
3. **`utils/packs.ts` 共用文件串行约定**：同时涉及场景与术语修改时，严格执行「先场景、后术语」串行修改，**原样保留**。

### 1.2 必须填补的 3 处结构性盲区
1. **核心运行时盲区（~230KB 无主代码）**：`entrypoints/background.ts`、`entrypoints/youtube-bridge.content.ts`、`entrypoints/content/index.ts`、`utils/storage.ts`、`utils/db-cache.ts`、`utils/ai-track-cache.ts`、`utils/ephemeral-subtitle-store.ts`、`utils/runtime-safe.ts` 在原 6 组中无归属，且是 `v0.6.1` 修复缺陷最集中的区域 → **新增 `runtime-bridge` 专职接管**。
2. **浮层主逻辑悬空**：原 `compat-perf` 仅管 `overlay-styles.ts`，而 145KB 的 `entrypoints/content/overlay.ts` 与 `utils/control-bar-button.ts` 同样无主 → **升级合并为 `overlay-compat`**，使浮层 DOM 行为与 VSR 红线同责。
3. **v0.5.0~v0.6.0 新增模块与真并发契约**：将 `asr-timing.ts`、`lyric-track.ts`、`prompt-layers.ts`、`models.ts`、`translation-queue.ts`、`fonts.ts`、`icons.ts`、`provider-icons.ts` 全部纳入精确边界，并引入 `workspace: "share"` 并发写 + `types/index.ts` 契约锁控。

---

## 二、Swarm 角色池（1 Coordinator + 7 按需 Worker）

> **按需拉起原则**：平时只针对任务涉及的模块拉起 1~2 个业务 Worker + `qa-release`，绝不空耗资源全员启动。

| Swarm 成员 | 来源与演化 | 一句话职责 | 独占管辖文件（100% 覆盖全仓源码） | 核心红线 |
|---|---|---|---|---|
| **`Coordinator`** | 主会话编排者 | 需求拆解、路由派发、锁控公共契约 `types/index.ts`、合入与调度 | `types/index.ts`（先于写手在主干落定接口变更） | 不越权直改深层业务实现；跨组接口必先锁定 |
| **`caption-pipeline`** | 扩展自 `segmenter-engine` | 字幕源解析、断句策略、ASR 词级对齐与歌词轨 | `utils/caption-parser.ts`、`utils/segmenter.ts`、`utils/asr-timing.ts`、`utils/lyric-track.ts`、`utils/invisible-text.ts`、`docs/SEGMENTER-*.md`、`docs/LYRIC-TRACK-*.md` | 宁可漏切不可劈词；硬约束不可被守卫短路；零运行时依赖 |
| **`translation-core`** | 扩展自 `translation-scenario` | System Prompt 四层装配、场景包、通道请求、重试与降级链 | `utils/translator.ts`、`utils/prompt-layers.ts`、`utils/models.ts`、`utils/translation-queue.ts`、`utils/packs.ts`（场景段）、`docs/SCENARIO-PROMPT-RULES.md`、`docs/TRANSLATOR-RETRY.md`、`docs/PROVIDER-MODELS.md` | 严防跨厂牌 Key 泄漏；端点仅允许 `https:`/`localhost`；Google 免费兜底不污染主模型缓存；改缓存键必声明重翻代价 |
| **`glossary-keeper`** | 原样保留 `glossary-keeper` | 专名三包数据、边界匹配、语境门控与导入校验 | `utils/glossary.ts`、`utils/packs.ts`（术语段）、`docs/GLOSSARY-*.md`、`docs/PACK-UPLOAD-SPEC.md` | 宁漏勿错；`needsContext` 逐句门控不退回整批；纯 ASCII 词边界；防 Prompt 注入；MC 译名以官方语言文件为准 |
| **`runtime-bridge`** | **新增** | SW 后台代理、主世界字幕截获、内容调度、三层缓存与存储清洗 | `entrypoints/background.ts`、`entrypoints/youtube-bridge.content.ts`、`entrypoints/content/index.ts`、`utils/storage.ts`、`utils/db-cache.ts`、`utils/ai-track-cache.ts`、`utils/ephemeral-subtitle-store.ts`、`utils/runtime-safe.ts`、`docs/AI-TRACK-CACHE.md`、`docs/LIVE-AND-ASR-0.5.0.md` | 跨源 IDB 统一由 Background 代理；IPC 必须 `stripCustomFonts()`；字体只进 `local` 不进 `sync`；切视频必须走 `videoSessionId` 防竞态；禁止裸 `sendMessage` |
| **`overlay-compat`** | 升级自 `compat-perf` | 视频双语浮层、快捷面板、剧本抽屉、控制栏按钮与 VSR 兼容性能 | `entrypoints/content/overlay.ts`、`entrypoints/content/overlay-styles.ts`、`utils/control-bar-button.ts`、`docs/VSR-*.md` | **VSR 最高红线**：`overlay-styles.ts` 中 `filter`/`backdrop-filter`（含 `-webkit-`）声明数恒为 0；抽屉禁用 `scrollIntoView()`；动画只动 `transform`/`opacity` |
| **`ui-settings`** | 扩展自 `ui-settings` | Popup 弹窗、Options 8 分区设置页、字体库与矢量图标资产 | `entrypoints/popup/*`、`entrypoints/options/*`、`utils/fonts.ts`、`utils/icons.ts`、`utils/provider-icons.ts`、`public/*`、`docs/UI.md`、`docs/OPTIONS-0.4.0.md` | 单份设置数据源；Popup/Options `:root` 令牌双向一致；严禁原生彩色 Emoji；毛玻璃仅限弹窗与设置页 |
| **`qa-release`** | 强化自 `qa-release` | 全量测试、VSR 扫描、文档基线校验、双端构建与双远端发版验证 | `test/*`、`scripts/*`、`docs/LIBRARY-BASELINE.json`、`CHANGELOG.md`、`README.md`、`package.json`、`package-lock.json`、`wxt.config.ts`、`LICENSE` | 判绿看退出码；不弱化任何测试或 VSR 红线；不自行 `commit/tag/push`；发版必过 `tsc` + `npm test` + `doc:check -- --full` + Edge/Chrome 产物核验 |

---

## 三、五级路由判定顺序

收到改动需求时，按以下顺序从上到下判定（首个确定即停）：

1. **显式指定**：用户直接点名某个 Worker 或任务编号 → 直派。
2. **路径命中**：需求提及具体文件、目录或函数名 → 按第二节文件归属表直派（`packs.ts` 再看属于场景还是术语）。
3. **症状命中**：查第四节「症状 → 责任方」映射表。
4. **关键词打分**：统计第五节关键词命中分，最高分胜出；负向命中即排除（路径命中除外）。
5. **冲突消解与跨模块扇出**：
   - 分差接近时按**上游优先**：`caption-pipeline` > `translation-core` > `glossary-keeper` > `runtime-bridge` > `overlay-compat` / `ui-settings`；
   - 跨多模块时拆分为子任务并行（共用 `types/index.ts` 时先由 Coordinator 定契约），改完代码默认由 `qa-release` 跑终审回归。

---

## 四、症状 → 责任方速查表

| 用户描述的现象 | 分派给 |
| --- | --- |
| 句子被劈碎 / 该断没断 / 单句太长 / 词级时间错位 / 歌词轨不识别 | `caption-pipeline` |
| 译文不像人话 / 敬语或一人称错了 / 出现括号原文 / 降级失败 / API 请求或重试异常 | `translation-core` |
| 专名译名不一致 / 日常词被术语误伤 / 术语包导入失败 | `glossary-keeper` |
| 扫描不出字幕 / 切视频字幕串台 / 缓存清不干净 / AI 精翻记录异常 / 报错 `Extension context invalidated` / bridge 狂点原生按钮 | `runtime-bridge` |
| 开了插件画面变糊 / VSR 失效 / 抽屉 5s 归位失效 / 快捷面板偏移或滚动条异常 / 控制栏图标异常 | `overlay-compat` |
| 弹窗或设置页按钮错位 / 字体上传或预览异常 / 设置未双向同步 / 样式令牌不一致 | `ui-settings` |
| 补测试 / 全量回归 / 发版 / 文档基线不一致 / Edge & Chrome 构建与双远端对齐 | `qa-release` |
| 纯代码阅读、架构问答（不改文件） | 主会话直接回答，不拉 Worker |

---

## 五、关键词打分表（+2 正向 / -2 负向）

| Worker | 正向关键词（+2） | 负向关键词（-2） |
| --- | --- | --- |
| `caption-pipeline` | 断句、切分、cue、ASR、词级、歌词轨、karaoke、时长上限、防劈词、助词、时间轴、语种判定 | 译文风格、术语表、弹窗样式、版本号 |
| `translation-core` | prompt、提示词、场景包、语气、敬语、一人称、方言、模型列表、降级链、重试、temperature | 断句切点、抽屉滚动、VSR |
| `glossary-keeper` | 术语、专名、官方译名、词包、needsContext、误伤、词边界 | 断句、抽屉、浮层样式 |
| `runtime-bridge` | background、bridge、timedtext、抓包、切视频、videoSessionId、IndexedDB、IDB、storage、缓存清理、AI 精翻状态、IPC、runtime-safe | 弹窗样式、prompt 文案 |
| `overlay-compat` | VSR、超分、合成层、filter、浮层、快捷面板、QuickPanel、抽屉、Drawer、5s 归位、控制栏、逐词高亮渲染 | 弹窗、设置页、术语词表 |
| `ui-settings` | 弹窗、popup、设置页、options、8 分区、字体库、字体上传、令牌、动效、无障碍、圆角、IconPark | 浮层样式、VSR、断句 |
| `qa-release` | 测试、回归、断言、发版、版本号、CHANGELOG、doc:check、构建、zip、Gitee、GitHub、金标集 | 业务界面改法、prompt 细节 |

---

## 六、并发工作区与标准编队模板（Playbooks）

### 6.1 Workspace 隔离协议
- **读/调研型、终审回归型（`qa-release`）**：合入主干后使用 `workspace: "inherit"`，确保直接在最新集成树上运行 `tsc`、`npm test`、`doc:check -- --full` 与构建。
- **多写手并行型**：同时拉起 ≥2 个编辑代码的 Worker 时，一律使用 `workspace: "share"`，互不覆盖文件；完成后由 Coordinator 审阅 diff 并按契约顺序合入主干。
- **共享文件锁定**：
  - `types/index.ts`：由 Coordinator 先行修改落盘，再唤醒依赖该类型的写手；
  - `utils/packs.ts`：场景改动优先于术语改动，串行移交。

### 6.2 4 套常用 Swarm 编队模板

| 任务类型 | 编队组合 | 执行流 |
| --- | --- | --- |
| **1. 单点缺陷修复** | 1 个主责 Worker + `qa-release` | 串行：主责定位修复 + 补局部单测 → `qa-release` 全量回归 |
| **2. 状态/缓存 + UI 开关联动** | `Coordinator` + `runtime-bridge` + `ui-settings` + `qa-release` | Coordinator 先定 `types/index.ts` → `runtime-bridge` 与 `ui-settings`（`share` 并行）→ 合入 → `qa-release` 验收 |
| **3. 译文质量联合调优** | `caption-pipeline` + `translation-core` + `glossary-keeper` + `qa-release` | `caption-pipeline` 与 `translation-core` 并行 → `glossary-keeper` 接手 `packs.ts` → `qa-release` 回归 |
| **4. 直播 / ASR 合入或全仓审计** | `Coordinator` + 3~5 个按需写手 + `qa-release` | 分批次并行（`share`）→ 每批合入后跑 `tsc` + `npm test` + VSR 红线校验 |
