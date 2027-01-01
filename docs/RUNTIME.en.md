# Runtime flows in ModuHelm v0.6.0

[简体中文](RUNTIME.md) · [Architecture](ARCHITECTURE.en.md) · [Security](SECURITY.en.md) · [Agent API](../AGENT-API.en.md) · [Plugins](../SDK/docs/PLUGIN-API.en.md)

These diagrams cover the main paths. The participants represent logical roles. A desktop and a Core can run in one process.

## 1. Startup and credentials

```mermaid
sequenceDiagram
    participant U as Desktop or local client
    participant S as service
    participant C as Serving Core
    participant M as Management pipe
    U->>S: Choose home and port
    alt New Core binds loopback port
        S->>C: Open store, recover records and initialize plugins
        C->>M: Start this Core management channel
    else Interactive launch finds a running instance
        S->>U: Activate a viewer or attach to the existing Core
    end
    U->>C: Bearer request for local state
    C-->>U: Return authorized result
    opt Trusted client needs management access
        U->>M: Read current Core management credential
        M-->>U: Keep in trusted process memory
        U->>C: Bearer plus management header
        C-->>U: Return route result
    end
```

The host initializes the main window and trusted child windows. The CLI requests management credentials over a local named pipe when needed. Scoped clients and plugin web pages use different channels. When the viewer attaches to a headless Core, only some native actions can be proxied.

See [startup](../src/service.rs), [viewer](../src/viewer.rs), [identities](../src/access.rs) and [routes](../src/routes.rs).

One writer owns each home. An attached viewer reads instance, cursor and jobs from `GET /api/jobs?snapshot=1`, then resumes events after the cursor. Recheck records on repeated notifications and reload the snapshot after stream.gap or a new instance. Detach closes only the independent viewer. Closing the integrated window hides it in the tray. Presentation requests without a viewer return no_ui.

## 2. From input to result

| Entry | Execution | Observable result |
| --- | --- | --- |
| Ordinary chat | Desktop builds a request, submits a job and invokes context planning, scheduling and the engine | Job, response and conversation branch. No agent tools |
| Agent or preset | Harness starts a run and issues internal model jobs, tool calls and approvals | One run with a trace. Internal jobs do not create duplicate chat rows |
| External agent | CLI, MCP or HTTP reaches the relevant job or run endpoint | Read results using the job or run ID. Window arrangement stays with the frontend |
| Compatible API | Some online requests use a direct upstream proxy with a stream lease | Job creation, conversation projection and context planning can differ from desktop calls |

For supported chat jobs, `context::prepare_for` accounts for capacity, output reservation, safety margin, history, tools and images. Observed usage can calibrate prefix estimates under defined conditions. Unknown image costs remain unknown. Users can explicitly create and manage summary versions. With per-session consent, official-folded uses hierarchical extracts and bounded recall on the current branch. Core rechecks the authorization epoch, workspace and node revision before expanding references. Restored text remains subject to the budget. History stays intact. Estimated input excludes reserved output and the safety margin.

Capability jobs pin provider generations. Service chains recheck grants at each step. External Harnesses request model calls through Core with approvals scoped to each run. Invalid declarative scheduling suggestions fall back to host policy with a recorded reason. Direct streams produce no recoverable job. Workbench batches follow background, confirmation or follow preferences. Check the presentation receipt.

The scheduler tracks active models, streaming requests and reservations for selected jobs. Estimates depend on hardware observations and engine behavior. Force policies introduce exceptions. Memory exhaustion remains possible.

## 3. Harness state

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running
    running --> waiting_resource
    waiting_resource --> running
    running --> waiting_approval
    waiting_approval --> running: decision
    running --> paused: budget or pause condition
    paused --> running: explicit continuation
    running --> done
    running --> failed
    running --> cancelling
    cancelling --> cancelled
    running --> interrupted: Core restart
    waiting_approval --> interrupted: Core restart
    waiting_resource --> interrupted: Core restart
    queued --> interrupted: Core restart
    interrupted --> queued: verify effects and confirm
```

Jobs, approvals, inbox items and tool steps have their own states. A denial can return a tool result to the running agent. Cancellation also applies during other active states.

The run freezes the set of candidate external tools. Preparation is ordered. Contiguous eligible reads may execute concurrently, with a default limit of six and a configurable maximum of eight. Writes, terminals and external tools form barriers. Results commit in `commitSeq` order. External output remains untrusted.

After a restart, verify files, commands and external effects before using `confirm_unknown:true`. Incomplete batches can close with `UNKNOWN_AFTER_RESTART`. Ordered commits cannot guarantee exactly-once execution of external effects.

See [run management](../src/harness.rs), [execution](../src/harness/execute.rs), [commit](../src/harness/commit.rs) and [approvals](../src/harness/approval.rs).

## 4. Plugin lifecycle

```mermaid
flowchart TD
    A["Creator or external author"] --> B["Directory or JSON bundle"]
    B --> C["Validation and preview"]
    D["Registry / GitHub / HTTPS"] --> E["Download and check expected digest"]
    E --> C
    C --> F["Management action or confirmed proposal"]
    F --> G["Save snapshot and grants"]
    G --> H["Enable"]
    H --> I["Activate panel / widget"]
    I --> J["Page message → host relay → Bridge"]
    H --> K["Execution trust + tools.execute"]
    K --> L["Recheck → external tool"]
    G --> M["Update / rollback / revoke / disable"]
    M --> N["Invalidate instances and recheck state"]
```

1. The built-in creator reads schemas, validates files and submits a proposal. The management client retrieves the proposal by ID and verifies its digest. Full permission permits direct installation. Creator proposals, network previews and local previews have different confirmation paths.
2. All sources share a difference preview. A first network install consumes the one-shot snapshot. Remote replacements recheck downloaded bytes. Development updates recheck directory identity and contents. Match current and candidate digests. Separate download integrity, Ed25519 verification, key pinning and execution authority. Same-key updates can retain only existing grants still requested. Failure or restart during pending activation restores the previous snapshot with execution grants cleared.
3. A page sends messages to the host, which matches the window and instance before forwarding allowed requests. External tools also recheck the plugin identity, authorization epoch and digest. Changes can invalidate eligibility during an existing run.
4. A desktop widget and a detached panel follow separate paths. View handoff has a 32 KiB limit and a timeout. Persist important data separately. See [update behavior](SECURITY.en.md).

## 5. Persistence and refresh

For relevant writes, `store::save_records` updates conversation projections and search data in the same transaction as the record. A run can span multiple turns. FTS5 selects candidates from encoded lowercase Unicode scalars. Literal substring checks filter them. Search results may be incomplete during backfill.

| Channel | Recovery and interpretation |
| --- | --- |
| `GET /api/events` | Shared 256-entry SSE ring. Resume by event ID and resync snapshots on `stream.gap`. Do not expect durable replay after restart |
| `GET /api/harness/runs/{id}/events?after=…` | JSON events ordered by per-run sequence |
| `GET /api/harness/runs/{id}/live` | Incremental model output or a full run at state boundaries |
| Desktop | `api.js` uses revisions and timed refresh. `harness.js` and `plugins.js` handle run deltas and extension events |

Read authoritative records after reconnection, approval and mutations. Polling, hardware sampling and development watches can still run while the desktop is idle.
