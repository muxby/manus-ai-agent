import {expect,test,type Page} from '@playwright/test';
const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
const origin=new URL(url).origin;
const provider='http://127.0.0.1:11988';
const privateText='MEMORY-PRIVATE-FIXTURE 42 <img src="/invalid" /> اردو';
async function settings(page:Page) {
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'Memory & Storage',exact:true}).click();
}
test('local note CRUD survives reload without fake storage, model access or unrelated deletion', async({page})=>{
  const external:string[]=[];
  const localChats:unknown[]=[];
  let localRequests=0;
  await page.route('**/*',route=>{
    const request=route.request(), u=new URL(request.url());
    if(u.origin===origin) return route.continue();
    if(u.origin===provider) {
      localRequests++;
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(request.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(request.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'memory-fixture'}]}});
      if(request.method()==='POST'&&u.pathname==='/api/chat'){
        localChats.push(request.postDataJSON());
        return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:'Final Answer: Ordinary fixture response.'}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    external.push(request.method());return route.abort();
  });
  await page.addInitScript(provider=>{
    const seed=(key:string,state:object)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({version:0,state}));};
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:'ollama',model:'memory-fixture',baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}});
    seed('manus-workspace-index',{documents:[{id:'file:unrelated',source:'file',title:'Other index',content:'OTHER_PAYLOAD',updatedAt:1}]});
  },provider);
  await page.goto(url); await settings(page);
  const manager=page.getByRole('group',{name:'Manage manual memory notes'});
  await expect(page.getByText('0 notes · 0 bytes')).toBeVisible();
  await expect(page.getByText('1 other saved search record')).toBeVisible();
  await expect(page.getByRole('button',{name:/Clear Vectors|Vacuum DB|Export Sessions|Clear Artifacts/})).toHaveCount(0);
  await manager.getByLabel('Memory title').fill('Synthetic note');
  await manager.getByLabel('Memory text').fill('🍎'.repeat(1025));
  await manager.getByRole('button',{name:'Add memory note'}).click();
  await expect(manager.getByRole('status')).toHaveText(/4 KiB/);
  await manager.getByLabel('Memory text').fill(privateText);
  await manager.getByRole('button',{name:'Add memory note'}).click();
  await expect(manager.getByRole('status')).toHaveText('Memory note added.');
  await expect(manager.locator('img')).toHaveCount(0);
  await expect(manager.getByText(privateText,{exact:true})).toBeVisible();
  const expectedBytes=Buffer.byteLength('Synthetic note')+Buffer.byteLength(privateText);
  await expect(page.getByText('1 note · '+expectedBytes+' bytes')).toBeVisible();
  expect(localRequests).toBe(0);
  await page.getByRole('button',{name:'Back to workspace'}).click();
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Reply with an ordinary greeting.');
  await composer.press('Enter');
  await expect(page.getByText('Ordinary fixture response.',{exact:true}).first()).toBeVisible();
  expect(localChats).toHaveLength(1);
  expect(JSON.stringify(localChats)).not.toContain('MEMORY-PRIVATE-FIXTURE');
  expect(JSON.stringify(localChats)).not.toContain('Synthetic note');
  expect(JSON.stringify(localChats)).not.toContain('Memory.readNote');
  const otherRecords=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.filter((d:{source:string})=>d.source!=='memory'));
  const preserved=await otherRecords();
  expect(preserved.map((d:{id:string})=>d.id)).toContain('file:unrelated');
  expect(preserved).toHaveLength(2); // completed ordinary task has its own session index record
  const noteID=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.find((d:{source:string})=>d.source==='memory').id);
  await page.reload();await settings(page);
  const note=manager.getByRole('article',{name:'Synthetic note'});
  await expect(note.getByText(privateText,{exact:true})).toBeVisible();
  await note.getByRole('button',{name:'Edit',exact:true}).click();
  await manager.getByLabel('Memory text').fill('Edited local text');
  await manager.getByRole('button',{name:'Save changes'}).click();
  await expect(note.getByText('Edited local text',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.find((d:{source:string})=>d.source==='memory').id)).toBe(noteID);
  await note.getByRole('button',{name:'Remove',exact:true}).click();
  await note.getByRole('button',{name:'Keep note'}).click();
  await expect(note).toBeVisible();
  await note.getByRole('button',{name:'Remove',exact:true}).click();
  await note.getByRole('button',{name:'Confirm removal'}).click();
  await expect(note).toHaveCount(0);
  await page.reload();await settings(page);
  await expect(page.getByText('No manual memory notes saved.')).toBeVisible();
  await expect(page.getByText('2 other saved search records')).toBeVisible();
  const after=await otherRecords();
  // The normal session index refresh runs on reload and renews updatedAt. Its
  // identity, text and all other fields must match, and file records stay exact.
  const withoutSessionRefresh=(rows:Array<Record<string,unknown>>)=>rows.map(row=>row.source==='session'
    ? {...row,updatedAt:0}:row);
  expect(withoutSessionRefresh(after)).toEqual(withoutSessionRefresh(preserved));
  expect(external).toEqual([]);
});

