# YT 实时听译测试台（ASR + Live）· v0.2.0

独立测试插件，用来单独验证两项能力：

1. **无字幕 ASR 回退**：视频没有可用字幕时，抓标签页音频 → 本地/云端语音识别 → 翻译上屏。
2. **直播实时翻译**：消费 YouTube 直播自带的滚动字幕窗，增量去重后按句翻译，2–4 秒级上屏。

与主插件 `E:\Antigravity\youtube-translation-plugin` **没有任何代码共享**，可以单独加载、单独调试、单独删掉。设计依据见主插件仓库 `docs/LIVE-AND-ASR-0.5.0.md`；模型选型与证据分级见本目录 `MODELS-2026-11.md`。

**v0.2.0 变化**：本地桥改为 `crispasr --server` 常驻（转写 2.45s → 0.09–0.14s）、启动自动预热、popup 集成「启动桥 / 停止桥」按钮（渐进式）、ASR 节点预设（本机 / 局域网 / crispasr 直连）、固定扩展 ID 以支持 Native Messaging。

---

## 一、结构

```
asr-live-test/
├── manifest.json          MV3 清单（含 key 固定 ID、nativeMessaging、http://*/*）
├── background.js          tabCapture 取流、offscreen 管理、翻译代理、起桥组件路由
├── offscreen.html/js      音频采集 → 重采样 16k → VAD 切分 → WAV → STT
├── pcm-worklet.js         AudioWorklet（PCM 帧搬运）
├── injected.js            MAIN world：截获 /api/timedtext + 回答直播状态
├── content.js             字幕源汇合、增量 cue 去重、浮层、翻译调度、延迟 HUD
├── popup.html/js/css      设置、起桥按钮、节点预设、诊断
├── test/                  自检与真机冒烟（见第五节）
└── bridge/
    ├── server.js          本地 ASR 桥（零依赖 Node，persistent / spawn 双模式）
    ├── config.json        模式、端口、热词、crispasr / 模型路径
    ├── start-bridge.bat   手动启动（轻量模式）
    ├── native-host.js     Native Messaging Host（stdio 协议 status/start/stop/log）
    ├── native-host.bat    由安装脚本生成，供浏览器拉起
    ├── com.yt.asrlive.bridge.json  由安装脚本生成的 host 清单
    ├── install-native-host.bat / .js    一次性注册（写 HKCU 注册表）
    ├── uninstall-native-host.bat / .js  撤销注册
    └── node-path.txt      本机 node.exe 路径兜底（可删，bat 会自行探测）
```

---

## 二、常驻桥：为什么改、改成什么

`D:\edge\VoiceTransl-v1.31-win-cuda-all` 里是 **CrispASR 0.8.28 + Qwen3-ASR-1.7B(q4_k) + ggml-cuda**，模型走 CUDA，浏览器既不能加载 gguf 也拿不到 GPU 上下文，所以中间必须有本地进程。

> **勘误（2026-11-09）**：初版判定「`crispasr.exe` 没有 server 模式」是只读了 `--help` 前 80 行的误判。完整 help 有 `--server` / `--ws-port` / `--stream` / `--stream-json` / `--hotwords` / `--cors-origin`。由此推出「每片重载 2 秒是硬下限」也是错的——那是**桥的实现开销**，不是模型上限。

实测（RTX 3060 Laptop 6GB，3s 音频）：

| 调用形态 | 耗时 | 说明 |
| --- | --- | --- |
| v0.1 每片 spawn CLI | 冷 4.47s / 热 2.45–2.7s | 模型每片重新加载 |
| v0.2 `--server` 常驻，启动 + 预热 | **约 1s**（预热 1036ms） | 固定 `-l zh` 跳过语言检测 |
| v0.2 `--server` 常驻，热请求 ×3 | **0.137 / 0.119 / 0.086s** | 约 12–35× 实时 |
| 若用 `-l auto` 的首请求 | 101s | whisper-tiny 语言检测模型首次下载 + CUDA 预热，已规避 |
| `--stream --stream-json` | partial @1s / final @3s | qwen3 后端能出流式事件（本版尚未接入） |

`bridge/server.js` 现在自己拉起并管理 `crispasr --server`：

```
浏览器 WAV → POST :8765/transcribe → 桥转成 multipart → POST :8080/v1/audio/transcriptions → 映射 segments 回原格式
```

