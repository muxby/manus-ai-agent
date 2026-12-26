import { test, expect } from '@playwright/test';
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
  await feedA.evaluate(el=>{el.scrollTop=el.scrollHeight;});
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
  await feedA.evaluate(el=>{el.scrollTop=el.scrollHeight;});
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
