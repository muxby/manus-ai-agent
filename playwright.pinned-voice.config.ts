// Deliberately separate from the normal browser smoke suite. Launch nothing
// unless explicitly opted in with verified public-domain fixture/runtime bits
// and a disposable, Linux loopback-only namespace.
import { defineConfig } from '@playwright/test';
import { ENABLED, APP_ORIGIN, loadPinnedInputs, fakeMicFlags } from './tests/fixtures/pinnedVoiceAcceptance';

import { markVoiceStage } from './tests/fixtures/pinnedVoiceDiagnostics';

const enabled=process.env[ENABLED]==='1';
if(enabled)markVoiceStage('config-input-validation');
const pinned=enabled?loadPinnedInputs():undefined;
if(enabled)markVoiceStage('app-webserver-wait');
export default defineConfig({
  testDir:'./tests/e2e',testMatch:'**/local-voice-pinned-speech.spec.ts',
  // Accommodate the existing bounded server/inference and two 18s capture setup waits.
  timeout:195_000,workers:1,retries:0,fullyParallel:false,reporter:'dot',
  use:{browserName:'chromium',headless:true,trace:'off',screenshot:'off',video:'off',
    ...(pinned?{permissions:['microphone'],launchOptions:{args:fakeMicFlags(pinned.sample)}}:{})},
  ...(enabled?{webServer:{command:'npm run dev -- --host 127.0.0.1 --port 3000 --strictPort',
    url:APP_ORIGIN,reuseExistingServer:false,timeout:45_000}}:{}),
});
