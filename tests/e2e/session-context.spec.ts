import { expect, test } from '@playwright/test';

test('reloaded same-session follow-up receives chat only, no unrelated sessions or tool outputs', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  const provider = 'http://127.0.0.1:11983';
  // Harmless synthetic sample labels; no credentials or user data.
  const noteLabel = 'synthetic orchard note';
  const toolText = 'synthetic meadow words for counting';
  const toolAnswer = 'Sample tool result: ' + toolText;
  const requests: Array<Array<{ role: string; content: string }>> = [];

  await page.addInitScript((baseUrl: string) => {
    localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
      onboarding_complete: true, shownTips: [], fallbackProviderIds: [],
      modelConfig: { provider: 'ollama', model: 'synthetic-history-fixture', baseUrl, maxTokens: 256, temperature: 0 },
      providerAccessPoints: { ollama: baseUrl },
    } }));
  }, provider);

  await page.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.origin === origin) return route.continue();
    if (u.origin !== provider) return route.abort();
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
    if (req.method() === 'GET' && u.pathname === '/api/tags') {
      return route.fulfill({ headers, json: {models:[{name:'synthetic-history-fixture'}]} });
    }
    if (req.method() !== 'POST' || u.pathname !== '/api/chat') return route.abort();
    const messages = req.postDataJSON().messages;
    requests.push(messages);
    const last = messages.at(-1).content;
    const answer = last.includes('Count the words in')
      ? 'Action: Utility.wordCount\nAction Input: ' + JSON.stringify({ text: toolText })
      : last.startsWith('Observation: ')
        ? 'Final Answer: ' + toolAnswer
        : last.includes('Store this sample note label')
          ? 'Final Answer: Note stored: ' + noteLabel
          : (messages.some((msg: {role: string; content: string}) =>
              msg.role === 'assistant' && msg.content === 'Note stored: ' + noteLabel)
            ? 'Prior note: ' + noteLabel
            : 'Earlier note unavailable.');
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n'});
  });

  await page.goto(url);
  const composer = page.getByPlaceholder('Describe your next objective...');
  const submit = async (text: string) => { await composer.fill(text); await composer.press('Enter'); };
  const first = 'Store this sample note label: '+noteLabel+'. No tools.';
  await submit(first);
  await expect(page.getByText('Note stored: '+noteLabel,{exact:true}).first()).toBeVisible();
  const firstRequest = requests[0];
  expect(firstRequest.map(message => message.role)).toEqual(['system','user']);
  expect(firstRequest[0].content).toContain('do not have access to tools');
  expect(firstRequest[1].content).toBe(first);
  // Exercise the ordinary agent and its actual approval prompt between the
  // first no-tool turn and the later no-tool follow-up.
  await submit('Count the words in a synthetic note using Utility.wordCount.');
  await expect(page.getByRole('heading',{name:'Permission Required',exact:true})).toBeVisible();
  expect(requests[1].filter(message => message.role==='assistant')).toContainEqual({role:'assistant',content:'Note stored: '+noteLabel});
  await page.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText(toolAnswer, {exact:true}).first()).toBeVisible();
  const wireAfterTool = requests.length;

  await page.reload();
  await expect(composer).toBeVisible();
  // Long transcripts are rendered through a virtualized feed. Inspect the
  // persisted pair rather than requiring an off-screen message to be mounted.
  expect(await page.evaluate((answer) => {
    const sessionId = JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId;
    return JSON.parse(localStorage.getItem('manus-transcript-store')!).state.messagesBySession[sessionId]
      .some((message: { role: string; content: string }) => message.role === 'assistant' && message.content === answer);
  }, 'Note stored: '+noteLabel)).toBe(true);
  await submit('/text What was the earlier sample note label?');
  const followup = 'Prior note: ' + noteLabel;
  await expect(page.getByText(followup, {exact:true}).first()).toBeVisible();
  const wire = requests[wireAfterTool];
  expect(wire.map(message => message.role)).toEqual(['system','user','assistant','user']);
  expect(wire[1].content).toBe(first);
  expect(wire[2].content).toBe('Note stored: ' + noteLabel);
  expect(wire[3].content).toBe('What was the earlier sample note label?');
  expect(JSON.stringify(wire)).not.toContain(toolText);
  expect(JSON.stringify(wire)).not.toContain('Count the words');
  expect(JSON.stringify(wire)).not.toContain('Observation:');

  const sessionId = () => page.evaluate((): string | null =>
    JSON.parse(localStorage.getItem('manus-agent-store') ?? '{}').state?.currentSessionId ?? null);
  const originalSession = await sessionId();
  expect(originalSession).toBeTruthy();
  await page.getByRole('button',{name:'New Session',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Session Templates',exact:true})).toBeVisible();
  await page.getByRole('button',{name:/^Content Writing Write blog/}).click();
  await expect.poll(async () => {
    const selected = await sessionId();
    return !!selected && selected !== originalSession;
  }).toBe(true);
  const wireBeforeSeparate = requests.length;
  await submit('/text What was the earlier sample note label?');
  await expect(page.getByText('Earlier note unavailable.',{exact:true}).first()).toBeVisible();
  expect(requests).toHaveLength(wireBeforeSeparate + 1);
  const separate = requests.at(-1)!;
  expect(separate.map(message => message.role)).toEqual(['system','user']);
  expect(JSON.stringify(separate)).not.toContain(noteLabel);
});

