<p align="center">
  <img src="icons/icon.png" width="84" alt="ModuHelm">
</p>

<h1 align="center">ModuHelm 万象坞</h1>

<p align="center">
  本地与云端 AI 总控台 · 模型管理、多轮 Agent、分支对话与音频制作<br>
  <strong>Windows x64</strong> · v0.4.5 预览版 · MIT
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#用-agent-处理本地文件">试用 Agent</a> ·
  <a href="#接入云端模型与多模态">云端与多模态</a> ·
  <a href="SDK/START-HERE.md">接入外部 Agent</a> ·
  <a href="#从源码构建">从源码构建</a>
</p>

ModuHelm 把本机推理引擎、第三方云端模型、多轮 Agent、分支对话与本地音频制作放进同一个 Windows 桌面工作台。你可以并排对比多个模型，把代码或图片直接拖进输入框与文字混排提问，让 Agent 在受控边界内查阅与编辑本地文件，也可以把旁白送去配音、转写校对，再在时间线里导出分轨。

桌面、CLI 与外部 Agent 共用一个本地核心。即使外部工具先启动了后台服务，你也可以随时打开桌面查看任务、调整参数和管理在线模型。

<sub>由极其猫🐱Gemini Neon、龙娘🐲GPT 6.3 Astra、大肥鱼🐳Deepseek v4.1 flash 1214和能工智人强强联手（人除外），目前花费了10亿鲸元token，2-3个GPT Plus周额度，30% AI Pro周额度。希望你能喜欢！长期目标是跨平台！</sub>

<p align="center">
  <img src="docs/screenshots/workbench-overview.png" alt="ModuHelm 万象坞全景工作台与上下文管理" width="100%">
</p>
<p align="center">
  <sub>全景工作台：左侧会话与置顶管理、中间对话分支与本地文件链接、右侧上下文 Token 分布及底部硬件监视器。<br>注：以下所有界面截图中的模型名称与示例内容均为展示效果，非真实模型或内置权重。</sub>
</p>

## 快速开始

