# ModuHelm v0.6.0 architecture

[简体中文](ARCHITECTURE.md) · [Vision](VISION.en.md) · [Runtime flows](RUNTIME.en.md) · [Security](SECURITY.en.md) · [Agent API](../AGENT-API.en.md)

The Windows x64 release is a modular Rust application with shared state. Desktop users and external agents work with the same models, jobs and conversations. The Core owns execution and persistence. The desktop arranges views, the Harness coordinates models and tools, and plugins contribute UI or tools within their grants.

## 1. Who calls whom

Arrows show calls. Dotted lines highlight platform dependencies. Boxes describe responsibilities. Process boundaries vary by startup mode.

```mermaid
flowchart TB
  CLI["External Agent / CLI / MCP"] -->|loopback HTTP| API["routes + access"]
  UI["Tauri desktop"] -->|HTTP / events| API
  P["Plugin iframe"] -->|postMessage| HOST["Trusted page or window relay"]
  HOST -->|instance token| B["Bridge /api/bridge"]
  API -->|runs and approvals| H["Harness"]
  API -->|submit| J["Jobs / context / scheduling"]
  H -->|internal jobs| J
  H -->|authorized tools| RPC["RPC restricted process"]
  H -->|creator tools| EXT["Plugin and package management"]
  API -->|management| EXT
  EXT -->|activation and invalidation| B
  API -->|some v1 requests| UP["Model service"]
  J --> E["Local engines / voice worker / exec"]
  J --> UP
  H --> C["Shared App / Core state"]
  J --> C
  EXT --> C
  B --> C
  C --> DB[("SQLite and files")]
  C -.snapshots and events.-> W["Tauri / Windows"]
  API -.windows and files.-> W
  B -.widgets and panels.-> W
```

- **Desktop.** Scripts under `ui/desk/` and Dockview manage sessions, layouts and comparisons. Model selection, some parameter overrides and workspace preferences live on the frontend. Local semantic workbench requests follow desktop preferences and return receipts.
- **Core.** `App = Arc<Core>` holds storage, the scheduler, child processes, events and plugin state. The viewer owns window handles. Modules cooperate through this object. Routes also register models, aggregate state and perform some OS operations.
- **Harness.** One persistent run can coordinate multiple internal chat jobs, tool batches and approvals. Ordinary chat skips the tool loop. Built-in creator tools such as `plugin_get_schema` and external tools dispatched by `rpc.rs` have different authorization paths.
- **Plugins.** A web page communicates with its host through messages. A tool runs in a restricted process per call. Taking over the context button changes UI routing. The budgeting algorithm in `context.rs` remains in use.

## 2. Startup and attachment

| Mode | Process behavior | Implication |
| --- | --- | --- |
| Desktop | A fresh launch normally runs Core and Tauri together | Repeated interactive launches try to activate an existing window |
| `--background` | Hidden desktop with tray support, also used by the CLI | Desktop functionality can remain available |
| `--serve` | Headless HTTP Core | A desktop may attach later. The serving process lacks a main window |

One Core holds the directory write lock even across different ports. An independent viewer attaches over loopback using snapshots and replayable events without opening SQLite. Heartbeats and receipts identify both the Core instance and the viewer. Managed jobs survive detachment. In-app panels remain available. Desktop widgets and detached plugin panels require the integrated desktop.

Windows load loopback addresses served by `routes.rs`. The desk, classic UI and recovery page come from the host. An empty Tauri frontendDist list avoids embedding the frontend twice.

See [service.rs](../src/service.rs), [store.rs](../src/store.rs), [viewer.rs](../src/viewer.rs) and [bridge.rs](../src/bridge.rs).

## 3. Control and trust

- The default address is `127.0.0.1:17846`. A local bearer has broad authority. Selected routes require an additional management credential. Scoped clients receive narrowly defined reads and events.
- Plugin pages use a separate instance channel. Installation, enablement, execution trust, ordinary grants and workspace data grants have distinct checks. Restricted terminal reads and network access remain unisolated. Review exec adapters separately.
- `GET /api/capabilities` reports platform features and a partial route list. `mh://local/default/{kind}/{id}` currently targets the local default workspace. URI validity, readable summaries and event scopes are separate checks. `remoteDevices` is false.
- `GET /api/events` provides bounded SSE delivery. The desktop also polls snapshots and live run deltas. Generic CLI requests read JSON. Refresh snapshots after a gap or reconnection.

See [security boundaries](SECURITY.en.md) for exact privileges and limitations.

## 4. Models, engines and instances

A model describes the selected capability. An engine defines how to start or contact it. The instance view derives readiness, residency and available operations. Managed processes can be started and reclaimed. Existing services are probed or connected. Declarative exec adapters run per job. Voice tasks may reuse Python workers by model and task kind.

`runtime.rs` validates manifests. `engines.rs` branches on supported job kinds. A multimodal registration can enter the chat path. Custom executables do not automatically create controls and artifact viewers. Parameter resolution tracks provenance per session and target, including model and engine revisions. The global schema remains a compatibility view. A submitted load option may still lack confirmation from the engine.

### Replaceable components

| Component | Scope |
|---|---|
| Capability providers and external Harnesses | A manager explicitly trusts native programs. Providers return managed jobs and artifacts. Harness bindings pin generations per session. Core owns approvals, cancellation and model calls |
| Services, context and scheduling | Service chains bind declared contracts to authorization epochs. Core checks context references and budgets, and bounds scheduling suggestions by concurrency and memory limits |
| Workbench and plugins | Templates separate shared declarations from local bindings. A sandboxed daily shell leaves recovery under host control. Ed25519 verification, key pinning and execution grants remain separate |

See [capabilities](../SDK/docs/CAPABILITIES.md), [services and context](../SDK/docs/STAGE-DE.md) and the [recovery example](../SDK/examples/recovery/README.md).

## 5. Data location

The default home is `%LOCALAPPDATA%\ModuHelm`. Use `MODUHELM_HOME` for a dedicated alternative. Stop tasks and exit all related processes before backup.

| Location | Contents |
| --- | --- |
| `console.sqlite` in WAL mode | `records` buckets for models, engines, jobs, runs, approvals, memory, usage, snapshots, `plugin_settings`, `plugin_ui`, clients and protected credentials |
| Conversation tables | Sessions, nodes, deletions, branches and usage. Runs retain detailed execution evidence |
| Search and attachments | `session_fts`, `attachment_blobs`, `conversation_attachments` and `image_dirs` |
| `cloud.json` and `cloud.last-good.json` | Provider declarations and recovery copy. Keys use protected records or supported environment variables |
| `plugin-data/<store>/data.json` | Private 64 KiB key-value store. Uninstall retains the data. Reinstallation receives a new store |
| `jobs/` and `sandbox-tmp/` | Logs, artifacts, shared terminal scratch space and temporary images |
| `webview/`, `widget-webview/` and localStorage | Browser state, layouts and preferences. Database backup alone omits some workspace state |
| `token` and `startup.log` | Local credential and startup diagnostics. Review logs before sharing |

## 6. Platform work still required

`platform.rs` contains useful aliases, capability reporting and resource parsing. Tauri handles and native windows live in `viewer.rs`, `viewer/surfaces.rs` and `native.rs`. Explorer, PowerShell and path conventions appear in routes, search and Harness code. Named pipes, ACLs, restricted tokens and process trees depend on Windows. Cloud credentials and proxy behavior also need platform-specific review.

The [target architecture](VISION.en.md) preserves lifecycle control, authorization, recovery, service discovery, resource control, ownership and a basic agent entry point in the host. The [runtime guide](RUNTIME.en.md) describes what ships today.
