# ModuHelm 架构说明

> 面向想理解 v0.5.0 平台架构、编写插件/适配器或把核心移植到其他平台的开发者。事实依据为 **v0.5.0** 真实源码（`src/` 下 45 个模块、`ui/desk/` 27 个模块与 `SDK/`）。

## 1. 总体分层：从桌面应用到平台架构

v0.5.0 将原先集中在单文件的实现拆分为**四层解耦架构**（入口 `src/main.rs` 仅 82 行）：

1. **多端外壳与客户端**：Tauri 桌面 Docking 外壳（`src/viewer.rs` + `ui/desk/`）、隔离插件 iframe 与独立原生插件窗口（`src/bridge.rs`）、CLI / 外部 Agent（`agent.cjs` / SDK）以及 OpenAI 兼容 `/v1` 客户端。
2. **Core 控制面**：`src/service.rs` 组装 `Core`（`Arc<Core>` 即 `App`），由 `src/routes.rs` 提供 HTTP 控制面、`src/access.rs` 执行三层鉴权、`src/events.rs` 提供统一 SSE 事件环、`src/store.rs` 管理 SQLite WAL 持久化。
3. **双运行时引擎**：
   - **Extension Runtime**（`plugins.rs`、`package.rs`、`bridge.rs`、`slots.rs`、`settings.rs`、`updates.rs`、`remote.rs`、`statistics.rs`、`rpc.rs`）：承载多文件插件包 v2、远程索引源、四表面隔离 UI、声明式槽位、UI Kit v1、脱敏统计与外部 MCP 工具子进程。
   - **Agent Harness & 推理执行引擎**（`harness.rs` + `harness/{policy,registry,execute,commit,approval,creator}.rs`、`search.rs`、`runtime.rs`、`scheduler.rs`、`engines.rs`、`cloud.rs`、`catalog.rs`、`context.rs`、`conversations.rs`、`images.rs`、`voice.rs`）。
4. **Platform Services 平台门面**（`src/platform.rs`）：显式将 OS 相关能力绑定为 `files`、`process`、`notifications`、`credentials`、`ipc`、`sandbox`、`WindowSlot` 与 `monitor`，避免 API 路由和业务逻辑直接耦合 Win32。

```mermaid
flowchart TB
  subgraph L1[Layer 1 · 多端外壳与客户端]
    Desk[Tauri 桌面 Docking 外壳\nviewer.rs + ui/desk]
    PlugUI[隔离插件 iframe & 独立原生窗\nbridge.rs]
    CLI[agent.cjs / SDK / 外部 Agent]
    V1[OpenAI 兼容 /v1 客户端]
  end

  subgraph L2[Layer 2 · Core 控制面]
    Routes[Axum HTTP 路由 routes.rs\n24 MiB 载荷上限 · JSON no-store]
    Auth[三层 Principal 鉴权 access.rs\nBearer / 命名管道管理 / 受限客户端]
    Bus[统一 SSE 事件总线 events.rs\n256 槽共享环 · Last-Event-ID · stream.gap]
    Store[(SQLite WAL + FTS5\nstore.rs / conversations.rs / search.rs)]
    Sched[资源准入调度 scheduler.rs\n显存基线预留 · RAII Guard]
    Ctx[上下文预算与实测校准 context.rs]
  end

  subgraph L3[Layer 3 · 双运行时引擎]
    Ext[Extension Runtime\nplugins / package / bridge / slots\nsettings / updates / remote / statistics / rpc]
    Har[Agent Harness & 推理\nharness/* · runtime · engines\ncloud · images · voice]
  end

  subgraph L4[Layer 4 · Platform Services 门面 platform.rs]
    Plat[files · process · notifications · credentials · ipc · sandbox · hardware\nResource URI mh://local/default/kind/id · GET /api/capabilities v3]
  end

  Desk & CLI & V1 --> Routes
  PlugUI -->|/api/bridge| Routes
  Desk & CLI -.->|SSE| Bus
  Routes --> Auth --> Ext & Har & Store & Sched & Ctx
  Ext & Har --> Bus & Store & Plat
  Sched --> Har
  Har --> Ctx
```

## 2. 进程启动、单实例与 Attach 模式（`src/main.rs`、`src/service.rs`、`src/viewer.rs`）

数据目录由 `MODUHELM_HOME` 指定（默认 `%LOCALAPPDATA%\ModuHelm`），监听端口由 `MODUHELM_PORT` 指定（默认 `17846`，仅绑定 `127.0.0.1`）。

| 启动形态 | 行为 |
| --- | --- |
| 普通启动 | `single_instance_claim` 抢占每 `(home, port)` 单实例锁；若已有桌面在运行，调用 `activate_existing_viewer` 唤起已有窗口并退出 |
| `--background` | 隐藏主窗启动，保留系统托盘与系统通知 |
| `--serve` | 纯无头核心，不占桌面单实例锁，供外部 Agent、自动化脚本或隔离测试先行启动 |

