# Architecture Overview

## Current implementation

Manus's working default is a Tauri desktop application (pinned Rust Tauri 2.12.6) with a React/TypeScript frontend in the operating system WebView. The default agent loop runs in that WebView; it does not require a spawned Node agent-server or Node-native database integrations.

- [Workspace composer and queue](../src/components/layout/WorkspaceCanvas.tsx) submit a scoped run to [useAgentRunner](../src/hooks/useAgentRunner.ts). The primary agent executes a bounded ReAct loop against the selected model adapter, or runs the explicit text-only path. The [default tool registry](../src/tools/registry.ts) exposes 27 bounded tools, including separately reviewed selected text workflow, local MCP, text-document and data-only recipe tasks, not arbitrary OS access. [Task-sized review teams](review-teams.md) optionally use one or two sequential independent text reviewers and a synthesis pass, not independent tool-executing workers.
- Run/session events, local transcript/drafts/queue/settings and explicit notes use app-profile state and local storage. Scoped follow-up context is bounded. [Audit metadata](../src/agent-core/security/audit.ts) is sanitized, limited and run-local. Optional SQL/vector providers, schemas and older repositories remain in the source, but automatic semantic recall, immutable audit storage and comprehensive native SQL persistence are not established by the normal path.
- [The native command boundary](native-ipc-boundary.md) explicitly exposes 16 reviewed application commands to the local main WebView: run lifecycle, supported OS keychain, selected new-text-file output, supported Windows one-window preview/state, version/memory and explicit external URL opener. It does not expose arbitrary paths, shell, input injection or raw SQL. An in-app approval is not an OS sandbox.
- [Local Ollama](local-ollama.md) requires a separately running configured loopback service. Availability and model-tag checks are not proof of underlying inference locality. Cloud adapters and supported [native credential storage](credential-storage.md) exist; saving a configuration does not establish live provider availability.
- Manual text workflows, [local MCP discovery/calls](local-mcp.md), [plugin manifest inventory](local-plugin-inventory.md), [local data-only recipes and selected document tasks](integrations/selected-tools.md), [manual browser references](local-browser-references.md), [window preview/OCR](window-preview.md) and [voice dictation](local-voice.md) have their own bounded UI flows; they do not imply autonomous agent tools or background execution. Windows selected-window capture is read-only; no agent-driven desktop input or vision is exposed. macOS/Linux native window capture has no separate backend.
- Feature flags are implemented by [FeatureFlagService](../src/features/FeatureFlagService.ts); the former features.json is deprecated. The optional remote flag URL is configuration-dependent and is not evidence of a deployed or verified enterprise integration.

```
WebView: React → local queue / scoped TypeScript runner
                       ├→ selected model adapter
                       ├→ bounded registry / explicit approvals
                       └→ local transcript, events and manual views
                         ↕ restricted native IPC
Rust: run gate / keychain / selected new text / selected Windows still
      app version, resource meter, explicit external URL open
```

See [the project guide](../GUIDE.md#current-status) for current feature scope. Unit and browser tests, native package builds, and installed real-model or OS capture tests are distinct. Report the exact tested source and host; packaging alone does not establish native runtime or physical desktop behavior.

## Historical architecture proposal (not the current runtime)

The original design notes below are retained for project history. Their descriptions of a managed Node sidecar, arbitrary tool sandbox, SQLite-backed immutable audit and vector integration are proposals/legacy scaffolding, **not** claims about the current shipped default. The current implementation above and the linked source/docs take precedence.

Manus is built as a hybrid desktop application using **Tauri** + **React** + **Node.js**.

### Why Tauri over Electron?
- **Resource Footprint**: Tauri uses the OS-provided webview (WebKit/WebView2/Edge) and a Rust backend, resulting in a dramatically smaller binary size (< 20MB) and significantly lower memory consumption compared to bundling Chromium and Node separately in Electron.
- **Security**: Tauri provides a tighter security out of the box through an explicit API allowlist and isolation patterns.
- **Performance**: Rust backend execution is much faster for system-level operations. However, because our agents rely heavily on the Node.js ecosystem (e.g. MCP SDKs, advanced LLM parsers, specific execution sandboxes), we run a local Node server managed by Tauri for the agent core.

### Why SQLite over IndexedDB?
The application requires significant analytical queries, such as full-text search over chat history and relational mapping between tools, sessions, and workflows. IndexedDB is clunky for complex relational data and poor for performance optimizations (like PRAGMAs or triggers) which are critical for our immutable audit log implementation. SQLite via `better-sqlite3` gives us synchronous, high-performance structured storage.

### Why LanceDB over Chroma/Pinecone?
- **Embedded vs Cloud**: LanceDB runs entirely locally embedded within the Node process. No separate server binary to manage, no cloud dependency, prioritizing user privacy.
- **Performance**: LanceDB uses the Lance columnar format which is optimized for fast SSD reads, providing much better performance for large scale local retrieval compared to SQLite-based vector extensions or heavy Java/Python based local DBs.
- **Format**: It interoperates naturally with Arrow arrays used heavily in Pandas/Polars for any future automated data science features the agent might write.

### Data Flow Diagram

```mermaid
graph TD
    UI[React Frontend] -->|IPC Commands| Tauri[Tauri Rust Core]
    Tauri -->|Spawn & Monitor| NodeProcess[Node.js Agent Orchestrator]
    UI -->|WebSocket/REST| NodeProcess

    NodeProcess --> LLM[LLM Providers API]
    NodeProcess --> Tools[Tool Execution Sandbox]
    NodeProcess --> DB[(SQLite/Better-Sqlite3)]
    NodeProcess --> VDB[(LanceDB Vector Store)]

    Tools --> System[Local OS/Files/Network]
```

### Immutable Audit Log
To ensure user trust, all agent actions (file writes, network calls, code executions) are logged to the `audit_logs` table in SQLite. We enforce immutability at the database level by installing an `AFTER DELETE` and `AFTER UPDATE` trigger on the table that strictly raises an exception if any row is tampered with.

### Feature Flags
Controlled via `features.json`. They dictate UI visibility and feature processing at startup. In enterprise setups, these can be pulled from MDM configurations or a remote GitHub Gist.
