import { expect, test, type Locator } from '@playwright/test';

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


// Playwright's ordinary visibility assertion permits an element that is
// completely outside a clipping ancestor (and even overlapping neighbors).
// Check full card and label exposure before reading our synthetic statuses.
async function expectCoordinationExposure(roster:Locator,names:readonly string[],shown:readonly string[]=names) {
  await expect.poll(()=>roster.evaluate((group,{names,shown})=>{
    if(!group.isConnected||document.querySelectorAll('[aria-label="Compact coordination roster"]').length!==1)return false;
    const rows=Array.from(group.querySelectorAll('[data-coordination-agent]'));
    if(rows.length!==names.length||rows.some((row,index)=>row.getAttribute('data-coordination-agent')!==names[index]))return false;
    let previousBottom=-Infinity;
    for(const row of rows){
      const rect=row.getBoundingClientRect();
      if(rect.top<previousBottom||rect.width<=0||rect.height<=0)return false;
      previousBottom=rect.bottom;
    }
    const exposed=(element:Element)=>{
      if(!element.isConnected||!group.contains(element))return false;
      const box=element.getBoundingClientRect();
      let left=0,top=0,right=document.documentElement.clientWidth,bottom=document.documentElement.clientHeight;
      for(let current:Element|null=element;current;current=current.parentElement){
        const css=getComputedStyle(current);
        if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1||current.hasAttribute('hidden')||
          current.getAttribute('aria-hidden')==='true'||current.hasAttribute('inert'))return false;
        if(current===element)continue;
        const bound=current.getBoundingClientRect(),l=bound.left+current.clientLeft,t=bound.top+current.clientTop;
        if(css.overflowX!=='visible'){left=Math.max(left,l);right=Math.min(right,l+current.clientWidth);}
        if(css.overflowY!=='visible'){top=Math.max(top,t);bottom=Math.min(bottom,t+current.clientHeight);}
      }
      if(box.width<=0||box.height<=0||box.left<left||box.top<top||box.right>right||box.bottom>bottom)return false;
      const hit=document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2);
      return !!hit&&element.contains(hit);
    };
    return shown.every(name=>{
      const row=rows.find(item=>item.getAttribute('data-coordination-agent')===name);
      if(!row)return false;
      const labels=row.querySelectorAll('[data-coordination-label]'),statuses=row.querySelectorAll('[data-coordination-status]');
      return labels.length===1&&statuses.length===1&&exposed(row)&&exposed(labels[0])&&exposed(statuses[0]);
    });
  },{names:[...names],shown:[...shown]})).toBe(true);
}

for (const compact of [false,true] as const) test(compact
  ? 'compact coordination keeps exact live and terminal team labels exposed without overlapping or extra execution'
  : 'coordination shows actual terminal receipts, preserves completed reviewers and retires cancelled activity', async ({page}) => {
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

  await page.setViewportSize(compact?{width:1280,height:520}:{width:1720,height:980});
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
    const roster=graph.getByRole('group',{name:'Compact coordination roster'});
    const rootName='@orchestrator',teamNames=[rootName,'reviewer','alternative'];
    const submit=async (text:string)=>{ await composer.fill(text);await composer.press('Enter'); };
    if(compact)await expectCoordinationExposure(roster,[rootName]);
    else {
      await expect(graph.locator('svg[data-coordination-layout="graph"]')).toHaveCount(1);
      await expect(roster).toHaveCount(0);
    }
    await expect(root.getByText('idle',{exact:true})).toBeVisible();

    await submit('/solo /text '+solo);
    await expect.poll(queueStatuses).toEqual(['completed']);
    if(compact)await expectCoordinationExposure(roster,[rootName]);
    await expect(root.getByText('completed',{exact:true})).toBeVisible();
    await expect(activity).toHaveCount(0);
    await expect(graph.locator('[data-coordination-agent]')).toHaveCount(1);
    expect(calls).toEqual(['solo']);
    expect((await recorded()).answers).toEqual([soloAnswer]);

    await submit('/panel /text '+panel);
    await expect.poll(()=>calls).toEqual(['solo','panel','reviewer','alternative']);
    if(compact)await expectCoordinationExposure(roster,teamNames);
    else await expect(graph.locator('svg[data-coordination-layout="graph"]')).toHaveCount(1);
    await expect(root.getByText('thinking',{exact:true})).toBeVisible();
    await expect(reviewer.getByText('completed',{exact:true})).toBeVisible();
    await expect(alternative.getByText('thinking',{exact:true})).toBeVisible();
    await expect(alternative.locator('[data-coordination-activity="node"]')).toHaveCount(1);
    await expect(reviewer.locator('[data-coordination-activity]')).toHaveCount(0);

    if(compact){
      await expect(graph.locator('svg[data-coordination-layout="graph"]')).toHaveCount(0);
      // The second reviewer is still held. Shrink the actual desktop: the
      // same roster must scroll locally, not clip its last status or
      // resize the document. Use real wheel input on the owned visible
      // scrolling surface; never assign its offset in this test.
      const owned=await roster.elementHandle();
      if(!owned)throw Error('Current coordination roster is missing.');
      await page.setViewportSize({width:1280,height:280});
      const sample=()=>owned.evaluate(el=>{
        const box=el.getBoundingClientRect();
        const x=(box.left+box.right)/2,y=(box.top+box.bottom)/2;
        const hit=document.elementFromPoint(x,y);
        let local=!!hit&&el.contains(hit);
        for(let cursor=hit;local&&cursor&&cursor!==el;cursor=cursor.parentElement){
          const css=getComputedStyle(cursor);
          if(/^(auto|scroll|overlay)$/.test(css.overflowY)&&cursor.scrollHeight>cursor.clientHeight)local=false;
        }
        const outer:number[][]=[];
        for(let parent=el.parentElement;parent;parent=parent.parentElement)outer.push([parent.scrollLeft,parent.scrollTop]);
        return {valid:el.isConnected&&document.querySelectorAll('[aria-label="Compact coordination roster"]').length===1&&
          box.width>0&&box.height>0&&local,
          point:{x,y},top:el.scrollTop,left:el.scrollLeft,max:el.scrollHeight-el.clientHeight,
          outer,window:[window.scrollX,window.scrollY]};
      });
      await expect.poll(async()=>{const current=await sample();return current.valid&&current.top<=1&&current.max>8;}).toBe(true);
      const origin=await sample();
      await page.mouse.move(origin.point.x,origin.point.y);
      const positioned=await sample();
      expect(positioned.valid).toBe(true);
      expect(positioned.point).toEqual(origin.point);
      expect(positioned.top).toBe(origin.top);
      await page.mouse.wheel(0,Math.ceil(positioned.max)+80);
      await expect.poll(async()=>{const current=await sample();return current.valid&&current.top>positioned.top&&current.max-current.top<=1;}).toBe(true);
      const bottom=await sample();
      expect(bottom.left).toBe(origin.left);expect(bottom.outer).toEqual(origin.outer);expect(bottom.window).toEqual(origin.window);
      await expectCoordinationExposure(roster,teamNames,['alternative']);
      await expect(alternative.getByText('thinking',{exact:true})).toBeVisible();
      expect(calls).toEqual(['solo','panel','reviewer','alternative']);
      await page.mouse.move(bottom.point.x,bottom.point.y);
      const positionedBack=await sample();
      expect(positionedBack.valid).toBe(true);expect(positionedBack.point).toEqual(bottom.point);
      expect(positionedBack.top).toBe(bottom.top);
      await page.mouse.wheel(0,-Math.ceil(positionedBack.max)-80);
      await expect.poll(async()=>{const current=await sample();return current.valid&&current.top<positionedBack.top&&current.top<=1;}).toBe(true);
      const top=await sample();
      expect(top.left).toBe(origin.left);expect(top.outer).toEqual(origin.outer);expect(top.window).toEqual(origin.window);
      await expectCoordinationExposure(roster,teamNames,[rootName]);
      await expect(root.getByText('thinking',{exact:true})).toBeVisible();
      await page.setViewportSize({width:1280,height:520});
      await expectCoordinationExposure(roster,teamNames);
      expect(calls).toEqual(['solo','panel','reviewer','alternative']);
      await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
      await owned.dispose();
    }

    await page.getByRole('button',{name:'Abort',exact:true}).click();
    userStopped=true;
    await expect.poll(queueStatuses).toEqual(['cancelled','completed']);
    if(compact)await expectCoordinationExposure(roster,teamNames);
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
    if(compact)await expectCoordinationExposure(roster,teamNames);
    await expect(root.getByText('cancelled',{exact:true})).toBeVisible();
    await expect(reviewer.getByText('completed',{exact:true})).toBeVisible();
    await expect(alternative.getByText('cancelled',{exact:true})).toBeVisible();
    await expect(activity).toHaveCount(0);

    await submit('/solo /text '+next);
    await expect.poll(()=>calls).toEqual(['solo','panel','reviewer','alternative','fresh']);
    if(compact)await expectCoordinationExposure(roster,[rootName]);
    await expect(root.getByText('thinking',{exact:true})).toBeVisible();
    await expect(reviewer).toHaveCount(0);
    await expect(alternative).toHaveCount(0);
    releaseNext();
    await expect.poll(queueStatuses).toEqual(['completed','cancelled','completed']);
    if(compact)await expectCoordinationExposure(roster,[rootName]);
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

test('directive-only objectives preserve a new or existing draft before submission; valid file-only and text-only work still queue explicitly',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const endpoint='http://127.0.0.1:11989',name='directive-fixture.txt';
  const blocked:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url());
    if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    blocked.push(request.method()+' '+target.origin+target.pathname);return route.abort();
  });
  await page.addInitScript(({endpoint,name})=>{
    const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'directive-fixture',baseUrl:endpoint,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:endpoint}});
    save('manus-agent-store',{sessions:[],currentSessionId:null});
    save('manus-task-queue-store',{runnerEnabled:false,tasks:[]});
    // Synthetic browser File method observer for this test only.
    const original=File.prototype.arrayBuffer,prior=Object.getOwnPropertyDescriptor(File.prototype,'arrayBuffer');
    (window as any).__directiveFixtureReads=0;
    Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,writable:true,value:function(this:File){
      if(this.name===name)(window as any).__directiveFixtureReads++;
      return original.call(this);
    }});
    (window as any).__restoreDirectiveFileReads=()=>{
      if(prior)Object.defineProperty(File.prototype,'arrayBuffer',prior);
      else Reflect.deleteProperty(File.prototype,'arrayBuffer');
    };
  },{endpoint,name});
  const records=()=>page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
    const settings=read('ai-agent-settings');
    return {
      agent:read('manus-agent-store'),tasks:read('manus-task-queue-store')?.tasks||[],
      messages:read('manus-transcript-store')?.messagesBySession||{},
      events:read('manus-transcript-store')?.eventsBySession||{},
      approvals:read('manus-approval-store')?.requests||[],
      recent:JSON.parse(localStorage.getItem('manus-recent-objectives')||'[]'),
      recipient:settings?.modelConfig,access:settings?.providerAccessPoints,
    };
  });
  const readCount=()=>page.evaluate(()=>(window as any).__directiveFixtureReads);
  const savedDraft=(owner:string|null)=>page.evaluate(id=>localStorage.getItem('manus-composer-draft-v2:'+(id===null?'new':'session:'+encodeURIComponent(id))),owner);
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const send=page.getByRole('button',{name:'Send objective',exact:true});
  const preview=page.getByRole('button',{name:'Preview Brief',exact:true});
  const message='Enter an objective after the team or text-only command. Your draft is unchanged.';
  const warning=page.getByRole('status').filter({hasText:message});
  const permission=page.getByRole('dialog',{name:'Permission Required'});
  await expect(page.getByRole('button',{name:'Auto-run Off',exact:true})).toBeVisible();
  await expect(send).toBeDisabled();await expect(warning).toHaveCount(0);
  const before=await records();
  expect(before.agent.currentSessionId).toBeNull();expect(before.agent.sessions).toEqual([]);
  expect(before.tasks).toEqual([]);

  for(const directive of ['/solo','  /review  ','/PANEL\n','/text','/text-only','/solo /text','/review\t/TEXT-only','/text /panel']){
    await editor.fill(directive);await expect(warning).toBeVisible();await expect(send).toBeDisabled();
    await editor.press('Enter');await expect(editor).toHaveValue(directive);
    await expect(send).toBeDisabled();
    expect(await savedDraft(null)).toBe(directive);
    expect(await records()).toEqual(before);
    expect(await readCount()).toBe(0);expect(blocked).toEqual([]);
    await expect(permission).toHaveCount(0);
  }
  if(!await preview.isVisible())await page.getByRole('button',{name:'Options',exact:true}).click();
  await preview.click();
  await expect(page.getByRole('button',{name:'Run Brief',exact:true})).toBeDisabled();
  await expect(warning.last()).toBeVisible();
  await page.getByRole('button',{name:'Continue Editing',exact:true}).click();
  await expect(page.getByRole('button',{name:'Run Brief',exact:true})).toHaveCount(0);
  expect(await records()).toEqual(before);

  // Having a selected file does not turn an explicit empty directive into
  // the file-only default. The selected File and typed words remain intact.
  await page.getByLabel('Attach text files',{exact:true}).setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC_DIRECTIVE_FILE_NEVER_READ')});
  await expect(page.getByRole('button',{name,exact:true})).toBeVisible();
  await editor.fill('/solo');await expect(warning).toBeVisible();await expect(send).toBeDisabled();
  await editor.press('Enter');await expect(editor).toHaveValue('/solo');
  await expect(page.getByRole('button',{name,exact:true})).toBeVisible();
  expect(await records()).toEqual(before);expect(await readCount()).toBe(0);expect(blocked).toEqual([]);

  // Explicitly clearing the command restores the existing file-only default.
  // Auto-run is off, so the actual accepted submission queues and stages the
  // file without contacting any provider or obtaining content approval.
  await editor.fill('');await expect(warning).toHaveCount(0);await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByRole('button',{name:'Revoke '+name,exact:true})).toBeVisible();
  await expect(editor).toHaveValue('');await expect(permission).toHaveCount(0);
  const queued=await records();
  expect(queued.agent.sessions).toHaveLength(1);expect(queued.tasks).toHaveLength(1);
  const first=queued.tasks[0],briefPrefix='Manus composer payload: agent-brief/v1\n';
  expect(first.status).toBe('queued');expect(first.attachmentCount).toBe(1);
  expect(first.payload.startsWith(briefPrefix)).toBe(true);
  expect(JSON.parse(first.payload.slice(briefPrefix.length))).toMatchObject({objective:'Review the attached file references.',attachmentCount:1});
  expect(first.payload).not.toContain('SYNTHETIC_DIRECTIVE_FILE_NEVER_READ');
  expect(await savedDraft(null)).toBeNull();
  expect(await readCount()).toBe(0);expect(blocked).toEqual([]);

  // Same exact refusal also preserves the current existing session and its
  // prior accepted task. Nonempty literal/no-tools objectives are unchanged.
  await editor.fill('/review /text-only');await expect(warning).toBeVisible();await expect(send).toBeDisabled();
  await editor.press('Enter');await expect(editor).toHaveValue('/review /text-only');
  expect(await savedDraft(queued.agent.currentSessionId)).toBe('/review /text-only');
  expect(await records()).toEqual(queued);
  await editor.fill('/review.csv');await expect(warning).toHaveCount(0);await expect(send).toBeEnabled();
  await editor.fill('No tools.');await expect(warning).toHaveCount(0);await expect(send).toBeEnabled();
  const textOnly='/solo /text Explain these supplied words.';
  await editor.fill(textOnly);await expect(warning).toHaveCount(0);await expect(send).toBeEnabled();
  await send.click();await expect(editor).toHaveValue('');
  await expect.poll(async()=>(await records()).tasks.length).toBe(2);
  const recovered=await records();
  expect(recovered.agent.sessions).toHaveLength(1);
  expect(recovered.agent.currentSessionId).toBe(queued.agent.currentSessionId);
  expect(recovered.tasks.find((task:{id:string})=>task.id===first.id)).toEqual(first);
  const latest=recovered.tasks[0],textPrefix='Manus composer payload: text-only/v1\n';
  expect(latest.status).toBe('queued');expect(latest.attachmentCount).toBeUndefined();
  expect(latest.payload.startsWith(textPrefix)).toBe(true);
  expect(JSON.parse(latest.payload.slice(textPrefix.length))).toMatchObject({objective:'/solo Explain these supplied words.',omittedAttachments:false});
  expect(await savedDraft(queued.agent.currentSessionId)).toBeNull();
  expect(await readCount()).toBe(0);expect(blocked).toEqual([]);
  await expect(permission).toHaveCount(0);
  await page.evaluate(()=>{
    (window as any).__restoreDirectiveFileReads();
    Reflect.deleteProperty(window,'__restoreDirectiveFileReads');
    Reflect.deleteProperty(window,'__directiveFixtureReads');
  });
});

