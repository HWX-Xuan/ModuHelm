# ModuHelm v0.5.0 security boundaries

[简体中文](SECURITY.md) · [Architecture](ARCHITECTURE.en.md) · [Runtime flows](RUNTIME.en.md) · [Plugin permissions](../SDK/docs/PLUGIN-API.en.md) · [Future trust policy](VISION.en.md)

This guide describes Windows x64 behavior based on source review. It makes no claim of independent penetration testing.

## 1. Limits to understand before use

- Keep the loopback API private. A local bearer can change engine configuration, submit work and cause billable cloud requests.
- The restricted Windows terminal primarily limits writes. **Reads and network access remain unisolated.** The implementation does not use AppContainer. Reporting silent UAC elevation policy cannot prevent all elevation paths.
- A malicious process with the same user's medium or high integrity, an administrator, or arbitrary native code the user runs may reach application data or other resources. Review engines and external dependencies separately.
- Conversations, search indexes and job files are unencrypted. Cloud requests can contain prompts, history, attachments and tool output. Review what the selected provider receives.

## 2. Identities and authorization

[access.rs](../src/access.rs) distinguishes `Local { manager }` and `Client`. The plugin bridge checks an instance capability separately.

| Caller | Credential | Scope |
| --- | --- | --- |
| Local client | `Authorization: Bearer <token>` from the application home | Broad access, including model, engine and job changes |
| Local manager | Local bearer plus `X-ModuHelm-Management` | Plugin development and management, client grants, session search, attachments, run creation, approvals, resume and other selected operations |
| Scoped client | Issued `Bearer <id>.<secret>` | Own identity, scoped events and allowed plugin, job or run summaries. Session scopes constrain events |
| Plugin page | Random instance held by its host page | Bridge methods checked against the current instance, digest, status and grants |

[Routes](../src/routes.rs) check Origin when supplied. Management checks depend on the route and action. Provider open and reload require the extra header. Harness cancellation and memory operations do not share that same check.

A trusted local client under the same user and meeting integrity requirements can obtain the Core's management credential from `\\.\pipe\ModuHelm-admin-<port>`. The pipe rejects remote clients. Possession of a management credential does not prove that a person approved an action.

The host initializes trusted windows. After the initial `__mhAuthorize` function is removed, the page still retains management capability through `__mhAdmin`. The bearer may remain in sessionStorage. Keep secrets out of plugin frames, model prompts, shell arguments, logs and screenshots. The standard JSON success helper uses `no-store`. Some error paths lack that header.

## 3. Storage and networking

- Use a dedicated `MODUHELM_HOME`. Startup can adjust access rules. [security.rs](../src/security.rs) uses a protected DACL and Medium `NRNW` label for private objects. Application-owned work and temporary directories have separate low-integrity rules. Selected paths use handle-based checks for type, reparse points, hard links or directory identity.
- Cloud keys use current-user Windows DPAPI and SQLite, or supported environment variables matching a built-in preset and official endpoint. Keep plaintext keys out of `cloud.json`.
- Local HTTP services are supported. External cloud endpoints use HTTPS. Public plugin packages require credential-free HTTPS URLs without query strings. Loopback testing requires a separate setting. Downloads reject redirects. System proxy resolution differs from direct DNS checks. See [cloud.rs](../src/cloud.rs), [catalog.rs](../src/catalog.rs) and [remote.rs](../src/remote.rs).
- The Windows portable package is unsigned. Checksums establish integrity relative to an expected value from a trusted channel.

## 4. Plugin supply chain and revocation

Installation validates static files without npm installation scripts. A network download is limited to 16 MiB and decoded package files to 8 MiB in total. Downloaded bytes and the Core's package snapshot have distinct SHA-256 digests. A single-use network preview binds cached content, digest and expiry. `verified` means an expected file digest matched. **Publisher signatures are not verified in this release.**

| Operation | Current behavior |
| --- | --- |
| New install or direct `update` | Creates a disabled record. Review trust and grants again |
| `update.check` and `update.apply` | Checks the feed, versions and digests. An untrusted source or added permissions require confirmation. Carries forward enablement and applicable grants, can add confirmed ordinary grants, and transfers existing execution trust to the new digest. Check workspace grants separately |
| Manual `rollback` | Restores one snapshot, disables it and clears execution trust, ordinary grants and workspace grants |
| Activation failure | While `pendingActivation` holds, explicit failure or certain tool process failures may restore the old snapshot. Some MCP business errors do not trigger rollback |
| Development changes | Reload checks the directory and content. Recheck authorization and trust after changes. Invalid directories can cause deactivation |

Read back `enabled`, `trusted`, `grants` and workspace permissions. Source trust, code execution trust and data access are separate. See [plugins.rs](../src/plugins.rs) and [updates.rs](../src/updates.rs).

### Pages, privacy and processes

Web pages run in sandboxed iframes with scripts enabled and a restrictive CSP. The trusted host checks the source window and opaque origin. `POST /api/bridge` checks instance requests separately before general bearer dispatch and limits payloads to 128 KiB. Keep instance, management and provider secrets out of plugin pages.

Bridge methods include plugin identity, settings, private data, statistics and credential availability. Basic projections can include phase labels and booleans. Workspace statistics and session metadata require separate grants tied to a normalized primary workspace path hash. Treat titles and model information as potentially sensitive even after masking.

Desktop widgets require their own permission. Detaching a panel follows a separate mechanism. External plugin tools require enablement, digest trust and `tools.execute`. The runtime checks the digest and authorization epoch and launches a restricted process. Treat output as untrusted. **Custom exec engines use a different, ordinary process path.**

## 5. Agent permissions and directories

The API defaults to read permission when omitted. Desktop Agent sessions commonly select directory permission. Custom mode selects capabilities. A preset cannot grant additional access on its own. Explicit full permission can bypass tool approvals, run commands and install plugins directly. Plugin execution and workspace privacy requirements still apply.

- File tools resolve paths against authorized roots and approved exceptions. Restricted terminals use Low IL, `WRITE_RESTRICTED`, environment filtering and a Job Object. Temporary external directory grants depend on existing ACLs and OS conditions. The shared `sandbox-tmp` directory is unsuitable for secrets.
- Without an eligible grant root, terminal escalation, external plugin tools and cross-workspace search require a single decision. The backend can reject a session grant even when a UI offers it. Check for partial effects before approving another attempt.
- **Temporary images.** [Path resolution](../src/harness/policy.rs) adds `imageDir` after selecting either read or write roots. Runs with write tools cannot rely on that directory being read-only. Cleanup depends on lifecycle events such as startup and session removal.

## 6. Recovery and platform work

Cancellation and revocation cannot undo completed writes, charges or disclosures. Check uncertain effects before resuming interrupted runs.

Starting a fresh Core with `--safe-mode` blocks activation, tool use and development watches. A desktop may attach to an existing service and recovery launches may omit the flag. Verify `safeMode` on the serving Core. Safe mode preserves stored configuration.

Future platforms need separately validated credential protection, private storage, process isolation, local caller authentication and process-tree cleanup. Linux keyrings, file modes, namespaces, Unix sockets and cgroups have different semantics from Windows primitives. These remain candidates for future ports.
