# Stage BF · 本地开发验证

基线 498955b，分支 dev/v0.6-stage-bf，应用 0.5.1。只用隔离数据目录、随机回环端口和本地夹具。未发布。保留工作区 Low NW。历史 stage-hardening.cjs 的 04c 仍失败，界外 Low 且 Everyone 可写目录仍可写，读和网络也没有完整隔离。

## Checkpoint 1 · 桌面

docs/ui 下 17 项与同级设计库逐项 SHA-256 相同。AGENTS 与 Creator 增加四份必读资料。原先本机排除的 AGENTS 和 HANDOFF 只提交适合仓库的内容，历史本机备忘另存。

- 添加模型采用主题强调色、文件与目录独立图标、12px 组间距。选择器通过 gguf 布尔开关设置固定 Windows 过滤器，未自动操作系统对话框。原生图 artifacts/bf-model.png。
- 预算卡按发送估算、输出预留、安全余量分别标注。中文诊断默认收起。执行器按可用列表与本会话绑定显示，用独立浮层切换。见 artifacts/bf-budget.png、artifacts/bf-provider.png。
- 拒绝组默认收起，表格和差异模式共用撤销逻辑。见 artifacts/stage-c/native/ignored.png。
- 移除旧反馈弹窗、入口和 Alt 拦截，外部 Agent 展示偏好移入常规设置。设置与 Ctrl+P、Ctrl+Shift+P 均保留恢复入口。见 artifacts/bf-settings.png 和 artifacts/bf-command.png。
- 挂件保留标题栏和状态栏，距可拖区域边界不足 28px 才吸附。真实插件 iframe 发送拖动协议，核验左吸附、关闭吸附和中部坐标 (500, 310)。见 artifacts/plugins-ui/native/bf-free.png。

npm run build、cargo fmt --check、cargo test --locked --offline（27/27）、cargo build --release --locked --offline 通过。进程监管单测在沙箱内报拒绝访问，在正常 Windows 权限下通过。原生 bf-ui、stage-c-ui、plugins-ui、workbench --engines、e5、e6 通过。scan-public.py 检查 396 项，0 命中。

## Checkpoint 2 · Stage B 插件来源、权限与更新

接续 Checkpoint 1（5af31e8）。应用版本保持 0.5.1。未推送、打标签、发布或使用付费 API。

- 新增 ed25519-dalek 2.2.0，关闭默认特性，启用现有 serde_json 的 float_roundtrip。经授权代理执行一次 cargo fetch，新增 13 个归档共 1,068,052 字节，仓库本地 .cargo-local 内逐一与 Cargo.lock 校验 SHA-256。缓存不入库。见[第三方依赖](stage-b-dependencies.md)。通过 tests/licenses.cjs 生成本机许可清单。
- ed25519-v1 覆盖公钥指纹、完整清单、版本及按路径排序的编码、长度与内容摘要。拒绝重名键、额外封套字段、签名不符和同安装签名版本重放。索引、下载地址、下载字节摘要、包快照、发布者核实和执行授权分别记录或展示。首次核实要比对独立渠道的完整指纹并显式确认。
- 本地包、开发目录、目录索引和更新地址共用差异与替换规则。开发目录变化只提示审查。应用时复查快照，数据格式变化需确认且声明可安全回退。SQLite 同条记录保存上版与待验证状态，激活验证结束前拒绝叠加更新。恢复后停用并清空执行授权，保留用户数据、产物与版本防重放记录。
- SDK/publisher.cjs 支持本机生成密钥、打包、校验、签名与验签。详见[中文](../../SDK/docs/PUBLISHING.md)和[英文](../../SDK/docs/PUBLISHING.en.md)。仅使用临时测试密钥，未提交私钥。

### 离线验证

用隔离 MODUHELM_HOME、随机回环端口、受控索引和下载服务运行 tests/publisher.cjs、stage-b.cjs 和 stage-b-ui.cjs。以下场景均通过。

| 用例 | 实测结果 |
|---|---|
| 同一已核实公钥，无新增权限 | 直接应用，仅继承当前仍有效的权限和工作区授权，撤销项未复活 |
| 同钥新增权限 | 拒绝保留原版和原授权。批准后新权限仍须单独授予 |
| 未签名或换钥 | 要求手动审查，清空执行信任与授权，停用 |
| 签名损坏、内容更改、预览后下载字节变化、开发目录变动 | 拒绝被篡改的候选或要求重新预览，保留原版 |
| 旧版本重放及不安全数据结构变更 | 拒绝应用 |
| 脚本启动异常、提交后未确认即终止 Core、回滚再启动 | 恢复正确版本，授权不回流，验证插件数据与产物摘要 |

WebView2 实测指纹输入错误、核实成功、拒绝与确认新增权限、脚本成功及抛错。证据在 artifacts/bf-verify.png、artifacts/bf-added.png、artifacts/bf-confirm.png。中断测试为终止测试进程，未物理断电。未接公网商店或生产密钥。签名仅证明来源与内容，激活探测不能证明业务正确或撤销外部副作用。数据回退依赖作者声明，卸载会结束此次安装的历史。

npm run build、cargo fmt --check、cargo test --locked --offline（29/29）、cargo build --release --locked --offline 均通过。此阶段 EXE 为 28,299,776 字节，较 Checkpoint 1 增长 167,424 字节。SHA-256 为 6609CB7B99D6756E32887327A261914FB662810A1E7EF6EB6495E8991C8EB9EB。