test('explicitly inspect an exact recorded utility result without any new tool, provider or private result access',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const provider='http://127.0.0.1:11981';
  const owner='recorded-result-a',other='recorded-result-b';
  const data=Object.fromEntries(Array.from({length:24},(_,i)=>['field'+i,
    i===23?'<img src="https://fixture.invalid/inert" />':'recorded-value-'+i]));
  const input=JSON.stringify(data),expected=JSON.stringify(data,null,2);
  const objective='Use Utility.prettyJson with arguments: '+JSON.stringify({input});
  const final='The JSON formatting is complete.';
  const posts:string[]=[];const unexpected:string[]=[];
  await page.setViewportSize({width:1720,height:980});
  await page.addInitScript(({owner,other,provider})=>{
    const now=Date.now(),save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl:provider,maxTokens:4096,temperature:0},
      providerAccessPoints:{ollama:provider}});
    save('manus-agent-store',{currentSessionId:owner,sessions:[
      {id:owner,title:'Recorded result A',status:'idle',timestamp:now},
      {id:other,title:'Recorded result B',status:'idle',timestamp:now-1},
    ]});
    // Synthetic existing redacted/unsupported activity records, not actual
    // file/note reads. None is eligible for the new utility disclosure.
    const make=(id:string,label:string,detail:string,success:boolean)=>({
      id,sessionId:other,type:'tool_result',label,detail,timestamp:now,success,
    });
    save('manus-transcript-store',{messagesBySession:{},summariesBySession:{},eventsBySession:{
      [other]:[
        make('file-redacted','Result: Utility.prettyJson','Selected-file task result withheld from activity log.',true),
        make('note-redacted','Result: Utility.prettyJson','Private note-task result withheld from activity log.',true),
        make('note-failed','Result: Utility.wordCount','A tool did not complete in this note task.',false),
        make('legacy','Result: Utility.generatePassword','Synthetic unsupported legacy activity',true),
        make('file-tool','Result: Workspace.readText','Selected-file task result withheld from activity log.',true),
      ],
    }});
  },{owner,other,provider});
  await page.route('**/*',async route=>{
    const request=route.request(),target=new URL(request.url()),method=request.method();
    if(target.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    if(target.origin!==provider||!['/api/tags','/api/chat'].includes(target.pathname)){
      unexpected.push(method+' '+target.origin+target.pathname);return route.abort();
    }
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(method==='OPTIONS')return route.fulfill({headers,status:204});
    if(method==='GET'&&target.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
    if(method!=='POST'||target.pathname!=='/api/chat'||posts.length>=2){
      unexpected.push(method+' '+target.pathname);return route.abort();
    }
    const body=request.postDataJSON();
    posts.push(body.messages.at(-1).content);
    const content=posts.length===1
      ? 'Action: Utility.prettyJson\nAction Input: '+JSON.stringify({input})
      : 'Final Answer: '+final;
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{role:'assistant',content}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill(objective);
  await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Execute tool Utility.prettyJson',{exact:true})).toBeVisible();
  expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual({input});
  expect(posts).toHaveLength(1);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.locator('[data-index] .prose').getByText(final,{exact:true}).last()).toBeVisible();
  expect(posts).toEqual([expect.stringContaining(objective),'Observation: '+expected]);
  const timeline=page.getByRole('region',{name:'Run timeline',exact:true});
  const show=timeline.getByRole('button',{name:'Show recorded result for Utility.prettyJson',exact:true});
  const hide=timeline.getByRole('button',{name:'Hide recorded result for Utility.prettyJson',exact:true});
  const detail=timeline.locator('pre[aria-label="Recorded utility result"]');
  const snapshot=()=>page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
    return {transcript:read('manus-transcript-store'),queue:read('manus-task-queue-store'),
      approvals:read('manus-approval-store')?.requests||[]};
  });
  await expect.poll(async()=>(await snapshot()).queue.tasks.find((task:{sessionId:string})=>task.sessionId===owner)?.status).toBe('completed');
  const actual=await snapshot();
  const events=actual.transcript.eventsBySession[owner];
  const result=events.filter((event:{type:string;label:string})=>event.type==='tool_result'&&event.label==='Result: Utility.prettyJson');
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({sessionId:owner,success:true,detail:expected});
  const assertOpen=async(text:string)=>{
    await expect(detail).toBeVisible();
    expect(await detail.textContent()).toBe(text);
    await expect(detail.locator('img')).toHaveCount(0);
  };
  await expect(show).toBeVisible();
  await expect(detail).toHaveCount(0);
  await show.click();
  await assertOpen(expected);
  await expect(hide).toHaveAttribute('aria-expanded','true');
  expect(await detail.evaluate(el=>{
    const style=getComputedStyle(el);return {scroll:el.scrollHeight>el.clientHeight,select:style.userSelect,overflow:style.overflowY};
  })).toEqual({scroll:true,select:'text',overflow:'auto'});
  await hide.click();
  await expect(detail).toHaveCount(0);
  expect(await snapshot()).toEqual(actual);

  // Session switch clears disclosure; recorded redaction stays visible only
  // in its previous preview, with no expandable output in that other owner.
  const select=async(id:string)=>{
    await page.locator('[data-session-id="'+id+'"]').click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await show.click();
  await assertOpen(expected);
  await select(other);
  await expect(timeline.getByText('Selected-file task result withheld from activity log.',{exact:true}).first()).toBeVisible();
  await expect(timeline.getByRole('button',{name:/Show recorded result/})).toHaveCount(0);
  await expect(detail).toHaveCount(0);
  await select(owner);
  await expect(show).toBeVisible();
  await expect(detail).toHaveCount(0);
  expect(await snapshot()).toEqual(actual);
  // Workspace ownership also retires the local disclosure when its view
  // is hidden by Settings, even though the transcript remains retained.
  await show.click();await assertOpen(expected);
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await expect(timeline).toBeHidden();
  await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
  await expect(show).toBeVisible();
  await expect(detail).toHaveCount(0);
  expect(await snapshot()).toEqual(actual);

  // The existing replay frame can disclose only its exact utility result.
  const index=events.findIndex((event:{id:string})=>event.id===result[0].id);
  expect(index).toBeGreaterThanOrEqual(0);expect(index).toBeLessThan(events.length-1);
  const step=timeline.getByRole('button',{name:'Step replay',exact:true});
  const frame=timeline.getByRole('region',{name:'Replay frame',exact:true});
  for(let i=0;i<=index;i++)await step.press('Enter');
  await expect(frame.getByRole('button',{name:'Show recorded result for Utility.prettyJson'})).toBeVisible();
  await expect(show).toHaveCount(1);
  await frame.getByRole('button',{name:'Show recorded result for Utility.prettyJson'}).click();
  await assertOpen(expected);
  await step.press('Enter');
  await expect(detail).toHaveCount(0);
  await timeline.getByRole('button',{name:'Reset replay',exact:true}).click();
  await expect(show).toBeVisible();
  await expect(detail).toHaveCount(0);
  expect(await snapshot()).toEqual(actual);

  // Test-only synthetic store remove/reinsert of the same exact original
  // object within one task: no automatic restoration of its disclosure.
  await show.click();await assertOpen(expected);
  await page.evaluate(async({owner,id})=>{
    const module='/src/store/useTranscriptStore.ts';
    const {useTranscriptStore}=await import(module);
    const state=useTranscriptStore.getState();
    const events=state.eventsBySession[owner];
    useTranscriptStore.setState({eventsBySession:{...state.eventsBySession,[owner]:events.filter((event:{id:string})=>event.id!==id)}});
    useTranscriptStore.setState({eventsBySession:state.eventsBySession});
  },{owner,id:result[0].id});
  await expect(show).toBeVisible();await expect(detail).toHaveCount(0);
  expect(await snapshot()).toEqual(actual);

  // A synthetic newly stored record with the same ID is a different
  // object; old disclosure retires, new value requires a separate click.
  await show.click();await assertOpen(expected);
  await page.evaluate(async({owner,id})=>{
    const module='/src/store/useTranscriptStore.ts';
    const {useTranscriptStore}=await import(module);
    const state=useTranscriptStore.getState();
    const old=state.eventsBySession[owner].find((event:{id:string})=>event.id===id);
    state.addEvent(owner,{...old,detail:'Synthetic replacement record'});
  },{owner,id:result[0].id});
  await expect(show).toBeVisible();await expect(detail).toHaveCount(0);
  await show.click();await assertOpen('Synthetic replacement record');
  const after=await snapshot();
  expect(after.queue).toEqual(actual.queue);
  expect(after.approvals).toEqual(actual.approvals);
  expect(after.transcript.messagesBySession).toEqual(actual.transcript.messagesBySession);
  expect(after.transcript.eventsBySession[other]).toEqual(actual.transcript.eventsBySession[other]);
  expect(posts).toHaveLength(2);expect(unexpected).toEqual([]);
});


