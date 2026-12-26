import { expect, test, type Page } from '@playwright/test';

const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const origin = new URL(app).origin;
const provider = 'http://127.0.0.1:11988';
const filename = 'test-note.txt';
const contents = 'LIME-MAPLE-834: Alpine moss grows slowly.';
type Message = { role: string; content: string };
const expired = 'The original attachment selection is no longer available for this task. Select the files again and submit a new task.';
const propose = 'Action: Attachments.readText\nAction Input: '+JSON.stringify({name:filename});

async function open(page: Page, modelProvider:'ollama'|'openai'='ollama') {
  const requests: Message[][] = [];
  const blockedCloud: string[]=[];
  const nonAssetRequests: string[]=[];
  await page.addInitScript(({baseUrl,modelProvider}) => {
    localStorage.setItem('ai-agent-settings', JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:modelProvider,model:'attachment-fixture',baseUrl:modelProvider==='ollama'?baseUrl:'https://api.openai.com/v1',maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:baseUrl},
    }}));
  },{baseUrl:provider,modelProvider});
  await page.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.origin !== origin || !['GET','HEAD'].includes(req.method()) || /^\/api(?:\/|$)/.test(u.pathname)) {
      nonAssetRequests.push(req.method()+' '+u.origin+u.pathname);
    }
    if (u.origin === origin) return route.continue();
    if (u.origin !== provider) {
      if(u.hostname==='api.openai.com')blockedCloud.push(req.method());
      return route.abort();
    }
    const headers = {'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS',
      'access-control-allow-headers':'content-type'};
    if (req.method() === 'OPTIONS') return route.fulfill({headers,status:204});
    if (req.method() === 'GET' && u.pathname === '/api/tags') {
      return route.fulfill({headers,json:{models:[{name:'attachment-fixture'}]}});
    }
    if (req.method() !== 'POST' || u.pathname !== '/api/chat') return route.abort();
    const messages: Message[] = req.postDataJSON().messages;
    requests.push(messages);
    const system = messages[0].content, last = messages.at(-1)!.content;
    const reply = system.includes('You do not have access to tools')
      ? 'Text only has no attachment access.'
      : last.startsWith('Observation:')
        ? 'Final Answer: '+(last.includes(contents) ? contents : 'Unexpected observation without attachment contents.')
        : propose;
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  const attach = async () => page.getByLabel('Attach text files',{exact:true}).setInputFiles({
    name:filename,mimeType:'text/plain',buffer:Buffer.from(contents),
  });
  const submit = async (value: string) => {
    const editor = page.getByPlaceholder('Describe your next objective...');
    await editor.fill(value); await editor.press('Enter');
  };
  return {attach, submit, requests, blockedCloud, nonAssetRequests};
}

