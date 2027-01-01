# Stage D–E · Windows x64 开发报告

基线 dev/v0.6-stage-c c529fee。沿用 0.5.1、仓库离线缓存、隔离 HOME、临时回环端口。旧 04c 未解决。

## D1 服务链
npm 前端无变更，cargo build --release --locked --offline、node tests/services.cjs 通过。真实 Core 与插件实例，使用静态声明与离线 OCR 替换夹具，BERT 为 Stage C 受管进程。缺少 ocr@1 可定位，换 A/B 无需改上游，建议数 2 → 1。验证 Bridge 拒绝额外字段、权限撤回、重授后旧代仍失效、保留产物与环路拒绝。最多 8 层、32 节点，按用户授权绑定。声明式服务只处理传入文本或 JSON，不转交凭据、路径、管理令牌或下游 Bridge。原生能力仅支持管理者单独授权的本机进程，操作系统层仍无网络隔离。

## D2 语义工作台

542a0e8 后新增工作台批量动作、独立桌面心跳及回执通道。npm run build 和离线 release 通过。node tests/workbench.cjs 验证无 UI、默认后台不展示、拒绝跟随、观察超时、用户选择跟随后外部 CLI 打开聊天窗与停靠校对、关掉校对侧、内部 Agent 单句模拟上游经 full 工具包恢复同一原文与差异。截图 artifacts/workbench-control.png。后台只接收请求，不操作 UI，观察需人工批准，跟随在桌面内执行。回执为内存短期记录，批量动作不是原子事务，不自动回滚已展示部分。

## D3 · 资产移植

离线 release 构建及 `node tests/templates.cjs` 通过。管理接口 `POST /api/templates` 分离 single/dual 布局、Agent 行为和线性工作流。只投影公开契约 ID、插件 ID、模型类型、槽位、顺序绑定和确认点。预览检测缺项，逐项确认与本地服务代次绑定。拒绝夹带字段、漏确认和撤权后的旧预览。路径及本机模型 ID 与可分享内容分库存储。未实现工作流调度器或跨机复制私有资源。

## E1 · 预算基线

release 构建通过。用 `node tests/context-bench.cjs --record` 记录 [固定输入及测量结果](context-baseline.json)，去掉 --record 校验预算回归。7 组发送前计划，每组 9 次本机 HTTP 中位数。输入上限 2048 − 256 − 20 = 1772。40 轮从估算 4075 降至 1704，大工具输出从 8032 降至 1259，未知图片成本与无上游回报的用量、价格保持 null。片段含消息开销，图像另列，knownSubtotal 不包含未知部分和整段实测锚点修正。分支与删除此处为固定投影样本，实际会话树隔离另测。

## E2 + E3 · 分层引用和召回

npm run build、离线 release 和 `node tests/folds.cjs` 通过。真实 SQLite 会话树、FTS5 和本机回声适配器。4 轮一组逐层扩大，提取首段构造摘要，引用包含锚点、原文修订和授权代次，追加轮次后仍可展开。恢复标记保留原文优先权，最终受硬预算限制。检索按短语频次、时间排序，去重并限制片段数和估算 Token。验证跨会话私有文本、另一分支、撤权重授、工作区变更和删除后旧引用均不可读取。授权仅限指定会话当前工作区，历史由会话树保存，不另建摘要正文缓存。已展示给用户的副本无法追回。

## E4 · 策略、并排对比和联合交付

2027-01-01，在 Windows x64、约 32 GiB 内存和 12 GiB 显存的同一台机器验证。按顺序为 542a0e8、6ca7278、93e634b、bce974d、ac6f368 和本报告所在的第六次提交。构建为 0.5.1 本地开发版。离线 release EXE SHA-256 为 `B7C670A559C4BE57F11DD5428292D4304FD9EFAA874AFCBECDA5187B75D0DF4E`。未发布、未打标签、未推送。

### 契约与授权

