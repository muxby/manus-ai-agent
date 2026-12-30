import {expect,test,type Page} from '@playwright/test';
const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
const provider='http://127.0.0.1:11976';
const input='  PRIVATE_LOCAL_PRESET_CANARY one  \n  PRIVATE_LOCAL_PRESET_CANARY one  \n two ';
const preset='Clean lines';
const key='manus-workflow-presets-v1';
const library=(last='ToolCall')=>JSON.stringify({version:1,entries:[{name:preset,diagram:JSON.stringify({version:1,
  nodes:['UserMessage','TrimNonblankLines','DeduplicateLines',last].map((type,i)=>({id:'node'+i,type,position:{x:250,y:50+i*80},data:{label:i===1?'PRIVATE_GRAPH_LABEL_CANARY':type}})),
  edges:[1,2,3].map(i=>({id:'edge'+i,source:'node'+(i-1),target:'node'+i}))})}]});
const offeredAction='Workflow.runTextPreset';
const typedProposal=(reference=preset,action=offeredAction)=>JSON.stringify({kind:'invoke',action,reference});
async function setup(page:Page,reply=typedProposal(),presetLibrary=library()){
  const posts:unknown[]=[];const outside:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(),u=new URL(request.url());
    if(u.origin===origin)return route.continue();
    if(u.origin===provider){
      const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'content-type','access-control-allow-methods':'GET, POST, OPTIONS'};
      if(request.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(request.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'preset-fixture'}]}});
      if(request.method()==='POST'&&u.pathname==='/api/chat'){
        posts.push(request.postDataJSON());
        return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    outside.push(request.method()+' '+request.url());return route.abort();
  });
  await page.addInitScript(({provider,library,key})=>{
    if(localStorage.getItem('ai-agent-settings')===null)localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:'ollama',model:'preset-fixture',baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}}}));
    if(localStorage.getItem(key)===null)localStorage.setItem(key,library);
  },{provider,library:presetLibrary,key});
  await page.goto(url);
  const prompt=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const composer=page.getByPlaceholder('Describe your next objective...');
  const allow=()=>prompt.getByRole('button',{name:/^Allow once/}).click();
  const deny=()=>prompt.getByRole('button',{name:/^Deny/}).click();
  async function begin(chosenInput=input){
    await page.getByRole('button',{name:'Use saved text workflow',exact:true}).click();
    const form=page.getByRole('group',{name:'Prepare a saved text workflow task'});
    await form.getByLabel('Saved text workflow preset').selectOption(preset);
    await form.getByLabel('Exact workflow task input').fill(chosenInput);
    const before=posts.length;
    await form.getByRole('button',{name:'Prepare workflow task'}).click();
    await expect(composer).toHaveValue('Use Workflow.runTextPreset with arguments: '+JSON.stringify({name:preset,text:chosenInput}));
    expect(posts).toHaveLength(before);
    await expect(prompt).toBeHidden();
    await composer.press('Enter');
  }
  return {posts,outside,prompt,allow,deny,begin,composer};
}
test('normal task chooses one real saved linear preset and produces its actual local answer only after each exact approval',async({page})=>{
  const t=await setup(page);await t.begin();
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();
  const field=t.prompt.getByLabel('Exact local preset review');
  expect(JSON.parse(await field.inputValue())).toEqual({preset,steps:['Trim nonblank lines','Remove duplicate lines','Word count'],text:input});
  await expect(t.prompt.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
  await expect(t.prompt.getByRole('button',{name:/^Allow this session/})).toHaveCount(0);
  await expect(page.getByText(/Actual approved local workflow word count/)).toHaveCount(0);
  expect(t.posts).toHaveLength(1);
  expect(JSON.stringify(t.posts)).not.toMatch(/PRIVATE_LOCAL_PRESET_CANARY|PRIVATE_GRAPH_LABEL_CANARY/);
  const request=t.posts[0] as {format:unknown;messages:Array<{role:string;content:string}>};
  // The shape never embeds a task's expected action/reference or expected
  // result. A real provider can refuse or propose a wrong (rejected) value.
  expect(request.format).toEqual({type:'object',additionalProperties:false,required:['kind','action','reference'],
    properties:{kind:{type:'string',enum:['invoke','refuse']},action:{type:'string',maxLength:64},reference:{type:'string',maxLength:128}}});
  expect(JSON.stringify(request.format)).not.toMatch(/Workflow.runTextPreset|Clean lines|PRIVATE_/);
  expect(request.messages).toHaveLength(2);
  expect(request.messages[0].content).toContain('Refusal is valid');
  expect(JSON.parse(request.messages[1].content)).toEqual({action:offeredAction,reference:preset});
  await t.allow();
  await expect(t.prompt.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();
  expect(JSON.parse(await field.inputValue())).toEqual({preset,step:1,operation:'Workflow.trimNonblankLines',input:{text:input}});
  await t.allow();
  await expect(t.prompt.getByText('Workflow.deduplicateLines',{exact:true})).toBeVisible();
  expect(JSON.parse(await field.inputValue())).toMatchObject({step:2,input:{text:'PRIVATE_LOCAL_PRESET_CANARY one\nPRIVATE_LOCAL_PRESET_CANARY one\ntwo'}});
  await t.allow();
  await expect(t.prompt.getByText('Utility.wordCount',{exact:true})).toBeVisible();
  expect(JSON.parse(await field.inputValue())).toMatchObject({step:3,input:{text:'PRIVATE_LOCAL_PRESET_CANARY one\ntwo'}});
  await t.allow();
  await expect(page.getByText('Actual approved local workflow word count (not model-generated): 3',{exact:true}).first()).toBeVisible();
  await expect(t.prompt).toBeHidden();
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(library());
});
test('a denied later preset step ends the normal task without a guessed answer or another model request',async({page})=>{
  const t=await setup(page);await t.begin();
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();await t.allow();
  await expect(t.prompt.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();await t.allow();
  await expect(t.prompt.getByText('Workflow.deduplicateLines',{exact:true})).toBeVisible();await t.deny();
  await expect(page.getByText(/The approved text preset stopped without a final result/).first()).toBeVisible();
  await expect(page.getByText(/Permission was not granted for a workflow step/).first()).toBeVisible();
  await expect(t.prompt).toBeHidden();
  await expect(page.getByText(/Actual approved local workflow word count/)).toHaveCount(0);
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('Stop task during the first actual preset operation grants nothing and cannot produce a result',async({page})=>{
  const t=await setup(page);await t.begin();await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();await t.allow();
  await expect(t.prompt.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();
  await t.prompt.getByRole('button',{name:/^Stop task/}).click();await expect(t.prompt).toBeHidden();
  await expect(page.getByText(/Actual approved local workflow word count/)).toHaveCount(0);
  await expect(page.getByText(/Permission was not granted for a workflow step/)).toHaveCount(0);
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('the exact selected preset is retired on observed raw replacement during plan review',async({page})=>{
  const t=await setup(page);await t.begin();
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();
  await page.evaluate(({key,replacement})=>localStorage.setItem(key,replacement),{key,replacement:library('CreateSlug')});
  await t.allow();
  await expect(t.prompt).toBeHidden();
  await expect(page.getByText(/The selected task workflow is no longer available|The approved text preset stopped without a final result/).first()).toBeVisible();
  await expect(page.getByText(/Actual approved local workflow/)).toHaveCount(0);
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('a fabricated model proposal for another preset never opens permission or runs a local step',async({page})=>{
  const t=await setup(page,typedProposal('Different preset'));
  await t.begin();
  await expect(page.getByText(/The approved text preset stopped without a final result/).first()).toBeVisible();
  await expect(t.prompt).toBeHidden();expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
for(const [description,reply,refused] of [
  ['explicit no-action refusal',JSON.stringify({kind:'refuse',action:'',reference:''}),true],
  ['the actual V2 shorthand shape',offeredAction+' "'+preset+'"',false],
  ['the old textual ReAct action','Action: '+offeredAction+'\nAction Input: '+JSON.stringify({name:preset}),false],
  ['another offered action',typedProposal(preset,'MCP.callSelectedLocal'),false],
] as const)test(description+' cannot cause a workflow plan or any local step',async({page})=>{
  const t=await setup(page,reply);await t.begin();
  await expect(page.getByText(refused?/The model did not propose the selected workflow. No workflow step ran./:
    /The approved text preset stopped without a final result/).first()).toBeVisible();
  await expect(t.prompt).toBeHidden();
  await expect(page.getByText(/Actual approved local workflow/)).toHaveCount(0);
  expect(await successfulPresetSteps(page)).toEqual([]);
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('synthetic plan approval is refused rather than running the first step',async({page})=>{
  const t=await setup(page);await t.begin();await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();
  await t.prompt.getByRole('button',{name:/^Allow once/}).evaluate((button:HTMLButtonElement)=>button.click());
  await expect(page.getByText(/Permission not granted for this preset/).first()).toBeVisible();await expect(t.prompt).toBeHidden();
  await expect(page.getByText(/Actual approved local workflow/)).toHaveCount(0);
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('ordinary chat cannot discover the preset bridge in its model tool prompt',async({page})=>{
  const t=await setup(page,'Final Answer: Plain test response.');await t.composer.fill('Say hello.');await t.composer.press('Enter');
  await expect(page.getByText('Plain test response.',{exact:true}).first()).toBeVisible();
  expect(t.posts).toHaveLength(1);
  expect(JSON.stringify(t.posts)).not.toMatch(/Workflow.runTextPreset|PRIVATE_GRAPH_LABEL_CANARY/);
  expect((t.posts[0] as {format?:unknown}).format).toBeUndefined();
  await expect(t.prompt).toBeHidden();expect(t.outside).toEqual([]);
});

// Actual hosted-browser view/owner checks; fixture mutations only, no
// private data. All ordinary task sends and user approvals remain trusted.
test('compact hosted viewport accepts a visible keyboard plan approval but still needs every later operation',async({page})=>{
  await page.setViewportSize({width:1100,height:720});
  const t=await setup(page);await t.begin();
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();
  const allow=t.prompt.getByRole('button',{name:/^Allow once/});
  await expect.poll(()=>t.prompt.evaluate(el=>(el as HTMLDialogElement).open&&el.getAnimations({subtree:true}).every(animation=>animation.playState!=='running'))).toBe(true);
  const handle=await allow.elementHandle();if(!handle)throw Error('Missing actual Allow button');
  try{
    await handle.evaluate(el=>{const node=el as HTMLButtonElement;const mark={trusted:false};Object.defineProperty(node,'__presetKeyboard',{value:mark});
      node.addEventListener('click',event=>{mark.trusted=event.isTrusted&&event.target===node;},{capture:true,once:true});node.focus({preventScroll:true});});
    await page.keyboard.press('Enter');
    expect(await handle.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__presetKeyboard')?.value)).toEqual({trusted:true});
  }finally{await handle.dispose();}
  await expect(t.prompt.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();
  await t.deny();await expect(page.getByText(/The approved text preset stopped without a final result/).first()).toBeVisible();
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('a visible keyboard click on an offscreen Allow button is not a valid preset approval',async({page})=>{
  const t=await setup(page);await t.begin();
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();
  const allow=t.prompt.getByRole('button',{name:/^Allow once/}),handle=await allow.elementHandle();if(!handle)throw Error('Missing actual Allow button');
  try{
    const witness=await handle.evaluate(el=>{const button=el as HTMLButtonElement;Object.assign(button.style,{position:'fixed',left:'-3000px',top:'0px'});
      const mark={trusted:false};Object.defineProperty(button,'__presetOffscreen',{value:mark});button.addEventListener('click',event=>{mark.trusted=event.isTrusted&&event.target===button;},{capture:true,once:true});
      button.focus({preventScroll:true});return {offscreen:button.getBoundingClientRect().right<0,focused:document.activeElement===button};});
    expect(witness).toEqual({offscreen:true,focused:true});await page.keyboard.press('Enter');
    expect(await handle.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__presetOffscreen')?.value)).toEqual({trusted:true});
  }finally{await handle.dispose();}
  await expect(page.getByText(/Permission not granted for this preset/).first()).toBeVisible();await expect(t.prompt).toBeHidden();
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('a pointerless painted cover over the exact preset preview refuses actual approval',async({page})=>{
  const t=await setup(page);await t.begin();
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();
  const field=t.prompt.getByLabel('Exact local preset review');
  const witness=await field.evaluate(el=>{
    const modal=el.closest('dialog');if(!modal||!modal.open)throw Error('Missing exact top-layer dialog');
    const r=el.getBoundingClientRect(),frame=modal.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
    const cover=document.createElement('div');Object.assign(cover.style,{position:'absolute',left:(r.left-frame.left-modal.clientLeft+modal.scrollLeft)+'px',
      top:(r.top-frame.top-modal.clientTop+modal.scrollTop)+'px',width:r.width+'px',height:r.height+'px',zIndex:'99999',background:'#111',pointerEvents:'none'});
    modal.append(cover);const bounds=cover.getBoundingClientRect(),hit=document.elementFromPoint(x,y);
    return {underlying:el.contains(hit),covered:x>bounds.left&&x<bounds.right&&y>bounds.top&&y<bounds.bottom,opacity:getComputedStyle(cover).opacity};
  });
  expect(witness).toEqual({underlying:true,covered:true,opacity:'1'});await t.allow();
  await expect(page.getByText(/Permission not granted for this preset/).first()).toBeVisible();await expect(t.prompt).toBeHidden();
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
const queueModule='/src/store/useTaskQueueStore.ts';
const auditModule='/src/agent-core/security/audit.ts';
async function successfulPresetSteps(page:Page){
  return page.evaluate(async path=>{
    const {auditService}=await import(path);return (await auditService.getLogs()).filter((row:{event_type:string;success:boolean;tool_name:string})=>
      row.event_type==='tool_execution_end'&&row.success===true&&['Workflow.trimNonblankLines','Workflow.deduplicateLines','Utility.wordCount'].includes(row.tool_name)).map((row:{tool_name:string})=>row.tool_name);
  },auditModule);
}
test('equal-field queued replacement and restoration retire the original preset task before any provider request',async({page})=>{
  const t=await setup(page);
  await page.evaluate(async path=>{const {useTaskQueueStore}=await import(path);useTaskQueueStore.getState().setRunnerEnabled(false);},queueModule);
  await t.begin();
  await expect.poll(()=>page.evaluate(async path=>{const {useTaskQueueStore}=await import(path);return useTaskQueueStore.getState().tasks.filter((task:{title:string;status:string})=>task.title==='Selected text workflow task'&&task.status==='queued').length;},queueModule)).toBe(1);
  await page.evaluate(async path=>{
    const {useTaskQueueStore}=await import(path),saved=useTaskQueueStore.getState().tasks;
    useTaskQueueStore.setState({tasks:saved.map((task:object)=>({...task}))});useTaskQueueStore.setState({tasks:saved});
    useTaskQueueStore.getState().setRunnerEnabled(true);
  },queueModule);
  await expect(page.getByText(/The selected task workflow is no longer available/).first()).toBeVisible();
  await expect(t.prompt).toBeHidden();expect(await successfulPresetSteps(page)).toEqual([]);
  expect(t.posts).toHaveLength(0);expect(t.outside).toEqual([]);
});
for(const mutation of ['running-copy','history','profile','model'] as const){
  test('observed '+mutation+' replacement retires the running preset before any later approved step or final',async({page})=>{
    const t=await setup(page);await t.begin();await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();await t.allow();
    await expect(t.prompt.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();await t.allow();
    await expect(t.prompt.getByText('Workflow.deduplicateLines',{exact:true})).toBeVisible();
    await page.evaluate(async({mutation,path})=>{
      const {useTaskQueueStore}=await import(path),saved=useTaskQueueStore.getState().tasks;
      if(mutation==='model'){
        const settingsPath='/src/store/useSettingsStore.ts',{useSettingsStore}=await import(settingsPath);
        const original=useSettingsStore.getState().modelConfig;
        useSettingsStore.getState().setModelConfig({model:'other-model'});useSettingsStore.getState().setModelConfig(original);
      }else if(mutation==='running-copy'){
        useTaskQueueStore.setState({tasks:saved.map((task:object)=>({...task}))});useTaskQueueStore.setState({tasks:saved});
      }else{
        const record=saved.find((task:{status:string})=>task.status==='running');
        if(!record)throw Error('Missing actual running record');
        const field=mutation==='history'?'historyIsolated':'profileId',original=Object.getOwnPropertyDescriptor(record,field);
        record[field]=mutation==='history'?true:'other-profile';useTaskQueueStore.setState({tasks:[...saved]});
        if(original)Object.defineProperty(record,field,original);else delete record[field];
        useTaskQueueStore.setState({tasks:saved});
      }
    },{mutation,path:queueModule});
    await expect(t.prompt).toBeHidden();
    await expect(page.getByText(/The selected task workflow is no longer available|The approved text preset stopped without a final result/).first()).toBeVisible();
    expect(await successfulPresetSteps(page)).toEqual(['Workflow.trimNonblankLines']);
    await expect(page.getByText(/Actual approved local workflow/)).toHaveCount(0);
    expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
  });
}

const diamondLibrary=()=>JSON.stringify({version:1,entries:[{name:preset,diagram:JSON.stringify({version:1,
  nodes:[['r','UserMessage'],['a','NormalizeWhitespace'],['z','TrimNonblankLines'],['join','JoinText'],['tail','ToolCall']].map(([id,type],i)=>({id,type,position:{x:50,y:i*80},data:{label:type}})),
  edges:[{id:'a',source:'r',target:'a'},{id:'z',source:'r',target:'z'},
    {id:'zj',source:'z',target:'join',targetHandle:'first'}, {id:'aj',source:'a',target:'join',targetHandle:'second'},
    {id:'tail',source:'join',target:'tail'}]})}]});
test('selected fork launches two real workers only after both reviews, orders their join by port and feeds its actual result to the suffix',async({page})=>{
  const workers:string[]=[];
  page.on('worker',w=>workers.push(w.url()));
  const t=await setup(page,undefined,diamondLibrary());await t.begin();
  const field=t.prompt.getByLabel('Exact local preset review'),tool=(name:string)=>t.prompt.getByText(name,{exact:true});
  await expect(tool('Workflow.runTextPreset')).toBeVisible();
  const plan=JSON.parse(await field.inputValue());
  expect(plan.links).toContainEqual({from:'z',to:'join',input:'first'});expect(plan.links).toContainEqual({from:'a',to:'join',input:'second'});
  const baseline=workers.length;
  await t.allow();await expect(tool('Workflow.trimNonblankLines')).toBeVisible();
  await t.allow();await expect(tool('Workflow.normalizeWhitespace')).toBeVisible();
  expect(workers).toHaveLength(baseline);
  await t.allow();await expect(tool('Workflow.joinText')).toBeVisible();
  expect(workers.length-baseline).toBe(2);
  const first=input.split('\n').map(s=>s.trim()).join('\n'),second=input.trim().replace(/\s+/g,' ');
  expect(JSON.parse(await field.inputValue()).input).toEqual({first,second});
  await t.allow();await expect(tool('Utility.wordCount')).toBeVisible();
  expect(JSON.parse(await field.inputValue()).input).toEqual({text:first+'\n'+second});
  await t.allow();await expect(page.getByText('Actual approved local workflow word count (not model-generated): 10',{exact:true}).first()).toBeVisible();
  expect(t.posts).toHaveLength(1);expect(JSON.stringify(t.posts)).not.toMatch(/PRIVATE_LOCAL_PRESET_CANARY/);
  expect(t.outside).toEqual([]);
});
test('denial of the second branch in a selected fork starts zero workers or downstream operations',async({page})=>{
  const workers:string[]=[];page.on('worker',w=>workers.push(w.url()));
  const t=await setup(page,undefined,diamondLibrary());await t.begin();
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();
  const before=workers.length;
  await t.allow();await expect(t.prompt.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();
  await t.allow();await expect(t.prompt.getByText('Workflow.normalizeWhitespace',{exact:true})).toBeVisible();
  await t.deny();await expect(page.getByText(/The approved text preset stopped without a final result/).first()).toBeVisible();
  expect(workers).toHaveLength(before);await expect(t.prompt).toBeHidden();expect(t.posts).toHaveLength(1);
});
test('selected condition executes only its matched subworkflow, reviews the actual bounded repeat and returns the typed count',async({page})=>{
  const diagram={version:2,format:'named-text-subworkflow-snapshot',
    nodes:[['r','UserMessage',{}],['c','Condition',{conditionLiteral:'CANARY'}],
      ['child','SubWorkflow',{subworkflow:{name:'Pair copies',steps:[{kind:'Loop',copies:2}]}}],
      ['yes','ToolCall',{}],['no','CreateSlug',{}]].map(([id,type,config],i)=>({id,type,position:{x:100,y:i*80},data:{label:type,...config as object}})),
    edges:[{id:'rc',source:'r',target:'c'},{id:'y',source:'c',target:'child',sourceHandle:'match'},{id:'t',source:'child',target:'yes'},
      {id:'n',source:'c',target:'no',sourceHandle:'otherwise'}]};
  const lib=JSON.stringify({version:1,entries:[{name:preset,diagram:JSON.stringify(diagram)}]});
  const t=await setup(page,undefined,lib);await t.begin();const field=t.prompt.getByLabel('Exact local preset review');
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();await t.allow();
  await expect(t.prompt.getByText('Workflow.containsLiteral',{exact:true})).toBeVisible();
  expect(JSON.parse(await field.inputValue()).input).toEqual({text:input,literal:'CANARY'});await t.allow();
  await expect(t.prompt.getByText('Workflow.appendRepeatCopy',{exact:true})).toBeVisible();
  expect(JSON.parse(await field.inputValue()).input).toEqual({original:input,accumulated:input,copy:2,totalCopies:2});await t.allow();
  await expect(t.prompt.getByText('Utility.wordCount',{exact:true})).toBeVisible();
  expect(JSON.parse(await field.inputValue()).input).toEqual({text:input+'\n'+input});await t.allow();
  await expect(page.getByText('Actual approved local workflow word count (not model-generated): 10',{exact:true}).first()).toBeVisible();
  expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('ready frontier gives two actual workers distinct upstream port values before a later dependency and join',async({page})=>{
  const names=[['r','UserMessage'],['s','SplitFirstLine'],['a','NormalizeWhitespace'],['b','DeduplicateLines'],
    ['c','TrimNonblankLines'],['j','JoinText'],['z','ToolCall']];
  const edge=(source:string,target:string,sourceHandle?:string,targetHandle?:string)=>({id:source+target,source,target,sourceHandle,targetHandle});
  const diagram={version:1,nodes:names.map(([id,type],i)=>({id,type,position:{x:20,y:i*80},data:{label:type}})),
    edges:[edge('r','s'),edge('s','a','first-line'),edge('s','b','rest'),edge('a','c'),edge('c','j',undefined,'first'),edge('b','j',undefined,'second'),edge('j','z')]};
  const lib=JSON.stringify({version:1,entries:[{name:preset,diagram:JSON.stringify(diagram)}]});
  const workers:string[]=[];page.on('worker',w=>workers.push(w.url()));
  const t=await setup(page,undefined,lib);await t.begin();
  const tool=(n:string)=>t.prompt.getByText(n,{exact:true}),field=t.prompt.getByLabel('Exact local preset review');
  await expect(tool('Workflow.runTextPreset')).toBeVisible();await t.allow();await expect(tool('Workflow.splitFirstLine')).toBeVisible();
  await t.allow();await expect(tool('Workflow.normalizeWhitespace')).toBeVisible();
  const first=input.split('\n')[0],rest=input.slice(first.length+1),initial=workers.length;
  expect(JSON.parse(await field.inputValue()).input).toEqual({text:first});await t.allow();
  await expect(tool('Workflow.deduplicateLines')).toBeVisible();expect(JSON.parse(await field.inputValue()).input).toEqual({text:rest});
  expect(workers).toHaveLength(initial);await t.allow();
  await expect(tool('Workflow.trimNonblankLines')).toBeVisible();
  expect(JSON.parse(await field.inputValue()).input).toEqual({text:first.trim().replace(/\s+/g,' ')});
  expect(workers.slice(initial)).toHaveLength(2);for(const url of workers.slice(initial))expect(url).toContain('parallelTextWorker');
  await t.allow();await expect(tool('Workflow.joinText')).toBeVisible();expect(JSON.parse(await field.inputValue()).input).toEqual({first:first.trim(),second:rest});
  await t.allow();await expect(tool('Utility.wordCount')).toBeVisible();await t.allow();
  await expect(page.getByText('Actual approved local workflow word count (not model-generated): 5',{exact:true}).first()).toBeVisible();
  expect(t.posts).toHaveLength(1);expect(JSON.stringify(t.posts)).not.toMatch(/PRIVATE_LOCAL_PRESET_CANARY/);expect(t.outside).toEqual([]);
});
test('a selected text result stays exact inert text in chat rather than becoming an active link or another request',async({page})=>{
  const diagram={version:1,nodes:['UserMessage','ReviewText'].map((type,i)=>({id:'n'+i,type,position:{x:50,y:i*80},data:{label:type}})),
    edges:[{id:'edge',source:'n0',target:'n1'}]};
  const lib=JSON.stringify({version:1,entries:[{name:preset,diagram:JSON.stringify(diagram)}]});
  const literal='Review [example](https://example.invalid/fixture) and **bold** with _underscores_.';
  const t=await setup(page,undefined,lib);await t.begin(literal);
  await expect(t.prompt.getByText('Workflow.runTextPreset',{exact:true})).toBeVisible();await t.allow();
  await expect(t.prompt.getByText('Workflow.reviewText',{exact:true})).toBeVisible();await t.allow();
  const prefix='Actual approved local workflow result (not model-generated): ';
  const final=page.getByText(/^Actual approved local workflow result \(not model-generated\): /).first();
  await expect(final).toBeVisible();
  expect(JSON.parse((await final.innerText()).slice(prefix.length))).toBe(literal);
  await expect(final.getByRole('link')).toHaveCount(0);expect(t.posts).toHaveLength(1);
  expect(JSON.stringify(t.posts)).not.toMatch(/example\.invalid/);expect(t.outside).toEqual([]);
});
