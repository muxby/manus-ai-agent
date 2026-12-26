import { expect, test, type Page } from '@playwright/test';
import { isolatedPreviewUrl as appUrl } from './fixtures/isolated-preview';

// Chromium exercises the real React dialog, queue, provider decoder and
// agent/registry. Only the existing Tauri IPC boundary (as in about-updates)
// and Ollama wire (as in composer-tool-loop) are synthetic. No native app,
// test-only product API, real model or external connection is used.
const provider='http://127.0.0.1:11981';
const inputText='synthetic words';
const objective='Use Utility.wordCount with '+JSON.stringify({text:inputText});
const nextObjective='Return the fresh synthetic result.';
const warning='Could not confirm cancellation. Try Stop again.';
const unknownOutcome='This run is no longer active, but its terminal result was not received. Its outcome is unknown; review any prior actions before retrying.';
type Mode='reject-before-release'|'reject-after-release'|'delayed-rejection';
type Scope={runId:string;sessionId:string};
type Probe={active:Scope|null;starts:Scope[];aborts:string[];probes:string[];
  events:(Scope&{type:string;toolName?:string})[];rejections:number;unexpected:string[];callbackErrors:number};
type FixtureWindow=Window&{manusModalStopProbe?:{snapshot:()=>Probe;releaseRejection:()=>void}};
type QueueItem={id:string;sessionId:string;status:string;attempts:number;payload:string;error?:string};

test.use({serviceWorkers:'block',viewport:{width:1720,height:980}});

