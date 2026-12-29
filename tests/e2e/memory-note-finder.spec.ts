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

test('explicit current Finder review selects only the ordinary unsent note, then separate Send and consent own the read',async({page})=>{
  test.setTimeout(90_000);
  await page.setViewportSize({width:1920,height:1800});
  const f=await setup(page),target=records[1],other=records[0];
  const control=f.preview.getByRole('button',{name:'Select this reviewed note for next task',exact:true});
  const selected=page.getByRole('button',{name:'Remove selected note',exact:true});
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  const chats:Array<Array<{role:string;content:string}>>=[],refs:string[]=[],unexpected:string[]=[];
  let tags=0;
  await page.route(localEndpoint+'/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==localEndpoint||url.search||url.hash||!['/api/tags','/api/chat'].includes(url.pathname)){
      unexpected.push('outside local fixture');return route.abort();
    }
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&url.pathname==='/api/tags'){tags++;return route.fulfill({headers,json:{models:[{name:'garden-fixture'}]}});}
    if(req.method()!=='POST'||url.pathname!=='/api/chat'||chats.length>=3){unexpected.push('unexpected request');return route.abort();}
    const body=req.postDataJSON();expect(body.model).toBe('garden-fixture');
    const messages=body.messages as Array<{role:string;content:string}>;
    chats.push(messages);
    const last=messages.at(-1)?.content||'';
    let answer:string;
    if(last.startsWith('Observation: ')){
      expect(chats.length).toBe(3);
      expect(JSON.parse(last.slice('Observation: '.length))).toMatchObject({title:target.title,text:target.content});
      answer='Final Answer: Reviewed garden note verified.';
    }else{
      expect(messages[0]?.content).toContain('**Memory.readNote**');
      const ref=/exact opaque reference ID: "([a-f0-9-]{36})"/.exec(last)?.[1];
      if(!ref){unexpected.push('missing opaque reference');return route.abort();}
      expect(ref).not.toBe(target.id);refs.push(ref);
      expect(JSON.stringify(messages)).not.toContain(target.title);
      expect(JSON.stringify(messages)).not.toContain(target.content);
      expect(JSON.stringify(messages)).not.toContain(target.id);
      answer='Action: Memory.readNote\nAction Input: '+JSON.stringify({id:ref});
    }
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  const persisted=()=>page.evaluate(({A,B})=>({
    a:localStorage.getItem('manus-composer-draft-v2:session:'+A),
    b:localStorage.getItem('manus-composer-draft-v2:session:'+B),
    queue:localStorage.getItem('manus-task-queue-store'),approval:localStorage.getItem('manus-approval-store'),
    transcript:localStorage.getItem('manus-transcript-store'),
  }),{A:sessionA,B:sessionB});
  const baseline=await persisted(),notesBefore=await savedMemory(page);
  const noExecution=async()=>{
    await f.noTask();expect(chats).toEqual([]);expect(tags).toBe(0);expect(unexpected).toEqual([]);
    expect(await persisted()).toEqual(baseline);expect(await savedMemory(page)).toEqual(notesBefore);
  };
  const ready=async()=>{
    await expect(control).toHaveCount(1);
    const handle=await control.elementHandle();if(!handle)throw Error('Missing exact Finder Select control');
    try{
      await expect.poll(()=>handle.evaluate(async button=>{
        if(!(button instanceof HTMLButtonElement)||button.disabled)return false;
        const section=button.closest('[aria-label="Reviewed local memory note"]');
        const title=section?.querySelector('h4'),body=section?.querySelector('pre');
        if(!(title instanceof HTMLElement)||!(body instanceof HTMLElement))return false;
        const targets=[button,title,body],samples:string[]=[];
        for(let frame=0;frame<3;frame++){
          await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
          const v=window.visualViewport;
          if(document.hidden||!document.hasFocus()||button.disabled||v&&(v.scale!==1||v.offsetLeft!==0||v.offsetTop!==0))return false;
          const frameGeometry:unknown[]=[];
          for(const target of targets){
            if(!target.isConnected||!section?.contains(target))return false;
            const rect=target.getBoundingClientRect();
            let l=0,t=0,r=Math.min(innerWidth,v?.width??innerWidth),b=Math.min(innerHeight,v?.height??innerHeight);
            const chain:number[][]=[];
            for(let p:HTMLElement|null=target;p;p=p.parentElement){
              const css=getComputedStyle(p),q=p.getBoundingClientRect(),x=q.left+p.clientLeft,y=q.top+p.clientTop;
              if(p.hidden||p.inert||p.getAttribute('aria-hidden')==='true'||css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1)return false;
              chain.push([q.left,q.top,q.right,q.bottom,p.clientWidth,p.clientHeight,p.scrollLeft,p.scrollTop]);
              if(p===target)continue;
              if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);r=Math.min(r,x+p.clientWidth);}
              if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
            }
            if(rect.width<=0||rect.height<=0||rect.left<l||rect.top<t||rect.right>r||rect.bottom>b)return false;
            const dx=Math.min(6,rect.width/4),dy=Math.min(6,rect.height/4);
            if(![[rect.left+dx,rect.top+dy],[rect.right-dx,rect.top+dy],[rect.left+dx,rect.bottom-dy],[rect.right-dx,rect.bottom-dy],
              [(rect.left+rect.right)/2,(rect.top+rect.bottom)/2]].every(([x,y])=>{const hit=document.elementFromPoint(x,y);return !!hit&&target.contains(hit);}))return false;
            frameGeometry.push(chain);
          }
          samples.push(JSON.stringify(frameGeometry));
        }
        return samples.length===3&&samples.every(value=>value===samples[0]);
      })).toBe(true);
      return handle;
    }catch(error){await handle.dispose();throw error;}
  };
  const choose=async()=>{
    const button=await ready();
    try{await button.click();}finally{await button.dispose();}
    await expect(f.panel).toHaveCount(0);await expect(f.picker).toHaveValue(target.id);await expect(selected).toBeVisible();
  };
  // Existing selected note is never replaced. Ordinary review still works.
  await f.picker.selectOption(other.id);await f.show();
  await expect(control).toHaveCount(0);await expect(f.picker).toHaveValue(other.id);
  await page.getByRole('button',{name:'Close memory note finder',exact:true}).click();
  await selected.click();await expect(f.picker).toHaveValue('');await noExecution();
  // Conflicting unsent file is not selected or read by Finder.
  await page.getByLabel('Attach text files',{exact:true}).setInputFiles({name:'garden-other.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic file for selection conflict.')});
  await f.show();await expect(control).toHaveCount(0);await expect(f.picker).toHaveValue('');
  await page.getByRole('button',{name:'Close memory note finder',exact:true}).click();
  await page.getByTitle('Remove attachment').click();await noExecution();
  await f.show();
  // Synthetic activation alone changes no selection.
  await control.evaluate(button=>{if(button instanceof HTMLButtonElement)button.click();});
  await expect(f.picker).toHaveValue('');await noExecution();
  // A transformed clipping ancestor mixes rendered rectangle positions
  // with untransformed client sizes. Make a tiny actual clipped edge while
  // the old inset hit probes still land in the real current Select control.
  const transformed=await ready();
  try{
    const point=await transformed.evaluate(async button=>{
      if(!(button instanceof HTMLButtonElement)||!button.isConnected)throw Error('Missing current transformed Select control');
      const host=button.closest('[aria-label="Reviewed local memory note"]');
      if(!(host instanceof HTMLElement)||!host.isConnected)throw Error('Missing exact current reviewed clip ancestor');
      const original=host.getAttribute('style'),scale=.98,originalHost=host.getBoundingClientRect(),originalButton=button.getBoundingClientRect();
      const borderBottom=host.offsetHeight-host.clientHeight-host.clientTop;
      const height=originalButton.bottom-originalHost.top+borderBottom-2/scale;
      if(!Number.isFinite(height)||height<=0||height>=originalHost.height)throw Error('No bounded transformed clip fixture');
      const restore=()=>{if(original===null)host.removeAttribute('style');else host.setAttribute('style',original);};
      Object.defineProperty(button,'__memorySelectTransformRestore',{value:restore});
      Object.assign(host.style,{transformOrigin:'top left',transform:'scale('+scale+')',overflow:'hidden',boxSizing:'border-box',height:height+'px'});
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      const sample=()=>{
        const h=host.getBoundingClientRect(),b=button.getBoundingClientRect(),css=getComputedStyle(host);
        const actualBottom=h.top+(host.clientTop+host.clientHeight)*scale,approxBottom=h.top+host.clientTop+host.clientHeight;
        const clipped=b.bottom-actualBottom,dx=Math.min(6,b.width/4),dy=Math.min(6,b.height/4);
        const probes=[[b.left+dx,b.top+dy],[b.right-dx,b.top+dy],[b.left+dx,b.bottom-dy],[b.right-dx,b.bottom-dy],
          [(b.left+b.right)/2,(b.top+b.bottom)/2]];
        const fullOldHits=probes.every(([x,y])=>{const hit=document.elementFromPoint(x,y);return !!hit&&button.contains(hit);});
        const clippedEdge=document.elementFromPoint((b.left+b.right)/2,b.bottom-clipped/2);
        return {valid:button.isConnected&&host.isConnected&&host.contains(button)&&css.transform!=='none'&&css.overflowY==='hidden'&&
          clipped>0&&clipped<Math.min(5,dy)&&b.bottom<=approxBottom&&fullOldHits&&!!clippedEdge&&!button.contains(clippedEdge),
          x:(b.left+b.right)/2,y:(b.top+b.bottom)/2};
      };
      const before=sample();if(!before.valid)throw Error('Expected real transformed clipped edge with old inset hits');
      const marker={trusted:false,exact:false,clipped:false};Object.defineProperty(button,'__memorySelectTransform',{value:marker});
      button.addEventListener('click',event=>{
        const current=sample();
        marker.trusted=event.isTrusted;marker.exact=event.currentTarget===button&&event.target instanceof Node&&button.contains(event.target);
        marker.clipped=current.valid&&current.x===before.x&&current.y===before.y;
      },{capture:true,once:true});
      return {x:before.x,y:before.y};
    });
    // No evaluator movement or locator scrolling after the exact clip was
    // measured: use one genuine pointer click at that exposed local center.
    await page.mouse.click(point.x,point.y);
    expect(await transformed.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__memorySelectTransform')?.value))
      .toEqual({trusted:true,exact:true,clipped:true});
    await expect(f.picker).toHaveValue('');await expect(selected).toHaveCount(0);await noExecution();
  }finally{
    await transformed.evaluate(button=>{const restore:unknown=Object.getOwnPropertyDescriptor(button,'__memorySelectTransformRestore')?.value;
      if(typeof restore==='function')restore();});
    await transformed.dispose();
  }
  await expect(f.preview).toBeVisible();
  // The inner clip has unit geometry of its own. Its nonclipping parent
  // scales it. Require ALL three reviewed controls to pass the prior bounds
  // and inset probes, even while the Select control has a real clipped edge.
  const nested=await ready();
  try{
    const point=await nested.evaluate(async button=>{
      if(!(button instanceof HTMLButtonElement)||!button.isConnected)throw Error('Missing nested Select control');
      const host=button.closest('[aria-label="Reviewed local memory note"]'),outer=host?.parentElement;
      if(!(host instanceof HTMLElement)||!(outer instanceof HTMLElement)||outer.getAttribute('aria-label')!=='Local memory note finder')
        throw Error('Missing exact nested review containers');
      const title=host.querySelector('h4'),body=host.querySelector('pre');
      if(!(title instanceof HTMLElement)||!(body instanceof HTMLElement))throw Error('Missing reviewed title/body');
      const originals=[outer.getAttribute('style'),host.getAttribute('style')],scale=.97;
      const originalHost=host.getBoundingClientRect(),originalButton=button.getBoundingClientRect();
      const height=originalButton.bottom-originalHost.top+host.offsetHeight-host.clientHeight-host.clientTop-2/scale;
      if(!Number.isFinite(height)||height<=0||height>=originalHost.height)throw Error('No nested clip extent');
      const restore=()=>{[outer,host].forEach((e,i)=>{
        if(originals[i]===null)e.removeAttribute('style');else e.setAttribute('style',originals[i]!);
      });return [outer,host].every((e,i)=>e.getAttribute('style')===originals[i]);};
      Object.defineProperty(button,'__memoryNestedRestore',{value:restore,configurable:true});
      Object.assign(host.style,{overflow:'hidden',boxSizing:'border-box',height:height+'px'});
      Object.assign(outer.style,{overflow:'visible',transformOrigin:'top left',transform:'scaleY('+scale+')'});
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      const witness=()=>{
        const h=host.getBoundingClientRect(),b=button.getBoundingClientRect(),hc=getComputedStyle(host),oc=getComputedStyle(outer);
        const viewport=window.visualViewport;
        if(!viewport||viewport.scale!==1||viewport.offsetLeft!==0||viewport.offsetTop!==0||!document.hasFocus()||document.hidden)return false;
        // The outer node alone scales the physical client-box bounds. Use
        // a measured edge hit as separate evidence, not just inferred math.
        const actual=h.bottom-(host.offsetHeight-host.clientHeight-host.clientTop)*scale;
        const clipped=b.bottom-actual,edge=document.elementFromPoint((b.left+b.right)/2,b.bottom-clipped/2);
        if(host.parentElement!==outer||button.closest('[aria-label="Reviewed local memory note"]')!==host||
          ![button,title,body].every(e=>e.isConnected&&host.contains(e))||hc.transform!=='none'||
          !['1','normal',''].includes(hc.getPropertyValue('zoom'))||hc.overflowY!=='hidden'||
          oc.overflowX!=='visible'||oc.overflowY!=='visible'||oc.transform==='none'||
          !(clipped>0&&clipped<Math.min(5,b.height/4))||!edge||button.contains(edge))return false;
        return [button,title,body].every(e=>{
          const q=e.getBoundingClientRect();
          let l=0,t=0,r=Math.min(innerWidth,viewport.width),b=Math.min(innerHeight,viewport.height);
          for(let p=e.parentElement;p;p=p.parentElement){
            const css=getComputedStyle(p),pq=p.getBoundingClientRect(),x=pq.left+p.clientLeft,y=pq.top+p.clientTop;
            const paint=css.contain.split(/\s+/).some(v=>['paint','content','strict'].includes(v))||css.getPropertyValue('content-visibility')==='auto';
            const cx=paint||/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX),cy=paint||/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY);
            if((cx||cy)&&(css.transform!=='none'||!['1','normal',''].includes(css.getPropertyValue('zoom'))))return false;
            if(cx){l=Math.max(l,x);r=Math.min(r,x+p.clientWidth);}
            if(cy){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
          }
          if(q.width<=0||q.height<=0||q.left<l||q.top<t||q.right>r||q.bottom>b)return false;
          const dx=Math.min(6,q.width/4),dy=Math.min(6,q.height/4);
          return [[q.left+dx,q.top+dy],[q.right-dx,q.top+dy],[q.left+dx,q.bottom-dy],[q.right-dx,q.bottom-dy],
            [(q.left+q.right)/2,(q.top+q.bottom)/2]].every(([x,y])=>{const hit=document.elementFromPoint(x,y);return !!hit&&e.contains(hit);});
        });
      };
      if(!witness())throw Error('Nested clipped edge must escape old bounds and five inset hits');
      const b=button.getBoundingClientRect(),x=(b.left+b.right)/2,y=(b.top+b.bottom)/2;
      const marker={trusted:false,exact:false,witness:false};Object.defineProperty(button,'__memoryNestedMarker',{value:marker,configurable:true});
      button.addEventListener('click',event=>{
        const now=button.getBoundingClientRect();
        marker.trusted=event.isTrusted;marker.exact=event.currentTarget===button&&event.target instanceof Node&&button.contains(event.target);
        marker.witness=witness()&&(now.left+now.right)/2===x&&(now.top+now.bottom)/2===y;
      },{capture:true,once:true});
      return {x,y};
    });
    await page.mouse.click(point.x,point.y);
    expect(await nested.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__memoryNestedMarker')?.value))
      .toEqual({trusted:true,exact:true,witness:true});
    await expect(f.picker).toHaveValue('');await expect(selected).toHaveCount(0);await noExecution();
  }finally{
    try{
      expect(await nested.evaluate(button=>{
        const restore:unknown=Object.getOwnPropertyDescriptor(button,'__memoryNestedRestore')?.value;
        if(typeof restore!=='function')return false;
        const restored=restore();Reflect.deleteProperty(button,'__memoryNestedRestore');Reflect.deleteProperty(button,'__memoryNestedMarker');
        return restored;
      })).toBe(true);
    }finally{await nested.dispose();}
  }
  await expect(f.preview).toBeVisible();
  // Tamper the actual raw preview during the native phase of one genuine
  // click, after React's delegated capture and before its bubble handler.
  const changed=await ready();
  await changed.evaluate(button=>{
    const body=button.closest('[aria-label="Reviewed local memory note"]')?.querySelector('pre');
    if(!(body instanceof HTMLElement)||!body.isConnected)throw Error('Missing current reviewed body');
    const marker={trusted:false,changed:false};Object.defineProperty(button,'__memorySelectPreview',{value:marker});
    button.addEventListener('click',event=>{
      if(event.isTrusted&&event.currentTarget===button&&body.isConnected){
        marker.trusted=true;body.textContent='Substituted synthetic garden preview.';marker.changed=true;
      }
    },{capture:true,once:true});
  });
  await changed.click();
  expect(await changed.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__memorySelectPreview')?.value)).toEqual({trusted:true,changed:true});
  await changed.dispose();await expect(f.panel).toHaveCount(0);await expect(f.picker).toHaveValue('');await noExecution();
  // An exact same-owner controlled-picker change without its selection
  // event is not the reviewed empty unsent state. Restore only the test DOM.
  await f.show();
  const stalePicker=await ready(),picker=await f.picker.elementHandle();if(!picker)throw Error('Missing exact current note picker');
  await stalePicker.evaluate((button,{picker,otherId})=>{
    if(!(picker instanceof HTMLSelectElement)||picker.value!=='')throw Error('Expected exact empty controlled note picker');
    const marker={trusted:false,changed:false};Object.defineProperty(button,'__memorySelectPicker',{value:marker});
    button.addEventListener('click',event=>{
      if(event.isTrusted&&event.currentTarget===button&&picker.isConnected){marker.trusted=true;picker.value=otherId;marker.changed=picker.value===otherId;}
    },{capture:true,once:true});
  },{picker,otherId:other.id});
  await stalePicker.click();
  expect(await stalePicker.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__memorySelectPicker')?.value)).toEqual({trusted:true,changed:true});
  await stalePicker.dispose();await picker.evaluate(el=>{if(el instanceof HTMLSelectElement)el.value='';});await picker.dispose();
  await expect(f.panel).toHaveCount(0);await expect(f.picker).toHaveValue('');await expect(selected).toHaveCount(0);await noExecution();
  // Same-task owner ABA from a genuine activation retires the old preview.
  await f.show();const staleOwner=await ready();
  await staleOwner.evaluate(async(button,{A,B})=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
    const marker={trusted:false,changed:false,restored:false};Object.defineProperty(button,'__memorySelectOwner',{value:marker});
    button.addEventListener('click',event=>{
      if(!event.isTrusted||event.currentTarget!==button||useAgentStore.getState().currentSessionId!==A)return;
      marker.trusted=true;useAgentStore.getState().setCurrentSession(B);marker.changed=useAgentStore.getState().currentSessionId===B;
      useAgentStore.getState().setCurrentSession(A);marker.restored=useAgentStore.getState().currentSessionId===A;
    },{capture:true,once:true});
  },{A:sessionA,B:sessionB});
  await staleOwner.click();
  expect(await staleOwner.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__memorySelectOwner')?.value))
    .toEqual({trusted:true,changed:true,restored:true});
  await staleOwner.dispose();await expect(f.panel).toHaveCount(0);await expect(f.picker).toHaveValue('');await noExecution();
  // Deliver note revision and model preference changes and require new review.
  await f.show();
  await page.evaluate(async id=>{
    const path='/src/store/useWorkspaceIndexStore.ts',{useWorkspaceIndexStore}=await import(path);
    const old=useWorkspaceIndexStore.getState().documents;
    const replacement=old.map((row:{id:string})=>row.id===id?{...row,updatedAt:99}:row);
    useWorkspaceIndexStore.setState({documents:replacement});useWorkspaceIndexStore.setState({documents:old});
  },target.id);
  await expect(f.panel).toHaveCount(0);await noExecution();
  await f.show();
  await page.evaluate(async()=>{
    const path='/src/store/useSettingsStore.ts',{useSettingsStore}=await import(path);
    const old=useSettingsStore.getState().modelConfig;
    useSettingsStore.setState({modelConfig:{...old,model:'another-garden-fixture'}});useSettingsStore.setState({modelConfig:old});
  });
  await expect(f.panel).toHaveCount(0);await noExecution();
  // One explicit reviewed selection changes only the existing ephemeral
  // controlled picker. Nothing reaches a model or task before ordinary Send.
  await f.show();await choose();await noExecution();
  const request='/solo Use Memory.readNote on the selected memory note. Verify its text.';
  const send=async()=>{
    await f.composer.fill(request);await f.composer.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText(target.title);
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText('ollama/garden-fixture ('+localEndpoint+')');
    await expect(dialog.getByLabel('Exact memory note text')).toHaveText(target.content);
    await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
  };
  await send();expect(chats).toHaveLength(1);
  await dialog.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText(/Permission not granted for Memory.readNote/).first()).toBeVisible();
  await expect(dialog).toHaveCount(0);await expect(f.picker).toHaveValue('');expect(chats).toHaveLength(1);
  await f.show();await choose();expect(chats).toHaveLength(1);
  await send();expect(chats).toHaveLength(2);expect(refs).toHaveLength(2);expect(refs[0]).not.toBe(refs[1]);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText('Reviewed garden note verified.',{exact:true}).first()).toBeVisible();
  expect(chats).toHaveLength(3);expect(unexpected).toEqual([]);expect(await savedMemory(page)).toEqual(notesBefore);
  for(const hidden of [other.title,other.content,other.id,target.id])expect(JSON.stringify(chats)).not.toContain(hidden);
  await expect.poll(()=>page.evaluate(owner=>{
    const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
    const q=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state;
    return {answers:(state?.messagesBySession?.[owner]||[]).filter((row:{role:string})=>row.role==='assistant').map((row:{content:string;privateNoteTask?:boolean})=>({text:row.content,private:row.privateNoteTask===true})),
      tasks:(q?.tasks||[]).filter((row:{sessionId:string})=>row.sessionId===owner).map((row:{status:string})=>row.status)};
  },sessionA)).toEqual({answers:[{text:'Reviewed garden note verified.',private:true}],tasks:['completed','failed']});
});
