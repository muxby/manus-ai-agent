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

const reminderLock='manus-workflow-review-schedules-v1:commit';
async function prepareNewReminder(page:Page){
  await page.getByLabel('Preset for reminder').selectOption(preset);
  const local=await page.evaluate(()=>{
    const future=new Date(Date.now()+300000);
    return new Date(future.getTime()-future.getTimezoneOffset()*60000).toISOString().slice(0,16);
  });
  await page.getByLabel('Local reminder time').fill(local);
  await page.getByRole('button',{name:'Review reminder settings'}).click();
  await expect(page.getByRole('button',{name:'Enable this reminder'})).toBeVisible();
}
const reminders=(page:Page)=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)??'{"version":1,"entries":[]}').entries,skey);
async function holdStorageDelivery(page:Page){
  // Deliberately withhold the old renderer's storage/visibility notifications,
  // not the actual writes or lock. This makes the pre-existing control's
  // stale observation deterministic even when delivery is very fast.
  await page.addInitScript(k=>{
    window.addEventListener('storage',e=>{if((window as any).holdReminderEvents&&e.key===k)e.stopImmediatePropagation();},true);
    document.addEventListener('visibilitychange',e=>{if((window as any).holdReminderEvents)e.stopImmediatePropagation();},true);
  },skey);
}
test('a real second window holding the reminder lock cannot silently delay an edit or lose a revocation',async({page,context})=>{
  const posts=await setup(page,true);
  const blocker=await context.newPage();const otherPosts=await setup(blocker,true);
  await blocker.evaluate(key=>{
    void navigator.locks.request(key,{mode:'exclusive'},()=>new Promise<void>(release=>{(window as any).releaseReminderLock=release;}));
  },reminderLock);
  await blocker.waitForFunction(()=>typeof (window as any).releaseReminderLock==='function');
  await page.bringToFront();
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  const before=await reminders(page);
  await page.getByRole('button',{name:'Remove reminder'}).click();
  await expect(page.getByText(/Another window is editing review reminders/)).toBeVisible();
  expect(await reminders(page)).toEqual(before);
  await blocker.evaluate(()=>{(window as any).releaseReminderLock();});
  await page.waitForFunction(async key=>!(await navigator.locks.query()).held?.some(l=>l.name===key),reminderLock);
  expect(await reminders(page)).toEqual(before); // no queued invisible mutation
  await page.getByRole('button',{name:'Remove reminder'}).click();
  await expect(page.getByText('Reminder removed.',{exact:true})).toBeVisible();
  expect(await reminders(blocker)).toEqual([]);
  expect(posts).toEqual([]);expect(otherPosts).toEqual([]);
});
for(const change of ['revoke-then-stale-enable','enable-then-stale-revoke'] as const)
test(change+' is rejected against fresh storage while both windows use their actual controls',async({page,context})=>{
  await holdStorageDelivery(page);
  const posts=await setup(page,true);
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  const initial=await reminders(page);
  if(change==='revoke-then-stale-enable')await prepareNewReminder(page);
  await page.evaluate(()=>{(window as any).holdReminderEvents=true;});
  const second=await context.newPage();const otherPosts=await setup(second,true);
  await second.bringToFront();
  await second.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  if(change==='revoke-then-stale-enable'){
    await second.getByRole('button',{name:'Remove reminder'}).click();
    await expect(second.getByText('Reminder removed.',{exact:true})).toBeVisible();
  }else{
    await prepareNewReminder(second);
    await second.getByRole('button',{name:'Enable this reminder'}).click();
    await expect(second.getByText('Review reminder enabled. No workflow was run.',{exact:true})).toBeVisible();
  }
  const updated=await reminders(second);
  expect(updated).toHaveLength(change==='revoke-then-stale-enable'?0:2);
  await page.bringToFront();
  const old=page.getByRole('button',{name:change==='revoke-then-stale-enable'?'Enable this reminder':'Remove reminder',exact:true});
  await expect(old).toBeVisible();await old.click();
  await expect(page.getByText(/Review schedules changed in another window/)).toBeVisible();
  expect(await reminders(page)).toEqual(updated);expect(await reminders(second)).toEqual(updated);
  if(change==='revoke-then-stale-enable'){
    await expect(page.getByRole('button',{name:'Enable this reminder'})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Remove reminder'})).toHaveCount(0);
  }else{
    // New reviewed presentation, new click. Preserve the other tab's add.
    const row=page.getByText(/Due for review/).locator('..');
    await row.getByRole('button',{name:'Remove reminder'}).click();
    await expect(page.getByText('Reminder removed.',{exact:true})).toBeVisible();
    expect(await reminders(second)).toEqual(updated.filter((r:any)=>r.id!==initial[0].id));
  }
  expect(posts).toEqual([]);expect(otherPosts).toEqual([]);
});
test('closing the exact control while a real acquired lock is delivering its callback prevents mutation',async({page})=>{
  const posts=await setup(page,true);const initial=await reminders(page);
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  await page.evaluate(key=>{
    const original=navigator.locks.request.bind(navigator.locks);
    navigator.locks.request=((name:string,options:any,callback:any)=>{
      if(name!==key)return original(name,options,callback);
      return original(name,options,async lock=>{
        await new Promise<void>(release=>{(window as any).releaseReminderCallback=release;});
        return callback(lock);
      });
    }) as typeof navigator.locks.request;
  },reminderLock);
  await page.getByRole('button',{name:'Remove reminder'}).click();
  await page.waitForFunction(()=>typeof (window as any).releaseReminderCallback==='function');
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  await expect(page.getByRole('button',{name:'Remove reminder'})).toHaveCount(0);
  await page.evaluate(()=>{(window as any).releaseReminderCallback();});
  await page.waitForFunction(async key=>!(await navigator.locks.query()).held?.some(l=>l.name===key),reminderLock);
  expect(await reminders(page)).toEqual(initial);expect(posts).toEqual([]);
});
test('a runtime without Web Locks exposes existing review reminders but does not mutate them unsafely',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
  const posts=await setup(page,true),initial=await reminders(page);
  await page.getByRole('button',{name:'Workflow reminders · 1 due'}).click();
  await expect(page.getByText(/This runtime cannot safely edit reminders across windows/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Remove reminder'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Review reminder settings'})).toBeDisabled();
  expect(await reminders(page)).toEqual(initial);expect(posts).toEqual([]);
});
