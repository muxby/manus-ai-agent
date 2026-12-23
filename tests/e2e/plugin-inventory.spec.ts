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
