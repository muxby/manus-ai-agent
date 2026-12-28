import {test,expect,type Page} from '@playwright/test';

const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
const origin=new URL(app).origin;
const localEndpoint='http://127.0.0.1:11994';
const sessionA='memory-finder-garden',sessionB='memory-finder-meadow';
const objective='Write an outline for a garden walk.';
const records=[
  {id:'memory:walk',source:'memory',title:'River stone walk',content:'Yellow garden flowers.',updatedAt:1},
  {id:'memory:harbor',source:'memory',title:'Harbor list',content:'A river stone fits the garden.',updatedAt:2},
  {id:'memory:sketch',source:'memory',title:'River stone sketch',content:'A river stone beside the path.',updatedAt:3},
  {id:'memory:meadow',source:'memory',title:'North meadow',content:'A green woodland path.',updatedAt:4},
  {id:'memory:old',source:'memory',title:'River stone older note',content:'River stone '+'x'.repeat(4097),updatedAt:5},
  {id:'file:garden',source:'file',title:'Unrelated river stone file',content:'A separate garden file.',updatedAt:6},
  {id:'session:garden',source:'session',sessionId:sessionA,title:'Unrelated river stone session',content:'A separate garden conversation.',updatedAt:7},
];
test.use({serviceWorkers:'block'});
async function setup(page:Page,local=true){
  const blocked:string[]=[];
  await page.context().route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(url.pathname))
      return route.continue();
    blocked.push(request.method()+' '+url.origin+url.pathname);return route.abort();
  });
  await page.addInitScript(({documents,provider,A,B,local})=>{
    if(localStorage.getItem('memory-finder-test-initialized'))return;
    localStorage.setItem('memory-finder-test-initialized','1');
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      ...(local?{modelConfig:{provider:'ollama',model:'garden-fixture',baseUrl:provider,maxTokens:256,temperature:0},
        providerAccessPoints:{ollama:provider}}:{})}}));
    localStorage.setItem('manus-workspace-index',JSON.stringify({version:0,state:{documents}}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{
      sessions:[{id:A,title:'Garden walk',status:'completed',timestamp:1},{id:B,title:'Meadow walk',status:'completed',timestamp:2}],currentSessionId:A,
    }}));
  },{documents:records,provider:localEndpoint,A:sessionA,B:sessionB,local});
  await page.goto(app);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill(objective);
  const picker=page.getByLabel('Attach a memory note',{exact:true});
  const open=page.getByRole('button',{name:'Find saved memory notes',exact:true});
  const panel=page.getByRole('region',{name:'Local memory note finder',exact:true});
  const preview=panel.getByRole('region',{name:'Reviewed local memory note',exact:true});
  const query=panel.getByRole('searchbox',{name:'Literal phrase',exact:true});
  const search=panel.getByRole('button',{name:'Search local notes',exact:true});
  const result=(name:string)=>panel.getByRole('button',{name:new RegExp('^Review memory result [0-9]+: '+name+'$')});
  const show=async()=>{
    await open.click();await expect(panel).toBeVisible();await expect(query).toHaveValue('');
    await query.fill('river stone');await search.click();
    await expect(result('Harbor list')).toBeVisible();
    await result('Harbor list').click();await expect(preview.getByText(records[1].content,{exact:true})).toBeVisible();
  };
  const noTask=async()=>{
    await expect(composer).toHaveValue(objective);
    await expect(page.getByText('Memory notes selected for queued or running tasks:',{exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>{
      const read=(key:string,field:string)=>JSON.parse(localStorage.getItem(key)||'null')?.state?.[field]??[];
      return [read('manus-task-queue-store','tasks'),read('manus-approval-store','requests')];
    })).toEqual([[],[]]);
    expect(blocked).toEqual([]);
  };
  return {composer,picker,open,panel,preview,query,search,result,show,noTask};
}
const savedMemory=async(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.filter((entry:{source:string})=>entry.source==='memory'));

