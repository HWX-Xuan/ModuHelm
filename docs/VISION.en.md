# ModuHelm · Product vision and architecture decisions

> **Any Model. Any Engine. Any Device. Your AI.**

[简体中文](VISION.md) · [Target architecture (Chinese)](TARGET-ARCHITECTURE.md) · [Roadmap and acceptance (Chinese)](ROADMAP.md) · [Current architecture](ARCHITECTURE.en.md) · [Security](SECURITY.en.md) · [Home](../README.en.md)

> **Decision baseline, 2027-01-02.** Windows x64 v0.6.0, development commit `e129bfe` and public source `de03d3d`. Stages B, C, D, E1–E6 and F1 are complete. The release entered at least one day of stability observation. It has a single writer, signed plugin updates, capability providers, artifacts, service composition and limited replacement interfaces. Persistent multi-tool sessions, general approval callbacks, real DSH integration and full context engine replacement await v0.7 acceptance.
>
> Start with section 3 for current limits, section 4 for binding decisions and section 7 for acceptance criteria. A decision sets a target. Stage reports establish only the scenarios they tested. Check the public documentation and behavior of the specific release before relying on an interface.

## 1. What we want people to be able to do

ModuHelm lets people organize devices, models, engines and tools into a personal AI environment. They can work directly in a graphical workspace or ask an agent of their choice to build, use and maintain it. Over time, computers, servers, phones and tablets should each be able to host capabilities and control other paired devices.

Our principles are cross-platform support, multimodal interaction, broad compatibility, native support for agents, extensive customization and user control. The official workspace should be useful immediately. Users should also be free to remove optional features, adopt a different interface or turn the system into a specialized application. Plugins can work independently of AI.

### A request that tests the design

> Add my local GPT2077 and our research group's BERT model to ModuHelm. Here are the technical notes. Let me adjust the correction threshold, compare both models on the same article and check progress from my phone.

GPT2077 represents an unknown future model. The project owner reports that BERT proofreading already works in text mode. The **complete target experience** goes further.

1. An authorized external agent discovers the installed app or portable package. It can work from public contracts, examples and the lab's documentation without reading ModuHelm source code.
2. It checks existing registrations, hardware, runtimes, licensing and costs. It connects an existing service, supplies an adapter for an unusual protocol or creates a plugin. It explains executable dependencies, data access and permission changes before taking actions that need consent.
3. It verifies the model identity and a real inference result. The GUI shows applicable parameters, units, ranges, defaults, provenance and when changes take effect. BERT can show confidence, locations and individually reviewable corrections. GPT can explain disputed edits.
4. A layout preset places two session windows side by side. Users and agents can observe, cancel and retrieve work. Another paired device can identify where the job runs, where data lives and who can access it.
5. After an engine upgrade, an agent can repair the integration, preserve stable IDs and history, and explain recovery options. A matching display name alone is insufficient evidence of identity.

Registration, readiness, successful inference, parameter delivery, usable UI, automation and remote operation require separate evidence. Preserve unknown values. State what has actually been tested.

## 2. Agreed product direction

| Decision | Implication |
| --- | --- |
| Broad compatibility | Make room for GPT-2, specialized BERT models, unusual in-house engines, local executables, cloud APIs and future models. Declare real hardware and protocol requirements. |
| Extensible modalities | Plugins should be able to define model types, input and output formats, parameters, tasks and entire workflows for proofreading, detection, audio, video, music, 3D or scientific predictions. |
| Agents as primary clients | Internal and external agents should discover, invoke, automate and create capabilities within authorization. A generated sentence cannot establish that the user approved an action. |
| Windows and presets | A session appears as a work window. Combine windows with a layout preset. Keep durable conversation data, live views, layout presets and agent behavior presets independent. Avoid forcing every activity into a project hierarchy. |
| Natural language first | Users describe the result. Agents can plan and invoke tools directly. A plugin may visualize the workflow. Deterministic automation and scheduled triggers can start as extensions. |
| Replaceable features | Let users remove optional official components, replace the entire everyday interface, and compare multiple agent loops, context engines or scheduling policies in one installation. |
| Personal devices | Manage multiple hosts first. Add selective synchronization, device-specific workspaces and cross-device task placement in stages. Pairing and access must be explicit and revocable. |
| User-selected permissions | Existing grants are a starting point. Informed users may choose stronger native or process access in the future. Explain what protection is lost at each level. |
| General applications | A PDF reader, editor, calculator or game can stand on its own. Integration with AI is optional. |

