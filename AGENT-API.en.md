# External agent integration · ModuHelm v0.5.0

[中文与完整历史参考](AGENT-API.md) · [Adapter SDK](SDK/START-HERE.md) · [Plugin guide](SDK/docs/PLUGIN-API.en.md) · [Security](docs/SECURITY.en.md) · [Runtime](docs/RUNTIME.en.md)

This guide covers the current integration paths. The [versioned reference](AGENT-API.md) retains older examples and detailed field lists. Read the product version from `GET /api/state`. The SDK schema version and the version advertised by MCP may differ from the application version.

## 1. Discover the local application

From the extracted application directory with Node.js 20+, run the following commands only on the intended machine. They may start a hidden Core.

```powershell
node .\agent.cjs request /api/capabilities
node .\agent.cjs state
node .\agent.cjs engines
node .\agent.cjs request /api/instances
```

Check the version, instance IDs, local paths, available actions and platform capabilities. Keep output private. The API inventory is partial. Check the relevant guide before concluding that a route is unavailable.

- `ModuHelm.exe --background` starts a hidden desktop with tray support. `--serve` runs the HTTP Core without a window. A desktop may attach later. Some plugin windows still require a main handle in the serving process.
- Default home and address are `%LOCALAPPDATA%\ModuHelm` and `http://127.0.0.1:17846`. Use dedicated `MODUHELM_HOME` and `MODUHELM_PORT` values for independent instances. Startup may modify the application directory's access rules.
- `node SDK/moduhelm.mjs discover` expects a running Core. `GET /api/sdk` points to bundled resources, and `GET /api/sdk/schema.json` serves the versioned [schema](SDK/schema/agent-api.v1.json). Neither is a complete description of every route.

## 2. Choose a client and identity

| Client | Use | Important limit |
| --- | --- | --- |
| `agent.cjs request /api/path [body.json]` | Omit the file for GET. Supply a JSON file or `-` for POST | Reads JSON. Use a streaming client for SSE |
| `node agent.cjs mcp` | MCP over stdio. Configure Node with the absolute script path and `mcp` | Use `tools/list`. The CLI request command and internal creator tools are separate |
| `SDK/moduhelm.mjs` | Adapter validation, registration, engine and model integration | Uses bearer authentication. Some commands mutate state or make inference requests |
| Trusted HTTP client | Management operations, detailed inspection and event streaming | Keep credentials in trusted process memory |
| Scoped client | Identity, authorized events and resource summaries | Cannot manage plugins or read arbitrary jobs |

The local bearer is read from the selected application's `token` file. It can change engines and submit billable work. Never print secrets, pass them to a model or store them in generated plugin code.

Management routes require `X-ModuHelm-Management` in addition to the bearer. A trusted local Windows client with the appropriate user and integrity level can obtain the current Core's 64-character credential through `\\.\pipe\ModuHelm-admin-<port>`. Reacquire it after Core restart.

The bundled CLI adds this header for requests with a body under `/api/harness/` or to the exact `/api/providers` and `/api/conversations` routes. Its generic requests to `/api/plugins`, `/api/plugin-dev/*`, `/api/clients` and `/api/sessions/search` lack that header. Use an authorized management client or the desktop for those actions. A 403 can mean `FORBIDDEN` or `MANAGEMENT_REQUIRED`. Refresh identity and review authorization before proceeding.

## 3. Connect a model and verify it

1. Inspect existing engine IDs, model IDs, paths and remote names. Use a stable `externalKey` where appropriate. The SDK's `integrate` helper can reuse display names. Confirm the actual model and manifest before trusting its result.
2. For a running OpenAI-compatible service, register the model's name, base and remote ID. For a managed engine, register the engine and associate its ID with the model and weights. Follow the [adapter walkthrough](SDK/START-HERE.md) for an unfamiliar protocol.
3. Read `GET /api/params/schema` and validate overrides through `POST /api/params/validate` with `{"values":{"temperature":0.7}}`. A global key can collide across adapters. Check actual behavior on the chosen engine.
4. Inspect `GET /api/instances`. Connect to external services, load managed instances where appropriate and invoke stateless adapters on demand. A successful load of a stateless adapter does not prove inference.
5. With authorization for the selected model and any associated cost, submit a representative input. Check output, effective options, failure and cancellation behavior, and whether the result is usable in the intended view.

