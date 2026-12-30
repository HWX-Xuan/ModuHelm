<p align="center">
  <img src="icons/icon.png" width="84" alt="ModuHelm">
</p>

<h1 align="center">ModuHelm 万象坞</h1>

<p align="center">
  由 Rust 核心驱动的可扩展 AI 工作平台 · 零脚本插件生态、并发 Agent、多模态分支与音频制作<br>
  <strong>Windows x64</strong> · v0.5.0 · MIT
</p>

<p align="center">
  <a href="#架构总览">架构总览</a> ·
  <a href="#v050-设计取舍">设计取舍</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#插件平台与创造模式">插件生态</a> ·
  <a href="docs/ARCHITECTURE.md">架构说明</a> ·
  <a href="docs/SECURITY.md">安全边界</a>
</p>

**ModuHelm v0.5.0** 已从桌面模型客户端重构为**四层解耦的可扩展 AI 工作平台**：独立的 Rust 核心（`45` 个模块，入口仅 82 行）统一承载状态存储、资源调度、Agent Harness 与 Extension Runtime；Tauri 桌面 Docking 外壳、隔离插件界面、独立原生窗口、CLI 与外部 Agent 全部经同一套本地 HTTP + SSE 事件流协议接入，底层操作系统原语收口于单一的平台门面 `src/platform.rs`。

<sub>由极其猫🐱Gemini Neon、龙娘🐲GPT 6.3 Astra、大肥鱼🐳Deepseek v4.1 flash 1214和能工智人强强联手（人除外），目前花费了10亿鲸元token，2-3个GPT Plus周额度，30% AI Pro周额度。希望你能喜欢！长期目标是跨平台！</sub>

<p align="center">
  <img src="docs/screenshots/workbench-overview.png" alt="ModuHelm 万象坞全景工作台与上下文管理" width="100%">
</p>
<p align="center">
  <sub>全景工作台：左侧会话检索与置顶管理、中间对话分支与本地文件链接、右侧上下文分析及底部硬件监视器。<br>注：以下所有界面截图中的模型名称与示例内容均为展示效果，非真实模型或内置权重。</sub>
</p>

## 架构总览

```text
┌──────────────────────────────────────────────────────────────────────┐
│  多端外壳与客户端                                                     │
│  Tauri Docking 桌面 · 隔离插件 iframe / 独立原生窗 · agent.cjs · /v1  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ 统一本地 HTTP + SSE (/api/events) + mh:// 资源 URI
┌───────────────────────────────▼──────────────────────────────────────┐
│  ModuHelm Rust Core 控制面 (service / routes / access / events / store)│
│  三层鉴权 · 256 槽共享 SSE 环 · SQLite WAL + FTS5 · 显存基线调度 · 上下文校准 │
├──────────────────────────────────┬───────────────────────────────────┤
│  Extension Runtime (插件运行时)   │  Agent Harness & 执行引擎         │
│  多文件包 v2 · SHA-256 远程目录   │  6 路只读并发 + 写入屏障 + 保序提交│
│  四表面 UI · 32 KiB 独立窗交接    │  多目录工作区 · FTS5 会话检索      │
│  声明式槽位 · UI Kit v1 · 统计聚合│  内置插件创造模式 · 本机/云端/语音  │
└──────────────────────────────────┴───────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│  Platform Services 平台门面 (src/platform.rs)                         │
│  files · process · notifications · credentials · ipc · sandbox       │
└──────────────────────────────────────────────────────────────────────┘
```

## v0.5.0 设计取舍

这些架构决定比功能列表更能说明 ModuHelm 是如何设计的。完整机制见 [架构说明](docs/ARCHITECTURE.md) 与 [安全边界](docs/SECURITY.md)。