async function installBridge(page:Page,mode:Mode){
  await page.addInitScript(mode=>{
    type Callback=(event:{event:string;id:number;payload:unknown})=>unknown;
    const state:Probe={active:null,starts:[],aborts:[],probes:[],events:[],rejections:0,unexpected:[],callbackErrors:0};
    const callbacks=new Map<number,Callback>();
    const listeners=new Map<number,{event:string;handler:number}>();
    let callbackId=10,listenerId=10,releaseRejection:()=>void=()=>{};
    const waitForRejection=new Promise<void>(resolve=>{releaseRejection=resolve;});
    const unregister=(event:string,id:number)=>{
      const listener=listeners.get(id);
      if(listener?.event===event){listeners.delete(id);callbacks.delete(listener.handler);}
    };
    const deliver=(event:string,payload:unknown)=>queueMicrotask(()=>{
      for(const [id,listener] of [...listeners]){
        if(listener.event!==event||listeners.get(id)!==listener)continue;
        const callback=callbacks.get(listener.handler);
        if(!callback){state.callbackErrors++;continue;}
        try{void Promise.resolve(callback({event,id,payload})).catch(()=>{state.callbackErrors++;});}
        catch{state.callbackErrors++;}
      }
    });
    const publish=(scope:Scope,event:Record<string,unknown>)=>{
      const type=event.type;
      if(typeof type!=='string')throw Error('Invalid synthetic event');
      state.events.push({...scope,type,...(typeof event.toolName==='string'?{toolName:event.toolName}:{})});
      if(type==='error'||type==='final_answer')state.active=null;
      deliver('agent:event',{...event,...scope});
    };
    const invoke=async(command:string,args:Record<string,unknown>={})=>{
      // This synthetic browser has no native authority. Reject every command
      // outside the precise event/agent lifecycle and the sidebar's harmless
      // startup memory metadata probe. No task text is exposed in probe state.
      if(command==='get_system_memory')return JSON.stringify({total_mb:8192,used_mb:2048,available_mb:6144,usage_percent:25,manus_rss_mb:128});
      if(command==='plugin:event|listen'){
        const event=args.event,handler=args.handler;
        if((event!=='agent:start'&&event!=='agent:event')||typeof handler!=='number'||!callbacks.has(handler)){
          state.unexpected.push(command);throw Error('Unexpected synthetic event subscription');
        }
        const id=++listenerId;listeners.set(id,{event,handler});return id;
      }
      if(command==='plugin:event|unlisten'){
        if(typeof args.event==='string'&&typeof args.eventId==='number')unregister(args.event,args.eventId);
        return;
      }
      if(command==='agent_start'){
        const {text,runId,sessionId}=args;
        if(state.active||typeof text!=='string'||typeof runId!=='string'||typeof sessionId!=='string'||!runId||!sessionId){
          state.unexpected.push(command);throw Error('Invalid synthetic start');
        }
        const owned={runId,sessionId};state.active=owned;state.starts.push(owned);
        deliver('agent:start',{text,...owned});return;
      }
      if(command==='is_agent_running'){
        if(typeof args.runId!=='string'){state.unexpected.push(command);throw Error('Invalid synthetic probe');}
        state.probes.push(args.runId);return state.active?.runId===args.runId;
      }
      if(command==='emit_agent_event'){
        if(typeof args.runId!=='string'||!args.event||typeof args.event!=='object'||Array.isArray(args.event)){
          state.unexpected.push(command);throw Error('Invalid synthetic publication');
        }
        const owner=state.active;
        if(owner?.runId===args.runId)publish(owner,args.event as Record<string,unknown>);
        return;
      }
      if(command==='agent_abort'){
        const id=args.runId;
        if(typeof id!=='string'){state.unexpected.push(command);throw Error('Invalid synthetic abort');}
        state.aborts.push(id);
        if(state.aborts.length===1){
          if(!state.active||state.active.runId!==id){state.unexpected.push(command);throw Error('Synthetic abort has no matching owner');}
          if(mode==='reject-after-release')state.active=null;
          if(mode==='delayed-rejection')await waitForRejection;
          // Simulates either rejection before native release, or loss of
          // terminal emission after release. Never touches a newer owner.
          state.rejections++;throw Error('SYNTHETIC_MODAL_STOP_BRIDGE_FAILURE');
        }
        const owner=state.active;
        if(owner?.runId===id)publish(owner,{type:'error',message:'Agent was aborted by user.',recoverable:true});
        return; // successful no-op if already inactive, matching RunGate
      }
      state.unexpected.push(command);throw Error('No native test fixture for '+command);
    };
    Object.assign(window,{
      isTauri:true,
      manusModalStopProbe:{snapshot:()=>structuredClone(state),releaseRejection},
      __TAURI_INTERNALS__:{
        transformCallback:(callback:Callback)=>{const id=++callbackId;callbacks.set(id,callback);return id;},
        invoke,
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__:{unregisterListener:unregister},
    });
  },mode);
}

for(const mode of ['reject-before-release','reject-after-release','delayed-rejection'] as const){
  test(`permission Stop keeps its exact task held and reports only current rejection: ${mode}`,async({page})=>{
    const unexpected:string[]=[],pageErrors:string[]=[],chats:string[]=[];
    page.on('pageerror',error=>pageErrors.push(error.message));
    let finishFresh!:()=>void;
    const freshGate=new Promise<void>(resolve=>{finishFresh=resolve;});
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),method=request.method();
      if(url.origin===appUrl&&['GET','HEAD'].includes(method))return route.continue();
      const permitted=url.origin===provider&&['/api/tags','/api/chat'].includes(url.pathname)&&!url.search;
      if(!permitted){unexpected.push(method+' '+url.origin);return route.abort();}
      const headers={'access-control-allow-origin':appUrl,'access-control-allow-methods':'GET, POST, OPTIONS',
        'access-control-allow-headers':'content-type'};
      if(method==='OPTIONS')return route.fulfill({headers,status:204});
      if(method==='GET'&&url.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
      if(method!=='POST'||url.pathname!=='/api/chat'||chats.length>=2){unexpected.push(method+' '+url.origin);return route.abort();}
      const body=request.postDataJSON() as {model:string;messages:{content:string}[]};
      expect(body.model).toBe('fixture');
      const latest=body.messages.at(-1)?.content??'';
      chats.push(latest);
      const first=chats.length===1;
      expect(latest).toContain(first?objective:nextObjective);
      if(!first)await freshGate;
      const content=first?'Action: Utility.wordCount\nAction Input: '+JSON.stringify({text:inputText}):'Final Answer: Fresh synthetic result.';
      return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},
        body:JSON.stringify({done:false,message:{role:'assistant',content}})+'\n'+JSON.stringify({done:true})+'\n'});
    });
    await installBridge(page,mode);
    await page.addInitScript(baseUrl=>{
      localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
        onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[],
        modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:4096,temperature:0},
        providerAccessPoints:{ollama:baseUrl},
      }}));
      localStorage.setItem('manus-task-queue-store',JSON.stringify({version:0,state:{runnerEnabled:true,tasks:[]}}));
    },provider);
    const snapshot=()=>page.evaluate(()=>(window as FixtureWindow).manusModalStopProbe!.snapshot());
    const tasks=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks as QueueItem[]);
    const timeline=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-transcript-store')!).state.eventsBySession as Record<string,{type:string;detail?:string}[]>);
    const noFirstOutput=(p:Probe,owner:Scope)=>expect(p.events.filter(e=>e.runId===owner.runId&&(e.type==='tool_result'||e.type==='final_answer'))).toEqual([]);
    const releaseRejection=async()=>{
      await page.evaluate(async()=>{
        (window as FixtureWindow).manusModalStopProbe!.releaseRejection();
        // Let the caught IPC promise and real React event update settle in
        // the same app document, not a synchronous mocked useState updater.
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      });
    };
    try{
      await page.goto(appUrl);
      const composer=page.getByPlaceholder('Describe your next objective...'),details=page.getByRole('region',{name:'Run details'});
      await expect(page.getByRole('button',{name:'Auto-run On'})).toBeVisible();
      await composer.fill(objective);await composer.press('Enter');
      const dialog=page.getByRole('dialog',{name:'Permission Required'});
      await expect(dialog.getByText('Execute tool Utility.wordCount',{exact:true})).toBeVisible();
      await expect(dialog.getByLabel('Exact utility input')).toBeVisible();
      expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual({text:inputText});
      await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
      expect(chats).toHaveLength(1);
      await expect.poll(async()=> (await tasks()).map(t=>t.status)).toEqual(['running']);
      const [firstTask]=await tasks();
      expect(firstTask.attempts).toBe(1);
      // The real queued event publication may settle after the dialog paint.
      // Wait for the actual call record before taking the held identity snapshot.
      await expect.poll(async()=> (await snapshot()).events.some(e=>e.type==='tool_call'&&e.toolName==='Utility.wordCount')).toBe(true);
      const first=await snapshot();expect(first.starts).toHaveLength(1);
      const owner=first.starts[0];expect(owner.sessionId).toBe(firstTask.sessionId);expect(first.active).toEqual(owner);
      expect(first.events.some(e=>e.runId===owner.runId&&e.type==='tool_call'&&e.toolName==='Utility.wordCount')).toBe(true);
      expect(first.aborts).toEqual([]);noFirstOutput(first,owner);

      await dialog.getByRole('button',{name:/^Stop task/}).click();await expect(dialog).toBeHidden();
      await expect.poll(async()=> (await snapshot()).aborts).toEqual([owner.runId]);
      if(mode==='delayed-rejection'){
        expect((await snapshot()).rejections).toBe(0);
        await expect(page.getByText(warning,{exact:true})).toHaveCount(0);
      }else{
        await expect.poll(async()=> (await snapshot()).rejections).toBe(1);
        const notice=details.getByText(warning,{exact:true});
        await expect(notice).toBeVisible();await notice.scrollIntoViewIfNeeded();await expect(notice).toBeInViewport({ratio:0.8});
        const recorded=(await timeline())[owner.sessionId]||[];
        expect(recorded.filter(e=>e.type==='status_change'&&e.detail===warning)).toHaveLength(1);
      }
      await expect(page.getByRole('button',{name:'Abort',exact:true})).toBeVisible();
      expect(await tasks()).toEqual([firstTask]);
      const held=await snapshot();
      expect(held.active).toEqual(mode==='reject-after-release'?null:owner);
      expect(held.probes).toEqual(first.probes); // rejection does not probe or acknowledge cancellation
      expect(held.starts).toEqual([owner]);noFirstOutput(held,owner);expect(chats).toHaveLength(1);
      expect(held.events.filter(e=>e.runId===owner.runId&&e.type==='error')).toEqual([]);
      expect(await page.getByText('SYNTHETIC_MODAL_STOP_BRIDGE_FAILURE',{exact:false}).count()).toBe(0);
      expect(JSON.stringify(await timeline())).not.toContain('SYNTHETIC_MODAL_STOP_BRIDGE_FAILURE');

      // Stage a distinct real next task while the original run is still held.
      // The FIFO cannot start it merely because the modal disappeared.
      await composer.fill(nextObjective);await composer.press('Enter');
      await expect.poll(async()=> (await tasks()).length).toBe(2);
      const queued=await tasks(),next=queued.find(t=>t.id!==firstTask.id)!;
      expect(queued.find(t=>t.id===firstTask.id)).toEqual(firstTask);
      expect(next).toMatchObject({sessionId:owner.sessionId,status:'queued',attempts:0});
      expect(next.payload).toContain(nextObjective);
      await expect(details.getByText('queued',{exact:true})).toBeAttached();
      expect((await snapshot()).starts).toEqual([owner]);expect(chats).toHaveLength(1);

      // Explicit ordinary Stop is required to release the held run. The
      // fixture's second abort either emits a real matching synthetic error
      // or returns an inactive no-op that follows the app's existing probe.
      await page.getByRole('button',{name:'Abort',exact:true}).click();
      await expect.poll(async()=> (await tasks()).find(t=>t.id===firstTask.id)?.status).toBe(mode==='reject-after-release'?'failed':'cancelled');
      await expect.poll(async()=> (await tasks()).find(t=>t.id===next.id)?.status).toBe('running');
      await expect.poll(()=>chats.length).toBe(2);
      const fresh=await snapshot();expect(fresh.starts).toHaveLength(2);
      const freshOwner=fresh.starts[1];expect(freshOwner.runId).not.toBe(owner.runId);
      expect(freshOwner.sessionId).toBe(next.sessionId);expect(fresh.active).toEqual(freshOwner);
      expect(fresh.aborts).toEqual([owner.runId,owner.runId]);noFirstOutput(fresh,owner);
      expect(fresh.events.filter(e=>e.runId===owner.runId&&e.type==='error')).toHaveLength(mode==='reject-after-release'?0:1);
      if(mode==='reject-after-release')expect((await tasks()).find(t=>t.id===firstTask.id)?.error).toBe(unknownOutcome);
      if(mode==='delayed-rejection'){
        await releaseRejection();await expect.poll(async()=> (await snapshot()).rejections).toBe(1);
        // The delayed original IPC failure has no place in the fresh run's
        // real React state or persisted timeline, even in the same session.
        await expect(page.getByText(warning,{exact:true})).toHaveCount(0);
        expect(((await timeline())[owner.sessionId]||[]).filter(e=>e.detail===warning)).toEqual([]);
        expect((await snapshot()).active).toEqual(freshOwner);
        expect((await tasks()).find(t=>t.id===next.id)?.status).toBe('running');
      }
      finishFresh();await expect(page.locator('[data-index] .prose').getByText('Fresh synthetic result.',{exact:true}).last()).toBeVisible();
      await expect.poll(async()=> (await tasks()).find(t=>t.id===next.id)?.status).toBe('completed');
      if(mode==='delayed-rejection'){
        expect(((await timeline())[owner.sessionId]||[]).filter(e=>e.detail===warning)).toEqual([]);
        await expect(page.getByText(warning,{exact:true})).toHaveCount(0);
      }
      const end=await snapshot();expect(end.active).toBeNull();expect(end.starts).toHaveLength(2);expect(end.rejections).toBe(1);
      expect(end.aborts).toEqual([owner.runId,owner.runId]);noFirstOutput(end,owner);
      expect(end.events.filter(e=>e.runId===freshOwner.runId&&e.type==='final_answer')).toHaveLength(1);
      expect(chats).toHaveLength(2);expect(end.unexpected).toEqual([]);expect(end.callbackErrors).toBe(0);
      expect(unexpected).toEqual([]);expect(pageErrors).toEqual([]);
      // Independently inspect the real registry's user-facing local audit:
      // a proposed tool was cancelled, not recorded as successful.
      await page.getByRole('button',{name:'Application settings',exact:true}).click();
      await page.getByRole('button',{name:'Audit Log',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Local Activity Log'})).toBeVisible();
      const rows=page.getByRole('table').locator('tbody tr').filter({has:page.getByRole('cell',{name:'Utility.wordCount',exact:true})});
      await expect(rows).toHaveCount(2);
      const endRow=rows.filter({has:page.getByRole('cell',{name:'tool_execution_end',exact:true})});
      await expect(endRow).toHaveCount(1);await expect(endRow.getByRole('cell').nth(2)).toHaveText(/failed/i);
      // This reason is written in the real registry's pre-execution consent
      // catch, not after tool.execute, so no result or execution is invented.
      await endRow.getByRole('button',{name:'Details',exact:true}).click();
      await expect(page.getByText(/"reason": "cancelled"/)).toBeVisible();
      expect((await snapshot()).unexpected).toEqual([]);expect(unexpected).toEqual([]);expect(pageErrors).toEqual([]);
    }finally{
      finishFresh();
      // Test-only gate cleanup on failed assertions; never invokes a bridge command.
      await page.evaluate(()=> (window as Partial<FixtureWindow>).manusModalStopProbe?.releaseRejection()).catch(()=>{});
    }
  });
}
