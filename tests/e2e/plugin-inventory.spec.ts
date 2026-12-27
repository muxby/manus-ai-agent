import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';

const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const key='manus.plugin-manifest-inventory.v1';
const manifest={name:'Local Research Notes',version:'1.4.0-beta.1',description:'Organizes references locally.'};
const fixture = (body: unknown, name='manifest.json') => ({name,mimeType:'application/json',buffer:Buffer.from(typeof body==='string'?body:JSON.stringify(body))});
async function open(page:Page) {
  const forbidden: string[]=[];
  await page.route('**/*',r=> {
    const request=r.request(), origin = new URL(request.url()).origin;
    if (origin!==new URL(url).origin || !['GET','HEAD'].includes(request.method())) { forbidden.push(request.method()+' '+origin); return r.abort(); }
    return r.continue();
  });
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[]}})));
  await page.goto(url); await page.getByRole('button',{name:'Plugins',exact:true}).click();
  return forbidden;
}
let pluginManifestFixtureOrdinal=0;
// Buffer-form FileChooser.setFiles constructs untrusted input/change in
// Playwright. Use only a real bounded synthetic file in the runner's own
// test output directory so the product receives the native trusted event.
async function syntheticManifestPath(data:ReturnType<typeof fixture>){
  expect(data.buffer.byteLength).toBeGreaterThan(0);expect(data.buffer.byteLength).toBeLessThanOrEqual(65_537);
  expect(data.name).toMatch(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/);
  const path=test.info().outputPath('manifest-input',String(++pluginManifestFixtureOrdinal),data.name);
  expect(isAbsolute(path)).toBe(true);
  await mkdir(dirname(path),{recursive:true});await writeFile(path,data.buffer);
  expect(await readFile(path)).toEqual(data.buffer);return path;
}
type OwnedManifestEvent=Readonly<{type:string;trusted:boolean;target:boolean;currentTarget:boolean;connected:boolean}>;
async function choose(page:Page, data:ReturnType<typeof fixture>) {
  const event=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Choose manifest'}).click();
  const chooser=await event; expect(chooser.isMultiple()).toBe(false);
  const pane=await page.getByRole('region',{name:'Local manifest inventory'}).elementHandle();
  if(!pane)throw Error('Expected exact current plugin inventory pane');
  await chooser.element().evaluate((el,host)=>{
    const input=el as HTMLInputElement&{__manifestFixtureEvents?:OwnedManifestEvent[]};
    if(!(input instanceof HTMLInputElement)||input.type!=='file'||input.multiple||!input.isConnected||
      input.getAttribute('aria-label')!=='Plugin manifest JSON'||!host.contains(input))throw Error('Expected live owned manifest chooser input');
    const events:OwnedManifestEvent[]=[];Object.defineProperty(input,'__manifestFixtureEvents',{value:events});
    // Observe the exact DOM event before the production bubble listener
    // removes the input. Never read/mutate the FileList or dispatch change.
    for(const type of ['input','change'])input.addEventListener(type,e=>events.push({type:e.type,trusted:e.isTrusted,
      target:e.target===input,currentTarget:e.currentTarget===input,connected:input.isConnected}),{capture:true,once:true});
  },pane);
  await chooser.setFiles(await syntheticManifestPath(data));
  expect(await chooser.element().evaluate(el=>(el as HTMLInputElement&{__manifestFixtureEvents:OwnedManifestEvent[]}).__manifestFixtureEvents)).toEqual([
    {type:'input',trusted:true,target:true,currentTarget:true,connected:true},
    {type:'change',trusted:true,target:true,currentTarget:true,connected:true},
  ]);
}
test('local chooser → preview → save → reload → remove stores only declared metadata',async({page})=>{
  const network = await open(page);
  await expect(page.getByText('No manifests saved on this device.')).toBeVisible();
  await expect(page.getByRole('button',{name:/^install$|load unpacked/i})).toHaveCount(0);
  await expect(page.getByText('Not available in this build:')).toBeVisible();
  const file=fixture({...manifest,entryPoint:'local-module.js',permissions:['files'],homepage:'https://example.invalid/not-fetched',extraNote:'NOT_SAVED'},'chosen-local-file.json');
  // Hold the exact synthetic manifest read to observe the real busy state.
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer, prior=Object.getOwnPropertyDescriptor(File.prototype,'arrayBuffer');
    let release!:()=>void;
    const held=new Promise<void>(resolve=>{release=resolve;});
    Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,value:function(this:File){
      return this.name==='chosen-local-file.json' ? held.then(()=>original.call(this)) : original.call(this);
    }});
    Object.defineProperty(window,'__releasePluginReadFixture',{configurable:true,value:()=>{
      if(prior)Object.defineProperty(File.prototype,'arrayBuffer',prior);else Reflect.deleteProperty(File.prototype,'arrayBuffer');
      release();Reflect.deleteProperty(window,'__releasePluginReadFixture');
    }});
  });
  await choose(page,file);
  await expect(page.getByText('Reading selected manifest…',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Refresh saved manifests'})).toBeDisabled();
  await page.evaluate(()=>Reflect.get(window,'__releasePluginReadFixture')());
  await expect(page.getByText('Preview · not saved')).toBeVisible();
  await expect(page.getByRole('button',{name:'Refresh saved manifests'})).toBeDisabled();
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull();
  await page.getByRole('button',{name:'Discard preview'}).click();
  await expect(page.getByText('No manifests saved on this device.')).toBeVisible();
  await choose(page,file); await page.getByRole('button',{name:'Save metadata'}).click();
  await expect(page.getByText('Metadata saved on this device. No plugin was installed.')).toBeVisible();
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest]});
  await choose(page,file); await page.getByRole('button',{name:'Save metadata'}).click();
  await expect(page.getByRole('alert')).toContainText('already saved');
  await page.reload(); await page.getByRole('button',{name:'Plugins',exact:true}).click();
  const row=page.getByRole('listitem').filter({hasText:manifest.name});
  await expect(row).toContainText(manifest.description); await expect(row).toContainText(manifest.version);
  await row.getByRole('button',{name:/Remove metadata/}).click(); await expect(page.getByText('No manifests saved on this device.')).toBeVisible();
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull();
  expect(network).toEqual([]);
});

