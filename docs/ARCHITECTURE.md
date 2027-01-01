# ModuHelm v0.6.0 架构说明

[English](ARCHITECTURE.en.md)

[产品与长期决策](VISION.md) · [运行时序与数据流](RUNTIME.md) · [安全边界](SECURITY.md) · [Agent API](../AGENT-API.md) · [SDK](../SDK/START-HERE.md)

**阅读范围**为 Windows x64 发布基线。万象坞让桌面用户与外部 Agent 操作同一批模型、会话和任务。Rust Core 负责执行和持久化，工作台组织窗口，Harness 编排模型与工具，插件按授权提供界面或工具。它们目前组成一个共享状态的模块化单体。下文按实际调用关系说明。

## 1. 谁调用谁

箭头表示主要调用方向，虚线标出进程或平台耦合。方框用于区分职责，实际进程边界随启动模式变化。

```mermaid
flowchart TB
  CLI["外部 Agent / CLI / MCP"] -->|本机 HTTP| API["routes + access"]
  UI["Tauri 中的桌面工作台"] -->|HTTP / 订阅事件| API
  P["插件网页 iframe"] -->|postMessage| HOST["可信宿主页或独立窗口转发器"]
  HOST -->|实例凭据| B["Bridge /api/bridge"]
  API -->|运行和审批| H["Harness"]
  API -->|提交作业| J["作业 / 上下文 / 调度"]
  H -->|内部模型作业| J
  H -->|已授权工具| RPC["RPC 受限子进程"]
  H -->|创造工具| EXT["插件与包管理"]
  API -->|管理身份| EXT
  EXT -->|激活与失效| B
  API -->|部分 v1 直连请求| UP["上游模型服务"]
  J --> E["本地引擎 / 语音 worker / exec"]
  J --> UP
  H --> C["共享 App / Core 状态"]
  J --> C
  EXT --> C
  B --> C
  C --> DB[("SQLite 与本地文件")]
  C -.快照与事件.-> W["Tauri / Windows"]
  API -.窗口动作与文件操作.-> W
  B -.挂件与独立面板.-> W
```

- **工作台**由 `ui/desk/` 的脚本、样式和 Dockview 组成。会话可并排、切换、分支，工作台预设保存窗口组合。选择模型、对比布局、部分参数和视图偏好仍由前端管理。外部 Agent 可提交本机语义动作。桌面偏好决定是否展示，回执记录执行结果。
- **Core** 的 `App = Arc<Core>` 同时持有数据库、调度器、子进程、事件与插件运行状态。窗口句柄由显示端管理。模块通过共享对象直接协作。`routes.rs` 除鉴权和分派外，还处理模型登记、状态聚合和部分系统操作。
- **Harness** 以持久的运行记录组织多次模型作业、工具批次和审批。普通聊天不走工具循环。创造模式的 `plugin_get_schema` 等是宿主内置工具，外部插件工具另经 `rpc.rs`，两者授权路径不同。
- **插件**通过宿主声明贡献。网页只经消息转发访问 Bridge。工具按次启动受限进程。槽位可改变入口的显示和路由，接管「上下文」按钮不会替换 `context.rs` 中的预算算法。

## 2. 同一个 Core，三种启动方式

| 方式 | 谁在运行 | 影响 |
| --- | --- | --- |
| 常规桌面 | 新实例通常在同一进程内运行 Core 和 Tauri | 重复启动时优先唤起已有桌面 |
| `--background` | 隐藏窗口并提供托盘，随包 CLI 可按需拉起 | 仍具备桌面运行条件 |
| `--serve` | 单独提供回环 HTTP 服务 | 后续桌面可附着，Core 本身没有主窗口 |

每个数据目录有且只有一个写入 Core，换端口也无法绕过目录写锁。独立桌面通过回环 API、快照和可回放事件附着，不打开 SQLite。桌面心跳和回执关联当前 Core 实例与显示端身份。断开独立桌面不会取消受管任务。应用内面板可随桌面使用，原生桌面挂件与独立插件面板仍要求同进程模式。

`routes.rs` 提供工作台、经典入口和独立恢复页。窗口加载回环地址，Tauri 的 frontendDist 为空列表，前端构建结果只嵌入一次。

入口见 [service.rs](../src/service.rs)、[store.rs](../src/store.rs)、[viewer.rs](../src/viewer.rs) 和 [bridge.rs](../src/bridge.rs)。

## 3. 控制与信任

