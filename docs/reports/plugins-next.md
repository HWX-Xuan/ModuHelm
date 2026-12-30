
## 1 · fae6ec2 起步
原校验只返回未知字段且限单文件。新增包与资源隔离，契约见 SDK/docs/BACKEND-V2.md。各阶段统一执行 cargo fmt --check、cargo test/build --locked --offline、python tests/scan-public.py，Node 使用隔离 home 和回环。Stage 1 通过 15 单测及 plugin-contract、plugins、plugin-restart、plugin-v2（含目录联接、旧实例和体积）。未验原生渲染。

## 2 · 基于 a238b20
15 项 Rust、plugin-contract、plugins、plugin-restart、plugin-v2 和 plugin-settings 通过。仅回环 HTTP 源，验证摘要变化、权限差异、设置隔离、自动回滚。公网和真实 WebView 激活未测，前端需回传结果。

## 3 · 基于 83329d8
15 项 Rust、plugin-contract、plugins、plugin-restart、plugin-v2、plugin-settings、creator、reliability 和 reliability security 均通过。覆盖 full 免审批与目录插件单次、真实终端受阻后明确拒绝重跑、会话路径授权及防重复确认。前端负责提案确认与错误采集。

## 4 · 基于 7ba2475
16 项 Rust、plugin-contract、creator、tree 通过。FTS5 Unicode 字符短语索引覆盖中文单字、双字、代码路径、修改和删除。修复 custom 被预设降成 directory 导致关闭无效。未做大库性能测量。

## 5 · 基于 1a9d609
16 项 Rust、plugin-contract、tree、creator、reliability security 通过。实测应用隔离工作区两个低完整性子根的受限终端写入、下一轮列表生效。未降低外部项目完整性，普通目录仍可能触发审批。进程异常退出可能残留不再复用的临时 SID 条目。

## 6 · 基于 3c2dd7a
离线 cargo fmt --check、cargo test --locked --offline（16/16）、cargo build --release --locked --offline 通过。最终 release 通过 plugin-contract、plugin-settings、creator、plugins、plugin-restart、plugin-v2、tree、reliability、reliability security、security-v042、v043-backend。覆盖先审批后写、取消补全、并发上限、写屏障、顺序、暂停和恢复，保留崩溃恢复流程。首次进程树夹具读取 PID 遇到 Windows EBUSY，改为原超时内等文件可读，复验通过。
新增两类工具包后按名称核验目录。实际实现与前端交接见 SDK/docs/BACKEND-V2.md。产物为 artifacts/cloud-dev/plugins-050/ModuHelm-plugins.exe，保留版本与原入口。未测真实 WebView2、线上更新源、付费模型、大规模库性能或强制断电。未修改前端。
