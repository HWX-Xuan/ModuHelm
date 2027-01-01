# 本机能力 v1 · 开发接口

从 `node agent.cjs request /api/capabilities` 查 `agent.capabilityActions`。每项列出固定的 POST /api/capability/{op}、身份和 MCP 可用性。CLI 使用 `node agent.cjs capability_<op> [body.json]`，运行中的 Core 也支持 `node SDK/moduhelm.mjs capability_<op> [body.json]`。管理令牌由本机管道取得，普通 request 不携带它。MCP 参数为 `{body: {...}}`，不暴露登记、停用和删除。Harness 的 capabilities 工具包限 full。

## 示例

在独立 HOME 和回环端口启动 Core，先审查程序。登记授权本机进程以当前用户权限运行，独立于插件网页授权。示例使用 Node 标准库，不下载权重。以下命令在包根运行，PowerShell 7 写入 UTF-8。

```powershell
node SDK/examples/proofread-bert/register.cjs > plan.json
node agent.cjs capability_list
$p = node agent.cjs capability_register plan.json | ConvertFrom-Json
@{id=$p.id;generation=$p.generation;text='错別字 因该';revision='r1';requestOverride=@{threshold=0.7;protectNames=$false}} | ConvertTo-Json > run.json
node SDK/moduhelm.mjs capability_resolve run.json
$j = node agent.cjs capability_invoke run.json | ConvertFrom-Json
@{id=$j.id} | ConvertTo-Json > job.json
node agent.cjs capability_job job.json
```

## 绑定、证据与维护

> **trustNative · 无沙箱 · 等同本机用户权限（摘要仅防篡改，不拦截恶意行为）**。在设置中选择「登记原生程序」，打开登记请求 JSON，独立核对程序、脚本与来源后单独确认。文件内的 trustNative 不会跳过确认。管理 API 调用者必须先取得用户授权。宿主恢复页可查代次和停用。

- [独立描述](../schema/capability.v1.json)与 plugin.v2 并行。register 接受 declaration、可选 model（id、name、revision、defaults）、engine（id、revision、executable 和 script 绝对路径）以及显式 trustNative。可选 pluginId 绑定已信任且已启用插件的摘要和授权代次。示例 companion.json 可走插件预览与确认。停用后拒绝新执行，历史用默认视图。相同契约主版本、操作、provider 与模型 ID 决定稳定身份。重绑传 previous 为旧绑定 revision，失败或缺依赖看 missing / changed，修复后重登。按次启动无常驻实例。declared、runnable、authorized、verified 分别反映声明、依赖、权限和本代成功记录。
- resolve 和 invoke 接受 id、generation。参数按引擎声明 default、模型 defaults、userPreset、sessionOverride、requestOverride 合并。缺项或 null 继承，false、0 和空串保留。旧模型通过 POST /api/params/resolve 传 model 与同样的层，模型登记支持 parameterDefaults，旧 jobs 的 parameterLayers 可带 target。旧 schema/validate 仅作兼容查询。按 source、overridden、effective、appliesAt、requiresReload 核对每项。unknown、submitted、accepted 和 verified 表示未知、提交、提供者接收和提供者验证。声明支持证据 evidence 与执行回执分列。可用不同阈值独立核对行为。
- invoke 接收 text 或原文 artifactId 与 revision。旧模型传 legacy、id、target 和 request，走原 jobs。新能力通过 job 查询 id 或不带 id 查看历史，cancel 传 id。disable 传绑定 id 和 generation。取消不会自动重试。进程 300 秒超时。stdin 单份 JSON 含 text、revision、parameters、model 和 operation。application/json 返回 {output,accepted,verified}，后两项可选，按参数键回传实际值。正文和结构化响应各限 1 MiB。其他格式 stdout 直接流式写入，最大 2 GiB。
- [产物](../schema/artifact.v1.json)用 read 传 artifactId、可选 revision、offset 和 length，默认预览 4096 字节，每次最多 1 MiB，返回 base64。下载后核对 sha256。delete 传 artifactId 永久删除文件，历史中引用不能再解引用。保留策略 manual。不要传用户凭据。
- [校对](../examples/proofread-bert/capability.v1.json)使用 [edits-v1](../schema/edits-v1.json) 和 [edits.mjs](../edits.mjs)，UTF-8 字节半开区间。编辑前校验 sourceRevision，重叠需人工选择。示例仅运行确定性规则。[网格](../examples/mesh/register.cjs)输出 STL，[阅读器](../examples/reader/plugin.json)独立运行，无模型或宿主权限。

## English quick reference

Use the commands above with an isolated local home and loopback port. Review both executable and script before trusting native code. These examples use deterministic fixtures. Discovery lists stable bindings, revision, generation, missing dependencies and authority separately. Rebind using the old revision as previous. Request a job with id and generation, poll by job id, and read artifact ranges with the local manager. Parameter receipts are provider claims. Check behavior independently. SDK offsets are half-open UTF-8 bytes. Reject stale revisions and conflicting edits.