test('actual same-millisecond utility records survive separate calls, runs, session switch and reload',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const origin=new URL(app).origin,provider='http://127.0.0.1:11981';
  const owner='event-id-a',other='event-id-b',timestamp=1700000000000;
  const legacyId='event_'+timestamp+'_tool_result_Utility.wordCount';
  const objective='Use Utility.wordCount on alpha beta, then on red green blue and tell me both counts.';
  const followUp='Use Utility.wordCount on one two three four and explain the count.';
  const firstAnswer='First count: 2; second count: 3.';
  const secondAnswer='Third count: 4.';
  const phrases=['alpha beta','red green blue','one two three four'];
  const action=(text:string)=>'Action: Utility.wordCount\nAction Input: '+JSON.stringify({text});
  const wire=[action(phrases[0]),action(phrases[1]),'Final Answer: '+firstAnswer,action(phrases[2]),'Final Answer: '+secondAnswer];
  const posts:string[]=[],unexpected:string[]=[],contextBlocked:string[]=[],errors:string[]=[];
  let contextStaticFallbacks=0;
  page.on('pageerror',error=>errors.push(error.message));
  // Fix the wall clock, not timers or agent behavior. Both genuine local
  // utility calls and the later run therefore have exactly the same ms.
  await page.clock.setFixedTime(new Date(timestamp));
  await page.addInitScript(({owner,other,provider,timestamp,legacyId})=>{
    if(localStorage.getItem('manus-agent-store'))return;
    const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl:provider,maxTokens:4096,temperature:0},
      providerAccessPoints:{ollama:provider}});
    save('manus-agent-store',{currentSessionId:owner,sessions:[
      {id:owner,title:'Event identity A',status:'idle',timestamp},
      {id:other,title:'Event identity B',status:'idle',timestamp:timestamp-1},
    ]});
    save('manus-task-queue-store',{runnerEnabled:true,tasks:[]});
    const legacy=(sessionId:string,detail:string)=>({
      id:legacyId,sessionId,type:'tool_result',label:'Result: Utility.wordCount',detail,timestamp,success:true,
    });
    save('manus-transcript-store',{messagesBySession:{},summariesBySession:{},
      eventsBySession:{[owner]:[legacy(owner,'41')],[other]:[legacy(other,'97')]}});
  },{owner,other,provider,timestamp,legacyId});
  // Context-wide fail-closed fallback is registered before navigation and
  // the page-only fake provider. Requests from another page cannot use the
  // fake provider, and same-origin API requests are not static assets.
  await page.context().route('**/*',route=>{
    const request=route.request(),target=new URL(request.url()),method=request.method();
    if(target.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(target.pathname)){
      contextStaticFallbacks++;return route.continue();
    }
    contextBlocked.push(method+' '+target.origin+target.pathname);return route.abort();
  });
  // Only the model's wire responses are scripted; use actual app send,
  // approval, registry, tool, event stream, persistence and result view.
  await page.route('**/*',async route=>{
    const request=route.request(),target=new URL(request.url()),method=request.method();
    if(target.origin!==provider)return route.fallback();
    if(target.search||target.hash||!['/api/tags','/api/chat'].includes(target.pathname)){
      unexpected.push(method+' '+target.origin+target.pathname);return route.fallback();
    }
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(method==='OPTIONS')return route.fulfill({headers,status:204});
    if(method==='GET'&&target.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
    if(method!=='POST'||target.pathname!=='/api/chat'||posts.length>=wire.length){
      unexpected.push(method+' '+target.pathname);return route.fallback();
    }
    posts.push(request.postDataJSON().messages.at(-1).content);
    const content=wire[posts.length-1];
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{role:'assistant',content}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  const timeline=page.getByRole('region',{name:'Run timeline',exact:true});
  const detail=timeline.locator('pre[aria-label="Recorded utility result"]');
  const show=timeline.getByRole('button',{name:'Show recorded result for Utility.wordCount',exact:true});
  type Row={id:string;sessionId:string;type:string;label:string;detail:string;timestamp:number;success?:boolean};
  const stored=():Promise<{events:Record<string,Row[]>;tasks:Array<{sessionId:string;status:string}>}>=>page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
    return {events:read('manus-transcript-store').eventsBySession,tasks:read('manus-task-queue-store').tasks};
  });
  const approve=async(text:string)=>{
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Execute tool Utility.wordCount',{exact:true})).toBeVisible();
    // A later consent can replace the first dialog quickly. Wait for its
    // exact displayed input rather than relying on an intermediate hidden frame.
    await expect.poll(async()=>{
      try{return JSON.parse((await dialog.getByLabel('Exact utility input').textContent({timeout:1000}))!);}
      catch{return undefined;}
    }).toEqual({text});
    await dialog.getByRole('button',{name:/^Allow once/}).click();
  };
  const submit=async(text:string)=>{
    await editor.fill(text);
    await editor.press('Enter');
  };
  const completion=async(answer:string,count:number)=>{
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-index] .prose').getByText(answer,{exact:true}).last()).toBeVisible();
    await expect.poll(async()=>(await stored()).tasks.filter(task=>task.sessionId===owner).map(task=>task.status)).toEqual(Array(count).fill('completed'));
  };
  await submit(objective);
  await approve(phrases[0]);
  await approve(phrases[1]);
  await completion(firstAnswer,1);
  expect(posts).toEqual([expect.stringContaining(objective),'Observation: 2','Observation: 3']);
  await submit(followUp);
  await approve(phrases[2]);
  await completion(secondAnswer,2);
  expect(posts).toEqual([expect.stringContaining(objective),'Observation: 2','Observation: 3',
    expect.stringContaining(followUp),'Observation: 4']);
  const snapshot=await stored();
  const events=snapshot.events[owner],results=events.filter(record=>record.type==='tool_result'&&record.label==='Result: Utility.wordCount');
  const calls=events.filter(record=>record.type==='tool_call'&&record.label==='Tool: Utility.wordCount');
  expect(results.map(record=>record.detail)).toEqual(['41','2','3','4']);
  expect(calls.map(record=>JSON.parse(record.detail).text)).toEqual(phrases);
  expect(results[0].id).toBe(legacyId);
  expect(results.every(record=>record.sessionId===owner&&record.timestamp===timestamp&&record.success===true)).toBe(true);
  expect(calls.every(record=>record.sessionId===owner&&record.timestamp===timestamp)).toBe(true);
  expect(new Set(events.map(record=>record.id)).size).toBe(events.length);
  const parseAccepted=(record:Row)=>{
    const prefix='run_event:';
    expect(record.id.startsWith(prefix)).toBe(true);
    const tuple:unknown=JSON.parse(record.id.slice(prefix.length));
    if(!Array.isArray(tuple)||tuple.length!==2)throw Error('Expected an exact run/ordinal tuple.');
    const [runId,ordinal]=tuple;
    expect(typeof runId).toBe('string');
    expect(runId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(Number.isSafeInteger(ordinal)).toBe(true);
    expect(ordinal).toBeGreaterThanOrEqual(0);
    return {runId:runId as string,ordinal:ordinal as number};
  };
  const toolIds=[calls[0],results[1],calls[1],results[2],calls[2],results[3]].map(parseAccepted);
  const firstRun=toolIds[0].runId,secondRun=toolIds[4].runId;
  expect(firstRun).not.toBe(secondRun);
  expect(toolIds.slice(0,4).map(identity=>identity.runId)).toEqual(Array(4).fill(firstRun));
  expect(toolIds.slice(4).map(identity=>identity.runId)).toEqual(Array(2).fill(secondRun));
  // Inspect every actual accepted record, leaving only the existing queue
  // runner notices and untouched seeded legacy row out of the new ID format.
  const accepted=events.filter(record=>record.id!==legacyId
    && !(record.type==='orchestrator_event'&&record.label==='Queue Runner')).map(parseAccepted);
  const first=accepted.filter(identity=>identity.runId===firstRun);
  const second=accepted.filter(identity=>identity.runId===secondRun);
  expect(first.length).toBeGreaterThan(4);
  expect(second.length).toBeGreaterThan(2);
  expect(accepted.map(identity=>identity.runId)).toEqual([...Array(first.length).fill(firstRun),...Array(second.length).fill(secondRun)]);
  for(const run of [first,second]){
    expect(run[0].ordinal).toBe(0);
    for(let i=1;i<run.length;i++)expect(run[i].ordinal).toBeGreaterThan(run[i-1].ordinal);
  }
  for(const run of [toolIds.slice(0,4),toolIds.slice(4)]){
    for(let i=1;i<run.length;i++)expect(run[i].ordinal).toBeGreaterThan(run[i-1].ordinal);
  }
  expect(snapshot.events[other]).toEqual([{id:legacyId,sessionId:other,type:'tool_result',label:'Result: Utility.wordCount',
    detail:'97',timestamp,success:true}]);
  // The latest genuinely recorded result remains expandable. The exact
  // stored earlier results survive even outside the live eight-row view.
  await show.first().click();
  await expect(detail).toHaveText('4');
  const select=async(id:string)=>{
    await page.locator('[data-session-id="'+id+'"]').click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await select(other);
  await expect(detail).toHaveCount(0);
  await show.click();
  await expect(detail).toHaveText('97');
  await select(owner);
  await expect(detail).toHaveCount(0);
  await page.reload();
  await expect(show.first()).toBeVisible();
  await expect(detail).toHaveCount(0);
  await show.first().click();
  await expect(detail).toHaveText('4');
  expect(await stored()).toEqual(snapshot);
  expect(posts).toHaveLength(5);
  expect(contextStaticFallbacks).toBeGreaterThan(0);
  expect(contextBlocked).toEqual([]);
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});

