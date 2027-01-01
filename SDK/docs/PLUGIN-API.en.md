# Plugin developer guide · ModuHelm v0.6.0

[中文](PLUGIN-API.md) · [External agents](../../AGENT-API.en.md) · [SDK entry](../START-HERE.md) · [Manifest](../schema/plugin.v2.json) · [Contributions](../schema/contributions.v2.json)

Use this guide with the bundled schemas and examples. Plugins can add independent utilities as well as AI features. In this release they can contribute panels, web pages, widgets, UI slots and out-of-process tools. Daily shells use isolated web frames with a retained host recovery bar. [Declarative services and context strategies](STAGE-DE.md) and scheduler policies remain subject to Core checks. Native capability providers and external Harnesses require separate trustNative consent and run unsandboxed as the current user.

For UI changes review the [basics](../../docs/ui/BASIC.md), [recommendations](../../docs/ui/RECOMMENDED.md), [stylesheet](../../docs/ui/moduhelm.css) and [showcase](../../docs/ui/index.html). The [Bridge](UI-BRIDGE.md) supplies --mh-font-sans and --mh-font-mono through mh:host-env in theme and appearance.fonts.

## 1. Start with a minimal package

The following JSON bundle declares a static panel with no requested permissions. Save it as `sample-note.bundle.json` and use the desktop's add-plugin dialog to preview it. In a development directory, put only the inner manifest object in `plugin.json`.

```json
{
  "manifest": {
    "schemaVersion": 2,
    "id": "sample-note",
    "name": "Sample note",
    "version": "1.0.0",
    "permissions": [],
    "contributions": {
      "panel": {"title": "Notes", "text": "Ready for review"}
    }
  },
  "files": {}
}
```

For interactive examples see [hello-plugin](../examples/hello-plugin/plugin.json), [context-insights](../examples/context-insights/plugin.json), [jiqimao-widget](../examples/jiqimao-widget/plugin.json) and [local-tool](../examples/local-tool/plugin.json).

- IDs start with a lowercase ASCII letter and contain up to 40 lowercase letters, digits or hyphens. The host reserves `mh-`. Versions have three ASCII decimal components, at most 32 characters including dots. Suffixes fail with INVALID_PLUGIN_VERSION.
- The bundle contains `manifest`, `files` and an optional `signature`. Keys are relative paths with forward slashes. Text is UTF-8. For binary assets use `{"base64":"…"}`. Keep `plugin.json` out of the files map. The schemas resolve locally.
- Limits include 256 files, 4 MiB per file, 256 KiB per Markdown file, 128 KiB for the manifest and 8 MiB decoded in total. Tool scripts have a separate 10,000-byte limit. A network package may occupy up to 16 MiB before decoding.
- Use the validator for file type, path, slot and cross-field constraints. The host parses packages statically. It does not install runtime dependencies through package scripts.

## 2. Choose the authoring path

**Desktop.** Use the plugin center to import a package or select a trusted development directory. A bound directory can be watched for changes. Development reload previews changes for review before application.

**Internal agent.** Use the `builtin-plugin-creator` preset with an explicit permission selection. The built-in `plugin_get_schema`, `plugin_validate` and `plugin_install_preview` tools can produce an installation proposal. Full permission also allows direct installation. These tool names belong to the internal Harness. An external MCP client does not automatically receive them.

**External author.** You can prepare the bundle from the SDK alone. Host validation and management routes require both a local bearer and `X-ModuHelm-Management`. See the [client guide](../../AGENT-API.en.md). The generic `agent.cjs request` command in this release does not attach the second header for plugin routes. Use plugin_schema, plugin_validate, plugin_preview and plugin_propose from the CLI, MCP or SDK. Keep all host credentials and instance secrets out of generated plugin pages.

## 3. Validate, preview and verify

| Operation | Request from a trusted host | Check |
| --- | --- | --- |
| Discover | POST `/api/plugin-dev/schema` with `{}` or a topic | Available topics include ui-design, ui-basic, ui-recommended, ui-kit, slots, host-env and bridge |
| Validate | POST `/api/plugin-dev/validate` with `{bundle}` or `{directory}` | Inspect `ok` and structured errors, including path, expected and actual values |
| Package | POST `/api/plugin-dev/package` with `{bundle}` | Save the returned bundle after checking the preview |
| Preview | POST `/api/plugins` with action `preview` and bundle or directory | Display the manifest, digest and permission changes |
| Install | Action `install` with the same bundle and digest, or `develop` with the same absolute directory and digest | Check the new record. Fresh installs start disabled |
| Authorize | `trust`, `grant` or `revoke` with ID, digest and the selected trust value or permission list | Only grant what the user selected. Check workspace grants separately |
| Enable | `enable` with the ID | Read `GET /api/plugins` to verify enablement, availability and current digest |
| Inspect | `activate` for a UI, or an authorized tool test | Verify the actual output. Check `logs` and `errors` as untrusted data |

For an internal or external proposal, the event `plugin.install.requested` carries a proposal ID. Retrieve it with `proposal.get`. Confirm the exact digest with `proposal.confirm` or reject via `proposal.reject`. Proposals are single-use, expire after ten minutes and are kept in memory. Model text cannot stand in for an approval. Recheck installation, grants and activation separately.

