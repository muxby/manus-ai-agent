import {test,expect,type Page} from '@playwright/test';

/** Real shared browser storage and trusted UI clicks; only the local model
 * transport uses controlled fixtures. DevTools pauses the first tab at its
 * storage-write boundary so the second tab can commit first. */
const enabled=process.env.MANUS_TWO_TAB_DIGEST_TEST==='1';
test.skip(!enabled,'Opt-in two-tab Chromium storage interleaving proof.');
test.use({serviceWorkers:'block'});
test('confirmed independent older-turn suppressions across two real tabs survive reload and next ordinary request',async({page:a,context,browserName},info)=>{
  test.skip(browserName!=='chromium','Uses Chromium DevTools to freeze one renderer.');
  test.setTimeout(100_000);
  const app=new URL(process.env.MANUS_TEST_BASE_URL||'http://127.0.0.1:3195');
  if(!['127.0.0.1','localhost','[::1]'].includes(app.hostname)||app.username||app.password||app.search||app.hash)throw Error('Use an isolated local build.');
  const endpoint='http://127.0.0.1:11995',model='two-tab-digest-wire-fixture',session='session_two_tab_digest';
  const prefix='manus-session-digest/v1/suppressed/'+session;
  const wire:Array<{role:string;content:string}[]> = [],outside:string[]=[];
  const checks={bothSourcesInitiallyOnWire:false,pausedAtFirstWrite:false,secondConfirmedBeforeFirstResumed:false,bothConfirmed:false,bothTombstonesPersisted:false,subsequentWireExcludedBoth:false,disabledAndDeleted:false};
  await context.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===app.origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(u.pathname))return route.continue();
    if(u.origin===endpoint){
      const headers={'access-control-allow-origin':app.origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(u.pathname==='/api/tags'&&req.method()==='GET')return route.fulfill({headers,json:{models:[{name:model}]}});
      if(u.pathname==='/api/chat'&&req.method()==='POST'){
        const body=req.postDataJSON();expect(body.model).toBe(model);wire.push(body.messages);
        return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
          JSON.stringify({done:false,message:{role:'assistant',content:'Final Answer: Fixture completed.'}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    outside.push(req.method()+' '+u.origin+u.pathname);return route.abort();
  });
  await context.addInitScript(({endpoint,model,session})=>{
    if(localStorage.getItem('two-tab-seeded'))return;
    const now=Date.now()-30000,scope=JSON.stringify(['manus-recipient-v2','ollama',model,endpoint,'']);
    const seed=(k:string,state:object)=>localStorage.setItem(k,JSON.stringify({state,version:0}));
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model,baseUrl:endpoint,maxTokens:128,temperature:0},providerAccessPoints:{ollama:endpoint}});
    seed('manus-agent-store',{sessions:[{id:session,title:'Shared tab synthetic fixture',status:'completed',timestamp:now}],currentSessionId:session});
    const turns=[['Where is telescope north?','Telescope north code ALPHA-241.'],['Where is telescope south?','Telescope south code BETA-782.'],
      ...['cloud','book','train','garden'].map(word=>['Name a '+word+'.','Routine '+word+'.'])];
    const rows=turns.flatMap(([q,answer],i)=>[
      {id:'q_'+i,taskId:'turn_'+i,source:'composer',role:'user',content:q,timestamp:now+2*i},
      {id:'a_'+i,taskId:'turn_'+i,source:'agent',role:'assistant',content:answer,timestamp:now+2*i+1,conversationScope:scope,digestSource:'ordinary-chat/v1'}]);
    seed('manus-transcript-store',{messagesBySession:{[session]:rows},eventsBySession:{},summariesBySession:{}});
    localStorage.setItem('two-tab-seeded','1');
  },{endpoint,model,session});
  const settings=async(p:Page)=>{await p.getByRole('button',{name:'Application settings',exact:true}).click();await p.getByRole('button',{name:'Memory & Storage',exact:true}).click();};
  const group=(p:Page)=>p.getByRole('group',{name:'Session recall'});
  const submit=async(p:Page,objective:string)=>{
    const count=await p.evaluate(s=>JSON.parse(localStorage.getItem('manus-transcript-store')!).state.messagesBySession[s].filter((m:{role:string;id:string})=>m.role==='assistant'&&m.id.startsWith('msg_')).length,session);
    const input=p.getByPlaceholder('Describe your next objective...');await input.fill(objective);await input.press('Enter');
    await expect.poll(()=>p.evaluate(s=>JSON.parse(localStorage.getItem('manus-transcript-store')!).state.messagesBySession[s].filter((m:{role:string;id:string})=>m.role==='assistant'&&m.id.startsWith('msg_')).length,session),{timeout:20000}).toBe(count+1);
  };
  const leaves=(p:Page)=>p.evaluate(prefix=>Object.keys(localStorage).filter(k=>k===prefix||k.startsWith(prefix+'/')).sort(),prefix);
  const b=await context.newPage(),cdp=await context.newCDPSession(a);
  let paused=false,firstClick:Promise<void>|undefined;
  try{
    await a.goto(app.href);await settings(a);
    await group(a).getByRole('button',{name:'Enable this session’s local digest'}).click();
    await a.getByRole('button',{name:'Back to workspace'}).click();
    await submit(a,'Where are telescope north and telescope south? Answer without tools.');
    expect(wire[0]).toContainEqual({role:'assistant',content:'[Earlier answer, excerpt] Telescope north code ALPHA-241.'});
    expect(wire[0]).toContainEqual({role:'assistant',content:'[Earlier answer, excerpt] Telescope south code BETA-782.'});
    checks.bothSourcesInitiallyOnWire=true;
    // Open a separately navigated top-level tab, same BrowserContext and
    // origin; never copy StorageState or simulate the second tab in a stub.
    await b.goto(app.href);
    await Promise.all([settings(a),settings(b)]);
    for(const p of [a,b]){
      await group(p).getByRole('button',{name:'Review retained excerpts'}).click();
      await expect(group(p).getByText('Answer: Telescope north code ALPHA-241.',{exact:true})).toBeVisible();
      await expect(group(p).getByText('Answer: Telescope south code BETA-782.',{exact:true})).toBeVisible();
    }
    await cdp.send('Debugger.enable');
    let signalPause!:()=>void;
    const pauseEvent=new Promise<void>(resolve=>{signalPause=resolve;});
    cdp.on('Debugger.paused',()=>{paused=true;signalPause();});
    await a.evaluate(prefix=>{
      const original=Storage.prototype.setItem;let armed=true;
      Storage.prototype.setItem=function(key,value){
        if(armed&&this===localStorage&&(key===prefix||key.startsWith(prefix+'/'))){
          armed=false;
          // Pause immediately before the *actual* first tab's native write.
          // The user's trusted click, consent, source checks and write call
          // are real. Only the interleaving is controlled.
          debugger;
        }
        return original.call(this,key,value);
      };
    },prefix);
    firstClick=group(a).getByRole('listitem').filter({hasText:'ALPHA-241'}).getByRole('button',{name:'Suppress this older turn'}).click({timeout:18000});
    // Catch immediately to avoid a rejected action promise racing the pause.
    void firstClick.catch(()=>{});
    await Promise.race([pauseEvent,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('First tab did not reach the controlled storage boundary.')),10000))]);
    checks.pausedAtFirstWrite=true;
    try{
      expect(await leaves(b)).toEqual([]);
      await group(b).getByRole('listitem').filter({hasText:'BETA-782'}).getByRole('button',{name:'Suppress this older turn'}).click({timeout:12000});
      await expect(group(b).getByRole('status')).toContainText('Older-turn recall suppressed for this source.');
      const keys=await leaves(b);expect(keys).toHaveLength(1);
      expect(await b.evaluate(k=>localStorage.getItem(k),keys[0])).toBeTruthy();
      checks.secondConfirmedBeforeFirstResumed=true;
    }finally{
      if(paused){await cdp.send('Debugger.resume');paused=false;}
    }
    await firstClick;
    await expect(group(a).getByRole('status')).toContainText('Older-turn recall suppressed for this source.');
    checks.bothConfirmed=true;
    await Promise.all([a.reload(),b.reload()]);
    expect(await leaves(a)).toHaveLength(2);expect(await leaves(b)).toEqual(await leaves(a));
    checks.bothTombstonesPersisted=true;
    const before=wire.length;
    await submit(a,'What are the telescope north and telescope south codes? Answer without tools.');
    expect(wire.length).toBeGreaterThan(before);
    // Neither code was returned by the fixture model nor in any recent user
    // question; the exact previously suppressed older sources must disappear.
    expect(wire.slice(before).flat().some(m=>/ALPHA-241|BETA-782/.test(m.content))).toBe(false);
    checks.subsequentWireExcludedBoth=true;
    await settings(a);await group(a).getByRole('button',{name:'Turn off and delete session digest'}).click();
    expect(await leaves(a)).toEqual([]);expect(await leaves(b)).toEqual([]);
    checks.disabledAndDeleted=true;
    expect(outside).toEqual([]);
  }finally{
    if(paused)await cdp.send('Debugger.resume').catch(()=>{});
    await cdp.detach().catch(()=>{});await firstClick?.catch(()=>{});
    await info.attach('two-tab-suppression-receipt.json',{contentType:'application/json',body:JSON.stringify({
      synthetic:true,providerMocked:true,checks,requests:wire.map(messages=>messages.filter(m=>m.role!=='system')),unexpectedRequests:outside,
    },null,2)});
  }
});
