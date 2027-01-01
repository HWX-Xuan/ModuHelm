# 本地服务、工作台和上下文 · 开发协议 v1

以下管理接口使用本机 POST、用户令牌和管理身份。桌面或受信任管理客户端持有管理凭据。禁止把凭据放进动作、模板或插件。示例使用隔离 Core 及测试会话。正式使用前核对本机程序来源与权限。

## 无界面服务

[离线示例](../examples/services/chain.cjs) 在 v2 插件文件中附加 service.v1.json。声明 contract、major、input、output、timeoutMs 和 operation。当前支持主版本 1、100 至 60000 毫秒、本地文本及 JSON。pass、replace、summary 和 pipeline 均由宿主解释。pipeline.steps 按顺序列出带 @1 的服务 ID。嵌套上限 8 层，总计 32 节点。

1. 用户确认安装、信任、授权 tools.execute 并启用。向 `/api/services` 提交 `{"action":"bind","pluginId":"ocr-a"}`。同契约重绑 ocr-b 后上游无需改动。
2. 原生适配器额外要求单独信任。仅由管理客户端绑定已登记的本地结构化能力，提供 action=bind、id、generation、allowLocalProcessing=true。原生程序有当前用户权限，须自行评估网络和磁盘副作用。
3. 使用 action=inspect、pluginId=document 检查依赖。管理客户端提交 action=invoke、pluginId、text。插件实例使用 Bridge 的 mh.service.invoke，参数仅有 text，调用者由宿主解析。用 action=trace、traceId 读取事件。重授后重新绑定。已完成的能力作业仍可按原管理权限查询。

## 工作台

`node agent.cjs workbench request.json` 和 `node SDK/moduhelm.mjs workbench request.json` 共用 `POST /api/workbench`。MCP 的 workbench 工具把同一请求放入 body。内部 Harness 使用显式启用的 capabilities 工具集及 full 授权。以下示例中的 model 需替换为当前目录的稳定 ID。

```json
{
  "display": "observe",
  "actions": [
    {"action":"create_session","session":"creview"},
    {"action":"bind_model","session":"creview","model":"model-id"},
    {"action":"create_session","session":"cpeer"},
    {"action":"bind_model","session":"cpeer","model":"model-id"},
    {"action":"apply_layout_preset","preset":"dual","session":"creview","peer":"cpeer"},
    {"action":"open_params","session":"creview"}
  ]
}
```

会话 ID 以 c 开头，可用英数字和连字符。能力并排时在同一 session 用 bind_model 再指定 capability 和 generation，dual 省略 peer。open_artifact 需要 jobId 和 artifactId，focus_task 需要 jobId。一个批次至多 12 个动作，部分执行后失败不回滚。作业由独立调用创建或取消。

默认 background 不展示。observe 由用户逐次确认，follow 要求桌面已选择跟随。accepted 为接收回执，用 `{"receipt":"返回的 id"}` 查询。applied 表示桌面已执行，denied 表示拒绝或执行失败，no_ui 表示当前没有可用桌面，timeout 表示未及时收到展示确认。回执约五分钟失效，不能代替作业结果。关闭视图后用原作业 ID 重新打开。

## 可移植资产

向 `/api/templates` 提交 action=export 和 asset。三类 asset 示例如下。

```json
[
  {"kind":"layout","preset":"dual"},
  {"kind":"agent","mode":"review","display":"observe"},
  {"kind":"workflow","fileInput":true,"steps":[{"service":"document@1","pause":true}]}
]
```

布局可选 single 或 dual。行为可选 plan、review、execute。线性工作流从 source 顺序绑定至 out1、out2 等输出，每步明确 pause。导出只含公开依赖和槽位。逐次将导出结果作为 asset 提交 action=preview，按 missing 绑定本机 bindings.model（聊天模型 ID）、bindings.source（本机文件），修复服务依赖。逐项核对 confirm，再将相同 asset、bindings、确认数组 confirm 和 digest 提交 action=import。list 返回已保存清单。确认只保存资产，不安装依赖、不授予权限、不执行工作流。

## 上下文

在可控参数中心选择“上下文历史”。`/api/context/folds` 需要 session 和 action。grant 需要 confirm=true。status、revoke、list 查询或撤销本会话授权。expand 或 restore 使用折叠 id。恢复优先保留来源轮次，仍受发送预算约束。recall 提供 query 和 budget（最多 4096）。片段按 FTS5 字面短语命中次数和新近程度排序。工作区变化、删除、撤权和重新授权时请重新获取引用。

`/api/context/engine` 用 list 查看目录，用 bind、session 和 engine 切换 official-default 或 official-folded。实验引擎保留最近两轮，在当前投影匹配且已授权时对更早轮次生成摘录。上下文策略关闭时不折叠。每次作业的 context.engine 记录引擎、引用及召回依据，fragments 记录估算和裁剪理由，budget 记录输入上限与已知小计。真实用量见上游回报，未知保持 null。

插件将 `{"major":1,"recent":3,"recallLimit":128}` 作为 context-engine.v1.json 附加文件，与[策略 Schema](../schema/context-engine.v1.json)一致。信任、启用并授权 tools.execute 后由管理客户端提交 action=register 和 pluginId，再显式绑定返回的 id。引擎只声明选取策略。宿主负责授权、构造候选、校验引用和最终容量控制，不向插件传出会话内容。失效后重新授权、登记、绑定或切回默认。

## English quick reference

Local management clients use authenticated POST requests. Keep administrative credentials outside plugins, prompts and exports. Bind versioned service declarations through `/api/services`. Inspect dependencies before invocation. Switching an OCR provider requires a fresh binding. A native provider runs with user privileges.

Submit the workbench example above via CLI or the MCP workbench tool's body field. Poll by receipt ID. Only applied confirms presentation. Background requests never show a window. Closing a view leaves jobs running. Export layout, agent and workflow assets with `/api/templates`. Preview missing dependencies, rebind local slots, review each confirmation and import using the current digest.

Grant access to the session through `/api/context/folds` before binding official-folded via `/api/context/engine`. Register a trusted plugin's declarative policy using register and pluginId. The host validates branch, revision and access before projecting text. Switching engines preserves the original history. Budget values are estimates. Unknown usage and charges remain null.