for (const decision of ['allow','deny'] as const) {
  test(`selected memory note reaches only explicit local consent: ${decision}`,async({page})=>{
    const noteTitle='NOTE-TITLE-PRIVATE-02',storedId='memory:stored-private-identity';
    const requests: Array<Array<{role:string;content:string}>>=[];
    let reference='';
    await page.addInitScript(({provider,noteTitle,storedId,privateText})=>{
      localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
        modelConfig:{provider:'ollama',model:'memory-fixture',baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}}}));
      localStorage.setItem('manus-workspace-index',JSON.stringify({version:0,state:{documents:[
        {id:storedId,source:'memory',title:noteTitle,content:privateText,updatedAt:1},
        {id:'memory:unselected',source:'memory',title:'Other note',content:'UNSELECTED-NOTE-SECRET',updatedAt:1},
      ]}}));
    },{provider,noteTitle,storedId,privateText});
    await page.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin===origin)return route.continue();
      if(u.origin!==provider)return route.abort();
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'memory-fixture'}]}});
      if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
      const messages=req.postDataJSON().messages;requests.push(messages);
      const last=messages.at(-1).content;
      let answer='Final Answer: Ordinary follow-up.';
      if(last.startsWith('Observation:'))answer='Final Answer: Selected note verified. '+privateText;
      else if(messages[0].content.includes('**Memory.readNote**')) {
        reference=/exact opaque reference ID: "([a-f0-9-]{36})"/.exec(last)?.[1] || '';
        if(!reference)return route.abort();
        answer='Action: Memory.readNote\nAction Input: '+JSON.stringify({id:reference});
      }
      return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
        JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n'});
    });
    await page.goto(url);
    const notePicker=page.getByLabel('Attach a memory note');
    const selectedIndicator=page.getByRole('button',{name:'Remove selected note',exact:true});
    await notePicker.selectOption(storedId);
    await expect(notePicker).toHaveValue(storedId);
    await expect(selectedIndicator).toBeVisible();
    const composer=page.getByPlaceholder('Describe your next objective...');
    await composer.fill('Use the attached note to verify its text.');
    await composer.press('Enter');
    const dialog=page.getByRole('dialog',{name:'Permission Required'});
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText(noteTitle);
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText('ollama/memory-fixture ('+provider+')');
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText('The loopback Ollama service may forward requests.');
    await expect(dialog.getByText(/Read the selected memory note/)).toContainText('Manus does not independently verify where inference runs.');
    expect(await dialog.getByLabel('Exact memory note text').textContent()).toBe(privateText);
    await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
    expect(requests).toHaveLength(1);
    expect(reference).not.toBe(storedId);
    expect(JSON.stringify(requests)).not.toContain(noteTitle);
    expect(JSON.stringify(requests)).not.toContain('MEMORY-PRIVATE-FIXTURE');
    expect(JSON.stringify(requests)).not.toContain(storedId);
    if(decision==='deny'){
      await dialog.getByRole('button',{name:/^Deny/}).click();
      await expect(page.getByText(/Permission not granted for Memory.readNote/).first()).toBeVisible();
      expect(requests).toHaveLength(1);

      // Native PR23 failed on the immediate same-note retry after Deny.
      // Require a fresh controlled picker selection, not a retained option.
      const deniedReference=reference;
      await expect(dialog).toHaveCount(0);
      await expect(notePicker).toHaveValue('');
      await expect(selectedIndicator).toHaveCount(0);
      await notePicker.selectOption(storedId);
      await expect(notePicker).toHaveValue(storedId);
      await expect(selectedIndicator).toBeVisible();
      await composer.fill('/solo Use Memory.readNote on the selected memory note. Verify its text.');
      await composer.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/Read the selected memory note/)).toContainText(noteTitle);
      await expect(dialog.getByText(/Read the selected memory note/)).toContainText('ollama/memory-fixture ('+provider+')');
      await expect(dialog.getByText(/Read the selected memory note/)).toContainText('The loopback Ollama service may forward requests.');
      await expect(dialog.getByText(/Read the selected memory note/)).toContainText('Manus does not independently verify where inference runs.');
      expect(await dialog.getByLabel('Exact memory note text').textContent()).toBe(privateText);
      await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
      expect(requests).toHaveLength(2);
      expect(reference).not.toBe(deniedReference);
      expect(reference).toMatch(/^[a-f0-9-]{36}$/);
      const beforeConsent=JSON.stringify(requests[1]);
      expect(beforeConsent).not.toContain(deniedReference);
      expect(beforeConsent).not.toContain(noteTitle);
      expect(beforeConsent).not.toContain('MEMORY-PRIVATE-FIXTURE');
      expect(beforeConsent).not.toContain(storedId);
      await dialog.getByRole('button',{name:/^Allow once/}).click();
      await expect(page.getByText('Selected note verified. '+privateText,{exact:true}).first()).toBeVisible();
      expect(requests).toHaveLength(3);
      expect(JSON.parse(requests[2].at(-1)!.content.replace(/^Observation: /,''))).toMatchObject({title:noteTitle,text:privateText});

      // A missing selection must not escalate an explicit note request into
      // ordinary model inference or a different tool consent dialog.
      await expect(notePicker).toHaveValue('');
      await expect(selectedIndicator).toHaveCount(0);
      await composer.fill('/solo Use Memory.readNote on the selected memory note.');
      await composer.press('Enter');
      await expect.poll(()=>page.evaluate(()=>{
        const state=JSON.parse(localStorage.getItem('manus-transcript-store')!).state;
        return Object.values(state.eventsBySession).flat().some((event:any)=>event.type==='error'
          && event.detail==='Select a memory note in the composer before requesting Memory.readNote.');
      })).toBe(true);
      expect(requests).toHaveLength(3);
      await expect(dialog).toHaveCount(0);
      return;
    }
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText('Selected note verified. '+privateText,{exact:true}).first()).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(JSON.parse(requests[1].at(-1)!.content.replace(/^Observation: /,''))).toMatchObject({title:noteTitle,text:privateText});
    expect(JSON.stringify(requests)).not.toContain('UNSELECTED-NOTE-SECRET');
    await expect.poll(()=>page.evaluate(()=>Object.values(JSON.parse(localStorage.getItem('manus-transcript-store')!).state.messagesBySession).flat()
      .filter((message:any)=>message.role==='assistant' && message.privateNoteTask===true).length)).toBe(1);
    const transcript=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-transcript-store')!).state);
    expect(JSON.stringify(transcript.messagesBySession)).toContain('MEMORY-PRIVATE-FIXTURE');
    expect(JSON.stringify(transcript.eventsBySession)).not.toContain('MEMORY-PRIVATE-FIXTURE');
    expect(JSON.stringify(transcript.summariesBySession)).not.toContain('MEMORY-PRIVATE-FIXTURE');
    expect(JSON.stringify(transcript.eventsBySession)).not.toContain(reference);
    const readIndex=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents
      .filter((document:any)=>document.source==='session'));
    await expect.poll(async()=>JSON.stringify(await readIndex())).toContain('Private note-task answer kept in the conversation.');
    const sessionIndex=await readIndex();
    expect(JSON.stringify(sessionIndex)).not.toContain('MEMORY-PRIVATE-FIXTURE');
    await composer.fill('Reply with an ordinary greeting.');
    await composer.press('Enter');
    await expect(page.getByText('Ordinary follow-up.',{exact:true}).first()).toBeVisible();
    expect(requests).toHaveLength(3);
    for(const hidden of ['MEMORY-PRIVATE-FIXTURE',noteTitle,storedId,reference,'**Memory.readNote**'])expect(JSON.stringify(requests[2])).not.toContain(hidden);
  });
}