for (const consent of ['allow','deny'] as const) {
  test(`selected file stays hidden until approval: ${consent}`, async ({page}) => {
    const {attach,submit,requests} = await open(page);
    await attach();
    await expect(page.getByRole('button',{name:filename,exact:true})).toBeVisible();
    const objectiveMarker='PRIVATE_ATTACHMENT_OBJECTIVE_617';
    const privateObjective=objectiveMarker+': Use Attachments.readText to read test-note.txt and return its exact contents.';
    await submit(privateObjective);
    const dialog = page.getByRole('dialog',{name:'Permission Required'});
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/read “test-note.txt” and send the text to ollama\/attachment-fixture/)).toBeVisible();
    await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
    await expect(dialog.getByText(/The loopback Ollama service may forward requests\./)).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests[0])).toContain(filename);
    expect(JSON.stringify(requests[0])).toContain(objectiveMarker);
    await expect.poll(()=>page.evaluate(({marker,objective})=>{
      const transcript=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      const agent=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
      const queue=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state;
      const index=JSON.parse(localStorage.getItem('manus-workspace-index')||'{}').state;
      const rows=transcript?.messagesBySession?.[agent?.currentSessionId]||[];
      return {
        markedUser: rows.some((row:any)=>row.role==='user'&&row.content===objective&&row.privateFileTask===true),
        sessionTitle:agent?.sessions?.find((row:any)=>row.id===agent?.currentSessionId)?.title,
        taskTitle:queue?.tasks?.find((row:any)=>row.sessionId===agent?.currentSessionId)?.title,
        recentHasMarker:(localStorage.getItem('manus-recent-objectives')||'').includes(marker),
        indexHasMarker:JSON.stringify(index?.documents||[]).includes(marker),
      };
    },{marker:objectiveMarker,objective:privateObjective})).toEqual({
      markedUser:true, sessionTitle:'Selected file task', taskTitle:'Selected file task',
      recentHasMarker:false,indexHasMarker:false,
    });

    expect(JSON.stringify(requests)).not.toContain(contents);
    expect(await page.evaluate(() => localStorage.getItem('manus-task-queue-store'))).not.toContain(contents);
    if (consent==='deny') {
      await dialog.getByRole('button',{name:/^Deny/}).click();
      await expect(page.getByText(/Permission not granted for Attachments.readText/).first()).toBeVisible();
      expect(requests).toHaveLength(1);
    } else {
      await dialog.getByRole('button',{name:/^Allow once/}).click();
      await expect(page.getByText(contents,{exact:true}).first()).toBeVisible();
      expect(requests).toHaveLength(2);
      expect(requests[1].at(-1)!.content).toContain(contents);
      await expect(page.getByRole('button',{name:'Revoke '+filename})).toHaveCount(0);
      // User-visible final remains in its conversation, but raw tool results
      // and derived reasoning/arguments do not enter session activity/search.
      await expect.poll(()=>page.evaluate(value=>{
        const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
        const index=JSON.parse(localStorage.getItem('manus-workspace-index')||'{}').state;
        const rows=Object.values(state?.messagesBySession||{}).flat() as Array<{role:string;content:string;privateFileTask?:boolean}>;
        return {
          final:rows.some(row=>row.role==='assistant'&&row.content===value&&row.privateFileTask===true),
          activityHasBytes:JSON.stringify(state?.eventsBySession||{}).includes(value),
          summaryHasBytes:JSON.stringify(state?.summariesBySession||{}).includes(value),
          indexHasBytes:JSON.stringify(index?.documents||[]).includes(value),
        };
      },contents)).toEqual({final:true,activityHasBytes:false,summaryHasBytes:false,indexHasBytes:false});
      await page.getByTitle('Operations Center',{exact:true}).click();
      await page.getByPlaceholder('Search all transcripts and indexed workspace memory...').fill('LIME-MAPLE-834');
      await expect(page.getByText('No matching messages, events, or summaries.')).toBeVisible();
      await expect(page.getByText('No matching indexed files, sessions, or memory notes.')).toBeVisible();
      await page.getByPlaceholder('Search all transcripts and indexed workspace memory...').fill(objectiveMarker);
      await expect(page.getByText('No matching messages, events, or summaries.')).toBeVisible();
      await expect(page.getByText('No matching indexed files, sessions, or memory notes.')).toBeVisible();
    }
  });
}

test('reloading loses access, and text-only never grants it', async ({page}) => {
  const {attach,submit,requests} = await open(page);
  await page.getByRole('button',{name:'Auto-run On'}).click();
  await attach();
  await submit('Read test-note.txt after this task starts.');
  await expect(page.getByRole('button',{name:'Revoke '+filename})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button',{name:'Auto-run Off'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Revoke '+filename})).toHaveCount(0);
  await page.getByRole('button',{name:'Auto-run Off'}).click();
  // An expired queued File selection is never sent to a provider, even
  // if auto-run is turned on or the old objective appears in saved chat.
  await expect(page.getByText(expired,{exact:false}).first()).toBeVisible();
  await expect(page.getByText('Attach again',{exact:true})).toBeVisible();
  await expect(page.getByTitle('Mark ready to rerun')).toHaveCount(0);
  const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks[0]);
  expect(state.status).toBe('failed');
  expect(state.attempts).toBe(0);
  expect(state.error).toBe(expired);
  expect(requests).toHaveLength(0);
  const eventTypes = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state;
    const events = Object.values(state?.eventsBySession ?? {}).flat() as Array<{type:string}>;
    return events.map(event => event.type);
  });
  expect(eventTypes).not.toContain('tool_call');
  expect(eventTypes).not.toContain('tool_result');
  expect(eventTypes).not.toContain('final_answer');
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  const priorRequests = requests.length;
  await attach();
  await submit('/text Can you read the attached file?');
  await expect(page.getByText('Text only has no attachment access.',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Revoke '+filename})).toHaveCount(0);
  expect(requests).toHaveLength(priorRequests+1);
  expect(JSON.stringify(requests.at(-1))).not.toContain(filename);
  expect(JSON.stringify(requests.at(-1))).not.toContain(contents);
});