For example, a user might ask an agent to process 50 reports with OCR and BERT, get a second model's opinion and show only disputed edits. The layout preset remembers where the reports, differences and results appear. A reusable workflow captures ordering, data exchange, pauses and recovery. A visual editor could expose the steps later.

## 3. What v0.6.0 delivers

The Windows application uses a modular Rust Core. The Tauri shell, Dockview workspace, HTTP routes, Harness and plugin execution paths still share implementation details. See the [release record (Chinese)](../CHANGELOG-0.6.0.md).

| Scope | Available or demonstrated | Remaining boundary |
| --- | --- | --- |
| B · Plugin trust | Local bundles, development directories, binary assets, downloads, preview, grants, publisher verification, updates and rollback | Signatures exclude external runtimes. Installation, activation and permission to execute are separate decisions. |
| C · Models and capabilities | GGUF, HTTP, cloud and voice integrations, scoped parameters, proofreading diffs, a mesh example and large artifacts | Native capability providers run once per invocation. Tools, models and views lack a shared multimodal result path. |
| D · Services and workspace | Declarative composition, replaceable downstream providers, workspace actions and receipts, background, observe and follow preferences | A request can be accepted without a view applying it. Previewing template dependencies does not establish workflow execution. |
| E1–E4 · Context | Budgeting, layered folding, recall and per-session declarative policies | The host still checks candidates and applies budgets. Full algorithm replacement remains open. |
| E5–E6 · Components | A reference Harness, approvals, checkpoints, declarative scheduling, a replaceable everyday shell and independent recovery | The three-window test used a reference provider and an echo endpoint. `host-model-v1` supports limited phases and one host model request. Real DSH remains unverified. |
| F1 · Device host | One writer per data root, headless operation and a reconnecting viewer that never opens the business database | Some features still need native windows. Remote model endpoints and plugin downloads provide no control of a second Core. |

The owner has used the internal creator to develop plugins. Standard plugin RPC still starts a process per call, exposes one tool and serializes time-limited calls. It cannot yet support the full Computer Use scenario. The independent external agent exercise in section 7 remains outstanding.

Jobs, multi-step Harness runs and directly proxied requests offer different cancellation and history guarantees. Plugin pages use an instance bridge and must never receive management credentials. Restricted Windows terminals mainly constrain writes. Reads and network access remain outside full isolation.

## 4. Target architecture

A small trusted host lets users replace and combine most application features. Official modules can ship preinstalled or compiled in. Public contracts and independent implementations demonstrate replaceability.

### Five binding decisions adopted on 2027-01-02

1. **Native plugin freedom.** With explicit informed consent, a plugin may operate like an independent application under the current OS account, stay resident and opt out of optional host resource limits. The host retains all seven responsibilities below and must disclose what it cannot observe, prevent or undo before consent.
2. **Nested ecosystems.** Plugins may manage their own plugins, tools and services. Each child calling the host directly needs an explicit identity and grant. Attribute internal activity to its parent and show how much the host can observe. Parent-level visibility cannot establish a complete child audit.
3. **Three concurrent Harness modes.** A host-cooperative Harness uses host services. A hybrid supplies selected functions itself. An autonomous Harness manages its own models, tools and context and synchronizes available status and results. Real DeepSeek Harness (DSH) must be able to retain its strategies. Declare control and recovery capabilities separately.
4. **The same public contract for official features.** Before adding an official application feature, check whether an external developer could implement it with the public SDK. Fill gaps in shared contracts first and verify the third-party path. No private shortcuts for official features. The host retains final authority over its seven responsibilities.
5. **Independent extensibility as a v0.7 acceptance criterion.** An independent agent with no prior access to host source must author, integrate and verify Computer Use and other complex plugins using only the official release package and public SDK. The same series must deliver full third-party Harness support, real DSH integration and an open context engine.