若端口已被无头 `--serve` 核心占用，桌面经 `core_alive` 校验 `token` 存活后走 `Core::attach` 直接拉起前端窗口接入既有核心，不中断运行中的任务；桌面侧的 `/api/window` 窗口控制命令会经 `viewer.rs` 本地回传给实际持有窗口的进程。核心启动时会同步初始化 `platform::ipc::listen`（命名管道管理通道）、`plugins::init`、`plugins::watch` 后台协程、异步 `search::backfill` 全文索引回填以及 `platform::monitor` 硬件监控。

## 3. 三层鉴权、资源 URI 与统一 SSE 事件流

### 3.1 结构化资源 URI 与能力发现（`src/platform.rs`）

- 平台内部统一使用不透明资源引用：`mh://local/default/{root,plugin,job,run,session,provider,widget,adapter}/<id>`，`Resource::parse` 严格拒绝 `..`、空段、非法字符与非本机前缀。
- `GET /api/capabilities`（协议 v3）向任意客户端自描述宿主身份（`ExecutionHost { id, os, remote }`）、工作区、沙箱真实布尔标志（`token: "write-restricted-low"`、`appContainer: false`、`networkIsolated: false`、`readIsolated: false`）、并发工具能力与扩展平台支持矩阵（`packageVersions: [1, 2]`、`ui: ["panel", "web"]`、`transports: ["jsonrpc-stdio", "mcp-stdio"]`）。

### 3.2 三层 `Principal` 鉴权（`src/access.rs`、`src/routes.rs`）

- **`Principal::Local { manager: false }`**：`Authorization: Bearer <64位十六进制token>`（校验 `Origin` 等于本机 `base`，使用 `secret_matches` 常量时间比较）。
- **`Principal::Local { manager: true }`**：额外携带 `X-ModuHelm-Management`。该密钥从命名管道 `\\.\pipe\ModuHelm-admin-<port>` 一次性注入主窗内存（`window.__mhAuthorize`），调用后删除，绝不落盘到前端或透传给插件 iframe。
- **`Principal::Client(id)`**：通过 `POST /api/clients` 签发 `<id>.<64位secret>`，仅能在声明的 `mh://...` 资源范围内访问 `/api/identity` 与 `/api/resources/{kind}/{id}`，支持随时吊销。

### 3.3 统一 SSE 事件总线（`src/events.rs`）

`events::Bus` 维护一个固定 **256 槽** 的全局共享环形缓冲区（`watch::Sender<()>` 唤醒），**慢消费者不持有私有队列**，避免内存无限增长。每条事件携带统一信封 `{ schemaVersion: 1, id, seq, timestamp, type, hostId, workspaceId, sessionId, runId, source, data }`；客户端断线后凭 `Last-Event-ID` 或 `?after=` 续订，若落后超过环形窗口则下发 `stream.gap` 提示重新拉取快照。

## 4. 数据布局（`src/store.rs` 等）

`console.sqlite` 运行于 WAL 模式（16 MiB 页缓存 + `idx_active_jobs` 部分索引）：

| 存储 | 内容 | 负责模块 |
| --- | --- | --- |
| `records(bucket, id, value)` | 设置、模型、引擎、插件快照、受限客户端、审批、记忆、用量锚点、时间线、Harness 运行记录、DPAPI 加密云端凭据 | `src/store.rs` |
| `conversation_sessions` / `conversation_nodes` / `conversation_deletions` / `conversation_usage` | 会话树投影（用户提问 + 最终回复、分支指针与用量） | `src/conversations.rs` |
| `session_fts` | SQLite FTS5 全文检索虚拟表（中文单/双字切分 + 代码路径字面索引） | `src/search.rs` |
| `attachment_blobs` / `conversation_attachments` / `image_dirs` | 图片原图/预览/缩略图双层库与会话临时图片目录映射 | `src/images.rs` |
| `cloud.json` / `cloud.last-good.json` | 声明式云端提供商与模型配置（不含明文密钥） | `src/catalog.rs` |
| `plugin-data/<store>/data.json` | 按插件 store 隔离的受保护键值持久化目录（每插件上限 64 KiB） | `src/bridge.rs` |
| `jobs/`、`sandbox-tmp/`、`webview/`、`widget-webview/` | 任务日志与产物、受限终端隔离临时目录与跨轮图片目录、主/挂件 WebView2 数据目录 | `src/service.rs`、`src/wsandbox.rs` |

## 5. 八个核心机制详解

### 5.1 Extension Runtime：多文件包 v2、四表面 UI 与 32 KiB 视图交接

