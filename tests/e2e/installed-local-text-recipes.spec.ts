// Browser uses actual Web Locks, SHA-256, storage and recipe execution. The
// selected model proposal is a bounded deterministic protocol fixture.
import {expect,test,type Page} from '@playwright/test';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {dirname,isAbsolute} from 'node:path';
const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(base).origin;
const ollama='http://127.0.0.1:11985',model='qwen2.5:1.5b';
const recipe={format:'local-text/v1',name:'Reviewed counter',version:'1.0.0',steps:['count-words']},canonical=JSON.stringify(recipe),raw=JSON.stringify(recipe,null,2);
const fingerprint=createHash('sha256').update(canonical).digest('hex'),rawFingerprint=createHash('sha256').update(raw).digest('hex');
const key='manus.installed-local-text-recipes.v1';
async function plugins(page:Page){await page.goto(base);await page.getByRole('button',{name:'Plugins',exact:true}).click();return page.getByRole('region',{name:'Installed local text recipes'});}
async function install(page:Page){
  const panel=await plugins(page);
  await expect(page.getByText('Not available in this build:',{exact:true})).toBeVisible();
  await expect(page.getByText(/A saved manifest is descriptive metadata, not an installed recipe\./)).toContainText('a selected recipe task is not a permanent tool grant.');
  await panel.getByLabel('Install recipe JSON').fill(raw);await panel.getByRole('button',{name:'Review pasted installation'}).click();
  const review=panel.getByLabel('Exact installation review');await expect(review).toContainText(fingerprint);await expect(review).toContainText(rawFingerprint);
  await expect(review).toContainText('Pasted recipe');await expect(review).toContainText('publisher and source label unverified');
  const button=panel.getByRole('button',{name:'Install this reviewed recipe'});
  await button.evaluate(b=>(b as HTMLButtonElement).click());expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull();
  await button.click();await expect(panel.getByLabel('Installed recipe Reviewed counter 1.0.0')).toBeVisible();return panel;
}
async function activate(panel:ReturnType<Page['getByRole']>){
  await panel.getByRole('button',{name:'Review installed recipe'}).click();
  const review=panel.getByLabel('Exact enable review');await expect(review).toContainText(fingerprint);
  const enable=panel.getByRole('button',{name:'Enable reviewed installation for this visit'});
  await enable.evaluate(b=>(b as HTMLButtonElement).click());await expect(panel.getByLabel('Text for installed recipe')).toHaveCount(0);
  await enable.click();await expect(panel.getByLabel('Text for installed recipe')).toBeVisible();
}
async function setup(page:Page,agent=false){
  let reference='';const posts:unknown[]=[],outside:string[]=[];
  const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Content-Type'};
  await page.route('**/*',r=>{
    const req=r.request(),url=new URL(req.url());if(url.origin===origin&&['GET','HEAD'].includes(req.method()))return r.continue();
    if(agent&&url.origin===ollama){
      if(req.method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
      if(url.pathname==='/api/tags'&&req.method()==='GET')return r.fulfill({headers:cors,json:{models:[{model,name:model}]}});
      if(url.pathname==='/api/chat'&&req.method()==='POST'){
        posts.push(req.postDataJSON());if(posts.length>1){outside.push('unexpected follow-up');return r.abort();}
        const content=JSON.stringify({kind:'invoke',action:'Plugin.runSelectedRecipe',reference});
        return r.fulfill({headers:{...cors,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    outside.push(req.url());return r.abort();
  });
  await page.addInitScript(({ollama,model,agent})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],...(agent?{modelConfig:{provider:'ollama',model,baseUrl:ollama,maxTokens:128,temperature:0},providerAccessPoints:{ollama}}:{})}})),{ollama,model,agent});
  const begin=async(panel:ReturnType<Page['getByRole']>)=>{
    await panel.getByLabel('Text for installed recipe').fill('PRIVATE alpha beta gamma');
    await panel.getByRole('button',{name:'Preview installed recipe run'}).click();
    await panel.getByRole('button',{name:'Add installed recipe task to composer'}).click();
    const composer=page.getByPlaceholder('Describe your next objective...');await expect(composer).toHaveValue(/^Use Plugin\.runSelectedRecipe with reference: [a-f0-9-]{36}$/);
    reference=(await composer.inputValue()).slice(-36);expect(posts).toEqual([]);await composer.press('Enter');
    const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true}),preview=dialog.getByLabel('Exact selected recipe review');
    await expect(preview).toBeVisible();const exact=JSON.parse(await preview.inputValue());
    expect(exact.installation.fingerprint).toBe(fingerprint);expect(exact.installation.sourceKind).toBe('paste');expect(exact.input).toBe('PRIVATE alpha beta gamma');
    expect(posts).toHaveLength(1);expect(JSON.stringify(posts)).not.toMatch(/PRIVATE|Reviewed counter|count-words/);return {dialog,preview};
  };
  return {posts,outside,begin};
}
test('install exact data-only manifest, explicit visit enable and input permission; reload inactive, disable and remove',async({page})=>{
  const t=await setup(page);let panel=await install(page);
  const saved=JSON.parse(await page.evaluate(k=>localStorage.getItem(k),key)??'null');expect(saved.entries).toHaveLength(1);
  expect(saved.entries[0]).toMatchObject({manifest:canonical,fingerprint,rawFingerprint,sourceKind:'paste',disabled:false});
  await expect(panel.getByLabel('Text for installed recipe')).toHaveCount(0);await activate(panel);
  await panel.getByLabel('Text for installed recipe').fill('PRIVATE alpha beta gamma');
  await panel.getByRole('button',{name:'Preview installed recipe run'}).click();await panel.getByRole('button',{name:'Deny installed recipe run'}).click();
  await expect(panel.getByLabel('Installed recipe output')).toHaveCount(0);
  await panel.getByRole('button',{name:'Preview installed recipe run'}).click();const run=panel.getByRole('button',{name:'Approve and run installed recipe once'});
  await run.evaluate(b=>(b as HTMLButtonElement).click());await expect(panel.getByLabel('Installed recipe output')).toHaveCount(0);
  await run.click();await expect(panel.getByLabel('Installed recipe output').locator('pre')).toHaveText('4');
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).not.toContain('PRIVATE');
  panel=await plugins(page);await expect(panel.getByLabel('Text for installed recipe')).toHaveCount(0);
  await panel.getByRole('button',{name:'Disable and revoke'}).click();await expect(panel.getByLabel('Installed recipe Reviewed counter 1.0.0')).toContainText('disabled');
  const next=JSON.parse(await page.evaluate(k=>localStorage.getItem(k),key)??'null').entries[0];expect(next.generation).toBeGreaterThan(saved.entries[0].generation);
  await panel.getByRole('button',{name:'Remove installation'}).click();await expect(panel.getByLabel('Installed recipe Reviewed counter 1.0.0')).toHaveCount(0);
  expect(t.outside).toEqual([]);
});
test('a real background-tab Web Lock revocation retires pending selected recipe consent while first tab stays visible',async({page})=>{
  const t=await setup(page,true),panel=await install(page),second=await page.context().newPage();
  try{
    await second.route('**/*',r=>new URL(r.request().url()).origin===origin&&['GET','HEAD'].includes(r.request().method())?r.continue():r.abort());
    const secondPanel=await plugins(second);await expect(secondPanel.getByLabel('Installed recipe Reviewed counter 1.0.0')).toBeVisible();
    await page.bringToFront();await activate(panel);const {dialog}=await t.begin(panel);
    // Background app tab calls the actual catalog Web Locks writer in an
    // ingestion fixture. Trusted disable itself is exercised in the first case.
    expect(await page.evaluate(()=>document.visibilityState)).toBe('visible');
    await second.evaluate(async()=>{const path='/src/agent-core/plugins/installedTextRecipes.ts';const {installedRecipeInventory}=await import(path);const catalog=installedRecipeInventory(),record=(await catalog.list(()=>true))[0];await catalog.disable(record,()=>true);});
    expect(await page.evaluate(()=>document.visibilityState)).toBe('visible');await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/Output of the approved local recipe/)).toHaveCount(0);expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
  }finally{await second.close();}
});
test('the normal selected installed recipe displays actual local output after exact one-use consent and no model transfer',async({page})=>{
  const t=await setup(page,true),panel=await install(page);await activate(panel);const {dialog}=await t.begin(panel);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  // Exact final is separately shown in the Run timeline and the actual
  // conversation. Require the real conversation paragraph, not either copy.
  const exact=/^Output of the approved local recipe \(not a model response\): "4"$/;
  const answer=page.locator('p:not([aria-label="Run timeline"] p)').filter({hasText:exact});
  await expect(answer).toHaveCount(1);await expect(answer).toBeVisible();
  await expect(page.getByRole('region',{name:'Run timeline',exact:true}).locator('p').filter({hasText:exact})).toBeVisible();
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).not.toContain('PRIVATE');
});
test('explicit file picker reviews actual file bytes and digest but not a source path or executable code',async({page})=>{
  const t=await setup(page),panel=await plugins(page);
  // Real synthetic runner file path: buffer-form FileChooser.setFiles
  // produces untrusted input/change events in Playwright, which the app
  // correctly refuses. Preserve the actual browser trusted-event policy.
  const bytes=Buffer.from(raw),path=test.info().outputPath('recipe-input','Text recipe.json');
  expect(bytes.byteLength).toBeGreaterThan(0);expect(bytes.byteLength).toBeLessThanOrEqual(2048);expect(isAbsolute(path)).toBe(true);
  await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes);expect(await readFile(path)).toEqual(bytes);
  const open=page.waitForEvent('filechooser');await panel.getByRole('button',{name:'Choose local recipe file'}).click();
  const chooser=await open,input=chooser.element();
  type RecipeFixtureEvent={type:string;trusted:boolean;target:boolean;currentTarget:boolean;connected:boolean};
  const pane=await panel.elementHandle();if(!pane)throw Error('Missing installed recipe panel');
  await input.evaluate((element,pane)=>{
    if(!(element instanceof HTMLInputElement)||element.type!=='file'||element.multiple||!element.isConnected||element.getAttribute('aria-label')!=='Local recipe file'||!pane.contains(element))throw Error('Expected current installed recipe chooser input');
    const events:RecipeFixtureEvent[]=[];Object.defineProperty(element,'__recipeFixtureEvents',{value:events});
    // Passive event observation only; never edit FileList or dispatch change.
    for(const type of ['input','change'])element.addEventListener(type,e=>events.push({type:e.type,trusted:e.isTrusted,target:e.target===element,currentTarget:e.currentTarget===element,connected:element.isConnected}),{capture:true,once:true});
  },pane);
  await chooser.setFiles(path);
  expect(await input.evaluate(element=>(element as HTMLInputElement&{__recipeFixtureEvents:RecipeFixtureEvent[]}).__recipeFixtureEvents)).toEqual([
    {type:'input',trusted:true,target:true,currentTarget:true,connected:true},
    {type:'change',trusted:true,target:true,currentTarget:true,connected:true},
  ]);
  const review=panel.getByLabel('Exact installation review');await expect(review).toContainText(rawFingerprint);await expect(review).toContainText(fingerprint);await expect(review).toContainText('Text recipe.json');
  expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull();await panel.getByRole('button',{name:'Install this reviewed recipe'}).click();
  await expect(panel.getByLabel('Installed recipe Reviewed counter 1.0.0')).toBeVisible();
  const saved=JSON.parse(await page.evaluate(k=>localStorage.getItem(k),key)??'null');expect(saved.entries[0]).toMatchObject({sourceKind:'file',sourceLabel:'Text recipe.json',rawFingerprint,fingerprint});
  expect(t.outside).toEqual([]);
});
test('trusted install, enable, run and revoke clicks require the exact reachable visible disclosure',async({page})=>{
  const t=await setup(page),panel=await plugins(page);
  await panel.getByLabel('Install recipe JSON').fill(raw);await panel.getByRole('button',{name:'Review pasted installation'}).click();
  const preview=panel.getByLabel('Exact installation review').locator('pre'),approve=panel.getByRole('button',{name:'Install this reviewed recipe'});
  await expect(preview).toContainText(fingerprint);const noInstall=async()=>{await expect(approve).toBeVisible();await approve.click();expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull();};
  await preview.evaluate(el=>el.style.visibility='hidden');await noInstall();await preview.evaluate(el=>el.style.removeProperty('visibility'));
  const css=await page.addStyleTag({content:'[aria-label="Exact installation review"] pre::before{content:"unreviewed generated disclosure"}'});await noInstall();await css.evaluate(el=>{el.parentNode?.removeChild(el);});
  await preview.evaluate(el=>{el.style.height='1px';el.style.overflow='hidden';});await noInstall();await preview.evaluate(el=>{el.style.removeProperty('height');el.style.removeProperty('overflow');});
  const original=await preview.elementHandle();if(!original)throw Error('Missing exact preview');
  try{await original.evaluate(el=>el.replaceWith(el.cloneNode(true)));await noInstall();await preview.evaluate((clone,old)=>clone.replaceWith(old),original);}finally{await original.dispose();}
  // Scrollable text is allowed, including real keyboard scrolling, even
  // though its full content does not fit at once.
  await preview.evaluate(el=>{el.style.maxHeight='72px';el.style.overflow='auto';});await preview.focus();await preview.press('PageDown');
  await expect.poll(()=>preview.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);await approve.click();
  await expect(panel.getByLabel('Installed recipe Reviewed counter 1.0.0')).toBeVisible();
  await panel.getByRole('button',{name:'Review installed recipe'}).click();const enableText=panel.getByLabel('Exact enable review').locator('pre'),enable=panel.getByRole('button',{name:'Enable reviewed installation for this visit'});
  await enableText.evaluate(el=>el.style.opacity='0');await enable.click();await expect(panel.getByLabel('Text for installed recipe')).toHaveCount(0);
  await enableText.evaluate(el=>el.style.removeProperty('opacity'));await enable.click();await expect(panel.getByLabel('Text for installed recipe')).toBeVisible();
  await panel.getByLabel('Text for installed recipe').fill('PRIVATE alpha beta gamma');await panel.getByRole('button',{name:'Preview installed recipe run'}).click();
  const runText=panel.getByLabel('Exact installed recipe run review').locator('pre'),run=panel.getByRole('button',{name:'Approve and run installed recipe once'});
  await runText.evaluate(el=>{el.style.height='1px';el.style.overflow='clip';});await run.click();await expect(panel.getByLabel('Installed recipe output')).toHaveCount(0);
  await runText.evaluate(el=>{el.style.removeProperty('height');el.style.removeProperty('overflow');});await run.click();await expect(panel.getByLabel('Installed recipe output').locator('pre')).toHaveText('4');
  const row=panel.getByLabel('Installed recipe Reviewed counter 1.0.0'),stored=await page.evaluate(k=>localStorage.getItem(k),key);
  await row.locator('pre').evaluate(el=>el.style.color='transparent');await row.getByRole('button',{name:'Disable and revoke'}).click();expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBe(stored);
  await row.locator('pre').evaluate(el=>el.style.removeProperty('color'));await row.getByRole('button',{name:'Disable and revoke'}).click();
  await expect(row).toContainText('disabled');expect(t.outside).toEqual([]);
});
test('an asynchronous lock wait cannot commit after the approved exact install disclosure is hidden',async({page})=>{
  const t=await setup(page),panel=await plugins(page);await panel.getByLabel('Install recipe JSON').fill(raw);await panel.getByRole('button',{name:'Review pasted installation'}).click();
  const original=await panel.getByLabel('Exact installation review').locator('pre').elementHandle();if(!original)throw Error('Missing exact preview');
  // Hold the actual same-origin lock via a disposable QA fixture, then
  // hide the disclosure during the genuine approved queued write.
  await page.evaluate(async()=>{const fixture=window as typeof window&{releaseInstalledFixture?:()=>void};await new Promise<void>(acquired=>{
    void navigator.locks.request('manus.installed-local-text-recipes.v1.exclusive',async()=>{await new Promise<void>(release=>{fixture.releaseInstalledFixture=release;acquired();});});
  });});
  try{
    const approve=panel.getByRole('button',{name:'Install this reviewed recipe'});await approve.click();await expect(approve).toBeDisabled();
    await original.evaluate(el=>el.style.visibility='hidden');
    await page.evaluate(()=>{(window as typeof window&{releaseInstalledFixture?:()=>void}).releaseInstalledFixture?.();});
    await expect(panel.getByRole('alert')).toContainText(/changed or expired/);expect(await page.evaluate(k=>localStorage.getItem(k),key)).toBeNull();
  }finally{await page.evaluate(()=>{(window as typeof window&{releaseInstalledFixture?:()=>void}).releaseInstalledFixture?.();});await original.dispose();}
  expect(t.outside).toEqual([]);
});