test('explicit local memory finder previews one note without choosing or submitting anything',async({page})=>{
  test.setTimeout(60_000);
  const f=await setup(page);
  await f.picker.selectOption(records[0].id);
  await expect(f.picker).toHaveValue(records[0].id);
  const before=await savedMemory(page);
  const beforeDraft=await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:'+encodeURIComponent('memory-finder-garden')));
  const keysBefore=await page.evaluate(()=>Object.keys(localStorage).sort());
  await f.open.evaluate(button=>(button as HTMLButtonElement).click());
  await expect(f.panel).toHaveCount(0);
  await f.open.click();await expect(f.panel).toBeVisible();
  await f.query.fill('river stone');
  await expect(f.panel.getByRole('button',{name:/^Review memory result /})).toHaveCount(0);
  await f.search.evaluate(button=>(button as HTMLButtonElement).click());
  await expect(f.panel.getByRole('button',{name:/^Review memory result /})).toHaveCount(0);
  await f.search.click();
  await expect(f.panel.getByRole('status')).toContainText('3 of 4 eligible notes matched.');
  await expect(f.panel.getByRole('button',{name:/^Review memory result /})).toHaveCount(3);
  await expect(f.result('River stone walk')).toContainText('Title matched');
  await expect(f.result('Harbor list')).toContainText('Note text matched');
  await expect(f.result('River stone sketch')).toContainText('Title and note text matched');
  for(const record of records){
    await expect(f.panel.getByText(record.content,{exact:true})).toHaveCount(0);
  }
  for(const record of records.slice(3)){
    await expect(f.panel.getByText(record.title,{exact:true})).toHaveCount(0);
  }
  await f.result('Harbor list').evaluate(button=>(button as HTMLButtonElement).click());
  await expect(f.preview).toHaveCount(0);
  // Keep the actual button identity and aria label but tamper its displayed
  // title: a real pointer click cannot review a differently labelled note.
  await f.result('Harbor list').evaluate(button=>{button.children[0].textContent='Another garden list';});
  await f.result('Harbor list').click();
  await expect(f.panel).toHaveCount(0);
  await f.open.click();await f.query.fill('river stone');await f.search.click();
  await f.result('Harbor list').click();
  await expect(f.preview.getByText(records[1].content,{exact:true})).toBeVisible();
  await expect(f.panel.getByText(records[0].content,{exact:true})).toHaveCount(0);
  await expect(f.panel.getByText(records[2].content,{exact:true})).toHaveCount(0);
  await expect(f.picker).toHaveValue(records[0].id);
  await f.preview.getByRole('button',{name:'Close note preview',exact:true}).click();
  await expect(f.preview).toHaveCount(0);
  await expect(f.result('Harbor list')).toBeVisible();
  // A raw control replacement without a React input event cannot authorize
  // review of a result from the older visible query. A controlled input can
  // be restored by an incidental render between separate automation calls;
  // tamper the same connected field at the actual old button's native
  // capture phase, immediately before React's delegated click handler.
  await expect(f.query).toHaveValue('river stone');
  const oldQuery=await f.query.elementHandle(),oldResult=await f.result('Harbor list').elementHandle();
  if(!oldQuery||!oldResult)throw Error('Expected exact old finder controls');
  await oldResult.evaluate((node,fieldNode)=>{
    const control=node as HTMLButtonElement,field=fieldNode as HTMLInputElement;
    const host=control.closest('section[aria-label="Local memory note finder"]');
    const label=control.getAttribute('aria-label');
    if(!host?.isConnected||!control.isConnected||!field.isConnected||!host.contains(field)||
      host.querySelectorAll('input[type="search"]').length!==1||host.querySelector('input[type="search"]')!==field||
      field.value!=='river stone'||!label?.endsWith(': Harbor list'))throw Error('Old finder controls changed before the click');
    const evidence={calls:0,trusted:false,exactButton:false,exactQuery:false,before:'',after:''};
    Object.defineProperty(control,'__finderRawQueryClickEvidence',{value:evidence});
    control.addEventListener('click',event=>{
      evidence.calls++;
      evidence.trusted=event.isTrusted;
      evidence.exactButton=event.currentTarget===control&&event.target instanceof Node&&control.contains(event.target)&&
        control.isConnected&&host.isConnected&&control.closest('section[aria-label="Local memory note finder"]')===host&&
        control.getAttribute('aria-label')===label;
      evidence.exactQuery=field.isConnected&&host.contains(field)&&host.querySelectorAll('input[type="search"]').length===1&&
        host.querySelector('input[type="search"]')===field;
      if(!evidence.trusted||!evidence.exactButton||!evidence.exactQuery)return;
      evidence.before=field.value;
      field.value='another garden phrase';
      evidence.after=field.value;
    },{capture:true,once:true});
  },oldQuery);
  await oldResult.click();
  expect(await oldResult.evaluate(node=>(node as HTMLButtonElement&{__finderRawQueryClickEvidence?:unknown}).__finderRawQueryClickEvidence))
    .toEqual({calls:1,trusted:true,exactButton:true,exactQuery:true,before:'river stone',after:'another garden phrase'});
  await expect(f.panel).toHaveCount(0);
  await expect(f.preview).toHaveCount(0);
  await expect(f.picker).toHaveValue(records[0].id);await f.noTask();
  expect(await savedMemory(page)).toEqual(before);
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:'+encodeURIComponent('memory-finder-garden')))).toBe(beforeDraft);
  expect(await page.evaluate(()=>Object.keys(localStorage).sort())).toEqual(keysBefore);
  await f.open.click();await f.query.fill('river stone');await f.search.click();
  await f.result('Harbor list').click();
  await f.query.fill('woodland path');
  await expect(f.preview).toHaveCount(0);
  await expect(f.panel.getByRole('button',{name:/^Review memory result /})).toHaveCount(0);
  await f.search.click();await expect(f.panel.getByRole('status')).toContainText('1 of 4 eligible notes matched.');
  await expect(f.result('North meadow')).toBeVisible();
  await page.setViewportSize({width:1100,height:560});
  await expect(f.composer).toBeInViewport();
  await expect(page.getByRole('button',{name:'Send objective',exact:true})).toBeInViewport();
  await f.query.press('Escape');await expect(f.panel).toHaveCount(0);await expect(f.open).toBeFocused();
  await f.open.click();await expect(f.query).toHaveValue('');
  await page.getByRole('button',{name:'Close memory note finder',exact:true}).click();
  await expect(f.panel).toHaveCount(0);
  await expect(f.picker).toHaveValue(records[0].id);await f.noTask();
  expect(await savedMemory(page)).toEqual(before);
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:'+encodeURIComponent('memory-finder-garden')))).toBe(beforeDraft);
  expect(await page.evaluate(()=>Object.keys(localStorage).sort())).toEqual(keysBefore);
});