test('invalid, oversize and unreadable local saves do not claim a plugin exists',async({page})=>{
  const network=await open(page);
  for(const [data, message] of [
    [fixture('{'),'UTF-8 JSON'], [fixture(' '.repeat(65537)),'64 KiB'], [fixture({...manifest,version:'latest'}),'semantic version'],
    [fixture('{}','entries.zip'),'.json manifest'],
  ] as const) {
    await choose(page,data); await expect(page.getByRole('alert')).toContainText(message);
    await expect(page.getByRole('button',{name:'Save metadata'})).toHaveCount(0);
  }
  await page.evaluate(k=>{
    const real=Storage.prototype.setItem;
    Storage.prototype.setItem=function(name,value){if(name===k) throw new DOMException('Quota exceeded.','QuotaExceededError'); real.call(this,name,value);};
  },key);
  await choose(page,fixture(manifest)); await page.getByRole('button',{name:'Save metadata'}).click();
  await expect(page.getByRole('alert')).toContainText('No changes were saved');
  await expect(page.getByText('No manifests saved on this device.')).toBeVisible();
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull(); expect(network).toEqual([]);
});

test('refresh retries a transient inventory read failure without reopening or changing saved metadata',async({page})=>{
  const expected=JSON.stringify({version:1,entries:[manifest]});
  await page.addInitScript(({key,expected})=>{
    const get=Storage.prototype.getItem, set=Storage.prototype.setItem, remove=Storage.prototype.removeItem;
    set.call(localStorage,key,expected);
    const fixture={blocked:true,reads:0,writes:0,raw:()=>get.call(localStorage,key)};
    Object.defineProperty(window,'__pluginRefreshFixture',{value:fixture});
    Storage.prototype.getItem=function(name){
      if(this===localStorage&&name===key){fixture.reads++;if(fixture.blocked)throw new DOMException('Synthetic read failure','SecurityError');}
      return get.call(this,name);
    };
    Storage.prototype.setItem=function(name,value){if(this===localStorage&&name===key)fixture.writes++;return set.call(this,name,value);};
    Storage.prototype.removeItem=function(name){if(this===localStorage&&name===key)fixture.writes++;return remove.call(this,name);};
  },{key,expected});
  const network=await open(page);
  let navigations=0,choosers=0;
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations++;});
  page.on('filechooser',()=>{choosers++;});
  const refresh=page.getByRole('button',{name:'Refresh saved manifests'});
  const transfer=page.getByRole('button',{name:'Transfer inventory'});
  const success='Saved manifests refreshed from local storage. No metadata was changed.';
  const observed=()=>page.evaluate(()=>{
    const x=(window as any).__pluginRefreshFixture;
    return {reads:x.reads,writes:x.writes,raw:x.raw()};
  });
  await expect(page.getByRole('alert')).toContainText('Local storage is unavailable');
  await expect(refresh).toBeEnabled();await expect(transfer).toBeDisabled();
  const before=await observed();expect(before.reads).toBeGreaterThan(0);
  await refresh.click();
  await expect(page.getByRole('alert')).toContainText('Local storage is unavailable');
  await expect(page.getByText(success,{exact:true})).toHaveCount(0);
  expect(await observed()).toEqual({reads:before.reads+1,writes:0,raw:expected});
  await page.evaluate(()=>{(window as any).__pluginRefreshFixture.blocked=false;});
  await refresh.click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(success,{exact:true})).toBeVisible();
  const row=page.getByRole('listitem').filter({hasText:manifest.name});
  await expect(row).toContainText(manifest.description);
  await expect(row.getByRole('button',{name:/Edit metadata/})).toBeEnabled();
  await expect(row.getByRole('button',{name:/Remove metadata/})).toBeEnabled();
  await expect(transfer).toBeEnabled();
  expect(await observed()).toEqual({reads:before.reads+2,writes:0,raw:expected});
  // A later passive storage notification can fail again. The earlier green
  // refresh notice must disappear rather than conflict with this read error.
  await page.evaluate(key=>{
    (window as any).__pluginRefreshFixture.blocked=true;
    window.dispatchEvent(new StorageEvent('storage',{key,storageArea:localStorage}));
  },key);
  await expect(page.getByRole('alert')).toContainText('Local storage is unavailable');
  await expect(page.getByText(success,{exact:true})).toHaveCount(0);
  await expect(transfer).toBeDisabled();await expect(refresh).toBeEnabled();
  expect(await observed()).toEqual({reads:before.reads+3,writes:0,raw:expected});
  await page.evaluate(()=>{(window as any).__pluginRefreshFixture.blocked=false;});
  await refresh.click();await expect(page.getByText(success,{exact:true})).toBeVisible();
  await expect(row).toContainText(manifest.description);
  expect(await observed()).toEqual({reads:before.reads+4,writes:0,raw:expected});
  expect(navigations).toBe(0);expect(choosers).toBe(0);expect(network).toEqual([]);
});

