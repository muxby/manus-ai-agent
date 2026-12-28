import { expect, test } from '@playwright/test';

test('removing an attachment never changes the draft or sends a stale file reference', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const provider = 'http://127.0.0.1:11986';
  const providerRequests: string[] = [];
  // This fixture tests tool-enabled composer state, not first-run onboarding.
  // Select a synthetic local model so attachment-only submission is valid.
  // Auto-run is turned off before sending. No provider request is served.
  await page.addInitScript(endpoint => {
    if (localStorage.getItem('ai-agent-settings')) return;
    localStorage.setItem('ai-agent-settings', JSON.stringify({version:0,state:{
      onboarding_complete:true, shownTips:[], fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'attachment-state-fixture',baseUrl:endpoint,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:endpoint},
    }}));
  }, provider);
  await page.route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === new URL(url).origin) return route.continue();
    if (target.origin === provider) providerRequests.push(route.request().method() + ' ' + target.pathname);
    return route.abort();
  });
  await page.goto(url);
  const editor = page.getByPlaceholder('Describe your next objective...');
  const send = page.getByRole('button', { name: 'Send objective', exact: true });
  const preview = page.getByRole('button', { name: 'Preview Brief', exact: true });
  const close = page.getByRole('button', { name: 'Continue Editing' });
  const fileInput = page.locator('input[type=file]:not([webkitdirectory])');
  const file = (name: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('SAMPLE-FILE-CONTENT') });
  await page.getByRole('button', { name: 'Options', exact: true }).click();

  // A file-only task remains runnable, but removing its last file removes that objective.
  await fileInput.setInputFiles(file('first.txt'));
  await expect(editor).toHaveValue('');
  await expect(send).toBeEnabled();
  await preview.click();
  await expect(page.locator('pre').last()).toContainText('first.txt');
  await close.click();
  await page.getByRole('button', { name: 'first.txt' }).click();
  await expect(preview).toBeDisabled();
  await expect(send).toBeDisabled();

  // Remove one file of a batch; preserve the user's own words exactly, even a filename.
  const draft = 'Compare reference to handwritten first.txt.\nKeep this line.';
  await editor.fill(draft);
  await fileInput.setInputFiles([file('removed.txt'), file('keep.txt')]);
  await page.getByRole('button', { name: 'removed.txt' }).click();
  await expect(editor).toHaveValue(draft);
  await preview.click();
  const brief = page.locator('pre').last();
  await expect(brief).toContainText('keep.txt');
  await expect(brief).not.toContainText('removed.txt');
  await expect(brief).not.toContainText('SAMPLE-FILE-CONTENT');
  await expect(brief).toContainText(draft);

  // Refresh should only restore the editable draft, not lost File-object references.
  await page.reload();
  await expect(editor).toHaveValue(draft);
  await expect(page.getByTitle('Remove attachment')).toHaveCount(0);
  await preview.click();
  await expect(page.locator('pre').last()).not.toContainText('Attached references:');
  await expect(page.locator('pre').last()).not.toContainText('keep.txt');
  await close.click();

  // Inspect the task actually queued through Send, not just its preview. No model call is needed.
  await page.getByRole('button', { name: 'Auto-run On' }).click();
  await fileInput.setInputFiles([file('dropped.txt'), file('submitted.txt')]);
  await page.getByRole('button', { name: 'dropped.txt' }).click();
  await send.click();
  await expect(page.getByText('queued', { exact: true }).first()).toBeVisible();
  const queued = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks[0].payload as string);
  // Inspect the versioned composer envelope, not JSON's escaped representation.
  const header = 'Manus composer payload: agent-brief/v1\n';
  expect(queued.startsWith(header)).toBe(true);
  const { objective, context, attachmentCount } = JSON.parse(queued.slice(header.length));
  expect(attachmentCount).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks[0].attachmentCount)).toBe(1);
  expect(objective).toBe(draft);
  expect(context).toContain('Attached references:\n- submitted.txt');
  for (const privateOrRemoved of ['dropped.txt', 'removed.txt', 'keep.txt', 'SAMPLE-FILE-CONTENT']) {
    expect(context).not.toContain(privateOrRemoved);
    expect(queued).not.toContain(privateOrRemoved);
  }
  expect(providerRequests).toEqual([]);
});

