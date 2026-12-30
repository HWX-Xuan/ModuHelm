# 事件流 v1

GET /api/events 使用 Bearer 请求头，返回 text/event-stream。浏览器用 fetch 和流式解码，令牌不要放进 URL。见 [tests/plugins.cjs](../../tests/plugins.cjs) 的 events 函数。事件按空行分隔，空闲时有 SSE 注释保活。每条包含 id 行与单行 data JSON。类型在 JSON 的 type 字段。

```json
{"schemaVersion":1,"id":"1840000000000001","seq":1840000000000001,"type":"job.state","timestamp":1796875000000,"hostId":"local","workspaceId":"default","sessionId":null,"runId":null,"source":"mh://local/default/job/j1","data":{"state":"running"}}
```

|type|source 与 data|
|---|---|
|job.state|job 引用，state 为持久化状态，内部 Agent 任务可带 runId|
|run.state|run 引用，state 包含 waiting_approval 等现有状态|
|plugin.changed|plugin 引用，action 为管理动作、reload 或 quarantine|
|stream.gap|core，after 是旧游标，resync 为 true|

无游标从当前尾部开始。可先接流再拉列表，按资源重新读取权威状态。重连发送上次成功处理的 Last-Event-ID，也可传 ?after=数字，头优先。序号为 Core 本次运行内的全局顺序，按权限过滤后跳号正常。环形缓冲只保留最近 256 条，超窗或游标超前会先给 stream.gap，客户端应重取快照，再消费后续通知。重启时也须准备重取。事件只用于失效通知，旧轮询 API 仍可获取完整记录。

同源同状态 100 ms 内合并。写入不等待订阅者。慢读端只维护游标，落后时同样收到 gap。按当前客户端精确资源或 session 过滤。撤销后发送前复核，空闲连接约 2 秒内复核。已发送到网络的字节无法收回。

新增 plugin.settings.changed 与 plugin.install.requested，字段与处理顺序见 [后端接力契约](BACKEND-V2.md)。