### Job example

Save this example as `job.json` after replacing the model ID with one you verified. Submitting it may incur charges.

```json
{
  "kind": "chat",
  "model": "MODEL_ID",
  "session": "integration-example",
  "messages": [{"role":"user","content":"Return the word ready."}]
}
```

```powershell
node .\agent.cjs submit job.json
node .\agent.cjs get JOB_ID
```

Use `node agent.cjs cancel JOB_ID` to request cancellation. Inspect the final job and any partial output. Do not automatically retry after cancellation. Normal chat executes no tools. Some requests through `/v1/chat/completions` are proxied directly to an upstream and have different persistence behavior.

## 4. Run the Harness

Create a run through `POST /api/harness/runs` or `harness_start` with the request inside its `body` argument. The model must support the task. Example for an authorized session with a real chat model:

```json
{
  "session": "review-example",
  "model": "MODEL_ID",
  "mode": "agent",
  "permission": {"mode": "read"},
  "prompt": "Summarize the task and state any missing inputs."
}
```

New runs accept `agent` and `preset`. Ignore older MCP descriptions mentioning ask or plan. Session mode is fixed once work begins. API permission defaults to read. Desktop Agent sessions commonly select directory mode. A preset cannot grant extra access on its own. Explicit full permission can bypass tool approvals. A restricted terminal may execute without a prompt and leaves reads and networking unisolated.

| Intent | HTTP relative to `/api/harness` | MCP tool |
| --- | --- | --- |
| Start | POST `/runs` | `harness_start` |
| Read state and pending approval | GET `/runs/{id}` | `harness_get` |
| Read ordered run events | GET `/runs/{id}/events?after=0` | `harness_events` |
| Steer, queue or edit pending input | POST `/runs/{id}/messages` or `/runs/{id}/inbox` | `harness_inbox` |
| Decide a pending request | POST `/approvals/{approvalId}` | `harness_approve` |
| Stop or resume | POST `/runs/{id}/cancel` or `/runs/{id}/resume` | `harness_stop` or `harness_resume` |

For `waiting_approval`, inspect the exact tool, target and effects. Use `allow_once`, eligible `allow_session` or `deny` only with authority to make that decision. Without a grant root, terminal escalation, external plugin tools and cross-workspace searches cannot receive a session grant. Verify uncertain side effects before resuming an interrupted run with `confirm_unknown:true`. Cancelled runs cannot be resumed.

Inspect `GET /api/harness/tools` for base tools and groups. `write` includes `preview_write`, `write_file` and `edit_file`. Other groups include `history`, `creator`, `plugins`, `terminal`, `moduhelm` and `transcribe`. Loading a group does not expand permissions.

## 5. Observe and report accurately

Use `GET /api/events` for SSE with the bearer in a header. After `stream.gap`, refresh authoritative snapshots. Run event sequences belong to their own runs. Read `/api/harness/runs/{id}/live` for incremental model output. Desktop layouts are managed separately. Job submission alone cannot guarantee that two selected models appeared side by side.

Check `GET /api/context/policy` and `GET /api/context/versions?session=…` for context decisions and stored versions. Explicit summarization calls a model and may require cloud consent. Use `GET /api/providers` for provider status. Keep keys out of configuration documents and use the desktop credential controls.

For plugin development follow the [English authoring guide](SDK/docs/PLUGIN-API.en.md). Report what you registered, what actually ran, what the user can see, and what remains unverified. Distinguish local work, cloud calls and planned multi-device control.