test('draft exact-text helper uses only selected metadata, preserves draft/session, and never submits',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const provider='http://127.0.0.1:11986';
  const blockedRequests:string[]=[];
  await page.addInitScript(endpoint=>{
    if(sessionStorage.getItem('exact-attachment-draft-fixture'))return;
    sessionStorage.setItem('exact-attachment-draft-fixture','yes');
    localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'attachment-draft-fixture',baseUrl:endpoint,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:endpoint},
    }}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{sessions:[
      {id:'draft_fixture_a',title:'Draft A',status:'idle',timestamp:Date.now()},
      {id:'draft_fixture_b',title:'Draft B',status:'idle',timestamp:Date.now()-1},
    ],currentSessionId:'draft_fixture_a'}}));
  },provider);
  await page.route('**/*',route=>{
    const request=route.request(),dest=new URL(request.url()),method=request.method();
    if(dest.origin===new URL(url).origin && ['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(dest.pathname))return route.continue();
    blockedRequests.push(method+' '+dest.origin+dest.pathname);
    return route.abort();
  });
  await page.goto(url);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const action=button('Draft exact-text request');
  const picker=page.locator('input[type=file]:not([webkitdirectory])');
  const file=(name:string,mimeType='text/plain')=>({name,mimeType,buffer:Buffer.from('SYNTHETIC_NEVER_READ_OR_SUBMIT')});
  const txt='Use Attachments.readText on the selected file report.txt. Reply with only the exact UTF-8 text.';
  const html='Use Attachments.readText on the selected file fragment.htm. Reply with only the exact extracted plain text.';
  await expect(action).toHaveCount(0);
  await picker.setInputFiles(file('report.txt'));
  await expect(action).toBeVisible();
  await editor.fill('Keep original words.\n ');
  await expect(action).toHaveCount(0);
  await expect(editor).toHaveValue('Keep original words.\n ');
  await editor.fill(' ');
  await expect(action).toHaveCount(0);
  await expect(editor).toHaveValue(' ');
  await editor.fill('');
  await action.click();
  await expect(editor).toHaveValue(txt);
  await expect(button('report.txt')).toBeVisible();
  await expect(action).toHaveCount(0);
  await expect(editor).toBeFocused();
  const untouchedRecords=()=>page.evaluate(()=>{
    const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
    const settings=read('ai-agent-settings');
    return {
      agent:read('manus-agent-store'),tasks:read('manus-task-queue-store')?.tasks||[],
      messages:read('manus-transcript-store')?.messagesBySession||{},
      events:read('manus-transcript-store')?.eventsBySession||{},
      approvals:read('manus-approval-store')?.requests||[],
      recent:localStorage.getItem('manus-recent-objectives'),
      recipient:settings?.modelConfig,access:settings?.providerAccessPoints,
    };
  });
  const before=await untouchedRecords();
  const send=button('Send objective');
  const preview=button('Preview Brief');
  const blocked='Select an attachment before sending this file-read request. Your draft is unchanged.';
  const warning=page.getByRole('status').filter({hasText:blocked});
  await expect(send).toBeEnabled();
  await button('report.txt').click();
  await expect(editor).toHaveValue(txt); // Removing a file does not rewrite the draft.
  await expect(warning).toBeVisible();
  await expect(send).toBeDisabled();
  if(!await preview.isVisible())await button('Options').click();
  await preview.click();
  await expect(button('Run Brief')).toBeDisabled();
  await expect(warning.last()).toBeVisible();
  await button('Continue Editing').click();
  await expect(button('Run Brief')).toHaveCount(0);
  await editor.press('Enter');
  await expect(editor).toHaveValue(txt);
  await expect(send).toBeDisabled();
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  expect(await untouchedRecords()).toEqual(before);
  expect(blockedRequests).toEqual([]);

  // Either explicitly choose text-only mode or reattach the file without
  // rewriting the exact helper draft. Neither action submits or grants access.
  await editor.fill('/text '+txt);
  await expect(send).toBeEnabled();
  await expect(warning).toHaveCount(0);
  await preview.click();
  await expect(button('Run Brief')).toBeEnabled();
  await expect(page.locator('pre').last()).toContainText('Text-only request (tools disabled)');
  await button('Continue Editing').click();
  await expect(button('Run Brief')).toHaveCount(0);
  await editor.fill(txt);
  await expect(send).toBeDisabled();

  // A differently named selected file and then an extra file are also
  // impossible for this existing closed exact-report contract. Do not
  // consume the editable objective or queue a guaranteed failure.
  const matchingWarning=page.getByRole('status').filter({hasText:'An exact attachment report needs only the named file selected. Reattach that file alone or edit the request. Your draft is unchanged.'});
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer,prior=Object.getOwnPropertyDescriptor(File.prototype,'arrayBuffer');
    (window as any).__exactDraftFileReads=0;
    Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,writable:true,value:function(this:File){
      if(['different.txt','report.txt','fragment.htm','extra.html'].includes(this.name))(window as any).__exactDraftFileReads++;
      return original.call(this);
    }});
    (window as any).__restoreExactDraftFileReads=()=>{
      if(prior)Object.defineProperty(File.prototype,'arrayBuffer',prior);
      else Reflect.deleteProperty(File.prototype,'arrayBuffer');
    };
  });
  const readCount=()=>page.evaluate(()=>(window as any).__exactDraftFileReads);
  await picker.setInputFiles(file('different.txt'));
  await expect(button('different.txt')).toBeVisible();
  await expect(editor).toHaveValue(txt);
  await expect(matchingWarning).toBeVisible();await expect(warning).toHaveCount(0);
  await expect(send).toBeDisabled();
  await preview.click();
  await expect(button('Run Brief')).toBeDisabled();
  await expect(matchingWarning.last()).toBeVisible();
  await button('Continue Editing').click();await expect(button('Run Brief')).toHaveCount(0);
  await editor.press('Enter');await expect(editor).toHaveValue(txt);
  await expect(button('different.txt')).toBeVisible();
  expect(await untouchedRecords()).toEqual(before);
  expect(blockedRequests).toEqual([]);expect(await readCount()).toBe(0);
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);

  // Ordinary read and explicitly text-only remain available with the
  // same selected metadata; neither recovery edit auto-submits.
  await editor.fill('Use Attachments.readText on the selected file different.txt to summarize it.');
  await expect(send).toBeEnabled();await expect(matchingWarning).toHaveCount(0);
  await editor.fill('/text '+txt);await expect(send).toBeEnabled();await expect(matchingWarning).toHaveCount(0);
  await editor.fill(txt);await expect(send).toBeDisabled();
  await picker.setInputFiles(file('report.txt'));
  await expect(button('different.txt')).toBeVisible();
  await expect(button('report.txt')).toBeVisible();
  await expect(matchingWarning).toBeVisible();await expect(send).toBeDisabled();
  await editor.press('Enter');await expect(editor).toHaveValue(txt);
  expect(await untouchedRecords()).toEqual(before);
  expect(await readCount()).toBe(0);expect(blockedRequests).toEqual([]);
  await button('different.txt').click();
  await expect(matchingWarning).toHaveCount(0);
  await expect(button('report.txt')).toBeVisible();
  await expect(editor).toHaveValue(txt);
  await expect(warning).toHaveCount(0);
  await expect(send).toBeEnabled();
  await preview.click();
  await expect(button('Run Brief')).toBeEnabled();
  await expect(page.locator('pre').last()).toContainText('Attached references:\n- report.txt');
  await button('Continue Editing').click();
  await expect(button('Run Brief')).toHaveCount(0);
  expect(await untouchedRecords()).toEqual(before);
  expect(blockedRequests).toEqual([]);
  await button('report.txt').click();
  await expect(send).toBeDisabled();
  await editor.fill('');
  await picker.setInputFiles(file('table.csv','text/csv'));
  await expect(action).toBeVisible();
  await action.click();
  const csv='Use Attachments.readText on the selected file table.csv. Reply with only the exact UTF-8 text.';
  await expect(editor).toHaveValue(csv);
  await expect(button('table.csv')).toBeVisible();
  await button('table.csv').click();
  await expect(editor).toHaveValue(csv);
  await editor.fill('');
  await picker.setInputFiles(file('ordinary-only.json','application/json'));
  await expect(button('ordinary-only.json')).toBeVisible();
  await expect(action).toHaveCount(0);
  await expect(editor).toHaveValue('');
  await button('ordinary-only.json').click();
  await picker.setInputFiles(file('ordinary-only.yaml'));
  await expect(button('ordinary-only.yaml')).toBeVisible();
  await expect(action).toHaveCount(0);
  await picker.setInputFiles(file('fragment.htm','text/html'));
  await expect(button('fragment.htm')).toBeVisible();
  await expect(action).toHaveCount(0); // Two selected files.
  await button('ordinary-only.yaml').click();
  await expect(action).toBeVisible();
  await action.click();
  await expect(editor).toHaveValue(html);
  await expect(button('fragment.htm')).toBeVisible();
  await expect(send).toBeEnabled();
  await picker.setInputFiles(file('extra.html','text/html'));
  await expect(button('extra.html')).toBeVisible();
  await expect(matchingWarning).toBeVisible();await expect(send).toBeDisabled();
  await editor.press('Enter');await expect(editor).toHaveValue(html);
  expect(await untouchedRecords()).toEqual(before);
  expect(await readCount()).toBe(0);expect(blockedRequests).toEqual([]);
  await button('extra.html').click();await expect(matchingWarning).toHaveCount(0);
  await expect(send).toBeEnabled();
  await page.evaluate(()=>{
    (window as any).__restoreExactDraftFileReads();
    Reflect.deleteProperty(window,'__restoreExactDraftFileReads');
    Reflect.deleteProperty(window,'__exactDraftFileReads');
  });
  const select=async(id:string)=>{
    await page.locator(`[data-session-id="${id}"]`).click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await select('draft_fixture_b');
  await expect(editor).toHaveValue('');
  await expect(action).toHaveCount(0);
  await expect(button('fragment.htm')).toHaveCount(0);
  await editor.fill('Draft B private words');
  await select('draft_fixture_a');
  await expect(editor).toHaveValue(html);
  await expect(action).toHaveCount(0);
  await expect(button('fragment.htm')).toHaveCount(0);
  await page.reload();
  await expect(editor).toHaveValue(html);
  await expect(action).toHaveCount(0);
  await select('draft_fixture_b');
  await expect(editor).toHaveValue('Draft B private words');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[])).toEqual([]);
  expect(blockedRequests).toEqual([]);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-approval-store')||'{}').state?.requests||[])).toEqual([]);
});


