import { test, expect, type Page, type ElementHandle } from '@playwright/test';

// Resume following the exact current fixture conversation with actual
// trusted wheel movement. Do not make a passive evaluator offset represent
// an intentional return to the tail, and do not address a nested scroller.
async function wheelReaderToTail(page: Page, feed: ElementHandle<HTMLElement | SVGElement>, owner: string) {
  await expect.poll(() => feed.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
  const sample = () => feed.evaluate((el, owner) => {
    const state = JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state;
    if (!el.isConnected || state?.currentSessionId !== owner ||
        state.sessions.filter((session: { id: string }) => session.id === owner).length !== 1 ||
        !el.querySelector(':scope > div > div[data-index][data-message-id]'))
      throw Error('Exact fixture transcript owner or feed changed.');
    const r = el.getBoundingClientRect();
    let left = Math.max(0, r.left), top = Math.max(0, r.top),
      right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
    for (let node: Element | null = el; node; node = node.parentElement) {
      const css = getComputedStyle(node);
      if (node.hasAttribute('hidden') || node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true' ||
          css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) <= 0)
        throw Error('Fixture transcript feed is not visible.');
      if (node === el) continue;
      const box = node.getBoundingClientRect(), x = box.left + node.clientLeft, y = box.top + node.clientTop;
      if (/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowX)) { left = Math.max(left, x); right = Math.min(right, x + node.clientWidth); }
      if (/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowY)) { top = Math.max(top, y); bottom = Math.min(bottom, y + node.clientHeight); }
    }
    const max = el.scrollHeight - el.clientHeight, offset = el.scrollTop;
    if (right - left < 24 || bottom - top < 24 ||
        ![left, top, right, bottom, max, offset].every(Number.isFinite) || max <= 100 || offset < 0 || offset > max + 2)
      throw Error('Exact fixture transcript feed cannot be scrolled.');
    // Prefer the own feed's gutter; a nested code/table/text control with
    // its own vertical scroll cannot stand in for the conversation surface.
    const xs = [right - Math.min(24, (right - left) / 4), (left + right) / 2, left + Math.min(24, (right - left) / 4)];
    const ys = [(top + bottom) / 2, top + (bottom - top) / 4, bottom - (bottom - top) / 4];
    for (const y of ys) for (const x of xs) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !el.contains(hit)) continue;
      let surface = true;
      for (let node: Element | null = hit; node && node !== el; node = node.parentElement) {
        if (/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) {
          surface = false; break;
        }
      }
      if (surface) return { x, y, offset, distance: max - offset };
    }
    throw Error('No exposed fixture transcript reader surface.');
  }, owner);
  let current = await sample();
  for (let movement = 0; movement < 16 && current.distance > 2; movement++) {
    const prior = current;
    const amount = Math.max(120, Math.min(1600, Math.ceil(prior.distance) + 24));
    await page.mouse.move(prior.x, prior.y);
    await page.mouse.wheel(0, amount);
    await expect.poll(async () => (await sample()).offset - prior.offset).toBeGreaterThan(0);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    current = await sample();
  }
  expect(current.distance).toBeLessThanOrEqual(2);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect((await sample()).distance).toBeLessThanOrEqual(2);
}
test('default model response renders literal inert output and only copies on explicit user action',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const output=[
    '[ordinary](https://example.invalid/path?synthetic=1)',
    '[mail](mailto:fixture@example.invalid) [relative](../fixture) [scheme](custom:fixture)',
    '![image](https://example.invalid/never-load.png)',
    '<script>fixture_marker</script><img src="https://example.invalid/raw.png">',
    '| Field | Value |\n| --- | --- |\n| fixture | shown |',
    '~~~js\nconst EXACT_MARKDOWN_FIXTURE = 42;\n~~~',
  ].join('\n\n');
  const external:string[]=[];
  const inference:string[]=[];
  await page.route('**/*',route=>{
    const destination=new URL(route.request().url());
    if(/\/api\/(chat|generate)|\/chat\/completions|messages$|generateContent/.test(destination.pathname)&&route.request().method()==='POST')inference.push(destination.origin);
    if(destination.origin===new URL(url).origin)return route.continue();
    external.push(destination.origin);return route.abort();
  });
  await page.addInitScript(content=>{
    if(sessionStorage.getItem('markdown-policy-fixture'))return;
    sessionStorage.setItem('markdown-policy-fixture','yes');localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',maxTokens:256,temperature:0},fallbackProviderIds:[]},version:0}));
    localStorage.setItem('manus-agent-store',JSON.stringify({state:{sessions:[{id:'markdown_fixture',title:'Synthetic output',status:'completed',timestamp:Date.now()}],currentSessionId:'markdown_fixture'},version:0}));
    localStorage.setItem('manus-transcript-store',JSON.stringify({state:{messagesBySession:{markdown_fixture:[{id:'fixture_output',role:'assistant',content,timestamp:Date.now(),source:'agent'}]},eventsBySession:{},summariesBySession:{}},version:0}));
    // Test the explicit user-click writer path without touching the real OS clipboard.
    (window as any).syntheticClipboardWrites=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{(window as any).syntheticClipboardWrites.push(text);}}});
  },output);
  await page.goto(url);
  const message=page.locator('[data-index]').filter({has:page.getByRole('button',{name:'Copy response text'})});
  await expect(message).toContainText('https://example.invalid/path?synthetic=1');
  await expect(message).toContainText('link blocked');
  await expect(message).toContainText('Image not loaded: image');
  await expect(message).toContainText('https://example.invalid/never-load.png');
  await expect(message).toContainText('const EXACT_MARKDOWN_FIXTURE = 42;');
  await expect(message).toContainText('<script>fixture_marker</script>');
  await expect(message.locator('a[href],img,iframe,script,object,embed,video,audio,source,link')).toHaveCount(0);
  await expect(message.locator('table')).toHaveCount(1);
  expect(external).not.toContain('https://example.invalid');
  expect(await page.evaluate(()=>(window as any).syntheticClipboardWrites)).toEqual([]);
  await message.getByRole('button',{name:'Copy response text'}).click();
  await expect(message.getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(()=>(window as any).syntheticClipboardWrites)).toEqual([output]);
  expect(external).not.toContain('https://example.invalid');
  expect(inference).toEqual([]);
});

