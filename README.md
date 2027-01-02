<p align="center">
  <img src="icons/icon.png" width="84" alt="ModuHelm">
</p>

<h1 align="center">ModuHelm 万象坞</h1>

<p align="center">
  模型、工具与 Agent，皆由你掌舵<br>
  <strong>Windows x64 · v0.6.1 · MIT</strong>
</p>

<p align="center">
  <a href="README.en.md">English</a> ·
  <a href="https://github.com/HWX-Xuan/ModuHelm/releases">已发布版本</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="AGENT-API.md">外部 Agent</a> ·
  <a href="SDK/START-HERE.md">SDK</a> ·
  <a href="docs/ARCHITECTURE.md">架构</a> ·
  <a href="docs/SECURITY.md">安全边界</a> ·
  <a href="docs/VISION.md">愿景与决策</a>
</p>

你可以在万象坞里并排比较多个多模态模型，自如切换各式本机模型与云端服务，让 Agent 处理文件，甚至调用多个模态的模型。如果万象坞的功能不能让你满意，你可以直接描述它，让外部或内置 Agent 编写插件、校验并提交安装预览，或是上传让所有人看见。

**Agent 原生**是万象坞从一开始的设计目标。外部 Agent 也可以通过随包的 CLI、MCP 和本机 API 查询模型、提交任务、跟踪运行。自研引擎可通过声明式适配器接入。不同入口目前能做的事有差异，详见[接入指南](SDK/START-HERE.md)。

<p align="center">
  <img src="docs/screenshots/workbench-overview.png" alt="万象坞桌面，左侧是会话检索，中间是分支对话，右侧是上下文分析，底部是硬件监视器">
</p>

**长期目标是个人 AI 万象坞。** 从远古模型、研究组的专用模型到未来的新模态，都能找到合适的运行方式和界面。电脑、服务器、手机与平板可以各自部署、相互操控。当前发布版在 Windows 本机运行，尚未提供多设备管理和手机远控。

## v0.6.1 重点更新与使用提示

- **更稳的退出、强杀恢复与并发安全。** 修复驻留语音模型退出挂死与快照重入死锁；托盘或应用退出前若存在已加载模型、运行中任务或未落盘结果，会弹出全屏 T0 级退出确认弹窗并保障安全落盘；意外强杀重启后通过 `reviewRequired` 统一引导「已核实，归档并解锁」，支持失败聊天原地重试与分支冲突保护。
- **三层加密官方认证与全栈加固。** 内置官方 Ed25519 公钥，在扩展中心与安全模式 `/recovery` 救生舱中以加密方式区分「宿主内置」「官方签名认证」「第三方」并拦截同形字仿冒；收紧默认 POST 管理授权矩阵、模型删除一次性票据、PNG 尺寸炸弹校验、`Host` 校验、`read_file` 句柄固定与 `pendingActivation` 进程内超时自动回滚。签名与发布见[离线发布指南](SDK/docs/PUBLISHING.md)。
- **千条任务秒开与多显示器体验精修。** 作业与会话分页索引大幅降低长对话空闲内存与轮询流量；支持将会话、模型坞、扩展中心与设置移出为独立窗口并自动释放主屏空间、消除启动与开窗深灰闪屏；新增桌面 `Ctrl+V` 粘贴资源管理器文件、已送达插话固化为正式用户气泡、模型胶囊 Win11 加载/卸载细条，以及六套主题全链路视觉精修。详情见 [v0.6.1 更新日志](CHANGELOG-0.6.1.md)。

## 快速开始

