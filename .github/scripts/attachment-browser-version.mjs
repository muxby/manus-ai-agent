// Fail closed unless the actual installed locked headless browser launches
// on the isolated loopback-only runtime. No browser screenshot/trace/output.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { chromium } from 'playwright';

const root=process.cwd();
const manifest=JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8'));
const version='1.59.1';
for(const name of ['@playwright/test','playwright','playwright-core']){
  assert.equal(manifest.packages['node_modules/'+name].version,version);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'node_modules',name,'package.json'),'utf8')).version,version);
}
const browserVersion='147.0.7727.15', revision='1217';
const installedManifest=JSON.parse(fs.readFileSync(path.join(root,'node_modules/playwright-core/browsers.json'),'utf8'));
for(const name of ['chromium','chromium-headless-shell']){
  const entries=installedManifest.browsers.filter(b=>b.name===name);
  assert.equal(entries.length,1);
  assert.equal(entries[0].revision,revision);
  assert.equal(entries[0].browserVersion,browserVersion);
  assert.equal(entries[0].installByDefault,true);
}
const interfaces=os.networkInterfaces();
assert.deepEqual(Object.keys(interfaces),['lo']);
assert(interfaces.lo.length>0&&interfaces.lo.every(i=>i.internal===true));
const browserRoot=fs.realpathSync(process.env.PLAYWRIGHT_BROWSERS_PATH);
const expectedChromium=fs.realpathSync(chromium.executablePath());
assert(expectedChromium.startsWith(browserRoot+path.sep+'chromium-'+revision+path.sep));
const browser=await chromium.launch({headless:true});
try{assert.equal(browser.version(),browserVersion);}finally{await browser.close();}
const report={playwright:version,chromium_revision:revision,chromium_version:browserVersion,
  actual_headless_launch:true,loopback_only:true,synthetic_provider:true,real_model_inference:false,native_launch_verified:false};
fs.writeFileSync(process.argv[2],JSON.stringify(report),{flag:'wx',mode:0o600});
