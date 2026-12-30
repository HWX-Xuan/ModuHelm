# ModuHelm 0.5.0 后端与原生窗口集成

基线 dev/v0.5-plugins @ 7ba1eff。实现提交按顺序为 7A d430066、7B 62cf47c、7C cc7adb9、8 c77200a、9 9c04081、10A 110514a、10B 54d0e2e、11A 4d302a8、11B 829c391。11C 同本报告收口提交。版本仍为 0.4.5。完整管理、Bridge、示例包和回归入口见 [SDK 交接](../../SDK/docs/BACKEND-V2.md)。

验证使用仓库 .cargo-local，cargo fmt --check、cargo test --locked --offline、cargo build --release --locked --offline。Node 夹具创建隔离数据和回环服务。网络下载器测试开关在 DNS 前拦截外网，未查询真实官方源。未修改桌面 UI、SDK/examples、Cargo.toml 或锁文件。

## 7A
离线 cargo test 17 项、build、node tests/plugins.cjs 和 idle.cjs 通过。隔离 --serve 60 秒，5 MiB 插件、256 条历史任务，每 7 秒请求 state。Windows GetProcessIoCounters 读写 B/s 从 15747866 / 6288458 降至 110 / 0。查询使用 idx_active_jobs，未测物理盘或桌面渲染。

## 7B
cargo test/build --locked --offline、plugin-contract、integration、plugin-v2 通过。接管匹配安装 store、摘要和槽位，未命中返回原生。

## 7C
离线 cargo test/build、integration、plugin-settings 通过。固定会话禁止切换，跟随会话只允许管理端切换。

## 8
cargo test/build、plugins、integration、NATIVE_PANEL=1 integration 通过。隔离 --background 真窗移出、聚焦、关闭、一次性重挂与旧凭据失效，--serve 拒绝移出保留原实例。显示器几何仅进程内保存，未测物理跨屏。

## 9
cargo test/build、integration、creator 通过。iframe 资源限制在实例路径，外观枚举和减动效由管理端同步。

## 10A
cargo test 18 项、离线 build、integration 和 tree 通过。模型步骤按节点来源去重，首个可见 delta 为 null。主窗旧广播仍需替换。

## 10B
19 项 cargo test、离线 build、integration、plugin-settings、plugin-contract 通过。按主根授权，固定 UTC 日桶，无明细读取权限。

## 11A
离线 cargo test 21 项、build、remote、plugin-settings、plugin-restart、integration、plugins 通过。旧插件摘要是序列化字节的十六进制，升级时核对现有快照及 previous 后迁移。下载、引用、工作区键采用 SHA-256。回环测试拒绝非本机请求。

## 11B
cargo test 21 项、离线 build、remote、plugin-settings 通过。仅回环测试默认源覆盖、镜像切换、自定义身份、离线、摘要拦截、安装、更新和回滚。代理配置复用 Windows 静态策略，未连接外部代理。

## 11C
最终副本 artifacts/cloud-dev/plugins-050/ModuHelm-plugins.exe 共 29115904 字节，SHA-256 为 44B11F318D54ACBA41E5408016784F264466D1E13D32F39402111230AF6BFE07。原文件正在运行，已同目录保留旧副本 ModuHelm-plugins.running-EE1616D2.exe。没有停止旧进程。重启隔离测试实例后新版本才生效。

- 21 项 Rust 单测通过。最终 EXE 通过 backend-suite 全部 14 组及 plugin-contract、plugins、plugin-restart、plugin-settings、plugin-v2、creator、integration、statistics、remote、idle 十组专项。原生 NATIVE_PANEL=1 再单独通过，真实 iframe 恢复状态、同步松林主题、回传新状态并验证禁用后不能旧票重挂。
- 60 秒主进程读 110 B/s，写 0 B/s。扩展 idle 夹具短测 8 秒读 121 B/s、写 0 B/s，启用的 2 MiB 开发入口保持不变时，3.2 秒采样区间仅 346 字节读取。修改触发重载，停用后静默。
- 旧审批夹具改用受限终端失败立即申请、目录越界必须先拒绝和 full 下显式工具白名单。修复重启恢复时尚未执行的 queued 工具永久排队，区分已取消和运行结果未知，验证两项都不重放。
- 管理端查询 workspace.permissions 后须回传对应 workspace，避免确认期间根目录被切换。主窗旧协议替换、资源解除内嵌、双屏 DPI、长期大库负载和仓库实际可用性仍待后续验收。无日常目录、付费 API、远端推送、版本变更或发布操作。

公开源码扫描 python tests/scan-public.py 检查 305 个文件，0 命中。