| 设计取舍 | 工程落地与解决的问题 |
| --- | --- |
| **四层平台解耦与自描述能力面** | `src/platform.rs` 统一封装 OS 原语，以 `mh://local/default/{kind}/{id}` 标识资源、以 `GET /api/capabilities` 声明真实能力（含沙箱真假布尔值与并发支持）；外部先起 `--serve` 核心时桌面直接 `Core::attach` 接管窗口而不中断任务，同时为多端外壳与跨设备远程操控奠定协议基线 |
| **零安装脚本的插件平台** | 远程插件市场与 URL 安装仅静态解析 v2 JSON 包（≤8 MiB），以单次 `previewId` + 内容 SHA-256 锁定，**绝不执行 npm / postinstall**；更新源信任与执行信任分离，首次激活失败自动回滚到上一快照 |
| **四表面隔离与 32 KiB 视图交接** | 插件在 `sandbox="allow-scripts"` + 严格 CSP 下经 `/api/bridge`（≤128 KiB 白名单方法）与宿主通信，绝不接触管理令牌或 API Key；任意停靠面板可直接移出为隔离原生独立窗口并交接视图状态，无需申请 `widget.desktop` 权限 |
| **分级脱敏投影与按工作区授权** | Rust 侧 `src/statistics.rs` 统一聚合指标：L0 仅输出纯数值遥测（无标题/路径/模型名）；L1 工作区统计与跨会话概览按工作区路径哈希独立授权并对敏感标题自动掩码；Agent `full` 权绝不替代插件隐私授权 |
| **平台即开发环境（插件创造模式）** | 内置 `builtin-plugin-creator` 预设，Agent 通过 `plugin_get_schema` 实时读取宿主包规范与 `ModuHelm-UI Kit v1` 设计指南，经 `plugin_validate` 获结构化诊断后以 `plugin_install_preview` 提交单次提案，普通用户用自然语言即可产出合规插件 |
| **并发读、写屏障与无重复副作用** | `src/harness/*` 将连续只读工具自动 6 路并发，遇写入/终端/外部工具立即触发写入屏障并按 `commitSeq` 保序写回；核心崩溃重启进入 `interrupted` 强制人工局部核实，绝不自动重放未知副作用工具；执行证据与对话树投影严格分离 |
| **多目录受限沙箱与诚实安全边界** | 按工作区目录动态分配 Windows 能力 SID + `WRITE_RESTRICTED` + Low IL + Job Object，并在能力接口与文档中诚实标明 `read/network: not-isolated`、`appContainer: false` 与 UAC 静默提权状态 |
| **事件驱动的零空闲空转与资源防超卖** | 256 槽共享 SSE 环（慢读者无私有堆积）、无开发插件监听休眠、`idx_active_jobs` 部分索引、JSON 统一 `Cache-Control: no-store` 与按 `revision` 增量拉取让空闲磁盘归零；调度器按首次重叠基线 + RAII guard 防止多模型超卖显存 |

## 快速开始