test('revoking part of a queued batch stops the original task before inference',async({page})=>{
  const {submit,requests}=await open(page);
  await page.getByRole('button',{name:'Auto-run On'}).click();
  await page.getByLabel('Attach text files',{exact:true}).setInputFiles([
    {name:filename,mimeType:'text/plain',buffer:Buffer.from(contents)},
    {name:'other.txt',mimeType:'text/plain',buffer:Buffer.from('OTHER-FILE-CONTENT')},
  ]);
  await submit('Use the attached files to check both references.');
  await page.getByRole('button',{name:'Revoke '+filename}).click();
  await page.getByRole('button',{name:'Auto-run Off'}).click();
  await expect(page.getByText(expired,{exact:false}).first()).toBeVisible();
  expect(requests).toHaveLength(0);
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
});

async function composerRecords(page:Page) {
  return page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
    return {
      sessions:(read('manus-agent-store')?.sessions||[]).map((s:{id:string})=>s.id),
      currentSessionId:read('manus-agent-store')?.currentSessionId??null,
      tasks:(read('manus-task-queue-store')?.tasks||[]).map((t:{id:string})=>t.id),
      messages:Object.values(read('manus-transcript-store')?.messagesBySession||{}).flat().length,
      recentObjectives:JSON.parse(localStorage.getItem('manus-recent-objectives')||'[]'),
    };
  });
}
const localRequired='Attached files require local Ollama with tools enabled. Select a local model or explicitly use text-only mode.';
const selectionRequired='Select an attachment before sending this file-read request. Your draft is unchanged.';
const readObjective='Use Attachments.readText to read test-note.txt.';

// Seed an old queued composer brief with no File capability, rather than
// submitting through the new preflight. This exercises the actual queue
// runner's independent runtime defense, including before local availability.
for(const modelProvider of ['openai','ollama'] as const)test('persisted unbound explicit file-read is refused by the actual runner: '+modelProvider,async({page})=>{
  const sessionId='legacy-unbound-session',taskId='legacy-unbound-task';
  const payload='Manus composer payload: agent-brief/v1\n'+JSON.stringify({objective:readObjective,context:'Manus command brief\nMode: Execute'});
  await page.addInitScript(({sessionId,taskId,payload})=>{
    const now=Date.now();
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{
      currentSessionId:sessionId,sessions:[{id:sessionId,title:'Earlier file-read request',timestamp:now,status:'idle'}],
    }}));
    localStorage.setItem('manus-task-queue-store',JSON.stringify({version:0,state:{runnerEnabled:false,tasks:[{
      id:taskId,sessionId,title:'Earlier file-read request',payload,status:'queued',createdAt:now,updatedAt:now,attempts:0,
    }]}}));
  },{sessionId,taskId,payload});
  const {requests,nonAssetRequests}=await open(page,modelProvider);
  const task=()=>page.evaluate(id=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks.find((row:{id:string})=>row.id===id),taskId);
  await expect(page.getByRole('button',{name:'Auto-run Off'})).toBeVisible();
  expect(await task()).toMatchObject({id:taskId,payload,status:'queued',attempts:0});
  await page.getByRole('button',{name:'Auto-run Off'}).click();
  await expect(page.getByText(expired,{exact:false}).first()).toBeVisible();
  await expect.poll(task).toMatchObject({id:taskId,payload,status:'failed',attempts:1,error:expired});
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  const eventTypes=await page.evaluate(id=>{
    const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
    return (state?.eventsBySession?.[id]||[]).map((row:{type:string})=>row.type);
  },sessionId);
  expect(eventTypes).toContain('error');
  expect(eventTypes).not.toContain('tool_call');
  expect(eventTypes).not.toContain('tool_result');
  expect(eventTypes).not.toContain('final_answer');
  expect(requests).toHaveLength(0);
  expect(nonAssetRequests).toEqual([]);
});

