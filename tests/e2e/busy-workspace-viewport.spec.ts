import { expect, test } from '@playwright/test';

// UI geometry fixture only. Real local model, tool approval and denial are checked separately
// against the installed Linux package; a browser pass does not replace that check.
for (const [width, height] of [[1720, 980], [1366, 768], [1280, 640]]) {
  test(`busy workspace leaves a usable next-task composer at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(app).origin
      ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const sessionId = 'viewport-test', now = Date.now();
      const save = (key: string, state: unknown) => localStorage.setItem(key, JSON.stringify({ version: 0, state }));
      save('ai-agent-settings', { onboarding_complete: true, shownTips: [], fallbackProviderIds: [] });
      save('manus-agent-store', { sessions: [{ id: sessionId, title: 'Counting test', status: 'completed', timestamp: now }], currentSessionId: sessionId });
      save('manus-task-queue-store', { runnerEnabled: false, tasks: Array.from({ length: 2 }, (_, i) => ({
        id: 't' + i, sessionId, title: 'Count these seven words', payload: 'Count', status: 'completed',
        createdAt: now + i, updatedAt: now + i, attempts: 1,
      })) });
      const events = Array.from({ length: 10 }, (_, i) => ({
        id: 'e' + i, sessionId, timestamp: now + i, type: i % 2 ? 'tool_result' : 'stream_text',
        label: i % 2 ? 'Result: Utility.wordCount' : 'Stream',
        detail: i % 2 ? '7' : 'Count the specified words and return a concise answer. '.repeat(2),
      }));
      save('manus-transcript-store', {
        messagesBySession: { [sessionId]: [{ id: 'a', role: 'assistant', content: 'Seven words.', timestamp: now }] },
        eventsBySession: { [sessionId]: events }, summariesBySession: { [sessionId]: 'Seven words.' },
      });
    });
    await page.goto(app);
    const input = page.getByPlaceholder('Describe your next objective...');
    const send = page.getByRole('button', {name:'Send objective'});
    const details = page.getByRole('region', {name:'Run details'});
    await expect(details.getByRole('heading', {name:'Run Timeline'})).toBeAttached();
    await expect.poll(() => details.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    const expectComposerHitTargets = async () => {
      for (const control of [input, send]) {
        await expect.poll(() => control.evaluate(el => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return r.top >= 0 && r.bottom <= window.innerHeight && !!hit && el.contains(hit);
        })).toBe(true);
      }
    };
    // Before any test action can auto-scroll the page, both targets must already work.
    await expectComposerHitTargets();
    if (height === 640) {
      const options = page.getByRole('button', {name:'Options', exact:true});
      await options.click();
      await expect(options).toHaveAttribute('aria-expanded', 'true');
      // Bring a deeper control into view without losing the bottom action row.
      const clear = page.getByRole('button', {name:'Clear', exact:true});
      await clear.scrollIntoViewIfNeeded();
      await expectComposerHitTargets();
    }
    await input.fill('Visible follow-up task');
    await send.click();
    await expect(input).toHaveValue('');
    await expect(details.getByText('queued', {exact:true})).toBeAttached();
  });
}

test('context guidance describes real limits and keeps its last selection visibly locked', async ({ page }) => {
  const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(app).origin
    ? route.continue() : route.abort());
  await page.addInitScript(() => localStorage.setItem('ai-agent-settings', JSON.stringify({
    version: 0, state: { onboarding_complete: true, shownTips: [], fallbackProviderIds: [] },
  })));
  await page.goto(app);

  const composer = page.getByRole('group', { name: 'Composer context guidance' });
  const dashboard = page.getByRole('group', { name: 'Dashboard context guidance' });
  const workspace = composer.getByRole('button', { name: 'Workspace', exact: true });
  const command = composer.getByRole('button', { name: 'Command guidance', exact: true });
  const dashboardWorkspace = dashboard.getByRole('button', { name: 'Workspace', exact: true });
  const dashboardCommand = dashboard.getByRole('button', { name: 'Command guidance', exact: true });
  await expect(composer.getByRole('button', { name: 'Web guidance' })).toHaveAttribute('title', /does not search or browse/);
  await expect(command).toHaveAttribute('title', /without running them/);

  await composer.getByRole('button', { name: 'Code review', exact: true }).click();
  await composer.getByRole('button', { name: 'Visual review', exact: true }).click();
  for (const control of [workspace, dashboardWorkspace]) {
    await expect(control).toHaveAttribute('aria-pressed', 'true');
    await expect(control).toBeDisabled();
  }

  await dashboardCommand.click();
  await expect(workspace).toBeEnabled();
  await expect(command).toHaveAttribute('aria-pressed', 'true');
  await workspace.click();
  await expect(dashboardWorkspace).toHaveAttribute('aria-pressed', 'false');
  for (const control of [command, dashboardCommand]) {
    await expect(control).toHaveAttribute('aria-pressed', 'true');
    await expect(control).toBeDisabled();
  }
});


test.describe('read-only timeline replay',()=>{
  test.use({serviceWorkers:'block'});
  test('pauses and steps the exact recorded frame, resumes, retains the end and resets on session switch',async({page})=>{
    const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
    const origin=new URL(app).origin;
    const blocked:string[]=[];
    await page.setViewportSize({width:1720,height:980});
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(url.pathname))return route.continue();
      blocked.push(request.method()+' '+url.origin+url.pathname);return route.abort();
    });
    await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
    await page.addInitScript(()=>{
      const now=Date.now();
      const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      save('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[]});
      const sessions=['replay-A','replay-B'].map((id,i)=>({id,title:'Timeline fixture '+id,status:'completed',timestamp:now-i}));
      save('manus-agent-store',{sessions,currentSessionId:'replay-A'});
      save('manus-task-queue-store',{runnerEnabled:false,tasks:[]});
      // Equal length AND equal IDs deliberately exercise session ownership,
      // not just cursor invalidation because another list is longer.
      const eventsBySession=Object.fromEntries(sessions.map(({id:sessionId})=>[sessionId,
        [1,2,3].map(n=>({id:'same-event-'+n,sessionId,timestamp:now+n,type:'thought',
          label:'Recorded fixture '+n,detail:sessionId+' recorded frame '+n}))]));
      save('manus-transcript-store',{messagesBySession:{},eventsBySession,summariesBySession:{}});
    });
    await page.goto(app);
    const timeline=page.getByRole('region',{name:'Run timeline',exact:true});
    const frame=timeline.getByRole('region',{name:'Replay frame',exact:true});
    const button=(name:string)=>timeline.getByRole('button',{name,exact:true});
    const press=async(name:string)=>{
      const control=button(name);
      await expect(control).toBeVisible();await expect(control).toBeEnabled();
      // Keyboard activation of the actual focusable control works with the
      // deterministic paused page clock; no simulated state changes.
      await control.press('Enter');
    };
    const assertFrame=async(owner:string,n:number)=>{
      await expect(frame).toContainText(owner+' recorded frame '+n);
      await expect(timeline.getByText(n+'/3',{exact:true})).toBeVisible();
      if(n<3)await expect(timeline.getByText(owner+' recorded frame '+(n+1),{exact:true})).toHaveCount(0);
    };
    const assertLive=async(owner:string)=>{
      await expect(frame).toHaveCount(0);
      await expect(timeline.getByText('3 events',{exact:true})).toBeVisible();
      for(const n of [1,2,3])await expect(timeline.getByText(owner+' recorded frame '+n,{exact:true})).toBeVisible();
    };
    const persisted=()=>page.evaluate(()=>({
      transcript:localStorage.getItem('manus-transcript-store'),
      tasks:localStorage.getItem('manus-task-queue-store'),
    }));
    const selectSession=async(id:string)=>{
      const title=page.locator('[data-session-id="'+id+'"]').getByText('Timeline fixture '+id,{exact:true});
      await expect(title).toBeVisible();
      // Observe the sidebar title hit target before sending a real pointer
      // click. This avoids waiting for animation frames on a paused clock.
      const point=await title.evaluate(el=>{
        const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
        const hit=document.elementFromPoint(x,y);
        if(!hit||!el.contains(hit))throw Error('Session title is not an actual hit target.');
        return {x,y};
      });
      await page.mouse.click(point.x,point.y);
      await expect(page.locator('.workspace-stage').getByRole('heading',{name:'Timeline fixture '+id,exact:true})).toBeVisible();
    };

    await assertLive('replay-A');
    await page.clock.pauseAt(new Date('2026-01-01T00:05:00Z'));
    const before=await persisted();
    await press('Step replay');
    await assertFrame('replay-A',1);
    await page.clock.runFor(3000);
    await assertFrame('replay-A',1);
    await press('Step replay');
    await assertFrame('replay-A',2);
    await page.clock.runFor(3000);
    await assertFrame('replay-A',2);

    await press('Resume replay');
    await assertFrame('replay-A',2);
    await press('Pause replay');
    await assertFrame('replay-A',2);
    await page.clock.runFor(3000);
    await assertFrame('replay-A',2);
    await press('Resume replay');
    await page.clock.runFor(950);
    await assertFrame('replay-A',3);
    await expect(button('Step replay')).toBeDisabled();
    await expect(button('Replay run')).toBeVisible();
    await page.clock.runFor(3000);
    await assertFrame('replay-A',3);

    await press('Reset replay');
    await assertLive('replay-A');
    await press('Replay run');
    await assertFrame('replay-A',1);
    await page.clock.runFor(950);
    await assertFrame('replay-A',2);
    await press('Reset replay');
    await page.clock.runFor(3000);
    await assertLive('replay-A');

    await press('Replay run');
    await assertFrame('replay-A',1);
    await expect(button('Pause replay')).toBeVisible();
    await selectSession('replay-B');
    await assertLive('replay-B');
    await page.clock.runFor(3000);
    await assertLive('replay-B');
    await expect(timeline.getByText('replay-A recorded frame 1',{exact:true})).toHaveCount(0);
    await selectSession('replay-A');
    await assertLive('replay-A');
    expect(await persisted()).toEqual(before);
    await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('');
    await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
    expect(blocked).toEqual([]);
  });
});