1. 在 [GitHub Releases](https://github.com/HWX-Xuan/ModuHelm/releases/tag/v0.5.0) 下载 `ModuHelm-0.5.0-Windows-x64.zip` 和 `ModuHelm-0.5.0-SHA256.txt`，核对 SHA-256：

   ```powershell
   Get-FileHash .\ModuHelm-0.5.0-Windows-x64.zip -Algorithm SHA256
   ```

2. 完整解压，双击 **ModuHelm.exe**（需要 WebView2 Runtime，日常使用无需 Node.js；便携包未签名，不含模型权重、推理引擎或 FFmpeg）。
3. 按手头环境接入能力：

| 入口 | 做什么 |
| --- | --- |
| **扩展 → 插件市场** | 从 [HWX-Xuan/ModuHelm-Plugins](https://github.com/HWX-Xuan/ModuHelm-Plugins)（支持 GitHub 官方源与 jsDelivr 中国大陆镜像源）按需预览安装官方插件，或点 **+ 添加插件** 导入本地目录 / JSON 包 / 呼出创造模式 |
| **模型坞 → 添加模型** | 登记本地 `llama-server.exe` + GGUF 权重、本机 OpenAI 兼容 HTTP 服务，或从 [适配器接入指南](SDK/START-HERE.md) 接入自研运行器 |
| **设置 → 云端模型** | 接入 OpenAI、DeepSeek、OpenRouter、阿里云百炼、Kimi、MiniMax、Google Gemini 或自定义 OpenAI 兼容接口（配置存 `cloud.json`，密钥经 Windows DPAPI 加密） |

[v0.5.0 完整更新日志](CHANGELOG-0.5.0.md) · [官方插件仓库（ModuHelm-Plugins）](https://github.com/HWX-Xuan/ModuHelm-Plugins) · [开发者组件中心](docs/ui/index.html)

## 插件平台与创造模式

核心程序保持轻量，官方示范插件均托管在独立仓库 [ModuHelm-Plugins](https://github.com/HWX-Xuan/ModuHelm-Plugins)，由用户按需显式安装与信任：

- **`context-insights`（上下文洞察）**：基于 ModuHelm UI Kit v1 的自适应仪表盘，展示 12 项上下文分项、步进趋势、`p50/p95` 耗时、工作区 7/14/28 天用量热力图与跨会话概览卡片，支持 `/insights` 快捷入口与用户主动接管内置「上下文」按钮。
- **`jiqimao-widget`（极其猫桌面挂件）**：12 态星光小猫立绘与动图挂件，支持应用内直拖贴边翻面、交互音效、声明式设置与独立桌面窗。
- **`stats`（Local text statistics）**：受限子进程 MCP / JSON-RPC 外部工具最小参考范本。

在会话模式切到 **预设 → 插件创造模式**，直接描述想要的小工具或面板，Agent 即可自主查阅 Schema 与设计规范、在工作区生成源码、通过结构化自检并向你提交安装预览卡片。

## Agent 工作流、多模态与桌面体验

- **Agent Harness（`directory` 默认 / `read` / `full` / `custom`）**：支持单会话最多 32 个授权目录与会话级临时授权根；内置 SQLite FTS5 中文与代码路径全文检索（`session_search` 默认仅限当前工作区，跨区需审批）；提供 `edit_file` 精确替换、正则搜索、跨轮 `imageDir` 延续、外部 MCP 工具按需加载、`Enter` 排队 / **插话** 与独立思考计时。
- **云端多模态与文件协作**：思考强度滑块支持按配置顺序调节（含可选 `Fast` 映射与 `Ultra` 动效）；拖放、粘贴或选择最多 8 个任意文件/图片作为行内胶囊混排，Agent 可通过 `read_image` 局部原像素放大；回复中的本地文件链接左键直接打开（脚本/可执行文件降级为资源管理器定位），右键支持复制文件（CF_HDROP）、复制路径与定位。
- **分支对话、多模型对比与音频制作**：支持原位编辑提问生成 `x / y` 分支、双模型并排对比、会话置顶/归档/未读/快速定位条、后台回复与审批系统通知、底部 CPU/RAM/GPU 实时监视，以及多角色配音、ASR 转写与多轨音频时间线（需另备 `voice-studio` 环境与 FFmpeg）。

> [!IMPORTANT]
> Agent 在 **工作区内修改** 下以 Windows 受限令牌约束写入，但**读取与网络未隔离**，且 Windows UAC 静默提权不受当前沙箱阻断；**完全权限**不加目录、沙箱与工具审批限制；普通 **聊天** 模式不注入默认提示词、不执行工具。完整安全声明见 [docs/SECURITY.md](docs/SECURITY.md)。

### 界面一览

| 扩展中心与多源添加插件 | 上下文洞察 v2.1.0 与应用挂件 |
| :---: | :---: |
| ![添加插件](docs/screenshots/v0.5.0/plugin-market-and-add.png) | ![上下文洞察与挂件](docs/screenshots/v0.5.0/context-insights-and-widget.png) |

| 模型坞 · 本机与云端统一管理 | 双模型并排对比 |
| :---: | :---: |
| ![模型坞](docs/screenshots/model-dock.png) | ![双模型对比](docs/screenshots/dual-compare.png) |

<sub>注：截图中的模型名称、参数与示例内容均为界面展示效果，非真实模型。</sub>

**常用快捷键**　`Ctrl + Shift + P` 命令面板（含插件命令），`Ctrl + L` 模型列表，`Ctrl + Enter` 确认加载，`Ctrl + 单击新建` 沿用当前类别与模型，`Ctrl + W` 关闭标签并保留记录，`Enter` 发送，`Shift + Enter` 换行。

## 给开发者与外部 Agent

桌面、CLI、插件与外部适配器共用同一个本地核心。独立无头运行使用 `.\ModuHelm.exe --serve`（默认 `127.0.0.1:17846`，可通过 `MODUHELM_HOME` 与 `MODUHELM_PORT` 隔离多实例）；便携包内的 `agent.cjs` 需要 Node.js 20+：

```powershell
node .\agent.cjs state
node .\agent.cjs providers
node .\agent.cjs engines
node .\agent.cjs show
```

| 文档与契约 | 内容 |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 四层架构、45 个 Rust 模块布局、八大核心机制、SSE 环与跨平台移植耦合清单 |
| [docs/SECURITY.md](docs/SECURITY.md) | 威胁模型、三层鉴权、插件沙箱与供应链校验、多目录 ACL、明确不隔离项与 Linux 安全等价 |
| [SDK/docs/BACKEND-V2.md](SDK/docs/BACKEND-V2.md) | 插件包 v2、声明式设置、更新回滚、创造模式与后端接口契约 |
| [SDK/docs/UI-SLOTS.md](SDK/docs/UI-SLOTS.md) | `contributions.v2` 槽位、内置入口接管、会话绑定与原生独立窗口 |
| [SDK/docs/UI-KIT.md](SDK/docs/UI-KIT.md) | ModuHelm-UI Kit v1 注入同步与 [脱敏只读统计接口](SDK/docs/HOST-ENV.md) |
| [SDK/docs/PLUGIN-CATALOG.md](SDK/docs/PLUGIN-CATALOG.md) | 官方索引源、镜像模板、单次预览 SHA-256 校验与更新协议 |
| [SDK/START-HERE.md](SDK/START-HERE.md) · [AGENT-API.md](AGENT-API.md) | 推理引擎适配器接入与完整 HTTP / OpenAI / Agent Harness API |
| [docs/ui/index.html](docs/ui/index.html) | 离线开发者组件中心（14 组、43 个示例，六套主题与 L0–L5 层级；规范见 [基础](docs/ui/BASIC.md) / [推荐](docs/ui/RECOMMENDED.md)） |

### 从源码构建

在 Windows x64 上准备 Visual Studio C++ 构建工具、Windows SDK、Rust stable（MSVC）、Node.js 22 与 WebView2 Runtime：

```powershell
npm ci
npm run build
cargo build --release --locked
.\target\release\moduhelm.exe
```

前端由 `ui/desk/build.cjs` 将 27 个模块、24 枚插件白名单 Lucide 图标、esbuild 打包的 Markdown / Lexical 编辑器与 Dockview 合并为单文件 `dist/desk.html` 并由 `include_str!` 嵌入 Rust 二进制；修改 `ui/desk/` 后请先执行 `npm run build` 再编译 Rust。

## 长期路线图

- **v0.5.x 插件与安全深化**：开放消息操作区 / 输入区等更多 UI 槽位、插件发布者签名、更细粒度的活动分析权限与安全边界加固。
- **超长上下文内核**：引入分层上下文折叠与按需召回内核，面向超长多轮协作会话。
- **跨平台外壳与跨端互联**：基于 `src/platform.rs` 门面与解耦核心协议，Windows 首发稳定后依次推进 Linux（Ubuntu）、Android 手机（简洁外壳）与平板（完整 Docking 外壳，功能不阉割）、macOS 及 iOS / iPadOS，并逐步支持局域网 / 公网手机远程操控桌面核心。

## 数据目录、备份与许可

默认数据目录为 `%LOCALAPPDATA%\ModuHelm`（`console.sqlite`、`cloud.json`、`plugin-data/`、`jobs/`、`token`、`startup.log`）。关闭主窗后程序驻留托盘继续后台任务；备份前请结束任务并从托盘退出。本地会话历史与全文索引未加密，请勿将本机端口暴露到公网。

代码采用 [MIT 许可证](LICENSE)，便携包中的 `THIRD_PARTY.txt` 列出第三方依赖声明；另行安装的引擎、模型权重、插件与音频工具适用其各自许可。