- **打包与校验（`src/package.rs`、`src/plugins.rs`）**：支持 `schemaVersion` 1/2，每包上限 256 文件 / 单文件 4 MiB / 总解码 8 MiB；严格禁止隐藏项、重解析点、大小写冲突与 `__host/` 路径；返回面向人和 Agent 的结构化错误数组 `{ code, path, expected, actual, allowed, hint }`。
- **远程目录与自动回滚（`src/remote.rs`、`src/updates.rs`）**：内置官方索引源与 jsDelivr 镜像模板，仅拉取静态 HTTPS JSON（禁跳转），下载后颁发一次性 `previewId` 并锁定真实内容 SHA-256；升级时仅在新增权限时要求确认，激活后等待前端 `activation.result`，首次加载或工具执行失败自动回滚到 `previous` 快照。
- **四表面模型（`src/bridge.rs`、`src/slots.rs`）**：区分 `Dock`、`AppWidget`、`DetachedPanel`、`DesktopWidget`；`contributions.v2` 声明槽位（`new-menu` / `session-toolbar` / `topbar` / `statusbar` / `command`，24 枚 Lucide 图标白名单），入口接管（如 `session.context`）由宿主持久化偏好控制；停靠面板可移出为隔离原生窗口，经 260ms 握手无损交接 ≤32 KiB 视图状态，关闭后自动重新停靠。
- **UI Kit v1 与分级统计（`src/statistics.rs`）**：声明 `uiKit: { name: "moduhelm", version: 1 }` 的插件由宿主注入版本化 `__host/ui/v1/{moduhelm.css,bootstrap.js}` 并同步六套主题与减动效；Rust 侧统一计算当前会话/工作区统计，L0 仅输出纯数值，L1 的 `statistics.workspace.read` 与 `sessions.metadata.read` 按工作区路径哈希单独授权且对会话标题自动掩码。
- **外部 MCP 工具（`src/rpc.rs`）**：在 `Low IL + WRITE_RESTRICTED + Job Object` 子进程中按 `jsonrpc-stdio` / `mcp-stdio` 运行已授权脚本，结果强制标 `trust: "untrusted_data"`。

### 5.2 Agent Harness：并发只读批次、写入屏障与创造模式（`src/harness/*`）

- **子模块职责**：`policy.rs`（权限归一化、路径解析与参数校验）、`registry.rs`（工具包与 Schema）、`execute.rs`（批次准备与并发调度）、`commit.rs`（保序写回与取消补齐）、`approval.rs`（越界审批与会话级授权根）、`creator.rs`（`plugin_get_schema` / `plugin_validate` / `plugin_install_preview` / `plugin_install` / `plugin_dev_reload` / 日志诊断）。
- **并发与写屏障**：单批次内连续只读工具自动受控并发（默认 6 路，可配 1–8）；一旦遇到写文件、终端或外部工具即设写入屏障，串行审批与执行，最终按 `commitSeq` 递增写回消息历史；取消或中断时补齐明确错误 / `CANCELLED`，崩溃恢复进入 `interrupted` 强制用户核实未知副作用。
- **多根工作区与跨轮 `imageDir`**：单会话支持最多 32 个授权目录与会话级临时授权根，受限终端按目录分配独立能力 SID 并在退出时回收 ACE；`images::existing_dir` 在同一会话的后续纯文本追问中自动恢复本会话图片目录的只读授权并显式写入运行提示。

### 5.3 执行证据与对话投影分离（`src/conversations.rs`）与 FTS5 检索（`src/search.rs`）

Agent 的 `jobs` 与 `harness_runs` 是执行证据，会话树是面向用户的投影：每个节点只保留「一条提问 + 一条最终回复」，重建对话时绝不把旧工具 JSON 塞回上下文。`search.rs` 为节点实时维护 FTS5 中文单/双字与代码路径索引，编辑分支保留历史命中，删除会话在事务内同步清除索引。

### 5.4 模型 / 引擎 / 实例三层解耦（`src/runtime.rs`、`src/params.rs`）

实例完全由实时运行态派生（`hosted` / `partial` / `connect` / `stateless`），绝不持久化成「假模型」；`fingerprint` 对路径与加载参数做哈希决定实例复用；`src/params.rs` 是前后端参数校验的单一真相。

### 5.5 调度器：预分配基线防超卖（`src/scheduler.rs`）

准入锁仅在「采样 → 检查 → 预留」极短临界区持有，加载过程不持锁；`Claim` 记录首次重叠前的 `gpu_start` / `ram_start` 基线，按 `min(当前采样, 基线 - 已预留)` 准入，配合 RAII `Reservation` 与 `StreamLease` 防止滞后采样导致显存超卖。

### 5.6 上下文预算与实测锚点校准（`src/context.rs`）

所有请求前估算明确标 `estimated: true` 并分 12 项细粒度统计；`record_anchor` 以会话前缀指纹记住最近一次上游实测 `usage`，`calibrate` 反推校正后续预测；分层压缩只作用于本次请求视图，原始消息树完整保留。

