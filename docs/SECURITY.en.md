# ModuHelm v0.6.1 security boundaries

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

[Routes](../src/routes.rs) check Origin when supplied. Management checks depend on the route and action. Provider open and reload require the extra header. All Harness POST requests require the management header, including cancellation, approvals and memory or preset writes and deletions. Missing management authority returns 403.

A trusted local client under the same user and meeting integrity requirements can obtain the Core's management credential from `\\.\pipe\ModuHelm-admin-<port>`. The pipe rejects remote clients. Possession of a management credential does not prove that a person approved an action.

The host initializes trusted windows. After the initial `__mhAuthorize` function is removed, the page still retains management capability through `__mhAdmin`. The bearer may remain in sessionStorage. Keep secrets out of plugin frames, model prompts, shell arguments, logs and screenshots. Standard JSON success and error responses carry `Cache-Control: no-store`.

## 3. Storage and networking

- Use a dedicated `MODUHELM_HOME`. Startup can adjust access rules. [security.rs](../src/security.rs) uses a protected DACL and Medium `NRNW` label for private objects. Application-owned work and temporary directories have separate low-integrity rules. Selected paths use handle-based checks for type, reparse points, hard links or directory identity.
- Cloud keys use current-user Windows DPAPI and SQLite, or supported environment variables matching a built-in preset and official endpoint. Keep plaintext keys out of `cloud.json`.
- Local HTTP services are supported. External cloud endpoints use HTTPS. Public plugin packages require credential-free HTTPS URLs without query strings. Loopback testing requires a separate setting. Downloads reject redirects. System proxy resolution differs from direct DNS checks. See [cloud.rs](../src/cloud.rs), [catalog.rs](../src/catalog.rs) and [remote.rs](../src/remote.rs).
- This local Windows build has no code signature. Checksums establish integrity relative to an expected value from a trusted channel.

## 4. Plugin supply chain and revocation

Installation validates static files without npm installation scripts. A network download is limited to 16 MiB and decoded package files to 8 MiB in total. Downloaded bytes and the Core's package snapshot have distinct SHA-256 digests. A single-use network preview binds cached content, digest and expiry. The download field `verified` concerns the expected file hash. Check `publisher.status` and the complete fingerprint separately.

## Security hardening and verified official identity in v0.6.1

- **Three-tier cryptographic identity & anti-spoofing.** The host embeds the official publisher Ed25519 public key (SHA-256 fingerprint `8412fb73e40ef1a91397625e41f536351e6cb2b173bbc2adbd4088505ac8b3f0`) to report `builtin`, `official-signed`, and `third-party` identities consistently in the Extensions Center and standalone `/recovery`. Reserved ID and display-name checks fold Unicode combining marks, ligatures, Roman numerals, fullwidth forms, and Cyrillic/Greek homoglyphs.
- **Default POST management boundary & client checks.** Standard API `POST` routes default to requiring `X-ModuHelm-Management` alongside the local Bearer token (with an explicit 8-route Bearer-compatible allowlist), returning `403 MANAGEMENT_REQUIRED` otherwise. Core and Viewer helper routers enforce loopback `Host` header validation (`403 INVALID_HOST`). `agent.cjs` verifies the local peer before sending Bearer tokens, and `SDK/moduhelm.mjs` enforces loopback `MODUHELM_BASE` validation for all calls.
- **Concurrency, activation, and file-boundary hardening.** Per-plugin management mutations are serialized to prevent concurrent revoke/trust races; `pendingActivation` adds in-process timeout auto-rollback alongside restart recovery; model deletion enforces private-path rejection and random single-use 120s `confirmToken` tickets; PNG uploads validate IHDR dimensions, pixel count, and 64 MiB decode bounds before decoding; Windows `read_file` pins the opened file handle and re-verifies the final path to close resolve-then-reopen TOCTOU; effective permissions intersect expanded capabilities against ceilings; and desktop host templates sanitize titles and button attributes against XSS.

