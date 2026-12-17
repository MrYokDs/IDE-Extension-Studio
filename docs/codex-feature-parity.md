# Codex replacement acceptance — 0.8.1 preview

The requested target remains full replacement of the official IDE extension. This preview does **not** satisfy 100% functional or pixel parity. Keep the official coding extension available until the workflows you need pass acceptance. It is no longer a manifest dependency or an execution/UI routing target.

## Reference and evidence boundary

- Reference IDE package: `openai.chatgpt` 26.1120.50957, Windows x64; audio companion: `openai.codex-audio` 26.1120.50957.
- REA 6.10.1 re-analysis completed on 2026-11-29. Selected `out/extension.js` from the shipped package; artifact digest `4495ba46bebecf96033fbddfd1d1d34ded2e6d49f2662716d7de13daa93c4571`. Parent Evidence: `ev_00300d9e819766c66ed9e85204b2b6352b7cc979f0c1a6fbf0bac9e971295b2f`. This was bounded static analysis, not exhaustive reachability or runtime feature verification.
- Additional ordinary static inspection of the shipped webview and audio worker established the dictation request shape and command contract. This is distinct from REA-produced Evidence. No original implementation/assets were copied into production code.
- Account and project metadata, complete analyses, tokens and chat contents are excluded from this public record.

## Workflow comparison

| Workflow | Our implementation | Acceptance / remaining gap |
| --- | --- | --- |
| Existing account, browser sign-in, logout | Independent native runtime | Existing-account reads verified; fresh login/cross-account acceptance pending |
| Project groups and recents | Native project metadata joined to desktop memberships | Real local project grouping verified; internal metadata format can change |
| History, streaming, stop, pagination | Independent client | Automated checks and earlier real read/stream smoke; active external-turn reconnection incomplete |
| New chat, rename, archive, search | Implemented | UI/routing tests; destructive real-account changes deliberately not used for QA |
| Model and reasoning selection | Implemented | Native catalog + Usage label sync; shared quota does not imply per-model measurement |
| Image/text attachments, paste, IDE context | Implemented with limits; history thumbnails and keyboard/zoom viewer added | Real historical local-image loading verified; fileId/remote-only restoration and actual image-inference acceptance pending |
| Follow-up queue / steering | Ordered queue, owned active-turn steering and opt-in text recovery | SecretStorage recovery is paused/account-workspace-bound; image/large queues remain in memory |
| Command/file approvals | Explicit turn-scoped native prompts | Protocol tests; real execution approval acceptance pending |
| Additional permissions | Bounded turn-scoped grants | No session-wide or full MCP elicitation parity |
| Account/settings menu and window | Account popup and nine-section settings editor, with runtime config/instructions, usage and management inventories | Reference-style layout; full localization, dictionary, installation and all official controls are not complete |
| Microphone dictation | Codex Audio capture -> WAV -> signed-in ChatGPT transcription -> editable draft | Live synthetic-silence request succeeded; physical microphone/device permission and intelligible speech acceptance pending |
| Usage dashboards | Existing Codex and Antigravity readers | Internal backend/runtime compatibility remains a maintenance requirement |
| Immutable Code Review | Existing before/publish batch workflow | Actual agent-edit end-to-end automatic review still requires acceptance |
| Voice conversation / live transcript | Not implemented | Dictation is not realtime voice |
| Cloud tasks, remote hosts, WSL | Not implemented | Separate host/session/workspace management and acceptance required |
| Advanced mentions, slash commands, plan controls | Slash command completion, workspace file mentions, native Code/Plan and proposed-plan implementation added; advanced symbols/skills/apps completion incomplete | Plain text mentioning `@` is not a completion implementation |
| Plugins/skills/apps and full MCP settings | MCP/hooks/local-plugin inventories in settings; config may be opened | Installation, remote catalog, complete management and elicitation remain required |
| Full Markdown/artifacts/actions | Partial | Safe Markdown and copy supported; richer artifacts and all original message actions are incomplete |

Automated validation: 122/122 tests pass in 0.8.1. Real IDE checks confirmed the popup, filtered keyboard-shortcuts navigation, microphone disclosure/cancel behavior and the General, Configuration, Personalization and Usage settings pages. No physical recording or logout was performed during UI checks.

