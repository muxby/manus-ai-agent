// Exact MCP testing scope: all five product MCP unit/transport suites and
// one extra isolated real HTTP selection-boundary regression.
import {defineConfig} from 'vitest/config';
import {fileURLToPath} from 'node:url';
export default defineConfig({
  root:fileURLToPath(new URL('../../',import.meta.url)),
  test:{environment:'node',globals:true,maxWorkers:1,include:[
    'tests/unit/local-mcp.test.ts','tests/unit/local-mcp-loopback.test.ts',
    'tests/unit/manual-mcp-contract.test.ts','tests/unit/manual-mcp-execution.test.ts',
    'tests/unit/manual-mcp-composer-draft.test.ts','.github/scripts/mcp-browser-protocol.test.ts',
  ]},
});