test('cloud attachment preflight preserves the draft and selected file until a local model is chosen',async({page})=>{
  const {attach,submit,requests,blockedCloud,nonAssetRequests}=await open(page,'openai');
  const before=await composerRecords(page);
  await submit(readObjective);
  await expect(page.getByRole('status').filter({hasText:selectionRequired}).first()).toBeVisible();
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue(readObjective);
  await expect(page.getByRole('button',{name:'Send objective'})).toBeDisabled();
  expect(await composerRecords(page)).toEqual(before);
  expect(nonAssetRequests).toEqual([]);
  await attach();
  await submit(readObjective);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const send=page.getByRole('button',{name:'Send objective'});
  await expect(page.getByRole('status').filter({hasText:localRequired}).first()).toBeVisible();
  await expect(editor).toHaveValue(readObjective);
  await expect(page.getByRole('button',{name:filename,exact:true})).toBeVisible();
  await expect(send).toBeDisabled();
  expect(await composerRecords(page)).toEqual(before);
  expect(requests).toHaveLength(0);
  expect(blockedCloud).toEqual([]);
  expect(nonAssetRequests).toEqual([]);
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);

  // Actual Settings UI with the fixture loopback catalog. No paid/real model.
  await page.getByRole('button',{name:/^settings/i}).click();
  await page.getByRole('button',{name:'AI Models',exact:true}).click();
  await page.getByRole('button',{name:'Find Ollama models'}).click();
  const model=page.locator('select').filter({has:page.locator('option[value="local:attachment-fixture"]')});
  await model.selectOption('local:attachment-fixture');
  await expect(page.getByRole('status').filter({hasText:/Ollama is reachable and lists model tag attachment-fixture/})).toBeVisible();
  await page.getByRole('button',{name:'Back to workspace'}).click();
  await expect(editor).toHaveValue(readObjective);
  await expect(page.getByRole('button',{name:filename,exact:true})).toBeVisible();
  await expect(send).toBeEnabled();
  expect(await composerRecords(page)).toEqual(before);

  // Recover the original selection without attaching or typing again.
  await send.click();
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests[0])).not.toContain(contents);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText(contents,{exact:true}).first()).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1].at(-1)?.content).toContain(contents);
  expect(blockedCloud).toEqual([]);
});

test('incompatible attachments cannot create a new task from Enter or preview; explicit text-only remains available',async({page})=>{
  const {attach,requests,blockedCloud}=await open(page,'openai');
  await attach();
  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill(readObjective);
  const before=await composerRecords(page);
  const preview=page.getByRole('button',{name:'Preview Brief',exact:true});
  if(!await preview.isVisible())await page.getByRole('button',{name:'Options',exact:true}).click();
  await preview.click();
  await expect(page.getByRole('button',{name:'Run Brief',exact:true})).toBeDisabled();
  await expect(page.getByText(localRequired,{exact:true}).last()).toBeVisible();
  await page.getByRole('button',{name:'Continue Editing'}).click();
  await editor.press('Enter');
  await expect(editor).toHaveValue(readObjective);
  await expect(page.getByRole('button',{name:filename,exact:true})).toBeVisible();
  expect(await composerRecords(page)).toEqual(before);
  expect(requests).toHaveLength(0);expect(blockedCloud).toEqual([]);
  await editor.fill('/text Explain why attachment access is omitted.');
  await expect(page.getByRole('button',{name:'Send objective'})).toBeEnabled();
  await expect(page.getByText('Text-only mode does not read attachments.',{exact:true})).toBeVisible();
  // Do not submit a cloud request. The existing text-only local fixture tests
  // its no-file/no-tool execution; this test checks the preflight precedence.
  expect(await composerRecords(page)).toEqual(before);
  expect(requests).toHaveLength(0);expect(blockedCloud).toEqual([]);
});

