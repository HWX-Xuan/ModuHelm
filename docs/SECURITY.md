# ModuHelm 安全边界

> 这份文档刻意把「做到了什么」和「没做到什么」分开写。安全边界靠明确的声明，不靠含糊的承诺。事实依据为 **v0.5.0** 源码。

## 1. 威胁模型与总体边界

ModuHelm 是**本机工具**：HTTP / SSE 服务只监听 `127.0.0.1`，不做局域网监听、不设云端中继，主页面 `connect-src 'self'`。它重点防范：

1. 本机其他低权限进程或受限子进程读取核心令牌、数据库与云端密钥；
2. Agent 在受限模式下越出授权目录写入或静默绕过审批；
3. 插件页面、第三方插件包或外部工具脚本窃取宿主管理权限、API Key 明文或跨插件/跨工作区隐私数据；
4. 崩溃、中断或取消后自动重放带副作用的工具调用。

它**不宣称**防御以下情况：

- 同一用户下已有恶意中/高完整性进程直接读内存或普通用户目录；
- 已获得管理员权限或处于 Windows UAC 静默提权（`ConsentPromptBehaviorAdmin = 0`）下的系统级提权；
- Agent 终端的读取与网络访问（受限模式**未隔离**读取和网络）；
- AppContainer 级别的进程隔离（Windows 实现不是 AppContainer）。

本地会话历史、全文索引与任务文件未加密。只连接可信服务与插件，避免将本地 API 暴露到公网。

## 2. 本机三层鉴权与一次性注入

| 层级 | 载体 | 来源与保护 |
| --- | --- | --- |
| 普通本机调用 | `Authorization: Bearer <token>` | 64 位十六进制随机串，写入受私有 ACL 保护的 `token` 文件；校验 `Origin` 等于本机 `base` |
| 管理级调用 | `X-ModuHelm-Management` | 独立 64 位十六进制密钥，仅经本机命名管道 `\\.\pipe\ModuHelm-admin-<port>`（`reject_remote_clients(true)`）一次性注入主窗内存（`window.__mhAuthorize`），调用后删除 |
| 资源受限客户端 | `Authorization: Bearer <id>.<secret>` | 经 `POST /api/clients` 签发，仅允许访问指定 `mh://local/default/{plugin,job,run,session}/<id>` 资源，可随时吊销 |

所有密钥比对统一走 `secret_matches`（先比长度，再以 `std::hint::black_box` 逐字节异或常量时间比较）。所有 JSON 响应统一携带 `Cache-Control: no-store`，避免敏感状态残留在 WebView2 HTTP 磁盘缓存中。

## 3. 凭据与云端通信

- 云端 API 密钥经 Windows DPAPI（`CryptProtectData` / `CryptUnprotectData`，当前用户作用域、`CRYPTPROTECT_UI_FORBIDDEN`）加密存储于 SQLite，`cloud.json` 不含明文密钥；也可从 OS 环境变量读取。
- 云端与远程插件请求均强制 `https_only(true)`（仅回环测试地址允许 HTTP）、禁止 HTTP 重定向（`Policy::none()`）、按需读取 Windows 静态系统代理（不触发 PAC/WPAD）。
- 发行版随附 `ModuHelm-0.5.0-SHA256.txt`；当前便携包未代码签名，请保留系统防护。

## 4. 私有目录 ACL 与句柄固定（`src/security.rs`）

应用数据目录及 `jobs`、`direct-tmp`、`token`、`console.sqlite`、`cloud.json`、`plugin-data` 均应用仅 SYSTEM 与当前用户可访问的受保护 SDDL 描述符（`PROTECTED_DACL_SECURITY_INFORMATION` + Medium Integrity `NW` 标签）：

- `protect()` 使用 `FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT` 打开目标句柄，先核对**非重解析点**、对象类型一致、普通文件硬链接数为 1，再在**同一句柄**上设 ACL 并回读 `GetKernelObjectSecurity` 校验，消除路径重解析 TOCTOU；
- `pin_directory()` 在启动受限进程或读写插件私有数据前以卷序列号 + 文件索引固定目录并校验非链接。

## 5. 插件沙箱、Bridge 隔离与供应链校验（`src/plugins.rs`、`src/bridge.rs`、`src/remote.rs`、`src/statistics.rs`）

