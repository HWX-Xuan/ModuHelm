# ModuHelm 万象坞 · 开发与交付约定

本目录是正式源码根目录。磁盘目录沿用 LocalDock，产品名为 ModuHelm。上级目录里的 HTML 和 ViewLab 用来回看设计，别把原型当成发布入口。

## 开工与交接

1. 先读 [新对话交接](docs/HANDOFF.md) 和用户指定的当期任务书。前端工作另读下列 ModuHelm-UI 四份资料。[路线图](docs/ROADMAP.md) 和[历史需求与决策](docs/VISION.md) 按需查阅。以用户最新明确决定为准。历史文档的“已确认”表示需求已定，交付情况另查测试证据。
2. 运行 `git status --short --branch`、`git log -3 --oneline`，确认根目录、实际基线和已有修改。按功能小步提交，明确列出提交的文件。不要覆盖别人的改动、重写历史或向远程推送。工作区允许本地开发与测试，公开发布另行决定。
3. 先复现，记录现象和可证伪的推断，再修改和复测。遇到设计有问题可提出替代方案和理由。常规实现自行判断，不能擅自取消用户已确认的功能。按当期任务持续开发，无需每一步向用户确认；但**是否开始新轮开发以用户当轮的明确指令为准，纯讨论、答疑、问题反馈不等于开发授权，未要求开发时不改源码、不打包**。
4. 完成一个阶段就更新 `docs/reports/` 下对应版本的开发报告，记录提交、命令、现象和剩余风险。上下文不足时保留当前分支、最后通过项、失败原因和下一条可执行命令。后续接手先读报告，避免重跑昂贵测试。
5. 用户每轮讨论/反馈结束后，把最新结论、未做事项、证据和下一步**整文件重写**到 [下一轮开发交接](docs/HANDOFF.md)；不要追加成历史日志。下一轮开工先读它，完成后再覆盖（删除旧内容），历史决定仍写入任务书/开发报告。
6. 交接文件只记最新一轮；下轮开工先读 `docs/HANDOFF.md`，不要把其中“待下一轮”当成当前轮的开工指令。

## 工程边界

- MIT，Windows 优先。保留 Tauri 2、Rust、SQLite、Dockview、React/TypeScript 和已有桌面脚本。默认单会话，按需展开工具。低干扰，不弹黑窗、不开遥测、不引入 Electron。不把桌面功能跳转到旧页。支持键盘、中文输入法、关闭按钮、高 DPI 和窄窗。
- Rust 统一管理模型、任务、进程、资源与持久化。UI、CLI、外部 Agent 共用接口。Python 承担推理与媒体处理。保持默认回环监听和令牌鉴权，不能为方便测试开放局域网。接口变化同步维护 [Agent 文档](AGENT-API.md) 和相应客户端。
- UI 展示真实状态。未知值、推测值和未验证组合要写明。不能假装模型在线、伪造进度或用样例数据替代后端。不得静默换模型、引擎、设备或降级配置。失败保留可读提示、错误码和诊断入口。用户取消后不得自动重试。
- 优先复用轻量、许可兼容的成熟组件。新增依赖记录用途、版本、许可证、来源和体积变化，更新锁文件和第三方声明。GPL/AGPL 及有特殊限制的方案只借鉴操作或使用独立外部服务。模型权重和第三方推理环境不进源码库及安装包。
- 用户使用计费网络。先查本机缓存和共享工具目录，按全局工作站约定查询工具清单。勿重复安装或自动拉权重。单文件超过 0.5 GB 先告知用户，过去某轮的 1 GB 额度不沿用。不得关闭安全防护。
- 使用独立测试数据、端口和临时输出。勿修改日常数据库、现有模型、音色、LM Studio 安装或其他部署。不要终止外部实例。破坏性用例只使用测试创建的临时文件。报告、日志、截图和压缩包不含令牌、用户对话、私有素材和个人配置。

## 构建与验收

