# Manus AI Clone — Project Guide

A Tauri-based desktop AI agent modeled after Manus. The normal tool-enabled ReAct (Reasoning + Acting) loop offers bounded local utilities and explicitly selected workspace, attachment, and note capabilities, subject to the current task, model, recipient, and approvals. General-purpose code or shell execution, web search, browser automation, and OS-wide file or desktop control are not default agent tools. See **Settings → Tool Permissions → Default agent tools** for the current catalog ([catalog implementation](src/components/agent/AgentToolCatalog.tsx)). Built with React 19, TypeScript, and a Rust backend.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    React Frontend                        │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────────┐   │
│  │ Onboard  │  │ Message  │  │ Workspace / Settings │   │
│  │  Flow    │  │  Feed    │  │  / History / etc.    │   │
│  └────┬─────┘  └────▲─────┘  └──────────▲───────────┘   │
│       │             │                    │              │
│       └─────────────┼────────────────────┘              │
│                     ▼                                   │
│  ┌──────────────────────────────────────────────────┐   │
│  │              Zustand State Stores                 │   │
│  │   useAgentStore  │  useSettingsStore  │ UIStore  │   │
│  └────────────────────────┬───────────────────────────┘   │
│                           │ Tauri IPC (invoke)             │
├───────────────────────────┼───────────────────────────────┤
│                     Rust Backend                          │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐   │
│  │ agent_start  │  │ File System  │  │   Vault       │   │
│  │ agent_abort  │  │ read/write/  │  │ (keyring)     │   │
│  │ emit events  │  │ list command │  │ store API keys│   │
│  └──────┬───────┘  └──────────────┘  └───────────────┘   │
│         │                                                │
│         ▼                                                │
│  ┌──────────────────────────────────────────────────┐   │
│  │          TypeScript Agent (in WebView)            │   │
│  │  ┌─────────┐  ┌───────────┐  ┌────────────────┐  │   │
│  │  │ Agent   │  │ ToolRegis │  │ WorkingMemory  │  │   │
│  │  │ (ReAct) │──│ try       │  │ (per agent)     │  │   │
│  │  └─────────┘  └───────────┘  └────────────────┘  │   │
│  │       │                                                   │
│  │       ▼                                                   │
│  │  ┌──────────────────────────────────────────────────┐  │
│  │  │ Providers: OpenAI │ Anthropic │ Ollama │ Google │  │
│  │  └──────────────────────────────────────────────────┘  │
│  └─────────────────────────────────────────────────────────┘
└─────────────────────────────────────────────────────────┘
```

**Key design**: The React frontend runs in the Tauri WebView. Rust exposes OS-level capabilities (file I/O, keychain, shell execution) via IPC. The TypeScript agent runs entirely in the frontend process and calls Rust for privileged operations.

---

## Project Structure

```
src/
├── agent-core/          # Core agent logic
│   ├── agent.ts         # ReAct loop — the main agent
│   ├── orchestrator.ts  # Multi-agent decomposition
│   ├── types.ts         # TypeScript types (AgentEvent, Tool, etc.)
│   ├── prompts/system.ts # System prompt builder
│   ├── memory/
│   │   ├── working.ts   # In-memory message buffer
│   │   └── vector.ts    # Optional vector-memory scaffolding (not in default flow)
│   ├── providers/       # AI model provider (OpenAI, Anthropic, Ollama)
│   │   └── os/index.ts
│   ├── security/        # Permission manager, audit logging
│   ├── mcp/             # Model Context Protocol client
│   └── workflows/       # Workflow runner
│
├── tools/               # Tool registry and implementations
│   ├── registry.ts      # ToolRegistry — registration + execution
│   ├── types.ts         # Tool, ToolContext, ToolResult interfaces
│   ├── filesystem/      # readFile, writeFile, listDirectory, searchFiles
│   ├── code/            # executePython, executeNode, executeBash
│   ├── knowledge/       # webSearch, fetchDocument, knowledge.search
│   └── computer_use/    # Mouse, keyboard, OCR (partially stubbed)
│
├── components/          # React UI components
│   ├── layout/          # RootLayout, WorkspaceLayout, Sidebar, Titlebar
│   ├── MessageFeed/     # Chat messages, thought process, artifacts
│   ├── Browser/         # Browser automation panels (stubbed)
│   ├── settings/        # Settings panels (API keys, models, permissions)
│   ├── onboarding/      # Onboarding wizard (5 steps)
│   └── ...
│
├── hooks/               # React hooks
│   ├── useAgentStream.ts # Subscribes to agent:event channel
│   └── useAgentRunner.ts # Runs the agent in response to Rust events
│
├── store/               # Zustand state stores
│   ├── useAgentStore.ts # Sessions, current session, view routing
│   ├── useSettingsStore.ts # API keys, model config, onboarding
│   └── useUIStore.ts    # Panel sizes, visibility
│
├── db/                  # SQLite persistence (via Rust backend)
│   ├── sqlite.ts        # SQLiteDatabase singleton
│   ├── schema.ts        # SQL schema definitions
│   └── repositories/    # Session, Message, ToolCall, Artifact repos
│
├── lib/
│   ├── tauri.ts         # Tauri IPC bridge (invoke, listen)
│   └── ipc.ts           # High-level IPC helpers
│
└── main.tsx             # React entry point