test('attachment selection explains first metadata rejection reasons without saving rejected names or content',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
  const posts:string[]=[];
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('attachment-reasons-fixture'))return;
    sessionStorage.setItem('attachment-reasons-fixture','yes');localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'reason-fixture',baseUrl:'http://127.0.0.1:11989',maxTokens:256,temperature:0}
    }}));
  });
  await page.route('**/*',route=>{
    const dest=new URL(route.request().url());
    if(route.request().method()==='POST')posts.push(dest.origin+dest.pathname);
    return dest.origin===origin?route.continue():route.abort();
  });
  await page.goto(url);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const input=page.locator('input[type=file]:not([webkitdirectory])');
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const status=page.getByRole('status').filter({hasText:'files were not attached.'});
  const file=(name:string,mimeType='text/plain',buffer=Buffer.from('SYNTHETIC_REJECTED_CONTENT_DO_NOT_READ'))=>({name,mimeType,buffer});
  const draft='Keep my existing objective unchanged.\nThen wait.';
  await editor.fill(draft);
  await input.setInputFiles(file('keep.txt'));
  await expect(button('keep.txt')).toBeVisible();
  await input.setInputFiles([
    file('KEEP.TXT'),file('accepted-a.txt'),file('accepted-b.md'),file('accepted-c.csv'),
    file('rejected-capacity.txt'),file('rejected-document.pdf','application/pdf'),
    file('credentials.txt'),file('rejected-mime.html','text/plain'),file('rejected-size.txt','text/plain',Buffer.alloc(4097,120)),
  ]);
  await expect(status).toHaveCount(1);
  await expect(status).toContainText('5 files were not attached.');
  for(const label of ['Blocked or invalid filename: 1','Unsupported file type: 1','HTML MIME must be text/html: 1','Over 4 KiB: 1','Four-file selection limit: 1'])
    await expect(status).toContainText(label);
  await expect(status).not.toContainText('Folder member or unsupported picker item:');
  const rejected=['rejected-capacity.txt','rejected-document.pdf','credentials.txt','rejected-mime.html','rejected-size.txt'];
  for(const name of rejected){
    await expect(button(name)).toHaveCount(0);
    await expect(status).not.toContainText(name);
  }
  await expect(page.getByTitle('Remove attachment')).toHaveCount(4);
  for(const name of ['KEEP.TXT','accepted-a.txt','accepted-b.md','accepted-c.csv'])await expect(button(name)).toBeVisible();
  await expect(button('keep.txt')).toHaveCount(0);
  await expect(editor).toHaveValue(draft);
  await expect(status).not.toContainText('SYNTHETIC_REJECTED_CONTENT_DO_NOT_READ');
  // An eligible same-name selection still works even at capacity and
  // clears the prior status without appending text or submitting a task.
  await input.setInputFiles(file('accepted-a.txt'));
  await expect(status).toHaveCount(0);
  await expect(page.getByTitle('Remove attachment')).toHaveCount(4);
  await expect(editor).toHaveValue(draft);
  const saved=await page.evaluate(()=>Array.from({length:localStorage.length},(_,i)=>localStorage.getItem(localStorage.key(i)!)).join(' '));
  for(const value of [...rejected,'SYNTHETIC_REJECTED_CONTENT_DO_NOT_READ'])expect(saved).not.toContain(value);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[])).toEqual([]);
  expect(posts).toEqual([]);
});

for(const newSession of [false,true]){
  test(`full queue keeps the ${newSession?'new-session':'existing-session'} draft and selected file until a terminal record makes room`,async({page})=>{
    const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
    const blockedRequests:string[]=[];
    // Explicit synthetic historical queue, not actual model runs. Auto-run
    // is disabled before mounting; no requests are served by a provider.
    await page.addInitScript(({newSession})=>{
      const sessionId='capacity-fixture',now=Date.now();
      const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
        modelConfig:{provider:'ollama',model:'capacity-fixture',baseUrl:'http://127.0.0.1:11986',maxTokens:256,temperature:0},
        providerAccessPoints:{ollama:'http://127.0.0.1:11986'}});
      save('manus-agent-store',{sessions:[{id:sessionId,title:'Capacity fixture',status:'idle',timestamp:now}],
        currentSessionId:newSession?null:sessionId});
      save('manus-task-queue-store',{runnerEnabled:false,tasks:Array.from({length:100},(_,i)=>({
        id:'capacity-'+(99-i),sessionId,title:'Capacity task '+(99-i),payload:'Synthetic queued objective '+(99-i),
        status:i===99?'paused':'queued',createdAt:now-i,updatedAt:now-i,attempts:0,
      }))});
    },{newSession});
    await page.route('**/*',route=>{
      const request=route.request(),dest=new URL(request.url()),method=request.method();
      if(dest.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(dest.pathname))return route.continue();
      blockedRequests.push(method+' '+dest.origin+dest.pathname);return route.abort();
    });
    await page.goto(url);
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    const editor=page.getByPlaceholder('Describe your next objective...');
    const send=button('Send objective'),preview=button('Preview Brief');
    const warning=page.getByRole('status').filter({hasText:'The task queue is full. Finish or cancel an unfinished task before sending. Your draft is unchanged.'});
    const readState=()=>page.evaluate(()=>{
      const read=(key:string)=>JSON.parse(localStorage.getItem(key)||'{}').state;
      return {agent:read('manus-agent-store'),queue:read('manus-task-queue-store'),
        messages:read('manus-transcript-store')?.messagesBySession||{},
        events:read('manus-transcript-store')?.eventsBySession||{},
        approvals:read('manus-approval-store')?.requests||[],
        draft:localStorage.getItem('manus-composer-draft-v2:'+
          (read('manus-agent-store').currentSessionId?'session:capacity-fixture':'new')),
        recent:localStorage.getItem('manus-recent-objectives')};
    });
    await expect(button('Auto-run Off')).toBeVisible();
    const options=button('Options');
    if(await options.getAttribute('aria-expanded')!=='true')await options.click();
    const draft='Use Attachments.readText on the selected file capacity-fixture.txt. Reply with its exact text.';
    await editor.fill(draft);
    await page.locator('input[type=file]:not([webkitdirectory])').setInputFiles({
      name:'capacity-fixture.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC_CAPACITY_FILE_BYTES_MUST_NOT_PERSIST'),
    });
    await expect(button('capacity-fixture.txt')).toBeVisible();
    await expect(warning).toHaveCount(1);
    await expect(send).toBeDisabled();
    await expect(preview).toBeEnabled();
    const initial=await readState();
    expect(initial.queue.tasks).toHaveLength(100);
    expect(initial.queue.tasks.at(-1)).toMatchObject({id:'capacity-0',status:'paused'});
    expect(initial.agent.currentSessionId).toBe(newSession?null:'capacity-fixture');
    expect(initial.draft).toBe(draft);
    expect(initial.messages).toEqual({});
    expect(initial.approvals).toEqual([]);
    // A real keyboard submission reaches the handler even when the button
    // is disabled; it must not mutate any of these persisted records.
    await editor.press('Enter');
    await expect(editor).toHaveValue(draft);
    expect(await readState()).toEqual(initial);
    await preview.click();
    await expect(button('Run Brief')).toBeDisabled();
    await expect(warning.last()).toBeVisible();
    await expect(page.locator('pre').last()).toContainText('capacity-fixture.txt');
    await button('Continue Editing').click();
    await expect(button('Run Brief')).toHaveCount(0);
    expect(await readState()).toEqual(initial);
    await expect(button('capacity-fixture.txt')).toBeVisible();
    await expect(button('Revoke capacity-fixture.txt')).toHaveCount(0);
    await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
    expect(blockedRequests).toEqual([]);

    // Cancel a visible *existing* task deliberately (not via the cap).
    // The oldest paused task and every other accepted task remain queued.
    const queue=page.getByRole('region',{name:'Run details'}).locator('section')
      .filter({has:page.getByRole('heading',{name:'Task Queue',exact:true})});
    await expect(queue).toHaveCount(1);
    await expect(queue.getByText('Capacity task 99',{exact:true})).toBeVisible();
    await queue.getByTitle('Cancel task').first().click();
    await expect.poll(async()=>(await readState()).queue.tasks[0].status).toBe('cancelled');
    const relieved=await readState();
    expect(relieved.queue.tasks[0].id).toBe('capacity-99');
    expect(relieved.queue.tasks.slice(1)).toEqual(initial.queue.tasks.slice(1));
    await expect(warning).toHaveCount(0);
    await expect(send).toBeEnabled();
    await expect(editor).toHaveValue(draft);
    await expect(button('capacity-fixture.txt')).toBeVisible();
    // Freeing capacity does not auto-submit. Only this explicit subsequent
    // Send consumes the original draft and stages the selected file.
    await send.click();
    await expect(editor).toHaveValue('');
    await expect(button('Revoke capacity-fixture.txt')).toBeVisible();
    const after=await readState();
    const row=after.queue.tasks[0];
    expect(row.status).toBe('queued');
    expect(row.attempts).toBe(0);
    expect(row.attachmentCount).toBe(1);
    expect(row.id).not.toBe('capacity-99');
    expect(after.queue.runnerEnabled).toBe(false);
    expect(after.queue.tasks).toHaveLength(100);
    expect(after.queue.tasks.slice(1)).toEqual(initial.queue.tasks.slice(1));
    expect(after.queue.tasks.at(-1)).toMatchObject({id:'capacity-0',status:'paused'});
    expect(after.agent.sessions).toHaveLength(newSession?2:1);
    expect(after.agent.currentSessionId).toBe(row.sessionId);
    expect(newSession?row.sessionId!=='capacity-fixture':row.sessionId==='capacity-fixture').toBe(true);
    const prefix='Manus composer payload: agent-brief/v1\n';
    expect(row.payload.startsWith(prefix)).toBe(true);
    const brief=JSON.parse(row.payload.slice(prefix.length));
    expect(brief.objective).toBe(draft);
    expect(brief.attachmentCount).toBe(1);
    expect(brief.context).toContain('capacity-fixture.txt');
    expect(after.messages[row.sessionId]).toHaveLength(1);
    expect(after.messages[row.sessionId][0]).toMatchObject({role:'user',content:draft,taskId:row.id,privateFileTask:true});
    expect(await page.evaluate(({newSession})=>localStorage.getItem('manus-composer-draft-v2:'+(newSession?'new':'session:capacity-fixture')),{newSession})).toBeNull();
    expect(after.approvals).toEqual([]);
    expect(JSON.stringify(after)).not.toContain('SYNTHETIC_CAPACITY_FILE_BYTES_MUST_NOT_PERSIST');
    expect(blockedRequests).toEqual([]);
  });
}


