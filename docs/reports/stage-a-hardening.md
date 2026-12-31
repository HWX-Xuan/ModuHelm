# Stage A 安全补强验证

从 dev/v0.5.1-stage-a 的 a7810bf 开始。既有实例占用默认 EXE，保留该实例不动。设置 CARGO_HOME=.cargo-local、CARGO_TARGET_DIR=target/hardening、CARGO_BUILD_BUILD_DIR=target，离线构建。测试使用临时专用数据和随机回环端口，本地模拟模型，无 UAC 或付费服务。

## 应用目录、管理鉴权、会话例外

基线普通工作区写入触发意外审批。独立检查路由发现 memory 和 cancel 缺少管理门禁，路径例外以父目录持久化。改为统一管理门禁、规范路径与精确文件例外，旧的父目录授权不再导入。目录读取例外不进入终端根。

cargo test --locked --offline 与 cargo build --release --locked --offline 通过。node tests/stage-hardening.cjs --paths 实测不带管理头写 memory、presets、config 和 cancel 均为 403，带管理头写 memory 为 200。应用根作为运行目录或会话配置返回 400。以祖先为工作区的 full 调用依然拒绝 token、console.sqlite、cloud.json，默认 workspace 正常。批准文件 a 后跨轮读写免审，相邻 b 仍需审批，拒绝附言原样回传。

## 工作区写入

第一阶段 bc3a537。参考本机 DSH 的 packages/sandbox/sandbox-windows-acl 与 packages/sandbox/sandbox/src/escalation.ts。使用固定目录句柄，一次 SetSecurityInfo 同时写入能力 ACE、仅目录继承的 Everyone 拒绝 FILE_DELETE_CHILD 和 Low NW。同一 Core 对同一根计数，结束时移除自己添加的 ACE，尝试恢复原标签。避免对系统、用户主目录及数据根传播标签。自定义无写权限时不带工作区 SID。显式限制列表不含 Authenticated Users、INTERACTIVE、LOCAL。

离线 release 后运行 stage-hardening.cjs。普通 A 的 Set-Content、Python 写入落盘，Git 2.56.0.windows.4 正常，0 次审批，根目录 icacls 前后相同。在 B 活跃时独立读取能力 ACE、目录拒绝和 NW 标签。A 的 cmd del 和 PowerShell 删除 B 文件均失败，B 命令结束后能力 ACE 消失。旧升级审批在下一阶段移除。

**未通过 04c**。移除 Everyone 后 Windows PowerShell CLR 初始化报 80070005，增加 Restricted Code 仍失败。设备 DACL 含应用包组，但本机 CreateRestrictedToken 传入两种应用包组均报 87。按用户追加指示保持 Low，不使用更低完整性。隔离的界外 Low + Everyone FullControl 夹具实际写入成功，此项保留失败断言。正常回收无法保证崩溃、多个 Core 并发修改同一目录或文件移出后的标签恢复。

## 显式升级与桌面

第二阶段 6698ad0。删除宿主自动合成的重跑调用。stderr 不再承担控制协议，保留原行与进程退出码。部分失败和权限诊断由 PowerShell 向单独的临时文件写入两字节提示，只从固定句柄读取，不触发授权。最初使用的共享方式阻止回写，调整后复验成功。申请升级无需先失败，必须显式提供 full 与非空 reason。一次授权绑定命令、目录身份、参数、步骤及权限快照。

- node tests/stage-hardening.cjs --ordinary 全部通过。六种文件工具均硬拒绝私有路径，cloud.json 内容前后逐字节相同。跨轮图片可列，同会话写入、父级及异会话均被拒。只读文件例外不能写，应用根的上级无法获得会话目录授权。
- 普通项目 PowerShell 与 Python 直接写入，Git 正常。界外普通写入失败，无自动审批。同会话已授权文件未进入终端写入根。自定义终端未选写入时无法在工作区落盘。跨根删除时 B 的授权仍存续，cmd del 与 Remove-Item 均未删除文件。
- 子进程按当前脚本名生成旧格式的伪造拒绝标记，exitCode=0，stderr 完整匹配，无 sandboxDenied 和自动审批。空理由被拒。先失败再显式请求的同一条命令只弹一次，allow_session 为 400，allow_once 为 200，重放为 400。没有前次失败的显式请求也要审批，拒绝附言到达模型。
- 完整 node tests/stage-hardening.cjs 保留 04c 严格断言。该项失败，不能认定为完全写入隔离。--ordinary 只用于区分其余回归。
- node tests/creator.cjs 通过，真实启动后取消耗时 42 ms。node tests/plugins-ui.cjs --native 九个视图、node tests/frontend-relay.cjs --native 通过。后者先发现旧菜单文本断言，更新为本轮指定原文后复测。独立 WebView2 脚本核对四张审批卡，均无横向溢出。升级卡显示完整命令、cwd、理由、前次退出码 1、未证实警告与仅本次按钮。通过「否，并告诉智能体…」按 Enter 提交指引，模拟模型收到原文。
- Agent 自启动初测选中了默认 debug 旧程序。将 agent.cjs 及 SDK 同置于独立候选 EXE 目录后，node tests/agent.cjs 和 node tests/agent-author.cjs 均通过，含低权拒绝。未将此测试目录打包发布。
- npm run build、cargo fmt --check、cargo test --locked --offline（23/23）、cargo build --release --locked --offline 通过，原有六条编译警告。版本保持 0.5.0，未改 Cargo.toml 和 Cargo.lock。产物 target/hardening/release/moduhelm.exe，SHA-256 为 517559C6BFF365494D4C442B20E2E2A66B6578B8062C9BBBB3F014A38C091AF7。
- python tests/scan-public.py 检查 331 项，0 命中。完整矩阵最终复测仍仅在末项 04c 失败。
