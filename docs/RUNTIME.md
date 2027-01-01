# v0.6.0 关键运行链路

[English](RUNTIME.en.md)

[架构总览](ARCHITECTURE.md) · [权限和例外](SECURITY.md) · [外部调用](../AGENT-API.md) · [插件契约](../SDK/docs/BACKEND-V2.md)

图中只画主要路径。启动图中的参与者表示逻辑角色，桌面和服务可以在同一进程。

## 1. 启动与鉴权

```mermaid
sequenceDiagram
    participant U as 桌面或本机客户端
    participant S as service
    participant C as 监听中的 Core
    participant M as 本机管理管道
    U->>S: 启动并选择数据根和端口
    alt 新 Core 获得回环端口
        S->>C: 打开存储、恢复记录、初始化插件与监听
        C->>M: 启动当前 Core 的管理通道
    else 普通桌面发现同一数据根的运行实例
        S->>U: 唤起已有窗口或附着到已有 Core
    end
    U->>C: Bearer 请求本机状态
    C-->>U: 按身份返回结果
    opt 需要管理身份的可信本机请求
        U->>M: 获取本次 Core 的管理凭据
        M-->>U: 仅在可信进程内保留
        U->>C: Bearer 加管理头
        C-->>U: 路由校验后返回结果
    end
```

主窗口和受信子窗口通过宿主初始化脚本获得管理能力。CLI 经命名管道按需获取。受限客户端和插件网页不走上图的管理分支。无窗口 Core 附着桌面时窗口桥只代理部分动作。详见 [service.rs](../src/service.rs)、[viewer.rs](../src/viewer.rs)、[access.rs](../src/access.rs)、[routes.rs](../src/routes.rs)。

每个数据目录只允许一个写入者。独立桌面读取 `GET /api/jobs?snapshot=1` 的 instance、cursor、jobs，再从 cursor 订阅事件。重复事件触发复查，遇到 stream.gap 或实例变化重新读取快照。附着端 detach 仅关闭显示端。普通同进程窗口关闭时隐藏到托盘。无显示端的展示动作返回 no_ui。

## 2. 从一次输入到模型结果

| 入口 | 主要路径 | 用户应当看到什么 |
| --- | --- | --- |
| 桌面普通聊天 | `desktop.js` 构建请求 → 作业提交 → 上下文规划 → 调度与引擎 | 作业、回复及会话分支，不执行 Agent 工具 |
| Agent 或预设 | `harness::start` → 一次或多次内部聊天作业 → 工具批次与审批 → 最终回答 | 一个运行及其轨迹。内部作业不再单独生成对话行 |
| 外部 Agent | CLI、MCP 或 HTTP → 相应作业或 Harness 接口 | 按 job ID 或 run ID 取回结果。布局变化取决于前端 |
| 兼容 API | 部分在线上游请求走 `/v1/chat/completions` 代理与流式占用记录 | 不能假定均生成与桌面相同的作业、会话投影和上下文计划 |

对于受支持的聊天作业，`context::prepare_for` 结合容量、输出预留、安全余量、历史、工具和图片生成计划。满足条件时使用已观测的用量锚点校准前缀。未知图像成本应保留未知。授权后可切换到 official-folded。宿主从当前会话分支构造分层摘录和有限召回候选，按授权代次、工作区和节点修订重新核实引用。还原原文仍受预算限制，原始历史保留。诊断中的实际发送估算不含输出预留和安全余量。

能力作业绑定提供者代次，服务链逐层核实权限。外部 Harness 通过宿主申请模型调用，按运行审批。声明式调度建议无效时记录原因并使用官方策略。直连流不生成可恢复作业。工作台批处理按用户的后台静默、询问确认或自动跟随偏好执行，需回读展示回执。

调度器跟踪在用模型、流式请求及部分任务的资源预留。估算受硬件观测和引擎行为影响，强制执行等路径有例外。不能保证任何情况下显存都不会不足。

## 3. Harness 运行状态

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running
    running --> waiting_resource
    waiting_resource --> running
    running --> waiting_approval
    waiting_approval --> running: 返回审批决定
    running --> paused: 预算或其他暂停条件
    paused --> running: 显式继续
    running --> done
    running --> failed
    running --> cancelling
    cancelling --> cancelled
    running --> interrupted: Core 重启
    waiting_approval --> interrupted: Core 重启
    waiting_resource --> interrupted: Core 重启
    queued --> interrupted: Core 重启
    interrupted --> queued: 核实副作用并确认恢复