## New trust surfaces and security boundaries in v0.6.0

### Ed25519 publisher verification v1

Catalogs index entries and mirrors transport bytes. Download SHA-256 covers raw bytes. The snapshot digest identifies the parsed package. Verification establishes a match with the supplied key. Under trust on first use (TOFU), independently check the complete SHA-256 fingerprint of the raw 32-byte public key before explicitly pinning it for this installation. Names, catalog labels and first downloads cannot grant trust. Manage execution, ordinary grants and workspace access separately. Automated key rotation is deferred.

- The signed input contains a versioned domain, a zero byte, the fingerprint, the complete manifest including ID, version and permissions, and a file table of paths, encodings, decoded sizes and SHA-256 hashes. Sort keys and paths by UTF-8 bytes. Preserve array order. Reject duplicate keys and unknown envelope fields. Finite numbers use binary64 rounding with negative zero normalized to zero and magnitude limited to 9007199254740991. External runtimes and subsequent downloads are outside the signature. See the [publishing contract](../SDK/docs/PUBLISHING.en.md).
- Versions contain three ASCII decimal components, at most 32 characters in total. Compare components numerically. Leading zeros do not raise precedence. Prerelease and build suffixes produce INVALID_PLUGIN_VERSION. Signed replacements must exceed both the current version and the installation's highest signed version. Rollback preserves that ceiling. Uninstall ends this history. Restoring an old database or direct local tampering is outside this replay check.
- Installs start disabled. Updates bind current and candidate digests, recheck network bytes or reread a development directory. A pinned matching key, no additional permissions and unchanged data version permit direct application. Keep only effective grants still requested. New permissions require review and separate grants. Unsafe schema changes are blocked. An unsigned or differently signed replacement requires manual review and clears execution authority on a disabled installation. Invalid signatures are rejected.
- Failure or restart during pendingActivation restores the previous snapshot. Manual rollback has the same disabled state with execution trust, ordinary and workspace grants cleared. Revoked permissions stay revoked. Private data and artifacts remain. Recovery cannot undo external effects or validate the author's migration safety claim. Application errors need not trigger rollback. Read back enabled, trusted, grants and workspace access. See [publisher.rs](../src/publisher.rs) and [updates.rs](../src/updates.rs).

### Native code, services and context

**trustNative capability providers and external Harnesses run unsandboxed with the current user's privileges. Digests detect changes but cannot prevent malicious behavior.** Verify the executable, script and source independently. Generation, file and approval checks cannot confine a native program's own filesystem or network activity. Plugin signatures confer no native authorization.

Declarative services pass bounded text or JSON with contract and grant checks at each step. Cycles are rejected. Chains are limited to eight levels and 32 nodes. Core does not forward management credentials or Bridge instances. Input text may itself contain secrets. Folding and recall require session consent and stay within the current workspace and branch. Expansion rechecks revisions and authorization. Revocation invalidates old references but cannot retrieve copies already displayed or sent. Third-party context and scheduler policies are declarative. Core resolves references and enforces budgets and resource limits.

### Workbench and independent recovery

Semantic actions require management authority and follow desktop preferences. Check presentation receipts after acceptance. Batches may partially complete. An absent viewer returns no_ui. Daily shells run in isolated frames with a retained host bar. The tray, settings, command palette and `--recovery` open standalone `/recovery`. Management requests still need both credentials.

A first navigation may carry a bearer in the URL fragment. HTTP requests omit the fragment. The host page stores the bearer in sessionStorage and removes the fragment from the address bar. Never share the URL or expose tokens through recordings or plugins. Review bindings, disable providers, restore defaults or revoke grants here. Export includes plaintext conversations across branches and copies of artifacts. It excludes credential storage, databases and authorization records. User content may contain pasted secrets. Protect the copy. It preserves data only and cannot recreate the runtime.

Low NW remains in place. Historical assertion **04c** still fails for the outside write described below. Reads and networking remain unisolated.

### Pages, privacy and processes

