# Stage C · Windows x64 开发验收

基线 dev/v0.5-plugins 959557f，开发分支 dev/v0.6-stage-c。各提交可用 git log --name-status 959557f..HEAD 查文件。

## 0 · R3 / R5

原 ok 信任可写诊断文件，原租约仅在 Drop 回收。改用真实退出码及超时，私有 workspace-leases 先写入 PID、目录身份、SID 与原始 SDDL。启动跳过存活或状态不明的 PID，按句柄核对身份，合并回收。身份不符或失败保留日志。PID 复用可能延迟恢复，跨 Core 同时租用同目录仍有限制。
离线 cargo test killed_owner 实际杀死持租约子进程，调用启动恢复函数，对照原 ACE 与标签（Windows 会规范化 SDDL 标志）。release 下 node tests/stage-hardening.cjs --ordinary 通过，含篡改两字节仍 exit 0 / ok。此命令不覆盖 04c。

## 1 · C1

75ac725 后新增目标解析与五层来源记录。旧 GET schema / validate 仍提供兼容投影，执行按绑定解析，不自动迁移来源不明的裸键。参数中心保存到会话与目标，加载项随加载请求，未观察到引擎回执时仅记录提交。npm run build、离线 cargo test precedence 和 release 通过。node tests/scoped.cjs 两个同名模型范围 0..1 与 0..100，同会话切换和并行请求均核对 exec 回传。node tests/param-center.cjs 通过 Chromium 校验、真实回环载荷和上下文预算。原生见联合验收。

## 2 · C2 Core

454172c 后复用 engines::schedule、jobs 及 Managed。新增独立能力声明、产物与动作清单，旧 v1 动作数组与 plugin.v2 保留。管理身份操作能力，Harness 限 full 显式工具集。原生程序与插件 UI 分开授权，登记会执行用户信任的非沙箱程序。二进制走 stdout 分块，读取每次至多 1 MiB。node tests/capabilities.cjs 和 agent-author.cjs 在离线 release 通过，验证登记幂等、旧绑定拒绝、作业、未授权拒绝、范围读取和删除。verified 参数标记表示提供者回执，独立行为验证见校对夹具。

## 3 · 校对与桌面

71a0d93 后提供 example.proofread@1 和共享 SDK 编辑操作。node tests/edits.mjs 通过中文、组合字符、emoji、边界与冲突。npm run build、离线 release 及 node tests/stage-c-ui.cjs --native 通过。WebView2 在双模型布局中验证 0、89、71、单项恢复、重选及左右隔离。校对置信度过滤、冲突阻止重复采纳、撤销、拒绝、表格、原文变化、聊天并排复核均实操。截图 artifacts/stage-c/native/comparison.png。聊天及 BERT 均为进程夹具，无权重。

## 4 · C3

4191b3b 后仅用 SDK 增加无模型 STL 网格生成器和零权限阅读器。第二种能力无需改 Core 枚举、路由、工具表或专用标签。新增的是通用保存按钮，按 1 MiB 分段。npm run build、离线 release、node tests/stage-c-ui.cjs --native 验证未知进度、运行中取消、再运行、元数据兜底及 10,240,084 字节保存。WebView2 测试把系统选择器替换为隔离 OPFS 文件句柄，写入真实字节，独立 SHA-256 与产物相符（f4de6e5a…ac67125），未操作系统对话框。node tests/reader.cjs 验证预览、安装、发现、零授权、激活、禁用、重启用与卸载。
耦合仍在旧 chat/synth/asr 枚举和加载策略。v1 新能力限本机按次程序、文本输入、JSON 或 stdout 文件，edits-v1 校验与交互仍为宿主支持的结构，其他模式需扩展预览。

## 5 · 发行接口与联合验收

前一提交 5e4ccab。最终提交可按 dev/v0.6-stage-c 分支名定位。2027-01-01 Windows x64，约 32 GiB RAM、12 GiB 显存，未做 GPU 推理。使用共享 Node、Python 3.12、Rust、仓库 .cargo-local，临时 HOME 与随机回环端口。未推送、打包发版、触发 UAC 或调用付费服务。

- 外部 Agent 用 node tests/release-c.cjs 创建仅含 EXE、agent.cjs、SDK 和说明的独立客户端。CLI 发现和登记、SDK 调参、MCP 调用，测试控制器单独模拟用户安装确认、信任和停用，不给模型管理令牌。无宿主源码依赖。登记缺失脚本、修复、同名不同 ID、重复登记、修改脚本后重绑、旧代拒绝、原文和历史保留通过。WebView2 验证禁用配套插件后恢复宿主默认视图。内部 cap-harness 验证 read 拒绝、full 仅产生一个作业。
- bert-fixture / bert-local 1 → 2，示例作业 2ac3a6e8d90144bf9420a1af903c5553。输入 SHA-256 为 026a20c229f70c06bb56b64dc77db4b76dbb014c51ceb12c145607fc37d4215e，首个输出 659700dacaeb38be03d2e0dc61120814f877fe9b01e0940f52acbd37474f1d3a。requestOverride 阈值 0.7 与 0.95 分别返回 4、1 条。登记、依赖、真实进程、GUI 分别验证。原始输入沿用 artifactId。
- npm run build、cargo fmt --check、cargo test --locked --offline 25/25、cargo build --release --locked --offline 通过。已有六条编译警告。tests 下 agent、agent-author、agent-integrate、agent-sdk、plugins、remote、creator、stage-proposal、stage-safe、param-center 和本报告新增夹具通过。plugins 原申请私有 HOME 被拒，改用独立工作区后通过。agent 检查保留旧 17 个工具并逐一核对新增 6 个 MCP 名称。原生 plugins-ui --native、frontend-relay --native、stage-c-ui --native 通过。
- 完整 stage-hardening.cjs 仍在 04c 失败。界外 Low 且 Everyone 可写目录仍可能被写入，受限终端读取和网络未隔离。R3/R5 通过不等于解决 04c。未测真实权重、付费服务、多设备、断电、恶意同权限原生代码、极限产物与磁盘不足、系统保存对话框、各主题全矩阵或性能基线。旧参数面板仍有会话级通用偏好，作用域中心不迁移旧裸键。插件授权变更后需刷新或重绑，已开始的原生程序不承诺撤回外部副作用。
- Python tests/scan-public.py 检查 358 项，0 命中。离线 EXE SHA-256 为 AFD23AB4EE5DB0D499475945FF1CA85A9F4117D80286C3CB5235FEBFE17C2836。