// This exercises the actual restored multi-message workspace, not a mocked
// message component or a model request. The long natural-height row exceeds
// the virtualizer's initial 120px estimate.
test('measured transcript rows never overlap and updates respect the reader scroll position', async ({page})=>{
  test.setTimeout(60_000);
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000', origin=new URL(url).origin;
  const A='measured_transcript_a', B='measured_transcript_b';
  const long=(prefix:string,count:number)=>Array.from({length:count},(_,index)=>
    `**${prefix} ${index+1}** A deliberately wrapped paragraph in the saved synthetic transcript, with enough words to occupy the row at a compact viewport.`).join('\n\n');
  const aLong=long('LONG_A_PARAGRAPH',40), bLong=long('LONG_B_PARAGRAPH',30);
  const attempted:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(), target=new URL(request.url());
    if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    attempted.push(request.method()+' '+target.origin);
    return route.abort();
  });
  await page.setViewportSize({width:1440,height:1000});
  await page.addInitScript(({A,B,aLong,bLong})=>{
    localStorage.clear();
    const timestamp=Date.now();
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',maxTokens:256,temperature:0},fallbackProviderIds:[]},version:0}));
    localStorage.setItem('manus-agent-store',JSON.stringify({state:{
      sessions:[{id:A,title:'Measured fixture A',status:'completed',timestamp},
        {id:B,title:'Measured fixture B',status:'completed',timestamp:timestamp+1}],currentSessionId:A},version:0}));
    // Deliberately reuse synthetic record ids across the two sessions. A
    // measurement belongs to the rendered session, never just an index/id.
    const record=(id:string,role:'user'|'assistant',content:string,offset:number)=>({id,role,content,
      timestamp:timestamp+offset,source:role==='user'?'composer':'agent'});
    localStorage.setItem('manus-transcript-store',JSON.stringify({state:{messagesBySession:{
      [A]:[record('row-0','user','FIRST_SHORT_A',1),record('row-1','assistant',aLong,2),record('row-2','user','LAST_SHORT_A',3)],
      [B]:[record('row-0','user','FIRST_SHORT_B',1),record('row-1','assistant','MIDDLE_SHORT_B',2),record('row-2','assistant',bLong,3)]},
      eventsBySession:{},summariesBySession:{}},version:0}));
  },{A,B,aLong,bLong});
  await page.goto(url);
  // Both pre-fix and measured source have the same row hierarchy, so this
  // fixture fails on actual overlapping geometry, not a newly added selector.
  const feedFor=(marker:string)=>page.locator('div[data-index]').filter({hasText:marker}).locator('xpath=../..');
  const feedA=feedFor('FIRST_SHORT_A');
  const geometry=(feed:import('@playwright/test').Locator)=>feed.evaluate(el=>{
    const rows=Array.from(el.querySelectorAll<HTMLElement>(':scope > div > div[data-index]'))
      .map(row=>({index:Number(row.dataset.index),rect:row.getBoundingClientRect()}))
      .sort((a,b)=>a.index-b.index);
    const box=el.getBoundingClientRect();
    const distance=el.scrollHeight-el.scrollTop-el.clientHeight;
    return {count:rows.length,
      // Exact adjacency catches both overlap and unmeasured empty gaps.
      stacked:rows.length>0&&rows.every((row,i)=>i===0||Math.abs(row.rect.top-rows[i-1].rect.bottom)<=2),
      heights:rows.map(row=>row.rect.height), width:el.clientWidth, height:el.clientHeight,
      scrollTop:el.scrollTop, scrollHeight:el.scrollHeight, maxScroll:el.scrollHeight-el.clientHeight, distance,
      atTop:el.scrollTop<=2, atTail:distance<=2,
      farFromTail:distance>100,
      lastInside:rows.length>0&&rows.at(-1)!.rect.bottom<=box.bottom+2&&rows.at(-1)!.rect.bottom>box.top};
  });
  const awaitCommit=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const assertStack=async(feed:import('@playwright/test').Locator,count:number,longIndex:number)=>{
    await expect.poll(async()=>{
      const g=await geometry(feed);
      return {...g,longEnough:(g.heights[longIndex]??0)>240};
    }).toMatchObject({count,stacked:true,longEnough:true});
  };
  const assertTail=async(feed:import('@playwright/test').Locator)=>{
    await expect.poll(()=>geometry(feed)).toMatchObject({atTail:true,lastInside:true});
  };
  const assertReadingTop=async(feed:import('@playwright/test').Locator)=>{
    await expect.poll(()=>geometry(feed)).toMatchObject({atTop:true,farFromTail:true});
  };
  await expect(feedA).toBeVisible();
  await expect(feedA).toContainText('LONG_A_PARAGRAPH 40');
  await expect(feedA).toContainText('LAST_SHORT_A');
  await assertStack(feedA,3,1);
  await assertTail(feedA);

  // A height-only resize need not change any row size. Even without a
  // new message or total-size change, a reader following the tail stays
  // at the actual new viewport bottom.
  const tailBeforeResize=await geometry(feedA);
  await page.setViewportSize({width:1440,height:900});
  await expect.poll(async()=> (await geometry(feedA)).height).toBeLessThan(tailBeforeResize.height);
  expect((await geometry(feedA)).width).toBe(tailBeforeResize.width);
  await assertStack(feedA,3,1);
  await assertTail(feedA);

  // Prove the fixture really overflows before moving to its start; retain
  // numeric geometry in the poll's diagnostics instead of a single boolean.
  expect((await geometry(feedA)).maxScroll).toBeGreaterThan(100);
  const initialTop=await feedA.evaluate(el=>{el.scrollTop=0;return {top:el.scrollTop,max:el.scrollHeight-el.clientHeight};});
  expect(initialTop.top).toBeLessThanOrEqual(2);
  expect(initialTop.max).toBeGreaterThan(100);
  await awaitCommit();
  await assertReadingTop(feedA);

  // Exercise an actual upward scroll and a same-task unrelated store
  // update before the scroll event has necessarily reached React.
  const readerFeed = await feedA.elementHandle();
  if (!readerFeed) throw Error('Expected the current measured fixture feed.');
  await wheelReaderToTail(page, readerFeed, A);
  await awaitCommit();
  await assertTail(feedA);
  const exactFeed=(await feedA.elementHandle())!;
  const immediateTop=await page.evaluate(async({A,element})=>{
    const path='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(path);
    if(!element.isConnected)throw Error('Expected current transcript scroll element');
    element.scrollTop=0;
    useAgentStore.getState().updateSession(A,{title:'Measured fixture A (updated while reading)'});
    return {top:element.scrollTop,max:element.scrollHeight-element.clientHeight};
  },{A,element:exactFeed});
  expect(immediateTop.top).toBeLessThanOrEqual(2);
  expect(immediateTop.max).toBeGreaterThan(100);
  await awaitCommit();
  await assertReadingTop(feedA);

  // Reflow the same rows without pulling the reader back to the latest.
  const readerBeforeResize=await geometry(feedA);
  await page.setViewportSize({width:1440,height:780});
  await expect.poll(async()=> (await geometry(feedA)).height).toBeLessThan(readerBeforeResize.height);
  expect((await geometry(feedA)).width).toBe(readerBeforeResize.width);
  await assertStack(feedA,3,1);
  await assertReadingTop(feedA);
  const originalWidth=(await geometry(feedA)).width;
  await page.setViewportSize({width:1120,height:850});
  await expect.poll(async()=> (await geometry(feedA)).width).not.toBe(originalWidth);
  await assertStack(feedA,3,1);
  await assertReadingTop(feedA);

  // A new transcript result can arrive during reading; only the fixture
  // adds it to the existing store, no actual agent or provider is used.
  const append=async(id:string,content:string)=>{
    await page.evaluate(async({A,id,content})=>{
      const path='/src/store/useTranscriptStore.ts';
      const {useTranscriptStore}=await import(path);
      useTranscriptStore.getState().addMessage(A,{id,role:'assistant',content,source:'agent',timestamp:Date.now()+10_000});
    },{A,id,content});
  };
  await append('row-3','ARRIVED_WHILE_READING');
  await expect(feedA).toContainText('ARRIVED_WHILE_READING');
  await assertStack(feedA,4,1);
  await assertReadingTop(feedA);

  // When the reader explicitly follows the tail, a newly measured long
  // response must keep the actual last line reachable, not the old estimate.
  const followerFeed = await feedA.elementHandle();
  if (!followerFeed) throw Error('Expected the current measured fixture feed.');
  await wheelReaderToTail(page, followerFeed, A);
  await awaitCommit();
  await assertTail(feedA);
  await append('row-4',long('TAIL_A_PARAGRAPH',10));
  await expect(feedA).toContainText('TAIL_A_PARAGRAPH 10');
  await assertStack(feedA,5,4);
  await assertTail(feedA);

  // Same synthetic ids, differently sized messages: changing sessions
  // must discard the previous measurement lifetime and preserve geometry.
  const switchSession=async(id:string)=>{
    await page.evaluate(async owner=>{
      const path='/src/store/useAgentStore.ts';
      const {useAgentStore}=await import(path);
      useAgentStore.getState().setCurrentSession(owner);
    },id);
  };
  await switchSession(B);
  const feedB=feedFor('FIRST_SHORT_B');
  await expect(feedB).toBeVisible();
  await expect(feedB).toContainText('LONG_B_PARAGRAPH 30');
  await assertStack(feedB,3,2);
  await assertTail(feedB);
  await switchSession(A);
  await expect(feedA).toBeVisible();
  await expect(feedA).toContainText('TAIL_A_PARAGRAPH 10');
  await assertStack(feedA,5,4);
  await assertTail(feedA);
  const saved=await page.evaluate(({A,B})=>{
    const bySession=JSON.parse(localStorage.getItem('manus-transcript-store')!).state.messagesBySession;
    return {a:bySession[A][1].content,b:bySession[B][2].content,counts:[bySession[A].length,bySession[B].length]};
  },{A,B});
  expect(saved).toEqual({a:aLong,b:bLong,counts:[5,3]});
  expect(attempted).toEqual([]);
});