test.describe('explicit local ordinary attachment inspection',()=>{
  test.use({serviceWorkers:'block'});
  const owner='attachment-inspection-a',other='attachment-inspection-b';
  const fixtureFile=(suffix:string,text:string|Buffer)=>({
    name:'local-review-'+suffix+'.txt',mimeType:'text/plain',
    buffer:typeof text==='string'?Buffer.from(text):text,
  });
  type InspectionFixture={reads:string[];hold:boolean;pending:Array<()=>void>};
  async function inspectionSetup(page:import('@playwright/test').Page){
    const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
    const prohibited:string[]=[];
    await page.route('**/*',route=>{
      const request=route.request(),target=new URL(request.url());
      let path:string;
      try{path=decodeURIComponent(target.pathname);}catch{path='\u0000';}
      if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&
        !/[\u0000-\u0020\u007f%\\]/.test(path)&&!path.split('/').some(part=>part==='.'||part==='..')&&
        !/^\/+api(?:\/|$)/i.test(path))return route.continue();
      prohibited.push(request.method()+' '+target.origin+target.pathname);return route.abort();
    });
    await page.setViewportSize({width:1600,height:1100});
    await page.addInitScript(({owner,other})=>{
      const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      if(!localStorage.getItem('ai-agent-settings')){
        const now=Date.now(),endpoint='http://127.0.0.1:11986';
        save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
          modelConfig:{provider:'ollama',model:'attachment-inspection-fixture',baseUrl:endpoint,maxTokens:256,temperature:0},
          providerAccessPoints:{ollama:endpoint}});
        save('manus-agent-store',{currentSessionId:owner,sessions:[
          {id:owner,title:'Local review fixture A',status:'idle',timestamp:now},
          {id:other,title:'Local review fixture B',status:'idle',timestamp:now-1},
        ]});
        save('manus-task-queue-store',{tasks:[],runnerEnabled:false});
        localStorage.setItem('manus-composer-draft-v2:session:'+owner,'Keep the original local draft.');
        localStorage.setItem('manus-composer-draft-v2:session:'+other,'Keep the other local draft.');
      }
      const fixture:InspectionFixture={reads:[],hold:false,pending:[]};
      Object.defineProperty(window,'__attachmentInspectionFixture',{configurable:true,value:fixture});
      const original=File.prototype.arrayBuffer;
      // Only the synthetic named fixture files are measured/held; the
      // browser still reads the real selected File bytes through its method.
      Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,writable:true,
        value:async function(this:File){
          if(!/^local-review-[a-z]+\.txt$/.test(this.name))return Reflect.apply(original,this,[]);
          fixture.reads.push(this.name);
          const held=fixture.hold,bytes=await Reflect.apply(original,this,[]);
          if(held)return new Promise<ArrayBuffer>(resolve=>fixture.pending.push(()=>resolve(bytes)));
          return bytes;
        }});
    },{owner,other});
    await page.goto(url);
    const editor=page.getByPlaceholder('Describe your next objective...');
    await expect(editor).toHaveValue('Keep the original local draft.');
    await page.getByRole('button',{name:'Options',exact:true}).click();
    const input=page.getByLabel('Attach text files',{exact:true});
    const inspect=page.getByRole('button',{name:'Inspect selected text locally',exact:true});
    const panel=page.getByRole('region',{name:'Local attachment inspection',exact:true});
    const literal=panel.locator('pre[aria-label="Complete escaped local attachment text"]');
    const close=panel.getByRole('button',{name:'Close local file preview',exact:true});
    const remove=page.getByTitle('Remove attachment');
    const send=page.getByRole('button',{name:'Send objective',exact:true});
    const stats=()=>page.evaluate(()=>{
      // This is the exact synthetic fixture's own data property. Validate
      // its bounded shape in this page callback before observing or editing it.
      const own=(target:object,key:PropertyKey):unknown=>{
        const descriptor=Object.getOwnPropertyDescriptor(target,key);
        return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      };
      const f=own(window,'__attachmentInspectionFixture');
      if(!f||typeof f!=='object'||!('hold' in f))throw Error('Missing synthetic attachment inspection fixture.');
      const reads=own(f,'reads'),held=own(f,'hold'),pending=own(f,'pending');
      if(!Array.isArray(reads)||reads.length>64||!reads.every((name:unknown)=>typeof name==='string'&&name.length<=128)||
        typeof held!=='boolean'||Object.getOwnPropertyDescriptor(f,'hold')?.writable!==true||
        !Array.isArray(pending)||pending.length>64||!pending.every((finish:unknown)=>typeof finish==='function'))
        throw Error('Invalid synthetic attachment inspection fixture.');
      return {reads:[...reads],pending:pending.length};
    });
    const hold=()=>page.evaluate(()=>{
      // This is the exact synthetic fixture's own data property. Validate
      // its bounded shape in this page callback before observing or editing it.
      const own=(target:object,key:PropertyKey):unknown=>{
        const descriptor=Object.getOwnPropertyDescriptor(target,key);
        return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      };
      const f=own(window,'__attachmentInspectionFixture');
      if(!f||typeof f!=='object'||!('hold' in f))throw Error('Missing synthetic attachment inspection fixture.');
      const reads=own(f,'reads'),held=own(f,'hold'),pending=own(f,'pending');
      if(!Array.isArray(reads)||reads.length>64||!reads.every((name:unknown)=>typeof name==='string'&&name.length<=128)||
        typeof held!=='boolean'||Object.getOwnPropertyDescriptor(f,'hold')?.writable!==true||
        !Array.isArray(pending)||pending.length>64||!pending.every((finish:unknown)=>typeof finish==='function'))
        throw Error('Invalid synthetic attachment inspection fixture.');
      f.hold=true;
    });
    const release=()=>page.evaluate(()=>{
      // This is the exact synthetic fixture's own data property. Validate
      // its bounded shape in this page callback before observing or editing it.
      const own=(target:object,key:PropertyKey):unknown=>{
        const descriptor=Object.getOwnPropertyDescriptor(target,key);
        return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      };
      const f=own(window,'__attachmentInspectionFixture');
      if(!f||typeof f!=='object'||!('hold' in f))throw Error('Missing synthetic attachment inspection fixture.');
      const reads=own(f,'reads'),held=own(f,'hold'),pending=own(f,'pending');
      if(!Array.isArray(reads)||reads.length>64||!reads.every((name:unknown)=>typeof name==='string'&&name.length<=128)||
        typeof held!=='boolean'||Object.getOwnPropertyDescriptor(f,'hold')?.writable!==true||
        !Array.isArray(pending)||pending.length>64||!pending.every((finish:unknown)=>typeof finish==='function'))
        throw Error('Invalid synthetic attachment inspection fixture.');
      f.hold=false;for(const finish of pending.splice(0))finish();
    });
    const settle=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const saved=()=>page.evaluate(({owner,other})=>({
      queue:localStorage.getItem('manus-task-queue-store'),
      transcript:localStorage.getItem('manus-transcript-store'),
      approvals:localStorage.getItem('manus-approval-store'),
      draft:localStorage.getItem('manus-composer-draft-v2:session:'+owner),
      otherDraft:localStorage.getItem('manus-composer-draft-v2:session:'+other),
    }),{owner,other});
    const startHeld=async()=>{
      await hold();
      const beforeReads=(await stats()).reads.length;
      // A center-clickable button alone does not establish the product's
      // exact, fully exposed current-control requirement. The options/outer
      // scroll geometry can still be settling after the file selection.
      // Observe the same actual button, chip and synthetic owner before one
      // genuine click, without moving/scanning another input or granting it.
      await expect(inspect).toHaveCount(1);
      const exact=await inspect.elementHandle();
      if(!exact)throw Error('Missing current held inspection control.');
      try{
        let readiness=await exact.evaluate(async(button,owner)=>{
          if(!(button instanceof HTMLButtonElement))return {ready:false,category:'not-button'};
          const agentPath='/src/store/useAgentStore.ts',draftPath='/src/lib/composerDrafts.ts';
          const {useAgentStore}=await import(agentPath),{composerDrafts}=await import(draftPath);
          const ownerRecord=()=>{
            const state=useAgentStore.getState();
            const matches=state.sessions.filter((record:{id:string})=>record.id===owner);
            return state.view==='workspace'&&state.currentSessionId===owner&&matches.length===1?matches[0]:null;
          };
          const record=ownerRecord(),scope=composerDrafts.getScope(),view=window.visualViewport;
          const host=button.parentElement,group=host?.parentElement,scroller=group?.parentElement,stage=button.closest('.workspace-stage');
          const chips=group?.querySelectorAll<HTMLButtonElement>(':scope > button[title="Remove attachment"]');
          const chip=chips?.length===1?chips[0]:null,name=chip?.textContent;
          if(!record||scope.owner!==owner||!composerDrafts.isCurrent(scope)||
            !(host instanceof HTMLDivElement)||!group||!(scroller instanceof HTMLElement)||!stage||!chip||!name||!/^local-review-[a-z]+\.txt$/.test(name))
            return {ready:false,category:'initial-owner-control'};
          const owned=()=>ownerRecord()===record&&composerDrafts.getScope()===scope&&composerDrafts.isCurrent(scope)&&
            document.querySelectorAll('.workspace-stage').length===1&&document.querySelector('.workspace-stage')===stage&&
            stage.isConnected&&scroller.isConnected&&stage.contains(scroller)&&group.isConnected&&group.parentElement===scroller&&
            host.isConnected&&host.parentElement===group&&
            button.isConnected&&button.parentElement===host&&button.type==='button'&&!button.disabled&&
            button.textContent==='Inspect selected text locally'&&button.hasAttribute('data-attachment-inspect-trigger')&&
            host.querySelectorAll('[data-attachment-inspect-trigger]').length===1&&
            group.querySelectorAll(':scope > button[title="Remove attachment"]').length===1&&
            group.querySelector(':scope > button[title="Remove attachment"]')===chip&&chip.isConnected&&chip.textContent===name;
          const geometry=(target:HTMLElement,viewport:number[])=>{
            const box=target.getBoundingClientRect(),rect=[box.left,box.top,box.right,box.bottom];
            let l=0,t=0,r=viewport[2],b=viewport[3],drawn=box.width>0&&box.height>0&&rect.every(Number.isFinite);
            const chain:unknown[][]=[];
            for(let current:HTMLElement|null=target;current;current=current.parentElement){
              if(chain.length>=128){drawn=false;break;}
              const bounds=current.getBoundingClientRect(),css=getComputedStyle(current);
              const values=[bounds.left,bounds.top,bounds.right,bounds.bottom,current.clientLeft,current.clientTop,
                current.clientWidth,current.clientHeight,current.scrollLeft,current.scrollTop];
              if(!values.every(Number.isFinite)||css.display==='none'||css.visibility!=='visible'||
                Number(css.opacity)!==1||current.hidden||current.inert||current.getAttribute('aria-hidden')==='true')drawn=false;
              chain.push([...values,css.overflowX,css.overflowY]);
              if(current===target)continue;
              const x=bounds.left+current.clientLeft,y=bounds.top+current.clientTop;
              if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);r=Math.min(r,x+current.clientWidth);}
              if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);b=Math.min(b,y+current.clientHeight);}
            }
            const clip=[l,t,r,b],horizontal=drawn&&box.left>=l&&box.right<=r,vertical=drawn&&box.top>=t&&box.bottom<=b;
            const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
            const hits=horizontal&&vertical?[[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],
              [box.right-dx,box.bottom-dy],[(box.left+box.right)/2,(box.top+box.bottom)/2]].filter(([x,y])=>{
                const hit=document.elementFromPoint(x,y);return !!hit&&target.contains(hit);
              }).length:0;
            return {ready:horizontal&&vertical&&hits===5,drawn,horizontal,vertical,rect:rect.every(Number.isFinite)?rect:[],
              clip:clip.every(Number.isFinite)?clip:[],hits,ancestors:chain.length,key:JSON.stringify([chain,rect,clip,hits])};
          };
          const sample=()=>{
            const fail=(category:string)=>({ready:false,category,key:'',target:null,source:null,viewport:null});
            if(!owned())return fail('owner-control');
            if(document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||
              document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]'))return fail('focus-visibility-dialog');
            const v=window.visualViewport,width=window.innerWidth,height=window.innerHeight;
            if(v!==view||![width,height].every(Number.isFinite)||width<=0||height<=0||
              (v&&(![v.width,v.height].every(Number.isFinite)||v.width<=0||v.height<=0||
                v.scale!==1||v.offsetLeft!==0||v.offsetTop!==0)))return fail('viewport');
            const viewport=[width,height,v?Math.min(width,v.width):width,v?Math.min(height,v.height):height];
            const target=geometry(button,viewport),source=geometry(chip,viewport);
            if(!owned()||window.visualViewport!==view||window.innerWidth!==width||window.innerHeight!==height||
              !document.hasFocus()||document.hidden)return fail('changed');
            const ready=target.ready&&source.ready;
            const brief=({rect,clip,hits,ancestors,drawn,horizontal,vertical}:ReturnType<typeof geometry>)=>
              ({rect,clip,hits,ancestors,drawn,horizontal,vertical});
            return {ready,category:ready?'exposed':!target.ready?'trigger-geometry':'chip-geometry',
              key:JSON.stringify([viewport,target.key,source.key]),target:brief(target),source:brief(source),viewport};
          };
          const brief=({ready,category,target,source,viewport}:ReturnType<typeof sample>)=>({ready,category,target,source,viewport});
          // The attachment group is a direct child of the existing optional
          // controls scroller. If both controls are vertically clipped, an
          // actual reader wheel on that surface may reveal both, not just
          // the button center that Playwright can auto-scroll into view.
          const outer=()=>{
            const chain:number[][]=[];
            for(let parent=scroller.parentElement;parent;parent=parent.parentElement)
              chain.push([parent.scrollTop,parent.scrollLeft,parent.clientWidth,parent.clientHeight]);
            return JSON.stringify([window.scrollX,window.scrollY,chain]);
          };
          const scrollerShape=()=>JSON.stringify([scroller.scrollHeight,scroller.clientWidth,scroller.clientHeight,scroller.scrollLeft]);
          const scrollOffer=(current:ReturnType<typeof sample>)=>{
            const fail=(category:string)=>({category});
            const {target,source,viewport}=current;
            if(current.ready||!target||!source||!viewport||!target.drawn||!source.drawn||
              !target.horizontal||!source.horizontal||(target.vertical&&source.vertical))return fail('not-vertical-reveal');
            if(!owned()||!/^(auto|scroll|overlay)$/.test(getComputedStyle(scroller).overflowY)||
              scroller.scrollHeight<=scroller.clientHeight)return fail('no-owned-overflow');
            // A clipping ancestor that moves with the row would invalidate
            // the viewport fit interval. This fixture's host/group are not
            // nested scrollers; refuse if that real structure has changed.
            for(const el of [host,group]){
              if(getComputedStyle(el).overflowY!=='visible')return fail('nested-clip');
            }
            const top=scroller.scrollTop,max=scroller.scrollHeight-scroller.clientHeight;
            if(![top,max].every(Number.isFinite)||top<0||top>max)return fail('scroll-offset');
            const low=Math.max(target.rect[3]-target.clip[3],source.rect[3]-source.clip[3],-top);
            const high=Math.min(target.rect[1]-target.clip[1],source.rect[1]-source.clip[1],max-top);
            if(![low,high].every(Number.isFinite)||Math.ceil(low)>Math.floor(high))return fail('no-exact-fit');
            // A small bounded slack within the measured common fit interval
            // allows integer wheel motion; never choose an overshoot.
            const delta=low>0?Math.min(Math.ceil(low)+4,Math.floor(high)):
              high<0?Math.max(Math.floor(high)-4,Math.ceil(low)):0;
            if(!delta||Math.abs(delta)>Math.min(320,scroller.clientHeight))return fail('wheel-bound');
            const g=geometry(scroller,viewport),box=scroller.getBoundingClientRect();
            if(!g.drawn||g.clip.length!==4)return fail('scroller-geometry');
            const left=Math.max(box.left+scroller.clientLeft,g.clip[0])+6;
            const right=Math.min(box.left+scroller.clientLeft+scroller.clientWidth,g.clip[2])-6;
            const upper=Math.max(box.top+scroller.clientTop,g.clip[1])+6;
            const bottom=Math.min(box.top+scroller.clientTop+scroller.clientHeight,g.clip[3])-6;
            if(right<=left||bottom<=upper)return fail('scroller-empty');
            let point:{x:number;y:number}|null=null;
            for(const fy of [.5,.25,.75,.1,.9]){
              for(const fx of [.5,.25,.75,.1,.9]){
                const x=left+(right-left)*fx,y=upper+(bottom-upper)*fy,hit=document.elementFromPoint(x,y);
                if(!hit||!scroller.contains(hit)||hit.closest('input,textarea,select,[contenteditable="true"]'))continue;
                let nested=false;
                for(let el:Element|null=hit;el&&el!==scroller;el=el.parentElement){
                  if(/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)&&el.scrollHeight>el.clientHeight){nested=true;break;}
                }
                if(!nested){point={x,y};break;}
              }
              if(point)break;
            }
            if(!point||!owned())return fail('no-visible-wheel-hit');
            const shape=scrollerShape(),outside=outer(),wheel={point,delta,top,max};
            return {category:'vertical-reveal',wheel,shape,outside,key:JSON.stringify([current.key,g.key,shape,outside,wheel])};
          };
          const installMarker=(current:ReturnType<typeof sample>)=>{
            const marker={calls:0,trusted:false,exact:false,visible:false,settledSame:false,at:null as ReturnType<typeof brief>|null};
            const settled=current.key;
            Object.defineProperty(button,'__fixturePositiveInspectionActivation',{configurable:true,value:marker});
            button.addEventListener('click',event=>{
              if(event.currentTarget!==button)return;
              marker.calls++;marker.trusted=event.isTrusted;
              marker.exact=owned()&&event.target instanceof Node&&button.contains(event.target);
              const now=sample();marker.visible=now.ready;marker.settledSame=now.key===settled;marker.at=brief(now);
            },{capture:true,once:true});
            return {...brief(current),stable:3};
          };
          let previous='',stable=0,current=sample(),lastOffer=scrollOffer(current);
          const deadline=performance.now()+4000;
          for(let frame=0;frame<120&&performance.now()<deadline;frame++){
            await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
            current=sample();lastOffer=scrollOffer(current);
            const key=current.ready?'exposed:'+current.key:
              ('wheel' in lastOffer&&lastOffer.wheel?'wheel:'+lastOffer.key:'');
            stable=key?(key===previous?stable+1:1):0;previous=key;
            if(stable===3)break;
          }
          if(stable!==3)return {...brief(current),ready:false,stable,scrollCategory:lastOffer.category};
          if(current.ready)return installMarker(current);
          if(!('wheel' in lastOffer)||!lastOffer.wheel)return {...brief(current),ready:false,stable,scrollCategory:lastOffer.category};
          const plan=lastOffer;let positioned=false,finished=false;
          // Keep the exact original DOM/owner binding through the external
          // user-like wheel. The fixture's callbacks are read-only, except
          // for the existing test marker after successful exposure.
          const continuation=Object.freeze({
            recheck:()=>{
              const fresh=scrollOffer(sample());
              if(positioned||finished||!('wheel' in fresh)||!fresh.wheel||fresh.key!==plan.key)
                return {ready:false,category:'wheel-target-changed'};
              positioned=true;return {ready:true,wheel:plan.wheel};
            },
            finish:async()=>{
              if(!positioned||finished)return {ready:false,category:'wheel-not-current'};
              finished=true;
              const unchanged=()=>owned()&&outer()===plan.outside&&scrollerShape()===plan.shape;
              const moved=()=>plan.wheel.delta*(scroller.scrollTop-plan.wheel.top)>0;
              let old='',count=0,observed=sample();
              const until=performance.now()+4000;
              for(let frame=0;frame<120&&performance.now()<until;frame++){
                await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
                observed=sample();
                if(!unchanged())return {...brief(observed),ready:false,category:'wheel-outer-or-owner-changed'};
                const key=observed.ready&&moved()?observed.key:'';
                count=key?(key===old?count+1:1):0;old=key;
                if(count===3)break;
              }
              if(count!==3||!unchanged()||!moved())return {...brief(observed),ready:false,stable:count,
                category:'wheel-did-not-fully-reveal',before:plan.wheel.top,after:scroller.scrollTop};
              return installMarker(observed);
            },
          });
          Object.defineProperty(button,'__fixturePositiveInspectionReveal',{configurable:true,value:continuation});
          return {...brief(current),ready:false,stable,wheel:plan.wheel};
        },owner);
        if(!readiness.ready&&'wheel' in readiness&&readiness.wheel){
          const planned=readiness.wheel;
          const invoke=async(operation:'recheck'|'finish')=>exact.evaluate(async(button,operation)=>{
            const descriptor=Object.getOwnPropertyDescriptor(button,'__fixturePositiveInspectionReveal');
            const value:unknown=descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
            if(!value||typeof value!=='object'||!('recheck' in value)||!('finish' in value)||
              typeof value.recheck!=='function'||typeof value.finish!=='function')throw Error('Missing exact held inspection reveal.');
            return operation==='recheck'?value.recheck():await value.finish();
          },operation);
          await page.mouse.move(planned.point.x,planned.point.y);
          expect(await invoke('recheck')).toEqual({ready:true,wheel:planned});
          // One genuine wheel on the fully hit, nonnested, visible scroller.
          // No evaluator changes a scroll offset or activates the button.
          await page.mouse.wheel(0,planned.delta);
          readiness=await invoke('finish');
        }
        if(!readiness.ready)throw Error('Held inspection current-control precondition: '+JSON.stringify(readiness));
        const activation=()=>exact.evaluate(button=>{
          const descriptor=Object.getOwnPropertyDescriptor(button,'__fixturePositiveInspectionActivation');
          const value:unknown=descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
          return value;
        });
        try{
          await exact.click();
          await expect(panel.getByRole('status')).toHaveText('Reading the selected file locally.');
          await expect.poll(async()=>(await stats()).pending).toBe(1);
          await expect(literal).toHaveCount(0);
          expect(await activation()).toMatchObject({calls:1,trusted:true,exact:true,visible:true,settledSame:true});
        }catch(error){
          // Failure-only synthetic fixture counters and typed geometry. No
          // selected text, chip label, saved draft or other data is reported.
          const marker=await activation().catch(()=>null),counts=await stats().then(value=>({reads:value.reads.length,pending:value.pending})).catch(()=>null);
          throw Error('Held attachment inspection did not reach the expected pending read: '+JSON.stringify({readiness,marker,beforeReads,counts}),{cause:error});
        }
      }finally{await exact.dispose();}
    };
    const retireHeld=async()=>{
      await expect(panel).toHaveCount(0);
      await release();await settle();
      await expect(panel).toHaveCount(0);await expect(literal).toHaveCount(0);
      expect((await stats()).pending).toBe(0);
    };
    return {input,inspect,panel,literal,close,remove,editor,send,stats,hold,release,settle,saved,startHeld,retireHeld,prohibited};
  }

  test('one trusted inspection reads one selected ordinary file, displays a complete literal, and does not grant or send',async({page})=>{
    test.setTimeout(60_000);
    const f=await inspectionSetup(page);
    await expect(f.inspect).toHaveCount(0);
    const text='  <b>literal</b>\r\n\t"garden" ☃\u202e\r\n';
    const expected='"  <b>literal</b>\\r\\n\\t\\"garden\\" ☃\\u202e\\r\\n"';
    await f.input.setInputFiles(fixtureFile('plain',text));
    await expect(f.inspect).toBeVisible();await f.settle();
    const baseline=await f.saved();
    expect(await f.stats()).toEqual({reads:[],pending:0});
    await f.inspect.evaluate(button=>(button as HTMLButtonElement).click());
    await f.settle();await expect(f.panel).toHaveCount(0);
    expect((await f.stats()).reads).toEqual([]);
    await f.inspect.click();
    await expect(f.literal).toBeVisible();
    expect(await f.literal.textContent()).toBe(expected);
    expect(JSON.parse(expected)).toBe(text);
    await expect(f.literal.locator('b')).toHaveCount(0);
    expect(await f.stats()).toEqual({reads:['local-review-plain.txt'],pending:0});
    expect(await f.saved()).toEqual(baseline);
    await expect(f.editor).toHaveValue('Keep the original local draft.');
    await f.close.click();await expect(f.panel).toHaveCount(0);
    await f.remove.click();
    await f.input.setInputFiles(fixtureFile('bad',Buffer.from([0xc3,0x28])));
    await f.inspect.click();
    await expect(f.panel.getByRole('status')).toHaveText(/not supported ordinary UTF-8 text/);
    await expect(f.literal).toHaveCount(0);await f.close.click();await f.remove.click();
    await f.input.setInputFiles(fixtureFile('empty',''));
    await f.inspect.click();await expect(f.literal).toBeVisible();
    expect(await f.literal.textContent()).toBe('""');
    await f.close.click();await f.remove.click();
    const count=(await f.stats()).reads;
    expect(count).toEqual(['local-review-plain.txt','local-review-bad.txt','local-review-empty.txt']);
    await f.input.setInputFiles([fixtureFile('first','first'),fixtureFile('second','second')]);
    await expect(f.remove).toHaveCount(2);await expect(f.inspect).toHaveCount(0);
    await f.remove.first().click();await expect(f.inspect).toBeVisible();await f.remove.click();
    await f.input.setInputFiles({name:'local-review-page.html',mimeType:'text/html',buffer:Buffer.from('<p>separate</p>')});
    await expect(f.remove).toHaveCount(1);await expect(f.inspect).toHaveCount(0);await f.remove.click();
    await f.input.setInputFiles({name:'local-review-book.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
    await expect(f.remove).toHaveCount(0);await expect(f.inspect).toHaveCount(0);
    expect((await f.stats()).reads).toEqual(count);expect(await f.saved()).toEqual(baseline);
    await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
    expect(f.prohibited).toEqual([]);
  });

  test('replacement, removal, closing, Clear and Send retire an outstanding local inspection without leaking the bytes',async({page})=>{
    test.setTimeout(90_000);
    const f=await inspectionSetup(page);
    await f.input.setInputFiles(fixtureFile('replace','Old synthetic local text.'));
    await f.startHeld();
    const baseline=await f.saved();
    await f.input.setInputFiles(fixtureFile('replace','New synthetic local text.'));
    await f.retireHeld();expect(await f.saved()).toEqual(baseline);
    expect((await f.stats()).reads).toEqual(['local-review-replace.txt']);
    await f.inspect.click();await expect(f.literal).toBeVisible();
    expect(await f.literal.textContent()).toBe('"New synthetic local text."');
    await f.close.click();await f.startHeld();
    await f.remove.click();await f.retireHeld();
    await expect(f.inspect).toHaveCount(0);expect(await f.saved()).toEqual(baseline);
    await f.input.setInputFiles(fixtureFile('close','Retired close text.'));
    await f.startHeld();await f.close.click();await f.retireHeld();
    expect(await f.saved()).toEqual(baseline);
    await f.startHeld();
    await page.getByRole('button',{name:'Clear',exact:true}).click();
    await f.retireHeld();await expect(f.inspect).toHaveCount(0);await expect(f.editor).toHaveValue('');
    await f.editor.fill('Use the selected attachment later.');
    await f.input.setInputFiles(fixtureFile('send','Never put this local preview in the queue.'));
    await f.startHeld();
    await f.send.click();await f.retireHeld();
    await expect(f.inspect).toHaveCount(0);
    const after=await f.saved(),queue=JSON.parse(after.queue||'{}').state;
    expect(queue.runnerEnabled).toBe(false);expect(queue.tasks).toHaveLength(1);
    expect(queue.tasks[0]).toMatchObject({sessionId:owner,status:'queued',attachmentCount:1});
    expect(queue.tasks[0].payload).toContain('Use the selected attachment later.');
    expect(JSON.stringify(after)).not.toContain('Never put this local preview in the queue.');
    expect(JSON.stringify(after)).not.toContain('Old synthetic local text.');
    expect(after.otherDraft).toBe(baseline.otherDraft);
    expect((await f.stats()).reads).toEqual([
      'local-review-replace.txt','local-review-replace.txt','local-review-replace.txt',
      'local-review-close.txt','local-review-close.txt','local-review-send.txt',
    ]);
    await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
    expect(f.prohibited).toEqual([]);
  });

  test('the exact trusted activation and pending read retire across owner, same-id record, view and page lifetime changes',async({page})=>{
    test.setTimeout(90_000);
    const f=await inspectionSetup(page);
    for(const mode of ['owner','record','view','selection'] as const){
      await f.input.setInputFiles(fixtureFile('aba','Synthetic owner-lifetime text.'));
      await expect(f.inspect).toBeVisible();
      const exact=await f.inspect.elementHandle();if(!exact)throw Error('Expected current local inspection control');
      await exact.evaluate(async(button,{owner,other,mode})=>{
        const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
        const marker={calls:0,trusted:false,transition:false,restored:false};
        Object.defineProperty(button,'__fixtureInspectionActivation',{configurable:true,value:marker});
        // Genuine React capture precedes native target capture. Retire
        // that original acceptance before its same event reaches bubble.
        button.addEventListener('click',event=>{
          if(!event.isTrusted||event.currentTarget!==button||!button.isConnected||
            useAgentStore.getState().currentSessionId!==owner)return;
          marker.calls++;marker.trusted=true;
          if(mode==='owner'){
            useAgentStore.getState().setCurrentSession(other);
            marker.transition=useAgentStore.getState().currentSessionId===other;
            useAgentStore.getState().setCurrentSession(owner);
            marker.restored=useAgentStore.getState().currentSessionId===owner;
          }else if(mode==='view'){
            useAgentStore.getState().setView('settings');
            marker.transition=useAgentStore.getState().view==='settings';
            useAgentStore.getState().setView('workspace');
            marker.restored=useAgentStore.getState().view==='workspace';
          }else if(mode==='selection'){
            const stage=button.closest('.workspace-stage');
            const inputs=stage?.querySelectorAll<HTMLInputElement>('input[type="file"][aria-label="Attach text files"]');
            if(!inputs||inputs.length!==1||!inputs[0].isConnected)throw Error('Missing exact synthetic attachment chooser');
            const input=inputs[0];
            // Two synthetic picker-result events within the genuine click,
            // with the same exact visible label but distinct File objects.
            const change=(text:string)=>{
              const picked=new File([text],'local-review-aba.txt',{type:'text/plain'}),transfer=new DataTransfer();
              transfer.items.add(picked);input.files=transfer.files;
              if(input.files?.length!==1||input.files[0].name!==picked.name||input.files[0].size!==picked.size)return false;
              input.dispatchEvent(new Event('change',{bubbles:true}));
              return input.isConnected&&Number(input.files?.length)===0;
            };
            marker.transition=change('Synthetic replacement text.');
            marker.restored=change('Synthetic owner-lifetime text.');
          }else{
            const before=useAgentStore.getState().sessions,source=before.find((item:{id:string})=>item.id===owner);
            if(!source)throw Error('Missing exact synthetic session');
            const replacement={...source};
            useAgentStore.setState({sessions:before.map((item:{id:string})=>item===source?replacement:item)});
            marker.transition=useAgentStore.getState().sessions.find((item:{id:string})=>item.id===owner)===replacement;
            useAgentStore.setState({sessions:before});
            marker.restored=useAgentStore.getState().sessions===before;
          }
        },{capture:true,once:true});
      },{owner,other,mode});
      await exact.click();
      expect(await exact.evaluate(el=>(el as HTMLElement&{__fixtureInspectionActivation?:unknown}).__fixtureInspectionActivation))
        .toEqual({calls:1,trusted:true,transition:true,restored:true});
      await f.settle();await expect(f.panel).toHaveCount(0);expect((await f.stats()).reads).toEqual([]);
      if(await f.remove.count())await f.remove.click();
    }
    for(const mode of ['owner','view','page'] as const){
      await f.input.setInputFiles(fixtureFile('pending','Retire this synthetic pending text.'));
      const baseline=await f.saved();
      await f.startHeld();
      if(mode==='page'){
        await page.evaluate(()=>{
          window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
          window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
        });
      }else{
        const proof=await page.evaluate(async({owner,other,mode})=>{
          const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
          if(mode==='owner'){
            useAgentStore.getState().setCurrentSession(other);
            const changed=useAgentStore.getState().currentSessionId===other;
            useAgentStore.getState().setCurrentSession(owner);
            return changed&&useAgentStore.getState().currentSessionId===owner;
          }
          useAgentStore.getState().setView('settings');
          const changed=useAgentStore.getState().view==='settings';
          useAgentStore.getState().setView('workspace');
          return changed&&useAgentStore.getState().view==='workspace';
        },{owner,other,mode});
        expect(proof).toBe(true);
      }
      await f.retireHeld();expect(await f.saved()).toEqual(baseline);
      // A batched return may leave the selected File in the composer. Remove
      // it through the real control so the next case owns just one fresh File.
      if(await f.remove.count())await f.remove.click();
    }
    expect((await f.stats()).reads).toEqual(['local-review-pending.txt','local-review-pending.txt','local-review-pending.txt']);
    await f.input.setInputFiles(fixtureFile('fresh','Fresh local inspection.'));
    await f.inspect.click();await expect(f.literal).toBeVisible();
    expect(await f.literal.textContent()).toBe('"Fresh local inspection."');
    // A reload drops the unsent File and its local preview, but not the
    // editable own draft. No saved preview is restored.
    await page.reload();
    await expect(f.editor).toHaveValue('Keep the original local draft.');
    await expect(f.inspect).toHaveCount(0);await expect(f.panel).toHaveCount(0);
    expect(JSON.stringify(await f.saved())).not.toContain('Fresh local inspection.');
    await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
    expect(f.prohibited).toEqual([]);
  });
});
