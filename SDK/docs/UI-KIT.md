# UI Kit v1
在 contributions 声明 `"uiKit":{"name":"moduhelm","version":1}` 和 `"web":"index.html"`。可完全自定义外观，省略 uiKit 时没有注入。
宿主通过当前实例的 __host/ui/v1/ 只读资源加载 moduhelm.css 与 bootstrap.js，根 html 添加 .mh，复位 body 边距。宿主样式先加载，自定义样式放后面。禁止在包内使用 __host/。
```html
<!doctype html><meta charset="utf-8">
<main class="col"><h2>用量</h2><div class="row"><span class="grow cut">当前会话</span><button class="btn">刷新</button></div></main>
```
使用 --bg、--panel、--text、--accent、--muted、--line、--primary。支持深灰、云白、暖砂、松林、雾蓝、高对比。管理端 /api/plugins 的 appearance.set 传 themeId 和 reducedMotion 布尔值。普通 iframe 由父页面同步 mh:host-env.appearance，独立窗口由后端同步。根元素 .no-motion 关闭动画。注意 [hidden]、键盘焦点、360px 窄栏和 @container。v1 只兼容扩展，破坏性改动另立版本。
