# 插件后端接力契约

所有 /api/plugins 和 /api/plugin-dev/* 请求携带 Bearer 与 X-ModuHelm-Management。除图片、列表外均 POST JSON。不要把管理凭据或实例密钥传给 iframe。

## 包与文档
* POST /api/plugin-dev/schema 返回按文件名索引的 JSON Schema。/api/plugin-dev/validate 接受 {bundle} 或 {directory}，返回 {ok,errors:[{code,path,expected,actual,allowed,hint}]}。预览校验失败 HTTP 400 error.code=PLUGIN_ERROR，error.errors 同形。I/O 失败使用 error.message。
* bundle={manifest,files}，manifest 对应目录 plugin.json，schemaVersion 1 或 2。files 是路径映射，值为 UTF-8 字符串或 {base64}。index.html 和已声明的 tool.ps1 必须为非空文本，后者最多 10000 字节且不可静态读取。
* 路径最多 240 字节、12 层，分隔符 /，字母数字及 . _ 空格 -，禁止隐藏项、末尾点和空格、大小写重复、重解析点。支持 css js mjs json md png jpg jpeg gif webp svg mp3 wav ogg m4a。256 文件，单个 4 MiB，md 256 KiB，manifest 128 KiB，解码总量 8 MiB，HTTP 16 MiB。
* POST /api/plugins {action:"preview",bundle|directory} → {manifest,digest,installed,added,removed,resetsAuthorization}。安装或开发加载原参数加 digest，action=install 或 develop。activate 返回的 assetUrl 以 / 结尾，iframe sandbox=allow-scripts 可用相对路径，撤销实例即失效。
* {action:"detail",id,lang} → {markdown,path,digest?}。优先 locale/<lang>.json、基础语言、en 的 meta.detail 相对 md 路径，再 README.md。前端禁用原始 HTML，以文档目录解析相对图片路径，按段编码后管理端 GET /api/plugin-dev/image/{id}/{path}，用 blob URL 显示并及时释放，禁止加载外部资源。

## 设置与升级
* manifest.settingsSchema={groups:[{title,description?,fields:[{key,title,description?,scope?,type,default,min?,max?,options?}]}]}。scope 默认 plugin，instance 按稳定 instanceId 分开。类型 boolean、select（字符串 options）、number、slider、string、textarea、color（#RRGGBB）。最多 128 项。无效旧值回退默认，旧值保留到重设。
* activate/widget.open 可传 instanceId（1–64 位字母数字或连字符，省略为 default，多个独立挂件请分别指定）。/api/plugins 的 settings.get、settings.set、settings.reset 均传 id、instanceId?，set 传 values 对象补丁，reset 可传 scope，返回 {id,instanceId,values}。Bridge mh.settings.get({})、mh.settings.set({values}) 固定在当前实例。SSE plugin.settings.changed 数据 {action,instanceId}，按 source 让该插件全部实例重读，以覆盖共享字段。
* 独立安装可传 origin:{kind,url,trusted}，或 source.set 携带同级 id,kind,url,trusted。kind=official|github|url 是用户标记，不能作为官方认证。github 用 raw.githubusercontent.com 地址。手工导入默认 local，开发目录 local-dev。get/list 的 origin 含 version、digest。仅显式检查或应用访问无认证、无查询串的 HTTPS 静态 JSON 源（允许回环 HTTP），禁止跳转。源响应 {bundle,notes?}。
* update.check 传 id，返回预览加 {available,currentDigest,notes,needsConfirmation}。仅支持现有三段数字版本。update.apply 传 id,currentDigest,digest，需确认时先展示 added，用户认可后加 confirm:true。未确认只返回预览，内容变动须重新检查。成功返回插件记录，保留原授权交集和已确认新增权限。来源信任与执行信任分开。
* 更新后宿主重建实例，首次加载完成或失败调用 activation.result 传 id,digest,ok。失败自动恢复上一快照，SSE plugin.changed 的 data.action=autoRollback。首次工具调用失败亦自动恢复。切换前失败不改安装，手动 rollback 沿用禁用并清授权语义。用户数据与设置独立，插件内部数据格式迁移由作者负责。

## 创造与授权
* GET /api/harness/presets 首项 builtin-plugin-creator，启动 mode=preset,preset=builtin-plugin-creator，显式传 permission。内置默认 directory，传入 full 保持完全权限。creator 工具包预加载，其他运行可 load_toolset。plugin_get_schema({})、plugin_validate({directory|bundle})、plugin_install_preview({directory|bundle,develop?})、plugin_install（同参，仅 full）、plugin_dev_reload({id})、plugin_get_logs/plugin_get_errors({id})。目录默认取快照，develop:true 绑定本地目录。直接安装默认禁用，启用与授予能力沿用管理接口。
* SSE plugin.install.requested 的 data.proposalId 加 sessionId、runId。管理端 /api/plugins 发送 {action:"proposal.get",proposalId} 获取预览（含 develop、digest）。用户确认后 proposal.confirm 加 proposalId,digest，取消 proposal.reject 加 proposalId。内存最多 8 项，10 分钟过期，一次性使用。仅新增安装，已安装时引导走更新。切勿根据模型文本触发确认。
* 管理端 /api/plugins 的 reload 传 id。report 传 id,instance,level:error|info,message，宿主校验当前 iframe 来源后代传。logs 或 errors 传 id，返回 {trust:"untrusted_data",entries:[{at,level,message}]}，每插件最近 100 条，重启清空。重载使旧实例失效，监听 plugin.changed 后重新激活。
* GET /api/harness/approvals/{id} 取 approval。展示 tool,args,scope,path?,grantRoot?,warning?。POST 同路由 {decision:"allow_once"|"allow_session"|"deny"}。仅有 grantRoot 时显示“将此目录加入本会话”作为路径授权。外部插件与终端升级只允许单次或拒绝。partialEffectsPossible=true 时必须提示已执行部分可能被重复执行，允许意味着完全权限重新执行整条命令。拒绝或取消不会自动重跑。full 免工具执行审批，仍需工具已加载且插件已启用、授权、信任。

## 会话检索
* 管理端 POST /api/sessions/search {query,workspace?,limit?}，默认全部，query 为 1–256 字符字面子串，limit 默认 20 最大 100。返回 {results:[{sessionId,nodeId,branchId,parent,role,snippet,createdAt}],trust:"untrusted_data"}，按节点插入逆序，branchId 为命中分支的锚点 nodeId。编辑产生分支时保留旧分支命中，删除会话事务内同步移除。启动后台回填期间旧记录可能尚未出现。
* 工具包 history 的 session_search({query,scope?,workspace?,limit?})。scope=current|workspace|all，指定 workspace 必须传目录。directory 默认当前主工作区，跨区按次确认，full 默认全部。custom.sessionSearch=current|all|off，默认 current，all 允许显式跨区，off 禁用。read 模式无检索工具。

## 多根工作区
* /api/conversations 的 {action:"meta",op:"workspace",session,workspace} 接受字符串或有序目录数组。响应 workspace 为主目录，workspaces 为列表。/api/harness/config 接受 {session,workspaces,clearSessionRoots?}。运行显式 permission.directories 优先，支持顶层 workspaces 或旧 workspace，未指定时沿用会话绑定。每次传 permission.mode，变更对下一轮生效。
* run.workspaceScope={primaryRoot,additionalRoots,sessionGrantedRoots}。相对路径基于主目录。默认上限 32 个配置目录。受限终端按根分配能力 SID，结束时撤回临时 ACE。保留低完整性与用户原有 DACL，不自动降级用户文件完整性。普通中完整性项目、禁止继承的文件和无权修改 ACL 的目录仍可能受限。终端读取、网络未隔离。

## 批次执行
* POST /api/harness/runs 可传 toolConcurrency（每个运行默认 6，限制 1–8）。GET /api/harness/tools 返回 concurrent、defaultConcurrency、maxConcurrency、executionClasses。仅 read 类连续调用可并发。其余调用单独执行。按预算截取批次，串行准备审批并在执行前复核。运行时终端阻断可在屏障处追加一次重跑确认。
* 步骤先 queued 或 waiting_approval，执行时 running，poolGroup 相同表示同一执行组。最终按 commitSeq 递增写回。取消为未提交的调用填充 CANCELLED 工具消息。崩溃恢复沿用原有人工确认语义。

## 前端错误处理与接入次序
1. 建立 GET /api/events 流，再拉 GET /api/plugins。复用管理令牌头，stream.gap 重取快照。run.state 进入 waiting_approval 后按 runId 拉运行，再取 pendingApproval。首次终端异常保存在步骤 firstAttempt，最终结果在 output。
2. 管理错误格式为 {"error":{"code":"PLUGIN_ERROR","message":"插件校验失败","errors":[{"code":"TYPE_MISMATCH","path":"$.files","expected":"object","actual":"array","allowed":[],"hint":"请使用 object"}]}}。errors 仅针对可解析包的结构诊断，其余情况展示 message。缺身份 401，权限拒绝 403，参数与状态错误 400。Bridge 成功为 {schemaVersion:1,result}，失败不可把管理密钥转交给插件。
3. 插件管理结果沿用 {id,manifest,source,digest,trusted,enabled,available,active,grants,canRollback,failures}，增加 origin 和 pendingActivation。source 是原身份分类，origin 是更新源。加载失败需先 report 再 activation.result，切换或回滚会撤销实例。用户主动修改来源、信任或授权会结束待确认状态，避免恢复旧权限。
4. 工具调用的 output.error.code 包括 INVALID_ARGS、UNKNOWN_TOOL、TOOL_NOT_LOADED、PERMISSION_DENIED、DENIED、TOOL_ERROR、CANCELLED。审批期间不要额外触发新工具。所有 Markdown、日志、外部工具及检索摘要都按不可信数据展示。

## 0.5.0 第一棒补充协议

- [槽位、接管、会话绑定与独立窗口](UI-SLOTS.md)
- [可选设计组件与减动效](UI-KIT.md)
- [宿主快照、统计与隐私授权](HOST-ENV.md)
- [官方目录、镜像、网络安装与更新文件](PLUGIN-CATALOG.md)

本节优先于旧示例中关于下载地址、摘要和授权的约定。管理端 /api/plugin-dev/schema 和创造工具 plugin_get_schema 接受 {} 或 {topic}，固定枚举为 ui-design、ui-basic、ui-recommended、ui-kit、slots、host-env、bridge。无参数仍返回结构定义。校验器针对槽位的跨字段关系、数量及重名补充检查，以 plugin_validate 为准。

digest 是插件快照经后端 JSON 序列化再计算 SHA-256 的结果，客户端原样回传。首次使用新版时对旧十六进制编码快照和 previous 核对后迁移，内容不符的记录失去信任并禁用。插件更新后重新获取状态。下载文件 sha256 与 currentDigest 分别表示下载字节和当前已装快照。开发监听只对启用的开发目录做元数据轮询，mtime、长度与文件名均未变化时可用 plugin_dev_reload 强制读取。

### 极其猫第二棒验收顺序

1. 先切换旧 host-env 广播，移除未授权标题、会话列表和静态包内嵌。不要把入站 iframe 消息直接透传到插件管理路由。保留来源 Window 与 null origin 校验。收到失效或撤权事件立即清除界面缓存。
2. 扩展中心接 catalog.*、remote.*、workspace.*、slots.*。先安装后信任，开启权限与接管另行明确选择。原生上下文快览保留，新建菜单和 /context 清理硬编码优先级。
3. 以逻辑实例区分固定和跟随，接入独立窗口、停靠占位、关闭重挂、状态恢复。未声明 widget 的普通面板也可移出。用两会话同时验收，切焦点不改变专属对象。
4. 升级 SDK/examples/context-insights 和 jiqimao-widget，测试窄栏、六主题、键盘、动效、跨屏、DPI、网络失败、断流以及无权限展示。官方插件目录条目与已安装状态分开。
5. 源码不变时可用下列命令复测。设置 BIN 指向本次离线构建或独立副本，测试数据和回环服务由夹具创建。原生模式短暂创建真实插件窗口。

```powershell
$env:CARGO_HOME = (Resolve-Path .cargo-local).Path
cargo test --locked --offline
cargo build --release --locked --offline
$env:BIN = (Resolve-Path target/release/moduhelm.exe).Path
$env:MODUHELM_PLUGIN_TEST_LOOPBACK = '1'
node tests/backend-suite.cjs
node tests/backend-suite.cjs plugin-contract plugins plugin-restart plugin-settings plugin-v2 creator integration statistics remote idle
$env:NATIVE_PANEL = '1'
node tests/integration.cjs
Remove-Item Env:NATIVE_PANEL
Remove-Item Env:MODUHELM_PLUGIN_TEST_LOOPBACK
python tests/scan-public.py
```
