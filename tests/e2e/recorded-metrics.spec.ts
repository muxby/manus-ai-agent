import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, populated: boolean) {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*', r => new URL(r.request().url()).origin === new URL(url).origin ? r.continue() : r.abort());
  await page.addInitScript(populated => {
    const save = (key: string, state: object) => localStorage.setItem(key, JSON.stringify({ state, version: 0 }));
    const t = Date.now() - 360000;
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[]});
    save('manus-agent-store', { currentSessionId:null, sessions:populated ? [{ id:'s',title:'Recorded history note',timestamp:t,status:'completed'}] : [] });
    const cost = (sessionId:string, model:string,id:string) => ({id,sessionId,model,provider:'ollama',promptTokens:3,completionTokens:5,createdAt:t,estimatedCostUsd:0});
    save('manus-cost-store',{records:populated ? [cost('s','qwen2.5:1.5b','a'),cost('s','qwen2.5:1.5b','b'),cost('removed','orphan-model','c')] : []});
    const e = (id:string,sessionId:string) => ({ id,sessionId,type:'tool_call',label:'Tool: Word count',detail:'',timestamp:t });
    save('manus-transcript-store',{ messagesBySession:{}, summariesBySession:{}, eventsBySession:populated ? {s:[e('a','s'),e('b','s')],removed:[e('x','removed')]} : {}});
    const task=(id:string,duration:number,sessionId='s')=>({id,sessionId,title:'Timed sample',payload:'',createdAt:t,updatedAt:t+duration,startedAt:t,completedAt:t+duration,status:'completed',attempts:1});
    save('manus-task-queue-store',{runnerEnabled:false,tasks:populated ? [task('a',3000),task('b',9000),task('c',30000),task('orphan',240000,'removed'),task('invalid',-3000)] : []});
  }, populated);
  await page.goto(url);
}

