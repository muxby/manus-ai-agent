import {expect,test} from '@playwright/test';

// Actual React PermissionPromptOverlay + real local registry/audit with
// a TEST-ONLY synthetic native root/model adapter. Default routing and
// the real ED4/native child admission remain held.
// Requires the integrated real permission manager/overlay and registry. It
// intentionally runs only in the composed review, never a model certification.
const modes=['allow','stop-request','decline-plan','decline-join','retire-plan'] as const;
for(const mode of modes){
  test('held assigned normal-chat panel with real controls: '+mode,async({page})=>{
    const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin,unexpectedPosts:string[]=[];
    await page.setViewportSize({width:1440,height:1000});
    await page.route('**/*',route=>{
      const request=route.request(),target=new URL(request.url()).origin;
      if(target===origin&&['GET','HEAD'].includes(request.method()))return route.continue();
      if(request.method()==='POST')unexpectedPosts.push(target);return route.abort();
    });
    await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({
      version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3'],
        modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',baseUrl:'http://127.0.0.1:11434',maxTokens:4096,temperature:0.7},
        providerAccessPoints:{ollama:'http://127.0.0.1:11434'},fallbackProviderIds:[]},
    })));
    await page.goto(url);await page.bringToFront();await expect(page.getByText('Manus Command Deck')).toBeVisible();
    const permissionPath='/src/agent-core/security/permissions.ts';
    await expect.poll(async()=>{try{return await page.evaluate(async path=>(await import(path)).permissionManager.listenerCount('request'),permissionPath);}catch{return 0;}}).toBeGreaterThan(0);
    await page.evaluate(async({mode,paths})=>{
      const [agent,queue,settings,profiles,brief,owned,held,team,candidateModule,registry,audit,utilities,panel]=await Promise.all(paths.map(path=>import(path)));
      const marker={created:false,askCalls:0,registryCalls:0,wrapperCalls:0,done:false,status:null as string|null,
        phase:null as string|null,source:null as string|null,output:null as unknown,events:null as unknown,
        beforeMutation:null as boolean|null,afterMutation:null as boolean|null,stage:null as boolean|null,restored:null as boolean|null,
        rebindRefused:null as boolean|null,reentrantReached:false,refusalReached:false,refused:null as boolean|null,
        runnerStillLive:null as boolean|null,problem:null as string|null};
      (window as any).__heldRootMarker=marker;
      const root={sessionId:'session_'+Date.now(),runId:'held-react-test-'+crypto.randomUUID()},controller=new AbortController();
      const session={id:root.sessionId,title:'Held assigned React test',status:'running',timestamp:Date.now()};
      const auto=profiles.BUILT_IN_AGENT_PROFILES.find((p:any)=>p.id==='auto');
      if(!auto)throw Error('Missing built-in Auto profile');
      profiles.useAgentProfileStore.setState({profiles:profiles.BUILT_IN_AGENT_PROFILES,activeProfileId:'auto'});
      const context=['Manus command brief','Agent profile: '+auto.name+' - '+auto.instructions,
        'Mode: Auto - Choose the best execution strategy for the task.','Enabled context:',
        '- Workspace: Use only files selected for this session. Workspace reads follow their approval rules; a separate desktop output folder allows new text files only after both confirmations.',
        '- Code review: Review supplied code or text read from a selected workspace and suggest changes. This context does not edit source files.'].join('\n');
      const payload=brief.encodeComposerBrief({objective:'Count the words in "red fox".',context});
      const task={id:'held-react-task-'+crypto.randomUUID(),sessionId:root.sessionId,title:'Held test',payload,profileId:'auto',
        historyIsolated:true,status:'running',attempts:1,createdAt:Date.now(),updatedAt:Date.now()};
      agent.useAgentStore.setState({view:'workspace',sessions:[session],currentSessionId:root.sessionId});
      queue.useTaskQueueStore.setState({tasks:[task],runnerEnabled:true});
      const selected={provider:'ollama',model:'qwen2.5:1.5b',baseUrl:'http://127.0.0.1:11434',maxTokens:4096,temperature:0.7};
      settings.useSettingsStore.getState().setModelConfig(selected);
      settings.useSettingsStore.getState().setProviderAccessPoint('ollama',selected.baseUrl);
      settings.useSettingsStore.getState().setFallbackProviderIds([]);
      const originalModel=settings.useSettingsStore.getState().modelConfig;
      const originalExecute=utilities.WordCountTool.execute;
      utilities.WordCountTool.execute=async(input:any,context:any)=>{marker.wrapperCalls++;return originalExecute.call(utilities.WordCountTool,input,context);};
      owned.beginOwnedRunStop(root);const lifetime=owned.captureOwnedRunLifetime(root),runner=owned.bindOwnedRunnerController(lifetime,root,controller);
      const offStop=owned.captureOwnedRunStop(root).subscribe(()=>controller.abort());
      // Synthetic preflight fixture, not a real local availability check or
      // native child grant. No default agent/provider is run by this page.
      const checkedLocal=Object.freeze({...selected,apiKey:''});
      if(!lifetime||!runner)throw Error('Missing exact synthetic renderer root');
      const bindInput={root,rootSignal:controller.signal,lifetime,runner,queueItem:task,
        checkedLocal,candidateConfigs:[checkedLocal],stillCurrent:()=>!controller.signal.aborted};
      const route=held.bindHeldSelectedAssignedRoot(bindInput);
      if(!route)throw Error('Actual held root admission unavailable; shared integration is required.');
      marker.created=true;
      const {candidate,pins}=route,endpoint=candidate.recipient.endpoint;
      const ok=(lease:any,value:unknown)=>({receipt:lease.receipt,kind:'ok',value});
      const end=(lease:any)=>({receipt:lease.receipt,kind:'ended'});
      const claim=(lease:any,kind:string,request?:any)=>team.claimTeamPhaseEffect(lease,root.sessionId,root.runId,
        lease.kind,lease.member,pins,endpoint,kind,request);
      // No test callback can approve the assignment or join. Both must use
      // actual trusted clicks on the held coordination review surface.
      (window as any).__retireHeldReview=()=>owned.finishOwnedRunStop(root);
      const run=await panel.createReviewedVisibleHeldTeamRun(route,root,controller.signal,lifetime,runner,{
        ask:async(r:any,l:any)=>{
          marker.askCalls++;
          if(mode==='stop-request'){
            // No provider was launched. The renderer can end this deliberately
            // pending local fixture without claiming proof about any model.
            await new Promise<void>(resolve=>{if(l.signal.aborted)resolve();else l.signal.addEventListener('abort',()=>resolve(),{once:true});});
            return end(l);
          }
          const data=candidateModule.inspectHeldIndependentWorker(candidate,r,l,root.sessionId,root.runId,l.member,pins,endpoint,
            registry.globalRegistry.getAll(),(name:string)=>registry.globalRegistry.getByName(name));
          if(data?.kind!=='model-preview'||!claim(l,'catalog',r)||!claim(l,'generation',r))throw Error('Synthetic model refused');
          if(JSON.stringify(data.messages).includes('Agent profile')||JSON.stringify(data.messages).includes('Enabled context'))throw Error('Private root context leaked');
          return ok(l,JSON.stringify(r.phase==='answer'?{answer:r.observation}:{kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
        },
        executeUtility:async(request:any,lease:any)=>{
          marker.registryCalls++;
          if(!held.heldAssignedRootCurrent(route,root,controller.signal,lifetime,runner))return end(lease);
          // Actual existing global manager + actual React overlay listener,
          // not a test-only permission handler or synthetic consent.
          return registry.globalRegistry.executeAssignedUtility({candidate,request,lease,root,rootSignal:controller.signal,lifetime,runner,
            member:lease.member,pins,endpoint});
        }});
      if(!run)throw Error('Actual held panel run refused');
      void run.run().then((outcome:any)=>{
        marker.status=outcome.status;
        if(outcome.status==='reviewed'){
          const rows=run.takeReviewed(outcome.receipt,pins);
          if(rows?.length===1){marker.phase=rows[0].phase;marker.source=rows[0].source??null;marker.output=rows[0].output??null;}
        }
      }).catch((error:unknown)=>{marker.problem=String(error);}).finally(async()=>{
        marker.events=(await audit.auditService.getLogs()).filter((entry:any)=>entry.session_id===root.sessionId).reverse();
        route.dispose();run.dispose();offStop();owned.finishOwnedRunStop(root);
        utilities.WordCountTool.execute=originalExecute;marker.done=true;
      });
    },{mode,paths:['/src/store/useAgentStore.ts','/src/store/useTaskQueueStore.ts','/src/store/useSettingsStore.ts',
      '/src/store/useAgentProfileStore.ts','/src/agent-core/composerBrief.ts','/src/agent-core/ownedRunStop.ts',
      '/src/agent-core/heldAssignedRoot.ts','/src/agent-core/genuineTeamRuntime.ts','/src/agent-core/genuineTeamDefaultRoute.ts',
      '/src/tools/registry.ts','/src/agent-core/security/audit.ts','/src/tools/utilities/index.ts','/src/agent-core/genuineTeamPanel.ts']});
    const dialog=page.getByRole('dialog',{name:'Permission Required'});
    const observed=()=>page.evaluate(()=>(window as any).__heldRootMarker);
    const roster=page.locator('section[aria-label="Assigned workers"]');
    const plan=page.getByRole('dialog',{name:'Review worker assignment'}),join=page.getByRole('dialog',{name:'Review worker report'});
    await expect(plan).toBeVisible();
    const assignment=JSON.parse(await plan.getByRole('textbox',{name:'Exact worker review details'}).inputValue());
    expect(assignment).toMatchObject({tool:'Utility.wordCount',text:'red fox'});expect(assignment.workerId).toBeTruthy();
    expect((await observed()).askCalls).toBe(0);
    const allow=plan.getByRole('button',{name:'Allow assignment once'});
    await allow.evaluate((button:HTMLButtonElement)=>button.click());await expect(plan).toBeVisible();
    expect((await observed()).askCalls).toBe(0);
    if(mode==='retire-plan')await page.evaluate(()=>(window as any).__retireHeldReview());
    else if(mode==='decline-plan')await plan.getByRole('button',{name:'Decline'}).click();
    else {
      await allow.click();await expect(plan).toBeHidden();
      if(mode==='stop-request'){
        await expect(roster.getByText('Preparing proposal')).toBeVisible();
        await expect(roster).not.toContainText('red fox');
        await roster.getByRole('button',{name:'Request stop for Word count'}).click();
      }else{
        await expect(dialog).toBeVisible();await expect(roster).toContainText('Waiting for approval');
        await expect(roster).not.toContainText('red fox');
        await expect(dialog.getByLabel('Exact assigned utility input')).toHaveValue(JSON.stringify({text:'red fox'},null,2));
        await dialog.getByRole('button',{name:/^Allow once/}).click();
      }
      await expect(join).toBeVisible();
      const report=JSON.parse(await join.getByRole('textbox',{name:'Exact worker review details'}).inputValue());
      expect(report.workerId).toBe(assignment.workerId);
      if(mode==='stop-request'){expect(report.status).toBe('stopped');expect(report).not.toHaveProperty('result');}
      else expect(report).toMatchObject({status:'complete',source:'tool-observed',result:2});
      expect((await observed()).output).toBeNull();
      const confirm=join.getByRole('button',{name:'Return report once'});
      await confirm.evaluate((el:HTMLButtonElement)=>el.click());await expect(join).toBeVisible();
      if(mode==='decline-join')await join.press('Escape');else await confirm.click();
    }
    await expect.poll(async()=>(await observed()).done).toBe(true);
    const m=await observed(),called=mode==='allow'||mode==='decline-join',beforeProposal=mode==='retire-plan'||mode==='decline-plan';
    expect(m).toMatchObject({created:true,registryCalls:called?1:0,askCalls:beforeProposal?0:called?2:1,
      wrapperCalls:called?1:0,status:mode==='decline-plan'?'denied':mode==='decline-join'?'withheld':mode==='retire-plan'?'retired':'reviewed',
      phase:mode==='allow'?'complete':mode==='stop-request'?'stopped':null,source:mode==='allow'?'tool-observed':null,
      output:mode==='allow'?2:null,problem:null});
    expect(m.events).toHaveLength(called?2:0);expect(JSON.stringify(m.events)).not.toContain('red fox');
    await expect(roster.getByText('No active assignments')).toBeVisible();await expect(roster.getByRole('button')).toHaveCount(0);
    await expect(dialog).toBeHidden();await expect(plan).toBeHidden();await expect(join).toBeHidden();expect(unexpectedPosts).toEqual([]);
  });
}
