# Codex Code Review & Usage 0.8.10 — independent chat preview

Open **Codex Chat: Open** from the command palette. This independently authored sidebar uses an independently installed Codex runtime (desktop app, native CLI on PATH, or application-scoped `codexChat.executable`). `openai.chatgpt` is not a dependency. The runtime must remain installed separately.

## Conversation layout

Composer Send shortcut supports Enter, Ctrl/Cmd+Enter for multiline drafts, and Ctrl/Cmd+Enter for every draft. Ctrl/Cmd+Shift+Enter reverses queue/steer for one active follow-up. Native failed-turn messages remain visible in history as text-only notices. Work disclosures animate height/opacity on compatible webviews and honor reduced motion; exact original motion parity remains under verification.

The home screen contains desktop project groups, recent chats, search and View all. Clicking a chat switches to a full-height conversation and hides the project list. The header shows Back, the chat title and chat actions. Back returns to the list; sending from the home composer starts a new chat. The composer has a Work locally strip, rounded message field, attachment menu, permission selector, combined model/reasoning popover and IDE-context control. Work/tool events are collapsed into activity groups. Markdown headings, lists, bold, inline/fenced code and links render without evaluating message HTML; code and replies can be copied.

## Chat and account features

Use **Branch in new chat** below a completed answer, or **Branch chat** in chat actions, to create a separate native branch within the open working folder. This copies through the selected completed turn without generating a model response. **Archived chats** in the settings menu lists current-account archived history and restores selected entries; it does not permanently delete history.

Read local history ten turns at a time; Load earlier messages keeps the reading position. Named project groups join native project records with host-scoped legacy thread memberships. Desktop metadata is read-only and internal-format compatibility can change. Without matching metadata, folder groups are explicitly inferred. Text streaming, Stop and new/existing chats use Codex app-server. Choosing a model in this built-in chat updates the Usage status-bar model label; account quota remains shared, not measured per model. Existing sign-in is reused; browser ChatGPT login and confirmed shared-runtime sign-out are available. Sign-out can affect other clients using that runtime. Sending is restricted to trusted open workspace folders. Runtime-reported external ownership is explained without issuing a force/takeover operation.

While working, Send queues a follow-up (up to eight). Successful turn completion drains the queue in order. Stop, failures, unknown completion or account changes pause it; Resume and remove controls are provided. Queued inputs are held in extension-host memory and are not restored after Reload Window. Newly typed text is preserved if the previous send acknowledgement arrives late.

The attachment menu accepts selected editor code, local UTF-8 text files and PNG/JPEG/GIF/WebP images. Images can also be pasted into the input. Images are bounded to four, 5 MB each and 15 MB total; queued images have a separate memory cap. Text context is bounded to 60,000 characters, with excerpts labeled. Attachments stay local until Send. Image selection/payload handling is tested; a real image-inference turn is not part of the automated checks.

Ask for approval uses explicit native command/file prompts. Approve for me delegates approval review to the runtime's auto_review reviewer within the workspace sandbox, and Read only uses the read-only sandbox. Additional file/network permission requests require an explicit native decision and grant at most the requested permissions for that turn. Unknown interactive request kinds fail closed. Sending chat messages, including queued follow-ups, uses the account's normal model quota/credits. Usage/history reads do not generate model output.

## Preview limitations

Regular pending prompts appear before runtime admission and reconcile when confirmed. Streaming keeps unchanged Markdown blocks. Prompt/answer fades honor reduced motion; their timings are approximations. Follow-up behavior also supports Interrupt: the next input waits for the owned turn to finish interruption. Manual Stop or runtime failure leaves follow-ups paused.

Startup now uses the existing logo asset with a centered 2.2-second sheen, and active activity labels use a 2-second text shimmer. Elapsed time follows the native turn timestamp (or receipt of turn-start when absent). Waiting for input, stopping and completed/interrupted work do not keep animating. Reduced-motion, forced-colors and hidden-view states are respected. These changes are based on selected installed reference artifacts; they do not establish full animation or feature parity. See `docs/codex-feature-parity.md` in the source repository for evidence and remaining acceptance checks.