## 4. UI and data access

The trusted host embeds the plugin with `sandbox="allow-scripts"`. Pages send messages to the parent. The host checks the window and opaque origin and maps the source to an instance. It calls `/api/bridge` with the instance credential. The request limit is 128 KiB. Never expose arbitrary management actions to a frame.

```js
const requestId = "context-1"
window.addEventListener("message", event => {
  if (event.source !== parent || event.data?.id !== requestId) return
  const reply = event.data
  document.querySelector("#status").textContent =
    reply.result?.id ?? reply.error?.message ?? "Unavailable"
})
parent.postMessage({ id: requestId, method: "mh.context", params: {} }, "*")
```

This example assumes a page with a `#status` element. Put the script in a local file. Use unique IDs for concurrent calls. Render untrusted output as text.

| Bridge method | Scope |
| --- | --- |
| `mh.context` | Plugin identity, version, grants and desktop widget status |
| `mh.data.get` and `mh.data.set` | Per-plugin JSON storage, 64 KiB total. Separate `data.read` and `data.write` grants |
| `mh.settings.get` and `mh.settings.set` | Declared plugin or instance settings. Refresh on `mh:settings-changed` |
| `mh.statistics.get` | Current session or explicitly authorized workspace statistics. Try `{"view":"timeline","limit":24}`. Do not supply raw session IDs or workspace paths |
| `mh.credentials.probe` | Availability boolean for an authorized provider reference. No raw key or provider response |

Workspace statistics and session metadata use separate `statistics.workspace.read` and `sessions.metadata.read` grants. A trusted manager obtains the workspace identity via `workspace.permissions` and passes it back to `workspace.grant`. Use `workspace.revoke` to withdraw it. A full Harness run cannot grant these permissions by implication. Treat unknown values as unknown and labeled estimates as estimates.

The four UI surfaces are dock, app-widget, desktop-widget and detached-panel. Only the desktop widget requires `widget.desktop`. A detached panel uses a host action with a bounded 32 KiB best-effort view transfer. Persist important data separately. A headless Core without a local main window may report `DESKTOP_UNAVAILABLE`. Slot takeover requires the user's selection. It changes an entry point, leaving the underlying context algorithm intact.

Consult the [Bridge schema](../schema/bridge.v1.json), [settings](../schema/settings.v2.json), [slots](../schema/slots.v1.json), [permissions](../schema/permissions.v1.json) and [UI Kit](../schema/ui-kit.v1.json).

## 5. Tool execution

The host invokes a declared `tool.ps1` through JSON-RPC or a limited MCP stdio exchange. The plugin must be enabled, trusted for its current digest and granted `tools.execute`. Each invocation starts a restricted process. The Harness freezes tool candidates when a run starts and checks the digest and authorization epoch before use. Load the plugins toolset to expose eligible tools. Full permission skips Harness approval. Other allowed modes require one-time approval for external tools.

The Windows process restrictions constrain writes. General file reads and networking remain possible. Review scripts and their external dependencies before granting execution. An exec model adapter runs through a separate ordinary process path. Treat tool responses as untrusted data.

## 6. Distribution, updates and recovery

A host may accept a plugin ID, GitHub repository, HTTPS bundle URL or absolute development directory. A network preview returns a single-use `previewId` and digest. Confirm with `remote.install` and the same values, or use `remote.cancel`. Network previews expire after ten minutes. First installation consumes cached package content. Replacements recheck downloaded bytes. A local directory is checked again. A matching download SHA-256 verifies expected bytes. The installed snapshot digest identifies parsed package content. Neither proves publisher identity.

Use Node.js 22 and [publisher.cjs](../publisher.cjs) offline. Development signatures use plugin.signature.json. Review publisher, publisherTrusted, requested, granted, added, removed, data, needsConfirmation and replay. Independently compare the full fingerprint before using publisher.trust with id, digest, fingerprint, trusted and confirm set to true for the last two flags. Pinning applies to this installation.

For update.check pass id. For update.apply echo id, currentDigest, digest and the network downloadSha256. Local update requires both snapshot digests and the bundle. Supply confirm=true when required. Unsafe data changes block application. Grant new permissions separately. Report activation.result with id, digest and ok. Restart during pending activation restores the previous disabled snapshot and clears grants. Read back get.

A verified pinned key can preserve existing in-scope grants. Other signers or unsigned bundles require manual confirmation and reset execution grants. Broken signatures block application. Rollback clears execution grants. See [publisher workflow](PUBLISHING.en.md).

While activation is pending, a reported failure or certain process failures can restore the previous snapshot. Do not assume an MCP application error triggers rollback. Disable or revoke to invalidate old instances. Uninstall retains private plugin data. A new installation receives a separate store.

Use `GET /api/events` with an authorized streaming client. Refresh snapshots after `stream.gap` and re-read changed plugins. Check `safeMode` on the serving Core when diagnosing a failed extension.

Detailed Chinese references cover [package v2](BACKEND-V2.md), [UI](UI-BRIDGE.md), [host projections](HOST-ENV.md), [window slots](UI-SLOTS.md), [lifecycle](LIFECYCLE.md), [events](EVENTS.md) and [distribution](PLUGIN-CATALOG.md).