## Dictation behavior and data handling

The coding extension delegates local microphone commands to the separately installed **Codex Audio** extension (`_codex.microphone.available/start/read/stop/cancel`). Our extension now uses that same companion, independently of `openai.chatgpt`. It is included as an extension-pack companion, not a hard dependency; text chat still works if it is absent, and recording reports that it must be installed/enabled. The companion's current host support includes Windows x64; other hosts must report unavailable rather than pretend to record.

A confirmation explains capture/transmission before starting. Recording is bounded to 60 seconds / 4 MiB, stored only in memory, and sent when stopped (also on the time limit). Cancel discards audio. Transcription uses the fixed `https://chatgpt.com/backend-api/transcribe` route, multipart WAV, no redirects, existing ChatGPT authorization and account routing. A fresh credential check must match the account selected before capture. Transcript text is appended to the draft; it is never automatically submitted as a chat. No separate paid API key is configured, but service entitlement/usage policies still apply; the implementation does not establish an unconditional free-service guarantee.

On 2026-11-29 the real route accepted 100 ms of generated silence and returned an empty transcript. No microphone was opened and no personal audio was transmitted. This confirms route/authentication compatibility for that account at test time; it does not prove physical recording or speech-recognition accuracy. The endpoint and companion command contract are internal and may change.

## Settings ownership (0.7.6)
The reference client mixes client-side preferences, per-machine runtime configuration and account/backend state. It is not one set of Windows-app settings. Our send shortcut, follow-up, review delivery and context-display preferences are stored separately in this extension. Runtime user config, memory flags and the user AGENTS.md are read/written through the selected machine's runtime location, with optimistic version checks/backups; changes in other clients may need a reload. Usage is read from the ChatGPT backend. We do not modify the desktop's private preference store or claim cross-client preference synchronization.

The settings window follows the reference structure. Localization and voice dictionary are visibly unavailable; this avoids presenting controls that claim to change another app without a verified persistence/effect contract. Local plugin results deliberately exclude a remote catalog that exceeded the existing RPC response limit. Native instruction/config writes, memory reset, speed-tier inference and physical recording were not used as live acceptance tests.

## Permission modes (0.7.9)
Full access and legacy config-based Custom are now selectable. Both require a native confirmation of the actual scope; authorizations are in-memory and bound to the workspace and projected policy. Custom is re-read before each start/resume/turn so modified config requires renewed confirmation. Current custom support covers read-only, workspace-write and danger-full-access sandboxes, standard/granular approvals, reviewer, workspace network/write roots/temp exclusions. Named permissions support was added in 0.7.10 below; remaining policy feature parity is not claimed. Live tests did not run an unrestricted task or change user configuration.

## Named Custom permissions (0.7.10)
- Supports default_permissions identifiers, custom definitions and runtime-resolved inheritance; exclusive native permissions vs legacy sandbox fields on both thread and turn. Parent-definition changes invalidate session consent. Old runtimes and invalid native rules fail without fallback.
- Native ephemeral read-only profile accepted without inference; unrestricted execution and full official parity are not claimed.

## Live Custom acceptance (0.7.11, 2026-11-30)
- Reloaded the actual Antigravity IDE window; Extensions showed 0.7.10 loaded. Native confirmation requests were not acted on by automation. End-to-end UI mode selection remains a user-assisted acceptance step.
- A real Custom-service/config-read test found that nullable optional fields in runtime profile definitions became empty strings in JSON-to-TOML overrides, rejecting thread/start. Fixed by omitting null object fields while preserving false/empty arrays; invalid null array entries fail closed.
- After the fix, an isolated process selected studio_acceptance_readonly via process-only config overrides; config/read returned it, thread/start reported that profile and readOnly sandbox, and turn/start used the same permissions without sandboxPolicy. A real model returned CUSTOM_PROFILE_OK and completed with zero command/file/MCP items. This consumed one short inference. No global config was modified.
- The smoke used an ephemeral thread, skipped thread/name/set (unsupported for ephemeral threads), and supplied a test scope-confirmation callback. Therefore it proves native profile execution through the service, not native UI confirmation or title persistence. Full-access execution and all official parity are not claimed.
- Built, installed and reloaded the fix; the actual IDE Extensions list showed 0.7.11. No native security confirmation was accepted by automation.

