# ModuHelm SDK · v0.6.1

[接入指南](START-HERE.md) · [插件开发](docs/PLUGIN-API.md) · [权限](docs/PERMISSIONS.md) · [English plugin guide](docs/PLUGIN-API.en.md)

- `START-HERE.md` – 使用入口、真实 API、适配器声明与校验命令。
- `schema/agent-api.v1.json` – Schema 1.0，同时由 `GET /api/sdk/schema.json` 返回。
- `examples/inspect.cjs` – 只读发现与参数校验最小示例，支持 `--check`。
- 许可：本项目 SDK 与示例为 MIT；无额外第三方依赖。

## 本机管理授权（v0.6.1）

除数据面 POST 白名单（`/api/jobs`、`/api/jobs/{id}/cancel`、`/api/jobs/{id}/retry`、`/api/show`、`/api/params/resolve`、`/api/params/validate`、`/api/context/plan`、`/v1/chat/completions`）外，其余管理与配置写入 POST 路由（模型、引擎、适配器、实例、设置、提供者、插件、恢复、`exit`、`unload`、Harness 写操作等）均需同时携带 `Authorization: Bearer` 与本机命名管道签发的 `X-ModuHelm-Management` 请求头；缺少管理头将返回 `403 MANAGEMENT_REQUIRED`。

- `agent.cjs` 与 `SDK/moduhelm.mjs` 的具名管理命令会自动从本机回环命名管道获取管理头；
- 通用 `node agent.cjs request <path>` 仅发送 Bearer，**严禁**自动提权或在收到 `403 MANAGEMENT_REQUIRED` 后补头重放。

## CLI
`node SDK/moduhelm.mjs discover | validate <manifest.json> | register <manifest.json> [--update] | rollback <id> | engine <manifest.json> | model ... | test --model <id> | integrate <package.json> | --check`
See `SDK/examples/echo-adapter.cjs` for the generic stdin/stdout `protocol:"exec"` adapter (no OpenAI-compatible server required).

## Hosted HTTP adapters (v0.3.2)

- Declarative HTTP engines with `hosting:"hosted"|"partial"` receive a loopback port for any model extension (`.onnx`, `.safetensors`, `.bin`, …), not only `.gguf`. `connect` is probe/connect-only and `protocol:"exec"` is stateless/on-demand (no port, no load button).
- Optional manifest `"stream": false` makes chat use a non-streaming request; otherwise streaming is requested with `stream_options: {include_usage:true}`. A non-SSE `application/json` reply with `choices[0].message` and `usage`/`timings` is parsed and normalized into `result.usage`, as is an SSE stream whose final chunk carries `usage`. Unknown cache/token fields stay `null`.
- `POST /api/models` accepts `externalKey`; repeating the same key (without `id`) updates the existing model and preserves its id. `node SDK/moduhelm.mjs model ... --external-key <key>` exposes this in the CLI.
- Declared parameters from adapter and engine manifests are merged without duplicates; the engine entry wins for the same key, and built-in schema rows cannot be overridden. Each declared row includes `source` and `declaredBy`.

## Harness (v0.4.0)

Persistent permission-checked tool runs are available at `/api/harness/*`; see [START-HERE.md](START-HERE.md#8-harness-runs-v040) for the quick contract and [AGENT-API.md](../AGENT-API.md#v040-harness) for every route, permission/preset/memory field and the explicit v0.4.0 limits. `agent.cjs mcp` includes Harness start/get/events/approve/inbox/stop/resume tools. For actual permission boundaries see [PERMISSIONS.md](docs/PERMISSIONS.md).

## v0.4.1 context additions

`POST /api/context/summarize` explicitly generates an editable AI summary version from older raw history via a selected chat model; `GET /api/context/versions?session=` inspects versions. Context admission now reports `imageBudget` and unified `policy`/`autoRules`/`imageTokenLimit` fields. See [START-HERE.md](START-HERE.md#9-agent-sessions-and-context-budget-v041) and [AGENT-API.md](../AGENT-API.md#v041-agent-会话与上下文预算).

[服务、工作台与上下文协议 / Services, workbench and context](docs/STAGE-DE.md)

[Harness 提供者](examples/harness/README.md) · [调度策略、工作台外壳与独立恢复](examples/recovery/README.md)

[离线打包、签名与更新](docs/PUBLISHING.md) · [Offline signing and updates](docs/PUBLISHING.en.md)
