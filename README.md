<p align="center">
  <img src="icons/icon.png" width="84" alt="ModuHelm">
</p>

<h1 align="center">ModuHelm 万象坞</h1>

<p align="center">
  本地 AI 总控台 · 模型管理、多轮 Agent 与音频制作<br>
  <strong>Windows x64</strong> · v0.4.2 预览版 · MIT
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#用-agent-处理本地文件">试用 Agent</a> ·
  <a href="SDK/START-HERE.md">接入外部 Agent</a> ·
  <a href="#从源码构建">从源码构建</a>
</p>

ModuHelm 把本机推理引擎、模型和任务放在同一个桌面里。你可以并排比较两个模型的回答，让 Agent 看一遍本地文件，也可以把选好的旁白送去配音、核对字幕，再导出分轨。

桌面和外部 Agent 共用一个本地核心。即使外部工具先启动了后台服务，你也可以打开桌面查看任务、调整参数和管理运行中的模型。

## 快速开始

1. 在 [v0.4.2 Releases](https://github.com/HWX-Xuan/ModuHelm/releases/tag/v0.4.2) 下载 `ModuHelm-0.4.2-Windows-x64.zip` 和 `ModuHelm-0.4.2-SHA256.txt`。在下载目录运行下面的 PowerShell 命令，将结果与清单中同名文件的 SHA-256 对照。

   ```powershell
   Get-FileHash .\ModuHelm-0.4.2-Windows-x64.zip -Algorithm SHA256
   ```

2. 完整解压，双击 **ModuHelm.exe**。桌面需要 Microsoft Edge WebView2 Runtime，日常使用无需安装 Node.js。当前便携包未签名，请保留系统防护。
3. 打开顶部的 **模型坞 → 添加模型**，按手头已有的环境选择一种方式。首次启动时模型列表为空是正常的，便携包不含模型权重、推理引擎、Python 环境或 FFmpeg。

| 你已经有 | 如何接入 |
| --- | --- |
| GGUF 模型文件 | 在 **设置 → 引擎与路径** 中登记兼容的 `llama-server.exe`，再到模型坞选择 GGUF 文件并关联引擎。 |
| 正在运行的本机 OpenAI 兼容服务 | 选择本机免密 HTTP 服务，填写服务地址（例如 `http://127.0.0.1:8080/v1`）和服务端实际的模型 ID。服务由启动它的程序管理。 |
| 自研模型或其他运行器 | 从 [适配器接入指南](SDK/START-HERE.md) 开始，先用示例验证调用，再登记自己的参数和能力。 |

新建 **聊天** 会话，在顶部选择已登记的模型。受管模型单击可配置加载，双击沿用上次配置。发送一条消息即可验证连接。能完成普通对话后，再按需试用工具调用、图片输入等能力，支持范围取决于模型和引擎。

## 用 Agent 处理本地文件

v0.4.2 的 **Agent Harness** 负责让模型连续调用工具、读取结果并继续执行。每轮操作都能在当前会话展开查看。

**第一次建议从只读任务开始。** 准备一个只放了几份测试文档的目录。新建会话，在首条消息发出前选择 **Agent**，选用支持工具调用的模型，将工作区设为该目录，权限切到 **仅可查看**。试着发送下面这条消息。

> 列出目录里的 Markdown 文件，阅读每份文件的开头，生成一张索引表。每行包括相对路径、标题和一句话摘要。只在对话里返回结果。

- **看进度**　展开某轮查看工具输入和结果。会话统计显示轮次、步骤和耗时。引擎有回传时还可查看 token 用量与缓存命中情况。
- **中途补充要求**　运行时按 `Enter` 将消息排队。想让当前任务尽快采纳“跳过归档目录”，可把这条消息改为 **插话**，在下一处可接收引导的步骤生效。待处理消息可以改文字、增删附件、排序或撤回。
- **处理长任务**　点上下文圆环查看本次输入预算。达到输出上限后，可选择继续生成或调整上下文。停止任务会保留已经产生的内容，已执行的文件修改不会自动回滚。
- **复用工作方式**　用 **预设** 保存常用角色和工具配置。记忆可以按会话、目录或全局管理，支持查看、编辑和停用。

> [!IMPORTANT]
> 新建 Agent 和预设会话默认使用 **工作区内修改**，工作区内的写入和命令可直接执行。Windows 终端的写入限制只提供部分保护，**读取和网络访问未隔离**。建议使用专用目录或副本。遇到提权请求时，先检查命令、目录和原因。普通 **聊天** 模式不执行工具。

## 桌面上还能做什么

| 场景 | 操作 |
| --- | --- |
| 比较模型 | 切换到 **双模型对比**，左右会话分别选模型、调参数、保留草稿。会话记录和参数面板可以各自绑定、拖动和停靠。 |
| 管理资源 | 展开底部性能监视器查看 CPU、内存、GPU 和显存趋势。资源紧张时可以排队、手动卸载受管实例或确认继续。容量估算可能有误差。 |
| 聊天与长文 | 输入框支持可视化 Markdown 编辑，发送和保存时保留 Markdown。可用图片附件、流式回复和折叠的思考过程。上下文可按规则裁剪，也可选用 AI 摘要。 |
| 配音与转写 | 用音色库组织参考音频，导入 TXT、MD 或 SRT 制作多角色配音，使用 ASR 核对人声。支持 VoxCPM2、Qwen3-TTS、Qwen3-ASR 的相应工作环境。 |
| 音频时间线 | 将配音送入时间线，编辑片段和字幕，添加背景音，导出混音、分轨和 SRT。按 `M` 切换标记，按住 `Shift` 临时绕过吸附，`Alt + 滚轮` 缩放。 |

音频功能需要另行准备兼容的 `voice-studio` Python 推理环境、相应权重及 FFmpeg。导入 SRT 配音时只取文字，按生成时长重算时间。单独转写的字幕为粗分段，精确同步前请人工核对。

**常用快捷键**　`Ctrl + L` 打开模型列表，`Ctrl + Enter` 确认加载，`Ctrl + 单击新建` 沿用当前会话类别和模型，`Ctrl + W` 关闭当前会话标签并保留记录。输入时 `Shift + Enter` 换行。

## 给外部 Agent 和开发者

桌面、CLI 和适配器使用同一个本地 HTTP API。使用便携包中的 `agent.cjs` 需要 Node.js 20 或更高版本。在解压目录打开 PowerShell 即可查询状态、列出引擎和唤起桌面。

```powershell
node .\agent.cjs state
node .\agent.cjs engines
node .\agent.cjs show
```

需要独立运行核心时使用 `.\ModuHelm.exe --serve`。默认地址为 `http://127.0.0.1:17846`，请求使用数据目录内的 Bearer 令牌。用 `MODUHELM_HOME` 和 `MODUHELM_PORT` 可以为测试指定独立目录和端口。

| 入口 | 用途 |
| --- | --- |
| [SDK 快速接入](SDK/START-HERE.md) | 发现运行中的核心，校验参数，登记、验证和回滚适配器 |
| [Agent API](AGENT-API.md) | CLI、MCP、模型、实例、任务与 Harness 接口 |
| [接口 Schema](SDK/schema/agent-api.v1.json) | 供工具读取的字段与约束 |
| [示例适配器](SDK/examples/echo-adapter.cjs) | 无需下载模型即可检查适配器通信流程 |

## 数据与退出

- 默认数据目录为 `%LOCALAPPDATA%\ModuHelm`。`console.sqlite` 保存会话和任务，`jobs` 保存任务产物及日志，`token` 保存访问令牌。启动异常可先查看 `startup.log`。
- 关闭主窗口后，桌面程序留在托盘，后台任务可以继续。备份前请先结束任务，从托盘退出，并确认单独启动的核心也已停止。
- 本地历史和任务文件未加密。只连接可信的服务，避免将本地 API 暴露到公网。提交 Issue 时请附版本、引擎、复现步骤和脱敏错误信息，移除令牌、私人路径及消息内容。

## 从源码构建

在 Windows x64 上准备 Visual Studio C++ 构建工具、Windows SDK、Rust stable（MSVC）、Node.js 22 与 npm，以及 WebView2 Runtime。在仓库根目录运行以下 PowerShell 命令。

```powershell
npm ci
npm run build
cargo build --release --locked
.\target\release\moduhelm.exe
```

桌面使用 Tauri 2 和 Dockview，本地核心使用 Rust、Axum 与 SQLite。修改 `ui/desk` 下的桌面界面后，先重新执行前端构建，再编译 Rust，以便将新资源嵌入程序。

## 许可证

ModuHelm 项目代码采用 [MIT 许可证](LICENSE)。便携包中的 `THIRD_PARTY.txt` 列出第三方依赖声明。另行安装的引擎、模型权重和音频工具各自适用其原有许可。