- `src/context_engine.rs` 的 v1 策略从当前请求、工具、预算与宿主构造的候选中选择折叠与命中索引。宿主读取授权、重验节点修订、物化引用，最终仍走统一预算与错误处理。默认策略保留原预算路径。实验策略默认保留最近两轮，使用早期轮次分组摘录，自动检索用最后问题首个词段的前四字符。工具调用或会话树投影无法精确配对时跳过这一步。关闭自动处理时不折叠。原始输入、发送副本分离，HTTP 和 exec 均取发送副本。
- `tests/engines-de.cjs` 验证同会话运行锁、切回默认前后历史一致、授权前绑定失败、恢复排除、插件登记与停用。第三方接入为受限的声明式引擎配置，不能执行插件私有算法。插件更新或撤权后需重新确认绑定。详见[双语 SDK 说明](../../SDK/docs/STAGE-DE.md)及 [Schema](../../SDK/schema/context-engine.v1.json)。
- 联合测试发现工作流导入拒绝带点号的能力名，已修正并验证 document@1 传递依赖含 example.proofread@1。另测延迟适配器运行中撤销 OCR 授权，作业停止且未产生新产物，旧产物仍可读。

### 测量与界面证据

| 场景 | official-default | official-folded |
| --- | ---: | ---: |
| 40 轮，输入估算 tokens | 1696 | 449 |
| 计划 HTTP 中位数，15 次 | 2.52 ms | 3.28 ms |
| 提交至本机服务首次写出 SSE 中位数，预热后各 7 次 | 15.94 ms | 13.47 ms |
| 首片测试中发送副本含目标事实 | 7/7 | 7/7 |
| 原生双窗 8 轮，估算 tokens | 835 | 416 |
| 原生双窗实际输入消息数 | 17 | 7 |

`node tests/context-first.cjs` 从同一历史分叉重复固定问题。未出现另一会话干扰文本。用量为估算，未收到上游用量和费用，保留未知。此处 40 轮未加 E1 的系统消息，E1 七组原输入单独回放，预算一致。原始 81 条消息保留，实验 exec 收到 7 条，FTS 召回 1 条。首片计时包含回环和作业准备，不含真实推理，不推导加速比或模型正确率。

`node tests/workbench.cjs --engines` 通过原生 WebView2。用户侧实际点击授权、展开、选引擎，管理接口提交同模型同输入。校验两侧预算、片段和回答“青石”，截图 `artifacts/context-engines.png`。运行中 focus_task 打开网格作业后关窗，作业独立完成，再用 open_artifact 恢复原文和保存入口。截图和交接文件遵循仓库本地排除设置。

### 联合回归与限制

- `npm run build`、`cargo fmt --check`、`cargo test --locked --offline`（25/25，含强杀恢复）、`cargo build --release --locked --offline` 通过。已有六条编译警告。Python 3.12 运行 `tests/scan-public.py`，378 项、零命中。
- 通过的 tests 脚本包括 services、templates、workbench --engines、context-bench、folds、engines-de、context-first、context、context-v041、tree、context-recovery、agent、agent-author、agent-integrate、agent-sdk、cap-harness、release-c、capabilities、scoped、edits、reader、plugins、remote、creator、stage-proposal、stage-safe、param-center。原生 stage-c-ui、plugins-ui、frontend-relay 均以 --native 通过。
- 无源码的 release-c 客户端再次完成 Stage C 流程，CLI、SDK、MCP 都能调用 workbench 并在无窗口下收到 no_ui。使用 bert-fixture、bert-local 修订 1 → 2，requestOverride 0.7 / 0.95，4 / 1 条。示例作业 bb972dc31b5d4dc8a2c5c4abe108d0ac，输入 026a20c2…4215e，输出 659700da…f1d3a。安装与信任由独立控制器模拟用户，桌面原生测试的操作由 Playwright 驱动，内部 Agent 工具选择由本地流式夹具给出。
- **未通过**。完整 `node tests/stage-hardening.cjs` 在 04c 再次失败。按此前明确决定保留 Low NW。普通目录、授权范围、ACL 恢复和 R3 测试通过，但界外 Low 完整性且 Everyone 可写目录仍可能写入，读取与网络也未隔离。没有跳过或弱化该断言。
- 未测真实权重、真实 OCR、自然语言理解、付费服务、跨设备、断电恢复、任意第三方策略代码、恶意同用户进程、亿级上下文压力、长时间内存、磁盘和 GPU 推理。摘录和短语检索会漏召回。已授权且交付过的历史副本无法追回。安全边界、规模和质量需要单独验收。