// Explicit synthetic browser speech contract. The fixture replaces only
// the browser speech API; it never plays audio or uses an OS/cloud voice.
const readAloudSessionA = 'read-aloud-fixture-a', readAloudSessionB = 'read-aloud-fixture-b';
const readAloudExactText = '  **READ_ALOUD_A** exact answer\n https://fixture.invalid/not-opened  ';
async function openReadAloudFixture(page: import('@playwright/test').Page, options: { empty?: boolean; many?: boolean } = {}) {
  const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(app).origin;
  const blocked: string[] = [];
  let staticRequests = 0;
  await page.context().route('**/*', route => {
    const request = route.request(), target = new URL(request.url()), method = request.method();
    let decoded: string | undefined;
    try { decoded = decodeURIComponent(target.pathname); } catch { /* not static */ }
    if (target.origin === origin && ['GET', 'HEAD'].includes(method) && decoded !== undefined
      && !/[\\%\u0000-\u001f\u007f]/.test(decoded) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(decoded)
      && !/^\/+api(?:\/|$)/i.test(decoded)) {
      staticRequests++;
      return route.continue();
    }
    blocked.push(method + ' ' + target.origin + target.pathname);
    return route.abort();
  });
  await page.addInitScript(({ A, B, exact, empty, many }) => {
    localStorage.clear();
    const timestamp = Date.now();
    localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
      onboarding_complete: true, shownTips: [], fallbackProviderIds: [],
    }}));
    localStorage.setItem('manus-agent-store', JSON.stringify({ version: 0, state: {
      sessions: [{ id: A, title: 'Read aloud A', status: 'completed', timestamp },
        { id: B, title: 'Read aloud B', status: 'completed', timestamp: timestamp + 1 }],
      currentSessionId: A,
    }}));
    const record = (id: string, content: string, offset: number, extra: Record<string, unknown> = {}) => ({
      id, role: 'assistant', source: 'agent', taskId: 'recorded-task-' + id, content, timestamp: timestamp + offset, ...extra,
    });
    const rows = [
      record('answer', exact, 1),
      record('system', 'READ_ALOUD_SYSTEM', 2, { role: 'system' }),
      record('diagnostic', 'READ_ALOUD_DIAGNOSTIC', 3, { source: 'diagnostic' }),
      record('private-file', 'READ_ALOUD_PRIVATE_FILE', 4, { privateFileTask: true }),
      record('private-note', 'READ_ALOUD_PRIVATE_NOTE', 5, { privateNoteTask: true }),
      record('legacy', 'READ_ALOUD_LEGACY', 6, { taskId: undefined }),
      record('long', 'READ_ALOUD_LONG ' + 'X'.repeat(1201), 7),
      record('ssml', 'READ_ALOUD_SSML <speak><audio src="https://fixture.invalid/never-speech"/></speak>', 8),
      record('entity', 'READ_ALOUD_ENTITY &lt;speak&gt;external', 9),
    ];
    if (many) for (let i = 0; i < 60; i++) rows.push(record('filler-' + i, 'READ_ALOUD_FILLER_' + i, i + 10));
    localStorage.setItem('manus-transcript-store', JSON.stringify({ version: 0, state: {
      messagesBySession: { [A]: rows, [B]: [record('answer', 'READ_ALOUD_B different answer', 1)] },
      eventsBySession: {}, summariesBySession: {},
    }}));
    const local = { voiceURI: 'local:fixture', name: 'Local fixture', lang: 'en-US', localService: true, default: false };
    const remote = { voiceURI: 'remote:fixture', name: 'Remote fixture', lang: 'en-US', localService: false, default: true };
    let voices = empty ? [] : [local, remote,
      { ...local, voiceURI: 'dup:fixture', name: 'Duplicate local' },
      { ...remote, voiceURI: 'dup:fixture', name: 'Duplicate remote' },
      { ...local, voiceURI: 'same-label-a', name: 'Ambiguous label' },
      { ...local, voiceURI: 'same-label-b', name: 'Ambiguous label' }];
    let discovers = 0, creates = 0, cancels = 0, speaking = false, pending = false, foreignBusy = false, hidden = false;
    type FakeUtterance = { text: string; lang: string; voice: typeof local | null;
      onstart: (() => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
    const spoken: Array<{ text: string; uri: string | undefined; local: boolean | undefined; lang: string }> = [];
    const callbacks: Array<{ start: () => void; end: () => void; error: () => void }> = [];
    class FixtureUtterance {
      text: string;
      voice: typeof local | null = null;
      lang = '';
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onpause: (() => void) | null = null;
      onresume: (() => void) | null = null;
      constructor(text: string) { this.text = text; creates++; }
    }
    class FixtureEngine extends EventTarget {
      get speaking() { return speaking || foreignBusy; }
      get pending() { return pending; }
      get paused() { return false; }
      getVoices() { discovers++; return voices; }
      speak(u: FakeUtterance) {
        pending = true;
        spoken.push({ text: u.text, uri: u.voice?.voiceURI, local: u.voice?.localService, lang: u.lang });
        // Preserve the exact initially installed callbacks to exercise a
        // delayed browser reply even after the app detaches these handlers.
        const start = u.onstart, end = u.onend, error = u.onerror;
        callbacks.push({ start: () => start?.call(u), end: () => end?.call(u), error: () => error?.call(u) });
      }
      cancel() { cancels++; speaking = false; pending = false; }
    }
    const engine = new FixtureEngine();
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: engine });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: FixtureUtterance });
    // The hidden transition below is deliberately synthetic; it exercises
    // the real app listener without requiring a physical desktop.
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
    (window as any).__readAloudFixture = {
      snapshot: () => ({ discovers, creates, cancels, spoken: [...spoken] }),
      start(index: number) { pending = false; speaking = true; callbacks[index].start(); },
      stale(index: number) { callbacks[index].start(); callbacks[index].end(); callbacks[index].error(); },
      voices(mode: 'remote' | 'local' | 'none', notify: boolean) {
        voices = mode === 'local' ? [local, remote] : mode === 'remote' ? [remote] : [];
        if (notify) engine.dispatchEvent(new Event('voiceschanged'));
      },
      busy(value: boolean) { foreignBusy = value; },
      hide(value: boolean) { hidden = value; document.dispatchEvent(new Event('visibilitychange')); },
    };
  }, { A: readAloudSessionA, B: readAloudSessionB, exact: readAloudExactText, empty: options.empty, many: options.many });
  await page.setViewportSize({ width: 1440, height: options.many ? 1080 : 1400 });
  await page.goto(app);
  const row = (marker: string) => page.locator('div[data-index]').filter({ hasText: marker });
  const answer = row('READ_ALOUD_A'), group = page.getByRole('group', { name: 'Read aloud this answer', exact: true });
  const open = async () => {
    await answer.getByRole('button', { name: 'Read aloud response', exact: true }).click();
    await expect(group).toBeVisible();
  };
  const select = group.getByRole('combobox', { name: 'Local voice for this response', exact: true });
  const play = group.getByRole('button', { name: 'Play this answer', exact: true });
  const choose = async () => {
    await select.focus();
    await select.press('Home');
    await select.press('End');
    await expect(select).toHaveValue('local:fixture');
    await expect(play).toBeEnabled();
  };
  const snapshot = () => page.evaluate(() => (window as any).__readAloudFixture.snapshot() as {
    discovers: number; creates: number; cancels: number; spoken: Array<{ text: string; uri: string; local: boolean; lang: string }>;
  });
  const start = (i: number) => page.evaluate(index => (window as any).__readAloudFixture.start(index), i);
  const stale = (i: number) => page.evaluate(index => (window as any).__readAloudFixture.stale(index), i);
  return { row, answer, group, open, select, play, choose, snapshot, start, stale, blocked, staticCount: () => staticRequests };
}

