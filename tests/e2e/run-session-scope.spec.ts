import { expect, test } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const origin = new URL(url).origin;
const modelUrl = 'http://127.0.0.1:11981';

test('the original session records its completion when a different session and Settings are open', async ({ page }) => {
  let finish!: () => void;
  const replyGate = new Promise<void>(resolve => { finish = resolve; });
  let modelRequests = 0;
  await page.route('**/*', async route => {
    const request = route.request();
    const link = new URL(request.url());
    if (link.origin === origin) return route.continue();
    if (link.origin !== modelUrl) return route.abort();
    const cors = { 'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
    if (request.method() === 'OPTIONS') return route.fulfill({ headers: cors, status: 204 });
    if (link.pathname === '/api/tags') return route.fulfill({ headers: cors, json: { models: [{ name: 'fixture' }] } });
    if (link.pathname !== '/api/chat' || request.method() !== 'POST') return route.abort();
    modelRequests++;
    await replyGate;
    return route.fulfill({ headers: { ...cors, 'content-type': 'application/x-ndjson' },
      body: JSON.stringify({ done: false, message: { role: 'assistant', content: 'Final Answer: Original session result.' } })
        + '\n' + JSON.stringify({ done: true }) + '\n' });
  });
  await page.addInitScript(baseUrl => {
    const timestamp = Date.now();
    localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
      onboarding_complete: true, fallbackProviderIds: [],
      modelConfig: { provider: 'ollama', model: 'fixture', baseUrl, maxTokens: 4096, temperature: 0 },
      providerAccessPoints: { ollama: baseUrl },
    } }));
    localStorage.setItem('manus-agent-store', JSON.stringify({ version: 0, state: {
      currentSessionId: 'original', sessions: [
        { id: 'original', title: 'Original session', timestamp, status: 'idle' },
        { id: 'other', title: 'Other session', timestamp, status: 'idle' },
      ],
    } }));
  }, modelUrl);

  try {
    await page.goto(url);
    const composer = page.getByPlaceholder('Describe your next objective...');
    await composer.fill('Return the result to the original session only');
    await composer.press('Enter');
    await expect.poll(() => modelRequests).toBe(1);

    await page.getByText('Other session', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Other session', exact: true })).toBeVisible();
    // Recent Objectives is a separate workspace-wide shortcut list. The
    // other session should still have no running task or transcript here.
    await expect(page.getByText('No queued tasks yet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abort', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Application settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(composer).toBeHidden();

    finish();
    await expect.poll(() => page.evaluate(() => {
      const { state } = JSON.parse(localStorage.getItem('manus-transcript-store')!);
      return (state.messagesBySession.original || [])
        .filter((item: { role: string }) => item.role === 'assistant').map((item: { content: string }) => item.content);
    })).toEqual(['Original session result.']);
    await expect.poll(() => page.evaluate(() => {
      const { state } = JSON.parse(localStorage.getItem('manus-task-queue-store')!);
      return state.tasks.filter((task: { sessionId: string }) => task.sessionId === 'original')
        .map((task: { status: string }) => task.status);
    })).toEqual(['completed']);

    await page.getByRole('button', { name: 'Back to workspace', exact: true }).click();
    await expect(page.getByText('Original session result.', { exact: true })).toHaveCount(0);
    await page.getByText('Original session', { exact: true }).click();
    await expect(page.getByText('Original session result.', { exact: true }).first()).toBeVisible();
    expect(modelRequests).toBe(1);
  } finally {
    finish();
  }
});

test('an interrupted persisted run is reported as failed and is not replayed', async ({ page }) => {
  const external: string[] = [];
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => {
    const updatedAt = Date.now();
    localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: { onboarding_complete: true } }));
    localStorage.setItem('manus-agent-store', JSON.stringify({ version: 0, state: {
      currentSessionId: 'interrupted', sessions: [{ id: 'interrupted', title: 'Interrupted session', timestamp: updatedAt, status: 'running' }],
    } }));
    localStorage.setItem('manus-task-queue-store', JSON.stringify({ version: 0, state: {
      runnerEnabled: true, tasks: [{ id: 'interrupted-task', sessionId: 'interrupted', title: 'Interrupted task',
        payload: 'Do not replay this task', status: 'running', createdAt: updatedAt, updatedAt, attempts: 1 }],
    } }));
  });
  await page.goto(url);
  await expect(page.getByText(/Task interrupted before this app session started/)).toBeVisible();
  expect(external).toEqual([]);
});