### 5.7 事件驱动的零空转空闲架构（`src/plugins.rs`、`src/store.rs`、`src/routes.rs`、`ui/desk/*`）

- 无开发模式插件时 `plugins::watch` 挂起等待 `Notify`，零磁盘唤醒；启用开发插件时仅做轻量目录元数据比对。
- SQLite `idx_active_jobs` 部分索引避免空闲查询扫历史表；`routes.rs::js` 为全部 JSON 响应附带 `Cache-Control: no-store` 彻底阻断 WebView2 HTTP 磁盘缓存写入；前端 `harnessPoll` 按 `revision` 变化触发并配合自适应空闲退避轮询。

### 5.8 语音常驻 worker（`src/voice.rs`）

按 `(model, task-kind)` 维护常驻 Python worker，复用已加载权重并按空闲策略释放，显著降低连续配音与转写延迟。

## 6. 前端构建与渲染（`ui/desk/build.cjs`）

`npm run build` 依次运行 `tsc --noEmit`、`vite build` 与 `node ui/desk/build.cjs`：

- `dist/index.html`：Vite 单文件打包的 `/classic` 轻量入口；
- `dist/desk.html`：合并 27 个模块化 JS、11 个 CSS、esbuild 打包的 Markdown / Lexical Composer Kit、`SDK/schema/slots.v1.json` 驱动生成的 24 枚 Lucide 图标白名单、内联 Base64 KaTeX 字体与 Dockview；**不再内嵌任何官方插件包**。
- 可复用设计体系位于 `docs/ui/`（14 组 43 个离线示例、六套主题与 L0–L5 交互层级），并同步服务于插件可选的 **ModuHelm-UI Kit v1**。

## 7. 平台耦合清单（跨平台移植参考）

v0.5.0 已将 OS 绑定集中到 `src/platform.rs` 门面，全仓约 1.97 万行 Rust 中绝大部分已平台无关，迁移 Linux / Android / macOS / iOS 时只需替换以下平台后端：

| 模块 | Windows 依赖 | 移植替代方向 |
| --- | --- | --- |
| `src/platform.rs` | 重新导出 Windows 绑定并上报 `ExecutionHost` | 按 `#[cfg(target_os = ...)]` 切换平台实现 |
| `src/security.rs` | SDDL ACL、DPAPI、命名管道管理通道 | Unix `0700/0600` + keyring / Android Keystore + UDS (`SO_PEERCRED`) |
| `src/wsandbox.rs` | `WRITE_RESTRICTED` 令牌、按根能力 SID、Job Object | Linux Landlock / bubblewrap + cgroup；移动端依托应用沙箱 |
| `src/native.rs` | Win32 消息窗与气球通知 | `notify-rust` / Tauri Notification / 平台原生通知 |
| `src/local.rs` | 文件属性、`ShellExecuteW`、CF_HDROP | `symlink_metadata` + `xdg-open` + Wayland/X11/移动端共享表单 |
| `src/pixels.rs` | WIC 解码与 EXIF 旋转 | `image` crate 或平台原生解码器 |
| `src/hardware.rs`、`src/desktop.rs`、`src/viewer.rs` | PowerShell / GPU 采样、原生文件选择器、`explorer.exe` | `/proc` / `sysfs`、XDG Portal / 平台文件选择器 |

安全语义的等价映射见 [SECURITY.md](SECURITY.md#9-跨平台移植时的安全等价)。

## 8. 核心接口速查

完整契约见 [AGENT-API.md](../AGENT-API.md)、[SDK/docs/BACKEND-V2.md](../SDK/docs/BACKEND-V2.md) 与 `GET /api/capabilities`。

| 路径 | 用途 |
| --- | --- |
| `GET /api/capabilities`、`GET /api/state` | 平台能力自描述（v3）与核心状态发现快照 |
| `GET /api/events` | 统一 SSE 事件总线（`Last-Event-ID` 续订与 `stream.gap`） |
| `POST /api/clients`、`GET /api/identity`、`GET /api/resources/{kind}/{id}` | 受限客户端签发/吊销与资源作用域访问 |
| `POST /api/plugins`、`POST /api/plugin-dev/*` | 插件包 v2、市场目录、镜像源、槽位、独立窗、设置、更新回滚与工作区隐私授权 |
| `POST /api/bridge` | 隔离插件 iframe 受限 RPC 通道（仅验 `instance`，不透传管理权） |
| `POST /api/sessions/search` | SQLite FTS5 全会话中文与路径字面检索 |
| `POST /api/harness/runs` 等 | Agent 多目录运行、并发批次、审批、预设、记忆与插件创造模式 |
| `POST /v1/chat/completions` | OpenAI 兼容流式/非流式对话入口 |
