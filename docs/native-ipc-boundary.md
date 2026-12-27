# Desktop native command boundary

The Rust `invoke_handler` is the actual application-command boundary. The
renderer-side agent registry, approval UI and BackendAdapter checks are useful
defense in depth, not a replacement for native scope and consent. There are 16
reviewed application commands. Native implementations retained in source do not
become executable app IPC simply by existing.

| Commands | Current intended consumer |
| --- | --- |
| `capture_native_window_preview`, `native_window_preview_state` | Window Preview, exact app-owned picker and one selected local still on supported Windows; see [window-preview.md](window-preview.md). The native commands themselves perform no model/browser forwarding or desktop input; the optional separately confirmed external analysis uses renderer-only fetch. |
| `workspace_pick_output`, `workspace_revoke_output`, `workspace_create_new_text` | Selected output folder with active session/run, consent and native confirmation, no overwrite. |
| `agent_start`, `agent_abort`, `is_agent_running`, `emit_agent_event` | App agent lifecycle and run/session-scoped event delivery. |
| `vault_set`, `vault_has`, `vault_get`, `vault_delete` | Supported provider credentials through existing local-page and provider guards. |
| `get_system_memory`, `get_app_version` | App resource meter and version sentinel only. |
| `open_external_url` | Explicit, bounded credential-free HTTP(S) address from the focused packaged main window; forwarded to the default system browser only. Arbitrary embedded remote browsing is removed. See [local-browser-references.md](local-browser-references.md). |

Retired from the native command table and command annotations: global Enigo
mouse/keyboard commands, legacy whole-screen placeholders, arbitrary path I/O
(including ZIP, copying, deletion, renaming, metadata and hashes), raw SQL and
caller-chosen database files, environment and process inventory/control, native
HTTP downloads and redirect/shortening, and unused native duplicate utilities.
The default agent's bounded text utilities, selected browser file handles,
attachments, local Ollama, manual text workflow, selected-window OCR and native
new-file workflow do not use those retired command names. Existing renderer DB
repository/session lifecycle and Rust internal database source are retained.
Those legacy native functions are not yet suitable for an agent-facing or
user-facing OS tool: any future implementation needs a new scope and consent
boundary. Raw shell/terminal calls were already absent from the Rust handlers.

## Evidence and remaining work

`tests/unit/native-ipc-surface.test.ts` verifies the exact Rust handler list,
the renderer list, and retirement of legacy command wrappers. The focused
adapter regression proves that blocked names cause no bridge call; it is not a
native runtime test. The disposable hosted Linux installed-app workspace check
also requests retirement errors from the real WebView bridge with *empty*
arguments only, for a fixed list of previously required-argument commands.
No raw operation receives usable arguments. Exact unknown-command or explicit command-specific ACL rejection is required;
the hosted check counts each separately and must observe actual app ACL denial.
It also requires the two unused core event-emission commands to fail by ACL
without receiving an event name or a payload, and both harmless version
queries to continue working. No environment, whole-screen capture or other
no-argument legacy command is probed.

The dependency/security candidate declares the exact Tauri 2.12.6, build 2.7.5,
JavaScript API 2.12.5 and CLI 2.12.6 versions. Their resolved lockfiles and all
native package and installed-runtime gates must match the candidate before
release. It deliberately retains RFD 0.15.4 with GTK3 (Tauri 2.12.6 still uses
GTK Rust bindings 0.18) to avoid changing the working native-consent behavior.
A later Tauri 2.13 update needs separate GTK/RFD compatibility review.

The explicit app permission manifest declares the exact 16 names above, and
the capability identifies only the local `main` WebView, without remote
permissions. It grants only the three current core consumers: application
version and event listen/unlisten; event emission is no longer granted to the
renderer. Native run-scoped event emission remains in Rust. The [Tauri 2.11.1 release notes](https://v2.tauri.app/release/tauri/v2.11.1/)
describe fixes to remote-origin IPC checks without an app manifest and Windows /
Android internal-origin classification. The later
[GHSA-w28w-mhc8-qvjv advisory](https://github.com/tauri-apps/tauri/security/advisories/GHSA-w28w-mhc8-qvjv)
requires Tauri 2.11.6 or newer for the channel-response ownership fix. The 2.12.6 candidate is above both fixed-version floors; the regression
suite and actual lock verification are still required before declaring a
release safe. See
[Tauri capability guidance](https://v2.tauri.app/security/capabilities/)
for defined application-command permissions and the embedded-frame limitation.
The legacy removal alone does not claim to fix Tauri itself, eliminate all
renderer injection risk, or sandbox the OS. Do not run untrusted tasks with
secrets or unrestricted desktop access. The explicit manifest and local-only
capability changes require all native package and real model/workspace/
credential/window-preview gates to pass again. This source change alone does
not prove an installed native binary has been tested.
