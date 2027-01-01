# UI Bridge v1

管理端调用 activate 或 widget.open 获得实例。声明式 panel 的 title 和 text 作为纯文本渲染。Web 贡献使用宿主返回的 assetUrl。两个入口可同时存在。示例见 [hello-plugin](../examples/hello-plugin/index.html) 和原生窗口的宿主转发器（源码仓库 `src/widget.html`）。

## 宿主字体

`mh:host-env` 的 `theme` 与 `appearance.fonts` 提供 `--mh-font-sans`、`--mh-font-mono` 两个 CSS 字体栈，包含用户选择和 ModuHelm-UI 后备字体。管理端 env.get 也返回 appearance.fonts。独立窗口通过同一环境消息同步。使用宿主组件库时 bootstrap 自动设置这两个变量及 --ui、--mono。自有样式的隔离页面可这样接收初始值和后续变化，旧宿主缺字段时保留本地默认值。

```js
addEventListener('message', e => {
  if (e.source !== parent || e.data?.type !== 'mh:host-env') return
  for (const key of ['--mh-font-sans', '--mh-font-mono']) {
    const value = e.data.theme?.[key] ?? e.data.appearance?.fonts?.[key]
    if (value && CSS.supports('font-family', value)) document.documentElement.style.setProperty(key, value)
  }
})
```

## 嵌入约束

宿主持有 instance，不能放进子页面、子页面 URL、共享状态或日志。将 assetUrl 用作同源 iframe 的 src，设置 sandbox="allow-scripts" 和 referrerpolicy="no-referrer"。不开放 allow-same-origin、弹窗、顶层导航或表单。响应还带 sandbox CSP、空默认源、禁止外部连接、禁止缓存。资源按实例 URL 前缀隔离，允许包内相对脚本、样式、图片、音频与 JSON，详见 [v2 契约](BACKEND-V2.md)。关闭时移除 iframe 并调用 widget.close，传 id、target 为 app 和 instance。

```js
// 在设置 frame.src 前注册监听器。只接收当前 frame 的消息。
async function receive(e) {
  if (e.source !== frame.contentWindow || e.origin !== "null") return
  const { id, method, params = {} } = e.data || {}
  if (typeof id !== "string" || typeof method !== "string") return
  const response = await fetch("/api/bridge", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body: JSON.stringify({schemaVersion:1, instance, method, params})
  })
  e.source.postMessage({id, ...await response.json()}, "*")
}
```

子页面消息中的 id 只用于关联回复。宿主必须从自己建立的 frame 映射取 instance，忽略子页面自报的身份。POST /api/bridge 最多 128 KiB。成功返回 schemaVersion 与 result，未授权、伪造顶层字段、方法或过期实例返回 403。禁止透传 Core 管理头。任何注册或授权变更之后重新激活，收到失效通知即卸载旧容器。

|method|params|result|
|---|---|---|
|mh.context|空对象|id、version、grants、surface、instanceId、binding、desktop|
|mh.data.get|key|value，缺失为 null|
|mh.data.set|key、value|ok|
|mh.settings.get|空对象|id、instanceId、values|
|mh.settings.set|values 对象补丁|id、instanceId、values|
|mh.credentials.probe|ref 为授权的 mh://local/default/provider/ID|available|
|mh.statistics.get|view、可选 limit 等，见[统计与隐私授权](HOST-ENV.md)|schemaVersion、scope、quality、data|

key 使用小写字母开头，余下为小写 ASCII 字母、数字或连字符，总长 1 至 40。每个插件的 JSON 数据上限为 65536 字节。见 [bridge.v1.json](../schema/bridge.v1.json)。

## 受控原生窗口

widget 为 true 且已授予 widget.desktop 时，管理端提交 `{"action":"widget.open","id":"demo","target":"desktop"}`。返回 label 为 widget_demo，existing 表示复用。关闭传同样的 id 和 target，action 改为 widget.close。每插件一个窗口，初始 360 × 260，尺寸范围 180 × 120 到 1200 × 900。URL、窗口标识和内容由宿主确定。窗口内使用独立 WebView 数据目录和同一转发协议，不注入主管理令牌。禁用或重载会关窗。使用 platform.extensions.desktopWidgets 判断可用性。无同进程主窗口时返回 400，message 为 DESKTOP_UNAVAILABLE。
