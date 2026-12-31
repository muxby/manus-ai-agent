import {expect,test} from '@playwright/test';

const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000', origin=new URL(app).origin;
const provider='http://127.0.0.1:11996',model='digest-producer-wire-fixture';
test.use({serviceWorkers:'block'});
test('only a genuinely completed ordinary turn gets digest provenance; tools and selected workflows produce real redacted audit events',async({page})=>{
  test.setTimeout(120_000);
  let phase:'ordinary'|'review'|'utility'|'preset'='ordinary';
  const requests:{phase:string;system:string;olderEvidence:boolean}[]=[],outside:string[]=[];
  await page.context().route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(u.pathname))return route.continue();
    if(u.origin===provider){
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:model}]}});
      if(req.method()==='POST'&&u.pathname==='/api/chat'){
        const data=req.postDataJSON(),system=String(data.messages[0].content);
        requests.push({phase,system,olderEvidence:JSON.stringify(data.messages).includes('SYNTHETIC-PRIVATE-TELESCOPE-CARD')});
        const utilityReporter=phase==='utility' && system.startsWith('You are reporting the result of a tool');
        if(utilityReporter){
          expect(data.format).toEqual({anyOf:[{type:'integer'},{type:'null'}]});
          expect(data.messages.at(-1).content).toMatch(/Successful tool: Utility\.wordCount\nObservation: 2$/);
        }
        const answer=phase==='ordinary'?'Final Answer: Blue granite.':phase==='preset'?JSON.stringify({kind:'invoke',action:'Workflow.runTextPreset',reference:'Clean lines'}):
          phase==='utility'?(utilityReporter?'2':'Action: Utility.wordCount\nAction Input: {"text":"blue sea"}'):
          'Final Answer: A checked draft.';
        return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{role:'assistant',content:answer}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    outside.push(req.method()+' '+u.origin+u.pathname);return route.abort();
  });
  await page.addInitScript(({provider,model})=>{
    if(localStorage.getItem('digest-producer-seeded'))return;
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model,baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}}}));
    localStorage.setItem('manus-workflow-presets-v1',JSON.stringify({version:1,entries:[{name:'Clean lines',diagram:JSON.stringify({version:1,
      nodes:['UserMessage','TrimNonblankLines','ToolCall'].map((type,i)=>({id:'node'+i,type,position:{x:200,y:50+i*80},data:{label:type}})),
      edges:[1,2].map(i=>({id:'edge'+i,source:'node'+(i-1),target:'node'+i}))})}]}));
    const selected='session_digest_producer',now=Date.now()-50000,scope=JSON.stringify(['manus-recipient-v2','ollama',model,provider,'']);
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{sessions:[{id:selected,title:'Provenance test',status:'completed',timestamp:now}],currentSessionId:selected}}));
    const messages=['Where is the telescope card?','Garden','Postcard','Kitchen','Clothing'].flatMap((q,i)=>[
      {id:'q_seed_'+i,taskId:'seed_'+i,role:'user',source:'composer',content:q,timestamp:now+2*i},
      {id:'a_seed_'+i,taskId:'seed_'+i,role:'assistant',source:'agent',content:i?'Routine seed '+i:'The telescope card says SYNTHETIC-PRIVATE-TELESCOPE-CARD.',
        timestamp:now+2*i+1,conversationScope:scope,digestSource:'ordinary-chat/v1'}]);
    localStorage.setItem('manus-transcript-store',JSON.stringify({version:0,state:{messagesBySession:{[selected]:messages},eventsBySession:{},summariesBySession:{}}}));
    localStorage.setItem('digest-producer-seeded','1');
  },{provider,model});
  const stored=()=>page.evaluate(()=>{
    const selected=JSON.parse(localStorage.getItem('manus-agent-store')??'{}').state?.currentSessionId;
    const rows=JSON.parse(localStorage.getItem('manus-transcript-store')??'{}').state?.messagesBySession?.[selected]??[];
    return rows.filter((r:{role:string;id:string})=>r.role==='assistant'&&r.id.startsWith('msg_')) as {id:string;content:string;conversationScope?:string;digestSource?:string}[];
  });
  await page.goto(app);
  const settings=page.getByRole('button',{name:'Application settings',exact:true});
  const audit=page.getByRole('button',{name:'Audit Log',exact:true});
  await settings.click();await audit.click();
  const retained=page.getByRole('region',{name:'Retained audit events'});
  await retained.getByRole('button',{name:'Enable local audit retention'}).click();
  await expect(retained.getByRole('status')).toContainText('0 retained');
  await page.getByRole('button',{name:'Memory & Storage',exact:true}).click();
  await page.getByRole('button',{name:'Enable this session’s local digest'}).click();
  await page.getByRole('button',{name:'Back to workspace'}).click();
  const compose=page.getByPlaceholder('Describe your next objective...');
  const submit=async(q:string)=>{await compose.fill(q);await compose.press('Enter');};
  await submit('Name one type of granite. Answer directly without tools.');
  await expect.poll(async()=>(await stored()).length).toBe(1);
  expect((await stored())[0]).toMatchObject({content:'Blue granite.',digestSource:'ordinary-chat/v1',conversationScope:JSON.stringify(['manus-recipient-v2','ollama',model,provider,''])});
  phase='review';
  await submit('/review Give a two-word telescope card description.');
  await expect.poll(async()=>(await stored()).length).toBe(2);
  expect(requests.filter(r=>r.phase==='review').length).toBeGreaterThan(1);
  expect((await stored())[1].digestSource).toBeUndefined();
  // All reviewer requests (primary and helpers) must omit the older digest,
  // even though this query is an exact lexical hit and same local recipient.
  expect(requests.filter(r=>r.phase==='review').every(r=>!r.olderEvidence)).toBe(true);
  phase='utility';
  await submit('Use Utility.wordCount with arguments: {"text":"blue sea"}');
  const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const allow=()=>dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(dialog.getByText('Utility.wordCount',{exact:true})).toBeVisible();await allow();
  await expect.poll(async()=>(await stored()).length).toBe(3);
  expect((await stored())[2].digestSource).toBeUndefined();expect((await stored())[2].conversationScope).toBeUndefined();
  phase='preset';
  await page.getByRole('button',{name:'Use saved text workflow',exact:true}).click();
  const form=page.getByRole('group',{name:'Prepare a saved text workflow task'});
  await form.getByLabel('Saved text workflow preset').selectOption('Clean lines');
  await form.getByLabel('Exact workflow task input').fill('  SYNTHETIC-AUDIT-EXCLUSION fixture ');
  await form.getByRole('button',{name:'Prepare workflow task'}).click();await compose.press('Enter');
  for(const name of ['Workflow.runTextPreset','Workflow.trimNonblankLines','Utility.wordCount']){
    await expect(dialog.getByText(name,{exact:true})).toBeVisible();await allow();
  }
  await expect.poll(async()=>(await stored()).length).toBe(4);
  expect((await stored())[3].content).toMatch(/Actual approved local workflow word count.*2/);
  expect((await stored())[3].digestSource).toBeUndefined();expect((await stored())[3].conversationScope).toBeUndefined();
  await page.reload();await settings.click();await audit.click();
  const raw=await page.evaluate(()=>JSON.stringify(Object.keys(localStorage).filter(k=>k.startsWith('manus-local-audit/events-v2/')).map(k=>JSON.parse(localStorage.getItem(k)!))));
  expect(raw).not.toMatch(/SYNTHETIC-AUDIT|blue sea|Utility|workflow word count|session_id/);
  const records=JSON.parse(raw);
  expect(records.some((r:{event:string;result:string})=>r.event==='tool_execution_end'&&r.result==='ok')).toBe(true);
  expect(new Set(records.map((row:{id:string})=>row.id)).size).toBe(records.length);
  await expect(retained.getByRole('status')).toContainText(records.length+' retained event(s)');
  await retained.getByRole('button',{name:'Disable and delete retained audit events'}).click();
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('manus-local-audit/events-v')))).toEqual([]);
  expect(outside).toEqual([]);
});