Full parity is still in progress: realtime voice, cloud/remote/WSL execution, advanced mentions/slash commands, plan controls, tables/diagrams and richer Markdown actions, full MCP elicitation/session permissions, external-turn reconnection and cross-account/fresh-login acceptance remain pending. Code Review supplies explicit before/publish snapshot instructions using the installed helper when enabled; it requires Node on PATH and model compliance. A complete agent-edit-to-auto-review run is not yet acceptance-tested. Keep the existing official extension available until migration acceptance; it is not automatically uninstalled.

To move the new sidebar to the right, use **View: Move View**, select **Codex Chat**, then **New Secondary Side Bar Entry**.

## Historical behavior (0.6.x)

The notes below document earlier releases. References below to the official extension as a required executable/sign-in source or as the chat navigation destination are superseded by the 0.7.0 preview described above.

# Codex Code Review & Usage 0.6.6

## Proxy connections

Codex quota, monthly usage and model catalog requests read the IDE's `http.proxy` on every refresh. For example, set `"http.proxy": "http://127.0.0.1:7890"` in user settings, then run **Codex Usage: Refresh**. Otherwise the extension uses `https_proxy`, `HTTPS_PROXY`, `http_proxy`, then `HTTP_PROXY` from the extension host environment. Restart the IDE after changing environment variables. If no explicit proxy is configured, Windows system proxy resolution is enabled by default (`codexUsage.useWindowsProxy`). Windows evaluates its own manual proxy, PAC setup script and auto-detection settings through .NET Framework `GetSystemWebProxy().GetProxy()`, with an eight-second lookup timeout and request cancellation. Within a single refresh, concurrent requests to the same origin share one Windows proxy lookup rather than spawning duplicate PowerShell lookups; each new refresh resolves fresh. Resolution errors fail the read; they do not trigger a direct retry.

HTTP and HTTPS proxies use CONNECT tunnels with TLS certificate verification enabled. Basic authentication in a proxy URL and `http.proxyAuthorization` are supported; proxy credentials are sent only to the proxy, while account authorization travels inside the encrypted tunnel. Credentials are not saved or logged by the extension. Avoid storing proxy passwords in shared workspace settings.

`http.noProxy` (when nonempty), or `no_proxy`/`NO_PROXY`, bypasses the explicit proxy for matching hosts, domain suffixes, optional ports, or `*`. `http.proxySupport: "off"` disables this extension's explicit proxy routing. Direct requests continue through the host's existing fetch transport. Failed proxy connections do not retry directly. Redirects remain forbidden and requests retain the existing timeout.

Do not put a PAC script URL in `http.proxy`: it expects an actual proxy server URL. Leave it empty to use Windows system resolution. `codexUsage.useWindowsProxy: false` disables the Windows lookup, while explicit IDE/environment proxies still apply. Other platforms retain existing direct transport when no proxy is specified. System resolution chooses one proxy; ordered PAC failover is not implemented. SOCKS and integrated NTLM/Kerberos authentication are unsupported. Corporate TLS interception requires a CA trusted by the Node extension host (for example through `NODE_EXTRA_CA_CERTS` set before launching the IDE); this adapter never disables certificate verification. Credential discovery still uses the official Codex app-server and its own network configuration.

Antigravity Usage reads a process-owned loopback service and explicitly disables proxy agents for those requests. It supports both the older `extensions/antigravity/bin/language_server_windows_x64.exe` runtime with its IDE subclient flag (HTTPS), and the newer `.gemini/bin/agy.exe --hub` runtime (HTTP). Hub discovery verifies that an Antigravity IDE process exists in its parent chain before using its process-owned ports; standalone desktop hubs are excluded. Selection prefers the current extension host's process ancestry and refuses ambiguous servers unless a process ID is selected. A missing legacy binary alone does not mean the IDE has no quota service. A Codex panel does not provide that service.