for (const populated of [false,true]) {
  test('History, Activity and Health reflect ' + (populated ? 'stored local records' : 'empty local records'), async ({page}) => {
    await open(page,populated);
    await page.getByRole('button',{name:'History',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Session History'})).toBeVisible();
    if (populated) {
      await expect(page.getByText('qwen2.5:1.5b · 2',{exact:true})).toBeVisible();
      await expect(page.getByText('Word count · 2',{exact:true})).toBeVisible();
      await expect(page.getByText('orphan-model',{exact:false})).toHaveCount(0);
      await page.getByRole('row').filter({hasText:'Recorded history note'}).getByRole('button',{name:'Open'}).click();
      await expect(page.getByRole('heading',{name:'Recorded history note'})).toBeVisible();
    } else {
      await expect(page.getByText('No model usage recorded.')).toBeVisible();
      await expect(page.getByText('No tool calls recorded.')).toBeVisible();
      await expect(page.getByText('Claude 3.5 Sonnet',{exact:true})).toHaveCount(0);
      await page.getByTitle('Back to workspace').click();
    }
    await page.getByRole('button',{name:'Activity',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Activity Dashboard'})).toBeVisible();
    const averageCard=page.getByText('Avg. completed task duration',{exact:true}).locator('..');
    await expect(averageCard.getByText(populated ? '14 s' : 'Not recorded',{exact:true})).toBeVisible();
    if (!populated) await expect(page.getByText('No tool calls recorded.')).toBeVisible();
    await page.getByRole('button',{name:'Close activity dashboard'}).click();
    await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await page.getByRole('button',{name:'Health',exact:true}).click();
    await expect(page.getByRole('heading',{name:'System Health Metrics'})).toBeVisible();
    const duration=page.getByRole('heading',{name:'Completed task duration',exact:true}).locator('..');
    await expect(duration.getByText(populated ? '9 s' : 'Not recorded',{exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Model API latency',exact:true}).locator('..').getByText('Not measured',{exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'App process RSS',exact:true}).locator('..').getByText('Unavailable',{exact:true})).toBeVisible();
    await expect(page.getByText(/245ms|940ms|124MB|4m 32s/)).toHaveCount(0);
  });
}

test('retained legacy estimates are unpriced, while verified local records keep a distinct label', async ({page}) => {
  const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.addInitScript(()=>{
    const save=(key:string,state:object)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    const timestamp=Date.now()-300000;
    const baseUrl='http://127.0.0.1:11984';
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',baseUrl,maxTokens:4096},providerAccessPoints:{ollama:baseUrl}});
    save('manus-agent-store',{currentSessionId:'mixed',sessions:[
      {id:'mixed',title:'Mixed usage',timestamp,status:'completed'},
      {id:'local',title:'Local usage only',timestamp,status:'completed'},
      {id:'empty',title:'No usage',timestamp,status:'idle'}
    ]});
    const row=(id:string,sessionId:string,provider:string,model:string,promptTokens:number,completionTokens:number|null,estimatedCostUsd:number,extra:object={})=>({
      id,sessionId,provider,model,promptTokens,completionTokens,estimatedCostUsd,createdAt:timestamp,...extra
    });
    save('manus-cost-store',{records:[
      row('old-local','mixed','ollama','qwen2.5:1.5b',3,5,99.123),
      row('old-cloud','mixed','openai','gpt-4o',7,11,42.987),
      row('new-local','mixed','ollama','qwen2.5:1.5b',10,2,0,{apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'task-answer-estimate'}),
      row('local-2','local','ollama','qwen2.5:1.5b',13,null,0,{apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'provider-reported'}),
      row('orphan','removed','openai','orphan-model',99000,99000,10000)
    ]});
  });
  await page.goto(url);
  const sidebar=page.locator('[aria-label="Saved usage summary"]');
  const tokenRow=sidebar.getByText('Saved tokens (session)',{exact:true}).locator('..');
  const feeRow=sidebar.getByText('API fee estimate',{exact:true}).locator('..');
  const selectSession=async(title:string)=>{
    const row=page.getByTitle('Session options',{exact:true}).locator('..').filter({has:page.getByText(title,{exact:true})});
    await row.getByText(title,{exact:true}).click();
  };
  await expect(tokenRow.getByText('38',{exact:true})).toBeVisible();
  await expect(feeRow.getByText('Not priced',{exact:true})).toBeVisible();
  await expect(sidebar).not.toContainText(' / ');
  await page.getByTitle('Operations Center',{exact:true}).click();
  const operations=page.locator('section').filter({has:page.getByRole('heading',{name:'Operations Center',exact:true})});
  await operations.getByRole('button',{name:'Costs',exact:true}).click();
  await expect(operations.getByText('1 verified loopback local record · 2 unpriced',{exact:true})).toBeVisible();
  await expect(operations.getByText('12 tokens · Task/answer text estimate',{exact:true})).toBeVisible();
  await expect(operations.getByText('8 tokens · Legacy count; basis unknown',{exact:true})).toBeVisible();
  await expect(operations.getByText('18 tokens · Legacy count; basis unknown',{exact:true})).toBeVisible();
  await expect(operations).not.toContainText(/99\.123|42\.987|orphan-model/);
  await selectSession('Local usage only');
  await expect(tokenRow.getByText('13',{exact:true})).toBeVisible();
  await expect(feeRow.getByText('$0 local estimate',{exact:true})).toBeVisible();
  await expect(sidebar.getByText(/Saved counts \(partial\)/)).toBeVisible();
  await selectSession('No usage');
  await expect(tokenRow.getByText('Not recorded',{exact:true})).toBeVisible();
  await expect(feeRow.getByText('Not recorded',{exact:true})).toBeVisible();
  const retained=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-cost-store')!).state.records);
  expect(retained.find((r:{id:string})=>r.id==='old-local').estimatedCostUsd).toBe(99.123);
  expect(retained.find((r:{id:string})=>r.id==='old-cloud').estimatedCostUsd).toBe(42.987);
});

test('actual local-only composer run persists verified app-loopback fee and explicit text-token estimate',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin=new URL(url).origin;
  const provider='http://127.0.0.1:11984';
  let models=0, chats=0;
  const outside:string[]=[];
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin) return route.continue();
    if(u.origin!==provider || !['/api/tags','/api/chat'].includes(u.pathname)) {outside.push(u.origin);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags'){
      ++models;return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
    }
    if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    ++chats;
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},
      body:JSON.stringify({done:false,message:{content:'Usage fixture complete.'}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.addInitScript(baseUrl=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:['openai'],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:4096,temperature:0},providerAccessPoints:{ollama:baseUrl},
    }}));
  },provider);
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('/text Reply with a short sentence.');
  await composer.press('Enter');
  await expect(page.locator('[data-index] .prose').getByText('Usage fixture complete.',{exact:true})).toBeVisible();
  const latest=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-cost-store')??'{}').state?.records?.[0]);
  await expect.poll(latest).toMatchObject({
    provider:'ollama',model:'fixture',estimatedCostUsd:0,apiFeeBasis:'verified-loopback-ollama',
    tokenCountBasis:'task-answer-estimate'
  });
  const record=await latest();
  expect(record.promptTokens).toBeGreaterThan(0);
  expect(record.completionTokens).toBeGreaterThan(0);
  expect(JSON.stringify(record)).not.toContain(provider);
  expect(models).toBeGreaterThan(0);expect(chats).toBe(1);expect(outside).toEqual([]);
  const fee=page.locator('[aria-label="Saved usage summary"]').getByText('API fee estimate',{exact:true}).locator('..');
  await expect(fee.getByText('$0 local estimate',{exact:true})).toBeVisible();
});

