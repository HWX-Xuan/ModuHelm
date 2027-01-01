# ModuHelm SDK · START HERE

See [local capabilities and artifacts](docs/CAPABILITIES.md) for v0.6.0. Check agent.capabilityActions first.

For v0.6.0 on Windows x64, start with the bundled SDK and an authorized local client. [Agent guide](../AGENT-API.en.md) · [Plugin guide](docs/PLUGIN-API.en.md) · [中文接口说明](../AGENT-API.md)

1. Use `node agent.cjs request /api/capabilities` from the application directory with Node.js 20+. This can start a background Core. The SDK CLI expects a running Core.
2. For inference, inspect `/api/state` and `/api/instances`. Verify IDs and paths before using `integrate`, which checks identity before reuse and can run a real model request. A successful registration alone says nothing about model output.
3. For plugins, inspect [package v2](schema/plugin.v2.json), [examples](examples/hello-plugin/plugin.json), and the official **ModuHelm-UI** design specification (`docs/ui/BASIC.md`, `docs/ui/RECOMMENDED.md`, `docs/ui/index.html`, or query `ui-design` / `ui-basic` / `ui-recommended` / `ui-kit` via `plugin_schema` / `/api/plugin-dev/schema`). Use plugin_schema, plugin_validate, plugin_preview and plugin_propose with agent.cjs or the SDK. Use a trusted management client for `/api/plugin-dev/*` and `/api/plugins`. The bundled generic CLI request cannot add the required management header to those routes. Never provide host credentials to an iframe or a model.
4. Discovery lists are partial. See the [action catalog](schema/actions.v1.json). New Harness runs accept only agent and preset.

## 1. Start / discover

- Portable EXE: `ModuHelm.exe --serve` starts the local core without a window. `--background` starts hidden with tray/window support. Environment:
  - `MODUHELM_HOME` (defaults to `%LOCALAPPDATA%\ModuHelm`) – use an isolated temporary directory for tests/agents.
  - `MODUHELM_PORT` (default `17846`).
- In a trusted client, read the token from the selected application data root and send `Authorization: Bearer <token>` to the local Core. Do not print it.
- If the core already owns the port, launching `ModuHelm.exe` normally attaches a GUI window to that core; it does not create a second server or mark running jobs interrupted.
- `GET /api/state` is the discovery snapshot. `GET /api/sdk` returns SDK metadata and schema URL. `GET /api/sdk/schema.json` returns the versioned JSON Schema (`SDK/schema/agent-api.v1.json`).

## 2. Minimal runnable example / check

```powershell
# against an already running isolated core:
node SDK/examples/inspect.cjs --check
```

The script reads the token from `MODUHELM_HOME`, calls the real `/api/state`, `/api/params/schema`, `/api/adapters`, `/api/instances`, `/api/sdk`, validates parameters, and fails on mismatch.

## 3. Core API (v1 / schemaVersion 1.0)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/state` | models, engines, adapters, voices, hardware, config |
| GET | `/api/providers` | list redacted cloud connections and environment availability |
| POST | `/api/providers` | discover, save or delete with `$defs.provider_request` |
| GET | `/api/instances` | derived live instances: hosting mode `hosted`/`partial`/`connect`, managed, ready, pid, options, fingerprint, actions |
| POST | `/api/instances` | `{id, action}` where action is `load`, `start`, `unload`, `stop`, `cancel`, `connect`, `probe` |
| GET | `/api/params/schema` | common parameter schema merged with registered adapter parameters |
| POST | `/api/params/validate` | `{values:{...}}` → `{valid, errors}` |
| GET | `/api/adapters` | registered declarative/external adapter manifests |
| POST | `/api/adapters` | `{action: validate\|register\|update\|rollback, adapter:{...}}` or `{action:"rollback", id:"..."}` |

