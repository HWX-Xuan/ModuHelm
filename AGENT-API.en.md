# External agent integration · ModuHelm v0.6.0

[中文与完整历史参考](AGENT-API.md) · [Adapter SDK](SDK/START-HERE.md) · [Plugin guide](SDK/docs/PLUGIN-API.en.md) · [Security](docs/SECURITY.en.md) · [Runtime](docs/RUNTIME.en.md)

This guide covers the current integration paths. The [versioned reference](AGENT-API.md) retains older examples and detailed field lists. Read the product version from `GET /api/state`. MCP reports the bundled application version. The SDK schema has its own version.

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

Generic `agent.cjs request` uses bearer only. Named operations obtain management authority only for fixed local endpoints. Inspect `agent` in capabilities or the [action catalog](SDK/schema/actions.v1.json). Harness mode is agent or preset. permission.mode is read, directory, custom or full.

Run `node agent.cjs plugin_schema`. Wrap the [example](SDK/docs/PLUGIN-API.en.md) in a bundle field in body.json. Run `node agent.cjs plugin_validate body.json` then `node agent.cjs plugin_preview body.json`. Review permissions and add the returned digest alongside bundle before running `node agent.cjs plugin_propose body.json`. The trusted desktop can reject or confirm once within ten minutes. No grants or installation happen upon submission. MCP uses the same names. With a running local Core use `node SDK/moduhelm.mjs` with the same arguments and local home, without a custom token.

## 3. Connect a model and verify it

1. Inspect existing engine IDs, model IDs, paths and remote names. Use a stable `externalKey` where appropriate. SDK `integrate` compares the engine manifest, path, engine ID, externalKey and revision, and lists conflicting candidates. Confirm the actual model and manifest before trusting its result.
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

New runs accept `agent` and `preset`. Session mode is fixed once work begins. API permission defaults to read. Desktop Agent sessions commonly select directory mode. A preset cannot grant extra access on its own. Explicit full permission can bypass tool approvals. A restricted terminal may execute without a prompt and leaves reads and networking unisolated.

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

Session image directories add read access only for that session. Optional session_search.limit accepts integers 1–100 only. PowerShell partialFailure and permissionDenied are untrusted hints. Only a model request with escalate_to=full and a nonblank reason asks for one-time execution without read, write or network isolation. The host preserves stderr and never upgrades automatically. External workspaces temporarily receive a Low NW label. Low directories writable by Everyone remain a known exception outside the workspace.

Check safeMode on GET /api/status or /api/state. Recovery preserves the serving Core mode. JSON responses including errors use no-store. Echo currentDigest, digest and downloadSha256 for update.apply. A verified pinned key can preserve existing in-scope grants. Other signers or unsigned bundles require manual confirmation and reset execution grants. Broken signatures block application. Rollback clears execution grants. See [publisher workflow](SDK/docs/PUBLISHING.en.md).

Every POST under /api/harness/ requires the local bearer and X-ModuHelm-Management, including cancel, memory and preset changes. File exceptions in sessionReadFiles and sessionWriteFiles apply only to the exact canonical file. sessionDirectoryReads allows directory browsing and reading. None extend terminal ACLs. A deny decision may include a note for the model. Built-in tools cannot access the private home except for workspace and read-only images of the current session.

## Management operations in v0.6.0

These POST routes require both the local bearer and X-ModuHelm-Management. Generic CLI requests use the bearer alone. Named capability operations can acquire management authority. Registration and disable operations are excluded from MCP. The capabilities protocol remains at version 3.

| Route | What to verify |
|---|---|
| `/api/recovery` | `{"action":"state"}` returns tasks, plugins, safeMode and bindings. Inspect capabilities, harness, context, scheduler and shell for provider IDs, session exceptions, generations, digests and fallback. Check actual availability. Get consent before plaintext export |
| `/api/capability/list` | Check authorized, runnable, verified and generation before invoking |
| `/api/harness/providers` | list, register, bind or disable. Bind by session and generation. Use official-harness to restore the default. External Harnesses and native capability providers require explicit trustNative consent and run unsandboxed with the user's privileges |
| `/api/context/engine` and `/api/context/folds` | Check session consent before binding. Expansion checks branch and revision. Use official-default to reset |
| `/api/scheduler`, `/api/templates` and `/api/services` | Inspect policy selection, template dependencies and effective service generations. Review user confirmation |

Follow the [publishing contract](SDK/docs/PUBLISHING.en.md) for Ed25519 fingerprints, permission changes and rollback. Keep URL fragments, credentials and plaintext exports out of model context.

## Local capability API

Discover agent.capabilityActions and follow the [local capability and artifact guide](SDK/docs/CAPABILITIES.md). Check availability before use.

## Workbench actions

Use `node agent.cjs workbench request.json` or MCP `workbench`. Only `applied` with `presented` set to true confirms presentation. See [services and context protocols](SDK/docs/STAGE-DE.md).

## Single writer and desktop reconnection

One Core owns the write lock per MODUHELM_HOME, even across different ports. Start --serve first and launch normally with the same home and port to attach. The viewer never opens SQLite. The attached tray exit or a management POST /api/window with {"action":"detach"} exits only the independent viewer. The regular close button hides the window. Exiting the Core still requires idle resources.

- GET /api/jobs?snapshot=1 returns instance, cursor and jobs with the same visibility as the regular jobs list. Query capability jobs separately. Resume GET /api/events?after= with the cursor. The cursor precedes the snapshot read, so treat events as repeatable invalidations. Refresh on stream.gap. Bootstrap again when GET /api/status reports a new instance.
- Each management-only POST /api/workbench-ui heartbeat and receipt carries the current instance and client. An accepted action still requires checking its receipt for presentation. Pending commands do not transfer to a replacement viewer. An absent viewer or expired workbench heartbeat yields no_ui. POST /api/show returns {"ok":false,"status":"no_ui"} without a desktop.
- GET /api/capabilities reports platform.windows, notifications, picker, clipboard and attached. Native desktop widgets and detached plugin panels require an integrated viewer with plugins enabled. Ordinary in-app panels can run in the attached desktop.
- Managed POST /api/jobs requests have persistent records and explicit cancellation. Direct POST /v1/chat/completions streams hold the model busy and prevent shutdown while active. They create no recoverable job, history or separate billing record. Disconnecting cannot guarantee upstream cancellation or prevent charges.