## Transcript comparison (0.7.12, 2026-11-30)
- Evidence boundary: the two user-supplied screenshots of the same chat, plus the native schema for Turn/MessagePhase and our own source. This task did not perform a new shipped-artifact REA audit or copy original code/assets.
- Observed mismatches: progress narration rendered as full replies, visible browser-complete transport line, per-message Copy labels, different font/spacing and absent changed-file summary cards.
- Fixed projection loss: history and live items preserve turn ID/status/duration, assistant phase and bounded structured file diffs. Renderer folds commentary/tools together, retains final/partial/unknown answers, removes only standalone transport lines outside fences, and shows read-only file summaries/diffs. Safe Markdown tables added. User bubble width, transcript sans-serif typography/spacing, muted work summary and bottom ownership notice adapted from the reference.
- No fabricated durations or file edits, no Undo control, no forced takeover. Native title-bar placement from earlier user requests remains. External-client history is still a read-time snapshot; live reconnection and exact cross-DPI pixel parity remain gaps.
- Validation: 106 tests pass, including grouped turns/final answers, marker filtering versus code examples, table safety, real diff-header line counts, disclosure/streaming node preservation and live turn metadata. Automated DOM checks are not native IDE visual acceptance. Review batch transcript-0712-20261130; source Graphify scope is maintained extension code/tools only.
- Also normalizes the exact desktop image-request envelope so temporary attachment paths do not fill user bubbles; ordinary user-authored headings are preserved.
- Read-only inspection of three recent turns in the matching current-project chat confirmed actual commentary/final_answer phases, structured file-change items and completed-turn durations; no message content, file paths or account identifiers were printed or persisted. Externally active incomplete turns keep only the latest progress update outside the work disclosure.
- Installed the final r3 VSIX and reloaded IDE. Matching-view native screenshot acceptance is pending: the active visible pane after reload was the IDE built-in Agent, not our transcript. Automated DOM assertions and source measurements are not pixel comparison evidence.

## Image-history restoration (0.7.13, 2026-12-02)
- Read-only native schema inspection and metadata-only inspection of four recent turns in the matching project chat found two localImage inputs. Previous visibleItem projection discarded their source and rendered a text marker.
- Added host-bound current-thread/item/index image loading, lazy thumbnails and a keyboard-accessible full viewer. Shared MIME/signature validation with new attachments. Normal snapshots contain descriptors, not paths/encoded sources. Files are read only on demand with 5 MB limits; webviews never choose paths or fetch remote images. Gallery encoded cache bounded to 32 MiB. Missing originals remain explicit failures and can be retried.
- Live loader accepted both referenced historical PNG files (encoded lengths 176658 and 164782) and normal snapshots contained no image sources. No image contents, private paths or account identifiers were printed or persisted; no model inference was performed.
- Added typed unavailable states for fileId/remote-only images. Those sources, cloud/WSL/remote hosts, realtime voice, full plugin/MCP installation/elicitation, advanced mentions/slash/plan controls, cross-client active-turn reconnection, persistent queues and full message/artifact actions remain incomplete. Local history-image success is not complete official-extension parity.
- Refresh History also rereads an open idle chat. UI/unit tests cover stale cross-chat replies, gallery navigation/zoom/close, error placeholders, bounded files and snapshot privacy. Native UI image-gallery visual acceptance and physical-microphone/image-inference acceptance remain pending.
- Review batch history-images-0713-20261202. Graphify scope: maintained extension source/tools; native schema and sanitized read-only loader probes are separate evidence, not a new REA audit.