### Seven responsibilities retained by the host

| Final responsibility of the host | Replaceable or extensible features |
| --- | --- |
| Plugin identity, lifecycle, version records, invalidation, rollback and dependency records | Stores, mirrors, recommendations, dependency policies and everyday management UI |
| Identity, trust, credential access and final enforcement of user authority | Organizational policies, budgets, approval rules, vaults and custom interfaces with a recognizable host confirmation path |
| Boot, minimum recovery data, safe mode, diagnostics and an independent recovery UI | Startup experience, shells, notifications, themes and settings |
| Service registration, discovery, contract matching, routing and invalidation | Service implementations, selection policies, protocol adapters and composition |
| Ownership, stop and cleanup of managed tasks and processes, enforcement of resource limits | Estimation, queues, GPU placement, cost policies and distributed scheduling |
| Stable identities and ownership for devices, workspaces, models, engines, sessions, jobs and artifacts | Databases, search, encryption, synchronization, history views, memory and compression |
| An independent agent entry point for discovery, basic control and repair | Additional MCP, CLI, HTTP or future transports, clients and agent implementations |

**Recovery test.** Remove any third-party component. The user should still be able to launch the host, identify the failure, revoke access, stop managed work, disable the component, retrieve their data and restore the default shell. Only offer cancellation or unloading that an external provider actually supports. A malicious native program with the user's OS privileges can exceed logical boundaries inside the application.

### Replacement and composition

- Replace the agent loop or complete Harness, context engine, memory, retrieval, model runner, provider, media tools, file services and shell. A user might choose DSH in place of the official Harness.
- Compare the same model in three windows using the official Harness and context engine, a third-party Harness with the official context engine, and that Harness with an experimental context engine. Record inputs, versions, costs, latency and token use.
- Preserve original conversations and execution evidence. A context engine determines what to select, trim, summarize, recall or transform for each request. The official engine can pursue layered compression and retrieval on demand.
- Plugins should be able to provide headless services. A paper review tool can call PDF, OCR, proofreading and translation providers. Replacing one compatible translator should leave the others intact. Preserve caller identity and delegated authority across calls.
- Minimal, standard, complete and custom installations are possible distribution choices. Boot and recovery data must remain accessible without first loading a storage plugin.

### Five questions for every integration

1. **Execution.** How does it start or connect? Who owns the process? Can it stop, unload or reuse weights?
2. **Capabilities.** What are the input and output types? Preserve timestamps, bounding boxes, probabilities, files or structured artifacts where relevant.
3. **Parameters.** Which operation and engine own each setting? Does it require a reload? Distinguish inherited defaults, explicit on and explicit off.
4. **Interaction.** Can generic controls present the result, or does the task need a dedicated view? How will users review differences and failures?
5. **Automation.** Can internal agents, external agents, plugins and workflows invoke it with scoped authority and retrieve results?

Resolve parameters by engine, model and capability, and show the effective source. Two providers may use `threshold` for unrelated operations. v0.6.0 binds parameters to targets and revisions. New capabilities still need checks for inherited defaults, explicit off and zero when switching providers.

## 5. Trust and updates

Choose isolation, engineering features and resource policies independently. Isolated and restricted plugins should also be eligible for persistent sessions, multiple tools, artifacts and two-way communication. Host management, `full` Harness permission, plugin execution trust, workspace grants and OS permissions are separate. v0.6.0 already has a separate confirmation for native providers. These choices are not yet uniform across extensions.