test('local memory finder clears exact receipts on owner, view, note and page transitions without a configured local model',async({page})=>{
  test.setTimeout(60_000);
  const f=await setup(page,false);
  await expect(f.picker).toBeDisabled();
  await f.show();
  await page.evaluate(async ({id,title,body})=>{
    const module='/src/store/useWorkspaceIndexStore.ts';
    const {useWorkspaceIndexStore}=await import(module);
    const state=useWorkspaceIndexStore.getState();
    state.saveMemoryNote(title,'A different garden path.',id);
    state.saveMemoryNote(title,body,id);
  },{id:records[1].id,title:records[1].title,body:records[1].content});
  await expect(f.panel).toHaveCount(0);
  await f.show();
  // A notification with the same collection identity still retires exact
  // rendered note text if that object was changed and restored.
  await page.evaluate(async id=>{
    const module='/src/store/useWorkspaceIndexStore.ts';
    const {useWorkspaceIndexStore}=await import(module);
    const documents=useWorkspaceIndexStore.getState().documents;
    const note=documents.find((entry:{id:string})=>entry.id===id);
    if(!note)throw Error('Expected garden note');
    const original=note.content;
    note.content='Another garden path.';
    useWorkspaceIndexStore.setState({documents});
    note.content=original;
    useWorkspaceIndexStore.setState({documents});
  },records[1].id);
  await expect(f.panel).toHaveCount(0);
  await f.show();
  await page.evaluate(async id=>{
    const module='/src/store/useWorkspaceIndexStore.ts';
    const {useWorkspaceIndexStore}=await import(module);
    const documents=useWorkspaceIndexStore.getState().documents;
    useWorkspaceIndexStore.setState({documents:documents.filter((entry:{id:string})=>entry.id!==id)});
    useWorkspaceIndexStore.setState({documents});
  },records[1].id);
  await expect(f.panel).toHaveCount(0);
  await f.show();
  await page.evaluate(async ({A,B})=>{
    const module='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(module);
    const state=useAgentStore.getState();state.setCurrentSession(B);state.setCurrentSession(A);
  },{A:sessionA,B:sessionB});
  await expect(f.panel).toHaveCount(0);
  await f.show();
  await page.evaluate(async()=>{
    const module='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(module);
    const state=useAgentStore.getState();state.setView('settings');state.setView('workspace');
  });
  await expect(f.panel).toHaveCount(0);
  await f.show();
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
  await expect(f.panel).toHaveCount(0);
  await f.show();
  await page.evaluate(()=>{
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  });
  await expect(f.panel).toHaveCount(0);
  await f.show();
  await page.evaluate(()=>{
    const previous=Object.getOwnPropertyDescriptor(document,'hidden');
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    try{document.dispatchEvent(new Event('visibilitychange'));}
    finally{if(previous)Object.defineProperty(document,'hidden',previous);else Reflect.deleteProperty(document,'hidden');}
  });
  await expect(f.panel).toHaveCount(0);
  await f.show();
  await page.evaluate(async id=>{
    const module='/src/store/useWorkspaceIndexStore.ts';
    const {useWorkspaceIndexStore}=await import(module);
    const documents=useWorkspaceIndexStore.getState().documents;
    const note=documents.find((entry:{id:string})=>entry.id===id);
    useWorkspaceIndexStore.setState({documents:[...documents,{...note}]});
  },records[1].id);
  await expect(f.panel).toHaveCount(0);
  await f.open.click();await f.query.fill('river stone');await f.search.click();
  await expect(f.panel.getByRole('status')).toContainText('too large, malformed or ambiguous');
  await expect(f.panel.getByRole('button',{name:/^Review memory result /})).toHaveCount(0);
  await expect(f.preview).toHaveCount(0);
  await page.reload();
  await expect(f.panel).toHaveCount(0);await f.noTask();
});
