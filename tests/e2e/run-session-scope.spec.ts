import { expect, test, type Page } from '@playwright/test';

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

test('older queued tasks are reachable without reorder or cross-session page reuse',async({page})=>{
  const blockedRequests:string[]=[];
  // Explicit synthetic history in two sessions, not actual runs. Browsing
  // these rows must be read-only; the only queue mutation below is Cancel.
  await page.addInitScript(()=>{
    const now=Date.now();
    const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]});
    save('manus-agent-store',{currentSessionId:'queue-page-a',sessions:[
      {id:'queue-page-a',title:'Queue page A',status:'idle',timestamp:now},
      {id:'queue-page-b',title:'Queue page B',status:'idle',timestamp:now-1},
    ]});
    const tasks=(owner:string,count:number)=>Array.from({length:count},(_,i)=>({
      id:owner+'-'+(count-i-1),sessionId:'queue-page-'+owner.toLowerCase(),title:owner+' task '+(count-i-1),
      payload:'Synthetic objective '+owner+' '+(count-i-1),status:i===count-1?'paused':'queued',
      createdAt:now-i,updatedAt:now-i,attempts:0,
    }));
    save('manus-task-queue-store',{runnerEnabled:false,tasks:[...tasks('A',8),...tasks('B',7)]});
  });
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url()),method=request.method();
    if(target.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    blockedRequests.push(method+' '+target.origin+target.pathname);return route.abort();
  });
  await page.goto(url);
  const queue=page.getByRole('region',{name:'Run details'}).locator('section')
    .filter({has:page.getByRole('heading',{name:'Task Queue',exact:true})});
  const navigation=queue.getByRole('navigation',{name:'Task queue pages'});
  const newer=navigation.getByRole('button',{name:'Show newer tasks',exact:true});
  const older=navigation.getByRole('button',{name:'Show older tasks',exact:true});
  const visibleRange=navigation.getByRole('status');
  const countRows=async(expected:string[])=>{
    const rows=queue.locator('[data-task-queue-row]');
    await expect(rows).toHaveCount(expected.length);
    expect(await rows.locator('[data-task-queue-title]').allTextContents()).toEqual(expected);
  };
  const persisted=()=>page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
    return {queue:read('manus-task-queue-store'),
      messages:read('manus-transcript-store')?.messagesBySession||{},
      events:read('manus-transcript-store')?.eventsBySession||{},
      approvals:read('manus-approval-store')?.requests||[],
      recent:localStorage.getItem('manus-recent-objectives')};
  });
  const select=async(id:string)=>{
    await page.locator('[data-session-id="'+id+'"]').click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await expect(queue.getByRole('button',{name:'Auto-run Off',exact:true})).toBeVisible();
  await expect(visibleRange).toHaveText('Showing 1–5 of 8 tasks');
  await expect(newer).toBeDisabled();
  await expect(older).toBeEnabled();
  await countRows(['A task 7','A task 6','A task 5','A task 4','A task 3']);
  const before=await persisted();
  await older.click();
  await expect(visibleRange).toHaveText('Showing 6–8 of 8 tasks');
  await countRows(['A task 2','A task 1','A task 0']);
  await expect(older).toBeDisabled();
  await expect(newer).toBeEnabled();
  expect(await persisted()).toEqual(before);
  // The older page is a presentation of the existing session, not a
  // shared cursor. A same-sized second session starts at the newest page.
  await select('queue-page-b');
  await expect(visibleRange).toHaveText('Showing 1–5 of 7 tasks');
  await countRows(['B task 6','B task 5','B task 4','B task 3','B task 2']);
  await older.click();
  await expect(visibleRange).toHaveText('Showing 6–7 of 7 tasks');
  await countRows(['B task 1','B task 0']);
  await select('queue-page-a');
  await expect(visibleRange).toHaveText('Showing 1–5 of 8 tasks');
  await countRows(['A task 7','A task 6','A task 5','A task 4','A task 3']);
  await older.click();
  await newer.click();
  await expect(visibleRange).toHaveText('Showing 1–5 of 8 tasks');
  expect(await persisted()).toEqual(before);
  await older.click();
  // The previously unreachable, exact old paused task is now visible.
  // Use its existing explicit Cancel control; no Resume or autostart.
  const oldRow=queue.locator('[data-task-queue-row]').filter({has:page.getByText('A task 0',{exact:true})});
  await expect(oldRow.getByText('paused',{exact:true})).toBeVisible();
  await oldRow.getByTitle('Cancel task').click();
  await expect(oldRow.getByText('cancelled',{exact:true})).toBeVisible();
  const after=await persisted();
  expect(after.queue.runnerEnabled).toBe(false);
  expect(after.queue.tasks.map((task:{id:string})=>task.id)).toEqual(before.queue.tasks.map((task:{id:string})=>task.id));
  const original=before.queue.tasks.find((task:{id:string})=>task.id==='A-0');
  const cancelled=after.queue.tasks.find((task:{id:string})=>task.id==='A-0');
  const {status,updatedAt,completedAt,...otherFields}=cancelled;
  const {status:oldStatus,updatedAt:oldUpdatedAt,...oldFields}=original;
  expect(oldStatus).toBe('paused');
  expect(status).toBe('cancelled');
  expect(otherFields).toEqual(oldFields);
  expect(typeof completedAt).toBe('number');
  expect(typeof updatedAt).toBe('number');
  expect(updatedAt).toBeGreaterThanOrEqual(oldUpdatedAt);
  expect(after.queue.tasks.filter((task:{id:string})=>task.id!=='A-0')).toEqual(
    before.queue.tasks.filter((task:{id:string})=>task.id!=='A-0'));
  expect(after.messages).toEqual(before.messages);
  expect(after.events).toEqual(before.events);
  expect(after.approvals).toEqual(before.approvals);
  expect(after.recent).toEqual(before.recent);
  expect(blockedRequests).toEqual([]);
});

