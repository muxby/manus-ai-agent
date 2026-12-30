import {test,expect} from '@playwright/test';

// Actual submitted composer payload/stores and real selection observers;
// the running queue state, renderer lifetime and local readiness are seeded
// TEST fixtures. No pair interaction, real model, native plan or tool runs.
test('a real isolated two-count composer submission binds one inert selected source and cannot rebind after queue ABA',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin,posts:string[]=[];
  await page.setViewportSize({width:1440,height:1000});
  await page.route('**/*',route=>{
    const req=route.request();if(new URL(req.url()).origin===origin&&['GET','HEAD'].includes(req.method()))return route.continue();
    if(req.method()==='POST')posts.push(new URL(req.url()).origin);return route.abort();
  });
  await page.addInitScript(()=>{
    const write=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    const id='session_'+Date.now();
    write('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3']});
    write('manus-agent-store',{sessions:[{id,title:'Paired sample',status:'idle',timestamp:Date.now()}],currentSessionId:id});
    write('manus-task-queue-store',{tasks:[],runnerEnabled:false});
  });
  await page.goto(app);await page.bringToFront();
  const isolated=page.getByRole('button',{name:'Use only this message',exact:true});await isolated.click();await expect(isolated).toHaveAttribute('aria-pressed','true');
  const field=page.getByPlaceholder('Describe your next objective...');
  await field.fill('Count the words separately in "red fox" and "blue heron takes flight".');await field.press('Enter');await expect(field).toHaveValue('');
  const view=await page.evaluate(async(paths:string[])=>{
    const [q,s,b,r,o]=await Promise.all(paths.map(p=>import(p)));
    const before=q.useTaskQueueStore.getState();
    if(before.runnerEnabled||before.tasks.length!==1)throw Error('Expected one paused real task');
    const t=before.tasks[0],literals=b.composerQuotedWordCountPair(t.payload);
    if(t.status!=='queued'||t.attempts!==0||!t.historyIsolated||!literals)throw Error('Real composer did not supply an eligible isolated input');
    const selected={provider:'ollama',model:'qwen2.5:1.5b',baseUrl:'http://127.0.0.1:11434',maxTokens:4096,temperature:0.7};
    s.useSettingsStore.getState().setModelConfig(selected);s.useSettingsStore.getState().setProviderAccessPoint('ollama',selected.baseUrl);
    s.useSettingsStore.getState().setFallbackProviderIds([]);
    const task={...t,status:'running',attempts:1};
    // No queued task is offered to the live runner. This exercises the
    // actual selected-root binding with this explicit synthetic lease.
    q.useTaskQueueStore.setState({tasks:[task],runnerEnabled:true});
    const scope={sessionId:t.sessionId,runId:'pair-test-'+crypto.randomUUID()},ac=new AbortController();
    o.beginOwnedRunStop(scope);
    const life=o.captureOwnedRunLifetime(scope),runner=o.bindOwnedRunnerController(life,scope,ac),checked=Object.freeze({...selected,apiKey:''});
    const input={root:scope,rootSignal:ac.signal,lifetime:life,runner,queueItem:task,checkedLocal:checked,candidateConfigs:[checked],stillCurrent:()=>!ac.signal.aborted};
    const source=r.bindHeldSelectedCountPairSource(input);
    if(!source)throw Error('Held source missing genuine shared registry/observer dependencies');
    const current=()=>r.heldCountPairSourceCurrent(source,scope,ac.signal,life,runner);
    let retired=0;
    try{
      const start=current(),copied=r.heldCountPairSourceCurrent({...source},scope,ac.signal,life,runner);
      const off=source.subscribeRetire(source.pins,()=>{retired++;});
      const single=r.bindHeldSelectedAssignedRoot(input),repeat=r.bindHeldSelectedCountPairSource(input);
      q.useTaskQueueStore.setState({tasks:[]});const gone=current();q.useTaskQueueStore.setState({tasks:[task]});const restored=current();
      off();return {literals:source.data.literals,recipient:source.data.recipient,hasCandidate:'candidate' in source,
        start,copied,otherModeRefused:!single,reuseRefused:!repeat,gone,restored,retired};
    }finally{source.dispose();o.finishOwnedRunStop(scope);q.useTaskQueueStore.setState({tasks:[],runnerEnabled:false});}
  },['/src/store/useTaskQueueStore.ts','/src/store/useSettingsStore.ts','/src/agent-core/composerBrief.ts',
    '/src/agent-core/heldAssignedRoot.ts','/src/agent-core/ownedRunStop.ts']);
  expect(view).toEqual({literals:['red fox','blue heron takes flight'],recipient:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1:11434'},
    hasCandidate:false,start:true,copied:false,otherModeRefused:true,reuseRefused:true,gone:false,restored:false,retired:1});
  await expect(page.getByRole('region',{name:'Assigned workers'}).getByText('No active assignments')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);expect(posts).toEqual([]);
});
