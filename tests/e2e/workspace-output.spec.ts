import { expect, test } from '@playwright/test';

test('browser clearly identifies that workspace creation is desktop-only', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await expect(page.getByText('Browser workspace is read-only. Open the desktop app to create files.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose output folder' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose workspace folder' })).toBeVisible();
});


const A='output-owner-a',B='output-owner-b';
const testUrl=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
const nativeId=(ordinal:number)=>'11111111-1111-4111-8111-'+String(ordinal).padStart(12,'0');
type OutputNativeTrace={picks:{sessionId:string}[];revokes:{sessionId:string;id:string}[];creates:Record<string,unknown>[];
  outcomes:{success:boolean;output:unknown}[];unexpected:string[]};
async function openOutputFixture(page:import('@playwright/test').Page){
  const origin=new URL(testUrl).origin,unexpected:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(url.pathname))return route.continue();
    unexpected.push(req.method()+' '+url.origin+url.pathname);return route.abort();
  });
  await page.addInitScript(({A,B})=>{
    const save=(key:string,value:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state:value}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3']});
    save('manus-agent-store',{currentSessionId:A,sessions:[
      {id:A,title:'Output A',status:'idle',timestamp:2},{id:B,title:'Output B',status:'idle',timestamp:1},
    ]});
  },{A,B});
  await page.goto(testUrl);await expect(page.getByRole('button',{name:'Choose workspace folder',exact:true})).toBeVisible();
  await page.evaluate(async({A})=>{
    // The genuine app loaded in browser mode first. Only native output IPC
    // is doubled here; no dialog is opened on the host and no file is written.
    const trace:OutputNativeTrace={picks:[],revokes:[],creates:[],outcomes:[],unexpected:[]};
    const pending:((result:unknown)=>void)[]=[];
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      invoke:(command:string,args:Record<string,unknown>={})=>{
        if(command==='get_system_memory'&&Object.keys(args).length===0)return Promise.resolve(JSON.stringify({
          total_mb:8192,used_mb:2048,available_mb:6144,usage_percent:25,manus_rss_mb:128,
        }));
        if(command==='workspace_pick_output'&&typeof args.sessionId==='string'&&Object.keys(args).length===1){
          trace.picks.push({sessionId:args.sessionId});return new Promise(resolve=>pending.push(resolve));
        }
        if(command==='workspace_revoke_output'&&typeof args.sessionId==='string'&&typeof args.id==='string'&&Object.keys(args).length===2){
          trace.revokes.push({sessionId:args.sessionId,id:args.id});return Promise.resolve();
        }
        if(command==='workspace_create_new_text'&&typeof args.text==='string'&&Object.keys(args).length===5){
          trace.creates.push(structuredClone(args));return Promise.resolve({created:true,bytes:new TextEncoder().encode(args.text).length});
        }
        trace.unexpected.push(command);return Promise.reject(Error('Unexpected output fixture call'));
      },
    },__workflowOutputFixture:{
      snapshot:()=>structuredClone(trace),
      settle:(ordinal:number,result:unknown)=>{
        const resolve=pending[ordinal-1];if(!resolve)throw Error('Missing exact pending synthetic native chooser');resolve(result);
      },
      record:(result:{success:boolean;output:unknown})=>trace.outcomes.push({success:result.success,output:result.output}),
    }});
    const storePath='/src/store/useAgentStore.ts',{useAgentStore}=await import(storePath);
    // Normal store-owned title change causes a real render with the desktop
    // output controls; no direct grant injection.
    useAgentStore.getState().updateSession(A,{title:'Output A ready'});
  },{A});
  const choose=page.getByRole('button',{name:'Choose output folder',exact:true}),replace=page.getByRole('button',{name:'Change output folder',exact:true}),
    disconnect=page.getByRole('button',{name:'Disconnect output folder',exact:true});
  const trace=()=>page.evaluate(()=>(window as any).__workflowOutputFixture.snapshot() as OutputNativeTrace);
  const settle=(ordinal:number,target:string)=>page.evaluate(({ordinal,target,id})=>{
    (window as any).__workflowOutputFixture.settle(ordinal,{id,target});
  },{ordinal,target,id:nativeId(ordinal)});
  const sessions=()=>page.evaluate(async()=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
    const state=useAgentStore.getState();return {owner:state.currentSessionId,ids:state.sessions.map((record:{id:string})=>record.id)};
  });
  await expect(choose).toBeVisible();return {choose,replace,disconnect,trace,settle,sessions,unexpected};
}
test('a genuine output chooser cannot deliver a late folder after owner, view, recipient or queue ABA; a fresh no-session chooser adopts exactly its minted owner',async({page})=>{
  test.setTimeout(60_000);
  const f=await openOutputFixture(page);
  const revoked:{sessionId:string;id:string}[]=[];
  // Synthetic DOM activation cannot issue a native picker.
  await f.choose.evaluate(el=>(el as HTMLButtonElement).click());expect((await f.trace()).picks).toEqual([]);
  for(const [index,change] of (['session','record','view','model','queue'] as const).entries()){
    const ordinal=index+1;
    await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(ordinal);
    await page.evaluate(async({change,A,B})=>{
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      if(change==='session'){
        useAgentStore.getState().setCurrentSession(B);useAgentStore.getState().setCurrentSession(A);
      }else if(change==='record'){
        const original=useAgentStore.getState().sessions;
        useAgentStore.setState({sessions:original.map((row:{id:string})=>row.id===A?{...row,title:'Replacement'}:row)});
        useAgentStore.setState({sessions:original});
      }else if(change==='view'){
        useAgentStore.getState().setView('settings');useAgentStore.getState().setView('workspace');
      }else if(change==='model'){
        const path='/src/store/useSettingsStore.ts',{useSettingsStore}=await import(path);
        const original=useSettingsStore.getState().modelConfig;
        useSettingsStore.setState({modelConfig:{...original,model:'different-synthetic-model'}});
        useSettingsStore.setState({modelConfig:original});
      }else{
        const path='/src/store/useTaskQueueStore.ts',{useTaskQueueStore}=await import(path);
        const original=useTaskQueueStore.getState();
        useTaskQueueStore.setState({runnerEnabled:false,tasks:[...original.tasks,{
          id:'synthetic-output-queue',sessionId:A,title:'Synthetic pending run',payload:'synthetic',status:'running',
          createdAt:1,updatedAt:1,priority:'normal',attachmentCount:0,
        }]});
        useTaskQueueStore.setState({runnerEnabled:original.runnerEnabled,tasks:original.tasks});
      }
    },{change,A,B});
    await f.settle(ordinal,'/synthetic/retired-'+ordinal);
    revoked.push({sessionId:A,id:nativeId(ordinal)});
    await expect.poll(async()=>(await f.trace()).revokes).toEqual(revoked);
    await expect(f.choose).toBeEnabled();await expect(f.disconnect).toHaveCount(0);
    await expect(page.getByText('/synthetic/retired-'+ordinal,{exact:false})).toHaveCount(0);
    expect(await f.sessions()).toEqual({owner:A,ids:[A,B]});
  }
  // The no-session case is not permission to attach a delayed result to
  // some later session. This is a fresh genuine action after exact retirement.
  await page.evaluate(async()=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);useAgentStore.setState({currentSessionId:null});
  });
  const paint=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await paint();
  await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(6);
  const retiredMint=(await f.trace()).picks[5].sessionId;expect([A,B]).not.toContain(retiredMint);
  await page.evaluate(async A=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
    useAgentStore.getState().setCurrentSession(A);useAgentStore.setState({currentSessionId:null});
  },A);
  await f.settle(6,'/synthetic/retired-no-session');revoked.push({sessionId:retiredMint,id:nativeId(6)});
  await expect.poll(async()=>(await f.trace()).revokes).toEqual(revoked);await expect(f.choose).toBeEnabled();
  expect(await f.sessions()).toEqual({owner:null,ids:[A,B]});
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Keep the original unsent draft.');
  await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(7);
  const editedMint=(await f.trace()).picks[6].sessionId;
  // Actual browser input edits while the synthetic native chooser is held.
  // Restoring the same bytes still invalidates the original draft snapshot.
  await composer.fill('Edited during the held chooser.');await composer.fill('Keep the original unsent draft.');
  await f.settle(7,'/synthetic/retired-draft');revoked.push({sessionId:editedMint,id:nativeId(7)});
  await expect.poll(async()=>(await f.trace()).revokes).toEqual(revoked);await expect(f.choose).toBeEnabled();
  await expect(composer).toHaveValue('Keep the original unsent draft.');expect(await f.sessions()).toEqual({owner:null,ids:[A,B]});
  const ordinal=8;await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(ordinal);
  const minted=(await f.trace()).picks.at(-1)?.sessionId;expect(minted).toBeTruthy();expect([A,B,retiredMint,editedMint]).not.toContain(minted);
  await f.settle(ordinal,'/synthetic/minted-output');
  await expect(f.disconnect).toBeVisible();await expect(page.getByText('/synthetic/minted-output · create new .txt only',{exact:true})).toBeVisible();
  expect(await f.sessions()).toEqual({owner:minted,ids:[minted,A,B]});
  await expect(composer).toHaveValue('');
  const unsent=await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:new'));
  expect(unsent).toBe('Keep the original unsent draft.');
  expect((await f.trace()).revokes).toEqual(revoked);
  const trace=await f.trace();expect(trace.creates).toEqual([]);expect(trace.outcomes).toEqual([]);expect(trace.unexpected).toEqual([]);expect(f.unexpected).toEqual([]);
});
test('the established output owner survives genuine store-owned record edits, and only current immutable literal file review can reach the native create receipt',async({page})=>{
  test.setTimeout(60_000);
  const f=await openOutputFixture(page),target='/synthetic/owned',name='reviewed.txt',text='exact synthetic\ntext';
  await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(1);
  await f.settle(1,target);await expect(f.disconnect).toBeVisible();
  await page.evaluate(async A=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
    useAgentStore.getState().updateSession(A,{status:'running',timestamp:3});
    useAgentStore.getState().renameSession(A,'Ordinary renamed output');
    useAgentStore.getState().updateSessionTags(A,['synthetic']);
    useAgentStore.getState().toggleSessionFavorite(A);
    useAgentStore.getState().updateSession(A,{status:'idle',timestamp:4});
  },A);
  await expect(f.disconnect).toBeVisible();expect((await f.trace()).revokes).toEqual([]);
  const request=async(runId:string)=>page.evaluate(async({A,runId,name,text})=>{
    const path='/src/tools/registry.ts',{globalRegistry}=await import(path);
    void globalRegistry.execute('Workspace.createText',{name,text},{sessionId:A,runId,workingDirectory:'',signal:new AbortController().signal,
      onProgress:()=>{},workspaceDestination:()=>({provider:'ollama',model:'synthetic',endpoint:'http://127.0.0.1:11434/api/chat'})})
      .then(result=>(window as any).__workflowOutputFixture.record(result));
  },{A,runId,name,text});
  const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true}),
    allow=dialog.getByRole('button',{name:/^Allow once/}),field=dialog.getByRole('textbox',{name:'Exact file text preview',exact:true});
  await request('synthetic-click');await expect(dialog).toBeVisible();await expect(field).toHaveValue(text);
  await allow.evaluate(button=>(button as HTMLButtonElement).click());
  await expect.poll(async()=>(await f.trace()).outcomes).toEqual([{success:false,output:null}]);
  await expect(dialog).toHaveCount(0);expect((await f.trace()).creates).toEqual([]);
  await request('synthetic-changed-preview');await expect(dialog).toBeVisible();await expect(field).toHaveValue(text);
  await field.evaluate(el=>{(el as HTMLTextAreaElement).value='changed displayed content';});
  await expect(field).toHaveValue('changed displayed content');
  await allow.click();await expect.poll(async()=>(await f.trace()).outcomes).toHaveLength(2);
  expect((await f.trace()).outcomes[1]).toEqual({success:false,output:null});await expect(dialog).toHaveCount(0);
  expect((await f.trace()).creates).toEqual([]);
  await request('synthetic-approved');await expect(dialog.getByText(target+'/'+name,{exact:true})).toBeVisible();
  await expect(field).toHaveValue(text);await allow.click();
  await expect.poll(async()=>(await f.trace()).outcomes).toHaveLength(3);
  expect((await f.trace()).outcomes[2]).toEqual({success:true,output:{name,bytes:Buffer.byteLength(text)}});
  expect((await f.trace()).creates).toEqual([{sessionId:A,runId:'synthetic-approved',id:nativeId(1),name,text}]);
  // A later same-ID record ABA retires the actual capability even while
  // another output prompt is open. The old callback cannot reach native.
  await request('synthetic-retired');await expect(dialog).toBeVisible();
  await page.evaluate(async A=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
    const original=useAgentStore.getState().sessions;
    useAgentStore.setState({sessions:original.map((row:{id:string})=>row.id===A?{...row,title:'Other exact record'}:row)});
    useAgentStore.setState({sessions:original});
  },A);
  await expect.poll(async()=>(await f.trace()).revokes).toEqual([{sessionId:A,id:nativeId(1)}]);
  await expect(dialog).toHaveCount(0);
  await expect.poll(async()=>(await f.trace()).outcomes).toHaveLength(4);
  expect((await f.trace()).outcomes[3]).toEqual({success:false,output:null});expect((await f.trace()).creates).toHaveLength(1);
  await expect(f.choose).toBeVisible();await expect(f.disconnect).toHaveCount(0);
  // A later fresh chooser gets a different native ID; old exact revocation
  // is not a broad clear of the newer selection.
  await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(2);
  await f.settle(2,'/synthetic/fresh');await expect(f.disconnect).toBeVisible();
  expect((await f.trace()).revokes).toEqual([{sessionId:A,id:nativeId(1)}]);
  await f.disconnect.click();await expect(f.disconnect).toHaveCount(0);
  await expect.poll(async()=>(await f.trace()).revokes).toEqual([{sessionId:A,id:nativeId(1)},{sessionId:A,id:nativeId(2)}]);
  expect((await f.trace()).unexpected).toEqual([]);expect(f.unexpected).toEqual([]);
});


