import {expect,test,type Page} from '@playwright/test';
import {createHash} from 'node:crypto';
const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
const provider='http://127.0.0.1:11987',skey='manus-workflow-review-schedules-v1',pkey='manus-workflow-presets-v1';
const preset='Review lines',diagram=JSON.stringify({version:1,
 nodes:['UserMessage','TrimNonblankLines'].map((type,i)=>({id:'n'+i,type,position:{x:25,y:50+i*80},data:{label:type}})),edges:[{id:'edge',source:'n0',target:'n1'}]});
const inventory=JSON.stringify({version:1,entries:[{name:preset,diagram}]});
async function setup(page:Page,armed=false,kind:'ollama'|'openai'='ollama'){
  const posts:string[]=[];
  await page.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());if(u.origin===origin)return r.continue();
    if(req.method()==='POST')posts.push(u.origin+u.pathname);
    if(u.origin===provider&&u.pathname==='/api/tags')return r.fulfill({headers:{'access-control-allow-origin':origin},json:{models:[{name:'workflow-fixture'}]}});
    return r.abort();
  });
  const now=Date.now(),initial=armed?JSON.stringify({version:1,entries:[{id:'12345678-1234-4234-8234-123456789abc',preset,
    diagramDigest:createHash('sha256').update(diagram).digest('hex'),createdAt:now-120000,due:now-60000}]}):null;
  await page.addInitScript(({skey,pkey,inventory,initial,provider,kind})=>{
    if(localStorage.getItem('ai-agent-settings')===null)localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:kind,model:'workflow-fixture',baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}
    }}));
    if(localStorage.getItem(pkey)===null)localStorage.setItem(pkey,inventory);
    if(initial&&localStorage.getItem(skey)===null)localStorage.setItem(skey,initial);
  },{skey,pkey,inventory,initial,provider,kind});
  await page.goto(url);return posts;
}
test('schedule requires an explicit enable, survives reopening and can only prepare a fresh review form',async({page})=>{
  const posts=await setup(page);
  await page.getByRole('button',{name:'Workflow reminders',exact:true}).click();
  await page.getByLabel('Preset for reminder').selectOption(preset);
  const choice=await page.evaluate(()=>{
    const d=new Date(Date.now()+120000);
    return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  });
  await page.getByLabel('Local reminder time').fill(choice);
  await page.getByRole('button',{name:'Review reminder settings'}).click();
  await expect(page.getByRole('button',{name:'Enable this reminder'})).toBeVisible();
  expect(await page.evaluate(key=>localStorage.getItem(key),skey)).toBeNull();
  await page.getByRole('button',{name:'Enable this reminder'}).click();
  await expect(page.getByText('Review reminder enabled. No workflow was run.')).toBeVisible();
  const entry=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!).entries[0],skey);
  expect(Object.keys(entry).sort()).toEqual(['createdAt','diagramDigest','due','id','preset'].sort());
  await page.clock.setFixedTime(new Date(entry.due+60_000));await page.reload();
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  await expect(page.getByText(/Due for review/)).toBeVisible();
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  await page.getByRole('button',{name:'Choose due preset for review'}).click();
  await expect(page.getByLabel('Saved text workflow preset')).toHaveValue(preset);
  await expect(page.getByLabel('Exact workflow task input')).toHaveValue('');
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('');
  expect(posts).toEqual([]);
});
test('a changed preset is not silently selected; revocation removes a missed reminder across restart',async({page})=>{
  const posts=await setup(page,true);
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  await page.evaluate(({k})=>{const saved=JSON.parse(localStorage.getItem(k)!);
    const g=JSON.parse(saved.entries[0].diagram);g.nodes[1].type='CreateSlug';saved.entries[0].diagram=JSON.stringify(g);localStorage.setItem(k,JSON.stringify(saved));},{k:pkey});
  await page.getByRole('button',{name:'Choose due preset for review'}).click();
  await expect(page.getByText(/scheduled preset changed or was removed/)).toBeVisible();
  await expect(page.getByRole('group',{name:'Prepare a saved text workflow task'})).toHaveCount(0);
  await page.getByRole('button',{name:'Remove reminder'}).click();await page.reload();
  await page.getByRole('button',{name:'Workflow reminders',exact:true}).click();
  await expect(page.getByRole('button',{name:'Choose due preset for review'})).toHaveCount(0);
  expect(posts).toEqual([]);
});
for(const blocker of ['existing composer draft','non-Ollama provider'] as const)
test(blocker+' cannot prevent revocation or be overridden by a due preset',async({page})=>{
  const posts=await setup(page,true,blocker==='non-Ollama provider'?'openai':'ollama');
  const queue=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'null')?.state?.tasks||[]);
  const prior=await queue();
  const composer=page.getByPlaceholder('Describe your next objective...');
  const draft=blocker==='existing composer draft'?'Keep my existing draft.':'';
  if(draft)await composer.fill(draft);
  await expect(page.getByRole('button',{name:'Use saved text workflow',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  await expect(page.getByRole('button',{name:'Choose due preset for review'})).toBeDisabled();
  await page.getByRole('button',{name:'Remove reminder'}).click();
  await expect(composer).toHaveValue(draft);expect(await queue()).toEqual(prior);
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!).entries,skey)).toEqual([]);
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);expect(posts).toEqual([]);
});

test('a pending due selection is retired on a transient draft edit and cannot reopen its form',async({page})=>{
  const posts=await setup(page,true);
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  // Delay resolution, not the digest calculation. The browser computes the
  // real selected preset fingerprint and the application uses its normal UI.
  await page.evaluate(()=>{
    const original=crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest=async(...args)=>{
      const actual=await original(...args);
      await new Promise<void>(resolve=>{(window as any).releaseWorkflowDigest=resolve;});
      return actual;
    };
  });
  await page.getByRole('button',{name:'Choose due preset for review'}).click();
  await page.waitForFunction(()=>typeof (window as any).releaseWorkflowDigest==='function');
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Transient draft');
  await expect(page.getByRole('button',{name:'Choose due preset for review'})).toBeDisabled();
  await composer.fill('');
  await expect(page.getByRole('button',{name:'Choose due preset for review'})).toBeEnabled();
  await page.evaluate(async()=>{(window as any).releaseWorkflowDigest();await new Promise(r=>setTimeout(r,0));});
  await expect(page.getByRole('group',{name:'Prepare a saved text workflow task'})).toHaveCount(0);
  await page.getByRole('button',{name:'Remove reminder'}).click();
  await expect(composer).toHaveValue('');expect(posts).toEqual([]);
});