## Core replacement workflow (0.8.0, 2026-12-02)
- Native schema inspection: CollaborationMode/ModeKind/Settings, ThreadCompactStartParams and McpServerElicitationRequestParams/Response. Source Graphify scope remains maintained extension code/tools. No new shipped-artifact REA claim.
- Real runtime advertised plan/default. Two tiny ephemeral read-only Plan turns completed without command/file/MCP tools; the second check explicitly verified a non-empty native plan item. The first diagnostic looked only for an agentMessage marker (absent), exposing why plan output needed a separate visible card. Ephemeral title persistence was skipped; no global config changed. These checks consumed two short inferences and do not validate unrestricted execution or the UI Implement plan action.
- Added typed Code/Plan selection, explicit collaborationMode overrides on turns (including default to clear previous Plan), native compact requests, seven discoverable slash commands, workspace-only @ file attachment completion and native proposed-plan cards with user-triggered implementation. Suggestions never invoke inference or read file contents.
- Added common MCP scalar form collection with validation/recipient/final confirmation and before/after ownership checks. Unknown/credential/URL/device/nested requests remain cancelled; standalone startup elicitation and complete MCP management remain gaps.
- Added workspace/account-bound SecretStorage recovery of bounded text queues. Restored queues are paused and never automatically sent. Image/large queues remain in memory; recovery relies on account email/native storage and is not an exactly-once guarantee.
- Tests cover mode clearing without sandbox escalation, foreign/stopped MCP rejection, workspace context boundaries, primitive forms, opt-in recovery and composer keyboard selection/proposed-plan visibility. Native UI forms, OS SecretStorage persistence, full slash/mention interaction and Implement plan execution remain pending acceptance.
- Complete official parity remains incomplete; keep the fallback installed until the required workflows pass. The implementation does not depend on its executable, UI, commands or extension manifest.
- Current acceptance target: Windows local, chosen by the user. Native Code smoke with a denied approval left the disposable file unchanged; a second smoke allowed only the exact fixture file-change path and successfully changed +1 to +2. A separate host Node assertion passed. This verifies real editing via our native service without the official coding extension; the model did not run the host assertion and these checks do not validate the native approval UI or Auto Review editor opening.
- Real IDE UI inspection was attempted at the user's request. The Windows helper reported the selected IDE window minimized; invoking the existing app and refreshing/retrying still reported minimized. No slash/mention/Code-Plan UI interactions are marked passed. User restoration of the window is pending. A separate mocked webview-host test verified slash routing without inference; it is not native UI evidence.