References: [VS Code network configuration](https://code.visualstudio.com/docs/setup/network), [Node HTTPS agent](https://github.com/nodejs/node/blob/main/doc/api/https.md), [Microsoft system proxy resolution](https://learn.microsoft.com/en-us/dotnet/api/system.net.webrequest.getsystemwebproxy?view=netframework-4.8.1).

Codex Code Review & Usage combines read-only change review with a Codex Usage panel styled after the AntigravityQuota status-bar monitor. The extension identity is `code-review-tools.code-review-usage`; it replaces `local-modpack.codex-review-bridge`.

When no display model is manually selected, the status bar uses the Codex catalog default model. This is the catalog default, not an observation of the model selected in another chat. The ChatGPT/OpenAI logo in the usage popup identifies the provider; this extension is independently developed. Logo asset: Simple Icons v13.0.0, OpenAI icon (CC0); the OpenAI mark belongs to OpenAI.

## Codex usage

All usage amounts and quota windows are read directly from the ChatGPT backend using the same signed-in account. Five-hour/weekly quotas use `/backend-api/wham/usage`; monthly usage uses the separate monthly endpoint described below. For Usage, the app-server is used only for `getAuthStatus` sign-in, then closed before backend reads. Account/read, model/list and account/rateLimits/read are not called. The executable is bundled with the official **Codex ? OpenAI's coding agent** extension (`openai.chatgpt`), which must be installed and signed in. A separate `codex` command on PATH is not needed. Authentication files are never read or stored. If either backend endpoint fails, the other result is preserved; there is no quota fallback to app-server. Transient non-HTTP startup errors retry once before failing an endpoint, an initial HTTP 401 triggers one `getAuthStatus` token refresh (`refreshToken: true`), and failed initial IDE startup polls retry automatically at 2.5s, 5s, and 10s before settling to the normal refresh interval.

Monthly usage uses the same read-only workspace monthly-usage endpoint found in the Codex desktop app. The extension obtains the existing account's authorization through the app-server `getAuthStatus` method, holds it only in memory, and sends it only to the fixed ChatGPT backend origin with redirects disabled. Account identity is checked before the request. Monthly amounts use the desktop's rounding and number grouping, for example **15 of 10,000 credits used**. This is an internal desktop endpoint rather than a documented stable third-party API; if it becomes unavailable, quota windows continue working and monthly usage shows unavailable. Tokens are never written to extension state, output logs, or the dashboard.

Education plan codes are expanded in both popup and dashboard: `edu` appears as **ChatGPT Education (Edu)**. Dashboard bars show **green = remaining** and **red = used**, with the same proportions for monthly, five-hour and weekly quotas. Monthly bar proportions retain the actual fractional usage even when the displayed percentage rounds to 100%. Education plan reference: https://learn.chatgpt.com/docs/enterprise/education-plans

The right-side status-bar item shows the five-hour remaining percentage with a green/yellow/red dot. Hover to see the available model catalog with the shared account quota and reset time; click to open or return to the single full dashboard tab. The dashboard and status bar receive the same snapshot. Automatic refresh uses the configured interval in both visible and background modes, defaulting to 120 seconds. Change `codexUsage.refreshIntervalSeconds` or set it to `0` to disable polling. Opening the dashboard, returning to it, or clicking **Refresh now** also refreshes data. Repeated clicks share any request already in progress. Updates preserve the dashboard's scroll position and do not move editor focus.

Codex does not expose the model selected in another extension's active chat through this integration, so the dashboard distinguishes the Codex default from the active chat selection. These are polled snapshots rather than server-pushed real-time updates.

Codex reports quota buckets such as `codex`; these are not always model-specific. The extension shows the labels and values returned by Codex and does not infer per-model limits. Token activity totals and full conversation histories are not shown in this quota dashboard.

## Change review

- Opens each surviving changed file in a separate pinned tab, selects the first file, and uses a single-column diff.
- Keeps deleted files in the change list without opening a tab for them.
- Shows recorded snapshots if the working file changed after the batch was created.
- Has no Accept/Reject, CodeLens, or hunk controls.

Requires a trusted workspace. Review snapshots are local under `.codex-review/batches`.

Auto-open is triggered by a published review batch, not every file save or arbitrary edits by another extension. The editing agent/tool must capture before snapshots before editing, then publish after finishing:

```sh
node extensions/codex-code-review-usage/batch.js begin . unique-id "Change title" path/to/file.js
# edit and validate the listed files
node extensions/codex-code-review-usage/batch.js publish . unique-id
```

The helper is also included as `batch.js` in the installed extension. Set both `codexReview.enabled` and `codexReview.autoOpen` to true. Use **Codex Review: Open Latest Batch** to reopen a batch already seen. Existing edits without before snapshots cannot be reconstructed by this helper.

## Feature settings (0.4.3)

Search Settings for `Codex Code Review & Usage`. Changes apply immediately.

- `codexReview.enabled`: enable/disable review discovery and commands (default true).
- `codexUsage.enabled`: enable/disable usage requests, status bar and dashboard (default true). An already running request may finish; its result is ignored while disabled.
- `codexUsage.refreshIntervalSeconds`: refresh cadence for both dashboard and background (default 120 seconds, minimum effective 30). Set 0 for manual refresh only. Opening the dashboard still refreshes once.
- `codexReview.autoOpen`: automatically open new review batches when review is enabled.

## Backend-only feasibility (investigated 2026-10-31)

A read-only probe of `/backend-api/codex/models?client_version=0.164.0` with existing Codex authorization returned HTTP 200; the visible model IDs matched `model/list`. The catalog exposes ordering/visibility metadata rather than a direct `isDefault` flag. Version 0.4.6 reads the model catalog directly. The default is derived from the first visible model in ascending priority order; it is not a server-provided isDefault field or an observation of the active chat.

[Independent OAuth registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) is documented, but its tokens target the public API. [Model discovery for that flow](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) uses `/v1/models`. A new independent login has not been verified against the internal quota/monthly endpoints or the relevant Edu plan. Removing app-server completely therefore remains unverified; no new login flow or runtime change was shipped in this investigation.

The independent OAuth trial was blocked before authorization by the workspace policy (`3p_delegated_access_policy_denied`). No independent access token was obtained, so internal quota/monthly compatibility remains untested. Keep existing Codex sign-in integration for this workspace unless its administrator enables the separate app authorization; model discovery now uses the backend with the existing authorization.

## Data boundary (0.4.6)

`codex-auth.js` obtains credentials in memory through the installed Codex sign-in, and closes its child process before returning. `backend-client.js` coordinates independent quota, monthly and model reads. `backend-transport.js` owns endpoint paths, origin restrictions, authentication headers, redirects, cancellation and HTTP transport; schema mapping stays in focused modules. An endpoint failure does not discard other successful results. No credentials are returned to UI state. Models use the verified catalog compatibility parameter `client_version=0.164.0`, maintained centrally with endpoint routing. Independent OAuth remains disabled; no organization policy changes are required.

## Required extension

An independently installed Codex desktop runtime or standalone CLI is required. `openai.chatgpt` is not required or used for runtime resolution or chat navigation. Codex Audio is a separate companion for dictation. antigravityQuota is not a dependency and its API/data is not used. The official coding extension may remain installed as a fallback while preview acceptance is incomplete.

## Antigravity IDE (0.6.0)

On Windows, **Antigravity IDE** must be running, signed in, and have its local language server or IDE-owned agy hub initialized (open the agent panel if needed). The separate white-icon Antigravity desktop app is not required and is not used as fallback. No antigravityQuota dependency is needed.

The extension discovers the local Antigravity service first through the built-in `google.google-antigravity` Extension API (supporting `agy >= 1.5.2`, where `ANTIGRAVITY_SERVER_CSRF_TOKEN` is passed via environment rather than `--csrf_token` CLI arguments, as well as a loopback-validated `serverUrl`/`port` and `getRpcClient()` fallback), then falls back to process discovery of the IDE-installed `language_server_windows_x64.exe` with `subclient_type=ide` or `.gemini/bin/agy.exe --hub` with verified Antigravity IDE ancestry and their process-owned loopback listeners. It prefers the service associated with the current extension host; when multiple unrelated IDE servers make automatic selection ambiguous, it reports an error instead of mixing accounts. `antigravityUsage.serverProcessId` can select the intended server explicitly; this ID must be updated if the process restarts. Keep 0 for automatic selection. If the local service is still initializing at IDE startup, up to three short retries (2.5s, 5s, and 10s) run automatically before falling back to the configured interval.

Read-only RetrieveUserQuotaSummary (forceRefresh=false) and GetUserStatus supply group weekly/five-hour quotas and model snapshots. Runtime CSRF is in memory only; no credential files or browser cookies are read. Local HTTPS retains a request-scoped self-signed certificate exception for 127.0.0.1 only. Source is labeled Antigravity IDE local service. Missing token totals/credit balances are not inferred from percentages.

The separate dashboard/status item and antigravityUsage.enabled / refreshIntervalSeconds settings are unchanged. Codex and code review work independently. Current source detection supports Windows only; the internal service may change between IDE releases.

## Status display (0.6.0)

Open each dashboard from its bottom status-bar item; dashboard headers no longer contain provider navigation. Codex window headings use Five hour/Weekly labels without the redundant codex bucket prefix. Antigravity displays the first model by default; Choose Display Model in its popup/command palette stores a manual display choice per workspace, without changing the active chat model. Each status item normally displays five-hour remaining quota. If the corresponding weekly remaining percentage is zero, it displays 0% (Weekly) instead. Antigravity uses the selected model's matching quota family, so an exhausted Gemini pool does not mask an available Claude/GPT pool.

## Codex Projects (0.6.0)

Open **Codex Projects** in the Activity Bar for a separate Projects & Chats tree. The default scope is Current workspace; use the filter button or Codex Projects: Choose Scope to show All projects. Refresh reads up to 1,000 non-archived chat titles and recorded working folders through app-server thread/list with useStateDbOnly=true. No turns/transcripts are requested and chat metadata is not saved in the repository. Only opening/refreshing the view performs a list request, not Usage polling.

Folders group by their recorded cwd, which can differ from custom project labels/membership in the desktop app; worktrees or migrated paths can appear separately. Clicking a chat opens our independent Codex Chat view through `codexChat.openThread`. Desktop membership metadata also supplies project groups in that view. The original official Codex Chats list is not patched.

Settings: codexProjects.enabled (true) and codexProjects.scope (workspace/all). Selecting another project does not open its files or switch IDE workspaces automatically. Displaying a title list and navigating to an existing chat does not send a new model turn.

Open the project list with Ctrl+Shift+P â†’ Codex Projects: Open. After installing an update, run Developer: Reload Window if the command or activity-bar icon is missing. This is a separate view from the official Codex Chats panel.

### Chat title tools (0.7.2 preview)
Search chats, Refresh history, Settings and New chat now appear in the native IDE view title bar. The home screen has no duplicate Chats heading or action row. Searching from a conversation returns to the project list and focuses the search field; conversation Back/title and chat-specific actions remain inside the conversation.

### Account settings and dictation (0.7.5 preview)
The title-bar gear opens an account/workspace menu with Codex extension settings, runtime configuration, workspace settings, keyboard shortcuts and logout. The runtime config action opens the user file returned by `config/read`; it does not silently change it.

The microphone uses the separate **Codex Audio** companion, included in this extension pack. It does not use the official coding extension. Start requires a capture/transmission confirmation. Stop (or the 60-second limit) sends audio to ChatGPT for transcription and inserts an editable draft; Cancel discards the in-memory audio. No separate API key is used; account/service limits may apply. Physical microphone acceptance remains pending even though the synthetic-silence backend smoke passed. See [the feature acceptance matrix](https://github.com/MrYokDs/IDE-Extension-Studio/blob/main/docs/codex-feature-parity.md) for remaining replacement gaps.

### Full settings window (0.7.6 preview)
Codex settings opens one reusable editor tab with General, Voice, Configuration, Personalization, Usage & billing, MCP servers, Hooks, Plugins and Account sections. Send shortcut, Queue/Steer, review delivery and context display are preferences of this extension; they are not claimed to synchronize with other clients. `/review` reviews uncommitted changes inline or starts a separate read-only thread according to the delivery preference.

Speed and memory controls write the runtime-selected user config through version-checked RPC. Personalization reads the AGENTS.md next to that config, backs up existing instructions before a save and rejects changes if another editor modified them. Configuration opens the actual runtime-selected config.toml. These are shared on the selected machine; other apps may require reload. This is distinct from cloud account settings.

Usage reads the same backend adapters as the existing dashboard. MCP, hooks and local plugin inventory use native read-only RPCs; plugin installation and complete catalog management are not implemented. App language and voice-dictionary controls are explicitly unavailable until their complete client contracts are implemented. The window approximates the supplied reference; it does not claim 100% functional or pixel parity.

### Full access and Custom permissions (0.8.1 preview)
Full access uses `danger-full-access` / `dangerFullAccess` and approval policy `never`, within the runtime's OS and organization constraints. Custom reads the effective `config/read` result for the chat working directory before each turn, including sandbox mode, approval policy/reviewer and workspace write roots/network/temp exclusions. It does not edit config.toml. Thread resume and turn start receive matching explicit policies, so changing from a previous mode does not leave its overrides in place.

Selecting either mode requires a native scope confirmation. Accepted scope is remembered only for this IDE session and workspace; changed Custom configuration requires fresh confirmation. Saved UI selection cannot bypass the check at send time. Stop the active task and clear its queue before changing modes. Existing Ask for approval, Approve for me and legacy read-only modes retain their behavior.

Custom supports legacy sandbox/approval configuration (including granular policies) and named permissions selected by `default_permissions`. For named profiles it sends `permissions` on thread and turn requests without legacy sandbox overrides; the native runtime resolves inheritance, filesystem/network rules and organization constraints. Unused profile definitions do not disable legacy configuration. Invalid/missing selected profiles fail without fallback. The confirmation is renewed when any profile definition changes, including inherited parents. Complete official parity remains pending; no unrestricted model task was run during acceptance checks.

Example in `config.toml` (choose Custom after saving):

```toml
default_permissions = "studio_readonly"
approval_policy = "on-request"

[permissions.studio_readonly]
extends = ":read-only"
```

The runtime must support named permissions. Unsupported built-ins, inheritance cycles and invalid rules are rejected by the native runtime; the extension never retries with broader permissions. It does not rewrite your configuration.

### Named profile live validation (0.8.1)
Native `config/read` returns null optional profile fields. Before passing profile definitions as native config overrides, the adapter removes null object fields because TOML does not support null. Explicit false values and empty arrays remain intact; null array entries are rejected. A real read-only named-profile thread/turn completed a one-message marker smoke with no tools. The ephemeral smoke skips title persistence and uses a test callback for scope confirmation: it does not prove the native confirmation dialog was accepted through the UI. No global config was changed.

### Conversation presentation (0.8.1)
Native turn IDs, assistant phases and recorded durations now drive transcript grouping. Completed progress narration and tools are under one work disclosure per turn; final/partial answers and unknown legacy phases remain visible. Only standalone browser-complete transport lines are hidden, preserving fenced examples. File-change items produce per-turn read-only cards with unique file paths, recorded added/removed counts and expandable diffs. No Undo action is added. Missing durations are not invented. The renderer supports safe Markdown tables and preserves DOM nodes, disclosure state and pagination scroll behavior.

Neutral sans-serif transcript typography, compact spacing, right-aligned request bubbles and bottom external-owner notice follow the supplied screenshots. When an external turn is active, the composer is hidden until retry confirms availability. This is a visual adaptation, not a claim of complete or pixel-exact official parity. History is a snapshot at read time; a running turn in another client is not fully subscribed/reconnected yet.

### Uploaded images in history (0.8.1)
User attachments are preserved as native image descriptors rather than replaced by text markers. Local PNG/JPEG/GIF/WebP attachments and validated data images can display as lazy thumbnails; click to open a gallery with previous/next, Fit/zoom, keyboard arrows, Escape and focus restoration. Image-only prompts and images just sent/steered use the same path.

The webview requests a current-thread item ID and image index. Only the host resolves native attachment sources; raw paths, file IDs, data URLs and remote URLs are excluded from normal snapshots. Local reads are bounded to 5 MB, reject network paths/symlink files and verify raster signatures. The gallery cache is bounded to 32 MiB of encoded image data per view; offscreen thumbnails load on intersection. No remote image URLs are automatically fetched, no personal image bytes are saved to this repository, and image viewing does not send a model turn.

If a referenced local file was removed, moved, is unsupported, or the chat is opened on another computer, the UI shows an explicit unavailable state with retry. Runtime fileId-only and remote-only images are not resolved yet; they are not treated as working previews. Local paths may point to mutable originals, so previews are not an archival guarantee. Up to 16 image descriptors are projected per message. Refresh History now also rereads the currently open idle chat rather than refreshing only the catalog.

### Core workflow additions (0.8.1 preview)
- Type `/` for keyboard-selectable commands: `/plan [prompt]`, `/code [prompt]`, `/review`, `/compact`, `/new`, `/settings`, `/help`. Completion selection inserts a command; it does not silently start inference. Executing review/compaction or sending a prompt can use account quota.
- Code/Plan is separate from sandbox/approval permissions. Plan is offered only when collaborationMode/list advertises it. Native proposed plans render as Markdown cards; Implement plan deliberately starts a Code turn using the current permissions. Plan is not a security sandbox. Unsupported runtime modes fail rather than silently reverting.
- Type `@` for up to 40 workspace-file suggestions (from at most 5,000 names). Selecting one reads a bounded UTF-8 file and adds an explicit context chip. No file contents are read for suggestions. Generated/sensitive locations are excluded; selections resolving outside workspace roots are rejected. Remote filesystem mentions and advanced symbols/skills/apps completion remain incomplete.
- Basic turn-owned MCP form elicitations support scalar text/number/boolean/enum fields with validation, recipient disclosure and final Send confirmation. Requests for nested schemas, credentials, URL/device verification or unsupported formats are cancelled. Values are never auto-submitted, and ownership is rechecked after dialogs. This is not full MCP installation/authentication parity.
- Text-only follow-up queues can recover through IDE SecretStorage, scoped by workspace and displayed account identity. On startup a recovery banner offers Restore paused queue or Discard. Restore opens the original known chat and leaves the queue paused; Resume is a separate explicit action and permissions are checked again. Records expire after seven days. Image queues and payloads above 256 KB stay in memory only, with a notice. Recovery is best effort, not exactly-once delivery, and requires a native account email and SecretStorage.

No runtime lookup, command routing or manifest dependency uses the official openai.chatgpt coding extension. A separately installed Codex desktop/CLI runtime remains necessary; Codex Audio remains an optional dictation companion. Full replacement acceptance is still incomplete: cloud/remote/WSL hosts, realtime voice, full plugin/app/MCP management, richer message/artifact actions and exact UI parity remain gaps. Do not treat the preview as a verified 100% substitute.

### Transcript layout and cross-app availability (0.8.1)
Images render in a separate strip above a content-sized request bubble, using compact 80 px thumbnails (72 px in narrow views). File cards show workspace-relative paths with full recorded paths in tooltips; spacing, typography, the file icon and date boundaries were adjusted from the supplied screenshots.

A process-local thread/read status is insufficient to detect a foreign writer. When opening/retrying a chat, the IDE integration now uses a short-lived native read-only thread/resume client to check writer admission, without starting a turn or forcing takeover. The client is closed after the check; sessions already owned by our live runtime are recognized to avoid locking ourselves out. Native active-writer errors produce the bottom ownership warning and hide/disable the composer. Other probe failures use a distinct unverified-availability warning and block editing until retry. Normal send-time admission still protects against ownership changes after the check. This can briefly acquire an available writer, and native resume can initialize configured runtime services; it is not a passive lock-file inspection. No lock file is deleted or modified by this extension.

The existence of a foreign writer does not imply a running turn: completed work keeps its actual recorded duration. Preview rendering was checked separately from the native writer test. Native IDE screenshot acceptance remains blocked when the Windows helper reports the actual window minimized.
