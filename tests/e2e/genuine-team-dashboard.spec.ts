import {test,expect} from '@playwright/test';

test('ordinary workspace shows an honest empty worker roster and offers no invented controls',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const posts:string[]=[];
  await page.setViewportSize({width:1440,height:900});
  await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).origin===origin&&['GET','HEAD'].includes(req.method()))return r.continue();
    if(req.method()==='POST')posts.push(new URL(req.url()).origin);
    return r.abort();
  });
  await page.addInitScript(()=>{
    const write=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    write('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3']});
    write('manus-agent-store',{sessions:[{id:'empty-work',title:'Local task',status:'idle',timestamp:0}],currentSessionId:'empty-work'});
  });
  await page.goto(app);
  const graph=page.getByRole('region',{name:'Agent coordination'});
  const roster=graph.getByRole('region',{name:'Assigned workers'});
  await expect(roster.getByText('No active assignments')).toBeVisible();
  await expect(roster.getByRole('button')).toHaveCount(0);
  await expect(roster.getByRole('listitem')).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('actual paused composer creates an isolated eligible word-count input without dispatching a worker',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const attempted:string[]=[];
  await page.setViewportSize({width:1440,height:900});
  await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).origin===origin&&['GET','HEAD'].includes(req.method()))return r.continue();
    attempted.push(req.method()+' '+new URL(req.url()).origin);return r.abort();
  });
  await page.addInitScript(()=>{
    const write=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    write('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3']});
    write('manus-agent-store',{sessions:[{id:'typed-queue',title:'Local task',status:'idle',timestamp:0}],currentSessionId:'typed-queue'});
    write('manus-task-queue-store',{tasks:[],runnerEnabled:false});
  });
  await page.goto(app);
  const isolated=page.getByRole('button',{name:'Use only this message',exact:true});
  await isolated.click();await expect(isolated).toHaveAttribute('aria-pressed','true');
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Count the words in "red fox".');await composer.press('Enter');await expect(composer).toHaveValue('');
  // Inspect data produced by that real UI submission, not a reconstructed
  // brief or an inferred live root. A paused queue cannot start a model.
  const projected=await page.evaluate(async(paths:string[])=>{
    const [routing,tools]=await Promise.all(paths.map(p=>import(p)));
    const q=JSON.parse(localStorage.getItem('manus-task-queue-store')!).state;
    if(q.tasks.length!==1)throw Error('Expected one actual queue record.');
    const t=q.tasks[0],offered=[tools.WordCountTool,tools.SlugifyTool];
    const candidate=routing.prepareHeldIndependentUtility({payload:t.payload,source:'verified-composer-queue',
      historyIsolated:t.historyIsolated,attachmentBound:false,noteBound:false,privateFileBound:false,
      readWorkspaceSelected:false,outputFolderSelected:false,candidateCount:1,
      local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1:11434'}},
      offered,(name:string)=>offered.find(tool=>tool.name===name));
    return {queued:t.status,attempts:t.attempts,isolated:t.historyIsolated,profile:t.profileId,enabled:q.runnerEnabled,
      kind:candidate.kind,tool:candidate.candidate?.toolName,literal:candidate.candidate?.assignment.literal};
  },['/src/agent-core/genuineTeamDefaultRoute.ts','/src/tools/utilities/index.ts']);
  expect(projected).toEqual({queued:'queued',attempts:0,isolated:true,profile:'auto',enabled:false,
    kind:'held-candidate',tool:'Utility.wordCount',literal:'red fox'});
  await expect(page.getByRole('region',{name:'Assigned workers'}).getByText('No active assignments')).toBeVisible();
  expect(attempted).toEqual([]);
});
