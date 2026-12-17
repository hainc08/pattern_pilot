# PatternPilot

PatternPilot (formerly Optitex AI Companion) is a Windows side-panel app that lets you work with **Optitex 25** (PDS and Marker) in plain Vietnamese or English. It has two parts:

| Folder | What it is |
|---|---|
| `mcp-server/` | Python 3.11 MCP server (official `mcp` SDK, stdio) that exposes Optitex to an AI model |
| `desktop-app/` | Electron + React + TypeScript side panel with chat, Optitex status, approval cards and an execution log |
| `scripts/dev.ps1` | Setup, test, dev-run and packaging helper (Windows PowerShell 5.1) |

## How it talks to Optitex

Optitex 25 has no public COM API and its plugin SDK is private, so the server uses two engines:

1. **Batch engine (main path).** The server reads Optitex's own command schemas, `PDSCommands.sbc` (61 commands) and `MarkerCommands.sbc` (43 commands), from `C:\Users\Public\Optitex\Optitex 25\ScriptBuilder`. Scripts are built from those definitions only, and every argument is checked for type, allowed values, min/max and file extension. The finished `.btf` script runs with the target app's silent batch mode, `PDS.exe /s <script.btf>` or `Mark.exe /s <script.btf>`. You can switch to `shell.exe` with your own argument template in Settings.
2. **Live UI engine (fallback).** It uses `pywinauto` (UI Automation) to list open PDS and Marker windows, inspect their controls, and do a short list of bounded actions: focus a window, open a file, send one shortcut, or pick a menu item.

### Safety

- `run_optitex_batch` is a **dry run by default**. It returns the script and the exact command line, and starts nothing.
- Live actions do nothing without `confirm=true`.
- The desktop app shows an **Action Preview & Approval Card** (script, command line, warnings) before any real batch run or live action. Nothing runs until you click Approve.
- Scripts are written to `runtime\scripts\` and run logs to `runtime\logs\`. Optitex folders are only ever read.

### MCP tools

| Tool | Purpose |
|---|---|
| `check_optitex_environment` | Executables, converters, schemas, running PDS/Marker windows |
| `search_optitex_commands` | Search commands by name, label, tooltip or argument |
| `get_command_schema` | Exact syntax of a command: arguments, types, values, limits |
| `build_batch_script` | Build and validate a script from steps; returns `script_id` |
| `run_optitex_batch` | Run a validated script (`dry_run=true` by default, with a timeout) |
| `optitex_live_window` | List windows, inspect controls, or focus a window (focus needs `confirm`) |
| `optitex_live_action` | `focus`, `open_file`, `shortcut`, `menu` (all need `confirm=true`) |
| `read_pattern_info` | Export a PDS file to DXF-AAMA (work folder) and list its pieces with width/height in cm. Dry run by default |
| `make_pattern_variant` | Save a NEW PDS from a source file: `scale_percent`, `size`, and/or a motif (`flower`, `star`, `heart`, `circle`) drawn as internal lines on one piece, via AAMA export → edit → `@DELETEPIECE` + `@IMPORT /MERGE=YES`. Never overwrites; output in `runtime/results`. Dry run by default |
| `resize_pattern` | Save a NEW PDS with pieces longer/shorter and/or wider/narrower, in cm (`length_cm`, `width_cm`, needs `read_pattern_info` first) or % (`length_percent`, `width_percent`), for every piece or the named `pieces`. Uses `@TRANSFORM /NAME /XSCALE /YSCALE` (length = Y axis, not yet checked on a licensed run), then exports the new file and measures it: `verify` lists expected vs actual size per piece (0.1 cm tolerance). Dry run by default |
| `compare_patterns` | Compare two patterns (.pds via AAMA export, or .dxf) piece by piece: same / changed (width, height, perimeter deltas in cm) / added / removed. Dry run by default |
| `add_motif_to_dxf` | Draw a motif on one piece of a DXF-AAMA file and save it as a new DXF + SVG preview (no Optitex needed) |

## Requirements

- Windows 10/11 with a licensed **Optitex 25** install
- Python 3.11
- Node.js 20 or newer (tested with v26)

## Setup

```powershell
.\scripts\dev.ps1 -Setup
```

This creates `mcp-server\.venv` and installs `mcp`, `pywinauto`, `psutil` and `pytest` from `requirements.txt`, then runs `npm install` in `desktop-app\`.

## PatternPilot account (sign-in)

The app opens on a sign-in screen with a link to register on the cloud website (`cloud/`, `https://patternpilot.manabihub.me/dang-ky`, email verification + 14-day trial); admins can also create customer accounts and reset passwords directly in `/admin`. Self-service forgot-password is disabled.

