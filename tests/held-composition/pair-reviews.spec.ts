import {test,expect} from '@playwright/test';
// Actual typed isolated composer, built-in React dialog and DOM trusted
// click path. Renderer running/readiness preflight is seeded. Report cases
// replace only the explicitly unavailable ledger with a no-I/O model fixture;
// both actual phase outcomes are not-granted, without any result or grant.
for(const mode of ['ack','decline','cancel','queue-aba','report-ack','report-decline','report-aba'] as const){
test('held selected pair preview and report: '+mode,async({page})=>{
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
  // No product option or imported test adapter: only the explicit report
  // fixture swaps the locally served module, inside this test page.
  if(mode.startsWith('report-'))await page.route('**/src/agent-core/genuineTeamPairReviewLedger.ts*',route=>route.fulfill({
    contentType:'text/javascript',body:'export {createHeldPairReviewLedger} from "/tests/held-composition/fixtures/declined-pair-review-ledger.ts";'}));
  await page.goto(app);await page.bringToFront();
  const isolated=page.getByRole('button',{name:'Use only this message',exact:true});await isolated.click();await expect(isolated).toHaveAttribute('aria-pressed','true');
  const field=page.getByPlaceholder('Describe your next objective...');
  await field.fill('Count the words separately in "red fox" and "blue heron takes flight".');await field.press('Enter');await expect(field).toHaveValue('');
  await page.evaluate(async(paths:string[])=>{
    const [q,s,b,r,o,panel]=await Promise.all(paths.map(p=>import(p)));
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
    const marker={status:null as string|null,replay:null as string|null,second:null as boolean|null};
    const h=await panel.prepareSelectedPairReview(source,scope,ac.signal,life,runner);if(!h)throw Error('Pair preview missing');
    marker.second=(await panel.prepareSelectedPairReview(source,scope,ac.signal,life,runner))===null;
    (window as any).__pairReview={marker,cancel:()=>h.cancel(),aba:()=>{q.useTaskQueueStore.setState({tasks:[]});q.useTaskQueueStore.setState({tasks:[task]});}};
    void h.review().then(async(st:string)=>{marker.replay=await h.review();marker.status=st;}).finally(()=>{
      source.dispose();o.finishOwnedRunStop(scope);q.useTaskQueueStore.setState({tasks:[],runnerEnabled:false});
    });
  },['/src/store/useTaskQueueStore.ts','/src/store/useSettingsStore.ts','/src/agent-core/composerBrief.ts',
    '/src/agent-core/heldAssignedRoot.ts','/src/agent-core/ownedRunStop.ts','/src/agent-core/genuineTeamPanel.ts']);
  const roster=page.getByRole('region',{name:'Assigned workers'});
  const plan=page.getByRole('dialog',{name:'Review proposed worker pair'}),report=page.getByRole('dialog',{name:'Review paired worker report'});
  await expect(plan).toBeVisible();await expect(plan).toContainText('No worker starts');
  const original=JSON.parse(await plan.getByRole('textbox').inputValue());
  expect(original.map((c:any)=>[c.slot,c.tool,c.text])).toEqual([['A','Utility.wordCount','red fox'],['B','Utility.wordCount','blue heron takes flight']]);
  expect(original[0].childId).toBeTruthy();expect(original[1].childId).toBeTruthy();expect(original[0].childId).not.toBe(original[1].childId);
  const button=plan.getByRole('button',{name:'Acknowledge plan once'});
  await button.evaluate((b:HTMLButtonElement)=>b.click());await expect(plan).toBeVisible();
  if(mode==='decline')await plan.getByRole('button',{name:'Decline'}).click();
  else if(mode==='cancel')await page.evaluate(()=>(window as any).__pairReview.cancel());
  else if(mode==='queue-aba')await page.evaluate(()=>(window as any).__pairReview.aba());
  else await button.click();
  if(mode.startsWith('report-')){
    await expect(report).toBeVisible();const rows=JSON.parse(await report.getByRole('textbox').inputValue());
    expect(rows).toEqual(original.map(({slot,title,childId,text}:any)=>({slot,childId,title,phase:'denied',text})));
    const ack=report.getByRole('button',{name:'Acknowledge report once'});
    await ack.evaluate((b:HTMLButtonElement)=>b.click());await expect(report).toBeVisible();
    if(mode==='report-decline')await report.press('Escape');
    else if(mode==='report-aba')await page.evaluate(()=>(window as any).__pairReview.aba());
    else await ack.click();
  }
  const state=()=>page.evaluate(()=>(window as any).__pairReview.marker);
  await expect.poll(async()=>(await state()).status).toBe(mode==='ack'?'plan-reviewed-only':mode==='decline'?'declined':
    mode==='report-ack'?'report-reviewed-locally':mode==='report-decline'?'report-withheld':'ended');
  expect(await state()).toMatchObject({replay:'already-used',second:true});
  await expect(roster.getByText('No active assignments')).toBeVisible();await expect(roster.getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);expect(posts).toEqual([]);
});}