src-tauri/
├── src/
│   └── main.rs          # Rust entry — command handlers, plugin setup
├── tauri.conf.json      # Tauri configuration
└── Cargo.toml           # Rust dependencies
```

---

## Agent Core

### The ReAct Loop (`src/agent-core/agent.ts`)

The `Agent` class runs a **Reasoning + Acting** loop:

```
run(task) → up to 50 iterations:
  1. Emit status: 'thinking'
  2. Build messages: system_prompt + working_memory
  3. Include eligible, bounded same-session chat context when supplied; no automatic vector recall
  4. Call LLM via provider.chat(messages) — streams tokens
  5. Parse response for:
     - Thought + Action + Action Input → execute tool → emit result → continue
     - Final Answer → emit the answer and retain it in working memory for the current agent → return
     - Unparseable → treat as final answer if no tool pattern found
  6. On abort signal → return early
  7. Max iterations → return summary fallback
```

**Tool execution flow**:
```
Agent → registry.execute(name, input, context)
  → permission check (PermissionManager)
  → audit log write (start)
  → tool.execute(input, context)
  → audit log write (end)
  → return ToolResult
```

### AgentEvent Types

| Event | Fields | Description |
|---|---|---|
| `status_change` | `status`, `message?` | Agent status: idle/thinking/acting/waiting/failed/completed |
| `thought` | `content` | LLM reasoning text |
| `tool_call` | `toolName`, `input` | Agent decided to call a tool |
| `tool_result` | `toolName`, `output`, `success`, `durationMs` | Tool execution result |
| `final_answer` | `content` | Task completed |
| `error` | `message`, `recoverable?` | Error occurred |
| `stream_text` | `text` | Streaming token from LLM |
| `self_correction` | `originalError` | Tool failed, agent self-corrected |
| `token_usage` | `prompt?`, `completion?` | Token usage (defined but not emitted yet) |
| `breakpoint_hit` | `actionDescription`, `breakpointType` | Orchestrator paused at breakpoint |

### Orchestrator Agent (`src/agent-core/orchestrator.ts`)

Wraps the base `Agent` for multi-agent task decomposition. Splits a user task into subtasks and assigns each to a specialized sub-agent (`@researcher`, `@coder`, `@designer`, `@analyst`, `@writer`). Sub-agents share a **blackboard** (`src/agent-core/blackboard.ts`) — a pub/sub key-value store for inter-agent communication.

---

## Tools System

### Registry (`src/tools/registry.ts`)

`ToolRegistry` maintains all available tools. Each tool implements the `Tool` interface:

```typescript
interface Tool {
  name: string;                          // e.g., 'FileSystem.readFile'
  description: string;
  category: 'FileSystem' | 'Code' | 'Knowledge' | 'Browser' | 'System';
  schema: JSONSchema;                    // Tool input schema
  requiresConfirmation: boolean;         // Prompt user before executing?
  isDestructive: boolean;                 // Is this destructive?
  execute(input: unknown, context: ToolContext): Promise<ToolResult>;
}
```

### Legacy tool implementations (not available as default agent tools)

The table below describes retained legacy code, not the current agent tool catalog or permission list. In the app, the **Default agent tools** catalog lists the scoped tools and their access requirements.

A selected input workspace provides read-only snapshots of eligible text files. Separately choose a desktop output folder to create a new `.txt` file (up to 4 KiB) with `Workspace.createText` after exact in-app preview and native confirmation. Existing files cannot be overwritten, edited, or deleted. A failed write after allocating a new file can leave it incomplete, and Stop does not undo a file already created. Check the selected output folder before retrying. Browser workspace access remains read-only. See [Workspace access](docs/workspace-access.md).

| Tool | Category | Confirm? | Destructive? | Backend |
|---|---|---|---|---|
| `FileSystem.readFile` | FileSystem | No | No | Rust |
| `FileSystem.writeFile` | FileSystem | Yes | Yes | Rust |
| `FileSystem.listDirectory` | FileSystem | No | No | Rust |
| `FileSystem.searchFiles` | FileSystem | No | No | Rust |
| `Code.executePython` | Code | Yes | No | Rust |
| `Code.executeNode` | Code | Yes | No | Rust |
| `Code.executeBash` | Code | Yes | Yes | Rust |
| `Knowledge.webSearch` | Knowledge | No | No | DuckDuckGo HTML |
| `Knowledge.fetchDocument` | Knowledge | No | No | HTTP fetch |
| `Knowledge.search` | Knowledge | No | No | LanceDB vector search |
| `System.writeBlackboard` | System | No | No | In-memory |
| `System.readBlackboard` | System | No | No | In-memory |

### Custom tool source example (inactive developer scaffolding)

The following hypothetical implementation illustrates the `Tool` interface. It is not registered, installed, or available in the normal app. A sample source file might be named `src/tools/mytools/HelloTool.ts`:

```typescript
// src/tools/mytools/HelloTool.ts
import { Tool, ToolContext, ToolResult } from '../types';

