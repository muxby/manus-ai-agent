import { expect,test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
async function start(page:Page, complete=true) {
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.emulateMedia({colorScheme:'dark'});
  await page.addInitScript(complete=>{
    const seed=(key:string,state:object)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({version:0,state}));};
    seed('ai-agent-settings',{onboarding_complete:complete,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[]});
    seed('manus-theme',{mode:'light',accentColor:'#7C3AED',fontSize:'medium',reducedMotion:false});
    seed('manus-agent-store',{currentSessionId:'example',sessions:[{id:'example',title:'Local study notes',timestamp:1,status:'idle'}]});
  }, complete);
  await page.goto(url); await openSettings(page);
}
async function openSettings(page:Page) {
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'General',exact:true}).click();
}
const group=(page:Page)=>page.getByRole('group',{name:'App theme'});
test('General reads the saved theme, syncs with header, follows OS only in System and resets only theme mode',async({page})=>{
  await start(page); const g=group(page), root=page.locator('html');
  await expect(g.getByRole('button',{name:'Light'})).toHaveAttribute('aria-pressed','true');
  await expect(root).toHaveAttribute('data-theme','light');
  await page.emulateMedia({colorScheme:'light'}); await page.emulateMedia({colorScheme:'dark'});
  await expect(root).toHaveAttribute('data-theme','light');
  await g.getByRole('button',{name:'System'}).click(); await expect(root).toHaveAttribute('data-theme','dark');
  await page.emulateMedia({colorScheme:'light'}); await expect(root).toHaveAttribute('data-theme','light');
  await page.getByTitle('Dark',{exact:true}).click();
  await expect(g.getByRole('button',{name:'Dark'})).toHaveAttribute('aria-pressed','true');
  await g.getByRole('button',{name:'Light'}).click(); await page.reload(); await openSettings(page);
  await expect(g.getByRole('button',{name:'Light'})).toHaveAttribute('aria-pressed','true');
  const before=await page.evaluate(()=>[localStorage.getItem('ai-agent-settings'),localStorage.getItem('manus-agent-store')]);
  await page.getByRole('button',{name:'Restore dark theme'}).click();
  await expect(root).toHaveAttribute('data-theme','dark'); await expect(page.getByRole('button',{name:'Restore dark theme'})).toBeDisabled();
  expect(await page.evaluate(()=>[localStorage.getItem('ai-agent-settings'),localStorage.getItem('manus-agent-store')])).toEqual(before);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-theme')!).state.mode)).toBe('dark');
});
test('workspace navigation points to the real chooser without opening it or granting access',async({page})=>{
  let choosers=0; page.on('filechooser',()=>{choosers++;});
  await start(page); await expect(page.getByText('No read folder is selected for this session.')).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveCount(0); await expect(page.getByText('/Custom/Path',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Open workspace',exact:true}).click();
  await page.getByRole('button',{name:'Options',exact:true}).click();
  await expect(page.getByRole('button',{name:'Choose workspace folder',exact:true})).toBeVisible();
  expect(choosers).toBe(0);
  // The only file grant below is the explicit chooser, using a disposable test directory.
  const folder=test.info().outputPath('tutorial-notes'); await mkdir(folder,{recursive:true}); await writeFile(join(folder,'note.txt'),'Synthetic local note.');
  const choice=page.waitForEvent('filechooser'); await page.getByRole('button',{name:'Choose workspace folder',exact:true}).click();
  await (await choice).setFiles(folder);
  await expect(page.getByRole('button',{name:'Disconnect folder'})).toBeVisible();
  await openSettings(page); await expect(page.getByText('Selected for this session: tutorial-notes')).toBeVisible();
  await page.reload(); await openSettings(page);
  await expect(page.getByText('No read folder is selected for this session.')).toBeVisible();
});
test('unfinished onboarding offers a route back to setup, not a workspace grant',async({page})=>{
  await start(page,false); await page.getByRole('button',{name:'Return to setup'}).click();
  await expect(page.getByRole('button',{name:/skip setup/i})).toBeVisible();
});

test('Health crash packages are reviewed minimal local metadata only and copy reports its result honestly',async({page})=>{
  const canary='PRIVATE_SYNTHETIC_CRASH_CANARY';
  const legacy={id:'legacy-'+canary,error:'RangeError: '+canary,stack:'stack '+canary,componentStack:canary,description:canary,includeSessionData:true,submitted:true,createdAt:1700000000000,providerKey:canary,sessionData:canary};
  const local={id:'local-report',error:'TypeError',captureFormat:'local-minimal-v2',description:canary,includeSessionData:false,submitted:false,createdAt:1700000000001};
  await page.addInitScript(({legacy,local})=>{
    if(!localStorage.getItem('manus-crash-reports'))localStorage.setItem('manus-crash-reports',JSON.stringify({version:0,state:{reports:[local,legacy]}}));
    const fake={fail:true,writes:[] as string[]};
    Object.defineProperty(window,'__crashClipboardFixture',{value:fake});
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{if(fake.fail)throw Error('Synthetic denial');fake.writes.push(text);}}});
    Object.defineProperty(document,'execCommand',{configurable:true,value:()=>{throw Error('Clipboard fallback must not run');}});
  },{legacy,local});
  await start(page); await page.getByRole('button',{name:'Health',exact:true}).click();
  await expect(page.getByText(/Legacy share flag \(unverified\)/)).toBeVisible();
  await expect(page.getByText(canary,{exact:false})).toHaveCount(0);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-crash-reports')!).state.reports)).toEqual([local,legacy]);
  await expect(page.getByRole('button',{name:'Copy reviewed JSON'})).toHaveCount(0);
  const localCard=page.getByRole('article',{name:'Local crash report: TypeError'});
  await localCard.getByRole('button',{name:'Review share package'}).click();
  const preview=page.getByRole('region',{name:'Review crash share package'});
  const json=await preview.getByLabel('Exact crash share JSON').textContent();
  const exact={schema:'manus-crash-package/v2',capture:'local-minimal',capturedAt:new Date(local.createdAt).toISOString(),errorCategory:'TypeError',containsSessionData:false};
  expect(JSON.parse(json!)).toEqual(exact); expect(json).not.toContain(canary);
  expect(await page.evaluate(()=>((window as any).__crashClipboardFixture.writes))).toEqual([]);
  await preview.getByRole('button',{name:'Copy reviewed JSON'}).click();
  await expect(page.getByRole('alert').filter({hasText:'Could not copy'})).toBeVisible();
  expect(await page.evaluate(()=>((window as any).__crashClipboardFixture.writes))).toEqual([]);
  await page.evaluate(()=>{(window as any).__crashClipboardFixture.fail=false;});
  await preview.getByRole('button',{name:'Copy reviewed JSON'}).click();
  await expect(page.getByText('Copied reviewed JSON.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>((window as any).__crashClipboardFixture.writes))).toEqual([json]);
  const pendingDownload=page.waitForEvent('download');
  await preview.getByRole('button',{name:'Download reviewed JSON'}).click();
  const download=await pendingDownload;
  expect(download.suggestedFilename()).toBe('Manus-crash-report.json');
  const {readFile}=await import('node:fs/promises');
  expect(await readFile((await download.path())!,'utf8')).toEqual(json);
  await expect(page.getByText(/Download requested\. Check your downloads/)).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-crash-reports')!).state.reports)).toEqual([local,legacy]);
  await preview.getByRole('button',{name:'Mark shared locally'}).click();
  await expect(page.getByText('Marked shared locally. Manus has not sent anything.',{exact:true})).toBeVisible();
  const records=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-crash-reports')!).state.reports);
  expect(records[0]).toEqual({...local,sharedLocallyAt:expect.any(Number)}); expect(records[1]).toEqual(legacy);
  await preview.getByRole('button',{name:'Close share preview'}).click();
  await expect(preview).toHaveCount(0);
  const legacyCard=page.getByRole('article',{name:'Local crash report: RangeError'});
  await legacyCard.getByRole('button',{name:'Review share package'}).click();
  expect(JSON.parse((await preview.getByLabel('Exact crash share JSON').textContent())!)).toEqual({...exact,capture:'legacy',capturedAt:new Date(legacy.createdAt).toISOString(),errorCategory:'RangeError'});
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-crash-reports')!).state.reports)).toEqual(records);
});

test('Health distinguishes unchecked credentials, loaded records and a disposable storage probe',async({page})=>{
  await page.addInitScript(()=>{
    const now=Date.now()-10000;
    const save=(key:string,state:object)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    if(!localStorage.getItem('manus-transcript-store'))save('manus-transcript-store',{
      messagesBySession:{example:[{id:'synthetic-message',role:'user',content:'Synthetic diagnostic message',timestamp:now}]},
      eventsBySession:{example:[{id:'synthetic-event',sessionId:'example',type:'status_change',label:'Synthetic completed event',detail:'',timestamp:now}]},summariesBySession:{}});
    if(!localStorage.getItem('manus-task-queue-store'))save('manus-task-queue-store',{runnerEnabled:false,tasks:[{id:'synthetic-task',sessionId:'example',title:'Synthetic completed task',payload:'',createdAt:now,updatedAt:now+1000,startedAt:now,completedAt:now+1000,status:'completed',attempts:1}]});
    const fixture={blocked:false,created:[] as string[],removed:[] as string[]};
    Object.defineProperty(window,'__healthProbeFixture',{value:fixture});
    const write=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
    Storage.prototype.setItem=function(key:string,value:string){
      if(key.startsWith('manus-health-check-')){if(fixture.blocked)throw Error('Synthetic storage denial');fixture.created.push(key);}
      return write.call(this,key,value);
    };
    Storage.prototype.removeItem=function(key:string){if(key.startsWith('manus-health-check-'))fixture.removed.push(key);return remove.call(this,key);};
  });
  await start(page); await page.getByRole('button',{name:'Health',exact:true}).click();
  const run=page.getByRole('button',{name:'Run Diagnostics',exact:true});
  await expect(page.getByText('Provider Key Presence',{exact:true})).toBeVisible();
  await expect(page.getByText('Last recorded status:',{exact:false})).toHaveCount(0);
  const before=await page.evaluate(()=>['manus-transcript-store','manus-task-queue-store'].map(k=>localStorage.getItem(k)));
  expect(await page.evaluate(()=>((window as any).__healthProbeFixture.created))).toEqual([]);
  await run.click();
  await expect(page.getByText('Last recorded status: 0 reported saved, 0 reported missing, 0 unavailable, 3 not checked.',{exact:false})).toBeVisible();
  await expect(page.getByText('Temporary marker was written, read and removed. Transcript persistence was not verified.',{exact:true})).toBeVisible();
  await expect(page.getByText('1 message, 1 event in current app state. Disk persistence was not tested.',{exact:true})).toBeVisible();
  await expect(page.getByText('0 marked queued/running/paused, 1 total task in current state. Task liveness was not tested.',{exact:true})).toBeVisible();
  const trace=await page.evaluate(()=>({created:(window as any).__healthProbeFixture.created,removed:(window as any).__healthProbeFixture.removed}));
  expect(trace.created).toHaveLength(1); expect(trace.removed).toEqual(trace.created);
  expect(await page.evaluate(key=>localStorage.getItem(key),trace.created[0])).toBeNull();
  expect(await page.evaluate(()=>['manus-transcript-store','manus-task-queue-store'].map(k=>localStorage.getItem(k)))).toEqual(before);
  await page.evaluate(()=>{(window as any).__healthProbeFixture.blocked=true;}); await run.click();
  await expect(page.getByText('Could not complete the temporary marker write/read/remove check. Existing records were not checked.',{exact:true})).toBeVisible();
  await expect(page.getByText('1 message, 1 event in current app state. Disk persistence was not tested.',{exact:true})).toBeVisible();
  await expect(page.getByText('No cloud keys configured',{exact:false})).toHaveCount(0);
  expect(await page.evaluate(()=>['manus-transcript-store','manus-task-queue-store'].map(k=>localStorage.getItem(k)))).toEqual(before);
});
