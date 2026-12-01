# 项目协作总则（yt-sub-translator）

> 自 **2026-11-30** 起，本项目唯一真相源（Single Source of Truth）为本地 Git 仓库：  
> **`E:\Antigravity\youtube-translation-plugin`**  
> 历史空壳目录 `e:\Antigravity\油管翻译插件` 与外部 `D:\WorkBuddy\Youtube翻译插件` 已退出主线维护，所有规则、文档与协作分工均以本仓库内文件为准。

---

## 一、真相源与双远端策略

| 项 | 值 |
| --- | --- |
| **本地工作目录** | `E:\Antigravity\youtube-translation-plugin` |
| **主干分支** | `master`（功能特性如直播/ASR 演进在独立分支如 `feat/live-asr` 进行） |
| **远端 `origin`** | `https://gitee.com/czymzx/youtube-translation-plugin.git`（Gitee） |
| **远端 `github`** | `https://github.com/CZYMZX/youtube-translation-plugin.git`（GitHub） |
| **当前版本基线** | `0.6.3`（tag `v0.6.3`，版本号严格遵循 `0.x.y`） |

### 1.1 开工前双远端自检
```powershell
git fetch origin
git fetch github
git status -sb
```
- 若落后远端：先确认双远端一致后使用 `git pull --ff-only`。
- 若领先、分叉或工作区有未提交改动：先向用户确认，**禁止擅自 `rebase` / `amend` / `force`**。
- 严禁未经用户明确确认自行 `git commit` / `git tag` / `git push`。
- 严禁将任何 API Key、个人令牌（Token）、本机日志或含个人绝对路径的本地配置写入仓库。

### 1.2 双远端同步准则
发版或用户指示同步远端时，必须保持 Gitee（`origin`）与 GitHub（`github`）的 `master` 分支、功能分支及 `tags` 完全一致：
```powershell
git push origin master --tags
git push github master --tags
```

---

## 二、核心规范与 Swarm 分工导航

1. **工程铁律与 UI/VSR 红线**：必读 [.gemini/rules.md](file:///E:/Antigravity/youtube-translation-plugin/.gemini/rules.md)（尤其是 **VSR 零滤镜红线** 与 **存储分工**）。
2. **Swarm 7+1 分组与路由规则**：必读 [docs/SWARM-ROUTING.md](file:///E:/Antigravity/youtube-translation-plugin/docs/SWARM-ROUTING.md)。
   - 7 个专业写手角色：`caption-pipeline` / `translation-core` / `glossary-keeper` / `runtime-bridge` / `overlay-compat` / `ui-settings` / `qa-release`。
   - 收到需求先按路由表确定唯一责任边界，改动完成后默认由 `qa-release` 执行全量回归。

---

## 三、发版前四道必过闸门

1. `npx tsc --noEmit` —— 必须 0 错误。
2. `npm test` —— 退出码必须 0（16 个测试文件全绿，以实测输出与退出码为准）。
3. `node test/test-vsr-styles.js` —— 必须通过，确认 `overlay-styles.ts` 中 `filter` / `backdrop-filter` 声明数恒为 0。
4. `npm run doc:check -- --full` —— 必须输出 `✓ 一致`（`package.json`、`git tag`、`CHANGELOG.md`、`docs/LIBRARY-BASELINE.json` 与实测打印项全部对齐）。