以下命令从本项目根目录运行。已安装的 npm 依赖可直接用于构建，缓存不齐时先查缺项。PowerShell 中每步检查退出码。仅在成功构建后测试对应 EXE，防止误测旧产物。

```powershell
if (Test-Path .cargo-local) { $env:CARGO_HOME = (Resolve-Path .cargo-local).Path }
$env:CARGO_NET_OFFLINE = 'true'
npm run build
cargo fmt --check
cargo test --locked --offline
$previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
try {
    $env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$pwd=moduhelm"
    cargo build --release --locked --offline
    if ($LASTEXITCODE) { throw "离线构建失败" }
} finally {
    $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
}
python tests/scan-public.py
python tests/scan-public.py target/release/moduhelm.exe
$env:BIN = (Resolve-Path target/release/moduhelm.exe).Path
node tests/stream-races.cjs
node tests/desk.cjs
node tests/revision.cjs
node tests/desktop.cjs
$env:NATIVE_TEST = '1'
node tests/revision.cjs
Remove-Item Env:NATIVE_TEST
```

- `ui/desk/build.cjs` 将多个脚本和样式打包。修改 UI 后先构建前端再编译 Rust。直接修改 dist 会在下次构建时丢失。
- 先读测试前提。既有脚本依赖本机预设、旧 ID 或固定序号时，要补独立夹具和动态 ID，保留原断言意图。新项目无模型也应可测试。模拟只限测试，需与真机结果分列。禁止删断言、加固定等待掩盖错误、让测试跳过后汇报通过。
- 测试启动前检查端口和服务归属，退出时仅清理测试自己创建的进程。CLI 测试通过 `AGENT` 指向本次便携包内 agent.cjs，勿误用 debug 程序。硬件充足时再单独运行实机推理。不能将浏览器测试充当原生 WebView2 证据。
- 可发布版本统一更新 Cargo.toml、Cargo.lock、tauri.conf.json、实际版本显示及文档。保留旧版，单独生成便携目录、Windows x64 ZIP、源码 ZIP、SHA-256 清单、更新日志。用 `node tests/licenses.cjs <便携目录>` 生成第三方声明。源码用明确的文件清单，排除环境、缓存、凭据和测试数据。解压后复验 EXE、随包 Agent 和哈希。原型、开发版、候选版和已验收版分别标明。

## ModuHelm-UI 强制规范

所有 AI 与开发者修改或新增宿主 UI、弹窗、面板或插件 UI 前，必须先阅读并严格遵循 [基础标准](docs/ui/BASIC.md)、[推荐标准](docs/ui/RECOMMENDED.md)、[样式库](docs/ui/moduhelm.css) 和[组件中心](docs/ui/index.html)。检查键盘、窄窗、主题、body.still 与 prefers-reduced-motion。官方界面和公开文档采用中性、明确的表达。仓库文档只用相对路径。布局核验须直接查看截图，不能只靠 OCR。

## 对话级需求记忆

每轮先把要求记入 docs/HANDOFF.md，结束对照真实交互与用户要求逐项核验并整篇重写。旧轮本机备忘保存在未跟踪的 artifacts/AGENTS-before-bf.md。历史验证查 docs/reports/。不向云端发送任何凭据或私有数据。

## 多模型协作

在用户授权且符合费用和隐私限制时，可按需借助已配置的百炼 DeepSeek 等辅助模型核对轻量文案、文档或做独立盲测。其后端能力稍弱、前端能力较弱，架构决策和核心前后端实现均由主力模型把关。只提供脱敏的必要材料。

本轮 dev/v0.6.0-release-prep 从 5367142 开始，目标版本 0.6.0。禁止推送、打标签、发布、付费 API 或更改依赖。仅用独立 MODUHELM_HOME 和随机回环端口。保留工作区 Low NW 和 04c 原断言，界外 Low 且 Everyone 可写目录仍可写，读取和网络未完整隔离。