- `config.json` 的 `mode`：`persistent`（默认）/ `spawn`（旧实现，A/B 对照或退路）
- 启动后主动 POST 一段 1 秒静音 WAV 预热；`/health` 返回 `mode`、`ready`、`warming`、`asrPort`、`stats`
- `hotwords` 数组会在启动 crispasr 时转成 `--hotwords a,b,c`（可接术语表）
- `POST /shutdown` 优雅退出，会连带杀掉 crispasr 子进程并删除 `.bridge.pid`
- 若 8080 端口已有别的 crispasr server，桥会**复用**而不是重复拉起

⚠️ 0.09–0.14s 是**近乎静音、只输出一个字符**的下界；真实语句的自回归解码会随 token 数变长，端到端延迟需用真实语音复测（本机 TTS 合成被安全策略拦，尚未完成）。

---

## 三、跑起来

### 1. 加载扩展

Edge 打开 `edge://extensions` → 开「开发人员模式」→「加载解压缩的扩展」→ 选 `asr-live-test` 目录。本插件**零构建**，改代码后点「重新加载」即生效。

`manifest.json` 里的 `key` 把扩展 ID 固定为 `nklbpacimjjkmkcobphiigcemlbfmogd`，这是 Native Messaging 能匹配 `allowed_origins` 的前提。

### 2. 让桥跑起来（三选一，按方便程度）

| 方式 | 操作 | 适用 |
| --- | --- | --- |
| **A. 按钮起桥（推荐）** | 双击 `bridge/install-native-host.bat` 一次 → 重启 Edge / 重新加载扩展 → popup 点「启动桥」 | 想一键起停、不想留黑窗口 |
| **B. 手动起** | 双击 `bridge/start-bridge.bat` | 不想写注册表 / 安装脚本被安全软件拦 |
| **C. 什么都不做** | 直接点「开始听译」 | 已装组件时，background 会自动拉起桥（只在桥不可达时触发） |

健康检查：

```bash
curl http://127.0.0.1:8765/health
# {"ok":true,"mode":"persistent","ready":true,"warming":false,"asrPort":8080,...}
```

### 3. 安装起桥组件（方式 A 的详细说明）

`install-native-host.bat` 做三件事：

1. 找到 `node.exe`（`where node` → 常见安装目录 → `.workbuddy` 版本目录 → `node-path.txt`）
2. 生成 `native-host.bat` 与 `com.yt.asrlive.bridge.json`（含绝对路径与固定扩展 ID）
3. 写入两个 HKCU 注册表项：
   `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.yt.asrlive.bridge`
   `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.yt.asrlive.bridge`

> **本机状态（2026-11-09）**：第 1、2 步已执行且产物正确；**第 3 步被安全策略拦截**（`reg.exe` 在命令黑名单，助手不可重试或等价绕过）。所以组件目前是「未安装 · 轻量模式」，popup 的「启动桥」按钮显示为「启动说明」。你在资源管理器里双击一次 `install-native-host.bat` 即可完成注册，随后**重启 Edge**（Chromium 在启动时读取 host 列表），按钮会自动变成真·「启动桥」。
>
> 撤销：`uninstall-native-host.bat`。两个脚本都只碰 HKCU，不需要管理员权限。

### 4. 配置与看结果

点扩展图标 → 填翻译端点 → **开始听译**。左上角 HUD 显示 `听译/CC | ●LIVE | 句数 | 待译 | STT/译 耗时`，底部浮层为原文 + 译文双行。

| 项 | 说明 |
| --- | --- |
| 引擎 | `本地桥` 用 crispasr；`OpenAI 兼容` 可填任意 `/audio/transcriptions` 端点 |
| 桥地址 | 默认 `http://127.0.0.1:8765` |
| 识别语言 | `zh` / `ja` / `en` |
| 静音切分 | 连续静音多少毫秒切一刀，默认 600 |
| 片长上限 | 连续说话最长多少毫秒强制切，默认 2500 |
| 翻译端点 | OpenAI 兼容 `.../v1` |
| 每批句数 | 1–3，默认 2 |

---

## 四、ASR 节点预设

popup 的「ASR 节点」区块可一键切换三种部署形态（点「应用节点」即保存并重新测桥）：