test('actual file approval refuses covered, clipped or offscreen presentation and retires exact owner or recipient ABA, even during the final trusted read',async({page})=>{
  test.setTimeout(60_000);
  await page.setViewportSize({width:1280,height:900});
  const f=await openOutputFixture(page),target='/synthetic/exposure',name='exposure.txt',text='exact approved text';
  await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(1);
  await f.settle(1,target);await expect(f.disconnect).toBeVisible();
  const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true}),allow=dialog.getByRole('button',{name:/^Allow once/}),
    field=dialog.getByRole('textbox',{name:'Exact file text preview',exact:true}),destination=dialog.getByText(target+'/'+name,{exact:true});
  let count=0;
  const open=async(runId:string)=>{
    await page.evaluate(async({A,runId,name,text})=>{
      const path='/src/tools/registry.ts',{globalRegistry}=await import(path);
      void globalRegistry.execute('Workspace.createText',{name,text},{sessionId:A,runId,workingDirectory:'',signal:new AbortController().signal,
        onProgress:()=>{},workspaceDestination:()=>({provider:'ollama',model:'synthetic',endpoint:'http://127.0.0.1:11434/api/chat'})})
        .then(result=>(window as any).__workflowOutputFixture.record(result));
    },{A,runId,name,text});
    await expect(dialog).toBeVisible();await expect(field).toHaveValue(text);await expect(destination).toBeVisible();
  };
  const reject=async()=>{
    count++;
    await expect.poll(async()=>(await f.trace()).outcomes).toHaveLength(count);
    expect((await f.trace()).outcomes[count-1]).toEqual({success:false,output:null});
    await expect(dialog).toHaveCount(0);expect((await f.trace()).creates).toEqual([]);
  };

  for(const pointerEvents of ['auto','none'] as const){
    await open('covered-textarea-'+pointerEvents);
    const cover=await field.evaluate((el,pointerEvents)=>{
      const modal=el.closest('dialog');if(!modal||!modal.open)throw Error('Expected exact open file modal');
      const rect=el.getBoundingClientRect(),frame=modal.getBoundingClientRect(),x=(rect.left+rect.right)/2,y=(rect.top+rect.bottom)/2;
      const blocker=document.createElement('div');
      Object.assign(blocker.style,{position:'absolute',left:(rect.left-frame.left-modal.clientLeft+modal.scrollLeft)+'px',
        top:(rect.top-frame.top-modal.clientTop+modal.scrollTop)+'px',width:rect.width+'px',height:rect.height+'px',
        zIndex:'99999',background:'#111',pointerEvents});
      blocker.setAttribute('data-synthetic-file-cover','');modal.append(blocker);
      const hit=document.elementFromPoint(x,y),cover=blocker.getBoundingClientRect();
      return {blockerHit:hit===blocker,underlyingHit:el.contains(hit),connected:blocker.isConnected,
        coversCenter:x>cover.left&&x<cover.right&&y>cover.top&&y<cover.bottom,
        pointerEvents:getComputedStyle(blocker).pointerEvents,opacity:getComputedStyle(blocker).opacity};
    },pointerEvents);
    // The pointerless case deliberately leaves the old five-hit oracle's
    // underlying textarea reachable, while a painted sibling covers it.
    expect(cover).toEqual({blockerHit:pointerEvents==='auto',underlyingHit:pointerEvents==='none',connected:true,
      coversCenter:true,pointerEvents,opacity:'1'});
    await allow.click();await reject();
  }

  for(const control of ['producer','tool'] as const){
    await open('hidden-'+control);
    const actual=dialog.locator(control==='producer'?'#permission-required-description strong':'#permission-required-description span');
    await expect(actual).toHaveCount(1);
    const hidden=await actual.evaluate((el,control)=>{
      const node=el as HTMLElement;
      if(control==='producer')node.style.opacity='0';else node.style.visibility='hidden';
      const style=getComputedStyle(node),rects=node.getClientRects();
      return {text:node.textContent,opacity:style.opacity,visibility:style.visibility,fragments:rects.length};
    },control);
    expect(hidden.text).toContain(control==='producer'?'ollama/synthetic':'Workspace.createText');
    expect(hidden.fragments).toBeGreaterThan(0);
    expect(hidden.opacity).toBe(control==='producer'?'0':'1');expect(hidden.visibility).toBe(control==='tool'?'hidden':'visible');
    await allow.click();await reject();
  }

  await open('clipped-destination');
  const clip=await destination.evaluate(el=>{
    el.style.clipPath='inset(51%)';
    const rect=el.getBoundingClientRect(),hit=document.elementFromPoint((rect.left+rect.right)/2,(rect.top+rect.bottom)/2);
    return {clip:getComputedStyle(el).clipPath,clipped:!el.contains(hit)};
  });
  expect(clip.clip).not.toBe('none');expect(clip.clipped).toBe(true);await allow.click();await reject();

  await open('offscreen-keyboard-allow');
  const offscreen=await allow.elementHandle();if(!offscreen)throw Error('Missing exact actual Allow control');
  try{
    const witness=await offscreen.evaluate(el=>{
      const button=el as HTMLButtonElement;Object.assign(button.style,{position:'fixed',left:'-3000px',top:'0px'});
      const marker={trusted:false};Object.defineProperty(button,'__fileOffscreenClick',{value:marker});
      button.addEventListener('click',event=>{marker.trusted=event.isTrusted&&event.target===button;},{capture:true,once:true});
      button.focus({preventScroll:true});
      return {offscreen:button.getBoundingClientRect().right<0,focused:document.activeElement===button};
    });
    expect(witness).toEqual({offscreen:true,focused:true});await page.keyboard.press('Enter');
    expect(await offscreen.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__fileOffscreenClick')?.value)).toEqual({trusted:true});
    await reject();
  }finally{await offscreen.dispose();}

  for(const transition of ['session','view','recipient','page'] as const){
    await open('pending-'+transition);
    await page.evaluate(async({transition,A,B})=>{
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      if(transition==='session'){
        useAgentStore.getState().setCurrentSession(B);useAgentStore.getState().setCurrentSession(A);
      }else if(transition==='view'){
        useAgentStore.getState().setView('settings');useAgentStore.getState().setView('workspace');
      }else if(transition==='recipient'){
        const path='/src/store/useSettingsStore.ts',{useSettingsStore}=await import(path);
        const original=useSettingsStore.getState().modelConfig;
        useSettingsStore.setState({modelConfig:{...original,model:'replacement-synthetic-recipient'}});
        useSettingsStore.setState({modelConfig:original});
      }else{
        // Real handler is exercised without navigating/reloading the fixture.
        window.dispatchEvent(new PageTransitionEvent('pagehide'));window.dispatchEvent(new PageTransitionEvent('pageshow'));
      }
    },{transition,A,B});
    await reject();await expect(f.disconnect).toBeVisible();
    expect((await f.trace()).revokes).toEqual([]); // established capability retained
  }

  await open('last-trusted-preview-read-aba');
  const button=await allow.elementHandle(),textarea=await field.elementHandle();
  if(!button||!textarea)throw Error('Expected exact current file review controls');
  try{
    await button.evaluate(async(el,{textarea,A,B})=>{
      if(!(el instanceof HTMLButtonElement)||!(textarea instanceof HTMLTextAreaElement))throw Error('Expected real file review controls');
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      const own=Object.getOwnPropertyDescriptor(textarea,'value'),native=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
      const get=own?.get??native?.get,set=own?.set??native?.set;
      if(!get||!set||own&&own.configurable!==true)throw Error('Missing inspectable controlled preview');
      const marker={trusted:false,reads:0,injected:false,injectedAt:0,restored:false};
      Object.defineProperty(el,'__fileLastReadMarker',{value:marker,configurable:true});
      const restore=()=>{if(own)Object.defineProperty(textarea,'value',own);else Reflect.deleteProperty(textarea,'value');};
      Object.defineProperty(textarea,'__fileRestoreValue',{value:restore,configurable:true});
      // Native target capture runs after React's trusted capture receipt.
      // Reenter on the second raw value read, the last bubble review.
      el.addEventListener('click',event=>{
        if(!event.isTrusted)return;marker.trusted=true;
        Object.defineProperty(textarea,'value',{configurable:true,enumerable:own?.enumerable??false,
          get(){
            const value=get.call(this);marker.reads++;
            if(marker.reads===2){
              useAgentStore.getState().setCurrentSession(B);useAgentStore.getState().setCurrentSession(A);
              marker.restored=useAgentStore.getState().currentSessionId===A;marker.injected=true;marker.injectedAt=marker.reads;
            }
            return value;
          },set(value){set.call(this,value);}});
      },{capture:true,once:true});
    },{textarea,A,B});
    await allow.click();
    const marker=await button.evaluate(el=>Object.getOwnPropertyDescriptor(el,'__fileLastReadMarker')?.value);
    expect(marker).toMatchObject({trusted:true,injected:true,injectedAt:2,restored:true});
    expect(marker.reads).toBeGreaterThanOrEqual(2);
    await reject();
  }finally{
    await textarea.evaluate(el=>{
      const restore:unknown=Object.getOwnPropertyDescriptor(el,'__fileRestoreValue')?.value;
      if(typeof restore==='function')restore();Reflect.deleteProperty(el,'__fileRestoreValue');
    });
    await textarea.dispose();await button.dispose();
  }
  // Observe a genuinely approved renderer response, then route the owner
  // before the awaiting registry can invoke native IPC. No fake approval:
  // the original permission manager and trusted modal click decide it.
  await page.evaluate(async({A,B})=>{
    const storePath='/src/store/useAgentStore.ts',{useAgentStore}=await import(storePath);
    const permissionPath='/src/agent-core/security/permissions.ts',{permissionManager}=await import(permissionPath);
    const original=permissionManager.checkPermission;
    const marker={granted:null as boolean|null,restored:false};
    Object.assign(window,{__postFileAllowMarker:marker,__restoreFilePermission:()=>{permissionManager.checkPermission=original;}});
    permissionManager.checkPermission=async function(...args:Parameters<typeof original>){
      const granted=await original.apply(permissionManager,args);
      if(args[0]==='Workspace.createText'&&args[1]==='workspace:new-text'){
        marker.granted=granted;
        permissionManager.checkPermission=original;
        if(granted){
          useAgentStore.getState().setCurrentSession(B);useAgentStore.getState().setCurrentSession(A);
          marker.restored=useAgentStore.getState().currentSessionId===A;
        }
      }
      return granted;
    };
  },{A,B});
  try{
    await open('granted-then-owner-aba');await allow.click();await reject();
    expect(await page.evaluate(()=>(window as any).__postFileAllowMarker)).toEqual({granted:true,restored:true});
    await expect(f.disconnect).toBeVisible();
  }finally{await page.evaluate(()=>(window as any).__restoreFilePermission());}

  // None of the refused requests consumed a later fresh real consent.
  await open('fresh-current-review');await allow.click();
  await expect.poll(async()=>(await f.trace()).outcomes).toHaveLength(count+1);
  expect((await f.trace()).outcomes[count]).toEqual({success:true,output:{name,bytes:Buffer.byteLength(text)}});
  expect((await f.trace()).creates).toEqual([{sessionId:A,runId:'fresh-current-review',id:nativeId(1),name,text}]);
  expect((await f.trace()).revokes).toEqual([]);expect((await f.trace()).unexpected).toEqual([]);expect(f.unexpected).toEqual([]);
});


