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
        const stages = document.querySelectorAll('.workspace-stage');
        const stage = stages.length === 1 ? stages[0] : null;
        const mounted = Array.from(el.querySelectorAll<HTMLDivElement>(':scope > div > div[data-index][data-message-id]'));
        const feeds = stage && new Set<Element | null | undefined>(Array.from(stage.querySelectorAll('div[data-index][data-message-id]'),
          row => row.parentElement?.parentElement));
        if (!el.isConnected || !stage || !stage.isConnected || !stage.contains(el) || !feeds || feeds.size !== 1 || !feeds.has(el) ||
            state?.currentSessionId !== owner || !Array.isArray(state.sessions) ||
            state.sessions.filter((session: { id: string }) => session.id === owner).length !== 1 || !mounted.length)
          throw Error('Exact fixture conversation owner or feed changed.');
        const r = el.getBoundingClientRect();
        let l = Math.max(0, r.left + el.clientLeft), t = Math.max(0, r.top + el.clientTop),
          rr = Math.min(innerWidth, r.left + el.clientLeft + el.clientWidth),
          bb = Math.min(innerHeight, r.top + el.clientTop + el.clientHeight);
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
        const max = el.scrollHeight - el.clientHeight, top = el.scrollTop, viewport = bb - t;
        const bounded = (n: number) => Number.isFinite(n) && Math.abs(n) <= 100000;
        if (rr - l < 24 || viewport < 24 || ![l, t, rr, bb, max, top, el.clientWidth, el.clientHeight].every(bounded) ||
            max <= 100 || top < 0 || top > max + 2)
          throw Error('Exact fixture conversation feed is not exposed for reader movement.');
        let point: { x: number; y: number } | undefined;
        const xs = [rr - Math.min(24, (rr - l) / 4), (l + rr) / 2, l + Math.min(24, (rr - l) / 4)];
        const ys = [(t + bb) / 2, t + viewport / 4, bb - viewport / 4];
        for (const y of ys) {
          for (const x of xs) {
            const hit = document.elementFromPoint(x, y);
            if (!hit || !el.contains(hit)) continue;
            let surface = true;
            for (let node: Element | null = hit; node && node !== el; node = node.parentElement) {
              if (/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) {
                surface = false; break;
              }
            }
            if (surface) { point = { x, y }; break; }
          }
          if (point) break;
        }
        if (!point) throw Error('No exposed exact conversation reader surface.');
        // A fresh keyed feed may still have initial tail RAF and virtual
        // measurement pending although overflow is already present. Compare
        // actual measured ranges and geometry, never hidden text or estimates
        // accepted as proof of a reader movement.
        const rowGeometry = mounted.map(row => {
          const index = Number(row.dataset.index), bounds = row.getBoundingClientRect();
          return [index, bounds.top, bounds.bottom, bounds.left, bounds.right];
        });
        const indexes = rowGeometry.map(row => row[0]);
        if (mounted.length > 48 || new Set(indexes).size !== indexes.length ||
            indexes.some(i => !Number.isInteger(i) || i < 0 || i > 47) ||
            rowGeometry.some(row => !row.every(bounded)))
          throw Error('Exact fixture conversation virtual geometry is unavailable.');
        const virtual = mounted[0].parentElement;
        if (!virtual || virtual.parentElement !== el || mounted.some(row => row.parentElement !== virtual))
          throw Error('Exact fixture conversation virtual container changed.');
        const virtualHeight = virtual.getBoundingClientRect().height;
        if (!bounded(virtualHeight)) throw Error('Exact fixture conversation virtual height is unavailable.');
        const first = Math.min(...indexes), last = Math.max(...indexes);
        const geometry = JSON.stringify([l, t, rr, bb, max, top, el.clientWidth, el.clientHeight, virtualHeight, ...rowGeometry]);
        return { ...point, max, top, distance: max - top, viewport, width: rr - l,
          clientHeight: el.clientHeight, clientWidth: el.clientWidth, virtualHeight, first, last, count: mounted.length, geometry };
      }, A);
      type EdgeSample = Awaited<ReturnType<typeof sample>>;
      const remaining = (sample: { top: number; distance: number }) => edge === 'top' ? sample.top : sample.distance;
      const direction = edge === 'top' ? -1 : 1;
      const diagnostic = (phase: 'unstable-before-pointer' | 'unstable-after-pointer' | 'pointer-rebind' | 'wheel-direction' | 'unstable-after-wheel' | 'final-edge',
          prior: EdgeSample | undefined, current: EdgeSample | undefined) => {
        const safe = (s: EdgeSample | undefined) => s ? ({
          top: s.top, max: s.max, distance: s.distance, viewport: s.viewport, width: s.width,
          clientHeight: s.clientHeight, clientWidth: s.clientWidth, virtualHeight: s.virtualHeight,
          first: s.first, last: s.last, count: s.count,
        }) : null;
        console.info('PIN_READER_EDGE_GEOMETRY ' + JSON.stringify({ phase, edge, direction, prior: safe(prior), current: safe(current) }));
      };
      const frame = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      const sameGeometry = (a: EdgeSample, b: EdgeSample) => a.geometry === b.geometry && a.x === b.x && a.y === b.y;
      const stableSample = async (phase: 'unstable-before-pointer' | 'unstable-after-pointer' | 'unstable-after-wheel' | 'final-edge') => {
        const receipt: { before?: EdgeSample; after?: EdgeSample } = {};
        try {
          await expect.poll(async () => {
            await frame();
            const before = await sample(); receipt.before = before;
            await frame();
            const middle = await sample();
            await frame();
            const after = await sample(); receipt.after = after;
            return sameGeometry(before, middle) && sameGeometry(middle, after);
          }).toBe(true);
        } catch (error) {
          diagnostic(phase, receipt.before, receipt.after); throw error;
        }
        if (!receipt.after) throw Error('Exact fixture conversation did not settle.');
        return receipt.after;
      };
      let current = await stableSample('unstable-before-pointer');
      for (let movement = 0; movement < 16 && remaining(current) > 2; movement++) {
        // Mouse movement can also change hit geometry through hover. Bind the
        // current real nonnested reader point again before any actual wheel.
        let target = current, prior: EdgeSample | undefined;
        for (let reposition = 0; reposition < 3; reposition++) {
          await page.mouse.move(target.x, target.y);
          const rebound = await stableSample('unstable-after-pointer');
          if (rebound.x === target.x && rebound.y === target.y) { prior = rebound; break; }
          target = rebound;
        }
        if (!prior) {
          diagnostic('pointer-rebind', current, target);
          throw Error('Exact fixture conversation reader point changed.');
        }
        const baseline = prior;
        current = baseline;
        // Initial natural follow may have reached the exact tail while the
        // new feed settled. No wheel is needed if that actual edge is reached.
        if (remaining(baseline) <= 2) break;
        const amount = Math.max(120, Math.min(1600, Math.ceil(remaining(baseline)) + 24));
        await page.mouse.wheel(0, direction * amount);
        let observed: EdgeSample | undefined;
        try {
          await expect.poll(async () => {
            observed = await sample();
            return direction * (observed.top - baseline.top);
          }).toBeGreaterThan(0);
        } catch (error) {
          diagnostic('wheel-direction', baseline, observed); throw error;
        }
        current = await stableSample('unstable-after-wheel');
      }
      let final: EdgeSample | undefined;
      try {
        expect(remaining(current)).toBeLessThanOrEqual(2);
        await settled();
        final = await stableSample('final-edge');
        expect(remaining(final)).toBeLessThanOrEqual(2);
      } catch (error) {
        diagnostic('final-edge', current, final); throw error;
      }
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
    // Read the same eight ineligible tail records from the verified bottom
    // toward earlier rows. A mounted row's actual clipped edge and available
    // fit determine the next small step, including a minimal correction in
    // the other direction only when measured reflow requires it;
    // never jump past it, scroll by evaluator, or infer absence offscreen.
    const exposeTailRecord = async (index: number) => {
      const feed = await actualFeed.elementHandle();
      if (!feed) throw Error('Expected the exact fixture conversation feed.');
      const sample = () => feed.evaluate((el, { owner, wanted }) => {
        const state = JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state;
        if (!el.isConnected || state?.currentSessionId !== owner ||
            state.sessions.filter((session: { id: string }) => session.id === owner).length !== 1)
          throw Error('Exact fixture conversation owner or feed changed.');
        const box = el.getBoundingClientRect();
        let l = Math.max(0, box.left + el.clientLeft), t = Math.max(0, box.top + el.clientTop),
          rr = Math.min(innerWidth, box.left + el.clientLeft + el.clientWidth),
          bb = Math.min(innerHeight, box.top + el.clientTop + el.clientHeight);
        for (let node: Element | null = el; node; node = node.parentElement) {
          const css = getComputedStyle(node);
          if (node.hasAttribute('hidden') || node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true' ||
              css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) <= 0)
            throw Error('Exact fixture conversation feed is not visible.');
          if (node === el) continue;
          const bounds = node.getBoundingClientRect(), x = bounds.left + node.clientLeft, y = bounds.top + node.clientTop;
          if (/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowX)) { l = Math.max(l, x); rr = Math.min(rr, x + node.clientWidth); }
          if (/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowY)) { t = Math.max(t, y); bb = Math.min(bb, y + node.clientHeight); }
        }
        const viewport = bb - t, offset = el.scrollTop;
        if (rr - l < 24 || viewport < 24 || ![l, t, rr, bb, offset].every(Number.isFinite))
          throw Error('Exact fixture conversation feed has no usable visible area.');
        let point: { x: number; y: number } | undefined;
        const xs = [rr - Math.min(24, (rr - l) / 4), (l + rr) / 2, l + Math.min(24, (rr - l) / 4)];
        const ys = [(t + bb) / 2, t + viewport / 4, bb - viewport / 4];
        for (const y of ys) {
          for (const x of xs) {
            const hit = document.elementFromPoint(x, y);
            if (!hit || !el.contains(hit)) continue;
            let surface = true;
            for (let node: Element | null = hit; node && node !== el; node = node.parentElement) {
              if (/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) {
                surface = false; break;
              }
            }
            if (surface) { point = { x, y }; break; }
          }
          if (point) break;
        }
        if (!point) throw Error('No exposed exact conversation reader surface.');
        const readerPoint = point;
        const mounted = Array.from(el.querySelectorAll<HTMLDivElement>(':scope > div > div[data-index][data-message-id]'));
        const indexes = mounted.map(row => Number(row.dataset.index));
        if (!indexes.length || indexes.some(i => !Number.isInteger(i))) throw Error('Conversation virtual range is unavailable.');
        const first = Math.min(...indexes), last = Math.max(...indexes);
        const matches = mounted.filter(row => row.dataset.messageId === 'pin-row-' + wanted);
        if (matches.length > 1) throw Error('Duplicate exact conversation row.');
        const target = matches[0], step = Math.max(1, Math.min(600, Math.floor(viewport / 2)));
        let rowHeight: number | null = null, overTop: number | null = null, overBottom: number | null = null;
        const observed = (status: 'exposed' | 'wheel-up' | 'wheel-down' | 'row-too-large' | 'absent-range' | 'covered', amount = 0) =>
          ({ status, exposed: status === 'exposed', direction: status === 'wheel-up' ? -1 : status === 'wheel-down' ? 1 : 0,
            amount, ...readerPoint, offset, wanted, first, last, viewport, rowHeight, overTop, overBottom });
        if (!target) return wanted < first ? observed('wheel-up', step) : observed('absent-range');
        if (Number(target.dataset.index) !== wanted) throw Error('Exact conversation index changed.');
        const row = target.getBoundingClientRect();
        rowHeight = row.height; overTop = t - row.top; overBottom = row.bottom - bb;
        if (![row.left, row.right, row.top, row.bottom, rowHeight].every(Number.isFinite) || rowHeight <= 0)
          throw Error('Exact conversation row geometry is unavailable.');
        const rowTop = Math.max(t, row.top), rowBottom = Math.min(bb, row.bottom);
        // Keep the existing one-CSS-pixel rounding allowance, the whole
        // row and its actual exposed intersection. No visibility relaxation.
        if (row.left >= l - 1 && row.right <= rr + 1 && row.top >= t - 1 && row.bottom <= bb + 1 && rowBottom - rowTop >= 24) {
          const left = Math.max(l, row.left), right = Math.min(rr, row.right);
          const rowHit = document.elementFromPoint((left + right) / 2, (rowTop + rowBottom) / 2);
          return right > left && !!rowHit && target.contains(rowHit) ? observed('exposed') : observed('covered');
        }
        if (rowHeight > viewport + 2 || (overTop > 1 && overBottom > 1)) return observed('row-too-large');
        if (row.left < l - 1 || row.right > rr + 1 || (overTop <= 1 && overBottom <= 1)) return observed('covered');
        // A wheel delta d shifts the row vertically by -d. The actual
        // fit interval is [overBottom - 1, row.top - t + 1] using only
        // the existing rounding allowance. Traverse earlier by default;
        // measured reflow may require a minimal correction toward the tail.
        // Never advance past the opposite fit edge or use a big minimum.
        const upward = overTop > 1;
        const minimum = Math.max(1, Math.ceil((upward ? overTop : overBottom) - 1));
        const maximum = Math.floor((upward ? bb - row.bottom : row.top - t) + 1);
        if (minimum > maximum) return observed('row-too-large');
        const amount = Math.min(step, minimum);
        return observed(upward ? 'wheel-up' : 'wheel-down', amount);
      }, { owner: A, wanted: index });
      let current = await sample();
      for (let movement = 0; movement < 16 && !current.exposed; movement++) {
        expect(current).toMatchObject({ status: expect.stringMatching(/^wheel-(up|down)$/) });
        expect(current.amount).toBeGreaterThan(0);
        expect(current.direction).toBe(current.status === 'wheel-up' ? -1 : 1);
        await page.mouse.move(current.x, current.y);
        await page.mouse.wheel(0, current.direction * current.amount);
        const prior = current;
        await expect.poll(async () => prior.direction * ((await sample()).offset - prior.offset)).toBeGreaterThan(0);
        await settled();
        current = await sample();
      }
      // Failure leaves only bounded synthetic geometry/category evidence,
      // never the row text, and never claims an offscreen absence.
      expect(current).toMatchObject({ status: 'exposed', exposed: true });
      const exact = row(index);
      await expect(exact).toHaveCount(1);
      await expect(exact).toBeInViewport();
      await expect(exact.getByText(label(index), { exact: true })).toBeInViewport();
      expect(await sample()).toMatchObject({ status: 'exposed', exposed: true });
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
    for (let i = 47; i >= 40; i--) {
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

test('one accepted Use only this message choice survives a cancelled queue retry and reload, not another draft or ordinary Send',async({page})=>{
  test.setTimeout(60000);
  await page.setViewportSize({width:1720,height:1100});
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const provider='http://127.0.0.1:11983',model='isolated-history-fixture',A='history-choice-a',B='history-choice-b';
  const prior='Synthetic apricot sentinel from earlier A chat.',priorAnswer='Remembered apricot sentinel.';
  const unrelated='Synthetic unrelated B sentinel.',isolated='/panel /text Compare two synthetic garden options.',
    ordinary='/text Give a short ordinary continuation.',phrase='copper hummingbird sings',
    tool='Use Utility.wordCount to count words in this text: '+phrase;
  const calls:Array<{role:string;content:string}[]>=[];
  const unexpected:string[]=[];
  let tagRequests=0;
  await page.addInitScript(({provider,model,A,B,prior,priorAnswer,unrelated})=>{
    if(sessionStorage.getItem('isolated-history-fixture'))return;
    sessionStorage.setItem('isolated-history-fixture','1');
    const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({state,version:0}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model,baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}});
    save('manus-agent-store',{currentSessionId:A,sessions:[
      {id:A,title:'History choice A',status:'idle',timestamp:2},
      {id:B,title:'History choice B',status:'idle',timestamp:1},
    ]});
    const scope=JSON.stringify(['manus-recipient-v2','ollama',model,provider,'']);
    const pair=(owner:string,user:string,answer:string)=>[
      {id:owner+'-user',role:'user',source:'composer',content:user,taskId:owner+'-prior',timestamp:1},
      {id:owner+'-assistant',role:'assistant',source:'agent',content:answer,taskId:owner+'-prior',conversationScope:scope,timestamp:2},
    ];
    save('manus-transcript-store',{messagesBySession:{[A]:pair(A,prior,priorAnswer),[B]:pair(B,unrelated,unrelated)},eventsBySession:{},summariesBySession:{}});
    save('manus-task-queue-store',{runnerEnabled:false,tasks:[]});
  },{provider,model,A,B,prior,priorAnswer,unrelated});
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin&&['GET','HEAD'].includes(req.method())&&u.pathname!=='/api'&&!u.pathname.startsWith('/api/'))return route.continue();
    if(u.origin!==provider||!['/api/tags','/api/chat'].includes(u.pathname)){
      unexpected.push(req.method()+' '+u.origin+u.pathname);return route.abort();
    }
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags'){
      ++tagRequests;return route.fulfill({headers,json:{models:[{name:model}]}});
    }
    if(req.method()!=='POST'||u.pathname!=='/api/chat'||calls.length>=7){unexpected.push('Unexpected model request');return route.abort();}
    const body=req.postDataJSON() as {model:string;messages:Array<{role:string;content:string}>};
    expect(body.model).toBe(model);
    const messages=body.messages,system=messages[0].content,last=messages.at(-1)?.content||'';
    let response:string;
    switch(calls.length){
      case 0:
        expect(system).toContain('Answer the user directly in plain text.');
        expect(last).toBe('Compare two synthetic garden options.');response='Two garden options.';break;
      case 1:
        expect(system).toContain('You are a text-only reviewer. Check the draft');
        response='First fixture review.';break;
      case 2:
        expect(system).toContain('You are a text-only reviewer. Consider another approach');
        response='Second fixture review.';break;
      case 3:
        expect(system).toContain('Give only the final answer to the user objective');
        response='Garden comparison verified.';break;
      case 4:
        expect(last).toBe('Give a short ordinary continuation.');
        response='Ordinary continuation verified.';break;
      case 5:
        expect(last).toContain(tool);
        response='Action: Utility.wordCount\nAction Input: '+JSON.stringify({text:phrase});break;
      default:
        expect(last).toMatch(/\nObservation: 3$/);response='3';
    }
    calls.push(messages);
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:response}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  const composer=page.getByPlaceholder('Describe your next objective...');
  const choice=page.getByRole('button',{name:'Use only this message',exact:true});
  const queue=page.getByRole('region',{name:'Run details'}).locator('section').filter({has:page.getByRole('heading',{name:'Task Queue',exact:true})});
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state as {runnerEnabled:boolean;tasks:Array<{id:string;sessionId:string;status:string;historyIsolated?:true;attempts:number;payload:string}>});
  const owner=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state.currentSessionId);
  const row=(id:string)=>queue.locator('[data-task-queue-id="'+id+'"]');
  const select=async(id:string)=>{
    await page.locator('[data-session-id="'+id+'"]').click();await expect.poll(owner).toBe(id);
  };
  const submit=async(text:string)=>{await composer.fill(text);await composer.press('Enter');};
  await expect(choice).toHaveAttribute('aria-pressed','false');
  await expect(queue.getByRole('button',{name:'Auto-run Off',exact:true})).toBeVisible();
  // The mode is an actual user gesture, scoped to one open draft and view.
  await choice.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(choice).toHaveAttribute('aria-pressed','false');
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed','true');
  await select(B);await expect(choice).toHaveAttribute('aria-pressed','false');
  await select(A);await expect(choice).toHaveAttribute('aria-pressed','false');
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed','true');
  // Actual same-id view ABA must also retire an unsent choice.
  await page.evaluate(async()=>{
    const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
    const original=useAgentStore.getState().view;
    useAgentStore.setState({view:'settings'});useAgentStore.setState({view:original});
  });
  await expect(choice).toHaveAttribute('aria-pressed','false');
  await choice.click();await expect(choice).toHaveAttribute('aria-pressed','true');
  await expect(page.getByText(/Earlier chat will not be sent with this task or its retries/)).toBeVisible();
  // A raw presentation mismatch must not turn the request into an
  // ordinary history-replaying task. Refusal preserves the actual draft.
  await composer.fill(isolated);
  await choice.evaluate(el=>el.setAttribute('aria-pressed','false'));
  await composer.press('Enter');
  await expect(composer).toHaveValue(isolated);expect((await saved()).tasks).toEqual([]);
  expect(calls).toHaveLength(0);expect(tagRequests).toBe(0);
  await choice.evaluate(el=>el.setAttribute('aria-pressed','true'));
  await submit(isolated);await expect(composer).toHaveValue('');
  await expect(choice).toHaveAttribute('aria-pressed','false');
  const isolatedId=(await saved()).tasks[0].id;
  expect((await saved()).tasks[0]).toMatchObject({sessionId:A,status:'queued',historyIsolated:true,attempts:0});
  await expect(row(isolatedId).getByText('Earlier chat off for this task and its retries',{exact:true})).toBeVisible();
  await submit(ordinary);await expect(composer).toHaveValue('');
  const ordinaryId=(await saved()).tasks[0].id;
  expect(ordinaryId).not.toBe(isolatedId);
  expect((await saved()).tasks[0].historyIsolated).toBeUndefined();
  expect(calls).toHaveLength(0);expect(tagRequests).toBe(0);
  await row(isolatedId).getByTitle('Cancel task').click();
  await expect.poll(async()=>(await saved()).tasks.find(t=>t.id===isolatedId)?.status).toBe('cancelled');
  await page.reload();
  await expect(choice).toHaveAttribute('aria-pressed','false');
  const cancelled=(await saved()).tasks.find(t=>t.id===isolatedId)!;
  expect(cancelled).toMatchObject({status:'cancelled',historyIsolated:true,attempts:0});
  await row(isolatedId).getByRole('button',{name:'Queue rerun',exact:true}).click();
  await expect.poll(async()=>(await saved()).tasks.find(t=>t.id===isolatedId)?.status).toBe('queued');
  expect((await saved()).tasks.find(t=>t.id===isolatedId)!.historyIsolated).toBe(true);
  expect(calls).toHaveLength(0);expect(tagRequests).toBe(0);
  await queue.getByRole('button',{name:'Auto-run Off',exact:true}).click();
  await expect.poll(async()=>(await saved()).tasks.map(t=>[t.id,t.status,t.attempts])).toEqual([
    [ordinaryId,'completed',1],[isolatedId,'completed',1],
  ]);
  expect(calls).toHaveLength(5);
  for(const request of calls.slice(0,4)){
    expect(JSON.stringify(request)).not.toContain(prior);
    expect(JSON.stringify(request)).not.toContain(priorAnswer);
    expect(JSON.stringify(request)).not.toContain(unrelated);
  }
  expect(calls[0].map(m=>m.role)).toEqual(['system','user']);
  expect(calls[4]).toContainEqual({role:'user',content:prior});
  expect(calls[4]).toContainEqual({role:'assistant',content:priorAnswer});
  expect(calls[4]).toContainEqual({role:'assistant',content:'Garden comparison verified.'});
  expect(JSON.stringify(calls[4])).not.toContain(unrelated);
  const notices=()=>page.evaluate(id=>JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state.eventsBySession[id]
    .filter((e:{label:string})=>e.label==='History context').map((e:{detail:string})=>e.detail),A);
  expect(await notices()).toEqual(['Earlier chat was excluded for this task and its retries. Later ordinary tasks may still use eligible conversation history.']);

  // The other normal agent path uses its genuine one-time approval, but
  // neither the proposal nor the approved observation can see prior chat.
  await choice.click();await expect(choice).toHaveAttribute('aria-pressed','true');
  await submit(tool);await expect(choice).toHaveAttribute('aria-pressed','false');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog).toBeVisible();
  expect(calls).toHaveLength(6);
  expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual({text:phrase});
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect.poll(async()=>(await saved()).tasks[0].status).toBe('completed');
  expect(calls).toHaveLength(7);
  for(const request of calls.slice(5)){
    for(const marker of [prior,priorAnswer,unrelated,'Garden comparison verified.','Ordinary continuation verified.'])
      expect(JSON.stringify(request)).not.toContain(marker);
  }
  expect((await saved()).tasks[0]).toMatchObject({sessionId:A,status:'completed',historyIsolated:true,attempts:1});

  // A recovered queue may contain an ambiguous saved owner. Use a bounded
  // synthetic record and duplicated owner to exercise real dispatch refusal;
  // this is not another user Send, provider request or tool action.
  const tagsBeforeDuplicate=tagRequests;
  await page.evaluate(async owner=>{
    const agentPath='/src/store/useAgentStore.ts',queuePath='/src/store/useTaskQueueStore.ts';
    const {useAgentStore}=await import(agentPath),{useTaskQueueStore}=await import(queuePath);
    const state=useAgentStore.getState(),session=state.sessions.find((s:{id:string})=>s.id===owner);
    if(!session)throw Error('Missing synthetic owner');
    useAgentStore.setState({sessions:[...state.sessions,{...session}]});
    useTaskQueueStore.getState().enqueueTask({id:'history-duplicate-owner',sessionId:owner,
      title:'Synthetic ambiguous queue owner',payload:'Synthetic ambiguous objective',historyIsolated:true});
  },A);
  await expect.poll(async()=>(await saved()).tasks.find(t=>t.id==='history-duplicate-owner')?.status).toBe('failed');
  expect((await saved()).tasks.find(t=>t.id==='history-duplicate-owner')).toMatchObject({historyIsolated:true,attempts:0});
  expect(calls).toHaveLength(7);expect(tagRequests).toBe(tagsBeforeDuplicate);
  expect(unexpected).toEqual([]);
});