// Real normal UI and tool/permission/transcript path, with only synthetic
// local model wire responses. The exact daily native suite remains a
// separate genuine-Qwen check. Exercise a growing same-session feed and
// timeline before a final Deny; no test scroll or hidden duplicate reads.
test.describe('normal conversation readability',()=>{
test.use({serviceWorkers:'block'});
for (const [width,height] of [[1720,980],[1280,640]]) {
  test(`same-session direct, Allow and Deny leave the actual chat denial readable at ${width}x${height}`,async({page})=>{
    test.setTimeout(60_000);
    await page.setViewportSize({width,height});
    const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
    const provider='http://127.0.0.1:11981';
    const direct='/text What is six times seven? Answer with only the number.';
    const allowText='copper hummingbird flies over seven green hills.';
    const denyText='silver fox crosses river.';
    const suffix=' Use exactly one Action and JSON Action Input first. Wait for the actual tool observation before the Final Answer.';
    const allowTask='Use Utility.wordCount on this text: '+allowText+suffix;
    const denyTask='Use Utility.wordCount to count the words in: '+denyText+suffix;
    const denial='Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped.';
    const posts:string[]=[],unexpected:string[]=[],errors:string[]=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.addInitScript(baseUrl=>{
      localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
        onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
        modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:4096,temperature:0},
        providerAccessPoints:{ollama:baseUrl},
      }}));
    },provider);
    await page.route('**/*',async route=>{
      const req=route.request(),target=new URL(req.url());
      if(target.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
      if(target.origin!==provider||target.search!==''||!['/api/chat','/api/tags'].includes(target.pathname)){
        unexpected.push(req.method()+' '+target.origin+target.pathname);return route.abort();
      }
      const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(req.method()==='OPTIONS')return route.fulfill({headers:cors,status:204});
      if(req.method()==='GET'&&target.pathname==='/api/tags')return route.fulfill({headers:cors,json:{models:[{name:'fixture'}]}});
      if(req.method()!=='POST'||target.pathname!=='/api/chat'||posts.length>=4){
        unexpected.push('unexpected local model request');return route.abort();
      }
      const body=req.postDataJSON();
      expect(body.model).toBe("fixture");
      const last:string=body.messages.at(-1).content;
      posts.push(last);
      const action=(text:string)=>'Thought: Count the words.\nAction: Utility.wordCount\nAction Input: '+JSON.stringify({text});
      let content:string;
      switch(posts.length){
        case 1:
          expect(last).toContain('What is six times seven?');content='42';break;
        case 2:
          expect(last).toContain(allowTask);content=action(allowText);break;
        case 3:
          expect(last).toMatch(/\nObservation: 7$/);expect(body.format).toEqual({type:'integer'});content='7';break;
        case 4:
          expect(last).toContain(denyTask);content=action(denyText);break;
        default:throw Error('Unexpected local model request');
      }
      return route.fulfill({headers:{...cors,'content-type':'application/x-ndjson'},
        body:JSON.stringify({done:false,message:{role:'assistant',content}})+'\n'+JSON.stringify({done:true})+'\n'});
    });
    await page.goto(url);
    const composer=page.getByPlaceholder('Describe your next objective...');
    const send=page.getByRole('button',{name:'Send objective'});
    const dialog=page.getByRole('dialog',{name:'Permission Required'});
    // Geometry only. Report the exact failing category in browser results,
    // not a global text matcher, intersection-only visibility, or auto-scroll.
    const fullHit=async(target:import('@playwright/test').Locator)=>{
      if(await target.count()!==1)return {category:'missing-or-ambiguous',ancestor:'none',edge:'none',fitsFeed:null,atTail:null};
      return target.evaluate(el=>{
        // Test-only, bounded failure clues. Never return coordinates, an
        // arbitrary ancestor label or hidden text. Full-hit threshold below
        // is identical to R2 (including all four inset corners and center).
        const r=el.getBoundingClientRect();
        const row=el.closest('[data-index][data-message-id]');
        const feed=row?.parentElement?.parentElement??null;
        const stage=el.closest('.workspace-stage');
        const fitsFeed=feed?r.width<=feed.clientWidth&&r.height<=feed.clientHeight:null;
        const atTail=feed?feed.scrollHeight-feed.scrollTop-feed.clientHeight<=2:null;
        const result=(category:string,ancestor='none',edge='none')=>({category,ancestor,edge,fitsFeed,atTail});
        const edges=(left:boolean,top:boolean,right:boolean,bottom:boolean)=>{
          const set=[left?'left':'',top?'top':'',right?'right':'',bottom?'bottom':''].filter(Boolean);
          return set.length>1?'multiple':set[0]||'none';
        };
        const classifyAncestor=(p:Element)=>p===feed?'feed':p===feed?.parentElement?'middle':p===stage?'stage':'other';
        if(!el.isConnected||document.hidden||!document.hasFocus())return result('inactive');
        if(row&&(!feed||!stage||!feed.isConnected||!stage.isConnected||!stage.contains(feed)||!feed.contains(row)||
          document.querySelectorAll('.workspace-stage').length!==1))return result('owner-refused');
        if(r.width<=0||r.height<=0)return result('zero');
        if(r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight)
          return result('viewport-clipped','viewport',edges(r.left<0,r.top<0,r.right>innerWidth,r.bottom>innerHeight));
        let l=0,t=0,rt=innerWidth,b=innerHeight,clippedBy='none',clippedEdge='none';
        for(let p:Element|null=el;p;p=p.parentElement){
          const s=getComputedStyle(p),q=p.getBoundingClientRect();
          if(p.hasAttribute('hidden')||p.hasAttribute('inert')||p.getAttribute('aria-hidden')==='true'||
             s.display==='none'||s.visibility!=='visible'||Number(s.opacity)<=0)return result('ancestor-hidden',classifyAncestor(p));
          if(p===el)continue;
          const x=q.left+p.clientLeft,y=q.top+p.clientTop;
          if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowX)){l=Math.max(l,x);rt=Math.min(rt,x+p.clientWidth);}
          if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
          const edge=edges(r.left<l,r.top<t,r.right>rt,r.bottom>b);
          if(edge!=='none'&&clippedBy==='none'){clippedBy=classifyAncestor(p);clippedEdge=edge;}
        }
        if(r.left<l||r.right>rt||r.top<t||r.bottom>b)return result('ancestor-clipped',clippedBy,clippedEdge);
        const x=Math.min(6,r.width/4),y=Math.min(6,r.height/4);
        const points=[[r.left+x,r.top+y],[r.right-x,r.top+y],[r.left+x,r.bottom-y],[r.right-x,r.bottom-y],
          [(r.left+r.right)/2,(r.top+r.bottom)/2]];
        return result(points.every(([px,py])=>{const h=document.elementFromPoint(px,py);return !!h&&(h===el||el.contains(h));})
          ?'full-hit':'probe-covered');
      });
    };
    const hit=async(target:import('@playwright/test').Locator,phase='normal control')=>
      await expect.poll(()=>fullHit(target),{message:phase+' must be fully visible in the owned feed or composer'}).toMatchObject({category:'full-hit'});
    const submit=async(text:string)=>{
      await hit(composer);await hit(send);
      await composer.fill(text);
      await hit(composer);await hit(send);
      await composer.press('Enter');
      await expect(composer).toHaveValue('');
    };
    type Msg={id:string;role:string;source?:string;content:string;taskId?:string};
    type Ev={sessionId:string;type:string;label:string;detail?:string;success?:boolean};
    const snapshot=()=>page.evaluate(()=>{
      const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
      const transcript=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      const sessionId=state?.currentSessionId as string;
      return {sessionId,unique:typeof sessionId==='string'&&state.sessions.filter((s:{id:string})=>s.id===sessionId).length===1,
        msgs:(transcript?.messagesBySession?.[sessionId]||[]) as Msg[],events:(transcript?.eventsBySession?.[sessionId]||[]) as Ev[]};
    });
    const ownedParagraph=async(message:Msg,expectedSession:string,phase:string)=>{
      expect(message.id).toMatch(/^msg_\d{1,20}_[a-z0-9]{1,6}$/);
      const exactOwner=async()=>{
        const live=await snapshot();
        expect(live.sessionId).toBe(expectedSession);expect(live.unique).toBe(true);
        expect(live.msgs.filter(m=>m.id===message.id)).toEqual([message]);
      };
      await exactOwner();
      const row=page.locator('[data-index][data-message-id="'+message.id+'"]');
      const prose=row.locator('.prose'),paragraph=prose.locator(':scope > p');
      await expect(row).toHaveCount(1);await expect(prose).toHaveCount(1);
      await expect(prose.locator(':scope > *')).toHaveCount(1);await expect(paragraph).toHaveCount(1);
      await hit(prose,phase+' prose');await hit(paragraph,phase+' paragraph');
      // The exact row rather than RunTimeline's normal duplicate, and only
      // after the whole field and paragraph are visible, without test scroll.
      await exactOwner();
      expect(await paragraph.innerText()).toBe(message.content);
      await hit(prose,phase+' prose after read');await hit(paragraph,phase+' paragraph after read');await exactOwner();
    };
    await submit(direct);
    await expect.poll(async()=> (await snapshot()).msgs.filter(m=>m.role==='assistant'&&m.content==='42').length).toBe(1);
    const first=await snapshot();
    expect(first.unique).toBe(true);
    await ownedParagraph(first.msgs.find(m=>m.role==='assistant'&&m.content==='42')!,first.sessionId,'direct answer');
    await submit(allowTask);
    await expect(dialog).toBeVisible();
    const allowPreview=dialog.getByLabel('Exact utility input');
    await hit(allowPreview);expect(JSON.parse(await allowPreview.innerText())).toEqual({text:allowText});
    const allow=dialog.getByRole('button',{name:/^Allow once/});await hit(allow);await allow.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async()=> (await snapshot()).msgs.filter(m=>m.role==='assistant'&&m.content==='7').length).toBe(1);
    const approved=await snapshot();
    expect(approved.sessionId).toBe(first.sessionId);expect(approved.unique).toBe(true);
    await ownedParagraph(approved.msgs.find(m=>m.role==='assistant'&&m.content==='7')!,first.sessionId,'approved answer');
    expect(approved.events.slice(first.events.length).filter(e=>e.type==='tool_result'&&e.success===true&&e.label==='Result: Utility.wordCount')).toHaveLength(1);
    expect(posts).toHaveLength(3);
    await submit(denyTask);
    await expect(dialog).toBeVisible();
    const denyPreview=dialog.getByLabel('Exact utility input');
    await hit(denyPreview);expect(JSON.parse(await denyPreview.innerText())).toEqual({text:denyText});
    const deny=dialog.getByRole('button',{name:/^Deny/});await hit(deny);await deny.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async()=> (await snapshot()).msgs.filter(m=>m.role==='system'&&m.source==='diagnostic'&&m.content===denial).length).toBe(1);
    const completed=await snapshot();
    expect(completed.sessionId).toBe(first.sessionId);expect(completed.unique).toBe(true);
    const added=completed.msgs.slice(approved.msgs.length);
    expect(added.map(m=>[m.role,m.source,m.content])).toEqual([['user','composer',denyTask],['system','diagnostic',denial]]);
    const deniedEvents=completed.events.slice(approved.events.length).filter(e=>['tool_call','tool_result','error','final_answer'].includes(e.type));
    expect(deniedEvents.map(e=>e.type)).toEqual(['tool_call','tool_result','error']);
    expect(deniedEvents[0]).toMatchObject({sessionId:first.sessionId,label:'Tool: Utility.wordCount'});
    expect(JSON.parse(deniedEvents[0].detail!)).toEqual({text:denyText});
    expect(deniedEvents[1]).toMatchObject({sessionId:first.sessionId,label:'Result: Utility.wordCount',success:false,detail:'Error: Permission denied for Utility.wordCount'});
    expect(deniedEvents[2]).toMatchObject({sessionId:first.sessionId,detail:denial});
    await ownedParagraph(added[1],first.sessionId,'terminal denial');
    await hit(composer);await hit(send);
    expect((await snapshot()).msgs).toEqual(completed.msgs);
    expect(posts).toHaveLength(4);
    expect(unexpected).toEqual([]);expect(errors).toEqual([]);
  });
}

