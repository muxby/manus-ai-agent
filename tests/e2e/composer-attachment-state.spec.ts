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
  await picker.setInputFiles(file('report.txt'));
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
