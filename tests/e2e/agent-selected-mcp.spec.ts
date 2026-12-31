import {expect,test,type Page} from '@playwright/test';
import {clickExposedMcpAction} from './fixtures/mcp-action';
const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
const endpoint='http://127.0.0.1:11984/mcp',ollama='http://127.0.0.1:11985',model='qwen2.5:1.5b';
const label='SELECTED_SERVER_LABEL',tool='selected_fixture',server='SELECTED_SERVER_NAME';
const arg='PRIVATE_SELECTED_ARGS alpha beta',question='PRIVATE_SELECTED_QUESTION count?',text='PRIVATE_SELECTED_RESULT 3';
const methods=['initialize','notifications/initialized','tools/list'];
async function setup(page:Page,initialAmbiguity=false){
  const requests:{method:string;params?:unknown}[]=[],posts:any[]=[],blocked:string[]=[];
  let session=0,changed=false,id='',wrong=false,refusal=false,unsupported=false,ambiguous=initialAmbiguity;
  const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type, Accept, MCP-Session-Id, MCP-Protocol-Version','Access-Control-Expose-Headers':'MCP-Session-Id'};
  await page.route('**/*',async route=>{
    const req=route.request(),address=new URL(req.url()),method=req.method();
    if(address.origin===origin&&['GET','HEAD'].includes(method)&&!address.pathname.startsWith('/api/'))return route.continue();
    if(req.url()===endpoint){
      if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
      if(method==='POST'){
        const rpc=req.postDataJSON();
        requests.push({method:rpc.method,params:rpc.params});
        const reply=(result:unknown,extra={})=>route.fulfill({status:200,headers:{...cors,...extra},json:{jsonrpc:'2.0',id:rpc.id,result}});
        if(rpc.method==='initialize')return reply({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:server,version:'1'}},{'MCP-Session-Id':'selected-'+(++session)});
        if(rpc.method==='notifications/initialized')return route.fulfill({status:202,headers:cors});
        if(rpc.method==='tools/list'){
          const result={tools:[{name:tool,description:changed?'Changed contract':'Original exact fixture',
            annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
            inputSchema:{type:'object',properties:{text:{type:'string',maxLength:100}},required:['text'],additionalProperties:false}}]};
          if(ambiguous)return route.fulfill({status:200,headers:{...cors,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:rpc.id,result}).replace('"readOnlyHint":true','"readOnlyHint":false,"readOnlyHint":true')});
          return reply(result);
        }
        if(rpc.method==='tools/call')return reply({content:unsupported?[{type:'text',text},{type:'text',text:'Second block'}]:[{type:'text',text}],isError:false});
      }
    }
    if(address.origin===ollama){
      if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
      if(method==='GET'&&address.pathname==='/api/tags')return route.fulfill({status:200,headers:cors,json:{models:[{name:model,model}]}});
      if(method==='POST'&&address.pathname==='/api/chat'){
        const body=req.postDataJSON();posts.push(body);
        if(body.stream===false)return route.fulfill({status:200,headers:cors,json:{model,done:true,done_reason:'stop',message:{role:'assistant',content:JSON.stringify({answer:'The count is 3.'})}}});
        const response=refusal?'{"kind":"refuse","action":"","reference":""}':JSON.stringify({kind:'invoke',action:'MCP.callSelectedLocal',reference:wrong?'11aa2222-2222-4222-8222-222222222222':id});
        return route.fulfill({status:200,headers:{...cors,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:response}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    blocked.push(method+' '+req.url());return route.abort();
  });
  await page.addInitScript(({ollama,model,endpoint,label})=>{
    if(localStorage.getItem('ai-agent-settings')===null)localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:['google','openai'],modelConfig:{provider:'ollama',model,baseUrl:ollama,maxTokens:256,temperature:0},providerAccessPoints:{ollama}}}));
    if(localStorage.getItem('manus-local-mcp-v1')===null)localStorage.setItem('manus-local-mcp-v1',JSON.stringify([{name:label,endpoint}]));
  },{ollama,model,endpoint,label});
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  const prompt=page.getByRole('dialog',{name:'Permission Required',exact:true}),review=prompt.getByLabel('Exact selected MCP review');
  const allow=()=>prompt.getByRole('button',{name:/^Allow once/}).click(),deny=()=>prompt.getByRole('button',{name:/^Deny/}).click();
  const final=page.getByText(/Local model interpretation of the approved MCP result/).first();
  async function prepare(){
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover '+label,exact:true}));
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Prepare manual call',exact:true}));
    const panel=page.getByRole('group',{name:'Manual local MCP tool'});
    await panel.getByLabel('Tool arguments (JSON)').fill(JSON.stringify({text:arg}));
    await panel.getByRole('button',{name:'Validate and preview call'}).click();
    return panel;
  }
  async function handoff(){
    const panel=await prepare();
    await panel.getByRole('button',{name:'Prepare selected MCP agent task'}).click();
    await panel.getByLabel('Question for the approved result').fill(question);
    await panel.getByRole('button',{name:'Add selected MCP task to composer'}).click();
    await expect(composer).toHaveValue(/^Use MCP\.callSelectedLocal with reference: [0-9a-f-]{36}$/);
    id=(await composer.inputValue()).slice(-36);
    await expect(page.getByText(/Selected local MCP tool: selected_fixture/)).toBeVisible();
    expect(requests.map(x=>x.method)).toEqual(methods);
    expect(posts).toEqual([]);
  }
  async function begin(){await handoff();await composer.press('Enter');await expect(review).toBeVisible();}
  return {requests,posts,blocked,composer,prompt,review,allow,deny,final,prepare,handoff,begin,change:()=>{changed=true;},wrong:()=>{wrong=true;},refuse:()=>{refusal=true;},unsupported:()=>{unsupported=true;},ambiguity:()=>{ambiguous=true;}};
}
test('normal selected MCP task makes one genuine transport call and separately reviewed result transfer, with opaque first model request',async({page})=>{
  const t=await setup(page);await t.begin();
  expect(t.posts).toHaveLength(1);
  expect(JSON.stringify(t.posts[0])).not.toMatch(/PRIVATE_SELECTED_|SELECTED_SERVER_|selected_fixture|11984/);
  const grammar=JSON.stringify(t.posts[0].format);
  expect(grammar).toContain('reference');expect(grammar).not.toContain('MCP.callSelectedLocal');expect(grammar).not.toMatch(/[a-f0-9]{8}-[a-f0-9]{4}-/u);
  expect(t.requests.map(x=>x.method)).toEqual(methods);
  expect(JSON.parse(await t.review.inputValue())).toMatchObject({endpoint,server,version:'1',protocol:'2025-11-25',tool,
    description:'Original exact fixture',validatedFields:[{key:'text',type:'string',required:true,maxLength:100}],parameters:{name:tool,arguments:{text:arg}}});
  await expect(t.prompt.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
  await t.allow();
  await expect(t.prompt.getByText('Exact selected local MCP model transfer')).toBeVisible();
  expect(t.requests.map(x=>x.method)).toEqual([...methods,...methods,'tools/call']);
  expect(t.requests.at(-1)?.params).toEqual({name:tool,arguments:{text:arg}});
  expect(t.posts).toHaveLength(1);
  const transfer=JSON.parse(await t.review.inputValue());
  expect(transfer).toMatchObject({recipient:ollama+'/api/chat',model,question,untrustedResult:text});
  expect(JSON.parse(JSON.parse(transfer.exactRequestBody).messages[1].content)).toEqual({question,resultText:text});
  await t.allow();
  await expect(t.final).toBeVisible();
  expect(await t.final.textContent()).toContain('The count is 3.');
  expect(t.posts).toHaveLength(2);
  expect(t.posts[1]).toEqual(JSON.parse(transfer.exactRequestBody));
  expect(t.requests.map(x=>x.method)).toEqual([...methods,...methods,'tools/call']);
  expect(t.blocked).toEqual([]);
});
test('Deny first review never opens the fresh server session or guesses a result',async({page})=>{
  const t=await setup(page);await t.begin();await t.deny();
  await expect(page.getByText(/Permission not granted. No selected MCP call was started/).first()).toBeVisible();
  expect(t.requests.map(x=>x.method)).toEqual(methods);expect(t.posts).toHaveLength(1);await expect(t.final).toHaveCount(0);
});
test('Deny model transfer discloses completed call and never sends result to the model',async({page})=>{
  const t=await setup(page);await t.begin();await t.allow();
  await expect(t.prompt.getByText('Exact selected local MCP model transfer')).toBeVisible();await t.deny();
  await expect(page.getByText(/The selected MCP call completed, but permission to share its result/).first()).toBeVisible();
  expect(t.posts).toHaveLength(1);expect(t.requests.filter(x=>x.method==='tools/call')).toHaveLength(1);
  await expect(t.final).toHaveCount(0);expect(t.blocked).toEqual([]);
});
test('fresh contract replacement after exact consent stops before tools/call',async({page})=>{
  const t=await setup(page);await t.begin();t.change();await t.allow();
  await expect(page.getByText(/The selected MCP task stopped/).first()).toBeVisible();
  expect(t.requests.map(x=>x.method)).toEqual([...methods,...methods]);expect(t.posts).toHaveLength(1);
  await expect(t.final).toHaveCount(0);expect(t.blocked).toEqual([]);
});
test('ambiguous discovery retains the exact manual preview, but cannot stage a selected agent task',async({page})=>{
  const t=await setup(page,true),panel=await t.prepare();
  await expect(panel.getByLabel('Exact MCP call parameters')).toBeVisible();
  await expect(panel.getByText(/Selected agent tasks need unambiguous discovery responses/)).toBeVisible();
  await expect(panel.getByRole('button',{name:'Prepare selected MCP agent task'})).toHaveCount(0);
  expect(t.requests.map(x=>x.method)).toEqual(methods);expect(t.posts).toEqual([]);expect(t.blocked).toEqual([]);
});
test('fresh ambiguous wire metadata after exact selected consent stops before tools/call or result review',async({page})=>{
  const t=await setup(page);await t.begin();t.ambiguity();await t.allow();
  await expect(page.getByText(/The selected MCP task stopped/).first()).toBeVisible();
  await expect(t.prompt).toBeHidden();await expect(t.final).toHaveCount(0);
  expect(t.requests.map(x=>x.method)).toEqual([...methods,...methods]);expect(t.posts).toHaveLength(1);expect(t.blocked).toEqual([]);
});
test('unsupported result never starts a result-transfer review or sends another model request',async({page})=>{
  const t=await setup(page);await t.begin();t.unsupported();await t.allow();
  await expect(page.getByText(/did not return an eligible plain-text result/).first()).toBeVisible();
  expect(t.requests.filter(x=>x.method==='tools/call')).toHaveLength(1);expect(t.posts).toHaveLength(1);
  await expect(t.prompt).toBeHidden();await expect(t.final).toHaveCount(0);
});
test('wrong model opaque reference refuses the selected call without permission or follow-up',async({page})=>{
  const t=await setup(page);await t.handoff();t.wrong();await t.composer.press('Enter');
  await expect(page.getByText(/The selected MCP task stopped/).first()).toBeVisible();
  expect(t.requests.map(x=>x.method)).toEqual(methods);expect(t.posts).toHaveLength(1);
  await expect(t.prompt).toBeHidden();await expect(t.final).toHaveCount(0);
});
test('changing the handoff draft or reloading never restores task authority',async({page})=>{
  const t=await setup(page);await t.handoff();
  const saved=await t.composer.inputValue();
  await t.composer.fill(saved+' edited');await t.composer.fill(saved);await t.composer.press('Enter');
  await expect(page.getByText(/This selected local MCP task is no longer available/).first()).toBeVisible();
  expect(t.posts).toEqual([]);expect(t.requests.map(x=>x.method)).toEqual(methods);
  await page.reload();await t.composer.press('Enter');
  await expect(page.getByText(/This selected local MCP task is no longer available/).first()).toBeVisible();
  expect(t.posts).toEqual([]);expect(t.requests.map(x=>x.method)).toEqual(methods);
});
test('synthetic approval refuses to start a fresh server call',async({page})=>{
  const t=await setup(page);await t.begin();
  await t.prompt.getByRole('button',{name:/^Allow once/}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(t.prompt).toBeHidden();
  expect(t.requests.map(x=>x.method)).toEqual(methods);expect(t.posts).toHaveLength(1);await expect(t.final).toHaveCount(0);
});
test('Stop during transfer cannot publish another model response',async({page})=>{
  const t=await setup(page);await t.begin();await t.allow();
  await expect(t.prompt.getByText('Exact selected local MCP model transfer')).toBeVisible();
  await t.prompt.getByRole('button',{name:/^Stop task/}).click();await expect(t.prompt).toBeHidden();
  expect(t.requests.filter(x=>x.method==='tools/call')).toHaveLength(1);expect(t.posts).toHaveLength(1);await expect(t.final).toHaveCount(0);
});

test('same-view raw inventory change during result review prevents model transfer after the completed call',async({page})=>{
  const t=await setup(page);await t.begin();await t.allow();
  await expect(t.prompt.getByText('Exact selected local MCP model transfer')).toBeVisible();
  await page.evaluate(()=>localStorage.setItem('manus-local-mcp-v1','[]'));
  await t.allow();await expect(t.prompt).toBeHidden();
  expect(t.requests.filter(x=>x.method==='tools/call')).toHaveLength(1);expect(t.posts).toHaveLength(1);
  await expect(t.final).toHaveCount(0);
});
test('a manually typed opaque reference cannot start the provider or discover any server',async({page})=>{
  const t=await setup(page);await t.composer.fill('Use MCP.callSelectedLocal with reference: 12345678-1234-4123-8123-123456789abc');
  await t.composer.press('Enter');
  await expect(page.getByText(/This selected local MCP task is no longer available/).first()).toBeVisible();
  expect(t.posts).toEqual([]);expect(t.requests).toEqual([]);
});

test('observed same-value draft replacement revokes the pending handoff',async({page})=>{
  const t=await setup(page);await t.handoff();
  await page.evaluate(async()=>{
    const m='/src/lib/composerDrafts.ts',{composerDrafts}=await import(m);
    const scope=composerDrafts.getScope(),text=composerDrafts.snapshot(scope).text;
    composerDrafts.update(scope,text); // exact same bytes, different accepted snapshot
  });
  await t.composer.press('Enter');
  await expect(page.getByText(/This selected local MCP task is no longer available/).first()).toBeVisible();
  expect(t.posts).toEqual([]);expect(t.requests.map(x=>x.method)).toEqual(methods);
});
for(const race of ['draft','owner','queue','model'] as const){
  test('synchronous '+race+' ABA during selected handoff retirement cannot stage a call',async({page})=>{
    const t=await setup(page);await t.handoff();
    const command=await t.composer.inputValue();
    await page.evaluate(async race=>{
      const m='/src/agent-core/agentSelectedMcp.ts',d='/src/lib/composerDrafts.ts',a='/src/store/useAgentStore.ts',
        q='/src/store/useTaskQueueStore.ts',s='/src/store/useSettingsStore.ts';
      const {subscribeSelectedMcpDraft,getSelectedMcpDraft}=await import(m),{composerDrafts}=await import(d),
        {useAgentStore}=await import(a),{useTaskQueueStore}=await import(q),{useSettingsStore}=await import(s);
      const original=getSelectedMcpDraft();
      if(!original)throw Error('No actual selected handoff');
      const w=window as typeof window&{mcpRetirementRace?:boolean};
      const unsubscribe=subscribeSelectedMcpDraft(()=>{
        if(getSelectedMcpDraft()!==undefined)return;
        unsubscribe();w.mcpRetirementRace=true;
        if(race==='draft'){
          const scope=composerDrafts.getScope(),text=composerDrafts.snapshot(scope).text;
          composerDrafts.update(scope,text+' reentrant edit');composerDrafts.update(scope,text);
        }else if(race==='owner'){
          const before=useAgentStore.getState().currentSessionId;
          useAgentStore.setState({currentSessionId:'retired-other-owner'});
          useAgentStore.setState({currentSessionId:before});
        }else if(race==='queue'){
          const rows=useTaskQueueStore.getState().tasks,accepted=rows.find((task:any)=>task.status==='queued'&&task.title==='Selected local MCP task');
          if(!accepted)throw Error('No accepted queued MCP task at handoff-retirement boundary');
          useTaskQueueStore.setState({tasks:rows.map((task:any)=>task===accepted?{...task}:task)});
          useTaskQueueStore.setState({tasks:rows});
        }else{
          const modelConfig=useSettingsStore.getState().modelConfig;
          useSettingsStore.setState({modelConfig:{...modelConfig}});
          useSettingsStore.setState({modelConfig});
        }
      });
    },race);
    await t.composer.press('Enter');
    await expect(page.getByText(/This selected local MCP task is no longer available/).first()).toBeVisible();
    expect(await page.evaluate(()=>(window as typeof window&{mcpRetirementRace?:boolean}).mcpRetirementRace)).toBe(true);
    if(race==='draft')await expect(t.composer).toHaveValue(command);
    expect(t.posts).toEqual([]);expect(t.requests.map(x=>x.method)).toEqual(methods);
    await expect(t.prompt).toBeHidden();await expect(t.final).toHaveCount(0);
  });
}
test('nested draft edit and restore during the reviewed append never creates a handoff',async({page})=>{
  const t=await setup(page);
  await page.evaluate(async()=>{
    const m='/src/lib/composerDrafts.ts',{composerDrafts}=await import(m);
    const w=window as typeof window&{mcpAppendRace?:boolean};
    const off=composerDrafts.subscribe(()=>{
      const scope=composerDrafts.getScope(),text=composerDrafts.snapshot(scope).text;
      if(!text.startsWith('Use MCP.callSelectedLocal with reference: '))return;
      off();w.mcpAppendRace=true;
      composerDrafts.update(scope,text+' replaced');composerDrafts.update(scope,text);
    });
  });
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover '+label,exact:true}));
  await clickExposedMcpAction(page,page.getByRole('button',{name:'Prepare manual call',exact:true}));
  const panel=page.getByRole('group',{name:'Manual local MCP tool'});
  await panel.getByLabel('Tool arguments (JSON)').fill(JSON.stringify({text:arg}));
  await panel.getByRole('button',{name:'Validate and preview call'}).click();
  await panel.getByRole('button',{name:'Prepare selected MCP agent task'}).click();
  await panel.getByLabel('Question for the approved result').fill(question);
  await panel.getByRole('button',{name:'Add selected MCP task to composer'}).click();
  await expect(panel.getByText(/This selected local MCP task is no longer available/)).toBeVisible();
  expect(await page.evaluate(()=>(window as typeof window&{mcpAppendRace?:boolean}).mcpAppendRace)).toBe(true);
  expect(await page.evaluate(async()=>{
    const m='/src/agent-core/agentSelectedMcp.ts',{getSelectedMcpDraft}=await import(m);return !!getSelectedMcpDraft();
  })).toBe(false);
  expect(t.posts).toEqual([]);expect(t.requests.map(x=>x.method)).toEqual(methods);
});
for(const phase of ['call','transfer'] as const){
  for(const race of ['owner','queue','model'] as const){
    test('observed '+race+' ABA at the exact '+phase+' review never grants a later request',async({page})=>{
      const t=await setup(page);await t.begin();
      if(phase==='transfer'){await t.allow();await expect(t.prompt.getByText('Exact selected local MCP model transfer')).toBeVisible();}
      await page.evaluate(async race=>{
        const a='/src/store/useAgentStore.ts',q='/src/store/useTaskQueueStore.ts',s='/src/store/useSettingsStore.ts';
        const {useAgentStore}=await import(a),{useTaskQueueStore}=await import(q),{useSettingsStore}=await import(s);
        if(race==='owner'){
          const before=useAgentStore.getState().currentSessionId;
          useAgentStore.setState({currentSessionId:'different-session'});useAgentStore.setState({currentSessionId:before});
        }else if(race==='queue'){
          const rows=useTaskQueueStore.getState().tasks,running=rows.find((task:any)=>task.status==='running'&&task.title==='Selected local MCP task');
          if(!running)throw Error('No current running selected MCP task');
          useTaskQueueStore.setState({tasks:rows.map((task:any)=>task===running?{...task}:task)});useTaskQueueStore.setState({tasks:rows});
        }else{
          const modelConfig=useSettingsStore.getState().modelConfig;
          useSettingsStore.setState({modelConfig:{...modelConfig}});useSettingsStore.setState({modelConfig});
        }
      },race);
      await expect(t.prompt).toBeHidden();
      expect(t.posts).toHaveLength(1);
      expect(t.requests.filter(x=>x.method==='tools/call')).toHaveLength(phase==='transfer'?1:0);
      await expect(t.final).toHaveCount(0);expect(t.blocked).toEqual([]);
    });
  }
}

test('unsupported downstream-sized question cannot even prepare an opaque task or call the selected server',async({page})=>{
  const t=await setup(page);
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
  await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover '+label,exact:true}));
  await clickExposedMcpAction(page,page.getByRole('button',{name:'Prepare manual call',exact:true}));
  const panel=page.getByRole('group',{name:'Manual local MCP tool'});
  await panel.getByLabel('Tool arguments (JSON)').fill(JSON.stringify({text:arg}));
  await panel.getByRole('button',{name:'Validate and preview call'}).click();
  await panel.getByRole('button',{name:'Prepare selected MCP agent task'}).click();
  await panel.getByLabel('Question for the approved result').fill('é'.repeat(513));
  await expect(panel.getByRole('button',{name:'Add selected MCP task to composer'})).toBeDisabled();
  expect(await page.evaluate(async()=>{
    const path='/src/agent-core/agentSelectedMcp.ts',{getSelectedMcpDraft}=await import(path);return !!getSelectedMcpDraft();
  })).toBe(false);
  expect(t.posts).toEqual([]);expect(t.requests.map(x=>x.method)).toEqual(methods);
});

test('explicit typed model refusal starts no permission, local call or follow-up model request',async({page})=>{
  const t=await setup(page);await t.handoff();t.refuse();await t.composer.press('Enter');
  await expect(page.getByText(/The local model declined to propose the selected action/).first()).toBeVisible();
  await expect(t.prompt).toHaveCount(0);expect(t.requests.map(x=>x.method)).toEqual(methods);expect(t.posts).toHaveLength(1);
  await expect(t.final).toHaveCount(0);expect(t.blocked).toEqual([]);
});