for(const allowTransfer of [true,false])test('HTML fragment attachment requires local extraction and exact plain-text transfer approval: '+allowTransfer,async({page})=>{
  const endpoint='http://127.0.0.1:11989',name='fragment.html';
  const html='<main><p>Visible &amp; text</p><img src="https://fixture.invalid/RAW_URL" alt="RAW_ATTRIBUTE"><script>RAW_SCRIPT</script><div hidden>REVIEW_HIDDEN_TEXT</div></main>';
  const expected='Visible & text REVIEW_HIDDEN_TEXT';
  const wire:Message[][]=[],resourceRequests:string[]=[];
  await page.addInitScript(endpoint=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
    onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
    modelConfig:{provider:'ollama',model:'html-attachment-fixture',baseUrl:endpoint,maxTokens:256,temperature:0},
    providerAccessPoints:{ollama:endpoint},
  }})),endpoint);
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==endpoint){if(u.hostname==='fixture.invalid')resourceRequests.push(u.pathname);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'html-attachment-fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    const messages=req.postDataJSON().messages as Message[];
    wire.push(messages);
    const response=wire.length===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name}):'Final Answer: '+expected;
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:response}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  const picker=page.getByLabel('Attach text files',{exact:true});
  await picker.setInputFiles({name:'unsupported.pdf',mimeType:'application/pdf',buffer:Buffer.from('synthetic-not-a-real-PDF')});
  await expect(page.getByText(/PDF, Word, spreadsheet workbooks, images.*not supported/)).toBeVisible();
  await expect(page.getByText(/including Markdown, CSV and JSON/)).toBeVisible();
  await expect(page.getByRole('button',{name:'unsupported.pdf',exact:true})).toHaveCount(0);
  await picker.setInputFiles({name,mimeType:'text/html',buffer:Buffer.from(html)});
  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill('Use Attachments.readText to read the attached HTML fragment.');
  await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog.getByText(/No markup or extracted text is sent by this approval/)).toBeVisible();
  await expect(dialog.getByLabel('Exact extracted attachment text')).toHaveCount(0);
  expect(wire).toHaveLength(1);
  expect(JSON.stringify(wire[0])).not.toMatch(/RAW_URL|RAW_ATTRIBUTE|RAW_SCRIPT|REVIEW_HIDDEN_TEXT/);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(dialog.getByLabel('Exact extracted attachment text')).toHaveText(expected);
  await expect(dialog.getByText(/hidden by styling/)).toBeVisible();
  expect(wire).toHaveLength(1);expect(resourceRequests).toEqual([]);
  if(allowTransfer){
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText(expected,{exact:true}).first()).toBeVisible();
    expect(wire).toHaveLength(2);expect(wire[1].at(-1)?.content).toContain(expected);
  }else{
    await dialog.getByRole('button',{name:/^Deny/}).click();
    await expect(page.getByText('Permission not granted for Attachments.readText. Local extraction completed inside Manus, but no extracted text was sent by this tool, and the task was stopped.',{exact:true}).first()).toBeVisible();
    expect(wire).toHaveLength(1);
  }
  expect(JSON.stringify(wire)).not.toMatch(/RAW_URL|RAW_ATTRIBUTE|RAW_SCRIPT/);
  expect(resourceRequests).toEqual([]);
});

