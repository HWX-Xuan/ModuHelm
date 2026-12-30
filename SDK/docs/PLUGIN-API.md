# Plugin API v1

本次接口面向本机宿主。产品版本仍是 0.4.5。清单接受整数 1 和 2，新增功能见 [v2 契约](BACKEND-V2.md)。实例、目录与凭据由 Core 管理。示例见 [hello-plugin](../examples/hello-plugin/plugin.json) 和 [local-tool](../examples/local-tool/tool.ps1)。

## 联调入口

从仓库根目录以普通 Windows 用户执行。夹具自动创建临时目录，向系统申请回环端口，启动并关闭自己的 Core。Node 只用于开发测试。

```powershell
$env:BIN = (Resolve-Path target/release/moduhelm.exe).Path
node tests/plugins.cjs
node tests/plugin-restart.cjs
node tests/plugins.cjs --native
```

[主夹具](../../tests/plugins.cjs) 中 request、admin、events、plugin、bridge、tools 是可运行调用示例。URL 基址是当前 Core 的 http://127.0.0.1 加端口。普通 API 需要 Authorization 头，值为 Bearer 加本机令牌。下表的管理请求还要 X-ModuHelm-Management。只能在可信宿主取用这两个值。[Bridge](UI-BRIDGE.md) 单独使用实例能力。响应均为 JSON，错误为 `{"error":{"code":"...","message":"..."}}`。401 表示缺少或已失效的身份，403 表示拒绝，400 PLUGIN_ERROR 表示插件操作或参数失败。

## 发现与管理

|方法与路径|请求及返回|
|---|---|
|GET /api/capabilities|保留 version 3。platform.host、workspace、sandbox、extensions 提供执行环境、资源根、隔离及界面能力|
|GET /api/plugins|管理。返回 plugins 数组、safeMode 和旧 adapters 的 id、name、version、resource|
|POST /api/plugins|管理。按 action 分派，见下表|
|POST /api/plugin-dev/create|管理。传 id、name，返回模板 bundle 和预览。无落盘或执行|
|POST /api/plugin-dev/preview|管理。传 bundle，返回 manifest、digest、installed、added、removed、resetsAuthorization|
|POST /api/plugin-dev/package|管理。传 bundle，返回规范化 JSON 包和预览。将响应中的 bundle 作为包保存|
|GET /api/harness/tools|工具目录。tools、builtins、baseTools、toolsets、executionClasses、concurrent|
|GET 或 POST /api/adapters|原适配器管理流程不变，适配器不会获得插件授权|

插件记录包含 id、manifest、source、digest、trusted、enabled、available、active、grants、canRollback、failures。active 指存在 UI 实例。工具按次启动。管理面板用 available 判断是否可激活。

|action|除 action 外的字段|成功结果|
|---|---|---|
|list|无|与 GET 相同|
|get、enable、disable、rollback|id|插件记录|
|preview|bundle 或 directory|预览对象|
|install|bundle、digest|新记录，默认禁用|
|develop|directory、digest|本地开发记录，默认禁用|
|update|id、bundle、digest|新记录，禁用，保留上个快照|
|trust|id、digest、trusted 布尔值|插件记录|
|grant、revoke|id、digest、permissions 字符串数组|插件记录|
|activate|id|instance、assetUrl、panel、pluginId|
|widget.open|id、target 为 app 或 desktop|应用内同 activate，桌面返回 label 和 existing|
|widget.close|id、target，应用内还需 instance|ok|
|tool.call|id、digest、arguments 对象|ok、result、executionClass、isolation|
|uninstall|id|ok、dataRetained|

## 从样例创建安装包

```js
const bundle = {
  manifest: {schemaVersion:1,id:"example",name:"Example",version:"1.0.0",
    permissions:["data.read"],contributions:{panel:{title:"Hello",text:"First panel"}}},
  files: {}
}
const view = await admin("plugins",{action:"preview",bundle})
// 展示清单及 added、removed，用户确认后再提交当前摘要
await admin("plugins",{action:"install",bundle,digest:view.digest})
await admin("plugins",{action:"enable",id:"example"})
```

包仅接受 manifest、files。文件值为 UTF-8 文本或 base64 对象，大小与类型限制见 [v2 契约](BACKEND-V2.md)。目录使用 plugin.json 清单。JSON Schema 的相对引用由本地同目录文件解析，.invalid 标识不需要联网。

继续阅读 [权限](PERMISSIONS.md)、[生命周期与工具协议](LIFECYCLE.md)、[Bridge](UI-BRIDGE.md) 和 [事件](EVENTS.md)。
