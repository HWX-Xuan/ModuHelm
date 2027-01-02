# 插件管理 API · ModuHelm v0.6.1

[English](PLUGIN-API.en.md) · 本接口面向可信本机宿主。清单接受整数 1 和 2，新增功能见 [v2 契约](BACKEND-V2.md)。实例、目录与凭据由 Core 管理。示例见 [hello-plugin](../examples/hello-plugin/plugin.json) 和 [local-tool](../examples/local-tool/tool.ps1)。

## 从便携包开始

1. 先看 [v2 清单](../schema/plugin.v2.json)、[hello-plugin](../examples/hello-plugin/plugin.json) 与官方 **ModuHelm-UI 设计规范**（[基础规范](../../docs/ui/BASIC.md) · [推荐规范](../../docs/ui/RECOMMENDED.md) · [样式库](../../docs/ui/moduhelm.css) · [离线组件展厅](../../docs/ui/index.html)，也可通过 `POST /api/plugin-dev/schema` 或 `agent.cjs plugin_schema` 查询 `ui-design` / `ui-basic` / `ui-recommended` / `ui-kit` 主题）。阅读清单、示例和编写文件不需要管理令牌。
2. 可信客户端使用 [本机管理授权](../../AGENT-API.md#本机管理授权)。当前 `agent.cjs request` 不会为插件管理和开发接口自动附加管理头。CLI、MCP、SDK 可用 plugin_schema、plugin_validate、plugin_preview 和 plugin_propose。提案由可信界面确认。
3. 校验和预览后核对摘要、权限与来源。用户可在扩展中心导入 JSON 包或打开开发目录。直接安装后分别读取信任、授权与启用状态，再检查 UI 或工具是否可用。
4. 内置创造模式可提交安装提案。不要根据生成的文本自动确认提案。详见[创造与授权](BACKEND-V2.md#创造与授权)。

## 源码仓库联调（可选）

从仓库根目录以普通 Windows 用户执行。夹具自动创建临时目录，向系统申请回环端口，启动并关闭自己的 Core。测试夹具仅在源码仓库内提供。

```powershell
$env:BIN = (Resolve-Path target/release/moduhelm.exe).Path
node tests/plugins.cjs
node tests/plugin-restart.cjs
node tests/plugins.cjs --native
```

源码仓库的 `tests/plugins.cjs` 中 request、admin、events、plugin、bridge、tools 是可运行调用示例。URL 基址是当前 Core 的 http://127.0.0.1 加端口。普通 API 需要 Authorization 头，值为 Bearer 加本机令牌。下表的管理请求还要 X-ModuHelm-Management。只能在可信宿主取用这两个值。[Bridge](UI-BRIDGE.md) 单独使用实例能力。响应均为 JSON，错误为 `{"error":{"code":"...","message":"..."}}`。401 表示缺少或已失效的身份，403 表示拒绝，400 PLUGIN_ERROR 表示插件操作或参数失败。

## 发现与管理

|方法与路径|请求及返回|
|---|---|
|GET /api/capabilities|保留 version 3。platform.host、workspace、sandbox、extensions 提供执行环境、资源根、隔离及界面能力|
|GET /api/plugins|管理。返回 plugins 数组、safeMode 和旧 adapters 的 id、name、version、resource|
|POST /api/plugins|管理。按 action 分派，见下表|
|POST /api/plugin-dev/schema|管理。传空对象或 topic，获取清单、Bridge 或设计契约|
|POST /api/plugin-dev/validate|管理。传 bundle 或 directory，读取 ok 与 errors|
|POST /api/plugin-dev/create|管理。传 id、name，返回模板 bundle 和预览。无落盘或执行|
|POST /api/plugin-dev/preview|管理。传 bundle，返回 manifest、digest、installed、added、removed、resetsAuthorization|
|POST /api/plugin-dev/package|管理。传 bundle，返回通过校验的 bundle 和预览。将响应中的 bundle 作为包保存|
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
|publisher.trust|id、digest、fingerprint、trusted:true、confirm:true|核对完整公钥指纹后按安装固定，撤销用 trusted:false|
|update|id、bundle、digest、currentDigest，按需 confirm:true|保留上个快照，检查 pendingActivation|
|update.check、update.apply|检查传 id，应用回传 currentDigest、digest、网络源 downloadSha256，按需 confirm:true|预览或应用结果，变更后回读 get|
|activation.result|id、digest、ok|确认激活或恢复上一快照|
|trust|id、digest、trusted 布尔值|插件记录|
|grant、revoke|id、digest、permissions 字符串数组|插件记录|
|activate|id|instance、assetUrl、panel、pluginId|
|widget.open|id、target 为 app 或 desktop|应用内同 activate，桌面返回 label 和 existing|
|widget.close|id、target，应用内还需 instance|ok|
|tool.call|id、digest、arguments 对象|ok、result、executionClass、isolation|
|uninstall|id|ok、dataRetained|

## 发布与权限复核

离线用 Node.js 22 运行 [publisher.cjs](../publisher.cjs)。详见[签名与更新协议](PUBLISHING.md)。版本只接受三段 ASCII 数字，总长不超过 32。开发目录签名旁文件为 plugin.signature.json。预览核对 publisher、publisherTrusted、requested、granted、added、removed、data、needsConfirmation 和 replay。首次固定公钥要独立核对指纹。传输摘要和发布者名称均不能授予信任。

同一固定公钥只保留仍有效且仍被请求的授权。新增权限需先确认更新再单独授予。缺签或换钥需人工审查，替换后禁用并清权。坏签名和不可安全回退的数据变更会阻止更新。待激活时重启或验证失败恢复旧版，禁用并清空执行信任及普通、工作区授权。

网页的 `mh:host-env` 传递宿主字体，见 [Bridge](UI-BRIDGE.md)。外壳受隔离且保留宿主恢复入口。声明式服务、上下文和调度配置受宿主约束。外部 Harness 与原生能力提供者需要独立 trustNative 确认，具有本机用户权限，无沙箱。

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

包仅接受 manifest、files 与可选 signature。文件值为 UTF-8 文本或 base64 对象，大小与类型限制见 [v2 契约](BACKEND-V2.md)。目录使用 plugin.json 清单。JSON Schema 的相对引用由本地同目录文件解析，.invalid 标识不需要联网。

继续阅读 [权限](PERMISSIONS.md)、[生命周期与工具协议](LIFECYCLE.md)、[Bridge](UI-BRIDGE.md) 和 [事件](EVENTS.md)。
