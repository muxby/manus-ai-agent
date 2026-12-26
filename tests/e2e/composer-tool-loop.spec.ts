import { expect, test } from '@playwright/test';

// Script only the model's wire responses. The real composer, provider decoder,
// agent, permission dialog, tool registry, and word counter remain in use.
for (const consent of ['allow', 'deny', 'repair', 'stop'] as const) {
  test(`composer → permission (${consent}) → truthful terminal output`, async ({ page }) => {
    const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
    const origin = new URL(appUrl).origin;
    const provider = 'http://127.0.0.1:11981';
    const phrase = 'copper  hummingbird\nflies over seven green hills';
    const task = `Use Utility.wordCount to count words in this text: ${phrase}`;
    const messages: string[] = [];
    let releaseRepair!: () => void;
    const repairGate = new Promise<void>(resolve => { releaseRepair = resolve; });
    const repair = consent === 'repair';
    const external: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.href !== `${provider}/api/chat` && url.href !== `${provider}/api/tags`) {
        external.push(url.origin);
        return route.abort();
      }
      const cors = { 'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
      if (req.method() === 'OPTIONS') return route.fulfill({ headers: cors, status: 204 });
      if (url.pathname === '/api/tags' && req.method() === 'GET') {
        return route.fulfill({ headers: cors, json: {models: [{name: 'fixture'}]} });
      }
      if (req.method() !== 'POST' || messages.length >= (repair ? 3 : 2)) return route.abort();
      const body = req.postDataJSON();
      const last: string = body.messages.at(-1).content;
      messages.push(last);
      const action = `Thought: Count the words.\nAction: Utility.wordCount\nAction Input: ${JSON.stringify({ text: phrase })}`;
      let response: string;
      if (messages.length === 1) {
        response = repair
          ? action + '\nAction: Utility.wordCount\nAction Input: {"text":"extra"}\nFinal Answer: An invented answer.'
          : action;
      } else if (repair && messages.length === 2) {
        await repairGate;
        response = action;
      } else {
        // Script the model only; the real tool ran behind actual consent. The model
        // report must use an unconstrained integer-or-null schema, not an enum with the answer.
        expect(body.format).toEqual({anyOf:[{type:'integer'},{type:'null'}]});
        response = last.split('\nObservation: ').at(-1)!;
      }
      return route.fulfill({ headers: { ...cors, 'content-type': 'application/x-ndjson' },
        body: JSON.stringify({ done: false, message: { role: 'assistant', content: response } })
          + '\n' + JSON.stringify({ done: true }) + '\n' });
    });
    await page.addInitScript((baseUrl: string) => {
      localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
        onboarding_complete: true, shownTips: [], fallbackProviderIds: [],
        modelConfig: { provider: 'ollama', model: 'fixture', baseUrl, maxTokens: 4096, temperature: 0 },
        providerAccessPoints: { ollama: baseUrl },
      } }));
    }, provider);

    await page.goto(appUrl);
    const composer = page.locator('textarea').first();
    await composer.fill(task);
    await composer.press('Enter');
    try {
      if (repair) {
        await expect.poll(() => messages.length).toBe(2);
        expect(messages[1]).toMatch(/Protocol correction:.*No attempted tool call/);
        await expect(page.getByRole('heading', { name: 'Permission Required', exact: true })).toHaveCount(0);
        await expect(page.getByText('An invented answer.', { exact: true })).toHaveCount(0);
      }
    } finally {
      releaseRepair();
    }
    await expect(page.getByRole('heading', { name: 'Permission Required', exact: true })).toBeVisible();
    await expect(page.getByText('Execute tool Utility.wordCount', { exact: true })).toBeVisible();
    const argsPreview = page.getByRole('dialog').getByLabel('Exact utility input');
    await expect(argsPreview).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', {name: /Allow always|Allow this session/})).toHaveCount(0);
    expect(JSON.parse((await argsPreview.textContent())!)).toEqual({ text: phrase });
    expect(messages).toHaveLength(repair ? 2 : 1);
    expect(messages[0]).toContain(task);

    if (consent === 'stop') {
      await page.getByRole('dialog', { name: 'Permission Required' }).getByRole('button', { name: /^Stop task/ }).click();
      await expect(page.getByRole('dialog', { name: 'Permission Required' })).toBeHidden();
      // The Task Queue and Coordination graph both truthfully show the
      // terminal receipt. Require each outcome independently, rather than
      // accepting a matching label anywhere in the page.
      const queue = page.getByRole('region',{name:'Run details'}).locator('section').filter({
        has:page.getByRole('heading',{name:'Task Queue',exact:true}),
      });
      await expect(queue).toHaveCount(1);
      await expect(queue.getByText('cancelled',{exact:true})).toBeVisible();
      await expect.poll(()=>page.evaluate(()=>{
        const state=JSON.parse(localStorage.getItem('manus-task-queue-store')!).state;
        return state.tasks.map((item:{status:string})=>item.status);
      })).toEqual(['cancelled']);
      const graph=page.getByRole('region',{name:'Agent coordination'});
      await expect(graph.locator('[data-coordination-agent="@orchestrator"]').getByText('cancelled',{exact:true})).toBeVisible();
      await expect(graph.locator('[data-coordination-activity]')).toHaveCount(0);
      expect(messages).toHaveLength(1);
      const session = await page.evaluate(() => JSON.parse(localStorage.getItem('manus-transcript-store')!));
      const events=Object.values(session.state.eventsBySession).flat() as Array<{type:string,detail:string}>;
      expect(events.some(event => event.type === 'tool_result' || event.type === 'final_answer')).toBe(false);
      expect(events.filter(event=>event.type==='error').map(event=>event.detail)).toContain('Agent was aborted by user.');
    } else if (consent === 'deny') {
      await page.getByRole('button', { name: /^Deny/ }).click();
      const diagnostic = 'Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped.';
      await expect(page.getByText(diagnostic, { exact: true }).first()).toBeVisible();
      expect(messages).toHaveLength(1);
      await expect(page.getByText('Invented count after denial: 11 words.', { exact: true })).toHaveCount(0);
    } else {
      await page.getByRole('button', { name: /^Allow once/ }).click();
      await expect.poll(() => messages.length).toBe(repair ? 3 : 2);
      expect(messages.at(-1)).toMatch(/\nObservation: 7$/);
      await expect(page.locator('[data-index] .prose').getByText('7',{exact:true}).last()).toBeVisible();
    }
    await expect(page.getByText('An invented answer.', { exact: true })).toHaveCount(0);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('composer runs exact base, UTF-8 Base64 and color conversions after one-time consent', async ({page}) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  const provider = 'http://127.0.0.1:11981';
  const cases = [
    { tool: 'numberBaseConvert', args: {input:'0x20000000000001', toBase:10}, want:'9007199254740993' },
    { tool: 'base64Encode', args: {content:'࿿',urlSafe:true}, want:'4L-_' },
    { tool: 'base64Decode', args: {input:'4L-_'}, want:'࿿' },
    { tool: 'colorConvert', args: {color:'hsv(330, 100%, 100%)',targetFormat:'hex'}, want:'#ff0080' },
  ] as const;
  let active=0;
  const observations: string[]=[];
  const unexpected: string[]=[];
  await page.addInitScript((baseUrl:string)=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:4096,temperature:0},
      providerAccessPoints:{ollama:baseUrl},
    }}));
  },provider);
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if (u.origin===origin) return route.continue();
    if (u.origin!==provider || !['/api/chat','/api/tags'].includes(u.pathname)) {
      unexpected.push(u.origin); return route.abort();
    }
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if (req.method()==='OPTIONS') return route.fulfill({headers,status:204});
    if (req.method()==='GET' && u.pathname==='/api/tags') return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
    if (req.method()!=='POST' || u.pathname!=='/api/chat') return route.abort();
    const last:string=req.postDataJSON().messages.at(-1).content;
    let content:string;
    if (last.startsWith('Observation: ')) {
      const value=last.slice('Observation: '.length);
      observations.push(value); content='Final Answer: Converted value: '+value;
    } else {
      const c=cases[active];
      content='Action: Utility.'+c.tool+'\nAction Input: '+JSON.stringify(c.args);
    }
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  for (const [i,c] of cases.entries()) {
    active=i;
    await composer.fill('Use Utility.'+c.tool+' with these parameters: '+JSON.stringify(c.args));
    await composer.press('Enter');
    const dialog=page.getByRole('dialog',{name:'Permission Required'});
    await expect(dialog).toBeVisible();
    expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual(c.args);
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText('Converted value: '+c.want,{exact:true}).first()).toBeVisible();
  }
  expect(observations).toEqual(cases.map(c=>c.want));
  expect(unexpected).toEqual([]);
});