test('edit saved metadata → cancel, validation, update and reload without source mutation',async({page})=>{
  const network = await open(page);
  const file=fixture({...manifest,entryPoint:'unused.js',homepage:'https://fixture.invalid/never-loaded'});
  await choose(page,file);
  await page.getByRole('button',{name:'Save metadata'}).click();
  const edit=()=>page.getByRole('button',{name:'Edit metadata for '+manifest.name+' '+manifest.version,exact:true}).click();
  await edit();
  const form=page.getByRole('form',{name:'Edit saved metadata'});
  await expect(form).toBeVisible();
  await form.getByLabel('Name',{exact:true}).fill('Discarded draft');
  await form.getByRole('button',{name:'Cancel edit'}).click();
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest]});
  await edit();
  await form.getByLabel('Version',{exact:true}).fill('latest');
  await form.getByRole('button',{name:'Update saved metadata'}).click();
  await expect(page.getByRole('alert')).toContainText('semantic version');
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest]});
  const updated={name:'Renamed local reference',version:'2.1.0',description:'Only the saved reference changed.'};
  await form.getByLabel('Name',{exact:true}).fill(updated.name);
  await form.getByLabel('Version',{exact:true}).fill(updated.version);
  await form.getByLabel('Description',{exact:true}).fill(updated.description);
  await form.getByRole('button',{name:'Update saved metadata'}).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText('Saved metadata updated on this device. The original file was not changed.')).toBeVisible();
  await page.reload(); await page.getByRole('button',{name:'Plugins',exact:true}).click();
  await expect(page.getByRole('listitem').filter({hasText:updated.name})).toContainText(updated.description);
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[updated]});
  // Reopening the same untouched source fixture previews its original metadata.
  await choose(page,file);
  await expect(page.getByLabel('Manifest preview')).toContainText(manifest.description);
  await expect(page.getByLabel('Manifest preview')).toContainText(manifest.name);
  await page.getByRole('button',{name:'Discard preview'}).click();
  await page.getByRole('button',{name:'Remove metadata for '+updated.name+' '+updated.version}).click();
  await expect(page.getByText('No manifests saved on this device.')).toBeVisible();
  expect(network).toEqual([]);
});