test('ordinary chat preserves earlier reader scroll while an actual task completes',async({page})=>{
  test.setTimeout(60_000);
  await page.setViewportSize({width:1720,height:980});
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
  const provider='http://127.0.0.1:11981',owner='reader-follow-fixture',other='reader-follow-other';
  const task='/text Give one short answer about the synthetic test.';
  let release!:()=>void,posts=0;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const external:string[]=[];
  await page.addInitScript(({baseUrl,owner,other})=>{
    const stamp=Date.now(),save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
    save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:4096,temperature:0},providerAccessPoints:{ollama:baseUrl}});
    save('manus-agent-store',{sessions:[
      {id:owner,title:'Reader scroll fixture',status:'completed',timestamp:stamp},
      {id:other,title:'Other reader fixture',status:'idle',timestamp:stamp-1},
    ],currentSessionId:owner});
    save('manus-transcript-store',{messagesBySession:{[owner]:Array.from({length:24},(_,i)=>({
      id:'reader-history-'+i,role:'assistant',source:'agent',timestamp:stamp+i-1000,
      content:('History '+i+' — a deliberately long synthetic conversation paragraph. ').repeat(12),
    }))},eventsBySession:{},summariesBySession:{}});
  },{baseUrl:provider,owner,other});
  await page.route('**/*',async route=>{
    const req=route.request(),target=new URL(req.url());
    if(target.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    if(target.origin!==provider||target.search!==''||!['/api/chat','/api/tags'].includes(target.pathname)){
      external.push(req.method()+' '+target.origin);return route.abort();
    }
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&target.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
    if(req.method()!=='POST'||target.pathname!=='/api/chat'||posts!==0){external.push('unexpected request');return route.abort();}
    const body=req.postDataJSON();expect(body.model).toBe('fixture');
    posts++;expect(body.messages.at(-1).content).toContain('Give one short answer');
    await gate;
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},
      body:JSON.stringify({done:false,message:{role:'assistant',content:'Synthetic reader result'}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  try{
    await page.goto(url);
    const tail=page.locator('[data-index][data-message-id="reader-history-23"]');
    await expect(tail).toHaveCount(1);
    const feed=await tail.locator('xpath=../..').elementHandle();
    if(!feed)throw Error('Expected current measured message feed');
    const geometry=()=>feed.evaluate((el,expectedOwner)=>{
      const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
      const stages=document.querySelectorAll('.workspace-stage'),stage=stages.length===1?stages[0]:null;
      if(!el.isConnected||!stage?.isConnected||!stage.contains(el)||document.hidden||
        state?.currentSessionId!==expectedOwner||!Array.isArray(state?.sessions)||
        state.sessions.filter((s:{id:string})=>s.id===expectedOwner).length!==1)throw Error('Replaced owned feed');
      const r=el.getBoundingClientRect(),delta=el.scrollHeight-el.scrollTop-el.clientHeight;
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {tail:delta<=2,far:delta>100,hit:!!hit&&el.contains(hit)};
    },owner);
    await expect.poll(geometry).toMatchObject({tail:true,hit:true});
    const composer=page.getByPlaceholder('Describe your next objective...');
    await composer.fill(task);await composer.press('Enter');
    await expect.poll(()=>posts).toBe(1);
    await expect.poll(geometry).toMatchObject({tail:true,hit:true});
    const box=await feed.boundingBox();if(!box)throw Error('Expected visible owned feed');
    // Real reader input, not evaluator scrolling. It must win while the
    // actual task is still waiting for the synthetic local model response.
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.wheel(0,-3200);
    await expect.poll(geometry).toMatchObject({far:true,hit:true});
    const earlier=await geometry();expect(earlier.tail).toBe(false);
    release();
    await expect.poll(()=>page.evaluate(owner=>{
      const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      return (t?.messagesBySession?.[owner]||[]).filter((m:{role:string;content:string})=>m.role==='assistant'&&m.content==='Synthetic reader result').length;
    },owner)).toBe(1);
    // Let ordinary result and virtualizer measurement updates commit, then
    // verify the same owned feed has not returned to the tail.
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const after=await geometry();
    expect(after.far).toBe(true);expect(after.tail).toBe(false);expect(after.hit).toBe(true);
    expect(posts).toBe(1);expect(external).toEqual([]);

    // A latest-message control is a separate explicit reader recovery path.
    // The preceding result already proved that ordinary follow did not
    // override the user's earlier-reading position.
    const latest=page.getByRole('button',{name:'Go to latest messages',exact:true});
    const settle=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const savedState=()=>page.evaluate(({owner,other})=>{
      const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
      const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
      if(state?.currentSessionId!==owner||state.sessions.filter((s:{id:string})=>s.id===owner).length!==1)
        throw Error('Latest reader fixture owner replaced');
      return {transcript:read('manus-transcript-store'),queue:read('manus-task-queue-store'),
        approvals:read('manus-approval-store')?.requests||[],
        draft:localStorage.getItem('manus-composer-draft-v2:session:'+owner),
        otherDraft:localStorage.getItem('manus-composer-draft-v2:session:'+other)};
    },{owner,other});
    await expect.poll(async()=>(await savedState()).queue?.tasks?.filter((q:{sessionId:string;status:string})=>q.sessionId===owner&&q.status==='completed').length).toBe(1);
    await settle();
    const baseline=await savedState();
    const records=baseline.transcript.messagesBySession[owner] as {id:string;role:string;source:string;content:string}[];
    const message=records.at(-1)!;
    expect(message).toMatchObject({role:'assistant',source:'agent',content:'Synthetic reader result'});
    expect(message.id).toMatch(/^msg_\d{1,20}_[a-z0-9]{1,6}$/);
    expect(records.filter(m=>m.id===message.id)).toEqual([message]);
    const fullLatestHit=async(target:import('@playwright/test').Locator,kind:'button'|'row')=>{
      if(await target.count()!==1)return false;
      return target.evaluate((el,{owner,kind})=>{
        const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
        const stages=document.querySelectorAll('.workspace-stage'),stage=stages.length===1?stages[0]:null;
        if(!stage?.isConnected||!el.isConnected||!stage.contains(el)||document.hidden||!document.hasFocus()||
          state?.currentSessionId!==owner||state.sessions.filter((s:{id:string})=>s.id===owner).length!==1)return false;
        const row=el.closest('[data-index][data-message-id]');
        const strip=kind==='button'?el.parentElement:null;
        const feed=strip?strip.previousElementSibling:row?.parentElement?.parentElement;
        if(!feed?.isConnected||!stage.contains(feed)||kind==='button'&&
          (!strip||strip.getAttribute('data-latest-messages-controls')!=='true'||strip.parentElement!==feed.parentElement)||
          kind==='row'&&(!row||!feed.contains(row)))return false;
        const vv=window.visualViewport;
        if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return false;
        const r=el.getBoundingClientRect();
        let l=0,t=0,rt=vv?Math.min(innerWidth,vv.width):innerWidth,b=vv?Math.min(innerHeight,vv.height):innerHeight;
        if(r.width<=0||r.height<=0)return false;
        for(let p:Element|null=el;p;p=p.parentElement){
          const s=getComputedStyle(p),q=p.getBoundingClientRect();
          if(p.hasAttribute('hidden')||p.hasAttribute('inert')||p.getAttribute('aria-hidden')==='true'||
            s.display==='none'||s.visibility!=='visible'||Number(s.opacity)<=0)return false;
          if(p===el)continue;
          const x=q.left+p.clientLeft,y=q.top+p.clientTop;
          if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowX)){l=Math.max(l,x);rt=Math.min(rt,x+p.clientWidth);}
          if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
        }
        if(![l,t,rt,b,r.left,r.right,r.top,r.bottom].every(Number.isFinite)||r.left<l||r.right>rt||r.top<t||r.bottom>b)return false;
        const x=Math.min(6,r.width/4),y=Math.min(6,r.height/4);
        return [[r.left+x,r.top+y],[r.right-x,r.top+y],[r.left+x,r.bottom-y],[r.right-x,r.bottom-y],
          [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([px,py])=>{const hit=document.elementFromPoint(px,py);return !!hit&&el.contains(hit);});
      },{owner,kind});
    };
    await expect.poll(()=>fullLatestHit(latest,'button')).toBe(true);
    // A script-synthesized click is not the reader's navigation.
    await latest.evaluate(el=>(el as HTMLButtonElement).click());await settle();
    expect(await geometry()).toMatchObject({far:true,tail:false,hit:true});
    // Retire the actual pre-dispatch owner with a same-task ABA between
    // trusted React capture and bubble. The old click may not resume.
    const oldButton=await latest.elementHandle();
    if(!oldButton)throw Error('Missing exact latest control');
    await oldButton.evaluate(async(el,{owner,other})=>{
      const modulePath='/src/store/useAgentStore.ts';
      const {useAgentStore}=await import(modulePath);
      el.addEventListener('click',event=>{
        if(!event.isTrusted||!el.isConnected||useAgentStore.getState().currentSessionId!==owner)return;
        useAgentStore.setState({currentSessionId:other});
        useAgentStore.setState({currentSessionId:owner});
        el.setAttribute('data-fixture-latest-owner-aba','observed');
      },{capture:true,once:true});
    },{owner,other});
    await expect.poll(()=>fullLatestHit(latest,'button')).toBe(true);
    await oldButton.click();
    expect(await oldButton.getAttribute('data-fixture-latest-owner-aba')).toBe('observed');
    await settle();
    expect(await geometry()).toMatchObject({far:true,tail:false,hit:true});
    expect(await savedState()).toEqual(baseline);
    // A fresh genuine click is a distinct user action. No evaluator scroll.
    await expect.poll(()=>fullLatestHit(latest,'button')).toBe(true);
    await latest.click();
    await expect.poll(geometry).toMatchObject({tail:true,hit:true});
    const row=page.locator('[data-index][data-message-id="'+message.id+'"]');
    const prose=row.locator('.prose'),paragraph=prose.locator(':scope > p');
    await expect(row).toHaveCount(1);await expect(prose).toHaveCount(1);
    await expect(prose.locator(':scope > *')).toHaveCount(1);await expect(paragraph).toHaveCount(1);
    await expect.poll(()=>fullLatestHit(prose,'row')).toBe(true);
    await expect.poll(()=>fullLatestHit(paragraph,'row')).toBe(true);
    expect(await savedState()).toEqual(baseline);
    expect(await paragraph.innerText()).toBe(message.content);
    await expect.poll(()=>fullLatestHit(prose,'row')).toBe(true);
    await expect.poll(()=>fullLatestHit(paragraph,'row')).toBe(true);
    expect(await savedState()).toEqual(baseline);
    expect(posts).toBe(1);expect(external).toEqual([]);
  }finally{release();}
});
});