test('turning off Workspace context or applying a profile without it revokes only the exact output grant and retires any held chooser',async({page})=>{
  test.setTimeout(60_000);
  const f=await openOutputFixture(page);
  const group=page.getByRole('group',{name:'Composer context guidance'});
  const workspace=group.getByRole('button',{name:'Workspace',exact:true}),web=group.getByRole('button',{name:'Web guidance',exact:true});
  if(await web.getAttribute('aria-pressed')!=='true')await web.click();
  if(await workspace.getAttribute('aria-pressed')!=='true')await workspace.click();
  await expect(workspace).toHaveAttribute('aria-pressed','true');
  const revoked:{sessionId:string;id:string}[]=[];
  const pick=async(ordinal:number)=>{await f.choose.click();await expect.poll(async()=>(await f.trace()).picks).toHaveLength(ordinal);};
  const off=async()=>{await workspace.click();await expect(workspace).toHaveAttribute('aria-pressed','false');};
  const on=async()=>{await workspace.click();await expect(workspace).toHaveAttribute('aria-pressed','true');};
  const checkRevoked=async(ordinal:number,sessionId=A)=>{
    revoked.push({sessionId,id:nativeId(ordinal)});
    await expect.poll(async()=>(await f.trace()).revokes).toEqual(revoked);
    await expect(f.choose).toBeEnabled();await expect(f.disconnect).toHaveCount(0);
    await expect(page.getByText('/synthetic/context-'+ordinal,{exact:false})).toHaveCount(0);
  };
  await pick(1);await f.settle(1,'/synthetic/context-1');await expect(f.disconnect).toBeVisible();
  await off();await checkRevoked(1);await on();
  // A hold with no published grant must retire too, without re-enabling
  // Workspace when the genuine chooser's synthetic native reply arrives.
  await pick(2);await off();await f.settle(2,'/synthetic/context-2');await checkRevoked(2);
  await expect(workspace).toHaveAttribute('aria-pressed','false');await on();
  await page.evaluate(async()=>{
    const path='/src/store/useAgentProfileStore.ts',{useAgentProfileStore}=await import(path);
    useAgentProfileStore.getState().upsertProfile({id:'output-no-workspace',name:'Output no workspace fixture',
      description:'Synthetic only',instructions:'No workspace',defaultMode:'auto',defaultContext:['code']});
  });
  const options=page.getByRole('button',{name:'Options',exact:true});
  if(await options.getAttribute('aria-expanded')!=='true')await options.click();
  const profile=page.getByRole('button',{name:'Output no workspace fixture',exact:true});
  await pick(3);await profile.click();await expect(workspace).toHaveAttribute('aria-pressed','false');
  await f.settle(3,'/synthetic/context-3');await checkRevoked(3);
  await expect(workspace).toHaveAttribute('aria-pressed','false');await on();
  await pick(4);await f.settle(4,'/synthetic/context-4');await expect(f.disconnect).toBeVisible();
  await profile.click();await expect(workspace).toHaveAttribute('aria-pressed','false');await checkRevoked(4);
  // The unsaved session sentinel has no actual grant yet; turning off its
  // workspace must not let a late folder result mint a new selected owner.
  await page.evaluate(async()=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);useAgentStore.setState({currentSessionId:null});
  });
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  if(await workspace.getAttribute('aria-pressed')!=='true')await on();
  const code=group.getByRole('button',{name:'Code review',exact:true});
  if(await code.getAttribute('aria-pressed')!=='true')await code.click();
  await pick(5);const minted=(await f.trace()).picks[4].sessionId;
  expect([A,B]).not.toContain(minted);await off();await f.settle(5,'/synthetic/context-5');await checkRevoked(5,minted);
  expect(await f.sessions()).toEqual({owner:null,ids:[A,B]});
  await expect(workspace).toHaveAttribute('aria-pressed','false');
  const trace=await f.trace();expect(trace.creates).toEqual([]);expect(trace.outcomes).toEqual([]);
  expect(trace.unexpected).toEqual([]);expect(f.unexpected).toEqual([]);
});
