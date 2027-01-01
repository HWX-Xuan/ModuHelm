# 生命周期与进程外工具

## 注册与恢复

1. 读取 [v1](../schema/plugin.v1.json) 或 [v2 清单](../schema/plugin.v2.json)。id 用小写字母开头、1 至 40 个小写 ASCII 字母、数字或连字符，mh- 为内置保留。version 为三段数字。贡献至少声明 panel、web、tool 中一项。widget 需要 panel 或 web。未知字段被拒绝。
2. preview 后展示新增、移除权限和摘要。同样的包加 digest 才能 install。来源由宿主决定。builtin、official、experimental 是内置的三个声明式示例。外部 JSON 包均为 thirdParty，开发目录为 development。随附项目不可卸载。
3. enable 不运行脚本。activate 按需创建 UI 实例。授权变动、禁用、升级和卸载会使旧实例失效。update 仅用于同 id 的第三方包，rollback 保留一层历史。同一受信公钥只继承仍在请求范围内的有效授权，新增权限与数据格式变化先确认。其他发布者或缺签仅可手动更新并清权，验签失败拒绝。回滚停用并清空执行授权。来源更新见下表。独立数据目录以随机 id 分配，卸载保留目录，重装不自动继承。
4. 本地开发先 preview 加 directory，随后 develop 加同一绝对目录及 digest。只读取 plugin.json 和声明需要的文件。禁止最终目录或入口为重解析点。每 800 ms 检查启用中的开发目录，发现变化发出 reviewRequired，旧快照保持生效。reload 仅读取预览，update.apply 重新读目录并核对目录身份和摘要。
5. 新 Core 以 --safe-mode 启动时禁用本次运行的插件激活、工具和开发监听，不清除持久设置。进程异常、超时和协议错误连续三次后自动停用，发 quarantine。检查后由用户重新 enable。

## 来源更新

|动作|行为|
|---|---|
|update.check|对比版本，返回摘要和新增权限。未签名更新均需要明确确认|
|update.apply|回传 currentDigest、digest 和更新端 downloadSha256，按 needsConfirmation 确认|
|activation.result|在待激活阶段报告失败可恢复上一快照，恢复时禁用并清权。工具协议失败也可能触发恢复，不能依赖所有业务错误自动回滚|

详见[签名契约](PUBLISHING.md)。切换版本后回读实际插件记录和工作区授权。

## 工具协议

示例 [local-tool](../examples/local-tool/plugin.json) 对传入 text 统计行数和 UTF-16 单元数。Windows v1 允许一个 tool.ps1 入口。实现其他语言的协议服务可由已审阅的入口通过标准输入输出对接，额外运行时由插件自行说明。摘要只验证包内文件，无法验证外部程序。宿主不安装任何运行时。

管理端可用 tool.call 直接测试，传 id、digest、arguments。调用前启用、授权 tools.execute 并信任当前内容。每次新建进程，UTF-8 单行 JSON-RPC 2.0，参数对象最多 32768 字节，每个返回帧含换行不超过 65536 字节，超时 12 秒。错误不透传进程 stderr。结果以不可信数据处理。调用结束、取消或权限变更时清理进程树。已执行的外部副作用无法撤销。

|protocol|调用顺序|
|---|---|
|jsonrpc|method 为清单 tool.name，params 为 arguments，id 为 1|
|mcp|initialize 协商 2025-06-18，notifications/initialized，tools/list 核对清单声明名称与对象输入，tools/call 传 name、arguments|

MCP 只处理首个工具列表页和声明的单工具。未实现远端传输、动态多工具、服务端反向请求或完整输入 schema 校验。协议参见 [MCP 生命周期](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle)、[stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) 和 [工具](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)。

## Harness

工具名为 plugin_ 加插件 id，v1 向模型声明可选 text 字符串。首次模型请求不主动展开。调用 load_toolset 并传 name 为 plugins，或启动时显式传 toolsets 数组。候选在运行开始时冻结，权限、预设与当前步骤工具清单共同限制调用。full 直接调用，directory 及 custom.external 逐次批准 allow_once，拒绝 allow_session。插件 id 为 install 时工具名为 plugin_ext_install。授权代次改变后原运行不能继续调用旧入口。插件执行失败不自动重试。工具返回按队首顺序提交，step.commitSeq 从 1 开始，executionClass 为 read、serial 或 serial-external。只读并发默认上限 6，按 [执行契约](BACKEND-V2.md) 处理屏障。核心意外中断保留原 confirm_unknown 核验与恢复流程。
