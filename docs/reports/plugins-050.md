# v0.5.0 第一棒后端记录

## 0　公开基线

本地公开副本 main 262bb696e62a4285bd785282c4fdf03d231110b0 → dev/v0.5-plugins，切换后 git status 干净。旧分支未移动，三份本地文档另存 stash 和忽略目录并核对 SHA-256。缓存、开发入口与历史产物保留。
npm run build、cargo fmt --check、cargo test --locked --offline 10/10、cargo build --release --locked --offline 通过，8 条既有警告。执行沙箱拒绝 Windows 目录 ACL，改普通用户运行 node tests/backend-suite.cjs，14/14（13 组历史后端加 backend-relay）。全部使用新建隔离目录、回环模拟服务。扫描脚本默认读 git ls-files，显式参数扫描目录、ZIP 或 EXE，非零退出表示需复核。只检查常见明文模式和私有文件，不保证发现任意秘密。基线文档示例改用环境变量，二进制含依赖源码的个人目录，release 必须设置 RUSTFLAGS=--remap-path-prefix=<仓库绝对路径>=/moduhelm。

Windows 耦合清单

|职责|当前位置与替换点|
|---|---|
|存储、目录身份、凭据与 IPC|security 的 DACL、完整性标签、named pipe，cloud/catalog 的凭据与系统代理|
|进程与限制|managed、wsandbox 的 Job Object、受限令牌、PowerShell，engines/voice 的外部程序|
|桌面|Tauri WebView2、托盘、窗口互斥量、native 的 Win32 消息、local 的 CF_HDROP 与 Shell|
|系统与媒体|monitor.ps1、nvidia-smi、pixels 的 WIC、模型发现路径和 Windows 可执行文件名|

本轮仅验证 Windows x64。无 Ubuntu 或 Android 编译承诺。

## 1　平台与服务

基于 da02a8a。main 只保留入口和模块装配。service 管启动与退出，routes 管 HTTP，viewer 管桌面与附着，hardware 管监控，platform 集中 Windows 绑定。GET /api/capabilities 保留 v3 旧字段并新增 platform，包含本机 host、default workspace 和逻辑资源引用。--serve 实测无窗口，Tauri 仍为编译依赖。Rust 11/11，debug 独立 Core 的 plugins、agent-sdk、backend-relay 通过。

## 2　身份与授权

基于 9223244。客户端随机令牌仅存摘要，限定本机与精确引用，旧本机身份保留原有访问。插件授权与内容信任分离，持久化和开发目录接入见阶段 4。凭据代调仅允许配置提供商 GET /models，返回布尔值。Rust 12/12，debug plugins、boundary、security-v042、v043-backend 通过。受限终端验证 Low IL、清理环境、私有文件拒读、外部可读、未授权写入拒绝和回环可达。AppContainer 未启用。现有受限令牌与 Job UI 限制无法替代文件读取和网络隔离，AppContainer 需另行配置可执行文件、动态库及数据 ACL 和能力，未宣称完成兼容性测试。

## 3　事件

基于 09dc8c8。事务成功后发送 job.state / run.state。保留原轮询。SSE 的 256 项环形缓冲、100 ms 同源同状态合并、游标缺口与精确资源过滤通过单元测试，Rust 13/13。debug plugins 经真实 HTTP 验证缺口、Last-Event-ID 重连和任务摘要不含提示词。客户端撤销后下一次发送前复核，空闲流最多 2 秒复查。

## 4　插件与 UI 宿主

基于 0ddc27d。新增五个 schema 和 hello-plugin。注册、预览确认、增撤权、安装更新回滚、启停、保留数据卸载、受控开发目录重载、安全启动、两轨 UI、独立数据目录、Bridge 与创造模式已接入。官方类别仅来自编译进宿主的固定示例，外部包不能自报来源。旧 adapters 以独立资源列表映射，不改变旧接口。
Rust 14/14。debug 下 node tests/plugins.cjs 与附加 --native 均通过，验证真实 Tauri 挂件创建与复用、隔离 frame 经宿主 postMessage 调用 Bridge 写回测试值、关闭、无桌面时报错、权限和旧实例拒绝、代调模拟服务不回传其正文、热重载、按资源过滤事件和撤销断流。仅进程内拥有 Tauri 主窗口的 Core 支持桌面挂件，独立 --serve 和外接 viewer 不能代开。

## 5　工具执行

基于 8b8f046。Harness 拆为 registry、policy、execute、approval、commit。运行开始冻结可见候选及授权代次，模型请求仍按需加载，执行前与运行中复核。保留队首提交与未知状态恢复。新增 RPC pipes 和 PowerShell 统计示例，不增加 crate 或要求 Node 宿主。MCP 对接 [stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)、[初始化](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle)和 [tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) 的单工具子集。
debug plugins 通过普通 JSON-RPC、MCP、模拟模型按需发现与逐次批准、两项工具顺序提交、低完整性、凭据文件拒读、执行中撤权后 PID 退出、异常三次停用。plugin-restart 以三次新进程验证持续增权、信任、安全模式、旧实例失效与数据重开。