test('saved metadata edit cannot overwrite duplicates or newer records',async({page})=>{
  const network=await open(page);
  const other={...manifest,version:'2.0.0'};
  for(const row of [manifest,other]) {await choose(page,fixture(row));await page.getByRole('button',{name:'Save metadata'}).click();}
  await page.getByRole('button',{name:'Edit metadata for '+manifest.name+' '+manifest.version,exact:true}).click();
  const form=page.getByRole('form',{name:'Edit saved metadata'});
  await form.getByLabel('Version',{exact:true}).fill(other.version);
  await form.getByRole('button',{name:'Update saved metadata'}).click();
  await expect(page.getByRole('alert')).toContainText('already saved');
  const fresh={...manifest,description:'Updated from another view'};
  await form.getByLabel('Version',{exact:true}).fill(manifest.version);
  // Simulate a different window modifying this record after the form was opened.
  await page.evaluate(({key,entries})=>{
    localStorage.setItem(key,JSON.stringify({version:1,entries}));
    const set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
    const writes={count:0};Object.defineProperty(window,'__pluginStaleRefreshWrites',{value:writes});
    Storage.prototype.setItem=function(name,value){if(this===localStorage&&name===key)writes.count++;return set.call(this,name,value);};
    Storage.prototype.removeItem=function(name){if(this===localStorage&&name===key)writes.count++;return remove.call(this,name);};
  },{key,entries:[fresh,other]});
  const refresh=page.getByRole('button',{name:'Refresh saved manifests'});
  await expect(refresh).toBeDisabled();
  await form.getByLabel('Description',{exact:true}).fill('Stale overwrite');
  await form.getByRole('button',{name:'Update saved metadata'}).click();
  await expect(page.getByRole('alert')).toContainText('changed or was removed');
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[fresh,other]});
  await form.getByRole('button',{name:'Cancel edit'}).click();
  await expect(refresh).toBeEnabled();
  let navigations=0;page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations++;});
  await refresh.click();
  await expect(page.getByText('Saved manifests refreshed from local storage. No metadata was changed.',{exact:true})).toBeVisible();
  await expect(page.getByText(fresh.description,{exact:true})).toBeVisible();
  await expect(page.getByText(manifest.description,{exact:true})).toHaveCount(1); // The other version remains untouched.
  expect(await page.evaluate(k=>({saved:JSON.parse(localStorage.getItem(k)!),writes:(window as any).__pluginStaleRefreshWrites.count}),key))
    .toEqual({saved:{version:1,entries:[fresh,other]},writes:0});
  expect(navigations).toBe(0);expect(network).toEqual([]);
});

// Transfer remains strictly metadata-only; the file, preview and confirmation
// are all visible application interactions, never runtime plugin registration.
const inventoryBackup=(entries:unknown[])=>({format:'manus-plugin-inventory',version:1,entries});
test('explicit plugin inventory backup and import preview merge only new inert metadata',async({page})=>{
  const network=await open(page);
  await choose(page,fixture({...manifest,entryPoint:'ignored.js',privateKey:'IGNORED_PRIVATE_FIELD'}));
  await page.getByRole('button',{name:'Save metadata'}).click();
  await page.getByRole('button',{name:'Transfer inventory'}).click();
  const dialog=page.getByRole('dialog',{name:'Transfer manifest inventory'});
  // The underlying action remains disabled for the entire active transfer.
  const refresh=page.locator('button').filter({hasText:/^Refresh saved manifests$/});
  await expect(dialog).toBeVisible();await expect(refresh).toBeDisabled();
  const payload=await dialog.getByLabel('Inventory export JSON').inputValue();
  expect(JSON.parse(payload)).toEqual(inventoryBackup([manifest]));
  expect(payload).not.toMatch(/ignored\.js|IGNORED_PRIVATE_FIELD|entryPoint/);
  const downloaded=page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Download inventory JSON'}).click();
  const download=await downloaded;expect(download.suggestedFilename()).toBe('manus-plugin-inventory.json');
  expect(JSON.parse(await (await import('node:fs/promises')).readFile((await download.path())!,'utf-8'))).toEqual(inventoryBackup([manifest]));
  await dialog.getByRole('button',{name:'Import inventory JSON'}).click();
  const row={name:'Second reference',version:'2.0.0',description:'Inert <img src="https://fixture.invalid/not-loaded"> text.'};
  const picker=dialog.getByLabel('Choose inventory backup JSON');
  const data=fixture(inventoryBackup([manifest,row]),'inventory.json');
  await picker.setInputFiles(data);
  const preview=dialog.getByLabel('Inventory import preview');
  await expect(preview).toContainText('1 new · 1 identical already saved');
  await expect(preview.getByRole('list',{name:'Metadata to add'})).toContainText(row.description);
  await expect(preview.locator('img')).toHaveCount(0);
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest]});
  await dialog.getByRole('button',{name:'Discard inventory preview'}).click();
  await expect(preview).toHaveCount(0);
  await picker.setInputFiles(data);
  await dialog.getByRole('button',{name:'Add new metadata'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  await expect(page.getByText('Added 1 new metadata entry. No plugin was installed.')).toBeVisible();
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest,row]});
  await page.reload();await page.getByRole('button',{name:'Plugins',exact:true}).click();
  await expect(page.getByRole('listitem').filter({hasText:row.name})).toContainText(row.description);
  expect(network).toEqual([]);
});