Show scope, duration and consequences before granting access. Revocation invalidates future host calls. Stop and reclaim managed work where possible. An independent service may only support disconnection. The host cannot guarantee visibility or termination of every native operation or detached process. Safe mode can prevent reloading an extension. It cannot undo writes, transfers or charges.

| Situation | v0.6.0 behavior |
| --- | --- |
| Same pinned trusted key, no new permissions, unchanged data version and valid version progression | Allow direct update. Retain only still-requested, valid grants. |
| Same publisher requests more access | Confirm the update before applying it. Grant additional permissions separately. Declining the update preserves the old version. |
| Missing signature or different signer | Stop automatic updates. Allow manual review and replacement with the plugin disabled and execution grants cleared. |
| Invalid signature, version replay or unsafe data rollback | Reject the update. |

Rollback disables the plugin and clears execution trust, ordinary grants and workspace grants. Independent data and artifacts remain. Legacy trust migration is outside the immediate scope. See [Security](SECURITY.en.md).

## 6. Devices and distribution

Windows comes first, followed by Linux, Android and then macOS and Apple mobile platforms. Android phones and tablets share the main implementation with adaptive layouts. Prioritize remote operation of desktop hosts before local mobile execution. Plan iOS and iPadOS separately for different interaction and workspace needs.

Start by managing multiple hosts. Make the owner of each resource and task visible. Consider selective synchronization and cross-device execution next. Distinguish watching a PC desktop, using a native task view and issuing remote commands. Keep the existing management port private. Future plugins may select a native or paired remote implementation with user authorization. Never silently change the selected model, engine, device or local/cloud destination.

A discoverable Windows installation with registration, upgrades and uninstall is a long-term goal. Retaining a portable edition and adding a stable native command are proposals. The current CLI needs Node.js. The workspace supports background, observation and opt-in follow modes. Watching the PC workspace from a phone remains a future goal.

## 7. Release scope and formal acceptance

**Agreed release policy.** v0.6.x is for stability and delivery fixes only. v0.7 covers the unified extension runtime, Computer Use, multi-tool MCP, complete third-party Harness support including real DSH, and an open context engine. v0.8 brings official Ubuntu 22.04 LTS support and unified multi-host management. v0.9 covers mobile clients and cross-device collaboration. v1.0 is the first formal stable milestone. Use stage names or prerelease labels during development. Individual features do not warrant new minor versions. See the [roadmap (Chinese)](ROADMAP.md).

### v0.7 independent agent acceptance without host source

Keep host source, internal notes and developer coaching out of the exercise. An independent agent must discover the interfaces, write plugins, check permissions, package, install, verify and diagnose them using only the official release package and matching public SDK for ModuHelm integration. Users retain all approval and refusal decisions. Exercise real Computer Use and other complex plugins, including multiple tools, persistent sessions, visual artifacts, approval, cancellation, revocation and recovery. Any need to patch the host, invoke a private interface or obtain hidden steps from its developers fails the exercise. Retain the plugins, inputs, versions, runtime evidence and failure records for review.

Keep GGUF, specialized BERT, a UI plugin, cross-model review and repair after upgrades as compatibility scenarios. Model documentation may explain the model itself. It cannot supply missing host integration instructions. Report simulation, owner feedback, static review and real execution separately.

### Open questions

Long-term account requirements, self-hosted relays, responsibility for runtime installation and licensing, signing-key rotation, pairing and synchronization protocols, native CLI names and implementation order remain open.

## 8. Where to continue

Use the current architecture and security documents for implemented behavior. Use this page for decisions across releases. Inspect `src/service.rs`, `store.rs`, `routes.rs`, `access.rs` and `platform.rs` for host boundaries. Follow `runtime.rs`, `engines.rs`, `params.rs` and `scheduler.rs` for inference, `harness.rs` and `context.rs` for agents, and `plugins.rs`, `bridge.rs`, `rpc.rs`, `remote.rs` and `updates.rs` for extensions. Compare `ui/desk/`, `agent.cjs` and `SDK/moduhelm.mjs` with the actual package for each release.