test('workspace saved usage: selected-session records only, explicit unknown/partial and no invented context or price',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.addInitScript(()=>{
    const save=(key:string,state:object)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    const timestamp=Date.now()-200000;
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[]});
    save('manus-agent-store',{currentSessionId:null,sessions:[
      {id:'mixed',title:'Mixed saved use',timestamp,status:'completed'},
      {id:'local',title:'Loopback partial use',timestamp,status:'completed'},
      {id:'unknown',title:'Unknown counts',timestamp,status:'completed'},
      {id:'empty',title:'No saved use',timestamp,status:'idle'},
    ]});
    const row=(id:string,sessionId:string,provider:string,promptTokens:number|null,completionTokens:number|null,estimatedCostUsd:number,extra:object={})=>({
      id,sessionId,provider,model:'synthetic-fixture',promptTokens,completionTokens,estimatedCostUsd,createdAt:timestamp,...extra,
    });
    save('manus-cost-store',{records:[
      row('legacy-local','mixed','ollama',3,5,99.123),
      row('legacy-cloud','mixed','openai',7,11,42.987),
      row('verified-local','mixed','ollama',10,2,0,{apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'task-answer-estimate'}),
      row('partial','local','ollama',13,null,0,{apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'provider-reported'}),
      row('unknown-counts','unknown','google',null,null,88.321),
      row('orphan','removed','openai',900000,500000,123456),
    ]});
  });
  await page.goto(url);
  const header=page.getByRole('region',{name:'Workspace saved usage',exact:true});
  const trigger=header.getByRole('button',{name:'Saved session usage details',exact:true});
  const panel=page.getByRole('dialog',{name:'Saved session usage details',exact:true});
  const open=async()=>{
    await trigger.press('Enter');await expect(panel).toBeVisible();
  };
  const close=async()=>{
    await page.keyboard.press('Escape');await expect(panel).toBeHidden();
  };
  const select=async(id:string)=>{
    const row=page.locator('[data-session-id="'+id+'"]');
    await row.click();await expect(row).toHaveClass(/border-accent-purple/);
  };
  const field=(name:string)=>panel.getByText(name,{exact:true}).locator('..');

  await expect(header.getByText('Not recorded',{exact:true})).toHaveCount(2);
  await open();
  await expect(panel.getByText('No session selected.',{exact:true})).toBeVisible();
  await close();

  await select('mixed');
  await expect(header.getByText('38',{exact:true})).toBeVisible();
  await expect(header.getByText('Not priced',{exact:true})).toBeVisible();
  await open();
  await expect(field('Prompt tokens').getByText('20',{exact:true})).toBeVisible();
  await expect(field('Completion tokens').getByText('18',{exact:true})).toBeVisible();
  await expect(field('Total saved tokens').getByText('38',{exact:true})).toBeVisible();
  await expect(panel.getByText('Count basis (records): 0 provider-reported · 1 task/answer text estimate · 2 legacy/unknown.',{exact:true})).toBeVisible();
  await expect(panel.getByText('1 verified loopback local record · 2 unpriced.',{exact:true})).toBeVisible();
  await expect(panel.getByText(/not current context-window occupancy/)).toBeVisible();
  await expect(panel.getByRole('button',{name:/Summarize Context/})).toHaveCount(0);
  expect(await panel.innerText()).not.toMatch(/99\.123|42\.987|128,000|128000|1,400,000/);
  await close();

  await select('local');
  await expect(header.getByText('13',{exact:true})).toBeVisible();
  await expect(header.getByText('Saved tokens (partial)',{exact:true})).toBeVisible();
  await expect(header.getByText('$0 local estimate',{exact:true})).toBeVisible();
  await open();
  await expect(field('Completion tokens').getByText('Not recorded',{exact:true})).toBeVisible();
  await expect(panel.getByText('Partial saved counts: 1 token field not recorded.',{exact:true})).toBeVisible();
  await expect(panel.getByText('Count basis (records): 1 provider-reported · 0 task/answer text estimate · 0 legacy/unknown.',{exact:true})).toBeVisible();
  await close();

  await select('unknown');
  await expect(header.getByText('Not recorded',{exact:true})).toBeVisible();
  await expect(header.getByText('Not priced',{exact:true})).toBeVisible();
  await open();
  await expect(panel.getByText('No valid token fields recorded in these records.',{exact:true})).toBeVisible();
  await close();

  await select('empty');
  await expect(header.getByText('Not recorded',{exact:true})).toHaveCount(2);
  await open();
  await expect(panel.getByText('No saved usage records for this session.',{exact:true})).toBeVisible();
  await close();
  const records=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-cost-store')!).state.records);
  expect(records.find((row:{id:string})=>row.id==='legacy-cloud').estimatedCostUsd).toBe(42.987);
  expect(records).toHaveLength(6);
});