async function openQueueClearFixture(page:Page, owner:string|null) {
  const prohibited:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url()),method=request.method();
    if(target.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    prohibited.push(method+' '+target.origin+target.pathname);return route.abort();
  });
  // Seed once, retain persisted history through actual app reloads. No
  // running persisted fixtures: reload legitimately marks those interrupted.
  await page.addInitScript(currentSessionId=>{
    if(localStorage.getItem('manus-task-queue-store'))return;
    const now=Date.now();
    const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]});
    save('manus-agent-store',{currentSessionId,sessions:[
      {id:'clear-a',title:'Clear queue A',status:'idle',timestamp:now},
      {id:'clear-b',title:'Clear queue B',status:'idle',timestamp:now-1},
    ]});
    const rows=['completed','queued','future-state','failed','paused','cancelled']
      .flatMap((status,i)=>['a','b'].map((session,j)=>({
        id:session+'-'+i,sessionId:'clear-'+session,title:session.toUpperCase()+' clear task '+i,
        payload:'Synthetic objective '+session+' '+i,
        status:session==='b'&&status==='future-state'?'COMPLETED':status,
        createdAt:now-i*2-j,updatedAt:now-i*2-j,attempts:1,
      })));
    save('manus-task-queue-store',{runnerEnabled:false,tasks:rows});
  },owner);
  await page.goto(url);
  const queue=page.getByRole('region',{name:'Run details'}).locator('section')
    .filter({has:page.getByRole('heading',{name:'Task Queue',exact:true})});
  await expect(queue.getByRole('button',{name:'Auto-run Off',exact:true})).toBeVisible();
  const persisted=()=>page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
    return {queue:read('manus-task-queue-store'),
      messages:read('manus-transcript-store')?.messagesBySession||{},
      events:read('manus-transcript-store')?.eventsBySession||{},
      approvals:read('manus-approval-store')?.requests||[],
      recent:localStorage.getItem('manus-recent-objectives')};
  });
  const select=async(id:string)=>{
    await page.locator('[data-session-id="'+id+'"]').click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  const assertRows=async(expected:string[])=>{
    const rows=queue.locator('[data-task-queue-row]');
    await expect(rows).toHaveCount(expected.length);
    expect(await rows.locator('[data-task-queue-title]').allTextContents()).toEqual(expected);
  };
  const expectedAfter=(before:Awaited<ReturnType<typeof persisted>>,removed:string[])=>({
    ...before,queue:{...before.queue,tasks:before.queue.tasks.filter((row:{id:string})=>!removed.includes(row.id))},
  });
  return {queue,prohibited,persisted,select,assertRows,expectedAfter};
}

