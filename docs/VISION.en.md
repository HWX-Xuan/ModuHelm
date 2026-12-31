# ModuHelm · Product vision and architecture decisions

> **Any Model. Any Engine. Any Device. Your AI.**

[简体中文](VISION.md) · [Current architecture](ARCHITECTURE.en.md) · [Security](SECURITY.en.md) · [Home](../README.en.md)

This document stands on its own for a person or agent joining the project. The implementation baseline is Windows x64 v0.5.0, development commit `de6dcc5` and public source commit `7431621`. **Available** describes the current implementation. **Partial** means a path exists with gaps. **Reserved** means the design has a place for something. **Agreed direction** describes product decisions. **Proposals** still need design or prioritization. None of the future work below has a promised release date.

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

## 3. Current baseline

| Area | Available or partial today | Remaining gap |
| --- | --- | --- |
| Process model | Windows application with a Rust Core, Tauri shell, Dockview, local HTTP and headless or background startup | Shared mutable state and window dependencies remain. Attaching a viewer also opens the local database. |
| Models | GGUF, HTTP, cloud, voice, declarative HTTP and per-job exec adapters, instance management and comparison layouts | Dispatch and desktop modes still branch on built-in types. A custom executable alone cannot define arbitrary new workspaces and artifacts. |
| Agents | Chat, persistent runs, approvals, queued and steering messages, context budgeting, search and tool loading. The owner has used the internal creator to build plugins | External CLI, MCP, SDK and capability discovery differ. Some plugin operations need a separate trusted management client. |
| Plugins | JSON bundles, development directories, binary assets, downloads, preview, installation, grants, update, rollback, panels, widgets, detached windows and tools | General service dependencies and full Harness or workspace replacement remain future work. Static installation and executable tool trust are separate concerns. |
| Feedback | Job updates, session branches, comparison layouts, audio timeline, approvals and installation proposals | No complete public protocol for choosing two exact models, arranging their windows and confirming the result. |
| Devices | Loopback API, capability reporting and local resource URIs | The current URI scope is local/default. Remote model services and plugin downloads do not provide control over another Core. |

A Harness run can contain many model jobs, tool calls and approvals. Some compatible API requests proxy an upstream directly. Snapshots, polling and a bounded SSE stream keep clients informed. Plugin pages use a host-mediated instance bridge. Restricted Windows terminals leave reads and networking unisolated.

## 4. Target architecture

Keep a small trusted host. Let official and third-party implementations share public extension contracts wherever practical. DeepSeek Harness (DSH) illustrates how configuration can combine services and replace implementations. ModuHelm retains seven responsibilities in the host. Official modules may still be compiled in or preinstalled.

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

**Proposal.** Resolve parameters per engine, model and capability. Show the effective source across engine defaults, model defaults, user presets, session overrides and request overrides. The current global merge by key can conflate unrelated settings called `threshold`.

## 5. Trust and updates

Users choose which data a plugin can read. Future high-privilege choices should explain scope, duration, revocation and consequences. Host management, full Harness permission, plugin execution trust, workspace grants and OS permissions are separate. Revoking access cannot undo a completed write, data transfer or charge.

| Agreed future rule | Behavior |
| --- | --- |
| Same previously trusted publisher key verifies the release, no additional permissions | Allow direct update even when the content digest changes |
| Same key, additional permissions | Ask before applying. Leave the old version in place if declined |
| No signature or a different signer | Stop automatic updates. Allow manual review and installation with execution trust cleared |

Matching identity means verifying the new release with the same trusted public key. Legacy trust migration is outside the immediate scope. Rejecting a present but invalid signature is a **proposal**. The current release uses source checks and SHA-256 digests. It has no publisher signature verification, and direct updates and feed updates handle trust differently.

## 6. Devices and distribution

Windows comes first, followed by Linux, Android and then macOS and Apple mobile platforms. Android phones and tablets share the main implementation with adaptive layouts. Prioritize remote operation of desktop hosts before local mobile execution. Plan iOS and iPadOS separately for different interaction and workspace needs.

Start by managing multiple hosts. Make the owner of each resource and task visible. Consider selective synchronization and cross-device execution next. Distinguish watching a PC desktop, using a native task view and issuing remote commands. Keep the existing management port private. Future plugins may select a native or paired remote implementation with user authorization. Never silently change the selected model, engine, device or local/cloud destination.

A discoverable Windows installation with registration, upgrades and uninstall is a long-term goal. Retaining a portable edition and adding a stable native command are proposals. The current CLI needs Node.js. Background, observation and opt-in follow modes could show progress without taking focus from other work.

## 7. Review priorities and open decisions

- **Candidates for v0.5.1.** Align CLI authorization, MCP descriptions, SDK discovery, examples and links. Check installation outcomes, update trust, safe-mode attach and restart behavior, temporary image access, cross-workspace approval and response caching.
- **v0.5.x direction.** Publisher signatures, more extension points, plugin services, scoped parameters and better workspace control.
- **Architectural checks.** Try adding a new modality, a second Harness and a second context engine without changing multiple core enumerations, UI branches and routes.
- **Release-package exercise.** Give an unfamiliar agent the portable package and authorized model documentation. Test a GGUF integration, specialized BERT, a UI plugin, two-model review with a third summarizer and repair after an upgrade. Distinguish simulation, owner reports, source review and reproducible runtime evidence.
- **Still open.** Whether every local feature will permanently require no official account or service, support for self-hosted relays, responsibility for runtime installation and licensing, signing-key rotation, invalid signatures, pairing and synchronization protocols, native CLI names and implementation order.

Use the current architecture and security documents for implemented behavior. Use this page for decisions across releases. Inspect `src/service.rs`, `store.rs`, `routes.rs`, `access.rs` and `platform.rs` for host boundaries. Follow `runtime.rs`, `engines.rs`, `params.rs` and `scheduler.rs` for inference, `harness.rs` and `context.rs` for agents, and `plugins.rs`, `bridge.rs`, `rpc.rs`, `remote.rs` and `updates.rs` for extensions. Compare `ui/desk/`, `agent.cjs` and `SDK/moduhelm.mjs` with the actual package for each release.