for(const succeeds of [true,false])test('explicit HTML verbatim report uses genuine checked string result and one bounded repair: '+succeeds,async({page})=>{
  const endpoint='http://127.0.0.1:11989',name='verbatim.html',link='https://fixture.invalid/LITERAL_LINK',fence='\x60\x60\x60fence\x60\x60\x60';
  const expected='*literal* [link]('+link+') '+fence+' & "quote" e\u0301 🪐 <angle>',wrong='SYNTHETIC_WRONG_REPORT_84196',raw='SYNTHETIC_RAW_MARKUP_76412';
  const html='<main><p>*literal* [link]('+link+') '+fence+' &amp; "quote" e\u0301 🪐 &lt;angle&gt;</p>'+
    '<img src="https://fixture.invalid/'+raw+'"><script>'+raw+'</script></main>';
  const requests:Array<{messages:Message[];format?:unknown}>=[],external:string[]=[];
  await page.addInitScript(endpoint=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
    onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
    modelConfig:{provider:'ollama',model:'html-verbatim-fixture',baseUrl:endpoint,maxTokens:256,temperature:0},
    providerAccessPoints:{ollama:endpoint},
  }})),endpoint);
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==endpoint){external.push(u.origin);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'html-verbatim-fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    requests.push(req.postDataJSON());
    const text=requests.length===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name}):
      requests.length===2||!succeeds?JSON.stringify(wrong):JSON.stringify(expected);
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  await page.getByLabel('Attach text files',{exact:true}).setInputFiles({name,mimeType:'text/html',buffer:Buffer.from(html)});
  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill('Use Attachments.readText on the selected file '+name+'. Reply with only the exact extracted plain text.');
  await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog.getByText(/No markup or extracted text is sent by this approval/)).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests[0])).not.toContain(expected);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(dialog.getByLabel('Exact extracted attachment text')).toHaveText(expected);
  expect(await dialog.getByLabel('Exact extracted attachment text').textContent()).toBe(expected);
  expect(requests).toHaveLength(1);
  await dialog.getByRole('button',{name:/^Allow once/}).click();
  if(succeeds){
    const exact=page.getByLabel('Exact extracted-text report',{exact:true});
    await expect(exact).toBeVisible();expect(await exact.textContent()).toBe(expected);
    await expect(exact.locator('a,em,strong,code,pre')).toHaveCount(0);
    await expect.poll(()=>page.evaluate(marker=>{
      const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      const rows=Object.values(state?.messagesBySession||{}).flat() as Array<{role:string;content:string;source?:string;privateFileTask?:boolean;htmlVerbatimReport?:boolean}>;
      return rows.some(r=>r.role==='assistant'&&r.content===marker&&r.source==='agent'&&r.privateFileTask===true&&r.htmlVerbatimReport===true);
    },expected)).toBe(true);
  }else{
    await expect.poll(()=>page.evaluate(()=>{
      const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      const rows=Object.values(t?.messagesBySession||{}).flat() as Array<{role:string}>;
      const events=Object.values(t?.eventsBySession||{}).flat() as Array<{type:string;detail:string}>;
      return {assistant:rows.some(r=>r.role==='assistant'),refused:events.some(e=>e.type==='error'&&e.detail==='The model did not produce an exact verbatim report of the approved extracted HTML text. No exact answer was produced.')};
    })).toEqual({assistant:false,refused:true});
    await expect(page.getByLabel('Exact extracted-text report',{exact:true})).toHaveCount(0);
  }
  expect(requests).toHaveLength(3);
  for(const report of requests.slice(1)){
    expect(report.format).toEqual({type:'string'});
    expect(report.messages).toHaveLength(2);expect(report.messages[0].role).toBe('system');
    expect(report.messages[0].content).not.toContain(expected);
    expect(report.messages[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name,text:expected})});
  }
  expect(JSON.stringify(requests)).not.toContain(raw);expect(JSON.stringify(requests)).not.toContain(wrong);
  await expect.poll(()=>page.evaluate(()=>JSON.stringify(JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state?.eventsBySession))).not.toContain(wrong);
  expect(external).toEqual([]);
});