插件契约、设置、重启、远端、开发者、统计、空闲监视、集成、服务、语音准入、能力和提案、流式竞态、桌面与 revision 回归通过。backend-suite 伪造用户目录时原生调试端口未就绪，改用正常 Windows 用户环境和独立临时应用目录单独复跑原生 stage-b-ui、plugins-ui、bf-ui、e5、e6、stage-c-ui、workbench --engines，均通过。旧测试夹具按现有工作区私有边界、工具集、逐进程临时目录、显式单次审批和管理凭据契约更新。stage-hardening.cjs 复测仍在 04c 失败，未改该断言或 Low NW 策略。

backend-suite.cjs 共 14 组通过，含失败后单独复跑的 boundary、reliability security 和 security-v042。外部工作区 ACL 验证只归一化 Windows 写回的 D:AI 自动继承标志，仍核对权限条目、顺序与保护标志。公开扫描 python tests/scan-public.py 检查 405 项，0 命中。

## Checkpoint 3 · Stage F1 单写者与桌面附着

Checkpoint 2 为 2e13caf。该提交后工作树干净，再按用户追加指令启动 F1。未变更版本、授权策略或发布状态。

- Core::open 在迁移、标记中断或初始化业务状态前持有数据目录内 core.writer 文件的独占锁。端口不同也不能同时启动两个 Core。锁随进程释放，异常退出不依赖删除标记文件。约束范围是使用这套打开流程的 ModuHelm 进程，不能限制外部 SQLite 工具或旧版程序。
- 删除 Core::attach。附着端只有连接参数、窗口和托盘，不打开业务数据库，不运行第二套调度器、进程清理或迁移。常规桌面仍可与 Core 同进程。Tauri 类型仅在 viewer.rs、viewer/surfaces.rs 和 native.rs 内出现。store.rs 只在提交成功后向事件总线发布状态，窗口订阅方刷新统计、外观、绑定和设置。
- GET /api/jobs?snapshot=1 提供当前实例、事件游标和可见作业。先取游标，后取作业，重复事件只触发刷新。桌面以该游标订阅已有 SSE 事件环。展示动作检查活动显示进程与心跳。旧实例、旧客户端和未交付动作不能写入新回执。没有桌面时工作台和 show 返回 no_ui，通知、窗口和文件选择保留中文错误并返回 no_ui 错误码。
- 托盘可关闭独立桌面，管理端也可请求 detach。关闭按钮仍按原习惯隐藏到托盘。同进程桌面继续执行忙碌检查。独立附着支持窗口、通知、文件选择与应用内面板，原生桌面挂件和插件浮动面板仍需同进程桌面。详见[接口](../../AGENT-API.md)。
- 直连流占用模型并阻止忙时退出，不创建受管作业、历史或独立费用记录。测试使用本机模拟服务，不核算外部费用。客户端断连不保证外部提供商停止执行。

### 原生证据和回归

tests/stage-f1.cjs 使用独立的无头 Core 和可控的本地流式响应。启动同目录不同端口的第二个 Core 时写锁冲突，首个任务仍在运行。附着后 UI 和任务快照均出现正在生成的消息。管理端 detach 关闭桌面，无管理凭据请求返回 403。旧回执变为 no_ui，任务和 Core 实例保持原状。第二次附着后放行响应，快照游标可回放完成事件，任务完成，模拟上游只收到一次请求。重启 Core 后实例已更换，原任务仍为完成。截图见 artifacts/f1-attached-1.png 与 artifacts/f1-attached-2.png。

额外验证二进制公开扫描时，首次构建的依赖路径包含本机目录，且链接器将认证前缀和 hash、x-moduhelm-management、accepted 三个静态常量连续存放，触发 bearer 规则。后者经本地核对为常量拼接。认证解析改为按首个空格拆分并精确匹配方案，保留原凭据校验。发布配置的本机复现命令如下。该设置只在本次 PowerShell 构建进程有效，普通构建可能重新嵌入本机路径。扫描器和规则保持原样。

```powershell
$env:CARGO_HOME = (Resolve-Path .cargo-local).Path
$env:CARGO_NET_OFFLINE = 'true'
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$pwd=moduhelm"
cargo build --release --locked --offline
python tests/scan-public.py target/release/moduhelm.exe
```

npm run build、cargo fmt --check、cargo test --locked --offline（29/29）、cargo build --release --locked --offline 通过，保留 6 条既有编译警告。最终 EXE 为 28,305,920 字节，SHA-256 为 95A023F05168A4E600F38E9DE6C57731BB06D10C17CC2690A40C15A3987B0A63。公开扫描源码 407 项、EXE 1 项均为 0 命中。

最终 EXE 实测结果如下。日志保存在本机 artifacts/bf-verified-*.log，12 张 WebView2 截图汇总在 artifacts/stage-bf.html。截图、测试数据和构建缓存不入库。

- backend-suite.cjs 14/14。修复无窗口通知仅显示错误码的问题，保留中文提示断言并补测错误码。
- 原生与生命周期 15/15，依次为 stage-f1、background-attach、background-recovery、single-instance、stage-safe、workbench --engines、plugins-ui --native、stage-b-ui、bf-ui、stage-c-ui --native、e5、e6、desktop、NATIVE_TEST=1 revision、frontend-relay --native。单实例测试用富文本内容比较未发送草稿。异常退出 Core 时恢复程序重新启动服务，原来执行中的作业标为中断，没有自动重放。
- 跨阶段 18/18，依次为 stage-b、publisher、plugin-contract、plugin-v2、plugin-settings、plugin-restart、plugins、remote、integration、creator、statistics、services、voice-admission、cap-harness、stage-proposal、stream-races、desk、revision。另测 agent.cjs 自动启动、CLI 与 MCP、idle.cjs 60 秒与监视器均通过。
- 完整 stage-hardening.cjs 在第 172 行原始 04c 断言失败。普通工作区、ACL 恢复、R3 及单次批准此前各项通过。未改动此脚本和 scan-public.py。保留 Low NW 的已知限制，禁止据此宣称全面隔离。
