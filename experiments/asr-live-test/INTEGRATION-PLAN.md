# `asr-live-test` 合入主插件集成路线（基于 Swarm 7+1 分组）

> 分支：`feat/live-asr`  
> 关联设计文档：[LIVE-AND-ASR-0.5.0.md](file:///E:/Antigravity/youtube-translation-plugin/docs/LIVE-AND-ASR-0.5.0.md)  
> 协同规范：[SWARM-ROUTING.md](file:///E:/Antigravity/youtube-translation-plugin/docs/SWARM-ROUTING.md)

---

## 一、快速离线跑通原型自测

```powershell
# 复制示例配置并填入本机 CrispASR 与 GGUF 模型路径（config.json 已被 .gitignore 忽略）
Copy-Item experiments/asr-live-test/bridge/config.example.json experiments/asr-live-test/bridge/config.json

# 运行 4 项零外部依赖自测
node experiments/asr-live-test/test/audio.selftest.js
node experiments/asr-live-test/test/bridge.selftest.js
node experiments/asr-live-test/test/cues.selftest.js
node experiments/asr-live-test/test/native-host.selftest.js
```

---

## 二、正式合入 WXT 主扩展的 Swarm 分工映射

| 合入阶段 | 负责 Swarm 角色 | 迁移内容与目标模块 | 红线与注意点 |
|---|---|---|---|
| **Stage 1：共享契约** | `Coordinator` | 更新 `types/index.ts`：定义 `SourceMode`（`vod \| live-cc \| live-asr`）、`AsrConfig`、`LiveCueDelta` | 保持向后兼容，不破坏现有 VOD `storage` 清洗逻辑 |
| **Stage 2：字幕源与增量断句** | `caption-pipeline` | 将 `content.js` 中的增量 cue 去重合并与 `StreamingSegmenter`（`stable` + `pending` 尾巴）抽象进 `utils/segmenter.ts` / `utils/asr-timing.ts` | 严禁破坏现有日/中/英断句守卫与 VOD 路径 |
| **Stage 3：采集、桥接与调度** | `runtime-bridge` | 1. 将 `offscreen.html` / `offscreen.js` / `pcm-worklet.js` 迁入 `entrypoints/offscreen/`<br>2. 在 `entrypoints/background.ts` 接入 `tabCapture` 与本地桥/云端 STT 代理<br>3. 在 `entrypoints/content/index.ts` 解除 VOD 单次加载闸门，接入 `videoSessionId` 隔离与 `LIVE_STATE` | `wxt.config.ts` 新增 `tabCapture`、`offscreen`（可选 `nativeMessaging`）需评估用户更新扩展时的权限弹窗提示；禁止引入第三方运行时依赖 |
| **Stage 4：浮层与设置入口** | `overlay-compat` + `ui-settings` | `overlay-compat` 负责直播滚动句渲染与延迟微调（严守 VSR 零滤镜红线）；`ui-settings` 在 Options / Popup 增加直播开关、ASR 节点预设与本地桥状态指示 | `overlay-styles.ts` 声明数恒为 0；Popup/Options `:root` 令牌保持同步 |
| **Stage 5：全量回归** | `qa-release` | 扩充 `test/` 增量 cue 与并发单测，验证 `tsc`、`npm test`、`test-vsr-styles.js`、`doc:check -- --full` 与 Edge/Chrome 构建产物 | `experiments/` 仅作对照参考，合入完成后可按需归档清理 |