test('inventory transfer rejects executable fields, conflicting identities and stale preview without writes',async({page})=>{
  const network=await open(page);
  await choose(page,fixture(manifest));await page.getByRole('button',{name:'Save metadata'}).click();
  await page.getByRole('button',{name:'Transfer inventory'}).click();
  const dialog=page.getByRole('dialog',{name:'Transfer manifest inventory'});
  await dialog.getByRole('button',{name:'Import inventory JSON'}).click();
  const picker=dialog.getByLabel('Choose inventory backup JSON');
  const row={name:'Local other',version:'2.0.0',description:'No hidden fields.'};
  await picker.setInputFiles(fixture(inventoryBackup([{...row,entrypoint:'invalid.js'}])));
  await expect(dialog.getByRole('alert')).toContainText('only name');
  await expect(dialog.getByRole('button',{name:'Add new metadata'})).toHaveCount(0);
  await picker.setInputFiles(fixture(inventoryBackup([row,{...manifest,description:'Conflict'}])));
  await expect(dialog.getByRole('alert')).toContainText('conflicts');
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest]});
  await picker.setInputFiles(fixture(inventoryBackup([row])));
  await expect(dialog.getByLabel('Inventory import preview')).toContainText('1 new');
  const unrelated={name:'A newer record',version:'5.0.0',description:'Preserve newer storage.'};
  await page.evaluate(({k,manifest,unrelated})=>localStorage.setItem(k,JSON.stringify({version:1,entries:[manifest,unrelated]})),{k:key,manifest,unrelated});
  await dialog.getByRole('button',{name:'Add new metadata'}).click();
  await expect(dialog.getByRole('alert')).toContainText('changed since preview');
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest,unrelated]});
  await expect(dialog.getByRole('button',{name:'Add new metadata'})).toHaveCount(0);
  expect(network).toEqual([]);
});