// Browser integration over scripted local wire responses only. This is not
// model inference. The real composer, provider parser, runner, scoped events,
// CostStore persistence and saved usage dashboard remain in use.
test('synthetic local wire: actual composer persists terminal provider counts once and separately labels a later missing-metadata estimate',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const origin=new URL(url).origin,provider='http://127.0.0.1:11984';
  const outside:string[]=[];let chats=0;
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==provider||!['/api/tags','/api/chat'].includes(u.pathname)){outside.push(u.origin);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    chats++;
    if(chats>2)return route.abort();
    const body=JSON.stringify({done:false,message:{content:chats===1?'Measured fixture answer.':'Unmeasured fixture answer.'},
      prompt_eval_count:999999,eval_count:999999})+'\n'+JSON.stringify(chats===1
        ?{done:true,prompt_eval_count:13,eval_count:7,privateFixtureField:'not persisted'}
        :{done:true})+'\n';
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body});
  });
  await page.addInitScript(baseUrl=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:4096,temperature:0},
      providerAccessPoints:{ollama:baseUrl},
    }}));
  },provider);
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  const history=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-cost-store')??'{}').state?.records??[]);
  await composer.fill('/text Reply with one short sentence.');
  await composer.press('Enter');
  await expect(page.locator('[data-index] .prose').getByText('Measured fixture answer.',{exact:true})).toBeVisible();
  await expect.poll(history).toMatchObject([{promptTokens:13,completionTokens:7,tokenCountBasis:'provider-reported',
    provider:'ollama',model:'fixture',apiFeeBasis:'verified-loopback-ollama',estimatedCostUsd:0}]);
  const header=page.getByRole('region',{name:'Workspace saved usage'});
  await expect(header.getByText('20',{exact:true})).toBeVisible();
  await composer.fill('/text Reply with another short sentence.');
  await composer.press('Enter');
  await expect(page.locator('[data-index] .prose').getByText('Unmeasured fixture answer.',{exact:true})).toBeVisible();
  await expect.poll(history).toMatchObject([
    {tokenCountBasis:'task-answer-estimate'},{promptTokens:13,completionTokens:7,tokenCountBasis:'provider-reported'}
  ]);
  const actual=await history();
  expect(actual).toHaveLength(2);
  expect(actual[0].sessionId).toBe(actual[1].sessionId);
  expect(actual[0].promptTokens).toBeGreaterThan(0);
  expect(actual[0].completionTokens).toBeGreaterThan(0);
  expect(JSON.stringify(actual)).not.toMatch(/999999|privateFixtureField|not persisted|11984/);
  await header.getByRole('button',{name:'Saved session usage details'}).click();
  await expect(page.getByRole('dialog',{name:'Saved session usage details'}).getByText(
    'Count basis (records): 1 provider-reported · 1 task/answer text estimate · 0 legacy/unknown.',{exact:true})).toBeVisible();
  expect(chats).toBe(2);expect(outside).toEqual([]);
});