test('same-endpoint model change and legacy scope omit prior chat without hiding it from the session',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
  const provider='http://127.0.0.1:11984',modelA='history-a:1b',modelB='history-b:1b';
  const legacy='synthetic legacy maple note',a='synthetic model A garden note',b='synthetic model B hillside note';
  type Message={role:string;content:string};
  const requests:Array<{model:string;messages:Message[]}>=[];
  await page.addInitScript(({endpoint,initialModel,legacy})=>{
    if(!localStorage.getItem('ai-agent-settings'))localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:initialModel,baseUrl:endpoint,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:endpoint},
    }}));
    const sessionId='recipient-history-fixture';
    if(!localStorage.getItem('manus-agent-store'))localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{
      sessions:[{id:sessionId,title:'Recipient history fixture',status:'idle',timestamp:2}],currentSessionId:sessionId,
    }}));
    if(!localStorage.getItem('manus-transcript-store'))localStorage.setItem('manus-transcript-store',JSON.stringify({version:0,state:{
      messagesBySession:{[sessionId]:[
        {id:'legacy-user',role:'user',source:'composer',content:'Older synthetic objective',timestamp:1,taskId:'legacy'},
        {id:'legacy-assistant',role:'assistant',source:'agent',content:legacy,timestamp:2,taskId:'legacy',
          conversationScope:JSON.stringify(['ollama',endpoint,''])},
      ]},eventsBySession:{},summariesBySession:{},
    }}));
  },{endpoint:provider,initialModel:modelA,legacy});
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==provider)return route.abort();
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS',
      'access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:modelA},{name:modelB}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    const body=req.postDataJSON() as {model:string;messages:Message[]};
    requests.push(body);
    const last=body.messages.at(-1)?.content;
    const response=last?.includes('First A objective')?'A answer: '+a
      : last?.includes('First B objective')?'B answer: '+b:'B continuation response.';
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:response}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(url);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const submit=async(text:string)=>{await editor.fill(text);await editor.press('Enter');};
  await expect(page.getByText(legacy,{exact:true}).first()).toBeVisible();
  await submit('/text First A objective.');
  await expect(page.getByText('A answer: '+a,{exact:true}).first()).toBeVisible();
  expect(requests).toHaveLength(1);expect(requests[0].model).toBe(modelA);
  expect(JSON.stringify(requests[0].messages)).not.toContain(legacy);
  expect(JSON.stringify(requests[0].messages)).not.toContain('Earlier chat context was limited');
  await expect(page.getByRole('status').filter({hasText:/older chat has no recorded exact model identity/})).toBeVisible();

  // Real Settings selection; both tags are listed by the same fake endpoint.
  await page.getByRole('button',{name:/^settings/i}).click();
  await page.getByRole('button',{name:'AI Models',exact:true}).click();
  await page.getByRole('button',{name:'Find Ollama models'}).click();
  await page.locator('select').filter({has:page.locator('option[value="local:'+modelB+'"]')}).selectOption('local:'+modelB);
  await expect(page.getByRole('status').filter({hasText:'Ollama is reachable and lists model tag '+modelB})).toBeVisible();
  await page.getByRole('button',{name:'Back to workspace'}).click();
  await submit('/text First B objective.');
  await expect(page.getByText('B answer: '+b,{exact:true}).first()).toBeVisible();
  expect(requests).toHaveLength(2);expect(requests[1].model).toBe(modelB);
  expect(requests[1].messages.map(message=>message.role)).toEqual(['system','user']);
  expect(JSON.stringify(requests[1].messages)).not.toMatch(new RegExp(legacy+'|'+a));
  await expect(page.getByRole('status').filter({hasText:/configured provider, model, or endpoint differs/})).toBeVisible();
  // The omitted data remains in the user's own persisted/visible chat.
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-transcript-store')!).state.messagesBySession['recipient-history-fixture']);
  expect(JSON.stringify(saved)).toContain(legacy);
  expect(JSON.stringify(saved)).toContain('A answer: '+a);

  await page.reload();
  await expect(editor).toBeVisible();
  await submit('/text Continue the B conversation.');
  await expect(page.getByText('B continuation response.',{exact:true}).first()).toBeVisible();
  expect(requests).toHaveLength(3);expect(requests[2].model).toBe(modelB);
  expect(requests[2].messages.map(message=>message.role)).toEqual(['system','user','assistant','user']);
  expect(requests[2].messages).toContainEqual({role:'assistant',content:'B answer: '+b});
  expect(JSON.stringify(requests[2].messages)).not.toMatch(new RegExp(legacy+'|'+a+'|Earlier chat context was limited'));
});

