# Manus AI Clone — Project Guide

A Tauri-based desktop AI agent modeled after Manus. The app takes a natural-language task, reasons about it using a ReAct (Reasoning + Acting) loop, uses tools (file system, code execution, web search, etc.), and returns results. Built with React 19, TypeScript, and a Rust backend.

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
│  │  │ Agent   │  │ ToolRegis │  │ VectorMemory   │  │   │
│  │  │ (ReAct) │──│ try       │──│ (LanceDB)     │  │   │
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
│   │   └── vector.ts    # LanceDB vector memory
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
  3. Retrieve relevant vector memories (if available)
  4. Call LLM via provider.chat(messages) — streams tokens
  5. Parse response for:
     - Thought + Action + Action Input → execute tool → emit result → continue
     - Final Answer → store in vector memory → return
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

### How to Add a Custom Tool

**Step 1**: Create the tool file in `src/tools/your-category/`:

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

**Step 2**: Register it in the registry:

```typescript
// src/tools/registry.ts — add to constructor:
import { HelloTool } from './mytools/HelloTool';
this.register(HelloTool);
```

**Step 3**: The agent will automatically see the tool in its system prompt and can call it by name.

---

## Providers

### ProviderFactory (`src/agent-core/os/index.ts`)

Dispatches on `ModelConfig.provider`:

```typescript
interface ModelConfig {
  provider: 'openai' | 'anthropic' | 'ollama' | 'google';
  model: string;         // e.g., 'gpt-4o', 'claude-3-5-sonnet-20241022'
  apiKey?: string;
  baseUrl?: string;     // Custom endpoint for proxies/self-hosted
  maxTokens?: number;
  temperature?: number;
}
```

| Provider | Package | Default Model | Notes |
|---|---|---|---|
| `openai` | `openai` npm | `gpt-4o` | Uses `dangerouslyAllowBrowser: true` |
| `anthropic` | `@anthropic-ai/sdk` | `claude-3-5-sonnet-20241022` | System message passed as `system:` param |
| `ollama` | raw `fetch` | `llama3.2` | `http://localhost:11434`, SSE streaming |
| `google` | listed | — | Declared but not implemented |

All providers implement `ModelProvider`:
```typescript
interface ModelProvider {
  chat(messages: Message[], options?: { stop?: string[] }): AsyncGenerator<StreamChunk>;
}
```

---

## Memory

### Working Memory (`src/agent-core/memory/working.ts`)

In-memory message buffer for the current session. Rough token estimate: `chars / 4`. When near the limit (80% threshold), older messages are **summarized** into a system prompt to free context space.

### Vector Memory (`src/agent-core/memory/vector.ts`)

Long-term memory backed by **LanceDB** (`@lancedb/lancedb`) with 384-dimensional embeddings (`all-MiniLM-L6-v2` via `@xenova/transformers`). On browser fallback, uses a no-op stub. Runs in the Tauri backend (Node.js environment).

- `storeMemory(text, metadata)` — embed and store
- `retrieve(query, topK)` — embed query, cosine similarity search, return top-K results
- Auto-stores completed task results into long-term memory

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
**`useSettingsStore`** — onboarding status, API keys (synced from Vault on load), model config
**`useUIStore`** — panel sizes, tool output panel visibility, active view

### Key Components

- **`WorkspaceLayout`** — Three-panel resizable layout (AgentSidebar | WorkspaceCanvas | ToolOutputPanel)
- **`MessageFeed`** — Renders all agent events: streaming text, tool calls with result cards, thought process
- **`TaskInputBar`** — Bottom input bar; submits task via `useAgentStream.executeTask()`
- **`OnboardingView`** — 5-step wizard: Welcome → Model Selection → API Key → Permissions → Done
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

API keys are stored in the **OS keychain** (via `keyring` crate in Rust). They are never written to disk or logged.

**Supported providers**:
- `ANTHROPIC_API_KEY` — Anthropic Claude
- `OPENAI_API_KEY` — OpenAI GPT
- `GEMINI_API_KEY` — Google Gemini

**Setting via UI**: Settings → API Keys → enter key → Save. Keys persist across restarts.

**Setting via environment** (fallback):
```bash
export ANTHROPIC_API_KEY="sk-ant-..."
```

### Model Selection

Settings → AI Models → select provider and model. Models are configured per-session or globally.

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
- Tool registry and execution (FileSystem, Code, Knowledge)
- OpenAI, Anthropic, Ollama providers
- Working memory with summarization
- SQLite persistence (sessions, messages, tool calls, audit logs)
- API key storage in OS keychain
- Full UI: message feed, settings, onboarding, resizable panels
- Zustand state management

### Stubbed / Incomplete ⚠️

| Feature | Status |
|---|---|
| Browser automation (`src/tools/browser/`) | Empty stub — no CDP/Puppeteer |
| Computer use | Native movement and keyboard wrappers exist; [local one-window preview](docs/window-preview.md) can take a user-selected still on supported hosts. Screen recognition and Find and Click remain disabled. |
| MCP client (stdio transport) | Stubbed — no real process spawning |
| MCP client (HTTP/SSE transport) | Stubbed |
| Google provider | Declared but not implemented |
| Vector memory | LanceDB installed but never populated |
| Voice input / STT | Skeleton not wired |
| Plugin system | [Local manifest inventory](docs/local-plugin-inventory.md): choose, preview, save, or forget metadata. No installation, execution, marketplace or agent tools. |
| WorkerPool | Imported but never used |
| Token usage events | Defined in types but never emitted |
| Custom endpoint management | UI button exists but no handler |
| Permission persistence | DB table exists but permissions not loaded on startup |
| Ollama connection on startup | Checked in onboarding but not on app start |

---

## Troubleshooting

### "API key not found" error

1. Go to Settings → API Keys
2. Enter your key and click Save
3. Verify the key is accepted (green checkmark)

### Agent doesn't respond

1. Check the console for errors (`F12` or right-click → Inspect)
2. Verify your API key is valid in Settings → API Keys
3. Check network connectivity to the AI provider

### Rust build fails

1. Check the active Rust toolchain: `rustc --version` and `rustup show active-toolchain` (use MSVC on Windows).
2. Install any missing [platform prerequisites](https://v2.tauri.app/start/prerequisites/); the app does not install system libraries.
3. Reopen your terminal, rerun the project CLI version check and retry the native command from the repository root.

### File operations fail

Check the selected workspace, the requested path, the OS user’s permissions, and the approval dialog. Native commands run with your OS permissions: the existence of a UI prompt or a path setting does not establish complete native confinement.

### Database locked

The SQLite DB is accessed via the Rust backend. If you see a "database locked" error, ensure only one instance of the app is running.