// Truthful Execution graph: only these added tests use the strict fixture scope.
test.describe('recorded execution activity',()=>{
test.use({serviceWorkers:'block',viewport:{width:1720,height:980}});

// Only the model's wire is scripted. The actual composer, permission prompt,
// agent, tools, event recorder, stores and mounted Execution panel are used.
// No native desktop, live model or outside request is part of this fixture.
test('execution graph shows actual approved/denied records, never fake success or another session', async ({page,context}) => {
  const configured=new URL(process.env.MANUS_TEST_BASE_URL||'http://localhost:3000');
  if(configured.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(configured.hostname)||
     configured.username||configured.password||configured.search||configured.hash||configured.pathname!=='/')
    throw Error('Execution fixture requires a literal loopback HTTP app origin.');
  const isolatedPreviewUrl=configured.origin;
  const provider = 'http://127.0.0.1:11981', model = 'synthetic-execution-fixture';
  const unexpected: string[] = [], errors: string[] = [], chats: string[] = [];
  let staticRequests = 0;
  page.on('pageerror', error=>errors.push(error.message));
  // Context-level fallback is static preview assets only, including new tabs
  // or requests that ever bypass the synthetic page provider route.
  await context.route('**/*', route=>{
    const req=route.request(), u=new URL(req.url());
    let path='';
    try {path=decodeURIComponent(u.pathname);}catch{/* blocked below */}
    if(u.origin===isolatedPreviewUrl&&!u.username&&!u.password&&['GET','HEAD'].includes(req.method())&&path&&
      !/[\x00-\x20\x7f%\\]/.test(path)&&!path.split('/').some(s=>s==='.'||s==='..')&&!/^\/+api(?:\/|$)/i.test(path)){
      staticRequests++;return route.continue();
    }
    unexpected.push(req.method()+' '+u.origin+' '+u.pathname);return route.abort();
  });
  await page.route('**/*', async route=>{
    const req=route.request(), u=new URL(req.url());
    if(u.origin!==provider)return route.fallback();
    const headers={'access-control-allow-origin':isolatedPreviewUrl,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(u.href===provider+'/api/tags'&&req.method()==='GET')return route.fulfill({headers,json:{models:[{name:model}]}});
    if((u.href===provider+'/api/tags'||u.href===provider+'/api/chat')&&req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(u.href!==provider+'/api/chat'||req.method()!=='POST'||chats.length>=3){
      unexpected.push(req.method()+' '+u.href);return route.abort();
    }
    const body=req.postDataJSON();
    expect(body.model).toBe(model);
    const last=String(body.messages.at(-1)?.content??'');
    chats.push(last);
    let reply:string;
    if(chats.length===1){
      expect(last).toContain('Utility.slugify');
      reply='Thought: A slug might contain the word error?\nAction: Utility.slugify\nAction Input: '+JSON.stringify({text:'ERROR'});
    }else if(chats.length===2){
      expect(last).toBe('Observation: error');
      reply='Final Answer: SYNTHETIC_GRAPH_ANSWER_983.';
    }else{
      expect(last).toContain('Utility.wordCount');
      reply='Action: Utility.wordCount\nAction Input: '+JSON.stringify({text:'A denied synthetic count'});
    }
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{role:'assistant',content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.addInitScript(({provider,model})=>{
    const seed=(name:string,state:object)=>{
      if(!localStorage.getItem(name))localStorage.setItem(name,JSON.stringify({version:0,state}));
    };
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model,baseUrl:provider,maxTokens:1024,temperature:0},providerAccessPoints:{ollama:provider}});
    seed('manus-agent-store',{currentSessionId:'execution-a',sessions:[
      {id:'execution-a',title:'Synthetic execution A',timestamp:2,status:'idle'},
      {id:'execution-b',title:'Synthetic execution B',timestamp:1,status:'idle'},
    ]});
  },{provider,model});

  await page.goto(isolatedPreviewUrl);
  const graph=page.getByRole('region',{name:'Recorded execution',exact:true});
  const executionButton=page.getByRole('button',{name:'Execution',exact:true});
  const rows=graph.locator('[data-execution-event-type]');
  const resultRows=graph.locator('[data-execution-event-type="tool_result"]');
  const openGraph=async()=>{await executionButton.click();await expect(graph).toBeVisible();};
  const select=async(id:string)=>{
    await page.locator('[data-session-id="'+id+'"]').click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
    await expect(graph).toBeVisible();
  };
  const empty=async()=>{
    await expect(graph.getByText('No recorded execution events for this session.',{exact:true})).toBeVisible();
    await expect(rows).toHaveCount(0);await expect(graph.getByRole('button')).toHaveCount(0);
    await expect(graph).not.toContainText(/fs_list|standard Node.js|Search Local Files|Execute Commands|Re-run from here/);
  };
  await openGraph();await empty();expect(chats).toHaveLength(0);
  const composer=page.getByPlaceholder('Describe your next objective...');
  const submit=async(text:string)=>{await composer.fill(text);await composer.press('Enter');};
  const permission=page.getByRole('dialog',{name:'Permission Required'});
  type SavedEvent={id:string;sessionId:string;type:string;label:string;detail:string;timestamp:number;success?:boolean};
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-transcript-store')??'{}').state?.eventsBySession??{}) as Promise<Record<string,SavedEvent[]>>;
  const accepted=(id:string)=>JSON.parse(id.slice('run_event:'.length)) as [string,number];
  const matchingId=/^run_event:\["[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}",\d+\]$/;

  type SavedTask={id:string;sessionId:string;title:string;status:string;attempts:number;createdAt:number};
  const tasks=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')??'{}').state?.tasks??[]) as Promise<SavedTask[]>;
  const firstObjective='Use Utility.slugify with {"text":"ERROR"}.';
  const secondObjective='Use Utility.wordCount with {"text":"A denied synthetic count"}.';
  const validatedRun=async(raw:SavedEvent[],owner:string,title:string,terminal:'completed'|'failed')=>{
    const queued=(await tasks()).filter(task=>task.sessionId===owner);
    expect(queued).toHaveLength(1);
    const task=queued[0];
    expect(task).toMatchObject({sessionId:owner,title,status:terminal,attempts:1});
    expect(task.id).toMatch(/^task_\d+_[a-z0-9]{1,6}$/);
    expect(raw.every(e=>e.sessionId===owner)).toBe(true);
    expect(new Set(raw.map(e=>e.id)).size).toBe(raw.length);

    // The real queue writes one start diagnostic before a scoped run.
    // If startup delayed it, one earlier pending diagnostic is also valid.
    // Bind both to this actual persisted task; reject EVERY other raw ID.
    const runs:SavedEvent[]=[], legacy:SavedEvent[]=[], pending:SavedEvent[]=[];
    for(const event of raw){
      if(matchingId.test(event.id)){
        const [run,ordinal]=accepted(event.id);
        expect(Number.isSafeInteger(ordinal)&&ordinal>=0).toBe(true);
        expect(event.id).toBe('run_event:'+JSON.stringify([run,ordinal]));
        runs.push(event);continue;
      }
      const match=/^event_\d+_(queue_runner|queue_pending)_(task_\d+_[a-z0-9]{1,6})$/.exec(event.id);
      expect(match,'unexpected non-scoped transcript event').not.toBeNull();
      expect(match![0]).toBe(event.id);
      expect(match![2]).toBe(task.id);
      expect(event).toMatchObject({sessionId:owner,type:'orchestrator_event',label:'Queue Runner'});
      expect(Number.isSafeInteger(event.timestamp)&&event.timestamp>=task.createdAt).toBe(true);
      if(match![1]==='queue_runner'){
        expect(event).toMatchObject({detail:'Started queued task: '+title,success:true});
        legacy.push(event);
      }else{
        expect(event.success).toBeUndefined();
        expect(['Queued while the agent starts: '+title,'Queued behind earlier work: '+title]).toContain(event.detail);
        pending.push(event);
      }
    }
    expect(legacy).toHaveLength(1);
    expect(pending.length).toBeLessThanOrEqual(1);
    expect(runs.length).toBeGreaterThan(0);
    expect(raw.indexOf(legacy[0])).toBeLessThan(raw.indexOf(runs[0]));
    if(pending.length)expect(raw.indexOf(pending[0])).toBeLessThan(raw.indexOf(legacy[0]));
    expect(new Set(runs.map(e=>accepted(e.id)[0])).size).toBe(1);
    return runs;
  };
  const expectRecordedOrder=async(events:SavedEvent[],raw:SavedEvent[])=>{
    const shown=events.filter(e=>e.type!=='stream_text'&&e.type!=='token_usage').slice(-60);
    await expect.poll(()=>rows.evaluateAll(items=>items.map(item=>item.getAttribute('data-execution-event-type'))))
      .toEqual(shown.map(e=>e.type));
    const segments=shown.map((e,index)=>{
      const prior=shown[index-1], [run,ordinal]=accepted(e.id);
      return !prior||accepted(prior.id)[0]!==run||accepted(prior.id)[1]>=ordinal?'true':'false';
    });
    expect(await rows.evaluateAll(items=>items.map(item=>item.getAttribute('data-execution-run-start')))).toEqual(segments);
    const omitted=raw.length-shown.length;
    expect(omitted).toBeGreaterThan(0);
    await expect(graph.getByText(omitted+' retained '+(omitted===1?'record':'records')+' not shown (older rows, stream or usage events, or unsupported or ambiguous records).',{exact:true})).toBeVisible();
    await expect(graph).not.toContainText(/Queue Runner|Started queued task:|Queued while the agent starts:|Queued behind earlier work:/);
  };

  await submit(firstObjective);
  await expect(permission).toBeVisible();
  await expect.poll(async()=> (await saved())['execution-a']?.some(e=>e.type==='tool_call'&&e.label==='Tool: Utility.slugify')).toBe(true);
  expect((await saved())['execution-a'].filter(e=>e.type==='tool_result')).toHaveLength(0);
  expect(chats).toHaveLength(1);
  await permission.getByRole('button',{name:/^Allow once/}).click();
  await expect(permission).toBeHidden();
  await expect(page.locator('[data-index] .prose').getByText('SYNTHETIC_GRAPH_ANSWER_983.',{exact:true})).toBeVisible();
  await expect(resultRows).toHaveCount(1);
  await expect(resultRows.first().getByText('Result: Utility.slugify',{exact:true})).toBeVisible();
  await expect(resultRows.first().getByText('Succeeded',{exact:true})).toBeVisible();
  await expect(graph.getByText('Final answer event',{exact:true})).toBeVisible();
  await expect(graph.getByText('error',{exact:true})).toHaveCount(0);
  await expect(graph.getByText('SYNTHETIC_GRAPH_ANSWER_983.',{exact:true})).toHaveCount(0);
  await expect(graph).not.toContainText('A slug might contain');
  await expect(graph.getByRole('button')).toHaveCount(0);
  expect(chats).toHaveLength(2);
  await expect.poll(async()=> (await tasks()).find(task=>task.sessionId==='execution-a')?.status).toBe('completed');
  const first=(await saved())['execution-a'];
  const firstRun=await validatedRun(first,'execution-a',firstObjective,'completed');
  expect(first.filter(e=>e.type==='tool_result')).toMatchObject([{sessionId:'execution-a',label:'Result: Utility.slugify',success:true,detail:'error'}]);
  expect(first.filter(e=>e.type==='final_answer')).toHaveLength(1);
  await expectRecordedOrder(firstRun,first);

  await select('execution-b');await empty();
  await submit(secondObjective);
  await expect(permission).toBeVisible();
  await permission.getByRole('button',{name:/^Deny/}).click();
  await expect(permission).toBeHidden();
  await expect(resultRows).toHaveCount(1);
  await expect(resultRows.first().getByText('Result: Utility.wordCount',{exact:true})).toBeVisible();
  await expect(resultRows.first().getByText('Did not succeed',{exact:true})).toBeVisible();
  await expect(graph.getByText('Error recorded',{exact:true})).toBeVisible();
  await expect(graph.getByText('Succeeded',{exact:true})).toHaveCount(0);
  await expect(graph.getByText('Answer recorded',{exact:true})).toHaveCount(0);
  await expect(graph.getByText('Result: Utility.slugify',{exact:true})).toHaveCount(0);
  await expect.poll(async()=> (await tasks()).find(task=>task.sessionId==='execution-b')?.status).toBe('failed');
  const second=(await saved())['execution-b'];
  const secondRun=await validatedRun(second,'execution-b',secondObjective,'failed');
  expect(second.filter(e=>e.type==='tool_result')).toMatchObject([{sessionId:'execution-b',label:'Result: Utility.wordCount',success:false}]);
  expect(second.filter(e=>e.type==='error')).toHaveLength(1);
  expect(second.filter(e=>e.type==='final_answer')).toHaveLength(0);
  expect(accepted(secondRun[0].id)[0]).not.toBe(accepted(firstRun[0].id)[0]);
  const firstRawIds=new Set(first.map(e=>e.id));
  expect(second.every(e=>!firstRawIds.has(e.id))).toBe(true);
  await expectRecordedOrder(secondRun,second);
  expect(chats).toHaveLength(3);

  await select('execution-a');
  await expect(resultRows.first().getByText('Succeeded',{exact:true})).toBeVisible();
  await expect(graph.getByText('Result: Utility.wordCount',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await expect(graph).toBeHidden();
  await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
  await expect(resultRows.first().getByText('Succeeded',{exact:true})).toBeVisible();
  await page.reload();await openGraph();
  await expect(resultRows.first().getByText('Result: Utility.slugify',{exact:true})).toBeVisible();
  await expect(resultRows.first().getByText('Succeeded',{exact:true})).toBeVisible();
  await expect(graph.getByText('Result: Utility.wordCount',{exact:true})).toHaveCount(0);
  await select('execution-b');
  await expect(resultRows.first().getByText('Result: Utility.wordCount',{exact:true})).toBeVisible();
  await expect(resultRows.first().getByText('Did not succeed',{exact:true})).toBeVisible();
  await expectRecordedOrder(secondRun,second);
  expect((await saved())['execution-a']).toEqual(first);
  expect((await saved())['execution-b']).toEqual(second);
  expect(chats).toHaveLength(3);
  expect(staticRequests).toBeGreaterThan(0);expect(unexpected).toEqual([]);expect(errors).toEqual([]);
});
});
