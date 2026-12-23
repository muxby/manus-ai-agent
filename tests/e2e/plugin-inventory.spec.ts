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
  await choose(page,file);
  await expect(page.getByText('Preview · not saved')).toBeVisible();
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
  await page.evaluate(({key,entries})=>localStorage.setItem(key,JSON.stringify({version:1,entries})),{key,entries:[fresh,other]});
  await form.getByLabel('Description',{exact:true}).fill('Stale overwrite');
  await form.getByRole('button',{name:'Update saved metadata'}).click();
  await expect(page.getByRole('alert')).toContainText('changed or was removed');
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!),key)).toEqual({version:1,entries:[fresh,other]});
  await form.getByRole('button',{name:'Cancel edit'}).click();
  await page.reload(); await page.getByRole('button',{name:'Plugins',exact:true}).click();
  await expect(page.getByText(fresh.description,{exact:true})).toBeVisible();
  expect(network).toEqual([]);
});
