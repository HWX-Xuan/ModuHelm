# 授权与实际边界

## 身份

- 本机 Core 只监听 127.0.0.1。旧 Bearer 保留既有本机访问范围，管理动作叠加独立命名管道提供的管理头。GET /api/identity 返回当前客户端身份。
- POST /api/clients 仅供管理端。issue 请求示例为 `{"action":"issue","kind":"local","resources":["mh://local/default/plugin/demo"]}`。返回 id、accessToken 和 resources。仅签发时返回原值，数据库只存令牌摘要。list 返回 clients 数组。revoke 加 id 删除授权。预留远程身份，当前拒绝 remote。
- 受限客户端用 accessToken 作为 Bearer，仅可读取身份、订阅获准事件及 GET /api/resources/{kind}/{id} 摘要。kind 可为 plugin、job、run。精确匹配后返回 resource、state、enabled，不适用字段为 null。session 仅限定事件。客户端不能访问完整任务、配置或插件管理。ID 是逻辑标识，不允许路径、通配或百分号转义。
- UI 只持有宿主转发的消息，宿主保存随机实例。进程外工具只接收协议消息。不要向插件传递宿主请求头、原始提供商配置或管理对象。

## 插件授权

[权限清单](../schema/permissions.v1.json) 是允许申请的上限。安装不自动批准。展示本次需要的权限，让用户确认后提交 grant。后续调用和正常重启沿用该授权。新需求逐项 grant，revoke 立即撤销。禁用保留记录。直接 update、手动回滚和开发内容变更需要重新授权。update.apply 可继承执行信任和仍适用的普通授权。详见[更新规则](LIFECYCLE.md)。摘要是 Core 对 JSON 包内容的 SHA-256，包含 id、版本、声明和文件。没有发布者签名验证。

|权限|可执行的动作|
|---|---|
|data.read|按 key 读取本插件存储|
|data.write|写入本插件存储，不附带读权|
|statistics.workspace.read|读取对应主工作区的统计，需要 workspace.grant|
|sessions.metadata.read|读取对应主工作区的会话元数据，需要独立 workspace.grant|
|widget.desktop|允许可信宿主为该插件打开桌面挂件。停靠面板移出走独立机制|
|credentials.probe@mh://local/default/provider/ID|仅代理到所选提供商配置的 GET /models，返回 available 布尔值。不能设置地址、请求头或读取响应正文|
|tools.execute|允许经信任确认的入口在受限子进程中运行|

“信任此插件”绑定当前内容摘要，单独 trust 不增加权限。可撤销 trust。开发模式还需要用户显式选目录，目录选择不授予信任。宿主工具调用须同时满足已启用、已信任和 tools.execute。Harness 的 full 免审批，directory 或 custom.external 逐次 allow_once。没有永久提升终端或 OS 权限。

## Windows 证据范围

受限进程使用 Low IL、WRITE_RESTRICTED、环境白名单、标准句柄白名单和 Job Object。启动前验证完整性级别及 TokenIsAppContainer 为零。敏感文件还依赖应用目录 ACL 和完整性标签。一般文件读取及网络仍可用。受限进程各自使用临时目录，不能直接读取宿主私有的 sandbox-tmp。请勿将秘密写入进程临时目录。源码仓库的 `docs/reports/plugins-050.md` 记录了历史验证范围。请只为审查过的代码开启工具执行。Web 内容的 sandbox 与 CSP 不能替代 OS 隔离。错误与工具输入输出按常见敏感字段和令牌模式脱敏，无法识别所有自定义秘密。
