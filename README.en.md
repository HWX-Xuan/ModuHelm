<p align="center">
  <img src="icons/icon.png" width="84" alt="ModuHelm">
</p>

<h1 align="center">ModuHelm 万象坞</h1>

<p align="center">
  Models, tools and agents, your Helm<br>
  <strong>Windows x64 · v0.6.1 · MIT</strong>
</p>

[简体中文](README.md) · [Download](https://github.com/HWX-Xuan/ModuHelm/releases) · [Agent API](AGENT-API.en.md) · [Plugins](SDK/docs/PLUGIN-API.en.md) · [Architecture](docs/ARCHITECTURE.en.md) · [Security](docs/SECURITY.en.md) · [Vision](docs/VISION.en.md)

Compare multiple multimodal models side by side, switch freely across local models and cloud services, and let agents work on files or orchestrate models across modalities. Whenever ModuHelm falls short of what you want, just describe it—let an external or built-in agent write a plugin, validate it, submit an installation preview, or publish it for everyone to discover.

ModuHelm was designed for both people and agents. External agents can inspect models, submit jobs and follow runs through the bundled CLI, MCP tools and local API. Declarative adapters connect custom engines. The [integration guide](SDK/START-HERE.md) explains which operations each interface supports.

![Desktop with session search, conversation branches, context usage and hardware monitoring](docs/screenshots/workbench-overview.png)

**Our long-term goal** is a personal AI ModuHelm—where everything from legacy models and specialized research models to future modalities has the right runtime and interface across computers, servers, phones, and tablets, each hosting capabilities and controlling paired devices. The current release runs locally on Windows; multi-host management and mobile remote control are planned.

## What's new in v0.6.1

- **Exit safety, crash recovery & concurrency fixes.** Resolved the resident voice-model exit hang and re-entrant snapshot mutex deadlock; added a T0 exit confirmation modal with bounded cleanup and disk-persistence safety (`409 PERSISTENCE_PENDING`); unified forced-kill recovery (`reviewRequired` / `acknowledge`) and original-parent chat retry with `409 CONVERSATION_CHANGED`.
- **Cryptographic official identity & security hardening.** Embedded the official Ed25519 public key for three-tier verified badges (`builtin`, `official-signed`, `third-party`) across the Extensions Center and `/recovery`, with homoglyph/NFKC spoofing protection, in-process `pendingActivation` timeout rollback, default POST management authorization, single-use model-deletion tickets, PNG decode preflight limits, outermost loopback `Host` validation, and Windows handle-pinned `read_file`. See the [offline publishing guide](SDK/docs/PUBLISHING.en.md) and [security boundaries](docs/SECURITY.en.md).
- **Pagination speedups & multi-monitor UX polish.** Indexed job/conversation summary pagination cuts idle polling and memory footprint dramatically on large histories; sessions, Model Dock, Extensions, and Settings can pop out into independent windows while freeing main-screen Dockview space, with theme-matched anti-flash startup, Windows Explorer `Ctrl+V` file paste, promoted interject user bubbles, Win11-style load/unload progress indicators, and six-theme visual polish. See [v0.6.1 changes (Chinese)](CHANGELOG-0.6.1.md).

## Get started

1. Download the Windows x64 ZIP and checksum list from [available releases](https://github.com/HWX-Xuan/ModuHelm/releases). These instructions cover the v0.6.1 source tree. If its ZIP is unavailable, follow the source build below. Compare this result with the entry for the ZIP.

   ```powershell
   Get-FileHash .\ModuHelm-0.6.1-Windows-x64.zip -Algorithm SHA256
   ```

2. Extract the full archive and open **ModuHelm.exe**. The desktop requires WebView2 Runtime. Node.js is optional for desktop use. The portable release is unsigned. Supply your own model weights, inference engines and FFmpeg where needed.
3. Choose a starting point. Chinese labels below match the desktop controls.

| Goal | Start here |
| --- | --- |
| Run a local model | Open **模型坞 → 添加模型**. Register llama-server and a GGUF file, connect to an existing OpenAI-compatible service or [write an adapter](SDK/START-HERE.md). |
| Connect a cloud provider | Open **设置 → 云端模型**. Presets include OpenAI, DeepSeek, OpenRouter, Alibaba Cloud Model Studio, Kimi, MiniMax and Gemini. Check data handling and pricing before sending requests. |
| Compare models | Select **双模型对比** and choose a model for each session. Inspect parameter sources and set session overrides in the parameter center. |
| Produce audio | Use multi-speaker synthesis, transcription and the multitrack timeline. Some tasks require a separate voice environment and FFmpeg. |
| Install an extension | Open **扩展 → 插件市场** to preview [official plugins](https://github.com/HWX-Xuan/ModuHelm-Plugins). The add dialog also accepts JSON packages, development directories, GitHub repositories and HTTPS bundles. |

> [!IMPORTANT]
> The API binds to `127.0.0.1`. Keep it private. Never put credentials in a prompt. Restricted terminals constrain writes but leave **reads and network access unisolated**. Full permission can run commands without another prompt. Review unfamiliar plugins, engines and scripts. See [security boundaries](docs/SECURITY.en.md).

## Create a plugin in plain language

Select **预设 → 插件创造模式** in a session and choose a tool-capable model. Try starting with a prompt like this:

> Build a dockable panel showing the context budget and usage trend for this conversation. Request only the permissions it needs. Show me an installation preview first.

The built-in agent can query host schemas, author multi-file plugins, validate them, and submit an installation proposal. Review the contents and permissions before deciding whether to install, trust, and enable it. Plugins can provide custom panels, desktop widgets, or restricted external tools—or even reshape your own ModuHelm workbench. Share them as local directories, JSON packages, or downloadable bundles.

| Example | What to inspect |
| --- | --- |
| [hello-plugin](SDK/examples/hello-plugin/plugin.json) | Minimal panel, web UI and widget |
| [context-insights](SDK/examples/context-insights/plugin.json) | Context statistics, UI slots and workspace grants |
| [jiqimao-widget](SDK/examples/jiqimao-widget/plugin.json) | In-app and desktop widgets |
| [local-tool](SDK/examples/local-tool/plugin.json) | Out-of-process tool |

## Design choices

- **Keep existing engines useful.** Model records describe what to use, engines describe how to invoke it, and instances expose runtime state. A new output type may still need dedicated UI support.
- **Keep automation visible.** The Rust Core owns jobs, runs and conversation records. The desktop combines event subscriptions with polling. Layout decisions still live in the desktop.
- **Show what an agent did.** Ordinary chat runs no tools. The Harness records calls, approvals and outcomes. Eligible reads can run concurrently. Writes and external tools create execution barriers. Check uncertain effects before resuming interrupted work.
- **Keep permissions visible.** Installation parses static files. Web pages use a restricted bridge. Executable tools need separate trust and grants. Ed25519 signatures identify a key. Grant any new permissions separately.

| Add plugins | Context insights and widget |
| --- | --- |
| ![Plugin market](docs/screenshots/v0.5.0/plugin-market-and-add.png) | ![Insights and widget](docs/screenshots/v0.5.0/context-insights-and-widget.png) |

| Model dock | Side-by-side comparison |
| --- | --- |
| ![Model dock](docs/screenshots/model-dock.png) | ![Comparison](docs/screenshots/dual-compare.png) |

Screenshots show illustrative models and data. Press `Ctrl+P` for commands, `Ctrl+L` for models, `Ctrl+Enter` to confirm loading, `Ctrl+W` to close a tab while keeping its history, and `Shift+Enter` for a line break.

## Developers and external agents

Use Node.js 20+ from the extracted application directory. These commands can start the local Core. Treat state output as private.

```powershell
node .\agent.cjs request /api/capabilities
node .\agent.cjs state
node .\agent.cjs engines
node .\agent.cjs show
```

For a headless Core, use `.\ModuHelm.exe --serve`. The default port is `17846`. Assign each independent instance a dedicated `MODUHELM_HOME` and `MODUHELM_PORT`.

| Question | Guide |
| --- | --- |
| Where is the product going? | [Vision and decisions](docs/VISION.en.md) |
| Target architecture and roadmap (Chinese) | [Target architecture](docs/TARGET-ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md) |
| How does this release work? | [Architecture](docs/ARCHITECTURE.en.md) · [Runtime flows](docs/RUNTIME.en.md) · [Security](docs/SECURITY.en.md) |
| How do I automate it? | [Agent API](AGENT-API.en.md) · [Adapter SDK](SDK/START-HERE.md) |
| How do I extend it? | [Plugin developer guide](SDK/docs/PLUGIN-API.en.md) · [Schemas](SDK/schema/) · [UI examples](docs/ui/index.html) |

The source tree includes architecture guides, screenshots and [ModuHelm-UI](docs/ui/index.html). Check that the SDK matches the running application.

### Build from source

On Windows x64, install Visual Studio C++ Build Tools, Windows SDK, stable Rust for MSVC, Node.js 22 and WebView2 Runtime.

```powershell
npm ci
npm run build
cargo build --release --locked --offline
.\target\release\moduhelm.exe
```

Cache all locked Cargo packages before building offline. The frontend build generates `dist/desk.html` for Rust to embed. Rebuild the frontend before compiling changes to `ui/desk/`.

## Data, backup and license

The default home is `%LOCALAPPDATA%\ModuHelm`. Closing the main window can leave jobs running in the tray. Finish work and exit all related processes before copying the data directory. Local conversation history and search indexes are unencrypted.

The code uses the [MIT license](LICENSE). See `THIRD_PARTY.txt` in the portable package for bundled dependencies. External engines, models, plugins and media tools have their own licenses.

[v0.6.1 changes (Chinese)](CHANGELOG-0.6.1.md) · [v0.6.0 changes (Chinese)](CHANGELOG-0.6.0.md) · [v0.5.1 Release notes (Chinese)](CHANGELOG-0.5.1.md) · [v0.5.0 Release notes](CHANGELOG-0.5.0.md) · [Project vision and decisions](docs/VISION.en.md)