// New-only strict browser fixtures. Existing manifest/transfer cases above
// are byte-for-byte unchanged. All selected files are synthetic payloads.
test.describe('Owned single-manifest chooser and cancel read',()=>{
  test.use({serviceWorkers:'block'});
  const A='manifest-owner-fixture-a',B='manifest-owner-fixture-b';
  const oldItem={name:'Retired manifest fixture',version:'9.0.0',description:'Never save this old review.'};
  const newItem={name:'Fresh manifest fixture',version:'10.0.0',description:'Current visible metadata only.'};
  const initial=JSON.stringify({version:1,entries:[manifest]});
  const chooseButton=(page:Page)=>page.getByRole('button',{name:'Choose manifest',exact:true});
  const preview=(page:Page)=>page.getByLabel('Manifest preview');
  const save=(page:Page)=>page.getByRole('button',{name:'Save metadata',exact:true});
  const stored=(page:Page)=>page.evaluate(k=>localStorage.getItem(k),key);
  const paint=(page:Page)=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  async function openOwned(page:Page){
    const origin=new URL(url).origin,attempted:string[]=[],unexpected:string[]=[];let staticCount=0;
    const local=(address:string,method:string)=>{
      const target=new URL(address);let path:string;
      try{path=decodeURIComponent(target.pathname);}catch{return false;}
      return target.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/+api(?:\/|$)/i.test(path)&&
        !path.split('/').some(part=>part==='.'||part==='..')&&!/[ %\\\x00-\x1f\x7f]/.test(path);
    };
    page.context().on('request',request=>{
      const target=new URL(request.url());if(!['http:','https:'].includes(target.protocol))return;
      if(local(target.href,request.method()))staticCount++;else attempted.push('nonstatic');
    });
    await page.context().route('**/*',route=>{const r=route.request();if(local(r.url(),r.method()))return route.continue();unexpected.push('context');return route.abort();});
    await page.route('**/*',route=>{const r=route.request();if(local(r.url(),r.method()))return route.continue();unexpected.push('page');return route.abort();});
    await page.addInitScript(({A,B,key,initial})=>{
      localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[]}}));
      localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{sessions:[{id:A,title:'Manifest owner A',status:'idle',timestamp:1},
        {id:B,title:'Manifest owner B',status:'idle',timestamp:2}],currentSessionId:A}}));
      localStorage.setItem(key,initial);
    },{A,B,key,initial});
    await page.goto(url);await page.getByRole('button',{name:'Plugins',exact:true}).click();
    await expect(chooseButton(page)).toBeEnabled();expect(await stored(page)).toBe(initial);
    return {attempted,unexpected,staticCount:()=>staticCount};
  }
  function offline(network:Awaited<ReturnType<typeof openOwned>>){expect(network.attempted).toEqual([]);expect(network.unexpected).toEqual([]);expect(network.staticCount()).toBeGreaterThan(0);}
  async function holdRead(page:Page){
    await page.evaluate(()=>{
      const original=File.prototype.arrayBuffer,prior=Object.getOwnPropertyDescriptor(File.prototype,'arrayBuffer');
      let release!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve;});
      const state={reads:0,returned:null as ArrayBuffer|null,release:()=>{if(prior)Object.defineProperty(File.prototype,'arrayBuffer',prior);else Reflect.deleteProperty(File.prototype,'arrayBuffer');release();}};
      (window as any).__ownedManifestRead=state;
      Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,value:function(this:File){
        if(this.name!=='held-owned-manifest.json')return original.call(this);
        state.reads++;return wait.then(()=>original.call(this)).then(data=>{state.returned=data;return data;});
      }});
    });
  }
  async function startHeld(page:Page){
    await holdRead(page);await choose(page,fixture(oldItem,'held-owned-manifest.json'));
    await expect(page.getByText('Reading selected manifest…',{exact:true})).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>(window as any).__ownedManifestRead.reads)).toBe(1);
    await expect(chooseButton(page)).toBeDisabled();
  }
  async function releaseHeld(page:Page){
    await page.evaluate(()=>(window as any).__ownedManifestRead.release());
    await expect.poll(()=>page.evaluate(()=>{const x=(window as any).__ownedManifestRead;return !!x.returned&&new Uint8Array(x.returned).every(b=>b===0);})).toBe(true);
    await expect(chooseButton(page)).toBeEnabled();await expect(preview(page)).toHaveCount(0);await expect(save(page)).toHaveCount(0);
    expect(await stored(page)).toBe(initial);
  }
  async function fresh(page:Page){
    await choose(page,fixture(newItem));await expect(preview(page)).toContainText(newItem.name);
    expect(await stored(page)).toBe(initial);
  }
  async function aba(page:Page,mode:'view'|'session'){
    await page.evaluate(async({mode,A,B})=>{
      const path='/src/store/useAgentStore.ts';const {useAgentStore}=await import(path);const state=useAgentStore.getState();
      if(mode==='view'){state.setView('workspace');state.setView('plugins');}else{state.setCurrentSession(B);state.setCurrentSession(A);}
    },{mode,A,B});await paint(page);
  }

  test('cancel held manifest read clears local review, retains one read lease, and permits unrelated saved inventory work',async({page})=>{
    const network=await openOwned(page);await startHeld(page);
    const refresh=page.getByRole('button',{name:'Refresh saved manifests'});await expect(refresh).toBeDisabled();
    await page.getByRole('button',{name:'Cancel read',exact:true}).click();
    await expect(page.getByText('Manifest read cancelled locally. No metadata was saved.')).toBeVisible();
    await expect(preview(page)).toHaveCount(0);await expect(save(page)).toHaveCount(0);await expect(chooseButton(page)).toBeDisabled();
    await expect(page.getByRole('region',{name:'Local manifest inventory'}).getByRole('note')).toContainText('previous local manifest read is still finishing');
    await expect(refresh).toBeEnabled();await expect(page.getByRole('button',{name:'Transfer inventory'})).toBeEnabled();
    await refresh.click();await expect(page.getByText('Saved manifests refreshed from local storage. No metadata was changed.')).toBeVisible();
    expect(await stored(page)).toBe(initial);await releaseHeld(page);await fresh(page);
    await save(page).click();expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest,newItem]});
    offline(network);
  });
  for(const mode of ['view-aba','remount'] as const)test(`${mode} retires a held read without releasing its unsettled slot or saving stale metadata`,async({page})=>{
    const network=await openOwned(page);await startHeld(page);
    if(mode==='view-aba')await aba(page,'view');
    else{await page.getByRole('button',{name:'Back to workspace'}).click();await expect(page.getByRole('heading',{name:'Plugin Manager'})).toHaveCount(0);
      await page.getByRole('button',{name:'Plugins',exact:true}).click();}
    await expect(page.getByRole('heading',{name:'Plugin Manager'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Cancel read',exact:true})).toHaveCount(0);
    await expect(chooseButton(page)).toBeDisabled();await expect(page.getByRole('region',{name:'Local manifest inventory'}).getByRole('note')).toContainText('previous local manifest read is still finishing');
    await expect(page.getByRole('button',{name:'Refresh saved manifests'})).toBeEnabled();expect(await stored(page)).toBe(initial);
    await releaseHeld(page);await fresh(page);await page.getByRole('button',{name:'Discard preview'}).click();expect(await stored(page)).toBe(initial);offline(network);
  });
  test('each manifest picker has a fresh identity; session ABA retires old chooser without reading its file',async({page})=>{
    const network=await openOwned(page);
    await page.evaluate(()=>{
      const original=File.prototype.arrayBuffer;const x={oldReads:0};(window as any).__ownedChooser=x;
      File.prototype.arrayBuffer=function(this:File){if(this.name==='retired-chooser.json')x.oldReads++;return original.call(this);};
    });
    const firstEvent=page.waitForEvent('filechooser');await chooseButton(page).click();const first=await firstEvent,oldInput=first.element();
    expect(await oldInput.evaluate(el=>el.isConnected)).toBe(true);
    await aba(page,'session');await expect(chooseButton(page)).toBeEnabled();expect(await oldInput.evaluate(el=>el.isConnected)).toBe(false);
    // Chromium may refuse a detached chooser before dispatching change. No
    // product FileList authority remains in either case.
    try{await first.setFiles(await syntheticManifestPath(fixture(oldItem,'retired-chooser.json')),{timeout:2000});}
    catch(error){expect(String(error)).toMatch(/detached|not attached|not connected|timeout/i);}
    expect(await page.evaluate(()=>(window as any).__ownedChooser.oldReads)).toBe(0);await expect(preview(page)).toHaveCount(0);
    const secondEvent=page.waitForEvent('filechooser');await chooseButton(page).click();const second=await secondEvent;
    expect(await second.element().evaluate((el,old)=>el!==old,oldInput)).toBe(true);
    await page.getByRole('button',{name:'Cancel selection',exact:true}).click();expect(await second.element().evaluate(el=>el.isConnected)).toBe(false);
    await fresh(page);expect(await stored(page)).toBe(initial);offline(network);
  });
  test('reentrant manifest metadata getter retires owner before any file bytes are read',async({page})=>{
    const network=await openOwned(page);
    await page.evaluate(async()=>{
      const path='/src/store/useAgentStore.ts';const {useAgentStore}=await import(path);
      const originalName=Object.getOwnPropertyDescriptor(File.prototype,'name')!,read=File.prototype.arrayBuffer,item=FileList.prototype.item;
      const state={transitioned:false,reads:0};(window as any).__manifestGetter=state;
      FileList.prototype.item=function(index:number){
        const file=item.call(this,index);
        if(file&&originalName.get!.call(file)==='reentrant-owner-manifest.json'&&!Object.hasOwn(file,'name')){
          // The actual selected File is instrumented only when the product
          // consumes its real FileList item. Native chooser plumbing cannot
          // trigger the synthetic metadata getter before product receipt.
          Object.defineProperty(file,'name',{configurable:true,get(){
            const name=originalName.get!.call(file);
            if(!state.transitioned){state.transitioned=true;const s=useAgentStore.getState();s.setView('workspace');s.setView('plugins');}
            return name;
          }});
          Object.defineProperty(file,'arrayBuffer',{configurable:true,value:function(this:File){state.reads++;return read.call(this);}});
        }
        return file;
      };
    });
    await choose(page,fixture(oldItem,'reentrant-owner-manifest.json'));await paint(page);
    expect(await page.evaluate(()=>(window as any).__manifestGetter)).toEqual({transitioned:true,reads:0});
    await expect(chooseButton(page)).toBeEnabled();await expect(preview(page)).toHaveCount(0);await expect(save(page)).toHaveCount(0);
    expect(await stored(page)).toBe(initial);await fresh(page);offline(network);
  });
  for(const phase of ['raw-read','setter-getter'] as const)test(`storage ${phase} ABA retires the exact visible review before any new write`,async({page})=>{
    const network=await openOwned(page);await choose(page,fixture(oldItem));await expect(preview(page)).toContainText(oldItem.name);
    await page.evaluate(async({key,phase})=>{
      const path='/src/store/useAgentStore.ts';const {useAgentStore}=await import(path);
      const storage=localStorage,get=Object.getOwnPropertyDescriptor(Storage.prototype,'getItem')!,
        set=Object.getOwnPropertyDescriptor(Storage.prototype,'setItem')!;
      const read=get.value as Storage['getItem'],write=set.value as Storage['setItem'];
      const state={transitioned:false,reviewReads:0,writes:0,writeGetter:false,
        raw:()=>read.call(storage,key),restore:()=>{
          Object.defineProperty(Storage.prototype,'getItem',get);
          Object.defineProperty(Storage.prototype,'setItem',set);
        }};
      (window as any).__manifestGuardedStorage=state;
      const retire=()=>{
        if(state.transitioned)return;
        state.transitioned=true;
        const live=useAgentStore.getState();live.setView('workspace');live.setView('plugins');
      };
      Object.defineProperty(Storage.prototype,'getItem',{...get,value:function(this:Storage,name:string){
        const raw=read.call(this,name);
        if(this===storage&&name===key&&!state.transitioned){
          state.reviewReads++;if(phase==='raw-read')retire();
        }
        return raw;
      }});
      const observedWrite=function(this:Storage,name:string,value:string){
        if(this===storage&&name===key)state.writes++;
        return write.call(this,name,value);
      };
      if(phase==='setter-getter')Object.defineProperty(Storage.prototype,'setItem',{
        configurable:true,enumerable:set.enumerable,get:function(this:Storage){
          if(this===storage&&state.reviewReads>0&&!state.transitioned){state.writeGetter=true;retire();}
          return observedWrite;
        }
      });
      else Object.defineProperty(Storage.prototype,'setItem',{...set,value:observedWrite});
    },{key,phase});
    // No raw inventory read by the fixture while the guard is armed.
    expect(await page.evaluate(()=>(window as any).__manifestGuardedStorage.transitioned)).toBe(false);
    await save(page).click();await paint(page);
    const outcome=await page.evaluate(()=>{
      const x=(window as any).__manifestGuardedStorage;
      const result={transitioned:x.transitioned,reviewReads:x.reviewReads,writes:x.writes,writeGetter:x.writeGetter,raw:x.raw()};
      x.restore();return result;
    });
    expect(outcome).toEqual({transitioned:true,reviewReads:1,writes:0,writeGetter:phase==='setter-getter',raw:initial});
    await expect(preview(page)).toHaveCount(0);await expect(save(page)).toHaveCount(0);
    expect(await stored(page)).toBe(initial);await fresh(page);await save(page).click();
    expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest,newItem]});offline(network);
  });
  test('changed visible preview fields cannot save the hidden earlier metadata',async({page})=>{
    const network=await openOwned(page);await choose(page,fixture(oldItem));await expect(preview(page)).toContainText(oldItem.description);
    await preview(page).getByText(oldItem.description,{exact:true}).evaluate(el=>{el.textContent='Unexpected different visible description.';});
    await save(page).click();
    await expect(preview(page)).toHaveCount(0);await expect(save(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('The selected manifest review changed. Choose it again. No metadata was saved.');
    expect(await stored(page)).toBe(initial);await fresh(page);offline(network);
  });
  test('simulated host hide/restore retires unsaved preview and old Save cannot write',async({page})=>{
    const network=await openOwned(page);await choose(page,fixture(oldItem));await expect(preview(page)).toContainText(oldItem.name);
    const retiredSave=(await save(page).elementHandle())!;
    await page.evaluate(()=>{
      // Simulate host visibility notification; this is not a physical desktop
      // test and does not inject any file or selection state.
      Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));
    });await paint(page);
    await expect(preview(page)).toHaveCount(0);await expect(save(page)).toHaveCount(0);
    await retiredSave.evaluate(el=>(el as HTMLButtonElement).click());expect(await stored(page)).toBe(initial);
    await fresh(page);await save(page).click();expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[manifest,newItem]});offline(network);
  });
});
