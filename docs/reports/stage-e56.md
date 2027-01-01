# Stage E5–E6 开发记录

基线 dev/v0.6-stage-de 4628312，开发分支 dev/v0.6-stage-e56。Windows x64，应用 0.5.1，仓库本机缓存，独立临时 HOME 及随机回环端口。未推送、打标签或发版。保留 Low NW 和历史 04c 失败断言，界外 Low 且 Everyone 可写目录仍可写，读和网络不隔离。旧结果见 [D–E4](stage-de.md)。

## E5 · 可替换 Agent 执行器

[公开协议与示例](../../SDK/examples/harness/README.md) 支持按会话绑定官方与独立执行器。管理端单独信任原生脚本及解释器，登记代次、摘要和生命周期能力。独立进程逐步返回下一动作，宿主检查状态、审批、模型绑定、用户取消和恢复条件。独立协议 v1 支持一次模型请求及结果检查点。第三方原生代码与用户同权限，不提供恶意代码强隔离。

`node tests/e5.cjs` 用真实 WebView2、SQLite、受管 Node 适配器和本地 SSE 回声端验证三窗。五轮历史后同一模型、同一问题分别使用 official-harness + official-default、official-harness + official-folded、reference-harness + official-folded。三侧的执行器和上下文标签、回答与按 run 归属的轨迹均通过。截图 artifacts/e5-triple.png。未接触真实 DSH 或模型权重，工具定义和提示不同，不能据此比较推理质量。

实测拒绝跨运行审批、独立运行取消传播至模型作业且另一审批保留。强制终止测试 Core 后用同一隔离目录重启。结果检查点可继续且只有一次模型调用，审批中断的外部运行不可重放，官方中断需人工核实。停用独立实现后历史仍在，新官方运行成功。cap-harness 权限回归通过。

本次三窗示例 run 为 5db217cf…、eccb67a5…、b940e984…，输入估算 1378、1454、903 tokens。npm run build、cargo fmt --check、cargo test --locked --offline（26/26）、cargo build --release --locked --offline 通过。scan-public.py 检查 386 项，0 命中。EXE SHA-256 为 337AABA4A5F96B879025D2973846B5505931F84AE36EC917CDF4BF9C7DE4C805。

## E6 · 调度策略、外壳和宿主恢复

前一检查点 c701062。参见 [管理协议与 v2 包示例](../../SDK/examples/recovery/README.md)。宿主负责启动和安全模式、身份与授权、数据与产物保存、资源裁决、进程监管、插件代次失效和独立恢复。调度扩展使用声明式决策表，未执行外部调度代码。默认并发上限 8，可用内存未知或低于 512 MiB 时仅允许串行。模型资源准入和语音 admission 保持独立。覆盖 engines::schedule 作业队列，未给直连代理增加调度或内存配额。

`node tests/e6.cjs` 在同一隔离 HOME 先后运行无头、原生安全恢复、原生日常和重启四次。普通 Bearer 访问两个管理接口均为 403。单并发策略使网格运行期间的聊天作业等待，释放后完成。建议并发 999 被拦截并记录 outside_host_limits。卸载生效策略后下一作业采用官方策略并记录 provider_unavailable，清空绑定后不再报错。

真实 WebView2 验证 --safe-mode --recovery 不加载插件。普通启动由已确认的阅读器接管主内容区，主动清空 iframe 制造白屏，经宿主栏进入独立恢复页。停止作业 63e0cb07…，确认状态 cancelled 且受管进程 58304 退出。撤销信任与 data.read，旧代次不能再激活。导出 1 会话 4 轮、3 份产物，含 10,240,084 字节 STL，逐文件复算 SHA-256 并核对长度。禁用外壳返回官方工作台，重启仍为官方，原会话与产物保留。截图位于本机 artifacts/e6-{safe,shell,blank,recovery,export,restart}.png。托盘菜单未手工点验，未模拟整个 WebView2 进程崩溃。导出是私有数据副本，不是可执行环境备份。

npm run build、cargo fmt --check、cargo test --locked --offline（27/27）、cargo build --release --locked --offline 通过。复跑 e5、plugins-ui --native、frontend-relay --native、stage-safe、services、workbench --engines、voice-admission 全部通过。公开扫描 392 项，0 命中。EXE SHA-256 为 343F56969F33F893FAD41C3B328CDEA85D41B004EDFC9A784163668D4C488D21。继续保留 04c 失败断言，未复跑完整 stage-hardening。
