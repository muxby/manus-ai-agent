import { expect, test, type Page } from '@playwright/test';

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
async function choose(page:Page, data:ReturnType<typeof fixture>) {
  const event=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Choose manifest'}).click();
  const chooser=await event; expect(chooser.isMultiple()).toBe(false);
  await chooser.setFiles(data);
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