export const HelloTool: Tool = {
  name: 'MyTools.sayHello',
  description: 'Returns a greeting message.',
  category: 'Knowledge',
  schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Name to greet' },
    },
    required: ['name'],
  },
  requiresConfirmation: false,
  isDestructive: false,

  async execute(input: any, context: ToolContext): Promise<ToolResult> {
    const start = Date.now();
    const name = input.name || 'World';
    return {
      success: true,
      output: `Hello, ${name}! Session: ${context.sessionId}`,
      duration_ms: Date.now() - start,
    };
  },
};
```

This example is not an invitation to add arbitrary implementations to the default registry. Registration alone is not a safe integration: a new default tool requires explicit bounded input validation, appropriate approval and access boundaries, cancellation handling, and dedicated tests. It would require a deliberate product source change and review. The normal agent does not automatically discover or execute custom plugin tools; [local plugin inventory](docs/local-plugin-inventory.md) stores metadata only.

---

## Providers

### ProviderFactory (`src/agent-core/os/index.ts`)

Dispatches on `ModelConfig.provider`:

```typescript
interface ModelConfig {
  provider: 'openai' | 'anthropic' | 'ollama' | 'google';
  model: string;         // e.g., 'gpt-4o', 'claude-3-5-sonnet-20241022'
  apiKey?: string;     // Runtime credential; not persisted in model settings
  baseUrl?: string;     // Official cloud API base or confirmed Ollama loopback URL
  maxTokens?: number;
  temperature?: number;
}
```

| Provider | Streaming adapter | Allowed access point |
|---|---|---|
| `openai` | `openai` npm, chat-completion stream | `https://api.openai.com/v1` |
| `anthropic` | `@anthropic-ai/sdk`, messages stream | `https://api.anthropic.com` |
| `ollama` | raw `fetch`, newline-delimited JSON | Loopback URL (default `http://localhost:11434`) |
| `google` | text-only Gemini `streamGenerateContent` REST (SSE) | `https://generativelanguage.googleapis.com` |