test.describe('current-assistant browser-reported local read aloud (synthetic API)', () => {
  test.use({ serviceWorkers: 'block' });

  test('exact answer and explicitly chosen unique local voice require a trusted Play click; no history or network change', async ({ page }) => {
    const f = await openReadAloudFixture(page);
    await expect(f.answer).toBeVisible();
    for (const marker of ['READ_ALOUD_SYSTEM', 'READ_ALOUD_DIAGNOSTIC', 'READ_ALOUD_PRIVATE_FILE', 'READ_ALOUD_PRIVATE_NOTE', 'READ_ALOUD_LEGACY']) {
      await expect(f.row(marker)).toBeAttached();
      await expect(f.row(marker).getByRole('button', { name: 'Read aloud response', exact: true })).toHaveCount(0);
    }
    for (const marker of ['READ_ALOUD_LONG', 'READ_ALOUD_SSML', 'READ_ALOUD_ENTITY'])
      await expect(f.row(marker).getByRole('button', { name: 'Read aloud response', exact: true })).toBeDisabled();
    const before = await page.evaluate(() => localStorage.getItem('manus-transcript-store'));
    expect(await f.snapshot()).toEqual({ discovers: 0, creates: 0, cancels: 0, spoken: [] });
    await f.answer.getByRole('button', { name: 'Read aloud response', exact: true }).evaluate((el: HTMLButtonElement) => el.click());
    await expect(f.group).toHaveCount(0);
    expect((await f.snapshot()).discovers).toBe(0);
    await f.open();
    await expect(f.group).toContainText('does not verify whether the operating system speech service stays offline');
    expect(await f.group.getByLabel('Exact read aloud answer', { exact: true }).textContent()).toBe(readAloudExactText);
    await expect(f.select.getByRole('option')).toHaveText(['Choose a local voice', 'Local fixture (en-US)']);
    await expect(f.play).toBeDisabled();
    // selectOption dispatches a synthetic change; it is not an explicit
    // trusted voice selection. The keyboard path below is the real one.
    await f.select.selectOption('local:fixture');
    await expect(f.play).toBeDisabled();
    expect((await f.snapshot()).creates).toBe(0);
    await f.choose();
    expect((await f.snapshot()).spoken).toEqual([]);
    await f.play.evaluate((el: HTMLButtonElement) => el.click());
    expect((await f.snapshot()).creates).toBe(0);
    await f.play.click();
    expect(await f.snapshot()).toMatchObject({ creates: 1, spoken: [
      { text: readAloudExactText, uri: 'local:fixture', local: true, lang: 'en-US' },
    ] });
    await f.start(0);
    await expect(f.group.getByRole('status')).toContainText('Browser reported that the selected local voice started');
    await f.group.getByRole('button', { name: 'Stop read aloud', exact: true }).click();
    expect((await f.snapshot()).cancels).toBe(1);
    await f.stale(0);
    await expect(f.group.getByRole('status')).toContainText('Stop requested');
    await f.group.getByRole('button', { name: 'Close read aloud', exact: true }).click();
    await expect(f.group).toHaveCount(0);
    expect((await f.snapshot()).spoken).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem('manus-transcript-store'))).toBe(before);
    expect(f.staticCount()).toBeGreaterThan(0);
    expect(f.blocked).toEqual([]);
  });

  test('stale local voice and foreign speech refuse Play; owner ABA and equal-record replacement stop only owned speech', async ({ page }) => {
    test.setTimeout(90_000);
    const f = await openReadAloudFixture(page);
    await f.open(); await f.choose();
    await page.evaluate(() => (window as any).__readAloudFixture.voices('remote', false));
    await f.play.click();
    await expect(f.play).toBeDisabled();
    await expect(f.group.getByRole('status')).toContainText('unavailable');
    expect((await f.snapshot()).spoken).toEqual([]);
    await page.evaluate(() => (window as any).__readAloudFixture.voices('local', true));
    await expect(f.play).toBeDisabled();
    await f.choose();
    await page.evaluate(() => (window as any).__readAloudFixture.busy(true));
    await f.play.click();
    await expect(f.group.getByRole('status')).toContainText('busy');
    expect((await f.snapshot()).cancels).toBe(0);
    expect((await f.snapshot()).spoken).toEqual([]);
    await page.evaluate(() => (window as any).__readAloudFixture.busy(false));
    await f.play.click(); await f.start(0);
    await page.evaluate(async ({ A, B }) => {
      const path = '/src/store/useAgentStore.ts';
      const { useAgentStore } = await import(path);
      const live = useAgentStore.getState();
      live.setCurrentSession(B); live.setCurrentSession(A);
    }, { A: readAloudSessionA, B: readAloudSessionB });
    await expect(f.group).toHaveCount(0);
    expect((await f.snapshot()).cancels).toBe(1);
    await f.stale(0);
    await f.open(); await f.choose(); await f.play.click(); await f.start(1);
    await page.evaluate(async () => {
      const path = '/src/store/useAgentStore.ts';
      const { useAgentStore } = await import(path);
      const live = useAgentStore.getState();
      live.setView('settings'); live.setView('workspace');
    });
    await expect(f.group).toHaveCount(0);
    expect((await f.snapshot()).cancels).toBe(2);
    await f.stale(1);
    await f.open(); await f.choose(); await f.play.click(); await f.start(2);
    await page.evaluate(async A => {
      const path = '/src/store/useTranscriptStore.ts';
      const { useTranscriptStore } = await import(path);
      const live = useTranscriptStore.getState();
      const record = live.messagesBySession[A].find((entry: { id: string }) => entry.id === 'answer');
      if (!record) throw new Error('Fixture answer missing');
      live.addMessage(A, { ...record }); // same id/text, different authoritative record identity
    }, readAloudSessionA);
    await expect(f.group).toHaveCount(0);
    expect((await f.snapshot()).cancels).toBe(3);
    await f.stale(2);
    expect((await f.snapshot()).spoken.map(entry => entry.text)).toEqual([readAloudExactText, readAloudExactText, readAloudExactText]);
    expect(f.staticCount()).toBeGreaterThan(0);
    expect(f.blocked).toEqual([]);
  });

  test('no local voices is honest; hidden, voice change and virtual row retirement prevent continued or resumed speech', async ({ page }) => {
    test.setTimeout(90_000);
    const f = await openReadAloudFixture(page, { empty: true, many: true });
    const feed = f.row('READ_ALOUD_FILLER_59').locator('xpath=../..');
    await expect(feed).toBeVisible();
    // The last row is intentionally virtualized away when scrolled to the
    // first; retain only this fixture's exact still-mounted feed element.
    const feedElement = await feed.elementHandle();
    if (!feedElement) throw new Error('Fixture feed missing');
    await feedElement.evaluate(el => { el.scrollTop = 0; });
    await expect(f.answer).toBeVisible();
    await f.open();
    await expect(f.group.getByRole('status')).toContainText('No browser-reported local speech voice');
    await expect(f.play).toBeDisabled();
    expect((await f.snapshot()).spoken).toEqual([]);
    await page.evaluate(() => (window as any).__readAloudFixture.voices('local', true));
    await f.choose(); await f.play.click(); await f.start(0);
    await page.evaluate(() => (window as any).__readAloudFixture.hide(true));
    await expect(f.group).toHaveCount(0);
    expect((await f.snapshot()).cancels).toBe(1);
    await f.stale(0);
    await page.evaluate(() => (window as any).__readAloudFixture.hide(false));
    await f.open(); await f.choose(); await f.play.click(); await f.start(1);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect(f.group).toHaveCount(0);
    expect((await f.snapshot()).cancels).toBe(2);
    await f.stale(1);
    await f.open(); await f.choose(); await f.play.click(); await f.start(2);
    await page.evaluate(() => (window as any).__readAloudFixture.voices('remote', true));
    await expect(f.play).toBeDisabled();
    expect((await f.snapshot()).cancels).toBe(3);
    await f.stale(2);
    await page.evaluate(() => (window as any).__readAloudFixture.voices('local', true));
    await f.choose(); await f.play.click(); await f.start(3);
    await wheelReaderToTail(page, feedElement, readAloudSessionA);
    await expect(f.answer).toHaveCount(0);
    await expect(f.group).toHaveCount(0);
    await expect.poll(async () => (await f.snapshot()).cancels).toBe(4);
    await f.stale(3);
    expect((await f.snapshot()).spoken).toHaveLength(4);
    expect(f.staticCount()).toBeGreaterThan(0);
    expect(f.blocked).toEqual([]);
  });
});