// A paired observation of ordinary follow versus explicit earlier reading,
// on the same genuine composer/tool/permission path with only synthetic
// local-model wire responses. Diagnostic geometry is categorical, never a
// reason to change the product policy or an authority to read hidden output.
test.describe('ordinary feed follow and reader-away across a permission/viewport transition',()=>{
  test.use({serviceWorkers:'block'});
  for(const reader of ['follow','earlier'] as const){
    test(`current ${reader} feed retains its own intent through a real compact Deny`,async({page},testInfo)=>{
      test.setTimeout(60_000);
      await page.setViewportSize({width:1720,height:980});
      const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
      const provider='http://127.0.0.1:11981',owner='paired-feed-synthetic-owner';
      const direct='/text What is six times seven? Answer with only the number.';
      const allowText='copper hummingbird flies over seven green hills.',denyText='silver fox crosses river.';
      const suffix=' Use exactly one Action and JSON Action Input first. Wait for the actual tool observation before the Final Answer.';
      const allowTask='Use Utility.wordCount on this text: '+allowText+suffix;
      const denyTask='Use Utility.wordCount to count the words in: '+denyText+suffix;
      const denial='Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped.';
      const posts:string[]=[],unexpected:string[]=[],pageErrors:string[]=[];
      page.on('pageerror',()=>pageErrors.push('page-error'));
      let release!:()=>void;
      const denyGate=new Promise<void>(resolve=>{release=resolve;});
      await page.addInitScript(({provider,owner})=>{
        const stamp=Date.now(),save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
        save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
          modelConfig:{provider:'ollama',model:'fixture',baseUrl:provider,maxTokens:4096,temperature:0},providerAccessPoints:{ollama:provider}});
        save('manus-agent-store',{sessions:[{id:owner,title:'Paired synthetic feed',status:'completed',timestamp:stamp}],currentSessionId:owner});
        save('manus-transcript-store',{messagesBySession:{[owner]:Array.from({length:16},(_,i)=>({
          id:'paired-history-'+i,role:'assistant',source:'agent',timestamp:stamp-1000+i,
          content:('Synthetic history '+i+' — ordinary conversation and changing line measurements. ').repeat(i%2===0?10:4),
        }))},eventsBySession:{},summariesBySession:{}});
      },{provider,owner});
      await page.route('**/*',async route=>{
        const req=route.request(),target=new URL(req.url());
        if(target.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
        if(target.origin!==provider||target.search!==''||!['/api/chat','/api/tags'].includes(target.pathname)){
          unexpected.push('outside-fixture');return route.abort();
        }
        const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
        if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
        if(req.method()==='GET'&&target.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
        if(req.method()!=='POST'||target.pathname!=='/api/chat'||posts.length>=4){
          unexpected.push('unexpected-model-request');return route.abort();
        }
        const body=req.postDataJSON(),last:string=body.messages.at(-1).content;
        expect(body.model).toBe('fixture');posts.push(last);
        const propose=(text:string)=>'Thought: Count the words.\nAction: Utility.wordCount\nAction Input: '+JSON.stringify({text});
        let content:string;
        switch(posts.length){
          case 1:expect(last).toContain('What is six times seven?');content='42';break;
          case 2:expect(last).toContain(allowTask);content=propose(allowText);break;
          case 3:expect(last).toMatch(/\nObservation: 7$/);expect(body.format).toEqual({type:'integer'});content='7';break;
          case 4:expect(last).toContain(denyTask);content=propose(denyText);await denyGate;break;
          default:throw Error('Unexpected fixture request');
        }
        return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},
          body:JSON.stringify({done:false,message:{role:'assistant',content}})+'\n'+JSON.stringify({done:true})+'\n'});
      });
      type Msg={id:string;role:string;source?:string;content:string;taskId?:string};
      type Ev={sessionId:string;type:string;label:string;detail?:string;success?:boolean};
      type Task={id:string;sessionId:string;status:string;attempts:number};
      const snapshot=()=>page.evaluate(owner=>{
        const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
        const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
        const q=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state;
        const stages=document.querySelectorAll('.workspace-stage');
        if(state?.currentSessionId!==owner||!Array.isArray(state.sessions)||
          state.sessions.filter((s:{id:string})=>s.id===owner).length!==1||stages.length!==1||!stages[0].isConnected||document.hidden)
          throw Error('Current synthetic feed owner refused');
        return {msgs:(t?.messagesBySession?.[owner]||[]) as Msg[],events:(t?.eventsBySession?.[owner]||[]) as Ev[],
          tasks:(q?.tasks||[]).filter((task:Task)=>task.sessionId===owner) as Task[]};
      },owner);
      const fullControl=async(target:Locator)=>{
        if(await target.count()!==1)return false;
        return target.evaluate((el,owner)=>{
          const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
          if(!el.isConnected||document.hidden||!document.hasFocus()||state?.currentSessionId!==owner||
            !Array.isArray(state.sessions)||state.sessions.filter((s:{id:string})=>s.id===owner).length!==1||
            document.querySelectorAll('.workspace-stage').length!==1)return false;
          const vv=window.visualViewport,r=el.getBoundingClientRect();
          if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return false;
          let l=0,t=0,rt=vv?Math.min(innerWidth,vv.width):innerWidth,b=vv?Math.min(innerHeight,vv.height):innerHeight;
          if(r.width<=0||r.height<=0)return false;
          for(let p:Element|null=el,depth=0;p;p=p.parentElement){
            if(++depth>128)return false;
            const s=getComputedStyle(p),q=p.getBoundingClientRect();
            if(p.hasAttribute('hidden')||p.hasAttribute('inert')||p.getAttribute('aria-hidden')==='true'||
               s.display==='none'||s.visibility!=='visible'||!Number.isFinite(Number(s.opacity))||Number(s.opacity)<=0)return false;
            if(p===el)continue;
            const x=q.left+p.clientLeft,y=q.top+p.clientTop;
            if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowX)){l=Math.max(l,x);rt=Math.min(rt,x+p.clientWidth);}
            if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
          }
          if(![l,t,rt,b,r.left,r.top,r.right,r.bottom].every(Number.isFinite)||r.left<l||r.top<t||r.right>rt||r.bottom>b)return false;
          const x=Math.min(6,r.width/4),y=Math.min(6,r.height/4);
          return [[r.left+x,r.top+y],[r.right-x,r.top+y],[r.left+x,r.bottom-y],[r.right-x,r.bottom-y],
            [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([px,py])=>{const hit=document.elementFromPoint(px,py);return !!hit&&el.contains(hit);});
        },owner);
      };
      const hit=async(target:Locator)=>expect.poll(()=>fullControl(target)).toBe(true);
      let boundFeed:Awaited<ReturnType<Locator['elementHandle']>>=null;
      const rowLocator=(id:string)=>{
        expect(id).toMatch(/^msg_\d{1,20}_[a-z0-9]{1,6}$/);
        return page.locator('[data-index][data-message-id="'+id+'"]');
      };
      // Read-only probe until a separate one-shot call explicitly permits a
      // rendered getter. The getter and all of its identity/geometry checks
      // are synchronous in the same owned row, and no text is returned.
      const rowState=async(message:Msg,taskId:string,read:boolean)=>{
        const row=rowLocator(message.id),n=await row.count();
        if(n===0)return 'not-mounted';
        if(n!==1)return 'ambiguous';
        return row.evaluate((el,{owner,id,message,taskId,read,boundFeed})=>{
          const stages=document.querySelectorAll('.workspace-stage'),stage=stages.length===1?stages[0]:null;
          const spacer=el.parentElement,feed=spacer?.parentElement,strip=feed?.nextElementSibling;
          const storedExact=()=>{
            const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
            const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
            const q=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state;
            const msgs=t?.messagesBySession?.[owner],tasks=q?.tasks;
            if(state?.currentSessionId!==owner||!Array.isArray(state.sessions)||
              state.sessions.filter((s:{id:string})=>s.id===owner).length!==1||
              !Array.isArray(msgs)||msgs.length>300||!Array.isArray(tasks)||tasks.length>300||
              typeof taskId!=='string'||!taskId)return false;
            const last=msgs.at(-1),user=msgs.filter((m:Msg)=>m.role==='user').at(-1);
            return last?.id===id&&JSON.stringify(last)===JSON.stringify(message)&&msgs.filter((m:Msg)=>m.id===id).length===1&&
              user?.taskId===taskId&&tasks.filter((t:Task)=>t.id===taskId).length===1&&
              tasks.some((t:Task)=>t.id===taskId&&t.sessionId===owner&&t.attempts===1);
          };
          if(!el.isConnected||!stage?.isConnected||!feed?.isConnected||!stage.contains(feed)||(boundFeed!==null&&feed!==boundFeed)||
             !spacer||spacer.parentElement!==feed||spacer.children.length>256||!strip||
             strip.getAttribute('data-latest-messages-controls')!=='true'||strip.parentElement!==feed.parentElement||
             document.querySelectorAll('[data-latest-messages-controls="true"]').length!==1||!storedExact()||document.hidden||!document.hasFocus()||
             document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]'))return 'owner-refused';
          const fields=el.querySelectorAll('.prose');
          if(fields.length!==1||fields[0].children.length!==1||fields[0].firstElementChild?.tagName!=='P')return 'ambiguous';
          const field=fields[0],paragraph=field.firstElementChild;
          if(!(paragraph instanceof HTMLElement))return 'owner-refused';
          const current=()=>{
            const rows=document.querySelectorAll('[data-index][data-message-id="'+id+'"]');
            return storedExact()&&stage.isConnected&&document.querySelectorAll('.workspace-stage').length===1&&
              document.querySelector('.workspace-stage')===stage&&el.isConnected&&feed.isConnected&&stage.contains(feed)&&
              el.parentElement===spacer&&spacer.parentElement===feed&&feed.nextElementSibling===strip&&strip.isConnected&&
              strip.parentElement===feed.parentElement&&document.querySelectorAll('[data-latest-messages-controls="true"]').length===1&&
              rows.length===1&&rows[0]===el&&el.querySelectorAll('.prose').length===1&&el.querySelector('.prose')===field&&
              field.isConnected&&field.children.length===1&&field.firstElementChild===paragraph&&paragraph.isConnected&&
              !document.hidden&&document.hasFocus()&&!document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]');
          };
          const vv=window.visualViewport;
          if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return 'viewport-unverified';
          const full=(target:Element)=>{
            const r=target.getBoundingClientRect();
            let l=0,t=0,rt=vv?Math.min(innerWidth,vv.width):innerWidth,b=vv?Math.min(innerHeight,vv.height):innerHeight;
            if(r.width<=0||r.height<=0)return false;
            for(let p:Element|null=target,depth=0;p;p=p.parentElement){
              if(++depth>128)return false;
              const s=getComputedStyle(p),q=p.getBoundingClientRect();
              if(p.hasAttribute('hidden')||p.hasAttribute('inert')||p.getAttribute('aria-hidden')==='true'||
                s.display==='none'||s.visibility!=='visible'||!Number.isFinite(Number(s.opacity))||Number(s.opacity)<=0)return false;
              if(p===target)continue;
              const x=q.left+p.clientLeft,y=q.top+p.clientTop;
              if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowX)){l=Math.max(l,x);rt=Math.min(rt,x+p.clientWidth);}
              if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
            }
            if(![l,t,rt,b,r.left,r.top,r.right,r.bottom].every(Number.isFinite)||r.left<l||r.top<t||r.right>rt||r.bottom>b)return false;
            const x=Math.min(6,r.width/4),y=Math.min(6,r.height/4);
            return [[r.left+x,r.top+y],[r.right-x,r.top+y],[r.left+x,r.bottom-y],[r.right-x,r.bottom-y],
              [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([px,py])=>{const h=document.elementFromPoint(px,py);return !!h&&target.contains(h);});
          };
          if(!current())return 'owner-refused';
          if(!full(field)||!full(paragraph))return 'not-full-hit';
          if(!current())return 'owner-refused';
          if(!read)return 'full-hit';
          const matches=paragraph.innerText===message.content; // sole rendered getter
          if(!current()||!full(field)||!full(paragraph)||!current())return 'post-read-refused';
          return matches?'visible-exact':'visible-mismatch';
        },{owner,id:message.id,message,taskId,read,boundFeed});
      };
      const ownedVisible=async(message:Msg,expectedTask?:string)=>{
        const first=await snapshot(),taskId=first.msgs.filter(m=>m.role==='user').at(-1)?.taskId;
        if(typeof taskId!=='string'||!taskId||expectedTask!==undefined&&taskId!==expectedTask)throw Error('Exact latest task identity unavailable');
        const current=async()=>{
          const live=await snapshot();
          expect(live.msgs.at(-1)).toEqual(message);expect(live.msgs.filter(m=>m.id===message.id)).toEqual([message]);
          expect(live.msgs.filter(m=>m.role==='user').at(-1)?.taskId).toBe(taskId);
          expect(live.tasks.filter(t=>t.id===taskId)).toMatchObject([{sessionId:owner,attempts:1}]);
        };
        await current();await expect.poll(()=>rowState(message,taskId,false)).toBe('full-hit');
        await current();expect(await rowState(message,taskId,true)).toBe('visible-exact');
        await expect.poll(()=>rowState(message,taskId,false)).toBe('full-hit');await current();
      };
      await page.goto(url);
      const composer=page.getByPlaceholder('Describe your next objective...'),send=page.getByRole('button',{name:'Send objective'});
      const dialog=page.getByRole('dialog',{name:'Permission Required'});
      const submit=async(text:string)=>{
        await hit(composer);await hit(send);await composer.fill(text);await hit(composer);await hit(send);
        await composer.press('Enter');
      };
      const exactAnswer=async(answer:string)=>{
        await expect.poll(async()=>(await snapshot()).msgs.filter(m=>m.role==='assistant'&&m.content===answer).length).toBe(1);
        const message=(await snapshot()).msgs.find(m=>m.role==='assistant'&&m.content===answer)!;
        await ownedVisible(message);return message;
      };
      try{
        await submit(direct);await exactAnswer('42');
        await expect.poll(async()=>(await snapshot()).tasks.map(t=>[t.status,t.attempts])).toEqual([['completed',1]]);
        const afterDirect=await snapshot();
        await submit(allowTask);await expect(dialog).toBeVisible();
        const allowPreview=dialog.getByLabel('Exact utility input');await hit(allowPreview);
        expect(JSON.parse(await allowPreview.innerText())).toEqual({text:allowText});
        const allow=dialog.getByRole('button',{name:/^Allow once/});await hit(allow);await allow.click();
        await expect(dialog).toHaveCount(0);
        const approvedMessage=await exactAnswer('7'),approved=await snapshot();
        expect(approved.events.slice(afterDirect.events.length).filter(e=>e.type==='tool_result'&&e.success===true&&e.label==='Result: Utility.wordCount')).toHaveLength(1);
        await expect.poll(async()=>(await snapshot()).tasks.map(t=>[t.status,t.attempts])).toEqual([['completed',1],['completed',1]]);
        expect(posts).toHaveLength(3);
        const feed=await rowLocator(approvedMessage.id).locator('xpath=../..').elementHandle();
        if(!feed)throw Error('Current measured feed unavailable');
        boundFeed=feed;
        // Geometry only. Internal numeric stamps never leave this closure;
        // no product ref/store patch, no scroll or focus setter, no getter of
        // a message or editor value. Bound lifetime and every observer read.
        const observer=await feed.evaluateHandle((el,owner)=>{
          if(!(el instanceof HTMLElement))throw Error('Feed element refused');
          const stage=el.closest('.workspace-stage'),strip=el.nextElementSibling,spacer=el.firstElementChild;
          if(!stage||!strip||!(spacer instanceof HTMLElement)||strip.getAttribute('data-latest-messages-controls')!=='true')throw Error('Feed structure refused');
          const current=()=>{
            const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
            return el.isConnected&&spacer.isConnected&&strip.isConnected&&stage.isConnected&&el.firstElementChild===spacer&&
              spacer.parentElement===el&&el.nextElementSibling===strip&&strip.parentElement===el.parentElement&&stage.contains(el)&&
              document.querySelectorAll('.workspace-stage').length===1&&document.querySelector('.workspace-stage')===stage&&
              document.querySelectorAll('[data-latest-messages-controls="true"]').length===1&&!document.hidden&&
              state?.currentSessionId===owner&&Array.isArray(state.sessions)&&state.sessions.filter((s:{id:string})=>s.id===owner).length===1;
          };
          type Stamp={top:number;content:number;height:number;width:number;virtual:number;range:string};
          type Outer={window:number[];chain:{el:Element;x:number;y:number}[]};
          const outerStamp=():Outer|null=>{
            const vv=window.visualViewport;
            if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return null;
            const values=[scrollX,scrollY,innerWidth,innerHeight,document.documentElement.clientWidth,document.documentElement.clientHeight,
              ...(vv?[vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale]:[])];
            const chain:Outer['chain']=[];
            for(let p=el.parentElement,depth=0;p;p=p.parentElement){
              if(++depth>128||!p.isConnected)return null;
              chain.push({el:p,x:p.scrollLeft,y:p.scrollTop});
            }
            if(!values.every(n=>Number.isFinite(n)&&Math.abs(n)<=100_000_000)||
               !chain.every(p=>[p.x,p.y].every(n=>Number.isFinite(n)&&Math.abs(n)<=100_000_000)))return null;
            return {window:values,chain};
          };
          const sameOuter=(a:Outer,b:Outer)=>a.window.length===b.window.length&&a.window.every((n,i)=>n===b.window[i])&&
            a.chain.length===b.chain.length&&a.chain.every((p,i)=>p.el===b.chain[i].el&&p.x===b.chain[i].x&&p.y===b.chain[i].y);
          const exactLatest=(button:Element)=>current()&&strip.querySelectorAll('button').length===1&&strip.querySelector('button')===button&&
            button instanceof HTMLButtonElement&&button.isConnected&&button.parentElement===strip&&!button.disabled;
          const latestStamp=(button:Element)=>{
            if(!exactLatest(button)||document.hidden||!document.hasFocus()||document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]'))return null;
            const outer=outerStamp();if(!outer)return null;
            const vv=window.visualViewport,r=button.getBoundingClientRect();
            let l=0,t=0,rt=vv?Math.min(innerWidth,vv.width):innerWidth,b=vv?Math.min(innerHeight,vv.height):innerHeight;
            if(r.width<=0||r.height<=0)return null;
            for(let p:Element|null=button,depth=0;p;p=p.parentElement){
              if(++depth>128)return null;
              const s=getComputedStyle(p),q=p.getBoundingClientRect();
              if(p.hasAttribute('hidden')||p.hasAttribute('inert')||p.getAttribute('aria-hidden')==='true'||
                s.display==='none'||s.visibility!=='visible'||!Number.isFinite(Number(s.opacity))||Number(s.opacity)<=0)return null;
              if(p===button)continue;
              const x=q.left+p.clientLeft,y=q.top+p.clientTop;
              if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowX)){l=Math.max(l,x);rt=Math.min(rt,x+p.clientWidth);}
              if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
            }
            const box=[r.left,r.top,r.right,r.bottom];
            if(![l,t,rt,b,...box].every(Number.isFinite)||r.left<l||r.top<t||r.right>rt||r.bottom>b)return null;
            const x=Math.min(6,r.width/4),y=Math.min(6,r.height/4);
            if(![[r.left+x,r.top+y],[r.right-x,r.top+y],[r.left+x,r.bottom-y],[r.right-x,r.bottom-y],
              [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([px,py])=>{const h=document.elementFromPoint(px,py);return !!h&&button.contains(h);}))return null;
            return {box,outer};
          };
          const counts={samples:0,scrollEvents:0,resizeEvents:0,sameSizeUp:0,changedSizeUp:0,down:0,rangeChanges:0,
            readerAway:0,readerToward:0,readerOther:0,invalid:0};
          let previous:Stamp|null=null,latest:Stamp|null=null,frameStamp:Stamp|null=null,stableFrames=0;
          let retired=false,expired=false,stopped=false,frame=0,readerStart:{stamp:Stamp;away:number;outer:Outer}|null=null;
          let trustedLatest:{button:Element;listener:EventListener;observed:boolean;accepted:boolean}|null=null;
          const started=performance.now();
          const measure=():Stamp|null=>{
            const r=spacer.getBoundingClientRect(),values=[el.scrollTop,el.scrollHeight,el.clientHeight,el.clientWidth,r.height];
            if(!values.every(n=>Number.isFinite(n)&&Math.abs(n)<=100_000_000)||values[2]<=0||values[3]<=0||values[1]<values[2]||
               values[0]<0||values[0]>values[1]-values[2]+1||r.height<0||spacer.children.length>256)return null;
            const indexes=Array.from(spacer.children).map(node=>node.getAttribute('data-index'));
            if(indexes.some(i=>i===null||!/^(0|[1-9]\d{0,4})$/.test(i)))return null;
            return {top:values[0],content:values[1],height:values[2],width:values[3],virtual:values[4],range:indexes.join(',')};
          };
          const stop=()=>{
            if(stopped)return;
            stopped=true;cancelAnimationFrame(frame);resize.disconnect();
            if(trustedLatest)trustedLatest.button.removeEventListener('click',trustedLatest.listener,true);
            el.removeEventListener('scroll',onScroll);el.removeEventListener('wheel',onWheel,true);
            el.removeEventListener('keydown',onKey,true);el.removeEventListener('pointerdown',onPointer,true);
            el.removeEventListener('touchstart',onTouch,true);
          };
          const sample=(kind:'scroll'|'resize'|'frame'|'summary')=>{
            if(stopped)return;
            if(!current()){retired=true;stop();return;}
            if(counts.samples>=4096||performance.now()-started>45_000){expired=true;stop();return;}
            counts.samples++;
            if(kind==='scroll')counts.scrollEvents++;
            if(kind==='resize')counts.resizeEvents++;
            const stamp=measure();latest=stamp;
            if(!stamp){counts.invalid++;previous=null;frameStamp=null;stableFrames=0;return;}
            if(kind==='frame'){
              const sameFrame=frameStamp&&stamp.top===frameStamp.top&&stamp.content===frameStamp.content&&
                stamp.height===frameStamp.height&&stamp.width===frameStamp.width&&stamp.virtual===frameStamp.virtual&&stamp.range===frameStamp.range;
              stableFrames=sameFrame?Math.min(3,stableFrames+1):1;frameStamp=stamp;
            }
            if(previous){
              const same=stamp.content===previous.content&&stamp.height===previous.height&&stamp.width===previous.width&&stamp.virtual===previous.virtual;
              if(stamp.top<previous.top-1){if(same)counts.sameSizeUp++;else counts.changedSizeUp++;}
              if(stamp.top>previous.top+1)counts.down++;
              if(stamp.range!==previous.range)counts.rangeChanges++;
            }
            previous=stamp;
          };
          const surface=(target:EventTarget|null)=>{
            if(!current()||!(target instanceof Element)||!el.contains(target))return false;
            for(let node:Element|null=target,depth=0;node&&node!==el;node=node.parentElement){
              if(++depth>128)return false;
              const style=getComputedStyle(node);
              if(/^(auto|scroll|overlay)$/.test(style.overflowY)&&node.scrollHeight>node.clientHeight+1)return false;
            }
            return true;
          };
          const readerBudget=()=>{
            if(counts.readerAway+counts.readerToward+counts.readerOther>=4096||
              performance.now()-started>45_000){expired=true;stop();return false;}
            return true;
          };
          const onScroll=()=>sample('scroll');
          const onWheel=(event:WheelEvent)=>{
            if(stopped||!event.isTrusted||event.ctrlKey||!event.deltaY||!surface(event.target)||!readerBudget())return;
            if(event.deltaY<0)counts.readerAway++;else counts.readerToward++;
          };
          const onKey=(event:KeyboardEvent)=>{
            if(stopped||!event.isTrusted||!surface(event.target)||!(event.target instanceof Element)||
               event.target.closest('button,a,input,textarea,select,[contenteditable]')||!readerBudget())return;
            if(['Home','PageUp','ArrowUp'].includes(event.key)||event.key===' '&&event.shiftKey)counts.readerAway++;
            else if(['End','PageDown','ArrowDown',' '].includes(event.key))counts.readerToward++;
          };
          const onPointer=(event:PointerEvent)=>{
            if(stopped||!event.isTrusted||event.target!==el||!event.isPrimary||event.button!==0||!current())return;
            const r=el.getBoundingClientRect(),left=r.left+el.clientLeft;
            if(event.clientX>=r.left&&event.clientX<r.right&&event.clientY>=r.top&&event.clientY<r.bottom&&
              (event.clientX<left||event.clientX>=left+el.clientWidth)&&readerBudget())counts.readerOther++;
          };
          const onTouch=(event:TouchEvent)=>{
            if(!stopped&&event.isTrusted&&surface(event.target)&&readerBudget())counts.readerOther++;
          };
          const resize=new ResizeObserver(()=>sample('resize'));
          const tick=()=>{sample('frame');if(!stopped)frame=requestAnimationFrame(tick);};
          el.addEventListener('scroll',onScroll,{passive:true});el.addEventListener('wheel',onWheel,{capture:true,passive:true});
          el.addEventListener('keydown',onKey,{capture:true,passive:true});el.addEventListener('pointerdown',onPointer,{capture:true,passive:true});
          el.addEventListener('touchstart',onTouch,{capture:true,passive:true});resize.observe(el);resize.observe(spacer);
          sample('summary');if(!stopped)frame=requestAnimationFrame(tick);
          return {summary:()=>{
            sample('summary');
            const stamp=latest,remaining=stamp?stamp.content-stamp.height-stamp.top:null;
            return {...counts,retired,expired,current:!stopped&&current(),valid:!!stamp,
              tail:remaining!==null&&remaining<=2,far:remaining!==null&&remaining>100};
          },point:()=>{
            if(stopped||!current()||!document.hasFocus())return null;
            const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
            const hit=document.elementFromPoint(x,y),vv=window.visualViewport;
            if(vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return null;
            if(![x,y].every(Number.isFinite)||x<0||y<0||x>=(vv?Math.min(innerWidth,vv.width):innerWidth)||
               y>=(vv?Math.min(innerHeight,vv.height):innerHeight)||!surface(hit))return null;
            return {x,y}; // only to issue the genuine wheel; never in a typed receipt
          },primeReader:()=>{
            const stamp=measure();
            if(stopped||!current()||!stamp||!frameStamp||stableFrames<3||stamp.top!==frameStamp.top||stamp.content!==frameStamp.content||
              stamp.height!==frameStamp.height||stamp.width!==frameStamp.width||stamp.virtual!==frameStamp.virtual||stamp.range!==frameStamp.range||
              stamp.content-stamp.height-stamp.top>2)return false;
            const outer=outerStamp();if(!outer)return false;
            readerStart={stamp,away:counts.readerAway,outer};return true;
          },readerMovedUp:()=>{
            const now=measure(),start=readerStart,outer=outerStamp();
            return !stopped&&current()&&!!now&&!!start&&!!outer&&sameOuter(start.outer,outer)&&counts.readerAway>start.away&&now.top<start.stamp.top-1&&
              now.height===start.stamp.height&&now.width===start.stamp.width&&now.content-now.height-now.top>100;
          },latestControl:(button:Element)=>!stopped&&exactLatest(button),
          armLatest:(button:Element)=>{
            if(stopped||trustedLatest)return false;
            const before=latestStamp(button);if(!before)return false;
            const receipt={button,listener:null as unknown as EventListener,observed:false,accepted:false};
            receipt.listener=(event:Event)=>{
              receipt.observed=true;
              const after=latestStamp(button);
              receipt.accepted=event.isTrusted&&event.currentTarget===button&&event.target instanceof Node&&button.contains(event.target)&&
                trustedLatest===receipt&&!stopped&&!!after&&sameOuter(before.outer,after.outer)&&before.box.every((v,i)=>v===after.box[i]);
            };
            trustedLatest=receipt;
            button.addEventListener('click',receipt.listener,{capture:true,once:true,passive:true});
            return true;
          },latestClickVerified:(button:Element)=>!stopped&&exactLatest(button)&&trustedLatest?.button===button&&
            trustedLatest.observed&&trustedLatest.accepted,stop};
        },owner);
        const summary=()=>observer.evaluate(o=>o.summary());
        const point=()=>observer.evaluate(o=>o.point());
        const settle=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))));
        try{
          await expect.poll(summary).toMatchObject({current:true,retired:false,expired:false,valid:true,tail:true});
          await submit(denyTask);await expect.poll(()=>posts.length).toBe(4);
          await expect(dialog).toHaveCount(0);
          await expect.poll(summary).toMatchObject({current:true,valid:true,tail:true});
          if(reader==='earlier'){
            await settle();const from=await point();if(!from)throw Error('Owned nonnested reader surface unavailable');
            await page.mouse.move(from.x,from.y);
            await expect.poll(()=>observer.evaluate(o=>o.primeReader())).toBe(true);
            const same=await point();if(!same||same.x!==from.x||same.y!==from.y)throw Error('Reader surface moved before wheel');
            await page.mouse.wheel(0,-3200);
            await expect.poll(summary).toMatchObject({current:true,valid:true,far:true,tail:false});
            await expect.poll(()=>observer.evaluate(o=>o.readerMovedUp())).toBe(true);
            expect((await summary()).readerAway).toBeGreaterThan(0);
          }
          release();await expect(dialog).toBeVisible();
          await page.setViewportSize({width:1280,height:640});
          const denyPreview=dialog.getByLabel('Exact utility input');await hit(denyPreview);
          expect(JSON.parse(await denyPreview.innerText())).toEqual({text:denyText});
          const deny=dialog.getByRole('button',{name:/^Deny/});await hit(deny);await deny.click();
          await expect(dialog).toHaveCount(0);
          await expect.poll(async()=>(await snapshot()).msgs.filter(m=>m.role==='system'&&m.source==='diagnostic'&&m.content===denial).length).toBe(1);
          await expect.poll(async()=>(await snapshot()).tasks.map(t=>[t.status,t.attempts])).toEqual([['failed',1],['completed',1],['completed',1]]);
          const complete=await snapshot(),added=complete.msgs.slice(approved.msgs.length);
          expect(complete.tasks[0].id).toBe(added[0]?.taskId);
          expect(added.map(m=>[m.role,m.source,m.content])).toEqual([['user','composer',denyTask],['system','diagnostic',denial]]);
          const deniedEvents=complete.events.slice(approved.events.length).filter(e=>['tool_call','tool_result','error','final_answer'].includes(e.type));
          expect(deniedEvents.map(e=>e.type)).toEqual(['tool_call','tool_result','error']);
          expect(deniedEvents[0]).toMatchObject({sessionId:owner,label:'Tool: Utility.wordCount'});
          expect(JSON.parse(deniedEvents[0].detail!)).toEqual({text:denyText});
          expect(deniedEvents[1]).toMatchObject({sessionId:owner,label:'Result: Utility.wordCount',success:false,detail:'Error: Permission denied for Utility.wordCount'});
          expect(deniedEvents[2]).toMatchObject({sessionId:owner,detail:denial});expect(posts).toHaveLength(4);
          await settle();
          const observation=await summary();
          const denialTask=added[0].taskId;if(typeof denialTask!=='string'||!denialTask)throw Error('Current denial task identity unavailable');
          const beforeRead=await rowState(added[1],denialTask,false);
          testInfo.annotations.push({type:'ordinary-feed-observation',description:JSON.stringify({reader,beforeRead,...observation})});
          expect(observation).toMatchObject({current:true,retired:false,expired:false,valid:true});
          expect(observation.resizeEvents).toBeGreaterThan(0);
          if(reader==='follow'){
            expect(observation.readerAway+observation.readerToward+observation.readerOther).toBe(0);
            // No assertion that a passive equal-size upward event occurred:
            // it is a bounded clue, not a diagnosis or a hidden state read.
            await ownedVisible(added[1],denialTask);await expect.poll(summary).toMatchObject({current:true,valid:true,tail:true});
          }else{
            expect(observation.readerAway).toBeGreaterThan(0);
            expect(observation).toMatchObject({far:true,tail:false});
            expect(['not-mounted','not-full-hit']).toContain(beforeRead); // no hidden read
            const latest=page.getByRole('button',{name:'Go to latest messages',exact:true});
            await hit(latest);
            const button=await latest.elementHandle();if(!button)throw Error('Exact latest control unavailable');
            try{
              expect(await observer.evaluate((o,button)=>o.latestControl(button),button)).toBe(true);
              const beforeClick=await summary();expect(beforeClick).toMatchObject({current:true,far:true});
              await hit(latest);expect(await observer.evaluate((o,button)=>o.latestControl(button),button)).toBe(true);
              expect(await observer.evaluate((o,button)=>o.armLatest(button),button)).toBe(true);
              await button.click(); // separate trusted reader navigation
              expect(await observer.evaluate((o,button)=>o.latestClickVerified(button),button)).toBe(true);
              await expect.poll(summary).toMatchObject({current:true,valid:true,tail:true});
              expect((await summary()).down).toBeGreaterThan(beforeClick.down);
            }finally{await button.dispose();}
            await ownedVisible(added[1],denialTask);
          }
          await hit(composer);await hit(send);
          await expect.poll(summary).toMatchObject({current:true,retired:false,expired:false,valid:true,tail:true});
          const final=await snapshot();
          expect(final.msgs).toEqual(complete.msgs);expect(final.tasks).toEqual(complete.tasks);
          expect(posts).toHaveLength(4);expect(unexpected).toEqual([]);expect(pageErrors).toEqual([]);
        }finally{await observer.evaluate(o=>o.stop());await observer.dispose();await feed.dispose();}
      }finally{release();}
    });
  }
});
