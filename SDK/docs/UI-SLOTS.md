# 宿主槽位和窗口交接

管理请求使用 POST /api/plugins，Bearer 与 X-ModuHelm-Management 仅宿主持有。manifest.schemaVersion 为 2，参考 contributions.v2.json 和 slots.v1.json。旧包无需改动。图标集合取 slots.v1.json 的 items.properties.icon.enum，构建时把全部白名单并入 Lucide 图标集合，禁止从插件加载 SVG 或回调。

```json
{
  "web": "index.html",
  "uiKit": {"name": "moduhelm", "version": 1},
  "slots": [
    {"id":"insights","location":"session-toolbar","title":"洞察","icon":"Gauge","action":"open-dock","binding":"session","replaces":"session.context"},
    {"id":"open","location":"command","alias":"insights","title":"打开洞察","action":"open-dock"}
  ]
}
```

插件内 id 唯一，标题上限 24，tooltip 上限 100，全部用纯文本。每个位置最多 1 个，command 最多 3 个，总共最多 7 个。open-dock 需要 panel 或 web，open-widget 需要 widget:true，仅应用内。新建菜单未显式声明时补 _auto。图标默认 Puzzle。session-toolbar 默认固定，其他默认 follow。command 是位置，只映射这两个 UI 动作，禁止执行工具。Ctrl+Shift+P 收录全部活动命令。斜杠别名保留 plugins/context/compact/jiqimao。不同插件同名时由宿主展示选择器，禁止后注册覆盖。建议每栏最多直接露出 2 项，topbar 和 statusbar 默认折叠，按容器宽度收入更多。移动端可映射为抽屉或全屏。

| action | 额外输入 | 返回值或行为 |
|---|---|---|
| slots.list | 无 | {slots,"session.context":null 或 {pluginId,slotId}} |
| slots.set | id,digest,slotId,visible | 按安装身份保存，关闭会撤回当前接管 |
| slots.takeover | id,digest,slotId,enabled | 仅 session-toolbar 固定 open-dock 可声明 session.context，用户主动选择，新选择覆盖原提供者 |
| activate | id,binding?,sessionId?,instanceId? | {pluginId,instanceId,instance,assetUrl,panel,surface,binding,existing?} |
| binding.set | id,instance 或 label,sessionId | 仅 follow |
| panel.detach | id,instance,viewState? | {label,surface:"detached-panel"} |
| panel.list | id | {open:[{label,instanceId}],closed:[label]} |
| panel.focus / panel.close | id,label | {ok:true} |
| panel.attach | id,label | 新 activate 结果加 viewState |

slots.set 和 slots.takeover 返回刷新后的 slots.list。每条含 pluginId、visible（偏好）、active（偏好且可用）和规范化声明。inactive 不能执行。接管只在安装身份与包摘要仍匹配且可用时生效。保留原生更多菜单，点击路由和 /context 使用同一选择，失败直接回退。/compact 保留宿主能力。禁用、安全模式、回滚或卸载会使接管失效。相同安装与摘要重新启用后恢复有效偏好。插件不可自行改宿主偏好。

## 独立窗口

surface 为 dock、app-widget、desktop-widget 或 detached-panel。仅 desktop-widget 需要 widget.desktop。mh.context.desktop 继续表示桌面挂件。插件面板弹出只接受用户点击宿主标题栏触发的管理请求。不要把 panel.* 暴露给 iframe。无原生窗口时返回 DESKTOP_UNAVAILABLE。浏览器或纯后台核心保留停靠行为。

1. 用 pluginId + instanceId 定位逻辑面板。移出前向 iframe 推送 {type:"mh:prepare-detach"}，限时等候 {type:"mh:save-view-state",state}，校验 source、null origin、当前绑定。JSON 最多 32768 字节，拒绝凭据和敏感明细。旧插件可无状态迁移。
2. panel.detach 成功后解绑旧 Window，删除旧 iframe，保留占位、定位及重挂按钮。失败时原面板继续有效。独立容器会发送 {type:"mh:restore-view-state",state}，支持插件主动再次保存，关闭前约 300 ms 交接。末次未确认的输入可能丢失。不要持久化临时 instance、资源地址或视图状态。
3. SSE plugin.panel.changed 的 source 指向插件，data 为 {label,phase:"detached"|"closed"}。用户要求重挂时先 panel.close，收到 closed 再 panel.attach，60 秒内单次领取。旧 Bridge 和资源立即失效。主窗加载新 iframe 并恢复状态。stream.gap 用 panel.list 补查，超时按当前授权重新 activate。撤权失效期间不自动重开。关闭 dock 沿用 widget.close，传 id、target:"app"、instance。
4. SSE plugin.changed 的 data.action 包括 slots、updated、reload、disable、revoke、workspace.grant、workspace.revoke、rollback、autoRollback、quarantine、uninstall 等。重新列举状态并清理失效绑定。slots 仅刷新入口。plugin.settings.changed 使设置缓存失效。按宿主实际 instanceId 读取实例设置。窗口几何按安装与逻辑实例在进程内保存，缺失显示器时居中。系统实际 DPI 与多屏拖移留给实机验收。

结构化校验错误沿用 {code,path,expected,actual,allowed,hint}。插件管理失败 HTTP 400 error.code=PLUGIN_ERROR，缺身份 401，权限不足 403。禁止解析自由文本执行动作。