Web pages run in sandboxed iframes with scripts enabled and a restrictive CSP. The trusted host checks the source window and opaque origin. `POST /api/bridge` checks instance requests separately before general bearer dispatch and limits payloads to 128 KiB. Keep instance, management and provider secrets out of plugin pages.

Bridge methods include plugin identity, settings, private data, statistics and credential availability. Basic projections can include phase labels and booleans. Workspace statistics and session metadata require separate grants tied to a normalized primary workspace path hash. Treat titles and model information as potentially sensitive even after masking.

Desktop widgets require their own permission. Detaching a panel follows a separate mechanism. External plugin tools require enablement, digest trust and `tools.execute`. The runtime checks the digest and authorization epoch and launches a restricted process. Treat output as untrusted. **Custom exec engines use a different, ordinary process path.**

## 5. Agent permissions and directories

The API defaults to read permission when omitted. Desktop Agent sessions commonly select directory permission. Custom mode selects capabilities. A preset cannot grant additional access on its own. Explicit full permission can bypass tool approvals, run commands and install plugins directly. Plugin execution and workspace privacy requirements still apply.

- Restricted terminals limit writes only. Reads and network access remain unisolated. They use Low IL, WRITE_RESTRICTED, a filtered environment, private scratch space and a Job Object. Only configured writable workspaces get write SIDs. Read mode disables the terminal. Custom terminal access without write permission gets no workspace write SID.
- One security update adds the capability, denies Everyone FILE_DELETE_CHILD on directories only and applies an inheritable Low NW label. Other Low processes under the same user may gain access during execution. Full-control directory opens may fail. The last user in one Core removes temporary ACEs and attempts to restore the original label. Crashes, concurrent hosts, moved files, hard links and blocked inheritance can prevent complete recovery. Volume roots, system folders, the user profile root, the private home and their ancestors are excluded.
- **Observed exception 04c**. Windows PowerShell initialization on the test machine requires Everyone in the restricting list. A Low directory writable by Everyone can still be written outside the workspace. Do not rely on this boundary for hostile code. Authenticated Users, INTERACTIVE and LOCAL are absent from the restricting list.
- Without an eligible grant root, terminal escalation, external plugin tools and cross-workspace search require a single decision. Search cards show scope and query. Session file grants cover only the exact canonical file, with separate read and write access. They never extend terminal ACLs. Directory browsing can be granted separately for read access except on protected broad roots. Check for partial effects before approving another attempt.
- The model must explicitly send escalate_to=full and a nonblank reason. No prior failure is required. The card shows the command, working directory, reason and last matching restricted exitCode in this run when available. A full execution has no read, write or network isolation. The host retains stderr lines and the process exit code subject to output limits. PowerShell diagnostic hints cannot initiate approvals. A denial may include a note.
- **Temporary images.** Only reads in this session gain automatic access to `imageDir` across turns. Built-in tools deny access to the private home even in full mode or through an ancestor. Only the default workspace and this session’s read-only images are exceptions. Image writes, parent paths and other sessions are blocked. Images are separate from terminal scratch space. Cleanup runs on deletion, orderly exit and startup expiry.

## 6. Recovery and platform work

Cancellation and revocation cannot undo completed writes, charges or disclosures. Check uncertain effects before resuming interrupted runs.

A fresh Core with `--safe-mode` blocks activation, tool use and development watches while retaining settings. Check the serving Core’s `safeMode` via status, state or plugin list. An attached desktop preserves the mode during crash recovery. A safe launch refuses attachment to a normal Core and records the reason in startup.log. Finish tasks and exit that Core before restarting.

Future platforms need separately validated credential protection, private storage, process isolation, local caller authentication and process-tree cleanup. Linux keyrings, file modes, namespaces, Unix sockets and cgroups have different semantics from Windows primitives. These remain candidates for future ports.

Generic CLI requests use bearer only. Named local plugin authoring commands accept static bundles and can request desktop confirmation. They cannot approve proposals.