## Layout and writer admission (0.8.1, 2026-12-02)
- User screenshots establish separate thumbnail strip/request bubble, compact square thumbnails, reduced transcript side padding, workspace-relative file rows and a bottom ownership warning. Applied these, plus date boundaries, a vector file icon and reduced reserved Copy spacing. No Undo or write controls were added to recorded diffs.
- Metadata-only runtime reads can return notLoaded while another process holds the writer. The native [TUI writer-error recognition](https://github.com/openai/codex/blob/main/codex-rs/tui/src/app_server_session.rs) and [writer lock implementation](https://github.com/openai/codex/blob/main/codex-rs/rollout/src/writer_lock.rs) identify `already has an active writer` as the admission conflict. Our RPC classifier now recognizes that exact native case.
- IDE open/retry uses a temporary native read-only resume admission check, closing its client afterward. Own loaded writers are tracked; unknown failures are distinguished from verified foreign locks and fail closed. It does not force takeover, start inference, manipulate lock files or pretend mere app presence proves ownership. This is an admission probe, not a passive read-only global owner query.
- Live current-chat probe: metadata status notLoaded, writer status external, zero turns sent. Browser-rendered fixture with production HTML/CSS/JS at 923x1310 confirmed 80x80 thumbnails outside the text bubble, transparent outer request row, relative paths and hidden/disabled composition with a visible ownership warning. Fixture data and solid-color images were synthetic; this is not native IDE screenshot acceptance or a pixel score.
- Windows helper again reported the actual IDE window minimized, so native UI interaction was not verified. No repeated user permission request or claim of native visual success. Completed turns under an idle foreign lock now keep Worked duration instead of Working.
- Validation: 122 tests pass, including native writer-error classification, temporary-client closure, external/unknown/own writer cases, image placement structure, relative paths and completed-vs-running labels. Source Graphify scope is maintained source/tools. Review batches layout-lock-081-20261202 and lock-probe-081-20261202.
- Native IDE follow-up (2026-12-02): selected the already open Antigravity IDE window and reloaded it without launching another instance. Loaded resource URI confirmed 0.8.1. Real chat accessibility and screenshot showed the separate compact thumbnail above its text bubble, workspace-relative file rows, vector file icon, preserved Worked durations, and the bottom This is open in another app warning with the composer absent. Retry interaction did not complete because Windows reported another foreground window at the stale target coordinates; no Retry pass claimed. No chat message or model turn was sent. Slash/mention/Code-Plan interaction and pixel-perfect parity remain pending.
# Reference re-audit — 2026-12-03 (0.8.4 work)

Requested target: all behavior/UI/animations of `openai.chatgpt` 26.1120.50957, retaining our project grouping and native top toolbar. Windows local acceptance remains the selected environment. Status: **in progress, not complete parity**.

## Evidence recovered in this pass

- Installed directory identity from REA: SHA-256 `4495ba46bebecf96033fbddfd1d1d34ded2e6d49f2662716d7de13daa93c4571`. Full artifact inventory is not full source or runtime coverage. The previous pre-compaction invocation had no retained result available; it is not counted as completed analysis.
- REA parent `ev_bbc68c3ce2c1d9d6b6904db2daa5ac078007234697a4e54b4efb1e8dd539e761`: selected `working-status-36b489cbdfc0.js` and `compact-working-preview-291df00282fa.js`. These include **floating composer** behavior; they must not automatically be treated as IDE behavior. Complete retained bundle is local/ignored at `diagnostics/rea-reference-20261203.json`.
- A larger follow-up exhausted retained-representation capacity and could not retain/deliver its result. Saved the first investigation, reset using the supported REA operation, then narrowed the source set. No new engine or global configuration was installed/changed.
- REA parent `ev_631a7abbc31e60ee8fdf98001d774e06af2e28e7d4d6e28f0d3328088b8a2fba`: selected `webview/index.html`, `worked-for-item-content-b4553de6eb68.js`, `local-conversation-turn-efad08593af4.js`. Bundle: `diagnostics/rea-turns-20261203.json` (ignored). Unselected sources, dynamic aliases and graph-budget omissions remain unknown. All code was parsed inertly; no reference bootstrap executed.
- Ordinary bounded artifact reads additionally inspected manifest commands/settings, loading-shimmer CSS, the turn's import/call of the worked-for component and tool disclosure code. These are static observations, not live captures.

## Confirmed decisions and current changes

| Reference observation | Implementation / acceptance |
| --- | --- |
| `webview/index.html` startup centers a logo silhouette and moves a 112-degree highlight over 2.2s, cubic-bezier(.4,0,.2,1); reduced motion disables animation | Replaced our invented blue bars with existing project logo asset and measured sweep. No substantial reference bundle copied. Geometry uses the existing asset, so exact silhouette equality remains unverified. |
| Shared loading CSS uses a 2s, 48-step text shimmer, background positions -100% to 250%, 50% highlight width | Replaced three-dot indicator with a stable text-only label; disabled during waiting/stopping, reduced motion and forced colors. Exact IDE phase placement still requires side-by-side runtime inspection. |
| Local turn imports worked-for component; labels distinguish Working, elapsed Working for, Worked for, You stopped / You stopped after | Native start time drives elapsed label. One-second updates only while owned work is active and view visible. Recorded interrupted turns preserve the stop label. |
| Reference manifest includes queue/steer/**interrupt**, three Enter behaviors, review delivery, locale and TODO CodeLens | Our existing two follow-up modes and Enter behavior are not complete parity. TODO CodeLens conflicts with preserved project review policy and remains excluded pending explicit scope change. |
| Disclosure component animates measured height/opacity and handles running expansion | Our native details expansion remains different; no false animation match claimed. |

## Remaining functional acceptance matrix

| Area | Existing implementation | Remaining difference/check |
| --- | --- | --- |
| Login/startup | independent runtime login, account state, failure exit, centered loader | Fresh account/browser acceptance and timed reference capture |
| Transcript | project groups, history, local images/gallery, Markdown, activity and file cards | Animated disclosure, streaming text transition, all rich artifacts/actions, cross-client active reconnection |
| Composer | attachments, model/effort, permissions, Code/Plan, slash and workspace mentions | Full mention/command catalog, interrupt follow-up, multiline-specific Enter, complete menu parity |
| Approval | native prompts, auto-review, full/custom/named profiles | Inline prompt presentation and full session permission semantics |
| Voice | dictation adapter | Physical microphone and realtime voice acceptance |
| Settings | own settings, runtime configuration and management projections | Full Plugins/MCP/Apps installation and every original preference |
| Execution | local Windows runtime, streaming/stop, queued follow-ups and basic recovery | Remote/WSL/cloud environment; user previously deferred these tests |
| Review | immutable before/after snapshots and read-only views | Complete live edit-to-auto-review acceptance; Undo/apply controls intentionally absent under current project rules |

Keep the official fallback installed. Passing unit tests does not satisfy this matrix. Next action is install the coherent motion update, test in the user's existing IDE, then compare remaining states against the same reference version; do not relabel this audit as exhaustive semantic analysis.
## Screenshot comparison — 2026-12-11

User supplied matching-chat screenshots confirm unresolved transcript differences. Interactive question replies were displayed as raw transport JSON; 0.8.5 normalizes only validated complete envelopes to readable question/answer text. Reference exposes expandable chronological activity; our completed commentary is folded and native details has no measured collapse animation. The reference screenshot also shows a usage-limit error that our loaded history does not currently preserve as a dedicated turn error. Sending/streaming/thinking timing has not been recorded under matched input and scale. None of those states is accepted as identical. Full audit remains open; keep fallback installed.
## Expanded work follow-up — 2026-12-11

Supplied four screenshots establish different watermark stroke/size, oversized native focus outline and excess per-tool cards. Version 0.8.6 groups contiguous recorded tool rows between narration blocks, retains drill-down and disclosure nodes, removes outer cards and commentary rail, and uses inline Worked focus. Mark geometry remains approximate. The former reference installation was removed; currently discovered installed versions are 26.1201.41126 and 26.1209.21055. Reusing the old REA identity as a claim about these packages would be invalid. This screenshot-led iteration is not an all-feature or animation audit. Remaining matrix still applies.
## Composer and failures — 2026-12-11 (0.8.7)

New reference identity/version: installed 26.1209.21055. Scoped REA parent ev_95b71984ef35832e25f32aa557b1579b5512176402fb13e946804e0adfdbba11 selected package.json, leaving 9756 inventoried files outside source analysis. The manifest and ordinary direct read establish Enter modes and opposite-follow-up shortcut, not all animation behavior. Added matching three-mode Enter behavior and corrected Ctrl/Cmd+Shift+Enter. Live/history failed turn messages now remain visible as bounded inert alerts. Added progressive native details transitions; duration is approximate. Queue interrupt mode, sending/streaming animation equality, full feature matrix and exact logo geometry remain unresolved. No absence of a CSS string in a bounded search is treated as absence of the feature.
## Send/stream and Interrupt — 2026-12-11 (0.8.8)

The current artifact has its application chunks in webview/assets/async. Earlier searches of only direct asset children were incomplete. Ordinary bounded reads found explicit pending-user-message admission state and current worked-time/Enter components; scoped REA parent ev_d78556aa1732b9212d3a39ed9fd43507724fffe3f255bd434389b39f60ec549e retains the selected worked-time and composer chunks. Unselected files, alias uncertainty and node/unknown limits remain. These observations do not establish original sending or streaming timing.

Implemented immediate pending prompt with acceptance reconciliation, stable streaming Markdown blocks, reduced-motion-aware entrance/suffix fade (timings approximate), and the manifest-advertised Interrupt follow-up capability with owned-completion gating. Automated checks exercise confirmation/errors, preserved blocks, completed animation state and interrupt/manual-stop/failure races. Exact branding vector, phase-by-phase measured animations, full Plugins/MCP/Apps, realtime voice, remote/cloud/WSL, advanced message/artifact actions and fresh login acceptance remain open. Do not describe this as a full replacement.
## Chat management — 2026-12-11 (0.8.9)

Independent native schema generation verified thread/fork with lastTurnId, read-only sandbox, excludeTurns; archived thread/list and thread/unarchive. Ordinary artifact reads of current chunks 116553.7f820a26eb.js and 199201.c0d84b4271.js identify Branch chat and Branch in new chat labels. Added workspace-scoped settled-turn branches and a current-account archived listing/restore dialog. Original menu placement/layout and all archived-history behavior are not accepted as identical. The full matrix above is historical: Interrupt, multiline Enter, failed-turn alerts and basic branch/restore now exist, while exact motion, full management workflows, voice, remote/cloud, richer message/artifact actions and localization remain open.
