# v0.6.0 发版准备 · 完成

分支 `dev/v0.6.0-release-prep`，自干净 `5367142` 继续，已完成两个独立检查点：

- Checkpoint 1（`e07d167`）：移除 Tauri 前端重复资源表（净减 5.53 MiB）、修复旧名、实现挂件相对锚点缩放防失踪与字体透传、补齐原生同权限独立确认与恢复页五类绑定总览、收紧版本与签名数字边界。
- Checkpoint 2（当前提交）：统一升版至 `0.6.0`（`Cargo.lock` 仅改根包版本，无依赖变更），全面校准中英文核心文档与 `AGENTS.md`，新增 `CHANGELOG-0.6.0.md` 与 `tests/docs-links.mjs`。

验收结果：`docs-links.mjs`（59 文档 / 446 链接 / 28 锚点，0 错误）、`cargo fmt --check`、`cargo test --locked --offline`（31/31）、`release-prep.cjs`（原生 WebView2）、`scan-public.py`（源码 411 项、EXE 1 项，均 0 命中）全部通过。0.6.0 Release EXE 22,577,664 字节，SHA-256 `A0186FA2AE47088644093537232E396D0F33B1F3D5C7976502824C5966A45F8D`。详见证据 [v0.6.0-release-prep.md](reports/v0.6.0-release-prep.md)。

保留既定 Low NW 与历史 04c 失败断言，读取与网络未完整隔离。尚未推送远端、打 tag 或发布 GitHub Release；下一轮可按用户指令更新官方插件仓库（如极其猫字体与 Ed25519 签名）并执行干净目录重映射打包发版。