- **零安装期脚本**：远程安装（插件市场 / GitHub / HTTPS `.bundle.json`）仅下载并静态解析 JSON 包，绝不执行 `npm install`、`postinstall` 或任意壳脚本。下载后绑定单次 `previewId` 与真实内容 **SHA-256** 摘要，确认安装时再次比对，防止预览与安装之间内容被替换；更新源信任（`origin`）与执行信任（`trusted`）分离，新增权限须重新确认，首次激活失败自动回滚。
- **前端 iframe 与独立窗口隔离**：插件页面固定运行在 `sandbox="allow-scripts"` 与严格 CSP（`default-src 'none'`、仅允许当前随机实例路径 `/plugin-ui/<asset>/` 加载资源、`frame-ancestors 'self'`、`base-uri 'none'`、`form-action 'none'`）下；宿主页严格校验 `e.source` 映射与 `e.origin === 'null'`，绝不把 `instance` 令牌、管理密钥或 API Key 暴露给插件。
- **Bridge 最小接口面**：`/api/bridge` 限制载荷 ≤ 128 KiB，仅开放白名单方法（`mh.context`、`mh.settings.*`、`mh.data.*` 64 KiB 独立存储、`mh.statistics.get`、`mh.credentials.probe` 仅返回可用性布尔值），绝不路由到任何管理接口。
- **分级脱敏与按工作区授权**：
  - **L0（默认只读投影）**：仅传递纯数值遥测（CPU/RAM/GPU 数值、上下文占用数字、运行相位），不含会话标题、原始 ID、路径、模型名或硬件名。
  - **L1（跨会话与工作区分析）**：`statistics.workspace.read` 与 `sessions.metadata.read` 必须按**具体工作区路径哈希**独立授权，切换工作区不自动继承；会话标题经正则掩码自动剥离本地路径、命令与疑似密钥片段，返回不透明 `sessionRef`；Agent 的 `full` 权限绝不替代插件的工作区隐私授权。
- **外部 MCP 工具插件（`src/rpc.rs`）**：仅运行已启用、已信任且获授 `tools.execute` 的声明脚本，在 Windows Low IL + `WRITE_RESTRICTED` 受限令牌 + Job Object 下按次启动，结果强制标记 `trust: "untrusted_data"`。

## 6. Agent 多目录沙箱与审批（`src/wsandbox.rs`、`src/harness/*`）

「工作区内修改（`directory`）」模式在 Windows 上的真实边界：

1. 为应用自有目录及会话授权的最多 32 个工作区目录按路径派生独立能力 SID，挂入受限令牌（`WRITE_RESTRICTED` + Low IL `S-1-16-4096`）并在命令结束时撤销临时 ACE；`sandbox-tmp` 独立重定向 `TEMP`/`TMP`/`USERPROFILE`；根目录拒绝对 Everyone 的 `FILE_DELETE_CHILD`；子进程环境变量清洗，不继承宿主 `MODUHELM_*` 或常见 API Key 变量。
2. 进程挂入 Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` + UI 限制），取消或超时连同子进程树一并回收。
3. 越界读写、跨工作区 `session_search(scope="all")`、外部 MCP 工具及受限终端权限异常升级均挂起等待用户审批；界面展示规范化后的真实目标路径/命令原文、可授权目录（`grantRoot`）及重复执行风险警告。
4. 同一会话附带图片保存在隔离的 `sandbox-tmp/images-*` 目录，本会话及后续纯文本追问对该子目录拥有只读授权（父级 `sandbox-tmp` 仍属界外），过期自动清理。
5. **完全权限（`full`）**：字面完全放开，不加目录、沙箱与工具执行审批限制（外部插件仍须用户预先安装、信任并授权）。

## 7. 副作用与崩溃恢复

- 连续只读工具并发执行，写操作设置写入屏障；中断、取消或重启时为未提交调用补齐明确错误或 `CANCELLED` 记录。
- 核心异常重启后进入 `interrupted`，恢复前向用户列出结果未知的步骤并要求明确确认，绝不自动重放非幂等工具。
- `conversations.rs` 仅投影「提问 + 最终回复」，避免旧工具 JSON 重新进入对话上下文。

## 8. 明确的不隔离项与非目标

| 项目 | 当前状态 |
| --- | --- |
| Agent 终端读取范围 | **未隔离**（`read: not-isolated`） |
| Agent 终端网络访问 | **未隔离**（`network: not-isolated`） |
| Windows UAC 静默提权 | 不受当前沙箱阻断，通过 `elevationGuard` 透明上报宿主策略 |
| AppContainer 隔离 | 未实现、不宣称 |
| 命名管道名枚举 | 受限进程无法打开管理管道（`UnauthorizedAccessException`），但可枚举 `\\.\pipe\` 中的名称 |
| 本地会话历史、FTS5 索引与任务文件 | 未加密 |
| 横向局域网访问 | 当前版本仅绑定 `127.0.0.1`，管理管道拒绝远端客户端 |

## 9. 跨平台移植时的安全等价

移植到 Linux / macOS / 移动端时，以下安全原语需建立语义等价物：

| Windows 机制 | Linux 候选 | 语义差异 |
| --- | --- | --- |
| DPAPI 当前用户加密 | Secret Service / keyring，或 `0600` + 显式提示 | 无桌面会话时密钥环可能不可用 |
| SDDL 私有目录 ACL | `0700` 目录 / `0600` 文件 + 所有权与非链接校验 | 需额外防范符号链接与硬链接 |
| `WRITE_RESTRICTED` + 能力 SID + Low IL | Landlock（仅 FS）或 bubblewrap / user namespace（FS + 网络） | 与 Windows 令牌不等价，需重测提权与网络边界 |
| 命名管道管理通道 | Unix domain socket + `SO_PEERCRED` | 以对等凭据校验替代管道 ACL |
| Job Object `KILL_ON_JOB_CLOSE` | 进程组 + `PR_SET_PDEATHSIG` / cgroup | 需确保多层子进程彻底回收 |

模块耦合清单见 [ARCHITECTURE.md](ARCHITECTURE.md#7-平台耦合清单跨平台移植参考)。