const exactBrowserCases=[
  ...(['allow','deny','wrong-twice'] as const).map(outcome=>({name:'exact-lines.txt',mimeType:'text/plain',outcome,
    expected:'  Ref: SYNTHETIC_TEXT_LINES_519\r\nStatus: open. Status: open.\nCafé کراچی e\u0301 🪐 [link](https://fixture.invalid)\t\n'})),
  {name:'exact-markdown.md',mimeType:'text/markdown',outcome:'allow' as const,
    expected:'  # SYNTHETIC_TEXT_LINES_519\r\n**Bold** [link](https://fixture.invalid) Café e\u0301 🪐\n'},
  {name:'exact-long.MARKDOWN',mimeType:'text/markdown',outcome:'allow' as const,
    expected:'SYNTHETIC_TEXT_LINES_519\r\n<em>Literal markup</em> اردو\t\n'},
  {name:'exact-table.csv',mimeType:'text/csv',outcome:'allow' as const,
    expected:'SYNTHETIC_TEXT_LINES_519,city\r\n"a,b","Café"\r\n'},
];
// These explicit report flows use synthetic file bytes and an intercepted,
// deterministic provider transport. They do not establish real model quality.
for(const {name,mimeType,outcome,expected} of exactBrowserCases)test('explicit '+name.slice(name.lastIndexOf('.')).toLowerCase()+' exact report preserves one permission and literal model response: '+outcome,async({page})=>{
  const endpoint='http://127.0.0.1:11989';
  const wrong='SYNTHETIC_WRONG_PLAIN_39283',requests:Array<{messages:Message[];format?:unknown;options?:Record<string,unknown>}>=[],
    external:string[]=[];
  await page.addInitScript(endpoint=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
    onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
    modelConfig:{provider:'ollama',model:'text-verbatim-fixture',baseUrl:endpoint,maxTokens:256,temperature:0.7},
    providerAccessPoints:{ollama:endpoint},
  }})),endpoint);
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin && ['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(u.pathname))return route.continue();
    if(u.origin!==endpoint){external.push(req.method()+' '+u.origin+u.pathname);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'text-verbatim-fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat'){external.push(req.method()+' '+u.origin+u.pathname);return route.abort();}
    requests.push(req.postDataJSON());
    const text=requests.length===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name}):
      requests.length===2||outcome==='wrong-twice'?JSON.stringify(wrong):JSON.stringify(expected);
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  await page.getByLabel('Attach text files',{exact:true}).setInputFiles({name,mimeType,buffer:Buffer.from(expected)});
  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill('Use Attachments.readText on the selected file '+name+'. Reply with only the exact UTF-8 text.');
  await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog.getByText('read “'+name+'” and send the text to ollama/text-verbatim-fixture')).toBeVisible();
  await expect(dialog.getByLabel('Exact extracted attachment text')).toHaveCount(0);
  expect(requests).toHaveLength(1);expect(JSON.stringify(requests[0])).not.toContain('SYNTHETIC_TEXT_LINES_519');
  if(outcome==='deny'){
    await dialog.getByRole('button',{name:/^Deny/}).click();
    await expect(page.getByText(/Permission not granted for Attachments.readText/).first()).toBeVisible();
    expect(requests).toHaveLength(1);await expect(page.getByLabel('Exact attachment-text report',{exact:true})).toHaveCount(0);
  }else{
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    if(outcome==='allow'){
      const exact=page.getByLabel('Exact attachment-text report',{exact:true});
      await expect(exact).toBeVisible();expect(await exact.textContent()).toBe(expected);
      await expect(exact.locator('a,em,strong,code,pre')).toHaveCount(0);
      await expect.poll(()=>page.evaluate(marker=>{
        const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
        const rows=Object.values(state?.messagesBySession||{}).flat() as Array<{role:string;content:string;source?:string;privateFileTask?:boolean;htmlVerbatimReport?:boolean;textVerbatimReport?:boolean}>;
        return rows.some(r=>r.role==='assistant'&&r.content===marker&&r.source==='agent'&&r.privateFileTask===true&&r.textVerbatimReport===true&&r.htmlVerbatimReport!==true);
      },expected)).toBe(true);
    }else{
      await expect.poll(()=>page.evaluate(()=>{
        const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
        const rows=Object.values(state?.messagesBySession||{}).flat() as Array<{role:string}>;
        const events=Object.values(state?.eventsBySession||{}).flat() as Array<{type:string;detail:string}>;
        return {assistant:rows.some(r=>r.role==='assistant'),
          refused:events.some(e=>e.type==='error'&&e.detail==='The model did not produce an exact verbatim report of the approved text attachment. No exact answer was produced.')};
      })).toEqual({assistant:false,refused:true});
      await expect(page.getByLabel('Exact attachment-text report',{exact:true})).toHaveCount(0);
    }
    expect(requests).toHaveLength(3);
    for(const report of requests.slice(1)){
      expect(report.format).toEqual({type:'string'});
      expect(report.options).toMatchObject({temperature:0,repeat_penalty:1,num_predict:256});
      expect(report.messages).toHaveLength(2);expect(report.messages[0].role).toBe('system');
      expect(report.messages[0].content).not.toContain('SYNTHETIC_TEXT_LINES_519');
      expect(report.messages[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name,text:expected})});
    }
  }
  expect(JSON.stringify(requests)).not.toContain(wrong);
  await expect.poll(()=>page.evaluate(()=>JSON.stringify(JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state?.eventsBySession))).not.toContain(wrong);
  expect(external).toEqual([]);
});