The adapters are implemented; selecting a cloud model is not evidence of paid-account access or live model availability. Ollama's loopback restriction controls Manus's first hop, not whether that service subsequently forwards data elsewhere.

All providers implement `ModelProvider`:
```typescript
interface ModelProvider {
  chat(messages: Message[], options?: ChatOptions): AsyncGenerator<StreamChunk>;
}
```

---

## Memory

### Working Memory (`src/agent-core/memory/working.ts`)

The default tool-enabled runner creates a fresh Agent with an in-memory message buffer for an ordinary task. Text-only tasks do not instantiate that agent. The buffer holds current task messages and tool observations during the run. `WorkingMemory` has rough character-count token estimates and an excerpt-based summary helper, but the default loop does not invoke automatic summarization at the threshold.

### Scoped conversation context (`src/agent-core/sessionHistory.ts`)

Eligible follow-up tasks can include up to four recent completed user/assistant turns from the same saved session, with a 768 UTF-8-byte limit per message and 3,072 bytes total. The runner requires one exact, unchanged provider, model and endpoint. Older unscoped chat, other sessions, private file/note turns and tool-derived answers are not automatically replayed. If several runnable provider candidates remain, there is no one exact recipient for history, so earlier messages are omitted. Attachment and note tasks use isolated working memory without prior chat context. Omitted chat remains visible in the session; it is not silently summarized or sent to another model.

### Manual local memory notes

**Settings → Memory & Storage** and **Operations Center → Index** use the same local app-profile note library and keyword search. Notes are not encrypted by Manus and are not automatically given to the model. To use a note, explicitly choose **Attach a memory note** in the composer with a supported loopback Ollama recipient; the exact note and recipient require a one-time approval. The separate explicit local exact-lookup mode can verify a literal after approval without sending the note text to the model. See [Manual local memory notes](docs/local-memory-notes.md) for limits, revocation and reporting details.

### Vector Memory (`src/agent-core/memory/vector.ts`)

Optional vector-memory scaffolding, not connected to the normal agent run. The retained `VectorMemory` class uses simple 384-dimensional hash-based word vectors and a configurable vector-store adapter (LanceDB or in-memory); the standalone embedding-service stub returns zero vectors rather than trained semantic embeddings. The default runner passes no vector-memory instance, so it does not retrieve vector memories or automatically save completed task results into a vector database. A working semantic embedding model or persistent vector recall is not established by these source files.

---

## Database

SQLite via `rusqlite` in Rust, accessed via IPC from frontend. DB path: `%APPDATA%/manus/manus.db` (Windows), `~/.manus/manus.db` (Linux/macOS).

### Tables

| Table | Purpose |
|---|---|
| `sessions` | Session metadata (id, title, status, model, tokens) |
| `messages` | Chat history per session |
| `tool_calls` | Tool execution audit trail |
| `artifacts` | Generated files (code, documents) |
| `settings` | Key-value app settings |
| `audit_logs` | Security audit trail |
| `tool_permissions` | Permission grants per tool category |

---

## Frontend

### State Stores (Zustand)

**`useAgentStore`** — active sessions, current session, view routing, agent status
**`useSettingsStore`** — onboarding status, in-memory API-key presence checked through the OS keychain, and non-secret model/access-point preferences
**`useUIStore`** — panel sizes, tool output panel visibility, active view

### Key Components

- **`WorkspaceLayout`** — Three-panel resizable layout (AgentSidebar | WorkspaceCanvas | ToolOutputPanel)
- **`MessageFeed`** — Renders all agent events: streaming text, tool calls with result cards, thought process
- **`TaskInputBar`** — Bottom input bar; submits task via `useAgentStream.executeTask()`
- **`OnboardingView`** — 5-step wizard: Welcome → Model → Permissions → First Task → Done; choose a model in the Model step, where optional cloud-key entry is also available. Skip Setup is available.
- **`SettingsView`** — Tabbed settings: General, AI Models, API Keys, MCP Servers, Memory Storage, Permissions, Keyboard Shortcuts

