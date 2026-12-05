# Kiro Auto-Accept Enhancer (`auto-all-kiro`)

An extension designed specifically for **Kiro IDE** that acts as an "Autopilot Enhancer", bridging the gap between true autonomy and necessary manual confirmations. 

Features:
- **Intelligent Autopilot Companion**: Automatically accepts file edits and terminal commands that Kiro's native Autopilot stops and waits for.
- **Trust Commands Sync**: Respects your Kiro `kiroAgent.trustedCommands` and `kiroAgent.commandDenylist`. It will securely extract the pending command from the UI and *only* auto-click "Run" if the command matches your trusted patterns and is not blacklisted.
- **Ghost Text Immunity**: Exclusively targets the Kiro Agent Panel, strictly ignoring the main code editor and suggest-widgets to prevent accidental "Accepts" of inline autocomplete (ghost text).
- **Multi-Tab Mode**: Capable of polling and auto-accepting prompts across multiple open Agent tabs simultaneously in the background.

## Default Security
The extension ships with the following defaults, which can be modified in your `settings.json`:
- **Denylist**: `["rm -rf", "sudo", "chmod 777", "eval", "curl | sh", "wget | sh", "> /dev/", "mkfs", "dd if="]`
- **Trusted**: `["npm *", "yarn *", "pnpm *", "git *", "tsc *", "pytest *"]`

## Usage
1. Click the `$(sync~spin)` status bar icon to toggle the extension `ON/OFF/Multi-Tab`.
2. When ON, the extension will monitor Kiro's Agent panel and automatically click "Run" or "Accept" on your behalf if the action is deemed safe by the Trust configs.

## Installation
Run `npm run package` to generate the `.vsix` file, then install it manually in Kiro IDE via:
`Extensions Menu -> Install from VSIX...`
---

## Tác giả

**Le Van An** (Vietnam IT)

[![GitHub](https://img.shields.io/badge/GitHub-anlvdt-181717?style=for-the-badge&logo=github)](https://github.com/anlvdt)

---

## License

MIT License — Copyright (c) 2026 Le An (Vietnam IT)
