


# Manus

**Your AI Agent for Everything.**

Manus is a powerful, locally-hosted desktop application that brings autonomous AI agents to your operating system. It provides a secure, sandboxed environment for LLMs to read files, search the web, execute code, and automate your workflows.

![Manus Workspace](https://placehold.co/800x450/111827/A855F7?text=Manus+Workspace+Screenshot)

## Features

- **Multi-Model Support**: Use cloud models (Anthropic Claude, OpenAI GPT-4) alongside local models (Ollama).
- **Tool Sandbox**: Strict permission boundaries for file access, network requests, and code execution.
- **Embedded Vector DB**: Built-in LanceDB instance provides long-term memory via semantic search.
- **Immutable Audit Log**: Cryptographically track every file modification and network request made by the agent.
- **Dynamic Workflows**: Compose tools visually using the built-in React Flow graph editor.
- **MCP Server Support**: Connect external tools natively using the Model Context Protocol.
- **Auto-Updates**: Seamless over-the-air updates for all platforms.

## Tech Stack

| Component | Technology |
|---|---|
| Application Framework | Tauri 2.0 (Rust) |
| UI Framework | React 18, Vite |
| Styling | Tailwind CSS v4, Lucide Icons |
| Animations | motion (Framer Motion) |
| State Management | Zustand |
| Database | better-sqlite3 (SQL), LanceDB (Vectors) |
| E2E Testing | Playwright |
| Unit Testing | Vitest |

## Development Setup

### Prerequisites

1. Install [Rust](https://rustup.rs/) (stable)
2. Install [Node.js](https://nodejs.org/) (v20+)
3. Install pnpm: `npm install -g pnpm`
4. Install OS-specific Tauri dependencies (see [Tauri documentation](https://tauri.app/v1/guides/getting-started/prerequisites)).

### Building

1. Install dependencies:
   \`\`\`bash
   pnpm install
   \`\`\`

2. Run the development server:
   \`\`\`bash
   pnpm tauri dev
   \`\`\`

3. Build for production:
   \`\`\`bash
   pnpm tauri build
   \`\`\`

## Plugin Development

Manus supports custom plugins extending the agent's toolset.

**Hello World Plugin Example:**
\`\`\`typescript
export const helloWorldPlugin = {
  name: 'hello_world',
  description: 'Say hello to the user',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string' } },
    required: ['name']
  },
  execute: async (args, context) => {
    return \`Hello, \${args.name}! Welcome to Manus.\`;
  }
};
\`\`\`
Place plugins in \`src/plugins\` and register them in the settings page.

## Connecting MCP Servers

Model Context Protocol (MCP) servers can be connected directly via Settings > MCP Servers.
Enter the stdio command (e.g. \`npx -y @modelcontextprotocol/server-postgres\`) to instantly grant the agent access to that server's tools.

## Contributing

1. Run \`pnpm lint\` before submitting PRs.
2. Adhere to formatting using Prettier.
3. For Rust code, ensure \`cargo clippy\` passes without warnings.
4. Add E2E tests for any robust UI changes targeting \`playwright.config.ts\`.

## License

MIT License. See LICENSE for details.

