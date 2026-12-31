# Stage A 候选验证记录

基线 8a9345a，dev/v0.5.1-stage-a。临时 HOME、随机回环端口、本地模拟模型，未付费、未提权。提交以本分支 git log 为准。

## 1　文件与终端

- 重建基线，次轮写图目录成功，非法 limit 被接受，普通目录拒写后输出 QA 仍报成功。基线取消一次 176 ms，原 QA 曾为 5316 ms。
- npm run build，cargo fmt --check，cargo test --locked --offline，cargo build --release --locked --offline。重放上轮 QA 的隔离脚本，另加跨会话和重复取消。
- A1 同会话次轮可列 PNG，拒绝写入后文件不存在。父级和异会话列目录分别待批，Low IL 读取也受阻。正常退出图片目录及三个取消任务的独立临时区均清理。终端仍非全面读隔离。
- A2 运行 1.2 秒后取消 6 秒睡眠，至观察到终态 95、90、89 ms。三次终端均 cancelled，每批三条 CANCELLED 回执，尾写未落盘。重启时在途步骤标 unknown。
- A3 普通双根终端均未写入，内置写入成功。末条成功仍记录 permissionDenied、partialFailure、ok=false。托管双根均写入。四根 ACE 数分别 6→7→6、6→7→6、4→5→4、4→5→4，无遗失或多余 ACE。托管目录 DACL 自动继承标志变为 AI，普通目录 SDDL 完全恢复。未调整普通目录安全标签。PowerShell 诊断依赖解释器，不能证明任意子程序的副作用。
- A4 负数、字符串、浮点、null、零均返回 INVALID_ARGS，补充上下界和省略参数单测。

## 2　更新、安全模式与缓存

第一阶段提交 897f0db。cargo fmt --check、离线测试 22/22、release 通过。隔离 Node 回归如下。

- plugin-settings.cjs、remote.cjs、plugins.cjs 通过。来源受信也需确认，拒绝新增权限或候选内容变化保留原版。两条路径新摘要均禁用且不继承信任或授权。显式激活失败、首次 RPC 失败和手动回滚均清权，已确认版本连续三次失败仍隔离。首次回归旧夹具预期直接进入三次隔离，实测先回滚，现分两步断言。
- stage-safe.cjs 原生冷启桌面、后台、无窗，安全附着与杀掉测试 Core 后恢复通过。已启用插件始终不可激活。普通 Core 遇安全启动拒绝附着，保留原服务与任务，在 startup.log 说明重启。常规 JSON 成功、401、插件校验 400 均 no-store。错误路径增加脱敏，不承诺自动识别任意用户文本中的秘密。

## 3　独立客户端

第二阶段提交 c28b18f。离线 Rust 22/22，release 重编。隔离复制 EXE、agent.cjs、SDK 和双语文档，无宿主源码。在客户端目录运行 agent-author.cjs 的 CLI 和 SDK 命令，完成 schema、静态无权限包校验、预览、提案。管理端夹具先拒绝再确认，均拒绝重放。通用请求不能校验、提交、管理或更改 Harness 配置。错误摘要和目录参数被拒，输出未含两种测试凭据。

agent.cjs 验证 17 个 MCP 工具与发现表一致，服务版本 0.5.0。agent-integrate.cjs 重复接入复用，路径、externalKey、revision、engineId、清单变化均报告冲突，exec 本地桩可运行。creator.cjs 通过。五份中英文入口文档的 76 个本地文件链接均能解析，未查锚点或外链。此目录仅作发行接口夹具。

## 4　桌面与联合回归

第三阶段提交 bd21c00。以同一 release EXE 复核原生 WebView2，使用临时 MODUHELM_HOME 和随机回环端口。以下 Node 脚本均位于 tests/，另用本地 QA 脚本重放上一轮场景。

- stage-proposal.cjs 先拒绝再确认。分别拦截授权、信任、启用、激活并返回 400，每次对照安装、授权、信任、启用、激活五项回读，界面显示具体失败步骤。重试未重复确认，只授予勾选的 data.read。最终真实 iframe 显示 Local panel。
- U1 受限写入拒绝后平铺完整命令、cwd、QA 输出、拒绝和重复副作用提示。U2 跨区卡显示全部工作区、查询 QA、单次允许与拒绝，提交会话决定得到 400 并说明仅支持单次。U3 读写卡分别显示可读或可读写目录、同目录及子目录范围和撤销途径。四张卡内容宽与可视宽均为 739 px。
- U4 在 1440 和 900 px 两档宽度测试模式、权限菜单。Tab 与方向键移动，Esc 关闭并归还焦点 4/4。自定义权限窗口初始焦点在目录输入框，Esc、取消归还焦点 4/4。
- U5 在 900 × 720 窗口连续发送长代码，第 1、12、24 轮距底从 122、5188、10715 px 降至 0、−1、0 px（分数像素取整）。人工上滚 900 px 后收到第 25 轮，距底 1361 px，一键回底 0 px。缩至 620 px 时面板 400 px，无横向溢出。
- I1 同场景启动预热 12 秒，窗口可见、无任务。各计数为一次观测，无外部 HTTP 请求。空闲 status、hardware、state 间隔分别为 5、15、30 秒，活跃任务、审批及事件仍触发刷新。

| 采样 | status | hardware | state | harness/runs | 合计 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8a9345a，60001 ms | 80 | 36 | 9 | 2 | 127 |
| 候选，60002 ms | 12 | 4 | 2 | 2 | 20 |

每分钟少 107 次，降幅 84.25%。首次 plugins-ui.cjs --native 检出固定会话面板在状态刷新前误显示为跟随。补查会话树后保留原断言，九个视图及来源标识通过。frontend-relay.cjs --native 通过。

- C1 creator.cjs 写入首步创建目录并核验文件，widgets 拼写错误直指 widget。A4 非法类型再次拒绝。用真实 PowerShell 落盘标记确认已运行，取消到终态 82 ms。联合 QA 另测三次 89、87、87 ms。测试模型请求未见夹具凭据。
- M1 remote.cjs 使用本地模拟源检查官方与大陆镜像预览、索引和包地址，摘要不符阻断。仅映射匹配官方仓库的原始包链接。UI 分列两种来源。未访问公网 CDN。
- 重跑 plugin-settings.cjs、plugins.cjs、stage-safe.cjs、agent-author.cjs、agent-integrate.cjs、agent-sdk.cjs 通过。旧图目录加固、孤立临时目录回收及附着时无法判定安全模式的处理一并收紧。
- 路线图 A2 补测使用独立客户端目录中的 CLI 提交零权限面板，原生界面先拒绝、再批准并启用。两次旧提案重放均 400。初测自动化连到前一进程遗留的调试端口，夹具改为等待端口文件更新。完整重跑后新进程读到 enabled=true、grants=[]，从已安装列表手动打开可见 Offline note。未自动恢复面板窗口。

## 构建与边界

最终 npm run build、cargo fmt --check、cargo test --locked --offline（23/23）、cargo build --release --locked --offline 通过，保留六条已有编译警告。python tests/scan-public.py 扫描 329 项，0 命中。未新增 crate、未更改版本或锁文件，未打包、推送或发布。未使用真实凭据、付费服务或 UAC。发布者签名留至 Stage B，当前未签名更新须重新授权和信任。

产物为 target/release/moduhelm.exe，SHA-256 为 E7F69650DE92175EF51ED1A482A7FDD1EE18119C9E03FCFB3B3D77B70C4251DE。
