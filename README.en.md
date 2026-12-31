<p align="center">
  <img src="icons/icon.png" width="84" alt="ModuHelm">
</p>

<h1 align="center">ModuHelm 万象坞</h1>

<p align="center">
  Bring your models, tools and agents into one workspace<br>
  <strong>Windows x64 · v0.5.1 · MIT</strong>
</p>

[简体中文](README.md) · [Download](https://github.com/HWX-Xuan/ModuHelm/releases/tag/v0.5.1) · [Agent API](AGENT-API.en.md) · [Plugins](SDK/docs/PLUGIN-API.en.md) · [Architecture](docs/ARCHITECTURE.en.md) · [Security](docs/SECURITY.en.md) · [Vision](docs/VISION.en.md)

Compare two models side by side, switch between local and cloud inference, narrate an article or ask an agent to work on files in a directory you choose. If you need a tool the desktop lacks, describe it to the built-in plugin creator. It can write the files, validate the package and submit an installation proposal.

ModuHelm was designed for both people and agents. External agents can inspect models, submit jobs and follow runs through the bundled CLI, MCP tools and local API. Declarative adapters connect custom engines. The [integration guide](SDK/START-HERE.md) explains which operations each interface supports.

![Desktop with session search, conversation branches, context usage and hardware monitoring](docs/screenshots/workbench-overview.png)

**Our long-term goal** is a personal AI environment across computers, servers, phones and tablets. Each device could host capabilities and control other paired devices. The current release runs on Windows. Multi-host management and phone control are planned.

## Get started

1. Download the Windows x64 ZIP and checksum list from the [v0.5.1 release](https://github.com/HWX-Xuan/ModuHelm/releases/tag/v0.5.1). Compare this result with the entry for the ZIP.

   ```powershell
   Get-FileHash .\ModuHelm-0.5.1-Windows-x64.zip -Algorithm SHA256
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

Select **预设 → 插件创造模式** in a session and choose a tool-capable model. Try asking for a small dashboard.

> Build a dockable panel showing the context budget and usage trend for this conversation. Request only the permissions it needs. Show me an installation preview first.

Review the contents and permission changes before installing. Enabling a plugin, trusting its code and granting access are distinct choices. Plugins can work independently of AI or combine with models. Share them as directories, JSON packages or downloadable bundles.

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
- **Keep permissions visible.** Installation parses static files. Web pages use a restricted bridge. Executable tools need separate trust and grants. The current release checks content digests and does not verify publisher signatures.

| Add plugins | Context insights and widget |
| --- | --- |
| ![Plugin market](docs/screenshots/v0.5.0/plugin-market-and-add.png) | ![Insights and widget](docs/screenshots/v0.5.0/context-insights-and-widget.png) |

| Model dock | Side-by-side comparison |
| --- | --- |
| ![Model dock](docs/screenshots/model-dock.png) | ![Comparison](docs/screenshots/dual-compare.png) |

Screenshots show illustrative models and data. Press `Ctrl+Shift+P` for commands, `Ctrl+L` for models, `Ctrl+Enter` to confirm loading, `Ctrl+W` to close a tab while keeping its history, and `Shift+Enter` for a line break.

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

The published v0.5.1 ZIP bundles bilingual `README`, `AGENT-API`, `SDK/`, and `docs/ui/` (ModuHelm-UI design guides and offline component showcase). Full architecture guides and screenshots live in the source tree.

### Build from source

On Windows x64, install Visual Studio C++ Build Tools, Windows SDK, stable Rust for MSVC, Node.js 22 and WebView2 Runtime.

```powershell
npm ci
npm run build
cargo build --release --locked
.\target\release\moduhelm.exe
```

The frontend build generates `dist/desk.html` for Rust to embed. Rebuild the frontend before compiling changes to `ui/desk/`.

## Data, backup and license

The default home is `%LOCALAPPDATA%\ModuHelm`. Closing the main window can leave jobs running in the tray. Finish work and exit all related processes before copying the data directory. Local conversation history and search indexes are unencrypted.

The code uses the [MIT license](LICENSE). See `THIRD_PARTY.txt` in the portable package for bundled dependencies. External engines, models, plugins and media tools have their own licenses.

[v0.5.1 Release notes (Chinese)](CHANGELOG-0.5.1.md) · [v0.5.0 Release notes](CHANGELOG-0.5.0.md) · [Project vision and decisions](docs/VISION.en.md)
