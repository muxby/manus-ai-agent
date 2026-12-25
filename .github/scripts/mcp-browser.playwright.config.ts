// Only the three reviewed existing local-MCP browser fixtures. Browser
// artifacts and JSON reporter output are retained in disposable runner temp.
import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const origin='http://127.0.0.1:3000';
export default defineConfig({
  testDir:fileURLToPath(new URL('../../tests/e2e',import.meta.url)),
  testMatch:'**/local-mcp.spec.ts',timeout:30_000,expect:{timeout:5000},
  workers:1,retries:0,fullyParallel:false,reporter:'dot',
  use:{headless:true,trace:'off',screenshot:'off',video:'off',serviceWorkers:'block'},
  projects:[{name:'chromium',use:{browserName:'chromium'}}],
  webServer:{command:'npm run dev -- --host 127.0.0.1 --port 3000 --strictPort',cwd:root,url:origin,
    reuseExistingServer:false,timeout:45_000,stdout:'ignore',stderr:'ignore'},
});
