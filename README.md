# IDE Extension Studio

Home of **Codex Code Review & Usage**, a VS Code-compatible extension developed and tested for Antigravity IDE.

## Features

- **0.7.11 preview:** independently authored Codex Chat sidebar with desktop project groups, recents, paged history, model selection, streaming, stop, IDE context and explicit approvals. Full parity with every official-extension feature is still in progress; see the extension README before replacing an existing setup.
- Microphone dictation through the separate Codex Audio companion, with transcription inserted as a draft; account/settings popup and keyboard/workspace shortcuts. See [replacement acceptance](docs/codex-feature-parity.md) for remaining gaps.
- Read-only code review using recorded change batches: pinned filename-only tabs, first file selected, single-column diffs.
- Codex five-hour and weekly quotas, monthly credit usage when available, and model catalog display.
- Independent Antigravity IDE quota dashboard and status bar on Windows, without antigravityQuota. Antigravity IDE must be running and signed in; the separate white-icon desktop app is not required.
- Status-bar popup and a single updating dashboard with green remaining / red used bars.
- Independent Code Review and Usage switches; configurable refresh interval (120 seconds by default, minimum 30 seconds; 0 for manual refresh).

Requires a trusted workspace and a separately installed Codex runtime: the Codex desktop app or a native CLI configured with `codexChat.executable`. The official `openai.chatgpt` IDE extension is no longer a dependency. Existing sign-in is reused through the runtime; browser ChatGPT sign-in is available in the new sidebar. No separate API key is required. Chat messages consume the account's normal model quota/credits; Usage/history reads do not generate model output. Monthly usage and legacy desktop membership depend on internal formats which may change. This project is independent of OpenAI.

See [extension documentation](extensions/codex-code-review-usage/README.md) for behavior, settings, authentication handling and limitations.

## Development

Development requirements: Node.js 26+ and Python 3. Run `npm ci` to install the DOM test dependency. The packaged extension itself has no npm runtime dependencies.

```sh
npm ci
npm test
python extensions/codex-code-review-usage/package_vsix.py releases/code-review-usage-0.7.11-preview.vsix
```

Install the generated VSIX using **Extensions: Install from VSIX** and reload the IDE. The packager requires a new output filename for each build.

The extension source directory is `extensions/codex-code-review-usage`. The extension identifier is `code-review-tools.code-review-usage`.

## Repository contents

- `extensions/codex-code-review-usage/`: extension source, tests, icon assets and VSIX packager.
- `tools/Build-ExtensionIcon.ps1`: optional Windows icon rebuild helper.

Local archives, development tools, diagnostic captures, account-specific investigation notes, review snapshots and generated builds are deliberately excluded from Git. Automated tests do not replace visual verification in the IDE.