```

- **运行与步骤分开**。图概括主要运行状态。工具步骤、审批、收件箱和内部作业各有状态。拒绝某个工具会把拒绝结果交回运行。等待、排队等活动阶段也可能取消。
- **准备、执行、提交分开**。运行开始时冻结候选插件工具。工具按顺序准备，连续且符合 `read` 分类的调用可并发，默认上限 6，可配置至 8。写入、终端和外部工具形成屏障。按 `commitSeq` 顺序提交结果，外部输出保留不可信标记。
- **中断**。重启时活动记录可能进入 `interrupted`。先检查命令、文件及外部系统的实际效果，再用 `confirm_unknown:true` 继续。未完成批次以 `UNKNOWN_AFTER_RESTART` 等结果收尾。记录提交顺序不能证明外部操作只执行过一次。

实现见 [harness.rs](../src/harness.rs)、[工具批次](../src/harness/execute.rs)、[保序提交](../src/harness/commit.rs) 和 [审批](../src/harness/approval.rs)。

## 4. 插件的创建、安装与运行

```mermaid
flowchart TD
    A["内部创造模式或外部作者"] --> B["目录或 JSON bundle"]
    B --> C["校验与预览"]
    D["目录源 / GitHub / HTTPS"] --> E["下载并检查预期摘要"]
    E --> C
    C --> F["管理操作或用户确认提案"]
    F --> G["保存插件快照与授权状态"]
    G --> H["启用"]
    H --> I["激活面板 / 挂件"]
    I --> J["网页消息 → 宿主转发 → Bridge"]
    H --> K["执行信任 + tools.execute"]
    K --> L["运行时复核 → 进程外工具"]
    G --> M["更新 / 回滚 / 撤权 / 禁用"]
    M --> N["撤销旧实例，重新核对状态"]
```

1. 内置创造模式通过 `plugin_get_schema`、`plugin_validate` 和 `plugin_install_preview` 生成提案。管理端按提案 ID 重新获取预览并核实摘要。`full` 可直接调用内部安装工具。提案、网络安装预览与普通本地预览使用不同的标识和确认过程。
2. 本地包、开发目录和网络包共用差异预览。远程首次安装使用一次性缓存，远程替换复读下载内容，开发目录复读目录身份和内容。核对候选及当前摘要，区分下载完整性、Ed25519 验签、用户固定的公钥与实际授权。同钥更新仅继承仍有效且仍请求的范围。待激活失败或待验证时重启会恢复上一快照并清空执行授权。
3. 页面经 `postMessage` 调用宿主。宿主匹配窗口和实例，转发白名单请求。工具执行另外检查插件身份、授权代次和摘要。运行中变更权限会使旧的调用资格失效。
4. 独立桌面挂件与停靠面板移出是两种不同动作。面板视图交接有 32 KiB 上限和等待时限，可能超时，重要数据需另行持久化。禁用或更新后旧实例失效。更新信任、激活失败和手动回滚的区别见[安全说明](SECURITY.md)。

## 5. 数据与前端如何同步

`store::save_records` 在相关记录写入事务内更新会话投影和检索数据。一个运行可跨多个问答轮次。检索使用小写化的 Unicode 标量编码生成 FTS5 候选，再核对字面子串。旧数据后台回填期间结果可能不完整。

| 通道 | 数据与恢复方式 |
| --- | --- |
| `GET /api/events` | 共享 256 槽 SSE 环。按事件 ID 续订，发生 `stream.gap` 时重拉快照。进程重启后不可依赖旧环重放 |
| `GET /api/harness/runs/{id}/events?after=…` | 单次运行的 JSON 事件序列，按本运行的 seq 去重 |
| `GET /api/harness/runs/{id}/live` | 增量读取当前模型输出，状态边界可返回完整运行 |
| 工作台状态与作业刷新 | `ui/desk/api.js` 根据修订号、活跃状态和时间间隔轮询，`harness.js` 与 `plugins.js` 分别处理运行增量和插件事件 |

事件适合通知变化。重连、审批和写操作后应回读相应的权威记录。空闲时仍可能有轮询、硬件采样或开发监听。
