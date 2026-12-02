# Codex replacement acceptance — 0.8.0 preview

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

Automated validation: 118/118 tests pass in 0.8.0. Real IDE checks confirmed the popup, filtered keyboard-shortcuts navigation, microphone disclosure/cancel behavior and the General, Configuration, Personalization and Usage settings pages. No physical recording or logout was performed during UI checks.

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
