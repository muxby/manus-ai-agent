// Deliberately separate from the normal browser smoke suite. Launch nothing
// unless explicitly opted in with verified public-domain fixture/runtime bits
// and a disposable, Linux loopback-only namespace.
import { defineConfig } from '@playwright/test';
import { ENABLED, APP_ORIGIN, loadPinnedInputs, fakeMicFlags } from './tests/fixtures/pinnedVoiceAcceptance';

const enabled=process.env[ENABLED]==='1';
const pinned=enabled?loadPinnedInputs():undefined;
export default defineConfig({
  testDir:'./tests/e2e',testMatch:'**/local-voice-pinned-speech.spec.ts',
  timeout:160_000,workers:1,retries:0,fullyParallel:false,reporter:'dot',
  use:{browserName:'chromium',headless:true,trace:'off',screenshot:'off',video:'off',
    ...(pinned?{permissions:['microphone'],launchOptions:{args:fakeMicFlags(pinned.sample)}}:{})},
  ...(enabled?{webServer:{command:'npm run dev -- --host 127.0.0.1 --port 3000 --strictPort',
    url:APP_ORIGIN,reuseExistingServer:false,timeout:45_000}}:{}),
});