Use `node agent.cjs providers` to inspect configured connections. Models marked `cloud: true` are billed by an external service. Obtain user consent before sending any conversation, attachments or tool results. Select the local model ID explicitly for a chat job or Harness run. See [cloud configuration and token counts](../AGENT-API.md#cloud-providers).

Also available: `/api/models`, `/api/engines`, `/api/jobs`, `/api/jobs/{id}/cancel`, `/api/jobs/{id}/retry`, `/api/unload`, `/v1/models`, `/v1/chat/completions` (see [AGENT-API.md](../AGENT-API.md)).

### Instance operations

- `connect` mode (OpenAI-compatible/external HTTP) is only probed with `connect`; ModuHelm never stops or reloads it.
- `load`/`start` creates a normal job and returns its job record. The scheduler reuses live compatible instances and reserves only incremental resources. An incompatible configuration returns an error rather than silently reloading.
- `unload` refuses while jobs/streams still use the model.
- `cancel` writes cancellation only for active jobs of that model.

### Registering an unknown engine (no core code changes)

1. Register an adapter manifest (any executable language is fine):

```json
{
  "id": "acme-node-engine", "name": "Acme Node Engine", "version": "1.0.0",
  "kind": "chat", "hosting": "partial",
  "command": ["node", "C:/path/to/engine.cjs", "--port", "{port}", "--model", "{model}"],
  "env": {"ACME_MODE": "local"},
  "parameters": [
    {"key": "acme_temp", "label": "Acme 温度", "group": "采样", "scope": "generation",
     "type": "number", "min": 0, "max": 1.5, "step": 0.05, "requiresReload": false}
  ]
}
```

```js
await call('POST', '/api/adapters', {action: 'validate', adapter: manifest});
await call('POST', '/api/adapters', {action: 'register', adapter: manifest});
// update -> previous version is snapshotted; rollback restores it
await call('POST', '/api/adapters', {action: 'update', adapter: nextManifest});
await call('POST', '/api/adapters', {action: 'rollback', id: manifest.id});
```

2. Register a `declarative` engine that embeds the manifest (or the updated manifest): `POST /api/engines` with `{name, adapter:"declarative", manifest}`. Declared parameters appear in `/api/params/schema` and in the GUI parameter center.
3. `command` placeholders: `{port}`, `{model}`, `{model_id}`, `{ctx}`; env `MODUHELM_MODEL_ID`, `MODUHELM_MODEL_PATH`, `MODUHELM_PORT`, `MODUHELM_ENGINE_ID` are also set. The adapter must serve OpenAI-compatible `/v1/models` and `/v1/chat/completions` on its assigned loopback port.

## 4. Parameter provenance

Each schema entry carries `evidence` (`verified`, `engine-declared`, `manual`, `unsupported`, `unknown`), `scope`, range/options, `requiresReload`, `advanced`, and null-by-default `default`. `max_tokens`/output reservation is **omitted when unset** – there is no hidden 2048 default. The GUI parameter center loads this same schema.

## 5. Safety

- Only loopback. Keep the token private; do not paste it into logs/reports.
- Use isolated `MODUHELM_HOME`, never the daily data directory, for tests.
- Do not stop external services. Do not download model weights automatically.
- Updated API docs live in [AGENT-API.md](../AGENT-API.md); resource/security notes in [SDK/README.md](README.md).

## 6. Generic exec adapters and CLI

Use `"protocol":"exec"` for a trusted program that reads one JSON request from stdin and returns JSON on stdout. Chat results need text or reasoning. Dispatch still depends on supported job kinds. The program runs outside the plugin tool sandbox. See [echo-adapter.cjs](examples/echo-adapter.cjs) and `node SDK/moduhelm.mjs --help`.

## 7. Hosted HTTP manifest options (v0.3.2)

- `hosting:"hosted"` or `"partial"` with `protocol:"http"` (or omitted) gets a loopback port for **any model file extension** when the model is saved; the model extension no longer has to be `.gguf`. `hosting:"connect"` is external connect-only; `protocol:"exec"` is stateless (instance state `ready`/`stateless:true`, no load/unload).
- Optional boolean `"stream": false` requests a non-streaming chat reply. Otherwise ModuHelm requests SSE with `stream_options.include_usage:true`. Adapters can answer with ordinary `application/json` `chat.completion` (`choices[0].message.content` plus optional `reasoning_content`, `usage`, `timings`) or SSE whose final chunk before `[DONE]` carries `usage`; both produce normalized job usage. Missing cache/token data stays null, never invented.
- Register the same hosted model idempotently with `externalKey` (`POST /api/models` or CLI `model ... --external-key <key>` without `id`): the existing model id and session bindings are preserved.
- Adapter/engine manifests may both declare parameters. Matching keys appear once, with engine declaration overriding adapter declaration; built-in schema keys cannot be overridden. Rows carry `source:"engine"|"adapter"` and `declaredBy`. The merged schema is global. A key shared by unrelated engines can collide. Verify that a setting reaches the intended engine.

## 8. Harness runs (v0.4.0)

Harness uses the loopback Bearer API. Privileged Harness POSTs also require the in-memory X-ModuHelm-Management header described in AGENT-API.md. Use the bundled agent.cjs for trusted Windows clients. Terminal escalation accepts only allow_once or deny. Start a persistent run with `POST /api/harness/runs` (`session`, chat `model`, `mode:"agent"|"preset"`, `prompt`/`messages`, `permission`, optional `preset`), then poll `GET /api/harness/runs/{id}` or `GET /api/harness/runs/{id}/events?after=<seq>`. A run can pause for `waiting_approval`; inspect `pendingApproval`, then `POST /api/harness/approvals/{id}` with `allow_once`, `allow_session` or `deny`. Add `queue`/`steer` via `/messages`, manage pending items via `/inbox`, stop via `/cancel`, and resume with explicit `confirm_unknown:true` after an interrupted run only when the user has verified unknown side effects.

`agent.cjs mcp` now exposes Harness tools (`harness_start`, `harness_get`, `harness_events`, `harness_stop`, `harness_resume`, `harness_approve`, `harness_inbox`) in addition to the existing model/job tools; direct CLI callers can use `node agent.cjs harness_start body.json`. The full endpoint, permission, preset and memory contract is in [AGENT-API.md](../AGENT-API.md#v040-harness). Omitted API permission defaults to read. Desktop Agent sessions normally select directory permission. A permitted restricted terminal command can run without a prompt. Escalation needs one-time approval. Terminal reads and network access remain possible.

## 9. Agent sessions and context budget (v0.4.1)

- Harness internal model jobs carry `input.internal:true` and never become conversation rows; ordinary messages and runs share one chronological timeline in the desktop UI. Mode is fixed after the first message in a session; create another session to change it.
- Every chat/Harness model call gets a `job.context` admission plan (`capacity`, `reserveOutput`, `safetyMargin`, `before/after`, `trimmed`, `removedTurns`, `shortenedToolOutputs`, `offloadedImages`, `imageBudget`, `versionId`). Unknown image tokens stay unknown; a declared/built-in visual tile formula can resize current PNG data URLs inside the remaining budget.
- Use `POST /api/context/policy` with `autoRules:false` or `imageTokenLimit` to tune admission; inspect `GET /api/context/versions?session=<id>`. `POST /api/context/summarize {session, model, allowCloud?}` explicitly asks a real model for an older-history summary (latest user turn excluded; explicit cloud confirmation required) and saves an active editable version; it never runs automatically. Provider overflow returns `error.code:"CONTEXT_OVERFLOW"` with readable message/details and is not retried. Full contract: [AGENT-API.md](../AGENT-API.md#v041-agent-会话与上下文预算).