1. 从 [已发布版本](https://github.com/HWX-Xuan/ModuHelm/releases) 选择实际可用的 Windows x64 ZIP 和配套 SHA-256 清单。本文对应 v0.6.1 源码，尚未提供该版本的包时可按下文从源码构建。用 PowerShell 计算文件摘要，与清单中的 ZIP 条目核对。

   ```powershell
   Get-FileHash .\ModuHelm-0.6.1-Windows-x64.zip -Algorithm SHA256
   ```

2. 完整解压并打开 **ModuHelm.exe**。需要 WebView2 Runtime。日常桌面使用无需 Node.js。便携包未代码签名，不含模型权重、推理引擎或 FFmpeg。
3. 按手头资源选择入口。

| 想做的事 | 从哪里开始 |
| --- | --- |
| 运行本地模型 | 在 **模型坞 → 添加模型** 登记 llama-server 和 GGUF 权重，或连接本机 OpenAI 兼容服务。自研运行器见[适配器指南](SDK/START-HERE.md)。 |
| 调用云端模型 | 在 **设置 → 云端模型** 配置 OpenAI、DeepSeek、OpenRouter、百炼、Kimi、MiniMax、Gemini 或兼容服务。先了解数据去向和计费规则。 |
| 比较两个模型 | 使用 **双模型对比** 布局，在两个会话窗口分别选择模型。参数中心支持查看参数来源与会话覆盖。 |
| 处理音频 | 使用多角色配音、ASR 转写和多轨时间线。相关任务需另备适用的语音环境与 FFmpeg。 |
| 添加插件 | 从 **扩展 → 插件市场** 预览[官方插件](https://github.com/HWX-Xuan/ModuHelm-Plugins)，或通过添加入口使用本地 JSON、开发目录、GitHub 仓库及 HTTPS 包。 |

> [!IMPORTANT]
> 本机 API 默认只监听 `127.0.0.1`。不要对外转发管理端口，或把令牌写进提示词。受限终端主要限制写入，**读取与网络未隔离**。完全权限可免去工具审批并直接运行命令。陌生插件、引擎和脚本应先审查。详见[安全边界](docs/SECURITY.md)。

## 从一句话开始创建插件

在会话中选择 **预设 → 插件创造模式**，选用能调用工具的模型。可以先试试以下请求。

> 做一个能停靠在右侧的上下文仪表盘，显示本次对话的预算和使用趋势。只申请必要权限，先给我看安装预览。

内置 Agent 可以查询宿主规范、创建多文件插件、校验并提交提案。查看权限和内容后再决定是否安装、信任及启用。插件可以提供界面、桌面挂件或受限外部工具，甚至可以重构你自己的万象坞。分享插件可使用本地目录、JSON 包或网络分发。

| 想了解的实现 | 随包示例 |
| --- | --- |
| 最小界面与宿主通信 | [hello-plugin](SDK/examples/hello-plugin/plugin.json) |
| 上下文分析、槽位和工作区授权 | [context-insights](SDK/examples/context-insights/README.md) |
| 应用内和独立桌面挂件 | [jiqimao-widget](SDK/examples/jiqimao-widget/README.md) |
| 进程外 JSON-RPC 或 MCP 工具 | [local-tool](SDK/examples/local-tool/README.md) |

## 为什么这样设计

| 用户需要 | v0.6.1 的实现与边界 |
| --- | --- |
| 让已有设备和模型继续发挥作用 | 模型、引擎、运行实例分开登记。可以直连已有服务，也可以按任务启动自研适配器。新类型的原生工作台仍需专门支持。 |
| 在界面和自动化之间切换 | Rust Core 持有模型、作业、会话和运行记录。桌面结合事件与轮询显示变化。CLI 能提交作业，完整窗口布局仍由桌面管理。 |
| 看懂 Agent 做了什么 | 普通聊天不执行工具。Harness 记录模型调用、工具和审批，可排队、插话或暂停。部分只读工具并发运行，写入与外部调用形成屏障。重启后有些副作用需要人工核对。 |
| 用户掌握扩展权限 | 插件安装包静态解析。网页经宿主 Bridge 访问有限能力。工具执行另需信任与授权。SHA-256 用于核对内容。签名包可核实发布者公钥，新增权限需单独授予。 |

### 界面一览

| 扩展中心与多源添加插件 | 上下文洞察 v2.1.1 与应用挂件 |
| :---: | :---: |
| ![添加插件](docs/screenshots/v0.5.0/plugin-market-and-add.png) | ![上下文洞察与挂件](docs/screenshots/v0.5.0/context-insights-and-widget.png) |

| 模型坞 · 本机与云端统一管理 | 双模型并排对比 |
| :---: | :---: |
| ![模型坞](docs/screenshots/model-dock.png) | ![双模型对比](docs/screenshots/dual-compare.png) |

<sub>注：截图中的模型名称、参数与示例内容均为界面展示效果，非真实模型。</sub>

**常用快捷键**　`Ctrl + P` 命令面板（含插件命令），`Ctrl + L` 模型列表，`Ctrl + Enter` 确认加载，`Ctrl + 单击新建` 沿用当前类别与模型，`Ctrl + W` 关闭标签并保留记录，`Enter` 发送，`Shift + Enter` 换行。

## 给开发者与外部 Agent

在完整解压目录里使用 Node.js 20+。下面的命令会按需启动本机 Core，状态输出可能含本地路径和模型信息。

```powershell
node .\agent.cjs request /api/capabilities
node .\agent.cjs state
node .\agent.cjs engines
node .\agent.cjs show
```

如需无窗口运行，可单独启动 `.\ModuHelm.exe --serve`。默认端口为 `17846`。`MODUHELM_HOME` 与 `MODUHELM_PORT` 可用于隔离实例。请给每个独立 Core 使用专用数据目录和端口。

| 你要解决的问题 | 读这里 |
| --- | --- |
| 产品想走向哪里，哪些决定已经确认 | [愿景与架构决策](docs/VISION.md) |
| 目标架构改造与长期演进路线 | [目标架构与改造方案](docs/TARGET-ARCHITECTURE.md) · [详细路线图](docs/ROADMAP.md) |
| 现版如何启动、鉴权、运行和存储 | [架构说明](docs/ARCHITECTURE.md) · [关键链路](docs/RUNTIME.md) · [安全边界](docs/SECURITY.md) |
| 如何从外部调用或接入引擎 | [SDK 入口](SDK/START-HERE.md) · [Agent API](AGENT-API.md) |
| 如何创建、授权和分发插件 | [插件 API](SDK/docs/PLUGIN-API.md) · [v2 契约](SDK/docs/BACKEND-V2.md) · [权限](SDK/docs/PERMISSIONS.md) · [目录与更新](SDK/docs/PLUGIN-CATALOG.md) |
| 如何开发插件 UI | [槽位](SDK/docs/UI-SLOTS.md) · [Bridge](SDK/docs/UI-BRIDGE.md) · [宿主环境](SDK/docs/HOST-ENV.md) · [UI Kit](SDK/docs/UI-KIT.md) · [组件示例](docs/ui/index.html) |

源码仓库提供完整架构文档、截图和 [ModuHelm-UI](docs/ui/index.html)。使用便携包时请核对随包 SDK 与程序版本。

### 从源码构建

在 Windows x64 上准备 Visual Studio C++ 构建工具、Windows SDK、Rust stable（MSVC）、Node.js 22 与 WebView2 Runtime：

```powershell
npm ci
npm run build
cargo build --release --locked --offline
.\target\release\moduhelm.exe
```

离线构建需预先缓存锁文件所列 Cargo 包。`ui/desk/build.cjs` 将工作台脚本、样式、编辑器与 Dockview 打包到 `dist/desk.html`，再由 Rust 嵌入。修改桌面前端后先构建前端，再编译 Rust。

## 后续方向

- 后续将继续评估发布者密钥轮换、更多能力视图和长上下文召回质量。
- **跨平台与多设备**。Windows 之后先推进 Linux 和 Android。先做多主机管理和远程操作，再逐步支持移动端本机执行。Android 手机和平板共享实现并自适应。macOS、iOS、iPadOS 分别规划。

## 数据目录、备份与许可

默认数据目录为 `%LOCALAPPDATA%\ModuHelm`（`console.sqlite`、`cloud.json`、`plugin-data/`、`jobs/`、`token`、`startup.log`）。关闭主窗后程序驻留托盘继续后台任务；备份前请结束任务并从托盘退出。本地会话历史与全文索引未加密，请勿将本机端口暴露到公网。

代码采用 [MIT 许可证](LICENSE)，便携包中的 `THIRD_PARTY.txt` 列出第三方依赖声明；另行安装的引擎、模型权重、插件与音频工具适用其各自许可。

[v0.6.1 更新日志](CHANGELOG-0.6.1.md) · [v0.6.0 变更日志](CHANGELOG-0.6.0.md) · [v0.5.1 更新日志](CHANGELOG-0.5.1.md) · [v0.5.0 更新日志](CHANGELOG-0.5.0.md) · [完整产品愿景](docs/VISION.md)

<sub>由极其猫🐱Gemini Neon、龙娘🐲GPT 6.3 Astra、大肥鱼🐳Deepseek v4.1 flash 1214和能工智人强强联手（人除外），目前花费了10亿鲸元token，3-4个GPT Plus周额度，60% Google AI Pro周额度。希望你能喜欢！长期目标是跨平台！</sub>

<sub>由极其猫🐱Gemini Neon、龙娘🐲GPT 6.3 Astra、大肥鱼🐳Deepseek v4.1 flash 1214和能工智人强强联手（人除外），目前花费了10亿鲸元token，4-5个GPT Plus周额度，1.5个 Google AI Pro周额度。希望你能喜欢！</sub>