- 本机监听默认为 `127.0.0.1:17846`。本机 Bearer 已经拥有广泛操作权。特定管理操作另验管理头。受限客户端只获得明确资源范围内的读取或事件权限。
- 插件网页使用独立实例通道。安装、启用、执行信任、能力授权和工作区隐私授权分开处理。Windows 受限工具进程的读取与网络仍未隔离。自定义 exec 引擎需要独立审查。
- `GET /api/capabilities` 返回运行环境和部分接口清单。`mh://local/default/{kind}/{id}` 目前限制为本机默认工作区。URI 可解析、客户端可读取、事件可订阅是三种不同的判断。`remoteDevices` 为 false。
- `GET /api/events` 是有限的 SSE 事件流。桌面也按修订号拉取状态、轮询任务和运行增量。CLI 通用请求读取 JSON。断线或收到 `stream.gap` 后需要重新获取快照。

具体的身份、权限差异、凭据处理和不隔离项见[安全边界](SECURITY.md)。

## 4. 模型、引擎和实例

模型记录描述用户选择的能力。引擎记录描述运行或接入方法。实例视图根据模型和引擎计算驻留状态、就绪性和可用动作。已有服务只连接或探测，受管进程支持启动与回收，声明式 `exec` 适配器每次作业启动短进程，没有常驻权重。语音任务可按模型和任务类别复用 Python worker。

`runtime.rs` 校验适配器，`engines.rs` 按已知任务类型分派。现版 `multimodal` 可进入聊天路径。能以脚本调用自研模型，并不保证所有新输入输出都有原生编辑器。参数解析按会话与目标区分引擎和模型修订，记录各层来源。全局 Schema 作为兼容视图保留。加载请求已提交和引擎实际采用分别记录。

### 可替换范围

| 组件 | 扩展边界 |
|---|---|
| 能力提供者、外部 Harness | 由管理端单独信任原生程序。前者按契约管理作业与产物，后者按会话绑定代次，Core 控制审批、取消和模型调用 |
| 服务、上下文与调度 | 声明式服务按契约和授权代次组合。上下文引擎选择折叠和召回候选，Core 核实引用与预算。调度建议受宿主并发和内存限制 |
| 工作台与插件 | 模板分离可分享声明和本机绑定。日常外壳为隔离页面，宿主保留恢复入口。Ed25519 验签、公钥固定与执行授权分开 |

见[能力契约](../SDK/docs/CAPABILITIES.md)、[服务与上下文](../SDK/docs/STAGE-DE.md)和[恢复示例](../SDK/examples/recovery/README.md)。

## 5. 状态放在哪里

默认数据根为 `%LOCALAPPDATA%\ModuHelm`，可用 `MODUHELM_HOME` 指定专用目录。备份前结束任务并完全退出相关进程。

| 位置 | 内容与边界 |
| --- | --- |
| `console.sqlite`，WAL 模式 | `records` 按 bucket 保存模型、引擎、作业、运行、审批、记忆、用量、插件快照、`plugin_settings`、`plugin_ui`、客户端和受保护的云端凭据等 |
| 同库会话表 | `conversation_sessions`、`conversation_nodes`、`conversation_deletions`、`conversation_usage` 维护会话树、分支和用量。完整工具执行证据保留在运行记录 |
| 同库检索与附件表 | `session_fts` 支持字面检索。`attachment_blobs`、`conversation_attachments` 和 `image_dirs` 管理附件、关联及临时图片目录映射 |
| `cloud.json`、`cloud.last-good.json` | 云端服务声明和恢复副本。密钥来自 DPAPI 保护的记录或受支持的环境变量 |
| `plugin-data/<store>/data.json` | 插件独立键值数据，上限 64 KiB。卸载后保留，重装不自动继承 |
| `jobs/`、`sandbox-tmp/` | 任务日志与产物、受限终端共享临时区及跨轮图片目录。临时区不适合存放秘密 |
| `webview/`、`widget-webview/`、前端 localStorage | WebView 数据、布局及部分本地偏好。仅复制数据库无法完整迁移工作台 |
| `token`、`startup.log` | 本机访问凭据与启动诊断。分享日志时检查敏感信息 |

## 6. 平台耦合和演进边界

`platform.rs` 集中了部分类型、别名、平台能力和资源解析。移植需要逐项核实下列调用。

| 耦合点 | 主要位置 |
| --- | --- |
| Tauri 句柄、窗口、原生通知、拖放与监视器 | `viewer.rs`、`viewer/surfaces.rs`、`native.rs`、`platform.rs` |
| Explorer、PowerShell、文件定位与路径规则 | `routes.rs`、`search.rs`、`harness.rs` |
| 命名管道、ACL、受限令牌和进程树 | `security.rs`、`wsandbox.rs`、`rpc.rs` |
| Windows 凭据和代理行为 | `cloud.rs`、`catalog.rs`、`remote.rs` |

未来计划把官方功能逐步开放为可替换实现，让宿主保留生命周期、授权、恢复、服务发现、资源控制、数据归属和基础 Agent 入口。详见[目标架构及未决事项](VISION.md)。具体调用过程见[运行时序](RUNTIME.md)。