test('private memory-note retries show fresh selection guidance without replaying expired access', async ({page})=>{
  const prohibited:string[]=[];
  await page.route('**/*',route=>{
    const r=route.request(),address=new URL(r.url());
    if(address.origin===origin&&['GET','HEAD'].includes(r.method()))return route.continue();
    prohibited.push(r.method()+' '+address.origin);return route.abort();
  });
  await page.addInitScript(()=>{
    const now=Date.now(),sessionId='note-retry-session';
    const fixtures=[
      {id:'note-failed',title:'Private note failed fixture',status:'failed',requiresLocalNote:true},
      {id:'note-paused',title:'Private note paused fixture',status:'paused',requiresLocalNote:true},
      {id:'note-cancelled',title:'Private note cancelled fixture',status:'cancelled',requiresLocalNote:true},
      {id:'file-failed',title:'Private file failed fixture',status:'failed',attachmentCount:1},
      {id:'ordinary-failed',title:'Ordinary failed fixture',status:'failed'},
    ];
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true}}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{
      currentSessionId:sessionId,sessions:[{id:sessionId,title:'Retry presentation fixture',timestamp:now,status:'failed'}],
    }}));
    localStorage.setItem('manus-task-queue-store',JSON.stringify({version:0,state:{runnerEnabled:false,tasks:fixtures.map(f=>({
      ...f,sessionId,payload:'Synthetic objective, no private note content.',createdAt:now,updatedAt:now,attempts:1,
    }))}}));
  });
  const tasks=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks);
  await page.goto(url);
  await expect(page.getByRole('button',{name:'Auto-run Off'})).toBeVisible();
  await expect(page.getByText('Select note again',{exact:true})).toHaveCount(3);
  await expect(page.getByText('Attach again',{exact:true})).toHaveCount(1);
  await expect(page.getByTitle('Resume task')).toHaveCount(0);
  const rerun=page.getByTitle('Mark ready to rerun');
  await expect(rerun).toHaveCount(1);
  // The expired paused private selection is already failed by the existing
  // reader. Only the ordinary retry action remains available in the panel.
  const before=await tasks();
  // Persist may write the hydration-time expiration on the next store
  // update. Compare the preserved objective/identity and attempts separately
  // from that expected paused-to-failed transition.
  const noteMetadata=(rows:Array<{id:string;sessionId:string;title:string;payload:string;requiresLocalNote?:boolean;attempts:number}>)=>
    rows.filter(t=>t.requiresLocalNote).map(({id,sessionId,title,payload,requiresLocalNote,attempts})=>({id,sessionId,title,payload,requiresLocalNote,attempts}));
  await rerun.click(); // auto-run remains off; this is only a local queue update
  await expect.poll(async()=> (await tasks()).find((t:{id:string})=>t.id==='ordinary-failed').status).toBe('queued');
  const after=await tasks();
  expect(noteMetadata(after)).toEqual(noteMetadata(before));
  expect(after.find((t:{id:string})=>t.id==='note-failed').status).toBe('failed');
  expect(after.find((t:{id:string})=>t.id==='note-cancelled').status).toBe('cancelled');
  expect(after.find((t:{id:string})=>t.id==='note-paused')).toMatchObject({status:'failed',requiresLocalNote:true});
  expect(after.find((t:{id:string})=>t.id==='file-failed')).toMatchObject({status:'failed',attachmentCount:1});
  expect(after.every((t:Record<string,unknown>)=>!Object.hasOwn(t,'noteId')&&!Object.hasOwn(t,'noteTitle')&&!Object.hasOwn(t,'noteText'))).toBe(true);
  expect(prohibited).toEqual([]);
});
