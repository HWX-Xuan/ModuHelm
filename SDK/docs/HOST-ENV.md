# 宿主只读投影
mh.context 仅返回插件身份、版本、授权、surface、binding 和实例设置标识。通过 message 接收 parent 的 mh:host-env，兼容缺字段，缺数值显示未知。appearance 提供 themeId 和 reducedMotion。禁止假设含有会话标题、ID、路径或正文。mh:settings-changed 后重读 mh.settings.get。

## 数据归属和推送

宿主以管理身份 POST /api/plugins，activate 或 widget.open 传 id、instanceId?、binding?、sessionId?。binding 为 session 时必须提供已存在会话，默认设置槽为安装身份与会话派生的 64 位标识。follow 为默认，未指定实例时使用 default。重复打开同一 dock 优先聚焦，existing=true 时不要再创建 iframe。固定会话禁止切换。跟随实例用 binding.set 传 id、instance 或独立窗口 label、sessionId，空字符串表示清空。对象已删除时清空视图，禁止借用其他会话。

主窗按实例调用 env.get，传 id、instance，返回 {type:"mh:host-env",appearance,context}。切换时校验响应仍属当前实例。保留 theme、reducedMotion、粗粒度硬件利用率与运行状态时只补充允许字段。删除旧的全量广播，禁止默认发送标题、真实 ID、sessionTitle、模型名称、精确时间、命令、工具名、硬件型号及跨会话列表。不要将原始 SSE 透传给 iframe。

宿主通过已有 job.state、run.state 通知刷新，转成 {type:"mh:statistics-changed"}，同时在切换、重连和视图重新可见时补拉。原生插件容器在终态同步当前会话，独立窗口收到该事件时可重新拉取当前展开视图。事件允许合并。仅数据变化时按需查询，不要用持续短轮询加载历史。

## Bridge

由 iframe 发送 {id,method:"mh.statistics.get",params:{view:"timeline",limit:24}}。返回 {id,schemaVersion:1,result:{schemaVersion:1,scope,quality,data}}。不可用、越权或参数无效时 Bridge 为 403 FORBIDDEN。不得传入 sessionId、工作区路径或其他实例标识。null 表示未知，partial 为不完整，estimated 标记上下文估算，samples 表示样本数。

| view | scope | data |
|---|---|---|
| session | session 默认 | turns、used、limit、pct、breakdown、tokens、timing、toolStats |
| timeline | session | 最近 limit 个请求，默认 24，最多 128。含 seq、total、delta、limit、breakdown、trimmed、estimated、prompt、completion、cached、tokens、modelMs、ttftMs。首点 delta 为 null |
| timing | session | modelMs、toolMs、elapsedMs、modelSteps、toolSteps、tps，model/tool/ttft 含 samples、totalMs、p50、p95 |
| usage | workspace | 默认 7 个 UTC 日桶，day 为 Unix 毫秒，含 requests、tokens、prompt、completion、cached |
| activity | workspace | 默认 28 个 UTC 日桶，hours 为 24 个请求计数 |
| sessions | workspace | 按最近活动排序的卡片，limit 默认 24，最多 128 |

usage、activity 的 days 取 1–28。统计按原始任务与 Agent 步骤归并，分支复制的空来源节点不重复计费。上下文占用含输出预留和安全余量，优先最近服务上报。breakdown 包括 system、template、summary、tools、toolCalls、toolResults、reasoning、current、history、attachments、reserveOutput、safetyMargin。tokens 包括 requests、total、prompt、completion、cached、cacheRate，百分比按 0–100 表示。并发工具累计耗时可大于经过时间。工具仅返回 read/write/terminal/other 分类和成功、拒绝、失败、耗时统计。

## 工作区隐私授权

两种权限分别在 manifest.permissions 声明。usage、activity 要求 statistics.workspace.read，sessions 要求 sessions.metadata.read。无法通过普通 grant 或 Agent full 获得此授权。管理端 workspace.permissions 传 id、sessionId 获取 {workspace,permissions}，显示具体主根。workspace.grant / workspace.revoke 加 digest、permission 和刚显示的 workspace 单项确认，工作区变化需重新确认，更新后旧实例失效，重新 activate。切换工作区重新查询，原先范围不会自动扩大。新版本重新授权。

卡片字段为 sessionRef、title、model、mode、turns、steps、totalTokens、contextUsed、contextLimit、contextPct、updatedAt、archived、partial。sessionRef 按授权与物理实例生成，仅用于当前列表内区分，不支持读取正文。标题和模型展示名会做已知凭据、路径和常见命令掩码，仍可能含私人语义，只能在授权后展示，按纯文本处理。禁止通过日志、错误上报或缓存跨实例保留。
