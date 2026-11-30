# 油管翻译插件（yt-sub-translator）工作区开发规范

> [!IMPORTANT]
> - **唯一真相源**：本 Git 仓库 `E:\Antigravity\youtube-translation-plugin`（不再依赖外部空壳目录或 WorkBuddy 外部文档）。
> - **当前基线版本**：**0.6.1**（`master` 在 `v0.6.1` 基础上含抽屉 5s 归位与页内 AI 精翻缓存/重译热修），版本号遵循 `0.x.y` 递增，严禁回退为 `1.0.x`。
> - **Swarm 协同入口**：多人/多代理协作分工与路由规则见 [docs/SWARM-ROUTING.md](file:///E:/Antigravity/youtube-translation-plugin/docs/SWARM-ROUTING.md) 与 [AGENTS.md](file:///E:/Antigravity/youtube-translation-plugin/AGENTS.md)。

---

## 一、六条工程铁律（不可违背）

1. **Git 双远端前置检查**
   - 每次动手前先执行：`git fetch origin && git fetch github && git status -sb`。
   - `behind` 时使用 `git pull --ff-only`；若 `ahead`、分叉或有未提交改动，**先停下来向用户确认**，禁止擅自 stash、rebase、amend 或 force。
2. **禁止擅自提交与推送**
   - 除非用户明确指示提交/发版，否则不自行 `git commit`、`git tag` 或 `git push`；推送时必须核对 `origin`（Gitee）与 `github`（GitHub）双远端一致性。
3. **测试判绿看退出码**
   - 统一使用 `npx tsc --noEmit` 与 `npm test` 退出码（0 为通过）作为判据，严禁只用 `grep` 扫日志。
   - 当前回归基线：**16 个测试文件 / 1639 打印项 / 约 1727 条断言**。
4. **VSR 最高红线（视频浮层零滤镜）**
   - `entrypoints/content/overlay-styles.ts` 中 **`filter` 与 `backdrop-filter`（含 `-webkit-` 前缀）的 CSS 声明数必须恒为 0**（注释里也不要出现相关属性名，防止扫描误报）。
   - **原因**：在播放器视频上方叠加任何 CSS 滤镜或毛玻璃都会迫使 Chromium 将视频帧拉入页面合成层，导致 NVIDIA RTX Video Super Resolution（VSR）超分失效。
   - 浮层文字与卡片需要阴影/可读性增强时，统一使用 `text-shadow`（如透明背景模式下的三层 `text-shadow`）或 `box-shadow`，禁止使用 `drop-shadow()`。
   - **区间区分**：**视频浮层严禁毛玻璃**；扩展 **Popup 弹窗与 Options 设置页**不在视频层上，允许正常使用毛玻璃质感。
5. **存储分工与 IPC 安全**
   - 轻量化设置项存 `chrome.storage.sync`（降级回 `local` 时按 `_updatedAt` 取较新值）。
   - 大体积自定义字体（`.ttf/.otf/.woff/.woff2`，单文件 ≤5MB、总计 ≤20MB、最多 24 条）**只进 `chrome.storage.local`**，不得写入 `sync`，且消息广播/IPC 必须通过 `stripCustomFonts()` 剥离。
   - 跨源 IndexedDB（`yt_sub_ai_tracks`、`yt_sub_translations` 等）读写与清理统一由 Background Service Worker 代理。
6. **文档与代码同版本**
   - 改动版本号、测试打印项或功能行为后，必须同步 `package.json`、`wxt.config.ts`、`README.md`、`CHANGELOG.md` 与 `docs/LIBRARY-BASELINE.json`，并确保 `npm run doc:check -- --full` 全绿。

---

## 二、核心设计与交互规范（v0.6.x 现行标准）

### 2.1 视觉与矢量图标体系
- **黑白深邃面板体系**：除字幕框底色（含透明预设 `#00000000`）、译文字体颜色与逐词高亮色允许用户自定义外，Popup、QuickPanel、剧本抽屉与 Options 页面整体保持纯粹暗色磨砂与高对比度中性灰白排版。
- **统一矢量图标**：所有 UI 图标必须使用 `utils/icons.ts`（IconPark 单色 SVG，`viewBox="0 0 48 48"`，`stroke="currentColor"`）或 `utils/provider-icons.ts`，**严禁在 DOM 或按钮中插入系统原生彩色 Emoji**。

### 2.2 扩展弹窗（Popup）与独立设置页（Options）
- **单份数据源与双页同步**：共享 `yt_sub_translator_settings` 与 `storage.onChanged` 双向同步，严禁引入第二份设置副本。
- **令牌一致性**：Popup 与 Options 的 `:root` 颜色、动效时长（90/160/300/600ms）、缓动与圆角令牌必须保持双向一致（受 `test-popup-ui.js` 与 `test-options-ui.js` 约束）。
- **稳定布局防晃动**：Popup 保持 `scrollbar-gutter: stable;` 与 `overflow-y: scroll;`，AI 模型配置区默认折叠收拢（动态展示就绪状态与当前模型名）。
- **Options 8 分区结构**：常规 / 服务与模型 / 术语库 / 翻译场景 / 断句引擎 / 字幕样式 / 同步与缓存 / 关于。

### 2.3 播放器快捷面板（QuickPanel）与剧本抽屉（Transcript Drawer）
- **QuickPanel 现行形态（v0.6.0+）**：
  - 定位贴底 `bottom: 58px`（普通 / 全屏 / 剧场模式三态一致），高度可配（0–900px，0 为自适应，默认 429px），次级页与主面板同高；
  - 顶部采用一行只读状态指示（如 `已就绪（简体中文 · 音乐视频 · 59 句）`），目标语言与翻译场景切换在弹窗与设置页完成；
  - 手风琴展开时触发项坐标不动，动画仅使用 `transform` / `opacity`。
- **剧本抽屉定位与 5 秒自动归位**：
  - 严禁调用原生 `Element.scrollIntoView()`，必须使用 `drawerListEl.scrollTo(...)` 内部滚动计算并保持宿主容器 `#yt-sub-translator-host` 的 `overflow: hidden`；
  - 播放期间与暂停期间手动滚动抽屉后，均触发 5 秒倒计时胶囊提示并平滑归位到当前句，点击按钮可立即归位；
  - 当前句高亮色动态绑定用户译文颜色 CSS 变量。
- **控制栏按钮**：采用无磨砂卡片的纯白品牌双气泡无限图标，切视频/销毁时必须通过 `videoSessionId` 与 `destroy()` 隔离并清理监听。

---

## 三、开发与验证常用命令

```powershell
# 1. 类型检查（必须 0 错误）
npx tsc --noEmit

# 2. 全量单测（必须 EXIT=0，实测 16 个测试文件 / 1639 打印项）
npm test

# 3. VSR 红线单独校验
node test/test-vsr-styles.js

# 4. 文档锚点与断言数一致性校验
npm run doc:check -- --full

# 5. Edge / Chrome 构建与打包
npm run build:edge
npm run zip:edge && npm run zip:chrome
```