for(const mode of ['refuse-exact','ordinary-read'] as const)test('selected JSON: '+mode+' maintains its explicit read boundary',async({page})=>{
  const endpoint='http://127.0.0.1:11989',name='ordinary-data.JSON';
  const marker='SYNTHETIC_JSON_READ_5271';
  const expected=JSON.stringify({marker,city:'Café کراچی',escaped:'line\n"quoted"\t\\path'},null,2).replaceAll('\n','\r\n')+'\r\n';
  const refused='Exact JSON attachment-text reporting is not available. You can still request an ordinary approved read or summary. No file was read and no verified answer was produced.';
  const requests:Array<{messages:Message[];format?:unknown}>=[],blocked:string[]=[],providerCalls:string[]=[];
  await page.addInitScript(({endpoint,name})=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'json-read-fixture',baseUrl:endpoint,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:endpoint},
    }}));
    // Observe exactly the app's synthetic selected file byte method, never
    // intercept or substitute its contents. Browser JS world only.
    const original=File.prototype.arrayBuffer;
    const state=window as unknown as {jsonFixtureReads:number};
    state.jsonFixtureReads=0;
    File.prototype.arrayBuffer=function(){
      if(this.name===name)state.jsonFixtureReads++;
      return original.call(this);
    };
  },{endpoint,name});
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin&&['GET','HEAD'].includes(req.method())&&!/^\/api(?:\/|$)/.test(u.pathname))return route.continue();
    if(u.origin!==endpoint){blocked.push(req.method()+' '+u.origin+u.pathname);return route.abort();}
    providerCalls.push(req.method()+' '+u.pathname);
    // Closed exact JSON is unavailable even if the configured service is
    // offline. Fail on any attempted endpoint request, not merely inference.
    if(mode==='refuse-exact'){blocked.push('unexpected-json-exact-provider-request');return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'json-read-fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat'){blocked.push(req.method()+' '+u.origin+u.pathname);return route.abort();}
    requests.push(req.postDataJSON());
    const answer=requests.length===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name}):'Final Answer: Ordinary JSON fixture summary.';
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  const readCount=()=>page.evaluate(()=>(window as unknown as {jsonFixtureReads:number}).jsonFixtureReads);
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  await page.getByLabel('Attach text files',{exact:true}).setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(expected)});
  await expect(page.getByRole('button',{name,exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Draft exact-text request',exact:true})).toHaveCount(0);
  expect(await readCount()).toBe(0);
  await editor.fill(mode==='refuse-exact'
    ? 'Use Attachments.readText on the selected file '+name+'. Reply with only the exact UTF-8 text.'
    : 'Use Attachments.readText on the selected file '+name+' to summarize it.');
  await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  if(mode==='refuse-exact'){
    await expect.poll(()=>page.evaluate(refused=>{
      const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      const messages=Object.values(t?.messagesBySession||{}).flat() as Array<{role:string}>;
      const events=Object.values(t?.eventsBySession||{}).flat() as Array<{type:string;detail:string}>;
      return {assistant:messages.some(m=>m.role==='assistant'),refused:events.some(e=>e.type==='error'&&e.detail===refused)};
    },refused)).toEqual({assistant:false,refused:true});
    await expect(dialog).toHaveCount(0);
    expect(providerCalls).toEqual([]);expect(requests).toHaveLength(0);expect(await readCount()).toBe(0);
  }else{
    await expect(dialog.getByText('read “'+name+'” and send the text to ollama/json-read-fixture')).toBeVisible();
    await expect(dialog.getByLabel('Exact extracted attachment text')).toHaveCount(0);
    expect(requests).toHaveLength(1);expect(JSON.stringify(requests[0])).not.toContain(marker);expect(await readCount()).toBe(0);
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText('Ordinary JSON fixture summary.',{exact:true}).first()).toBeVisible();
    expect(requests).toHaveLength(2);expect(await readCount()).toBe(1);
    expect(providerCalls).toContain('GET /api/tags');
    expect(requests[1].format).toBeUndefined();
    const observations=requests[1].messages.filter(m=>m.role==='user'&&m.content.startsWith('Observation: '));
    expect(observations).toHaveLength(1);
    expect(JSON.parse(observations[0].content.slice('Observation: '.length))).toEqual({name,text:expected});
  }
  await expect(page.getByLabel('Exact attachment-text report',{exact:true})).toHaveCount(0);
  expect(blocked).toEqual([]);
});