| 预设 | 实际写入 | 用途 |
| --- | --- | --- |
| 本机常驻桥 | `sttEngine=bridge`, `bridgeUrl=http://127.0.0.1:8765` | 默认 |
| 局域网常驻桥 | `sttEngine=bridge`, `bridgeUrl=http://<host:port>` | 另一台机器跑 `bridge/server.js` |
| crispasr 直连 | `sttEngine=openai`, `openaiBaseUrl=http://<host:port>/v1`, `sttModel=qwen3-asr-1.7b-q4_k.gguf`, Key 留空 | Mac mini / 远端直接跑 `crispasr --server`，不经过 Node 桥 |

已实测 crispasr 的 `/v1/audio/transcriptions` 接受 `language=zh` 并返回 `{"text":"…"}`，与 `callOpenAiStt()` 完全兼容（0.085s）。局域网 RTT 实测 p50 ≈ 1.0–1.2ms，端到端预算见 `MODELS-2026-11.md` 附录 A。

⚠️ Chrome 2026 的 **Local Network Access** 权限可能影响有头浏览器访问 `192.168.x.x`；`manifest.json` 已显式声明 `http://*/*`。若系统有代理（本机有 Mihomo / ZeroTier 虚拟网卡），确认 LAN 地址在 bypass 列表里。

---

## 五、两种验证场景

### A. 直播 CC 增量（不消耗 ASR）

开一个有字幕的直播，插件会截获滚动窗口、按 `startMs` 去重、按前缀关系合并，稳定句进翻译队列（批 2、并发 1、超时 8s）。HUD 显示 `CC | ●LIVE`，句数持续增长而不重复。

### B. 无字幕 / 强制 ASR

勾上 **强制 ASR（忽略 CC 字幕）** 再开始听译：说话 → 停顿 600ms 出片 → **约 0.1s** 出原文 → 约 1s 出译文。若本机听不到视频声音，说明 passthrough 没生效（`offscreen.js` 里 `gain.connect(ctx.destination)`）。

---

## 六、验证点清单

| 验证项 | 怎么看 |
| --- | --- |
| tab 音频直通 | 开听译后视频声音仍在 |
| VAD 切分 | 说完一句停顿即出片，不是固定 2.5s 一刀 |
| 时间映射 | 字幕跟着口播走，seek 后不串行 |
| 增量去重 | 同一句只出现一次，文本变长时原地更新 |
| 丢载保护 | 桥慢时 backlog > 2 自动丢最老的 |
| 桥常驻 | `/health` 的 `mode=persistent`、`ready=true`；连续请求 `avgMs` 稳定在百毫秒级 |
| 起桥按钮 | 装了组件时按钮为「启动桥」，点了 2 秒内 /health 通；「停止桥」后两个端口都释放 |

```bash
npm test                 # 四套：cue 21 / audio 20 / 桥协议（未起桥自动跳过）/ native host 6
npm run test:native:e2e  # +真实 start/stop，共 11 项（会启动 GPU 进程）
npm run smoke            # 真机 Edge 冒烟，17 项
npm run test:lan         # 扩展 SW → 局域网 IP 20 次往返 p50
```

| 套件 | 结果（2026-11-09） |
| --- | --- |
| 语法 / JSON 校验 | 12 个 JS + 4 个 JSON 全过 |
| `npm test` | 21 / 20 / 跳过 / 6，退出码 0 |
| `test:native:e2e` | **11/11**（真拉起并优雅停掉常驻桥） |
| `smoke` | **17/17**（固定 ID、起桥按钮、渐进式降级） |
| `test:lan` | 20/20，p50 1.0–1.2ms |
| 常驻桥转写 | 0.137 / 0.119 / 0.086s |
| 桥启动 + 预热 | 约 1s |
| `/shutdown` | 8765 与 8080 两端口均释放、pid 文件删除 |

> `smoke` 里 `起桥组件` 在当前未注册状态下返回 `{"ok":false,"available":false,"missing":true}`，popup 显示「未安装 · 轻量模式」——这正是渐进式降级要验证的行为。

---

## 七、已知限制