test('Clear Finished in this session removes only that session’s exact terminal rows, through switch and reload',async({page})=>{
  const {queue,prohibited,persisted,select,assertRows,expectedAfter}=await openQueueClearFixture(page,'clear-a');
  const clear=queue.getByRole('button',{name:'Clear Finished (this session)',exact:true});
  const older=queue.getByRole('button',{name:'Show older tasks',exact:true});
  await expect(queue.getByText('This session',{exact:true})).toBeVisible();
  await expect(queue.getByRole('button',{name:'Clear Finished (all sessions)',exact:true})).toHaveCount(0);
  await assertRows(['A clear task 0','A clear task 1','A clear task 2','A clear task 3','A clear task 4']);
  await older.click();
  await assertRows(['A clear task 5']);
  const before=await persisted();
  const expected=expectedAfter(before,['a-0','a-3','a-5']);
  await clear.click(); // old page is clamped after this owner’s history is cleared
  await assertRows(['A clear task 1','A clear task 2','A clear task 4']);
  await expect(queue.getByText('future-state',{exact:true})).toBeVisible();
  await expect(clear).toBeDisabled();
  await expect(older).toHaveCount(0);
  expect(await persisted()).toEqual(expected);
  await select('clear-b');
  await assertRows(['B clear task 0','B clear task 1','B clear task 2','B clear task 3','B clear task 4']);
  await expect(queue.getByText('COMPLETED',{exact:true})).toHaveCount(1); // unknown persisted status
  await expect(clear).toBeEnabled();
  await older.click();
  await assertRows(['B clear task 5']);
  await select('clear-a');
  await assertRows(['A clear task 1','A clear task 2','A clear task 4']);
  await page.reload();
  await expect(queue.getByText('This session',{exact:true})).toBeVisible();
  await assertRows(['A clear task 1','A clear task 2','A clear task 4']);
  await expect(clear).toBeDisabled();
  await select('clear-b');
  await assertRows(['B clear task 0','B clear task 1','B clear task 2','B clear task 3','B clear task 4']);
  await expect(clear).toBeEnabled();
  expect(await persisted()).toEqual(expected);
  expect(prohibited).toEqual([]);
});

test('the explicitly labelled all-session queue clear removes only exact terminal history across both sessions',async({page})=>{
  const {queue,prohibited,persisted,select,assertRows,expectedAfter}=await openQueueClearFixture(page,null);
  const clear=queue.getByRole('button',{name:'Clear Finished (all sessions)',exact:true});
  await expect(queue.getByText('All sessions',{exact:true})).toBeVisible();
  await expect(queue.getByRole('button',{name:'Clear Finished (this session)',exact:true})).toHaveCount(0);
  await expect(clear).toBeEnabled();
  const before=await persisted();
  const expected=expectedAfter(before,['a-0','b-0','a-3','b-3','a-5','b-5']);
  await clear.click();
  await expect(clear).toBeDisabled();
  await assertRows(['A clear task 1','B clear task 1','A clear task 2','B clear task 2','A clear task 4']);
  await queue.getByRole('button',{name:'Show older tasks',exact:true}).click();
  await assertRows(['B clear task 4']);
  expect(await persisted()).toEqual(expected);
  await page.reload();
  await expect(queue.getByText('All sessions',{exact:true})).toBeVisible();
  await expect(clear).toBeDisabled();
  await select('clear-b');
  await assertRows(['B clear task 1','B clear task 2','B clear task 4']);
  await expect(queue.getByRole('button',{name:'Clear Finished (this session)',exact:true})).toBeDisabled();
  expect(await persisted()).toEqual(expected);
  expect(prohibited).toEqual([]);
});