- The first sign-in ties the account to this PC (Windows `MachineGuid`; the server keeps only a hash). Each PC has one signed-in account at a time; signing in over another account asks first, then signs it out.
- AI requests go to the server's OpenAI-compatible proxy (`/api/v1/chat/completions`) with the access token, `X-Machine-Id` and one `X-Turn-Id` per user message. The server holds the AI key and picks the model, so the AI settings are hidden.
- Tokens are stored encrypted with Windows DPAPI in `<userData>\account.json`. Expired access tokens are refreshed once and the request retried; refresh is never run twice at the same time, since a reused refresh token ends the session.
- The account bar shows the plan, its end date and the AI uses left this month; server messages (expired, quota used up, locked) are shown as they come.

Environment variables:

| Variable | Use |
|---|---|
| `PATTERNPILOT_CLOUD_URL` | Server API base, default `https://patternpilot.manabihub.me/api/v1` (e.g. `http://127.0.0.1:3000/api/v1` for a local server) |
| `PATTERNPILOT_DEV=1` | Developer mode: the sign-in screen offers "skip", which brings back the own-API-key settings below |

## Configure the AI model (developer mode)

API keys are never stored in the source. Use either of these:

- Set `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY` for an OpenAI-compatible endpoint) in your environment, **or**
- Paste the key in **Settings**. It is encrypted with Windows DPAPI (Electron `safeStorage`) and saved in the app's user-data folder.

The default model is Anthropic `claude-opus-5-5`. For an OpenAI-compatible server, pick that provider in Settings and enter its base URL and model name.

## Optitex paths

Defaults are the standard Optitex 25 locations. You can override them in Settings or with environment variables:

| Variable | Default |
|---|---|
| `OPTITEX_APP_DIR` | `C:\Program Files\Optitex\Optitex 25\App` |
| `OPTITEX_CONVERTERS_DIR` | `C:\Program Files\Optitex\Optitex 25\Converters` |
| `OPTITEX_SBC_DIR` | `C:\Users\Public\Optitex\Optitex 25\ScriptBuilder` |
| `OPTITEX_PDS_EXE` / `OPTITEX_MARKER_EXE` / `OPTITEX_SHELL_EXE` | under `OPTITEX_APP_DIR` |
| `OPTITEX_RUNNER` | `auto` (PDS.exe / Mark.exe `/s`), or `shell` |
| `OPTITEX_SHELL_ARGS` | `{script}` (used only with `shell`) |
| `OPTITEX_TIMEOUT_S` | `300` |
| `OCP_WORK_DIR` | `<repo>\runtime` |

## Run in development

```powershell
.\scripts\dev.ps1
```

The panel docks on the right edge of the screen. It starts the MCP server over stdio and shows whether it is connected, whether Optitex 25 was detected, how many PDS and Marker commands loaded, and which PDS/Marker windows are open. In development, Electron's profile is kept in `runtime\electron-user-data`.

## Tests

```powershell
.\scripts\dev.ps1 -Test
```

This runs:

- `pytest` in `mcp-server\`: parsing of the real `.sbc` files, batch validation, tool registration, dry runs, and a stdio round trip.
- `mcp-server\smoke_test.py`: starts the server over stdio, calls `tools/list`, `check_optitex_environment` and `search_optitex_commands`, and prints JSON.
- `npx tsc --noEmit` and `electron-vite build`.
- `desktop-app\scripts\smoke-ui.mjs`: launches the built app, reads the status panel over the DevTools protocol, and saves `runtime\smoke\desktop-app.png`.

## Packaging (Windows installer)

```powershell
.\scripts\dev.ps1 -Package
```

`electron-builder` (`desktop-app\electron-builder.yml`) builds an NSIS `.exe` in `desktop-app\release\`. The installer contains the app and the `mcp-server` Python source only. The target PC still needs Python 3.11 with the packages from `mcp-server\requirements.txt`; set the Python path in Settings.

## BYOL (Bring Your Own License)

- The product ships **no Optitex binaries, schemas, DLLs or license files**, and it never patches or bypasses Optitex licensing.
- At run time it uses the customer's own licensed Optitex 25 install: it reads the `.sbc` schemas and starts Optitex's own executables, which check their license as usual.
- Each customer needs a valid Optitex 25 license on the machine where the companion runs.

## Known limits

- Optitex publishes no command-line reference for `shell.exe`, so the default runner is the documented silent mode (`/s`) of `PDS.exe` and `Mark.exe`. Check a real run on a copy of your files before relying on it.
- Batch lines are written as `@COMMAND /KEY=VALUE`, with booleans as `YES`/`NO`. Values are not quoted, and a value containing ` /` is rejected because it would start a new argument.
- The live UI actions `open_file` and `menu` depend on the Optitex window layout and have not been run against a live Optitex window yet.