test('artifact PDF worker opens one synthetic page without an outside request or simulated worker', async ({ page, context }) => {
  const base = new URL(process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000');
  const requests: string[] = [];
  const workers: string[] = [];
  page.on('worker', worker => { workers.push(worker.url()); });
  await context.route('**/*', route => {
    const request = route.request();
    if (new URL(request.url()).origin === base.origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
    requests.push(request.method() + ' ' + request.url());
    return route.abort();
  });
  await page.goto(new URL('/tests/fixtures/local-pdf-worker.html', base).href);
  await expect(page.locator('output')).toHaveText('1 / 17 / 23 / 5.4.296', { timeout: 20_000 });
  expect(workers).toContain(new URL('/vendor/pdfjs-5.4.296/pdf.worker.min.mjs', base).href);
  expect(requests).toEqual([]);
});

test('a missing artifact PDF worker fails without contacting a CDN', async ({ page, context }) => {
  const base = new URL(process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000');
  const target = new URL('/vendor/pdfjs-5.4.296/pdf.worker.min.mjs', base).href;
  let blocked = 0;
  const outside: string[] = [];
  await context.route('**/*', route => {
    const request = route.request();
    if (request.url() === target) { blocked += 1; return route.fulfill({ status: 404, body: 'Missing local worker' }); }
    if (new URL(request.url()).origin === base.origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
    outside.push(request.method() + ' ' + request.url()); return route.abort();
  });
  await page.goto(new URL('/tests/fixtures/local-pdf-worker.html', base).href);
  await expect(page.locator('output')).toHaveText(/^Failed:/, { timeout: 20_000 });
  expect(blocked).toBeGreaterThan(0);
  expect(outside).toEqual([]);
});
