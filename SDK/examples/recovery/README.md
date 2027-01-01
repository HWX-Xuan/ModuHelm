# 调度建议与日常工作台

[bundles.cjs](bundles.cjs) 返回普通 v2 插件包。沿用本机插件预览、摘要确认、安装、信任、按需授权和启用步骤。以下管理请求都用 POST、本机 Bearer 和管理通道。仅持有插件 Bridge 的调用者无法绑定或恢复。

## 调度建议 v1

在包中添加 scheduler.v1.json。此版本采用声明式决策表，宿主解释执行，输入仅含 active 和 freeRamMiB。后者未知时为 null。

```json
{
  "major": 1,
  "plan": {"concurrency": 2, "parallelRamMiB": 2048},
  "busyPlan": {"concurrency": 1, "parallelRamMiB": 2048}
}
```

向 /api/scheduler 提交 `{action:"bind",id,digest,confirm:true}`。有活动作业时可选用 busyPlan。并发建议为 1 至 8 的整数，并行所需可用内存为 0 至 65536 MiB 的整数。低于该值、低于宿主 512 MiB 阈值或无法测量时仅允许串行。策略无法放宽宿主并发、显存、加载和权限检查。向同一端点提交 `{action:"default"}` 可清空选择。

jobs 与 capability/job 的 scheduling 字段记录输入、建议、采用的提供者和并发限制。非法建议、授权代次变化或卸载时记录 fallbackReason 并使用官方策略。范围限于经过作业队列的任务。直连代理、已在运行的作业和操作系统级内存配额不在此协议内。

## 工作台和独立恢复

向 /api/recovery 提交 `{action:"bind_shell",id,digest,confirm:true}`，随后重新加载主窗口。宿主会在独立 sandbox iframe 中展示已信任、已启用插件的 web 贡献。仍使用原有插件 Bridge 权限。授权变化后需重新确认。阅读器仅用于演示外壳和白屏恢复，编辑内容不持久化。

从主窗口保留栏或系统托盘打开“宿主恢复”，也可以在启动时传 --recovery。冷启动 --safe-mode --recovery 会阻止插件激活。若已有普通 Core，先直接打开宿主恢复处理任务。

- action 为 state 时返回活动任务、已授权插件和外壳选择。shell 仅返回选择、可用状态和安全模式。
- stop 传入任务的 kind 与 id。收到 requested 后刷新确认终态。revoke 传入插件的 id、digest 与 epoch，撤销信任、权限与工作区授权。
- export 在私有目录创建独立副本。manifest.json 保存会话各分支和产物元数据，二进制文件按 artifactId 命名。请保护含有用户内容的本机副本。导出不包含运行环境、授权配置或模型。并发变化时建议先停止活动任务再导出。
- restore 传入 state 中的 selected 对象，禁用同一摘要的外壳并清空选择，然后重新加载主页。

完整夹具见 [tests/e6.cjs](../../../tests/e6.cjs)。
