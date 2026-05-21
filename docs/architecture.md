


# Architecture Overview

Manus is built as a hybrid desktop application using **Tauri** + **React** + **Node.js**.

## Why Tauri over Electron?
- **Resource Footprint**: Tauri uses the OS-provided webview (WebKit/WebView2/Edge) and a Rust backend, resulting in a dramatically smaller binary size (< 20MB) and significantly lower memory consumption compared to bundling Chromium and Node separately in Electron.
- **Security**: Tauri provides a tighter security out of the box through an explicit API allowlist and isolation patterns.
- **Performance**: Rust backend execution is much faster for system-level operations. However, because our agents rely heavily on the Node.js ecosystem (e.g. MCP SDKs, advanced LLM parsers, specific execution sandboxes), we run a local Node server managed by Tauri for the agent core.

## Why SQLite over IndexedDB?
The application requires significant analytical queries, such as full-text search over chat history and relational mapping between tools, sessions, and workflows. IndexedDB is clunky for complex relational data and poor for performance optimizations (like PRAGMAs or triggers) which are critical for our immutable audit log implementation. SQLite via `better-sqlite3` gives us synchronous, high-performance structured storage.

## Why LanceDB over Chroma/Pinecone?
- **Embedded vs Cloud**: LanceDB runs entirely locally embedded within the Node process. No separate server binary to manage, no cloud dependency, prioritizing user privacy.
- **Performance**: LanceDB uses the Lance columnar format which is optimized for fast SSD reads, providing much better performance for large scale local retrieval compared to SQLite-based vector extensions or heavy Java/Python based local DBs.
- **Format**: It interoperates naturally with Arrow arrays used heavily in Pandas/Polars for any future automated data science features the agent might write.

## Data Flow Diagram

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

## Immutable Audit Log
To ensure user trust, all agent actions (file writes, network calls, code executions) are logged to the `audit_logs` table in SQLite. We enforce immutability at the database level by installing an `AFTER DELETE` and `AFTER UPDATE` trigger on the table that strictly raises an exception if any row is tampered with.

## Feature Flags
Controlled via `features.json`. They dictate UI visibility and feature processing at startup. In enterprise setups, these can be pulled from MDM configurations or a remote GitHub Gist.

