// Exact browser-only acceptance: one synthetic editor fixture, local actual
// registry tools, no provider, no desktop/Tauri, no screenshots or traces.
import { defineConfig } from '@playwright/test';
const origin='http://127.0.0.1:3000';
if(process.env.MANUS_SUBWORKFLOW_HOSTED!=='1'||process.env.MANUS_TEST_BASE_URL!==origin)
  throw Error('The exact hosted Sub-Workflow fixture is not enabled.');
export default defineConfig({
  testDir:'./tests/e2e',testMatch:'**/workflow-subworkflow.spec.ts',
  timeout:90_000,expect:{timeout:10_000},workers:1,retries:0,repeatEach:1,fullyParallel:false,
  reporter:'dot',
  use:{browserName:'chromium',headless:true,trace:'off',screenshot:'off',video:'off',serviceWorkers:'block'},
  projects:[{name:'chromium',use:{browserName:'chromium'}}],
  webServer:{command:'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 3000 --strictPort',
    url:origin,reuseExistingServer:false,timeout:60_000},
});