1. **没有 partial（未定稿尾巴）渲染**：桥仍是一次性文件转写。crispasr 的 `--stream --stream-json` 实测能出 `partial`/`final`（静音 800ms 判句），改成长管道即可启用设计文档里的 `.live-tail`。
2. **没有广告门控**：`injected.js` 能读到 `isAd` 但 `offscreen.js` 还没接。
3. **没有持久化**：不写 IndexedDB，长直播只保留最近 400 句（内存）。
4. **翻译失败不重试**：直播下重试只会让延迟翻倍。
5. **`host_permissions` 含 `http://*/*` 与 `https://*/*`**：为任意端点与局域网节点，正式发布应收紧。
6. **不做断句美化**：直接按 STT 分片 / CC 事件边界出句。
7. **起桥组件需用户手动注册一次**：见第三节，助手环境无法代写 HKCU 注册表。
8. **未验证项**：真实语音识别准确率与端到端延迟（本机 TTS 合成被安全策略拦）、tabCapture 无手势路径、切换音频输出设备、有头浏览器的 LNA 弹窗、跨设备真实 RTT。

---

## 八、和主插件的关系

| 维度 | 主插件 | 本测试台 |
| --- | --- | --- |
| 断句 | 完整引擎（停顿分级、防劈词、悬空助词） | 无，用源边界 |
| 翻译 | 分层 prompt + 术语库 + 降级链 + 句级重试 | 单层 prompt + 批量 JSON |
| 缓存 | IDB 内容寻址 + 整轨精翻 | 全内存 |
| 字幕源 | timedtext 截获（VOD 全量） | 截获 + 增量 + ASR 三源 |
| 构建 | WXT + TS | 零构建原生 JS |

**本轮只优化测试插件，主插件 git 仓库一行未动。** 确认链路可行后，再把 `utils/live/*` 与 `utils/asr/*` 按主插件工程规范重写进去。

---

## 九、故障排查

**启动失败时 popup 会自动跑一遍诊断**，日志区逐条打结果：

| 环节 | 通过含义 | 常见红因 |
| --- | --- | --- |
| 读设置 | 能从 storage 取到配置 | 扩展刚装好还没初始化，重新加载扩展 |
| 起桥组件 | `已安装` 或 `未安装（轻量模式）` | 两者都算通过；未安装只是不能按钮起桥 |
| 本地桥 health | `127.0.0.1:8765/health` 通 | 忘了起桥；`config.json` 路径不对；预热中 |
| offscreen 创建 / 就绪(PING) | 隐藏文档建起来且脚本已注册监听 | **历史上「启动失败」头号原因**：`createDocument` 只保证 HTML 落盘，立刻 `sendMessage` 会撞 `Could not establish connection` |
| tabCapture 取流 | 浏览器给了 tab 音频流 ID | 见下 |
| content script | 页面里注入了内容脚本 | 页面还没加载完（`document_idle` 未触发），刷新页面 |

### 按钮显示「启动说明」而不是「启动桥」

组件未注册。双击 `bridge/install-native-host.bat` → 重启 Edge → 重新加载扩展。若安装脚本报 `reg` 被拦，看 `bridge/com.yt.asrlive.bridge.json` 是否已生成（第 1、2 步成功的话文件就在），可手动导入注册表项，或直接改用 `start-bridge.bat` 轻量模式。

### 起桥失败 / 桥启动后立刻退出

看 `bridge/bridge.log`（native host 与桥的 stdout/stderr 都写这里）。常见原因：`config.json` 里 exe/模型路径不对、8080 端口被占用、CUDA 显存不足。

### `TypeError: Cannot read properties of undefined (reading 'local')`

**offscreen 文档里没有 `chrome.storage`**，只拿到 `chrome.runtime` 这一小撮 API。设置一律由 background 随 `START_AUDIO` / `UPDATE_SETTINGS` 下发。写 offscreen 代码记住：**除 `chrome.runtime` 外不要碰任何 chrome.\* API**。

### `Extension has not been invoked for the current page (see activeTab permission)`

1. 让 **YouTube 标签页保持为当前活动标签**；2. 先点一下页面再点扩展图标；3. 仍不行就重新加载扩展、重开 popup。

### 采集成功但字幕不出来

- HUD `待机`：content script 没拿到 cue；确认是否勾了「强制 ASR」而 ASR 侧报错；
- HUD `听译` 但句数 0：视频静音，或 VAD 静音切分太大；
- 桥日志无请求：`voicedMs < 250` 的分片被丢弃，把「静音切分」调到 400 再试。

### 取流重试机制

`streamId` 是**一次性**的，被消费过或等太久就失效。启动采集失败时代码会自动换新 ID 重试一次（`trace` 里多一段 `重试(新 streamId)`）。
