import {expect,test} from '@playwright/test';

const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
const origin=new URL(url).origin;
const provider='http://127.0.0.1:11988';

// This is a fixture transport browser regression, NOT real Qwen evidence.
// The fixture proposes the real scoped tool, never computes or returns the answer.
test('explicit verified local note lookup is distinct from model reporting, consented, persistent and private',async({page})=>{
  const title='PRIVATE-LOCAL-LOOKUP-NOTE',storedId='memory:local-lookup-fixture';
  const digits='0051739201',body='Locker code: '+digits+'.\nOther private synthetic content.';
  const objective='Look up the exact locker code locally without model reporting. Reply with only the digits.';
  const chats:Array<Array<{role:string;content:string}>>=[];
  const references:string[]=[];const unexpected:string[]=[];let observationRequests=0;
  await page.addInitScript(({provider,title,storedId,body})=>{
    const seed=(key:string,state:object)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({version:0,state}));};
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'memory-fixture',baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}});
    seed('manus-workspace-index',{documents:[{id:storedId,source:'memory',title,content:body,updatedAt:1}]});
  },{provider,title,storedId,body});
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==provider){unexpected.push(req.method());return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'memory-fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat'){unexpected.push(req.method());return route.abort();}
    const messages=req.postDataJSON().messages as Array<{role:string;content:string}>;
    chats.push(messages);
    if(messages.some(m=>m.content.startsWith('Observation:'))){observationRequests++;return route.abort();}
    let answer='Final Answer: Ordinary follow-up.';
    if(messages[0]?.content.includes('**Memory.readNote**')){
      const ref=/exact opaque reference ID: "([a-f0-9-]{36})"/.exec(messages.at(-1)?.content||'')?.[1];
      if(!ref){unexpected.push('missing-note-reference');return route.abort();}
      references.push(ref);
      answer='Action: Memory.readNote\nAction Input: '+JSON.stringify({id:ref});
    }
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  const picker=page.getByLabel('Attach a memory note');
  const indicator=page.getByRole('button',{name:'Remove selected note',exact:true});
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  const badge=page.getByText('Verified local note lookup · not model-generated',{exact:true});
  const selectAndSend=async()=>{
    await picker.selectOption(storedId);
    await expect(picker).toHaveValue(storedId);
    await expect(indicator).toBeVisible();
    await composer.fill(objective);
    await composer.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText(title);
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText('ollama/memory-fixture ('+provider+')');
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText('note text will not be sent back to the model');
    await expect(dialog.getByText(/Read the selected memory note/)).not.toContainText('Approve only if you trust that service with the text.');
    expect(await dialog.getByLabel('Exact memory note text').textContent()).toBe(body);
    await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
  };
  await composer.fill(objective);
  await composer.press('Enter');
  await expect(page.getByText('Select a memory note and enable tools for an exact local lookup.',{exact:true})).toBeVisible();
  expect(chats).toHaveLength(0);

  await selectAndSend();
  expect(chats).toHaveLength(1);
  await dialog.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText(/Permission not granted for Memory.readNote/).first()).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(indicator).toHaveCount(0);
  await expect(picker).toHaveValue('');
  await expect(badge).toHaveCount(0);
  expect(chats).toHaveLength(1);
  await selectAndSend();
  expect(chats).toHaveLength(2);
  expect(references).toHaveLength(2);
  expect(references[0]).not.toBe(references[1]);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(badge).toBeVisible();
  await expect(page.getByText(digits,{exact:true})).toBeVisible();
  expect(chats).toHaveLength(2); // proposal only, no second model/report request
  expect(observationRequests).toBe(0);
  for(const hidden of [digits,body,title,storedId])expect(JSON.stringify(chats)).not.toContain(hidden);

  const readTranscript=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-transcript-store')!).state);
  await expect.poll(async()=>Object.values((await readTranscript()).messagesBySession as Record<string,Array<Record<string,unknown>>>).flat()
    .filter(m=>m.source==='verified-note-lookup').length).toBe(1);
  const saved=await readTranscript();
  const localResult=Object.values(saved.messagesBySession as Record<string,Array<Record<string,unknown>>>).flat().find(m=>m.source==='verified-note-lookup');
  expect(localResult).toMatchObject({role:'assistant',content:digits,source:'verified-note-lookup',privateNoteTask:true});
  expect(JSON.stringify(saved.eventsBySession)).toContain('Verified local note lookup');
  const readIndex=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.filter((d:{source:string})=>d.source==='session'));
  await expect.poll(async()=>JSON.stringify(await readIndex())).toContain('Private note-task answer kept in the conversation.');
  const sessionIndex=await readIndex();
  for(const hidden of [digits,body,title,storedId,...references]){
    expect(JSON.stringify(saved.eventsBySession)).not.toContain(hidden);
    expect(JSON.stringify(saved.summariesBySession)).not.toContain(hidden);
    expect(JSON.stringify(sessionIndex)).not.toContain(hidden);
  }
  await page.reload();
  await expect(badge).toBeVisible();
  await expect(page.getByText(digits,{exact:true})).toBeVisible();
  expect(chats).toHaveLength(2);
  await composer.fill('Reply with an ordinary greeting.');
  await composer.press('Enter');
  await expect(page.getByText('Ordinary follow-up.',{exact:true}).first()).toBeVisible();
  expect(chats).toHaveLength(3);
  for(const hidden of [digits,body,title,storedId,...references,'**Memory.readNote**',objective])expect(JSON.stringify(chats[2])).not.toContain(hidden);
  expect(observationRequests).toBe(0);
  expect(unexpected).toEqual([]);
});