1. 在 [GitHub Releases](https://github.com/HWX-Xuan/ModuHelm/releases/tag/v0.4.5) 下载 `ModuHelm-0.4.5-Windows-x64.zip` 和 `ModuHelm-0.4.5-SHA256.txt`。在下载目录运行下面的 PowerShell 命令，将结果与清单中同名文件的 SHA-256 对照。

   ```powershell
   Get-FileHash .\ModuHelm-0.4.5-Windows-x64.zip -Algorithm SHA256
   ```

2. 完整解压，双击 **ModuHelm.exe**。桌面需要 Microsoft Edge WebView2 Runtime，日常使用无需安装 Node.js。当前便携包未签名，请保留系统防护。
3. 打开顶部的 **模型坞 → 添加模型**（或 **设置 → 云端模型**），按手头已有的环境选择接入方式。首次启动时模型列表为空是正常的，便携包不含模型权重、推理引擎、Python 环境或 FFmpeg。

| 你已经有 | 如何接入 |
| --- | --- |
| GGUF 模型文件 | 在 **设置 → 引擎与路径** 中登记兼容的 `llama-server.exe`，再到模型坞选择 GGUF 文件并关联引擎。 |
| 本机 OpenAI 兼容服务 | 在模型坞选择本机免密 HTTP 服务，填写服务地址（例如 `http://127.0.0.1:8080/v1`）和服务端实际的模型 ID。 |
| 第三方云端模型 API | 在 **设置 → 云端模型** 选择预设提供商或自定义 OpenAI Chat Completions 兼容接口，支持自动拉取模型列表与 Windows 系统代理。 |
| 自研模型或其他运行器 | 从 [适配器接入指南](SDK/START-HERE.md) 开始，先用示例验证调用，再登记自己的参数和能力。 |

新建 **聊天** 会话，在顶部选择已登记的模型。受管模型单击可配置加载，双击沿用上次配置。发送一条消息即可验证连接。普通聊天模式默认不注入任何系统提示词。

[v0.4.2 → v0.4.5 更新汇总](CHANGELOG-0.4.2-to-0.4.5.md) · [开发者组件中心](docs/ui/index.html) · [基础设计标准](docs/ui/BASIC.md) · [推荐设计标准](docs/ui/RECOMMENDED.md)

## 接入云端模型与多模态

- **通用提供商目录与声明式配置**：内置多家常用提供商目录（OpenAI、DeepSeek、OpenRouter、阿里云百炼、硅基流动等）及自定义 API 入口；配置保存在独立的 `cloud.json`，API 密钥通过 Windows DPAPI 为当前用户加密存储，不在配置文件中保存明文密钥。
- **思考强度滑块与 Fast 模式**：云端模型支持按语义顺序自由勾选可用思考档位（`无 / Low / Medium / High / xHigh / Max / Ultra`）及可选 `Fast` 加速映射；输入栏右侧滑块支持悬停圆点实时放大预览与丝滑拖动切换（选到 `Ultra` 时附带流光粒子效果，遵循减动效设置）。
- **行内文件胶囊与多图输入**：直接从资源管理器拖入、粘贴或点 `+` 一次选择最多 8 个任意文件或图片，胶囊直接嵌在输入文字流中（可与文字混排、退格删除、悬停预览图片、点击查看大图）。聊天模式自动读取 512 KiB 内 UTF-8 文本，Agent 模式以路径引用交由工具按权限读取。
- **图片局部裁切与用量校准**：支持 PNG / JPEG / WebP（自动处理 EXIF 方向并剥离隐私元数据），Agent 可通过 `read_image` 按原始像素局部放大细节；上下文估算支持基于最近一次上游实测 `usage` 锚点校准预测。
- **可点击本地文件链接**：模型回答中引用本地文件或产物时，左键可直接打开（脚本、可执行与未知类型自动降级为资源管理器定位以防误运行），右键支持 **复制文件**（可直接粘贴进资源管理器或聊天软件）、**复制文件路径** 与 **在资源管理器中打开**。

## 用 Agent 处理本地文件

**Agent Harness** 负责让模型按需加载工具包、连续执行多步任务并持久化每个工具调用的状态。每轮过程、思考耗时与工具结果均可展开查看，全部完成后自动折叠过程并保留正文。

**第一次建议从只读任务开始。** 准备一个只放了几份测试文档的目录。新建会话，在首条消息发出前选择 **Agent**，选用支持工具调用的模型，将工作区设为该目录，权限切到 **仅可查看**。试着发送下面这条消息。

> 列出目录里的 Markdown 文件，阅读每份文件的开头，生成一张索引表。每行包括相对路径、标题和一句话摘要。只在对话里返回结果。

- **按需工具与精确编辑**：基础只读工具常驻（`list_dir` / `search_files` 支持正则与上下文行 / `read_file` / 视觉模型可用 `read_image`），写文件工具包（`preview_write` / `write_file` / `edit_file`）、终端工具包与本机查询工具包按权限按需加载；切到 **仅可查看** 时自动保留当前工作区目录，不再暴露写入与写前预览工具。
- **运行可靠性与恢复**：取消偏低的默认步数与工具次数硬上限，改由连续失败熔断与重复无进展检测保护；核心异常重启后不会自动重放未知副作用的工具调用，恢复前先弹出局部确认核实。
- **中途补充与独立计时**：运行时按 `Enter` 排队，或转为 **插话** 在下一安全步骤生效，排队消息完整保留进入后续分支历史。思考耗时在正文开始输出时独立冻结，不再与正文输出混算。
- **复用工作方式**：用 **预设** 保存常用角色、提示词、工具和权限上限。记忆按会话、授权目录或全局手动管理，支持查看、编辑和停用。

> [!IMPORTANT]
> 新建 Agent 和预设会话默认使用 **工作区内修改**：受限终端以 Windows Low IL + `WRITE_RESTRICTED` 令牌 + 能力 SID ACL + Job 限制运行，核心敏感数据目录采用受保护权限，并隔离管理鉴权能力；但**读取与网络访问未隔离**，且系统 UAC 设为静默提权时 OS 级提权不受当前沙箱阻断。**完全权限**不加目录与沙箱限制，命令直接执行。建议始终使用专用工作区目录，并在审批越界命令前核对命令原文与工作目录。普通 **聊天** 模式不执行工具。

## 会话、分支与桌面体验

| 场景 | 操作 |
| --- | --- |
| 原位编辑与分支 | 悬停任意历史提问可 **复制** 或 **编辑**（支持修改文字与附件），发送后在同一对话内生成 `x / y` 分支切换；回复底栏提供 **复制、在新对话中分支、悬浮用量卡片、时间**。 |
| 会话管理与快速定位 | 会话侧栏支持 **置顶、归档、标为未读、在资源管理器打开工作区、筛选与排序**；长对话左侧提供三级宽度快速定位条与悬浮预览卡，窗口缩窄时自动隐藏定位条并保留侧栏。 |
| 后台系统通知 | 窗口未聚焦或停留在其他会话时，模型回复完成或请求工具授权会发送 Windows 系统通知，点击通知直接切回对应会话（可在 **设置 → 常规** 独立开关）。 |
| 比较模型与停靠布局 | 切换到 **双模型对比**，左右会话分别选模型、调参数、保留草稿。轨迹、上下文、工具、统计与记忆面板均可绑定、拖动、停靠或弹出为原生独立子窗口。 |
| 管理资源与音频制作 | 底部性能监视器实时追踪 CPU、内存、GPU 与显存；内置多角色配音、音色库、ASR 转写及音频时间线（支持波形定位、剪辑、标记与混音/分轨/SRT 导出）。 |

### 界面一览

<p align="center">
  <img src="docs/screenshots/dual-compare.png" alt="双模型并排对比视图" width="100%">
  <br>
  <sub>双模型并排对比：本机推理与云端模型同屏对照输出，支持独立参数、思考耗时与 Token 统计</sub>
</p>

| 模型坞 · 本机与云端统一管理 | 音频制作工作台 · 配音与多轨时间线 |
| :---: | :---: |
| ![模型坞](docs/screenshots/model-dock.png) | ![音频制作工作台](docs/screenshots/audio-studio.png) |

<sub>注：截图中的模型名称、参数与示例内容均为界面展示效果，非真实模型。</sub>

音频功能需要另行准备兼容的 `voice-studio` Python 推理环境、相应权重及 FFmpeg。导入 SRT 配音时只取文字，按生成时长重算时间。单独转写的字幕为粗分段，精确同步前请人工核对。

**常用快捷键**　`Ctrl + L` 打开模型列表，`Ctrl + Enter` 确认加载，`Ctrl + 单击新建` 沿用当前会话类别和模型，`Ctrl + W` 关闭当前会话标签并保留记录。输入时 `Enter` 发送，`Shift + Enter` 换行。

## 给外部 Agent 和开发者

桌面、CLI 和适配器使用同一个本地 HTTP API。使用便携包中的 `agent.cjs` 需要 Node.js 20 或更高版本。在解压目录打开 PowerShell 即可查询状态、列出引擎、云端提供商和唤起桌面。

### 开发者组件中心

准备为 ModuHelm 编写插件、扩展或配套工具时，请先查看[基础设计标准](docs/ui/BASIC.md)和[推荐设计标准](docs/ui/RECOMMENDED.md)，再打开[开发者组件展示中心](docs/ui/index.html)。中心可离线浏览，提供 **14 组、43 个示例**，涵盖六套主题、字体与动画、L0–L5 交互层级和业务组件；每个示例附有设计说明或代码参考。可复用的公共样式位于 [`docs/ui/moduhelm.css`](docs/ui/moduhelm.css)。

```powershell
node .\agent.cjs state
node .\agent.cjs providers
node .\agent.cjs engines
node .\agent.cjs show
```

需要独立运行核心时使用 `.\ModuHelm.exe --serve`。默认地址为 `http://127.0.0.1:17846`，请求使用数据目录内的 Bearer 令牌（管理与敏感接口额外受本机管理能力保护）。用 `MODUHELM_HOME` 和 `MODUHELM_PORT` 可以为测试指定独立目录和端口。

| 入口 | 用途 |
| --- | --- |
| [SDK 快速接入](SDK/START-HERE.md) | 发现运行中的核心，校验参数，登记、验证和回滚适配器 |
| [Agent API](AGENT-API.md) | CLI、MCP、模型、实例、任务、云端、附件与 Harness 接口 |
| [接口 Schema](SDK/schema/agent-api.v1.json) | 供工具读取的字段与约束 |
| [示例适配器](SDK/examples/echo-adapter.cjs) | 无需下载模型即可检查适配器通信流程 |

## 数据与退出

- 默认数据目录为 `%LOCALAPPDATA%\ModuHelm`。`console.sqlite` 保存会话树、图片库与任务记录，`cloud.json` 保存云端提供商和模型声明，`jobs` 保存任务产物及日志，`token` 保存受保护访问令牌。启动异常可先查看 `startup.log`。
- 关闭主窗口后，桌面程序留在托盘，后台任务可以继续。备份前请先结束任务，从托盘退出，并确认单独启动的核心也已停止。
- 本地会话历史和任务文件未加密。只连接可信的服务，避免将本地 API 暴露到公网。提交 Issue 时请附版本、引擎、复现步骤和脱敏错误信息，移除令牌、私人路径及消息内容。

## 从源码构建

在 Windows x64 上准备 Visual Studio C++ 构建工具、Windows SDK、Rust stable（MSVC）、Node.js 22 与 npm，以及 WebView2 Runtime。在仓库根目录运行以下 PowerShell 命令。

```powershell
npm ci
npm run build
cargo build --release --locked
.\target\release\moduhelm.exe
```

桌面使用 Tauri 2、Dockview 与 Lexical，本地核心使用 Rust、Axum 与 SQLite。修改 `ui/desk` 下的桌面界面后，先重新执行前端构建，再编译 Rust，以便将新资源嵌入程序。

## 许可证

ModuHelm 项目代码采用 [MIT 许可证](LICENSE)。便携包中的 `THIRD_PARTY.txt` 列出第三方依赖声明。另行安装的引擎、模型权重和音频工具各自适用其原有许可。
