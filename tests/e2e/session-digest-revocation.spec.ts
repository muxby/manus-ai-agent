import {expect,test} from '@playwright/test';
test.use({serviceWorkers:'block'});
test('a real settings revocation during the history notice prevents the first /api/chat dispatch',async({page})=>{
  test.setTimeout(65_000);
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const endpoint='http://127.0.0.1:11997',model='digest-lease-wire-fixture',session='lease-demo';
  let tagChecks=0;const chats:unknown[]=[],outside:string[]=[];
  await page.context().route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(url.pathname))return route.continue();
    if(url.origin===endpoint){
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(url.pathname==='/api/tags'&&req.method()==='GET'){tagChecks++;return route.fulfill({headers,json:{models:[{name:model}]}});}
      if(url.pathname==='/api/chat'){chats.push(req.postDataJSON());return route.abort();}
    }
    outside.push(req.method()+' '+url.origin+url.pathname);return route.abort();
  });
  await page.addInitScript(({endpoint,model,session})=>{
    if(localStorage.getItem('lease-test-seeded'))return;
    const seed=(key:string,state:object)=>localStorage.setItem(key,JSON.stringify({state,version:0}));
    const now=Date.now()-30000,scope=JSON.stringify(['manus-recipient-v2','ollama',model,endpoint,'']);
    const rows=['pulsar telescope catalog','Garden','Book','House','Train'].flatMap((q,i)=>[
      {id:'q_'+i,taskId:'turn_'+i,role:'user',source:'composer',timestamp:now+2*i,content:q},
      {id:'a_'+i,taskId:'turn_'+i,role:'assistant',source:'agent',digestSource:'ordinary-chat/v1',conversationScope:scope,timestamp:now+2*i+1,
        content:i?'Routine '+i:'The private synthetic pulsar label was COMET-18.'}]);
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:'ollama',model,baseUrl:endpoint,maxTokens:128,temperature:0},providerAccessPoints:{ollama:endpoint}});
    seed('manus-agent-store',{sessions:[{id:session,title:'Lease test',status:'completed',timestamp:now}],currentSessionId:session});
    seed('manus-transcript-store',{messagesBySession:{[session]:rows},eventsBySession:{},summariesBySession:{}});
    localStorage.setItem('lease-test-seeded','1');
  },{endpoint,model,session});
  await page.goto(app);
  await page.getByRole('button',{name:'Application settings',exact:true}).click();await page.getByRole('button',{name:'Memory & Storage',exact:true}).click();
  await page.getByRole('button',{name:'Enable this session’s local digest'}).click();await page.getByRole('button',{name:'Back to workspace'}).click();
  // Use the real event bridge, enrollment revocation and storage. Only the
  // interleaving is instrumented: the synchronous listener models the user
  // forgetting in another tab while the history status is being delivered.
  await page.evaluate(async owner=>{
    const path='/src/lib/tauri.ts',erase='/src/agent-core/memory/digestEnrollment.ts';
    const {listen}=await import(/* @vite-ignore */ path), {forgetSessionDigest}=await import(/* @vite-ignore */ erase);
    await listen('agent:event',({payload:e}:{payload:{sessionId?:string;type?:string;historyContextNotice?:boolean;message?:string}})=>{
      if(e.sessionId===owner&&e.type==='status_change'&&e.historyContextNotice&&e.message?.includes('local digest')){
        if(forgetSessionDigest(owner))sessionStorage.setItem('lease-test-revoked','yes');
      }
    });
  },session);
  const compose=page.getByPlaceholder('Describe your next objective...');
  await compose.fill('What was the pulsar telescope label?');await compose.press('Enter');
  await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('lease-test-revoked'))).toBe('yes');
  await expect.poll(()=>page.evaluate(s=>{
    const events=JSON.parse(localStorage.getItem('manus-transcript-store')!).state.eventsBySession[s]??[];
    return events.filter((e:{type:string})=>e.type==='error').at(-1)?.detail??'';
  },session)).toContain('Session recall or request scope changed');
  expect(tagChecks).toBeGreaterThan(0);expect(chats).toEqual([]);expect(outside).toEqual([]);
  expect(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('manus-session-digest/')))).toBe(false);
});