test.describe('temporary workspace message pins, no provider access', () => {
  test.use({ serviceWorkers: 'block' });
  const A = 'temporary_pin_fixture_a', B = 'temporary_pin_fixture_b';
  const label = (i: number) => 'SYNTHETIC PIN ROW A ' + String(i).padStart(2, '0');
  const id = (i: number) => 'pin-row-' + i;
  async function setup(page: import('@playwright/test').Page, context: import('@playwright/test').BrowserContext) {
    const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000', origin = new URL(url).origin;
    const attempted: string[] = [];
    let staticCount = 0;
    await context.route('**/*', route => {
      const request = route.request(), target = new URL(request.url());
      let path: string;
      try { path = decodeURIComponent(target.pathname); } catch { path = '\u0000'; }
      if (target.origin === origin && ['GET','HEAD'].includes(request.method()) &&
          !/[\u0000-\u0020\u007f%\\]/.test(path) && !path.split('/').some(part => part === '.' || part === '..') &&
          !/^\/+api(?:\/|$)/i.test(path)) { staticCount++; return route.continue(); }
      attempted.push(request.method() + ' ' + target.origin + target.pathname);
      return route.abort();
    });
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.addInitScript(({ A, B }) => {
      if (localStorage.getItem('temporary-pin-fixture-initialized')) return;
      const now = Date.now();
      localStorage.setItem('temporary-pin-fixture-initialized', '1');
      localStorage.setItem('ai-agent-settings', JSON.stringify({ state: {
        onboarding_complete: true, shownTips: [], fallbackProviderIds: [],
        modelConfig: { provider: 'ollama', model: 'synthetic-pin-fixture', baseUrl: 'http://127.0.0.1:11993', maxTokens: 256, temperature: 0 },
      }, version: 0 }));
      localStorage.setItem('manus-agent-store', JSON.stringify({ state: {
        sessions: [{ id: A, title: 'Temporary pin fixture A', status: 'completed', timestamp: now },
          { id: B, title: 'Temporary pin fixture B', status: 'completed', timestamp: now + 1 }], currentSessionId: A,
      }, version: 0 }));
      const ordinary = (i: number, owner: string) => ({
        id: 'pin-row-' + i, role: i % 2 ? 'user' : 'assistant', source: i % 2 ? 'composer' : 'agent',
        timestamp: now + i, taskId: 'synthetic-pin-task-' + i,
        content: 'SYNTHETIC PIN ROW ' + owner + ' ' + String(i).padStart(2, '0'),
      });
      const raw = Array.from({ length: 40 }, (_, i) => ordinary(i, 'A'));
      const special = [
        { ...ordinary(40, 'A'), role: 'system', source: 'agent' },
        { ...ordinary(41, 'A'), taskId: undefined },
        { ...ordinary(42, 'A'), privateNoteTask: true },
        { ...ordinary(43, 'A'), privateFileTask: true },
        { ...ordinary(44, 'A'), source: 'verified-note-lookup', privateNoteTask: true },
        { ...ordinary(45, 'A'), source: 'diagnostic' },
        { ...ordinary(46, 'A'), htmlVerbatimReport: true, privateFileTask: true },
        { ...ordinary(47, 'A'), textVerbatimReport: true, privateFileTask: true },
      ];
      localStorage.setItem('manus-transcript-store', JSON.stringify({ state: {
        messagesBySession: { [A]: [...raw, ...special], [B]: [ordinary(0, 'B')] },
        eventsBySession: {}, summariesBySession: {},
      }, version: 0 }));
    }, { A, B });
    await page.goto(url);
    await expect(page.getByPlaceholder('Describe your next objective...')).toBeVisible();
    // The actual feed is the immediate grandparent of a virtual row; it
    // cannot accidentally resolve a timeline or a pin preview.
    const actualFeed = page.locator('div[data-index][data-message-id]').first().locator('xpath=../..');
    const row = (index: number) => page.locator('div[data-index][data-message-id="' + id(index) + '"]');
    const panel = page.getByRole('region', { name: 'Temporary pinned messages' });
    const settled = () => page.evaluate(() => new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    // Establish the exact fixture reader position through ordinary
    // trusted wheel input, not evaluator scroll writes. Keep the same
    // connected feed throughout each bounded setup and verify movement.
    const moveFeedTo = async (edge: 'top' | 'tail') => {
      await expect(actualFeed).toBeVisible();
      const feed = await actualFeed.elementHandle();
      if (!feed) throw Error('Expected the current fixture conversation feed.');
      await expect.poll(() => feed.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
      const sample = () => feed.evaluate((el, owner) => {
        const state = JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state;
        if (!el.isConnected || state?.currentSessionId !== owner ||
          state.sessions.filter((session: { id: string }) => session.id === owner).length !== 1 ||
          !el.querySelector(':scope > div > div[data-index][data-message-id]'))
          throw Error('Exact fixture conversation owner or feed changed.');
        const r = el.getBoundingClientRect();
        let l = Math.max(0, r.left), t = Math.max(0, r.top),
          rr = Math.min(innerWidth, r.right), bb = Math.min(innerHeight, r.bottom);
        for (let node: Element | null = el; node; node = node.parentElement) {
          const css = getComputedStyle(node);
          if (node.hasAttribute('hidden') || node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true' ||
              css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) <= 0)
            throw Error('The fixture conversation feed is not visible.');
          if (node === el) continue;
          const bounds = node.getBoundingClientRect(), x = bounds.left + node.clientLeft, y = bounds.top + node.clientTop;
          if (/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowX)) { l = Math.max(l, x); rr = Math.min(rr, x + node.clientWidth); }
          if (/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowY)) { t = Math.max(t, y); bb = Math.min(bb, y + node.clientHeight); }
        }
        const x = (l + rr) / 2, y = (t + bb) / 2, hit = document.elementFromPoint(x, y);
        const max = el.scrollHeight - el.clientHeight, top = el.scrollTop;
        if (rr <= l || bb - t < 24 || !hit || !el.contains(hit) ||
            ![x, y, max, top].every(Number.isFinite) || max <= 100 || top < 0 || top > max + 2)
          throw Error('Exact fixture conversation feed is not exposed for reader movement.');
        return { x, y, max, top, distance: max - top };
      }, A);
      const remaining = (sample: { top: number; distance: number }) => edge === 'top' ? sample.top : sample.distance;
      const direction = edge === 'top' ? -1 : 1;
      let current = await sample();
      for (let movement = 0; movement < 16 && remaining(current) > 2; movement++) {
        const prior = current;
        const amount = Math.max(120, Math.min(1600, Math.ceil(remaining(prior)) + 24));
        await page.mouse.move(prior.x, prior.y);
        await page.mouse.wheel(0, direction * amount);
        await expect.poll(async () => direction * ((await sample()).top - prior.top)).toBeGreaterThan(0);
        await settled();
        current = await sample();
      }
      expect(remaining(current)).toBeLessThanOrEqual(2);
      await settled();
      expect(remaining(await sample())).toBeLessThanOrEqual(2);
    };
    const atTop = async () => {
      // Start at the tail before reading earlier rows, ensuring the actual
      // upward reader gesture wins instead of racing initial tail follow.
      await moveFeedTo('tail');
      await moveFeedTo('top');
      await expect(row(0)).toBeVisible();
      await expect.poll(() => actualFeed.evaluate(el => el.scrollTop)).toBeLessThanOrEqual(2);
    };
    const atTail = async () => {
      await moveFeedTo('tail');
      await expect(row(47)).toBeVisible();
      await expect(row(0)).toHaveCount(0);
    };
    // Overscan mounts a variable range as the composer/pins change the
    // reader's viewport. Do not infer that all eight tail records are already
    // mounted. Wheel-scroll the actual feed toward each exact record, with a
    // bounded number of observed reader movements; a missing or covered row
    // still fails rather than letting an absent Pin control pass.
    const exposeTailRecord = async (index: number) => {
      const sample = () => actualFeed.evaluate((feed, wanted) => {
        const r = feed.getBoundingClientRect();
        const l = Math.max(0, r.left), t = Math.max(0, r.top);
        const rr = Math.min(innerWidth, r.right), bb = Math.min(innerHeight, r.bottom);
        const x = (l + rr) / 2, y = (t + bb) / 2;
        const hit = document.elementFromPoint(x, y);
        if (rr <= l || bb - t < 24 || !hit || !feed.contains(hit))
          throw new Error('Exact conversation feed is not exposed for reader scrolling.');
        const mounted = Array.from(feed.querySelectorAll<HTMLDivElement>(':scope > div > div[data-index][data-message-id]'));
        const matches = mounted.filter(el => el.dataset.messageId === 'pin-row-' + wanted);
        if (matches.length > 1) throw new Error('Duplicate exact conversation row.');
        const target = matches[0], top = feed.scrollTop;
        const step = Math.max(120, Math.floor((bb - t) / 2));
        let direction: number, amount = step;
        if (target) {
          if (Number(target.dataset.index) !== wanted) throw new Error('Exact conversation index changed.');
          const box = target.getBoundingClientRect();
          // Allow at most one CSS pixel of virtualizer/scroll rounding,
          // while still proving the real exposed row intersection.
          const rowTop = Math.max(t, box.top), rowBottom = Math.min(bb, box.bottom);
          if (box.top >= t - 1 && box.bottom <= bb + 1 && rowBottom - rowTop >= 24) {
            const left = Math.max(l, box.left), right = Math.min(rr, box.right);
            const rowHit = document.elementFromPoint((left + right) / 2, (rowTop + rowBottom) / 2);
            if (right <= left || !rowHit || !target.contains(rowHit))
              throw new Error('Exact conversation row is obscured.');
            return { exposed: true, direction: 0, amount: 0, x, y, top };
          }
          direction = box.top < t ? -1 : box.bottom > bb ? 1 : 0;
          const overhang = direction < 0 ? t - box.top : box.bottom - bb;
          amount = Math.max(direction < 0 ? 120 : 24, Math.min(step, Math.ceil(overhang) + 12));
        } else {
          const indexes = mounted.map(el => Number(el.dataset.index));
          if (!indexes.length || indexes.some(i => !Number.isInteger(i)))
            throw new Error('Conversation virtual range is unavailable.');
          direction = wanted < Math.min(...indexes) ? -1 : wanted > Math.max(...indexes) ? 1 : 0;
        }
        if (!direction) throw new Error('Exact conversation row is not exposed within its virtual range.');
        return { exposed: false, direction, amount, x, y, top };
      }, index);
      let current = await sample();
      for (let movement = 0; movement < 16 && !current.exposed; movement++) {
        await page.mouse.move(current.x, current.y);
        await page.mouse.wheel(0, current.direction * current.amount);
        const before = current;
        await expect.poll(async () => before.direction * ((await sample()).top - before.top)).toBeGreaterThan(0);
        await settled();
        current = await sample();
      }
      expect(current.exposed).toBe(true);
      const exact = row(index);
      await expect(exact).toHaveCount(1);
      await expect(exact).toBeInViewport();
      await expect(exact.getByText(label(index), { exact: true })).toBeInViewport();
      expect((await sample()).exposed).toBe(true);
      return exact;
    };
    const rawStorage = () => page.evaluate(() => localStorage.getItem('manus-transcript-store'));
    return { row, panel, actualFeed, atTop, atTail, exposeTailRecord, rawStorage, verifyNetwork: () => {
      expect(staticCount).toBeGreaterThan(0); expect(attempted).toEqual([]);
    } };
  }

  test('pins exact visible rows and jumps to a genuinely unmounted virtual row, then unpins without rewriting chat', async ({ page, context }) => {
    test.setTimeout(60_000);
    const f = await setup(page, context);
    await f.atTop();
    const first = f.row(0), before = await f.rawStorage();
    await expect(first.getByText(label(0), { exact: true })).toBeVisible();
    const pin = first.getByRole('button', { name: 'Pin message', exact: true });
    await expect(pin).toBeVisible();
    await pin.evaluate(button => (button as HTMLButtonElement).click());
    await expect(f.panel).toHaveCount(0); // synthetic click is not authorization
    await pin.click();
    await expect(f.panel.getByRole('button', { name: '1 of 8 temporary pins' })).toBeVisible();
    await expect(first.getByRole('button', { name: 'Unpin message' })).toHaveAttribute('aria-pressed', 'true');
    await f.panel.getByRole('button', { name: '1 of 8 temporary pins' }).click();
    await expect(f.panel.getByText(label(0), { exact: true })).toBeVisible();
    await f.atTail();
    // The pinned preview remains but its real virtual row is not mounted.
    await expect(first).toHaveCount(0);
    await f.panel.getByRole('button', { name: 'Jump to pinned message 1' }).click();
    await expect(f.panel.getByRole('status')).toHaveText('Focused the pinned message.');
    await expect(first).toBeFocused();
    await expect(first.getByText(label(0), { exact: true })).toBeVisible();
    expect(await first.evaluate(el => {
      const r = el.getBoundingClientRect(), f = el.parentElement!.parentElement!.getBoundingClientRect();
      const l = Math.max(0, r.left, f.left), t = Math.max(0, r.top, f.top);
      const rr = Math.min(innerWidth, r.right, f.right), bb = Math.min(innerHeight, r.bottom, f.bottom);
      const hit = document.elementFromPoint((l + rr) / 2, (t + bb) / 2);
      return document.activeElement === el && rr > l && bb - t >= 24 && !!hit && el.contains(hit);
    })).toBe(true);
    await f.panel.getByRole('button', { name: 'Unpin pinned message 1' }).click();
    await expect(f.panel).toHaveCount(0);
    await expect(first.getByText(label(0), { exact: true })).toBeVisible();
    await expect(first.getByRole('button', { name: 'Pin message' })).toBeVisible();
    expect(await f.rawStorage()).toBe(before);
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /pin/i.test(key)))).toEqual(['temporary-pin-fixture-initialized']);
    f.verifyNetwork();
  });

  test('caps pins, excludes private and legacy roles, and retires same-id session, view, hide, and transcript transitions', async ({ page, context }) => {
    test.setTimeout(60_000);
    const f = await setup(page, context);
    await f.atTop();
    for (let i = 0; i < 8; i++) await f.row(i).getByRole('button', { name: 'Pin message', exact: true }).click();
    await expect(f.panel.getByRole('button', { name: '8 of 8 temporary pins' })).toBeVisible();
    await expect(f.row(8).getByRole('button', { name: 'Pin message', exact: true })).toBeDisabled();
    await f.panel.getByRole('button', { name: '8 of 8 temporary pins' }).click();
    await f.atTail();
    for (let i = 40; i < 48; i++) {
      // Each ineligible record must really be visible in the conversation
      // before the absence of its Pin/Unpin control is asserted.
      const special = await f.exposeTailRecord(i);
      await expect(special.getByRole('button', { name: /^(Unpin|Pin) message$/ })).toHaveCount(0);
    }
    await page.evaluate(async ({ A, B }) => {
      const module = '/src/store/useAgentStore.ts', { useAgentStore } = await import(module);
      const state = useAgentStore.getState();
      state.setCurrentSession(B); state.setCurrentSession(A);
    }, { A, B });
    await expect(f.panel).toHaveCount(0);
    await page.evaluate(async B => {
      const module = '/src/store/useAgentStore.ts', { useAgentStore } = await import(module);
      useAgentStore.getState().setCurrentSession(B);
    }, B);
    await expect(f.row(0).getByText('SYNTHETIC PIN ROW B 00', { exact: true })).toBeVisible();
    await expect(f.panel).toHaveCount(0);
    await f.row(0).getByRole('button', { name: 'Pin message' }).click();
    await expect(f.panel).toBeVisible();
    await page.evaluate(async A => {
      const module = '/src/store/useAgentStore.ts', { useAgentStore } = await import(module);
      useAgentStore.getState().setCurrentSession(A);
    }, A);
    await expect(f.panel).toHaveCount(0);
    await f.atTop();
    await f.row(0).getByRole('button', { name: 'Pin message' }).click();
    await expect(f.panel).toBeVisible();
    await page.evaluate(async () => {
      const module = '/src/store/useAgentStore.ts', { useAgentStore } = await import(module);
      const state = useAgentStore.getState();
      state.setView('settings'); state.setView('workspace');
    });
    await expect(f.panel).toHaveCount(0);
    await f.atTop();
    await f.row(0).getByRole('button', { name: 'Pin message' }).click();
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await expect(f.panel).toHaveCount(0);
    await f.row(0).getByRole('button', { name: 'Pin message' }).click();
    await page.evaluate(async A => {
      const module = '/src/store/useTranscriptStore.ts', { useTranscriptStore } = await import(module);
      const state = useTranscriptStore.getState(), records = state.messagesBySession[A];
      useTranscriptStore.setState({ messagesBySession: { ...state.messagesBySession, [A]: records.slice(1) } });
      useTranscriptStore.setState({ messagesBySession: state.messagesBySession });
    }, A);
    await expect(f.panel).toHaveCount(0);
    await f.atTop();
    await f.row(0).getByRole('button', { name: 'Pin message' }).click();
    await page.reload();
    await expect(f.panel).toHaveCount(0);
    await f.atTop();
    await expect(f.row(0).getByRole('button', { name: 'Pin message' })).toBeVisible();
    f.verifyNetwork();
  });

  test('does not claim a covered row or deliver an old scheduled focus after a real owner ABA', async ({ page, context }) => {
    test.setTimeout(60_000);
    const f = await setup(page, context);
    await f.atTop();
    const first = f.row(0);
    await first.getByRole('button', { name: 'Pin message' }).click();
    await f.panel.getByRole('button', { name: '1 of 8 temporary pins' }).click();
    // The fixture leaves the Jump control uncovered but covers the exact
    // feed, just as an unrelated overlay would. Mounted is not visible.
    await f.actualFeed.evaluate(el => {
      const rect = el.getBoundingClientRect(), cover = document.createElement('div');
      cover.id = 'disposable-test-pin-cover';
      Object.assign(cover.style, { position: 'fixed', zIndex: '2147483647', background: 'black',
        left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
      document.body.appendChild(cover);
    });
    await f.panel.getByRole('button', { name: 'Jump to pinned message 1' }).click();
    await expect(f.panel.getByRole('status')).toHaveText('Could not focus the pinned message. Try Jump again.');
    await expect(first).not.toBeFocused();
    await page.evaluate(() => document.getElementById('disposable-test-pin-cover')?.remove());
    await f.atTail();
    // Hold the actual controller's named animation-frame callback after
    // the pending status is rendered. The successful fixture above runs
    // the same code without interception. Here deliberately deliver even
    // a canceled callback, to exercise the stale receipt check.
    await page.evaluate(() => {
      const state = { held: [] as Array<{ id: number; callback: FrameRequestCallback; cancelled: boolean }>,
        request: window.requestAnimationFrame.bind(window), cancel: window.cancelAnimationFrame.bind(window) };
      (window as any).__pinHeldFrame = state;
      let nextId = 1_500_000_000;
      window.requestAnimationFrame = (callback: FrameRequestCallback) => {
        const status = document.querySelector('[aria-label="Temporary pinned messages"] [role="status"]');
        if (callback.name === 'run' && status?.textContent === 'Finding the pinned message…') {
          const id = nextId++; state.held.push({ id, callback, cancelled: false }); return id;
        }
        return state.request(callback);
      };
      window.cancelAnimationFrame = id => {
        const held = state.held.find(entry => entry.id === id);
        if (held) held.cancelled = true; else state.cancel(id);
      };
    });
    await f.panel.getByRole('button', { name: 'Jump to pinned message 1' }).click();
    await expect(f.panel.getByRole('status')).toHaveText('Finding the pinned message…');
    expect(await page.evaluate(() => (window as any).__pinHeldFrame.held.length)).toBe(1);
    await page.evaluate(async ({ A, B }) => {
      const module = '/src/store/useAgentStore.ts', { useAgentStore } = await import(module);
      const state = useAgentStore.getState(); state.setCurrentSession(B); state.setCurrentSession(A);
    }, { A, B });
    await expect(f.panel).toHaveCount(0);
    const before = await f.actualFeed.evaluate(el => el.scrollTop);
    const held = await page.evaluate(() => {
      const state = (window as any).__pinHeldFrame;
      const cancelled = state.held.every((entry: { cancelled: boolean }) => entry.cancelled);
      window.requestAnimationFrame = state.request; window.cancelAnimationFrame = state.cancel;
      const callbacks = state.held.splice(0);
      for (const entry of callbacks) entry.callback(performance.now());
      delete (window as any).__pinHeldFrame;
      return { count: callbacks.length, cancelled };
    });
    expect(held).toEqual({ count: 1, cancelled: true });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(f.panel).toHaveCount(0);
    await expect(first).toHaveCount(0);
    expect(await f.actualFeed.evaluate(el => el.scrollTop)).toBe(before);
    f.verifyNetwork();
  });
});