test('coordination shows actual terminal receipts, preserves completed reviewers and retires cancelled activity', async ({page}) => {
  const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(app).origin;
  const provider = 'http://127.0.0.1:11981';
  const sessionId = 'coordination-terminal-fixture';
  const solo = 'Explain the coordination fixture in a short sentence.';
  const panel = 'Give two considerations for the coordination fixture.';
  const next = 'Provide a fresh coordination check.';
  const soloAnswer = 'A solo fixture completed.';
  const freshAnswer = 'A fresh solo fixture completed.';
  const calls: string[] = [];
  const unexpected: string[] = [];
  let releaseLate!: () => void;
  let lateAttempted!: () => void;
  let releaseNext!: () => void;
  const lateGate = new Promise<void>(resolve => { releaseLate = resolve; });
  const lateSettled = new Promise<void>(resolve => { lateAttempted = resolve; });
  const nextGate = new Promise<void>(resolve => { releaseNext = resolve; });
  let userStopped = false;

  await page.setViewportSize({width:1720,height:980});
  await page.addInitScript(({sessionId,baseUrl}) => {
    const save = (key:string,state:unknown) => localStorage.setItem(key,JSON.stringify({version:0,state}));
    save('ai-agent-settings',{
      onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:baseUrl},
    });
    save('manus-agent-store',{
      sessions:[{id:sessionId,title:'Coordination status fixture',status:'idle',timestamp:Date.now()}],
      currentSessionId:sessionId,
    });
  },{sessionId,baseUrl:provider});
  await page.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin===origin&&['GET','HEAD'].includes(req.method())&&url.pathname!=='/api'&&!url.pathname.startsWith('/api/'))return route.continue();
    if(url.origin!==provider||!['/api/chat','/api/tags'].includes(url.pathname)) {
      unexpected.push(req.method()+' '+url.origin+url.pathname);return route.abort();
    }
    const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers:cors,status:204});
    if(req.method()==='GET'&&url.pathname==='/api/tags')return route.fulfill({headers:cors,json:{models:[{name:'fixture'}]}});
    if(req.method()!=='POST'||url.pathname!=='/api/chat') {
      unexpected.push(req.method()+' '+url.origin+url.pathname);return route.abort();
    }
    const body=req.postDataJSON();
    expect(body.model).toBe('fixture');
    const system:string=body.messages[0].content;
    const last:string=body.messages.at(-1).content;
    const primary=system.startsWith('Answer the user directly in plain text.');
    const reviewer=system.startsWith('You are a text-only reviewer.')&&system.includes('Check the draft for mistakes and omissions.');
    const alternative=system.startsWith('You are a text-only reviewer.')&&system.includes('Consider another approach and the tradeoffs.');
    let response:string;
    let late=false;
    if(primary&&last===solo){calls.push('solo');response=soloAnswer;}
    else if(primary&&last===panel){calls.push('panel');response='A primary draft from the fixture.';}
    else if(reviewer&&JSON.parse(last).objective===panel){
      calls.push('reviewer');expect(JSON.parse(last).draft).toBe('A primary draft from the fixture.');
      response='The first helper finished its review.';
    } else if(alternative&&JSON.parse(last).objective===panel){
      calls.push('alternative');expect(JSON.parse(last).draft).toBe('A primary draft from the fixture.');
      await lateGate;late=true;response='Late alternative fixture must never become a final answer.';
    } else if(primary&&last===next){
      calls.push('fresh');await nextGate;response=freshAnswer;
    } else {
      calls.push('unexpected');return route.abort();
    }
    try {
      await route.fulfill({headers:{...cors,'content-type':'application/x-ndjson'},
        body:JSON.stringify({done:false,message:{role:'assistant',content:response}})+'\n'+JSON.stringify({done:true})+'\n'});
    } catch(error) {
      // The exact held fetch may already have been aborted by the user Stop.
      // Release it anyway; other wire failures must still fail the test.
      if(!late||!userStopped)throw error;
    } finally {
      if(late)lateAttempted();
    }
  });

  const queueStatuses=()=>page.evaluate(id=>{
    const stored=JSON.parse(localStorage.getItem('manus-task-queue-store')!).state;
    return stored.tasks.filter((task:{sessionId:string})=>task.sessionId===id).map((task:{status:string})=>task.status);
  },sessionId);
  const recorded=()=>page.evaluate(id=>{
    const state=JSON.parse(localStorage.getItem('manus-transcript-store')!).state;
    return {
      answers:(state.messagesBySession[id]||[]).filter((item:{role:string})=>item.role==='assistant').map((item:{content:string})=>item.content),
      events:(state.eventsBySession[id]||[]).map((event:{type:string,detail:string})=>({type:event.type,detail:event.detail})),
    };
  },sessionId);
  try {
    await page.goto(app);
    const composer=page.getByPlaceholder('Describe your next objective...');
    const graph=page.getByRole('region',{name:'Agent coordination'});
    const root=graph.locator('[data-coordination-agent="@orchestrator"]');
    const reviewer=graph.locator('[data-coordination-agent="reviewer"]');
    const alternative=graph.locator('[data-coordination-agent="alternative"]');
    const activity=graph.locator('[data-coordination-activity]');
    const submit=async (text:string)=>{ await composer.fill(text);await composer.press('Enter'); };
    await expect(root.getByText('idle',{exact:true})).toBeVisible();

    await submit('/solo /text '+solo);
    await expect.poll(queueStatuses).toEqual(['completed']);
    await expect(root.getByText('completed',{exact:true})).toBeVisible();
    await expect(activity).toHaveCount(0);
    await expect(graph.locator('[data-coordination-agent]')).toHaveCount(1);
    expect(calls).toEqual(['solo']);
    expect((await recorded()).answers).toEqual([soloAnswer]);

    await submit('/panel /text '+panel);
    await expect.poll(()=>calls).toEqual(['solo','panel','reviewer','alternative']);
    await expect(root.getByText('thinking',{exact:true})).toBeVisible();
    await expect(reviewer.getByText('completed',{exact:true})).toBeVisible();
    await expect(alternative.getByText('thinking',{exact:true})).toBeVisible();
    await expect(alternative.locator('[data-coordination-activity="node"]')).toHaveCount(1);
    await expect(reviewer.locator('[data-coordination-activity]')).toHaveCount(0);

    await page.getByRole('button',{name:'Abort',exact:true}).click();
    userStopped=true;
    await expect.poll(queueStatuses).toEqual(['cancelled','completed']);
    await expect(root.getByText('cancelled',{exact:true})).toBeVisible();
    await expect(reviewer.getByText('completed',{exact:true})).toBeVisible();
    await expect(alternative.getByText('cancelled',{exact:true})).toBeVisible();
    await expect(activity).toHaveCount(0);
    await expect(graph.locator('animate')).toHaveCount(0);
    const stopped=await recorded();
    expect(stopped.answers).toEqual([soloAnswer]);
    expect(stopped.events.filter(event=>event.type==='final_answer')).toHaveLength(1);
    expect(stopped.events.filter(event=>event.type==='error').map(event=>event.detail)).toContain('Agent was aborted by user.');

    releaseLate();await lateSettled;
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    expect(calls).toEqual(['solo','panel','reviewer','alternative']);
    expect(await recorded()).toEqual(stopped);
    await expect(root.getByText('cancelled',{exact:true})).toBeVisible();
    await expect(reviewer.getByText('completed',{exact:true})).toBeVisible();
    await expect(alternative.getByText('cancelled',{exact:true})).toBeVisible();
    await expect(activity).toHaveCount(0);

    await submit('/solo /text '+next);
    await expect.poll(()=>calls).toEqual(['solo','panel','reviewer','alternative','fresh']);
    await expect(root.getByText('thinking',{exact:true})).toBeVisible();
    await expect(reviewer).toHaveCount(0);
    await expect(alternative).toHaveCount(0);
    releaseNext();
    await expect.poll(queueStatuses).toEqual(['completed','cancelled','completed']);
    await expect(root.getByText('completed',{exact:true})).toBeVisible();
    await expect(activity).toHaveCount(0);
    const finished=await recorded();
    expect(finished.answers).toEqual([soloAnswer,freshAnswer]);
    expect(finished.events.filter(event=>event.type==='final_answer')).toHaveLength(2);
    expect(finished.events.filter(event=>event.type==='tool_call'||event.type==='tool_result')).toHaveLength(0);
    await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
    expect(calls).toEqual(['solo','panel','reviewer','alternative','fresh']);
    expect(unexpected).toEqual([]);
  } finally {
    releaseLate();releaseNext();
  }
});
