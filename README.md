


# Manus

An experimental, Manus-inspired desktop agent built with Tauri, Rust and React. Its default TypeScript agent reads a task, selects a tool, inspects the result and continues until it can answer.

The workspace includes chat, task history, settings and a visual workflow editor. The [default agent catalog](GUIDE.md#default-agent-tools) has 22 scoped tools: 16 bounded local utilities, three selected read-only workspace operations, desktop creation of a new text file, a task-scoped attachment read, and a selected memory-note read. Each has its own selection and permission rules. General code/shell execution, arbitrary disk access, web search, and desktop input are not default agent tools. A visible control or retained source implementation is not proof of a working native integration.

**Safety and limits:** run unfamiliar workflows only in a disposable workspace without sensitive data. Native commands run with the current OS user's permissions. The UI approval dialog is not an OS sandbox. The tool audit log is in memory, not an immutable record. Manual selected-window snapshots and on-device English OCR are available on supported Windows 11 24H2+ installations (this is the native capture requirement, not the installer minimum). See [Window Preview](docs/window-preview.md). Agent vision, automatic/global clicking and whole-display fallback are unavailable; the retained Enigo code is not an exposed native command. Automatic application updates are not configured.

For independent text checks, see [Task-sized review teams](docs/review-teams.md): direct tasks use no helper, review tasks use one, and comparisons can use two. Helpers are sequential text reviewers using the primary model, not independent tool-using agents.

## Tech Stack

| Component | Technology |
|---|---|
| Application Framework | Tauri 2.12.6 (Rust, pinned) |
| UI Framework | React 19, TypeScript, Vite |
| Styling | Tailwind CSS v4, Lucide Icons |
| Animations | motion (Framer Motion) |
| State Management & default local app-profile records | Zustand and WebView local storage |
| Retained database / vector scaffolding | SQLite, better-sqlite3, LanceDB (not the normal agent's persistence or semantic recall) |
| E2E Testing | Playwright |
| Unit Testing | Vitest |

## Windows quick start

Use **Node.js 24 with npm**. To run the native app, also install stable **Rust for the MSVC toolchain**, **Visual Studio C++ Build Tools** with the Desktop development with C++ workload (including the Windows SDK), and **Microsoft Edge WebView2 Runtime**. See the [Tauri 2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows). The browser preview needs only Node and npm.

From the repository root in PowerShell:

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run tauri -- --version
```

The second command should print `tauri-cli 2.12.6` using the copy pinned in [package.json](package.json). No global Tauri CLI or pnpm is required. The install deliberately skips dependency lifecycle scripts. This supports the Vite frontend and the Tauri CLI; it does not build optional Node-native integrations such as `better-sqlite3` and `keytar`. Use a normal user shell, not Administrator.

| What you want | Command | What it verifies |
|---|---|---|
| Browser preview | `npm.cmd run dev` | Opens a Vite server at http://127.0.0.1:1420. Open that URL in a browser. The preview is **not** a Windows desktop test. |
| Desktop development | `npm.cmd run tauri:dev` | Starts Vite and compiles the native app; when successful it opens a separate desktop window. |
| Frontend build | `npm.cmd run build` | Generates web assets in `dist/`. Does not build a Windows binary. |
| Native release build (without installer) | `npm.cmd run tauri:build -- --no-bundle -- --locked` | Builds the frontend and native executable, using the committed Cargo lockfile. Does not launch the app or test desktop input. |

Cargo writes to `src-tauri/target/` by default. If you deliberately use a different build folder, set `CARGO_TARGET_DIR` in your own environment. Do not commit a machine-specific path. No provider key is needed to build or inspect the workspace.

To verify compilation on a clean Windows runner, a maintainer can open **Actions → Windows native build check → Run workflow** and choose the revision. The manual job has read-only repository permissions. It does not publish, create an installer, call a model, launch the app, or test interaction on a physical PC.

To use a model without an API key, see [Local Ollama setup and Windows troubleshooting](docs/local-ollama.md).

Follow-ups can include up to four recent completed chat turns from the same session when exactly one runnable model candidate has the same configured provider, model and endpoint as those turns. This works after reload for conversations made by this version. Prior tool runs, tool results, other sessions, and older untagged transcripts are not included. History is omitted when that recipient changes or several runnable provider candidates remain. Selecting Ollama as primary uses only its configured loopback recipient, regardless of cloud fallback settings. The `/text` mode still runs no tools.

## Attach text to a task

Use the paperclip to attach up to four supported UTF-8 text files, each up to 4 KiB. For example, attach a `.txt` or `.md` note, then ask Manus to read it. The first prompt includes file names, not their contents. Attachment reads require the configured loopback Ollama recipient. Before any file bytes are read or sent, **Allow once** identifies the file, model, and endpoint. The loopback service may forward requests; Manus does not independently verify where inference runs. Approve only if you trust that recipient with the text. Approved text may appear in the transcript. Binary and dot-prefixed files aren't supported. Text-only mode never reads attachments.

Unsubmitted attachments are cleared on session switch. Submitted files are scoped to that task only. Revoke them in the composer, replace a file by picking the same name again, or cancel the task. Pause, completion, and reload also end its file access; reattach the file to a new task if needed.

## Create a new workspace text file on desktop

In the desktop app, choose **Choose output folder** in the composer and select a local folder in the system picker. Ask Manus to create a new `.txt` file. The in-app approval displays the exact path and complete text, and the operating-system confirmation must also be accepted. Keep the Manus window in front when opening either system dialog. Creation is exclusive: an existing file, subdirectory or symlink cannot be overwritten. Only simple names and up to 4 KiB of UTF-8 text are accepted. No native file deletion, arbitrary path writes, or folder reuse across sessions is granted. If a write fails after a new file is allocated, the app reports the failure rather than deleting or claiming it succeeded.

Folder names must have a Unicode path without control or directional formatting characters, so the destination shown in both confirmations is not shortened or escaped. **Disconnect output folder** or reloading the app clears the selection. Stop cancels the run, but if the system confirmation is already open, dismiss it with **No** or close it. A late **Yes** cannot write after the run or folder access is revoked; Stop does not undo a file already created. Text-only mode does not offer this tool. Browser mode remains read-only because its folder API does not provide the same exclusive creation guarantee.

## Local text workflows

Open **Workflows**. The sample counts words. For a richer workflow, draw a chain or fork from **Text input**, using **Normalize whitespace** and/or **Create slug** in each branch; reconnect two text branches using **Join text**, or use **Word count** to terminate a branch. For example, `Text input → Normalize whitespace → Create slug` turns a pasted heading into a URL-friendly slug. For list cleanup, `Text input → Trim nonblank lines → Remove duplicate lines` trims each line, discards blank lines and preserves the first exact occurrence of each remaining line. These two steps normalize CRLF and CR to LF; deduplication itself is exact and case-sensitive, and preserves spaces and one occurrence of any blank line unless trimmed first. **Keep matching lines** uses a configured nonempty literal of up to 128 characters, with case and whitespace significant. It keeps matching lines in their original order (no regex or scripts). Configure the literal in the editor and review the exact value at that step’s one-time approval; an empty literal blocks execution. **If text contains** supports one case-sensitive literal condition per workflow: connect its Match and Otherwise outputs to distinct steps. The condition tests the entire current text after its own one-time approval, then only the selected path receives the text; unselected descendants do not request permission or run. Conditional workflows cannot contain Join text or a second condition; ordinary independent forks may still run. **Repeat text (fixed count)** is a bounded text transform using the former Loop diagram type: choose 2–4 total exact copies, separated by one LF. The original is copy 1; each additional copy is a distinct local operation requiring fresh one-time approval. Old Loop drafts without a copy count remain editable but blocked. This is not a programmable loop, graph cycle, parallel execution, or subworkflow.

**Review text (checkpoint)** displays the exact current local text for fresh one-time approval, then passes the same text through unchanged. **Split first line** separates text at its first CRLF, CR or LF delimiter, removing only that delimiter. Connect First line and Rest to distinct visible steps; use separate text-producing steps before joining the two branches. At most one Split step is supported, and it cannot be combined with If text contains or a named Sub-Workflow in the same diagram. Both steps remain part of the shared local-operation budget.

**Run Now** starts the workflow. Use **Stop Run** in the editor, or **Stop workflow** in an open approval prompt, to cancel. Editing and closing the editor are disabled while the run is active; wait for it to finish or stop it first. Editing the diagram clears previous outputs even if you later undo the edit. Each step requires its own one-time approval; denying or stopping any step discards all outputs, including previously computed branches. The editor accepts up to six planned operations after the input, counting each additional repeat copy separately and both conditional alternatives conservatively. A repeat checks its entire configured output against the 8,192-character limit before offering any append for approval. An ordinary text-producing step can feed several branches; condition and Split outputs follow their separate port rules. Ordinary receiving steps must have exactly one parent. **Join text** explicitly accepts two distinct text-producing parents, one connected to First and one to Second. Both must complete before its own approval. The join keeps First then one newline then Second, with an 8,192-character limit on the combined result. Ready steps execute sequentially in stable node-ID order, independent of layout or edge insertion order. Cycles, implicit merges, and additional join ports are not supported. A completed fork shows each terminal branch result separately. These tools run locally and do not call a model, shell, or external service. The **Remove steps or connections** control in Manual workflow lets you choose an existing step (including all its incident arrows) or an exact named connection without using the canvas. Each explicit removal is one undoable diagram edit, not a Save or Run; changing the diagram clears any old removal choice. **Save** stores the diagram, configured filter/condition literals and named text snapshots on this device only, not the submitted text or result. Saved drafts and imports both use the same bounded version-1 validation (or marked version 2 for a named Sub-Workflow snapshot) (256 KiB, up to 64 nodes/128 connections). An unreadable saved draft is never automatically overwritten or run: the sample opens instead, and explicit Save or confirmed Clear unreadable draft resolves it. Recovery refuses to remove or replace a newer valid saved draft or a recognizable different diagram version. A bounded JSON draft with a different integer version stays untouched and cannot be saved over or cleared by this app; use a compatible app, or export the open edits and explicitly reload after a compatible version is available. Clearing unreadable v1 storage preserves edits to the open diagram. Every Save compares the observed saved diagram with the currently stored canonical diagram before writing. If another tab changed or cleared it, keep or export your unsaved diagram, or confirm Reload saved diagram. Reload clears prior run text, outputs and undo history only when the latest diagram can be restored; unreadable storage leaves your current edits in place for explicit recovery. This is an optimistic change check, not an atomic cross-window transaction. Parallel remains diagram-only; arbitrary loops, schedules, and webhooks do not execute. **Sub-Workflow** is a manual named composite text step: add it to the diagram, select a saved linear text preset in Workflow presets, choose the Sub-Workflow node and Apply named snapshot. The node retains its own exact input-to-output snapshot; later preset edits do not change it. The Manual workflow panel lists every planned child operation, including repeat appends, before Run Now. The parent may use the final text as it would any ordinary text-producing step. Each existing local operation requires fresh consent and counts toward the shared six-operation limit; Deny or Stop discards the whole result. No nesting, internal branching, Word count inside the child, dynamic links, background runs, shell, model or network tools are supported. An unconfigured Sub-Workflow cannot run.

**Step Library** supports both dragging a step and its keyboard-accessible Add button. **Connect steps** offers source and destination selections plus explicit Match/Otherwise condition outputs, First line/Rest split outputs, or First/Second Join inputs. The form rejects invalid handles, duplicated parents, occupied inputs and cycles; editing connections never starts a run. Undo and Save work the same way as with dragged connections.

**Transfer diagram** lets you export the open diagram as version 1 JSON (marked version 2 when a named Sub-Workflow snapshot is present), either by selecting the text or requesting a file download, and import JSON from a selected local UTF-8 file or pasted text. Only the diagram, labels, configured filter/condition literals, and named Sub-Workflow snapshots are exchanged; review them before sharing and do not store secrets in them. Imports are bounded to 256 KiB, 64 nodes and 128 connections; they replace the open diagram as one undoable edit, clear previous run text and results, and never save or run automatically. Review the diagram, then explicitly Save or Run Now; unsupported diagram-only nodes remain blocked.

**Workflow presets** in the Manual workflow panel saves up to eight named inert copies of the open diagram (512 KiB total). Each copy uses the same strict bounded diagram format (ordinary version 1 or marked Sub-Workflow version 2), including configured literals, fixed repeat counts and named snapshots; no run text, outputs, approvals, tasks or schedule data are saved. Do not put secrets into diagrams. Duplicate names are rejected; removing a preset affects only that copy. Explicitly loading a selected preset replaces the open diagram as one undoable edit, clears run text/results, and does not save the current draft or run anything. Save and Run Now remain separate, and every actual operation still requires fresh approval. Each local metadata action checks the currently stored library, refuses stale or unreadable/other-version data, and offers a local read-only reload. The preset library itself remains inert; execution occurs only through the explicit manual editor. **Insert preset steps** copies a valid single linear preset (including an optional terminal Word count) into visible nodes and connections after a selected ordinary text output in the open diagram. It creates a detached, undoable snapshot; later preset changes do not affect it. The combined diagram must pass the unchanged six-operation manual DAG preflight before insertion, and incompatible forked, conditional, joined, nested, or diagram-only source presets remain limited to Load. Inserting clears run text/results and never saves, starts, or approves anything; every copied step is still individually approved during an explicit Run Now.

## Project checks

From the root, run `npm.cmd run lint` for TypeScript and `npm.cmd exec -- vitest run` for the unit suite. Browser tests and unit tests are useful but do not verify a physical Windows launch or OS-level permissions. See [GUIDE.md](GUIDE.md#setup--installation) for setup and troubleshooting.

## License

MIT License. See LICENSE for details.


For speech-to-text, see [local-first voice dictation and optional FreeAPI transcription](docs/local-voice.md).