test.describe('exact genuine ordinary queue retry',()=>{
  test.use({serviceWorkers:'block'});
  test('an interrupted task stays failed until its current trusted retry gesture, with no stale owner, record or Auto-run receipt',async({page})=>{
    const owner='queue-recovery-a',other='queue-recovery-b',id='retry-recovery-task';
    const prohibited:string[]=[];
    await page.setViewportSize({width:1720,height:980});
    await page.route('**/*',route=>{
      const request=route.request(),target=new URL(request.url());
      if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
      prohibited.push(request.method()+' '+target.origin+target.pathname);return route.abort();
    });
    await page.addInitScript(({owner,other,id})=>{
      const now=Date.now(),save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      save('ai-agent-settings',{onboarding_complete:true,shownTips:[]});
      save('manus-agent-store',{currentSessionId:owner,sessions:[
        {id:owner,title:'Recovery fixture A',status:'failed',timestamp:now},
        {id:other,title:'Recovery fixture B',status:'failed',timestamp:now-1},
      ]});
      const interrupted={id,sessionId:owner,title:'Interrupted recovery fixture',payload:'Synthetic garden objective.',
        status:'failed',createdAt:now-50,updatedAt:now-10,startedAt:now-40,completedAt:now-10,attempts:2,
        error:'Task interrupted before this app session started. Rerun manually.'};
      const closed={id:'recovery-closed',sessionId:owner,title:'Previously finished fixture',payload:'Synthetic finished objective.',
        status:'completed',createdAt:now-100,updatedAt:now-60,completedAt:now-60,attempts:1};
      const outside={id:'recovery-other',sessionId:other,title:'Other recovery fixture',payload:'Synthetic other objective.',
        status:'failed',createdAt:now-120,updatedAt:now-110,completedAt:now-110,attempts:1};
      save('manus-task-queue-store',{tasks:[interrupted,closed,outside],runnerEnabled:false});
      localStorage.setItem('manus-composer-draft-v2:session:'+owner,'Keep this recovery draft.');
      localStorage.setItem('manus-composer-draft-v2:session:'+other,'Keep the other draft.');
    },{owner,other,id});
    const saved=()=>page.evaluate(({owner,other})=>{
      const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
      const queue=read('manus-task-queue-store');
      return {tasks:queue.tasks,runnerEnabled:queue.runnerEnabled,
        transcript:read('manus-transcript-store'),approvals:read('manus-approval-store')?.requests||[],
        draft:localStorage.getItem('manus-composer-draft-v2:session:'+owner),
        otherDraft:localStorage.getItem('manus-composer-draft-v2:session:'+other)};
    },{owner,other});
    await page.goto(url);
    const queue=page.locator('[data-task-queue-panel="true"]');
    const row=queue.locator('[data-task-queue-row][data-task-queue-id="'+id+'"]');
    const control=row.getByTitle('Mark ready to rerun');
    await expect(queue.getByText('This session',{exact:true})).toBeVisible();
    await expect(queue.locator('[data-task-queue-retry-effect]')).toContainText('Retrying only queues the saved task');
    await expect(row.getByText(/Interrupted · not resumed automatically/)).toBeVisible();
    await expect(control).toHaveText('Queue rerun');
    await expect(queue.getByText('Other recovery fixture',{exact:true})).toHaveCount(0);
    const baseline=await saved();
    expect(baseline.runnerEnabled).toBe(false);
    expect(baseline.tasks[0]).toMatchObject({id,sessionId:owner,status:'failed',attempts:2});
    const settled=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const controlHit=()=>control.evaluate((button,{owner,id})=>{
      const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
      const row=button.closest('[data-task-queue-row]'),panel=row?.closest('[data-task-queue-panel="true"]');
      const stages=document.querySelectorAll('.workspace-stage');
      if(!button.isConnected||!row?.isConnected||!panel?.isConnected||stages.length!==1||!stages[0].contains(panel)||
        row.getAttribute('data-task-queue-id')!==id||panel.getAttribute('data-task-queue-owner')!==owner||
        state?.currentSessionId!==owner||state.sessions.filter((s:{id:string})=>s.id===owner).length!==1||
        document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||
        document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]'))return false;
      const viewport=window.visualViewport;
      const layoutWidth=innerWidth,layoutHeight=innerHeight;
      if(![layoutWidth,layoutHeight].every(Number.isFinite)||layoutWidth<=0||layoutHeight<=0||
        (viewport!=null&&(viewport.scale!==1||viewport.offsetLeft!==0||viewport.offsetTop!==0||
          ![viewport.width,viewport.height].every(Number.isFinite)||viewport.width<=0||viewport.height<=0)))return false;
      const width=Math.min(layoutWidth,viewport?.width??layoutWidth),height=Math.min(layoutHeight,viewport?.height??layoutHeight);
      const rect=button.getBoundingClientRect();
      let l=0,t=0,r=width,b=height;
      if(rect.width<=0||rect.height<=0)return false;
      for(let el:Element|null=button;el;el=el.parentElement){
        const style=getComputedStyle(el),bounds=el.getBoundingClientRect();
        if(el.hasAttribute('hidden')||el.hasAttribute('inert')||el.getAttribute('aria-hidden')==='true'||
          style.display==='none'||style.visibility!=='visible'||Number(style.opacity)<=0)return false;
        if(el===button)continue;
        const x=bounds.left+el.clientLeft,y=bounds.top+el.clientTop;
        if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowX)){l=Math.max(l,x);r=Math.min(r,x+el.clientWidth);}
        if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowY)){t=Math.max(t,y);b=Math.min(b,y+el.clientHeight);}
      }
      if(![l,t,r,b,rect.left,rect.top,rect.right,rect.bottom].every(Number.isFinite)||
        rect.left<l||rect.right>r||rect.top<t||rect.bottom>b)return false;
      const dx=Math.min(6,rect.width/4),dy=Math.min(6,rect.height/4);
      const hits=[[rect.left+dx,rect.top+dy],[rect.right-dx,rect.top+dy],[rect.left+dx,rect.bottom-dy],[rect.right-dx,rect.bottom-dy],
        [(rect.left+rect.right)/2,(rect.top+rect.bottom)/2]].every(([x,y])=>{
          const hit=document.elementFromPoint(x,y);return !!hit&&button.contains(hit);
        });
      const current=window.visualViewport,after=button.getBoundingClientRect();
      return hits&&Object.is(current,viewport)&&innerWidth===layoutWidth&&innerHeight===layoutHeight&&
        (current==null||(current.scale===1&&current.offsetLeft===0&&current.offsetTop===0&&
          Math.min(layoutWidth,current.width)===width&&Math.min(layoutHeight,current.height)===height))&&
        after.left===rect.left&&after.top===rect.top&&after.right===rect.right&&after.bottom===rect.bottom&&
        button.isConnected&&!document.hidden&&document.visibilityState==='visible'&&document.hasFocus()&&
        !document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]');
    },{owner,id});
    await expect.poll(controlHit).toBe(true);
    await control.evaluate(button=>(button as HTMLButtonElement).click());
    await settled();expect(await saved()).toEqual(baseline);
    for(const mode of ['owner','owner-record','view','runner','record'] as const){
      await expect.poll(controlHit).toBe(true);
      const exact=await control.elementHandle();
      if(!exact)throw Error('Expected current visible retry button');
      await exact.evaluate(async(button,{owner,other,id,mode})=>{
        const agentPath='/src/store/useAgentStore.ts',queuePath='/src/store/useTaskQueueStore.ts';
        const {useAgentStore}=await import(agentPath),{useTaskQueueStore}=await import(queuePath);
        const evidence={calls:0,trusted:false,transition:false,restored:false};
        Object.defineProperty(button,'__fixtureRetryActivation',{value:evidence,configurable:true});
        // The app root receives the genuine React capture first. This
        // native target capture makes the actual state ABA before bubble.
        button.addEventListener('click',event=>{
          if(!event.isTrusted||!button.isConnected||event.currentTarget!==button||
            !(event.target instanceof Node)||!button.contains(event.target)||
            button.closest('[data-task-queue-row]')?.getAttribute('data-task-queue-id')!==id||
            useAgentStore.getState().currentSessionId!==owner)return;
          evidence.calls++;evidence.trusted=true;
          if(mode==='owner'){
            useAgentStore.setState({currentSessionId:other});
            evidence.transition=useAgentStore.getState().currentSessionId===other;
            useAgentStore.setState({currentSessionId:owner});
            evidence.restored=useAgentStore.getState().currentSessionId===owner;
          }else if(mode==='owner-record'){
            const before=useAgentStore.getState().sessions;
            const original=before.find((session:{id:string})=>session.id===owner);
            if(!original)throw Error('Expected exact original fixture session');
            const replacement={...original};
            useAgentStore.setState({sessions:before.map((session:{id:string})=>session===original?replacement:session)});
            evidence.transition=useAgentStore.getState().sessions.find((session:{id:string})=>session.id===owner)===replacement;
            useAgentStore.setState({sessions:before});
            evidence.restored=useAgentStore.getState().sessions===before;
          }else if(mode==='view'){
            useAgentStore.getState().setView('settings');
            evidence.transition=useAgentStore.getState().view==='settings';
            useAgentStore.getState().setView('workspace');
            evidence.restored=useAgentStore.getState().view==='workspace';
          }else if(mode==='runner'){
            useTaskQueueStore.getState().setRunnerEnabled(true);
            evidence.transition=useTaskQueueStore.getState().runnerEnabled===true;
            useTaskQueueStore.getState().setRunnerEnabled(false);
            evidence.restored=useTaskQueueStore.getState().runnerEnabled===false;
          }else{
            const before=useTaskQueueStore.getState().tasks;
            const original=before.find((task:{id:string})=>task.id===id);
            if(!original)throw Error('Expected exact original fixture row');
            const replacement={...original};
            useTaskQueueStore.setState({tasks:before.map((task:{id:string})=>task===original?replacement:task)});
            evidence.transition=useTaskQueueStore.getState().tasks.find((task:{id:string})=>task.id===id)===replacement;
            useTaskQueueStore.setState({tasks:before});
            evidence.restored=useTaskQueueStore.getState().tasks===before;
          }
        },{capture:true,once:true});
      },{owner,other,id,mode});
      await expect.poll(controlHit).toBe(true);
      await exact.click();
      expect(await exact.evaluate(el=>(el as HTMLElement&{__fixtureRetryActivation?:unknown}).__fixtureRetryActivation))
        .toEqual({calls:1,trusted:true,transition:true,restored:true});
      await settled();expect(await saved()).toEqual(baseline);
      await expect(row.getByText('failed',{exact:true})).toBeVisible();
    }
    // A mounted dialog or incompatible visual viewport must refuse even
    // if the ordinary browser hit lands on the same button. Synthetic
    // metadata exercises the viewport policy, not physical pinch zoom.
    for(const mode of ['role-dialog','open-dialog','viewport-scale','viewport-offset','viewport-clip'] as const){
      await expect.poll(controlHit).toBe(true);
      const exact=await control.elementHandle();
      if(!exact)throw Error('Expected visible retry button for refusal');
      await exact.evaluate((button,mode)=>{
        const evidence={calls:0,trusted:false,contradiction:false};
        Object.defineProperty(button,'__fixtureRetryVisibility',{value:evidence,configurable:true});
        const original=Object.getOwnPropertyDescriptor(window,'visualViewport');
        let injected:HTMLElement|undefined;
        let viewportChanged=false;
        Object.defineProperty(button,'__fixtureRetryVisibilityCleanup',{configurable:true,value:()=>{
          injected?.remove();
          if(viewportChanged){
            if(original)Object.defineProperty(window,'visualViewport',original);
            else if(!Reflect.deleteProperty(window,'visualViewport'))throw Error('Viewport restore failed');
          }
          return evidence;
        }});
        // Genuinely hit the old accepted control. React capture sees the
        // normal visible state; target-native capture introduces the
        // contradiction before React bubble. It remains until after click.
        button.addEventListener('click',event=>{
          if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
          evidence.calls++;evidence.trusted=true;
          if(mode==='role-dialog'||mode==='open-dialog'){
            injected=document.createElement(mode==='open-dialog'?'dialog':'div');
            injected.hidden=true;
            injected.setAttribute(mode==='open-dialog'?'open':'role',mode==='open-dialog'?'':'dialog');
            document.body.append(injected);
            evidence.contradiction=document.querySelector('[role="dialog"],dialog[open]')===injected;
          }else{
            const viewport=window.visualViewport,rect=button.getBoundingClientRect();
            if(original&&!original.configurable)throw Error('Expected configurable synthetic viewport fixture');
            const width=viewport?.width??innerWidth,height=viewport?.height??innerHeight;
            const replacement={width:mode==='viewport-clip'?rect.right-1:width,height,
              scale:mode==='viewport-scale'?2:1,offsetLeft:mode==='viewport-offset'?1:0,offsetTop:0};
            if(replacement.width<=0)throw Error('Expected positive clipped fixture width');
            Object.defineProperty(window,'visualViewport',{configurable:true,value:replacement});viewportChanged=true;
            evidence.contradiction=Object.is(window.visualViewport,replacement);
          }
        },{capture:true,once:true});
      },mode);
      await expect.poll(controlHit).toBe(true);
      try{
        await exact.click();
        expect(await exact.evaluate(el=>(el as HTMLElement&{__fixtureRetryVisibility?:unknown}).__fixtureRetryVisibility))
          .toEqual({calls:1,trusted:true,contradiction:true});
        expect(await controlHit()).toBe(false);
        expect(await saved()).toEqual(baseline);
      }finally{
        await exact.evaluate(el=>{
          const fixture=el as HTMLElement&{__fixtureRetryVisibilityCleanup?:()=>unknown};
          if(typeof fixture.__fixtureRetryVisibilityCleanup!=='function')throw Error('Missing fixture restore');
          fixture.__fixtureRetryVisibilityCleanup();
        });
      }
      await settled();await expect.poll(controlHit).toBe(true);
      expect(await saved()).toEqual(baseline);
      await expect(row.getByText('failed',{exact:true})).toBeVisible();
    }
    // Fresh separate actual gesture. Still no runner or provider starts.
    await expect.poll(controlHit).toBe(true);
    await control.click();
    await expect.poll(async()=>(await saved()).tasks.find((task:{id:string})=>task.id===id)?.status).toBe('queued');
    const after=await saved();
    const initial=baseline.tasks[0],retried=after.tasks[0];
    expect(after.tasks.map((task:{id:string})=>task.id)).toEqual(baseline.tasks.map((task:{id:string})=>task.id));
    expect(after.tasks.slice(1)).toEqual(baseline.tasks.slice(1));
    expect(retried).toMatchObject({id,sessionId:owner,title:initial.title,payload:initial.payload,status:'queued',
      attempts:initial.attempts,createdAt:initial.createdAt,startedAt:initial.startedAt});
    expect(retried.error).toBeUndefined();expect(retried.completedAt).toBeUndefined();
    expect(Number.isFinite(retried.updatedAt)).toBe(true);
    expect(after.runnerEnabled).toBe(false);expect(after.transcript).toEqual(baseline.transcript);
    expect(after.approvals).toEqual(baseline.approvals);expect(after.draft).toBe(baseline.draft);
    expect(after.otherDraft).toBe(baseline.otherDraft);expect(prohibited).toEqual([]);
    await expect(control).toHaveCount(0);
  });
});