---

## Setup & Installation

Use the [Windows quick start](README.md#windows-quick-start) for the required Node, Rust/MSVC, C++ Build Tools and WebView2 setup. For other operating systems, use the [Tauri 2 system prerequisites](https://v2.tauri.app/start/prerequisites/). Do not install a separate global Tauri CLI.

From the project root, install the exact dependency tree and check the project's [Tauri CLI](https://v2.tauri.app/reference/cli/):

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run tauri -- --version
```

Use `npm` instead of `npm.cmd` on macOS or Linux. The script-free install does not compile optional Node-native modules. Desktop compilation uses Rust dependencies locked in `src-tauri/Cargo.lock`; it is separate from a frontend build.

---

## Configuration

### API Keys

Cloud keys are saved through the **OS keychain** (via the Rust `keyring` crate) in the installed Manus main window. The settings store retains only in-memory key-presence status and persists non-secret model/access-point preferences, not key values. The browser preview and development server cannot save or delete keys. At cloud task execution, the selected credential is read into the active provider adapter for its official endpoint. There is no environment-variable, plaintext-file, or temporary saved-key fallback in the default agent path.

**Supported cloud credential slots**:
- `ANTHROPIC_API_KEY` — Anthropic Claude
- `OPENAI_API_KEY` — OpenAI GPT
- `GEMINI_API_KEY` — Google Gemini

**Setting via UI**: Settings → API Keys & Access Points (the API Keys category) → review the official provider URL, enter the key, and Save. **Key saved** confirms local storage/presence, not that the provider accepts the key. Show reveals only text currently being entered, not a previously saved key. See [Cloud API keys and local Ollama](docs/credential-storage.md).

### Model Selection

If you skipped onboarding, open **Settings → AI Models**. For keyless local use, install and start Ollama, run `ollama pull qwen2.5:1.5b` in PowerShell or Terminal, choose **Find Ollama models** under **Local AI with Ollama**, then select the listed tag. Manus saves the selected primary model and checks the exact tag at the selected endpoint, including before a task. Discovery does not install a model or verify where inference runs. See [Local Ollama setup and Windows troubleshooting](docs/local-ollama.md).

For cloud use, select a supported provider/model and configure its saved key and official API base in the installed app. **Manage Endpoints** opens **API Keys & Access Points**: cloud keys are restricted to the official provider bases above, and Ollama accepts only a loopback HTTP(S) URL with no path, embedded credentials, query, or fragment. Enter the intended address and Save; saving is not a connection or generation test. Arbitrary custom proxies with separate cloud credentials are not implemented. **Check local configuration** checks saved local settings and credential presence only; it does not contact the cloud provider. With Ollama as primary, Manus does not switch to cloud fallbacks.

---

## Running

### Choose a mode

- Browser preview: `npm.cmd run dev`, then visit http://127.0.0.1:1420.
- Desktop development: `npm.cmd run tauri:dev`. It starts its own Vite server, so stop any separately running preview first.
- Web assets only: `npm.cmd run build`.
- Native release executable, without an installer: `npm.cmd run tauri:build -- --no-bundle -- --locked`. Unless `CARGO_TARGET_DIR` is overridden locally, look under `src-tauri/target/release/`. Compiling an executable does not prove that it launches or that native commands work on the desktop.

### Native window controls

The installed desktop app uses the operating system's titlebar and resize edges. Minimize, maximize/restore, and close are available as soon as the window opens, even while the initial setup wizard is showing. The branded header inside the app still has settings, theme, notifications and approvals. The browser preview does not draw desktop window buttons.

When verifying a fresh Windows installer, launch Manus with a clean profile. Without skipping setup, minimize and restore it from the taskbar, maximize then restore it from the titlebar, and close it with **X**. Relaunch, skip setup, and check the same controls from the workspace. On macOS/Linux, check the equivalent controls provided by the desktop environment.

### Quality checks

```powershell
npm.cmd run lint
npm.cmd exec -- vitest run
npm.cmd exec -- playwright install chromium
npm.cmd exec -- playwright test
```

The Playwright config starts a local test server. The browser cannot exercise a real Tauri window, OS keychain, or system cursor. Test those separately with a disposable local workspace.

---

## Current Status

### Working ✅

- ReAct agent loop with streaming
- Default tool registry and execution: bounded local utilities with fresh exact-input approval, and scoped [workspace/attachment](docs/workspace-access.md) and [memory-note](docs/local-memory-notes.md) operations under their own selection, model, and consent requirements. General code execution, web search, and OS-wide access remain outside the default agent catalog.
- OpenAI, Anthropic, Ollama and Google Gemini streaming adapters (live cloud model/account access is not established by configuration checks)
- Per-run working memory, bounded recipient-scoped session context, and manual local memory notes/search
- SQLite persistence (sessions, messages, tool calls, audit logs)
- Native OS-keychain cloud credential storage; availability depends on the installed host and keychain
- Full UI: message feed, settings, onboarding, resizable panels
- Zustand state management

### Stubbed / Incomplete ⚠️

| Feature | Status |
|---|---|
| Browser automation (`src/tools/browser/`) | Empty stub — no CDP/Puppeteer |
| Computer use | Native movement and keyboard wrappers exist; [local one-window preview](docs/window-preview.md) can take a user-selected still on supported hosts. Screen recognition and Find and Click remain disabled. |
| MCP client (stdio transport) | Stubbed — no real process spawning |
| MCP client (HTTP/SSE transport) | Stubbed |
| Live cloud model/account availability | Configuration checks verify local key presence and supported endpoints only; the implemented adapters still require an authorized, available provider. |
| Automatic vector memory and summarization | Optional vector-store and summary helpers exist but are not wired into the normal run. Session follow-ups use bounded exact-recipient history; manual notes require explicit selection and approval. |
| Voice input / STT | Skeleton not wired |
| Plugin system | [Local manifest inventory](docs/local-plugin-inventory.md): choose, preview, save, or forget metadata. No installation, execution, marketplace or agent tools. |
| WorkerPool | Imported but never used |
| Token usage events | Defined in types but never emitted |
| Arbitrary custom cloud proxies | Not supported. **Manage Endpoints** opens the working provider access-point settings; only official cloud bases and confirmed Ollama loopback URLs are accepted. |
| Permission persistence | DB table exists but permissions not loaded on startup |
| Automatic Ollama installation/startup | Not bundled or started by Manus. Install and run Ollama separately; discovery, selected-tag checks, and the pre-task check report availability. |

---

## Troubleshooting

### "API key not found" error

- Ollama requires no Manus API key. Follow the [local Ollama setup steps](docs/local-ollama.md) and select an eligible model tag.
- For a cloud model, use the installed desktop app, open Settings → API Keys, confirm the official provider URL, and save the key. If the OS keychain is unavailable or locked, resolve that issue first.
- A green Key saved status or a successful **Check local configuration** is a local credential-presence check, not proof that the provider accepts the key or that the model is available. See [credential storage](docs/credential-storage.md).

### Agent doesn't respond

1. For Ollama, confirm the server is running and the selected tag is listed at the saved loopback address; use **Check again** in AI Models or the [Windows connection troubleshooting](docs/local-ollama.md#windows-packaged-app-connection).
2. For a cloud model, confirm the official provider access point and readable saved key. Check the provider account's model access and connectivity separately.
3. Check the app's visible error or console for details. Do not paste credentials into a task or log.

### Rust build fails

1. Check the active Rust toolchain: `rustc --version` and `rustup show active-toolchain` (use MSVC on Windows).
2. Install any missing [platform prerequisites](https://v2.tauri.app/start/prerequisites/); the app does not install system libraries.
3. Reopen your terminal, rerun the project CLI version check and retry the native command from the repository root.

### File operations fail

Check the selected workspace, the requested path, the OS user’s permissions, and the approval dialog. Native commands run with your OS permissions: the existence of a UI prompt or a path setting does not establish complete native confinement.

### Database locked

The SQLite DB is accessed via the Rust backend. If you see a "database locked" error, ensure only one instance of the app is running.
