import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
test.beforeEach(async ({ page }, info) => {
  await page.route('**/*', r => new URL(r.request().url()).origin === new URL(url).origin ? r.continue() : r.abort());
  await page.addInitScript(({includeProvenance,includePrivateAnswers}) => {
    const t = 1746460800000;
    const save = (key: string, state: object) => localStorage.setItem(key, JSON.stringify({ version: 0, state }));
    save('ai-agent-settings', { onboarding_complete: true, shownTips: [] });
    save('manus-agent-store', {
      currentSessionId: 'other',
      sessions: ['chosen', 'empty', 'other'].map((id,i) => ({ id, title: ['Selected <Notes>', 'Blank notes', 'Other chat'][i], timestamp: t+i, status: 'idle' })),
    });
    const m = (id: string, role: string, content: string, n: number) => ({ id, role, content, timestamp: t+n });
    save('manus-transcript-store', { messagesBySession: {
      chosen: [m('c2','assistant','Sample answer · hello دنیا',2), m('c1','user','=My notes <em> & "detail"\napi_key: EXAMPLE-NOT-A-REAL-KEY',1), m('d','system','DIAGNOSTIC_ONLY',3)],
      other: [m('x','user','OTHER_SESSION_ONLY',0)],
    }, eventsBySession: { chosen: [{ id:'evt',sessionId:'chosen',type:'tool_result',label:'Read',detail:'WORKSPACE_FILE_ONLY',timestamp:t }] },
    summariesBySession: {chosen:'RAW_SUMMARY_ONLY'} });
    save('manus-workspace-index', { documents:[{id:'memory:fixture',source:'memory',title:'fixture',content:'NON_SESSION_INDEX_ONLY',updatedAt:t}] });
    const copied: string[] = [];
    const states = JSON.parse(localStorage.getItem('manus-agent-store')!);
    states.state.sessions.push(
      {id:'large', title:'Large notes', timestamp:t+3, status:'idle'},
      {id:'pages', title:'Many pages', timestamp:t+4, status:'idle'},
      {id:'cancel', title:'Cancel PDF', timestamp:t+5, status:'idle'},
    );
    if(includeProvenance) states.state.sessions.push({id:'provenance', title:'Note provenance fixture', timestamp:t+6, status:'idle'});
    localStorage.setItem('manus-agent-store', JSON.stringify(states));
    const messages = JSON.parse(localStorage.getItem('manus-transcript-store')!);
    messages.state.messagesBySession.large = [m('large-1', 'user', '🌳'.repeat(35_000), 1)];
    messages.state.messagesBySession.pages = [m('pages-1', 'user', 'Line of notes\n'.repeat(2000), 1)];
    messages.state.messagesBySession.cancel = [m('cancel-1', 'user', 'Line of notes\n'.repeat(1000), 1)];
    if(includePrivateAnswers) messages.state.messagesBySession.chosen.push(
      {...m('file-answer','assistant','VISIBLE_FILE_ANSWER_FIXTURE',4),source:'agent',privateFileTask:true,hiddenSource:'HIDDEN_FILE_SOURCE'},
      {...m('note-answer','assistant','VISIBLE_NOTE_ANSWER_FIXTURE',5),source:'agent',privateNoteTask:true,hiddenSource:'HIDDEN_NOTE_SOURCE'},
    );
    if(includeProvenance) messages.state.messagesBySession.provenance = [
      {...m('note-user','user','Look up literal digits.',1),source:'composer',privateNoteTask:true},
      {...m('note-result','assistant','001234',2),source:'verified-note-lookup',privateNoteTask:true,
        noteTitle:'HIDDEN_NOTE_TITLE',noteId:'HIDDEN_NOTE_ID',noteText:'HIDDEN_NOTE_BODY',taskId:'HIDDEN_TASK_ID'},
      {...m('malformed-result','assistant','9876\n',3),source:'verified-note-lookup',privateNoteTask:true},
      {...m('ordinary-result','assistant','5678',4),source:'agent',privateNoteTask:true},
    ];
    localStorage.setItem('manus-transcript-store', JSON.stringify(messages));
    Object.defineProperty(window, 'manusExportCopies', { value:copied });
    Object.defineProperty(navigator, 'clipboard', {
      configurable:true,
      value:{writeText:async (text: string) => { copied.push(text); }},
    });
  }, {includeProvenance: info.title.includes('verified local note provenance'),
    includePrivateAnswers: info.title.includes('scoped export copy')});
  await page.goto(url);
});

async function openExport(page: Page, title: string) {
  const row = page.locator('div.group').filter({ has: page.getByText(title, { exact: true }) })
    .filter({ has: page.getByTitle('Session options') }).last();
  await row.hover();
  await row.getByTitle('Session options').click();
  await page.getByRole('button', { name: 'Rename', exact: true }).locator('..').getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export session' });
  await expect(dialog).toBeVisible();
  return dialog;
}
async function download(page: Page, format: string, title = 'Selected <Notes>') {
  const dialog = await openExport(page, title);
  await dialog.getByLabel('Format', { exact: true }).selectOption(format);
  const preview = await dialog.locator('pre').innerText();
  const result = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Request download', exact: true }).click();
  const file = await result;
  expect(await file.failure()).toBeNull();
  await expect(dialog.getByRole('status')).toContainText('Download requested.');
  await expect(dialog.getByRole('status')).toContainText('cannot confirm the file was saved');
  await dialog.getByRole('button', {name:'Done', exact:true}).click();
  await expect(dialog).toBeHidden();
  return { data: await readFile((await file.path())!), filename: file.suggestedFilename(), preview };
}
test('actual non-active session JSON export has ordered chat, no unrelated or fabricated data', async ({ page }) => {
  const { data, filename, preview } = await download(page, 'json');
  expect(filename).toBe('Manus-Selected _Notes_.json');
  expect(data.toString()).toBe(preview);
  const result = JSON.parse(data.toString());
  expect(result.session).toEqual({ id:'chosen',title:'Selected <Notes>',status:'idle',timestamp:'2025-05-05T16:00:00.000Z' });
  expect(result.messages.map((m: { role: string; content: string }) => [m.role,m.content])).toEqual([
    ['user', '=My notes <em> & "detail"\napi_key: [redacted]'],
    ['assistant', 'Sample answer · hello دنیا'],
  ]);
  expect(preview).not.toMatch(/WORKSPACE_FILE_ONLY|DIAGNOSTIC_ONLY|OTHER_SESSION_ONLY|EXAMPLE-NOT-A-REAL-KEY|claude-3\.5-sonnet|15320/);
});
test('HTML, markdown and spreadsheet downloads preserve literal text without active formatting', async ({ page }) => {
  const html = await download(page, 'html');
  expect(html.data.toString()).toContain('&lt;em&gt; &amp; &quot;detail&quot;');
  expect(html.data.toString()).toContain('Sample answer · hello دنیا');
  expect(html.data.toString()).not.toContain('EXAMPLE-NOT-A-REAL-KEY');
  const md = await download(page, 'markdown');
  expect(md.filename.endsWith('.md')).toBeTruthy(); expect(md.data.toString()).toContain('```text\n=My notes');
  const csv = await download(page, 'csv');
  expect(csv.data.toString()).toContain('"\'=My notes <em> & ""detail""');
  expect(csv.data.toString()).toContain('Sample answer · hello دنیا');
});
test('empty transcript is reported without synthetic messages; PDF is a local file', async ({ page }) => {
  const empty = await download(page, 'json', 'Blank notes');
  expect(JSON.parse(empty.data.toString()).messages).toEqual([]);
  const pdf = await download(page, 'pdf');
  expect(pdf.filename.endsWith('.pdf')).toBeTruthy();
  expect(pdf.data.subarray(0,5).toString()).toBe('%PDF-');
  expect(pdf.preview).toContain('2 saved chat messages');
  expect(pdf.preview).toContain('Sample answer · hello دنیا');
});

test('workspace, command palette and operations export the same selected redacted chat only', async ({ page }) => {
  await page.getByText('Selected <Notes>', {exact:true}).click();
  const copied = () => page.evaluate(() => (window as unknown as {manusExportCopies:string[]}).manusExportCopies);
  const privateFixture = /WORKSPACE_FILE_ONLY|DIAGNOSTIC_ONLY|OTHER_SESSION_ONLY|EXAMPLE-NOT-A-REAL-KEY|RAW_SUMMARY_ONLY|NON_SESSION_INDEX_ONLY/;
  const verifyChat = (text: string) => {
    expect(text).toContain('Selected <Notes>');
    expect(text).toContain('Sample answer · hello دنیا');
    expect(text).toContain('api_key: [redacted]');
    expect(text).not.toMatch(privateFixture);
  };

  await page.getByTitle('Copy saved chat as Markdown').click();
  await expect.poll(async () => (await copied()).length).toBe(1);
  const markdown = (await copied())[0];
  verifyChat(markdown);

  await page.keyboard.press('Control+k');
  await page.getByRole('button',{name:/^Copy current session/}).click();
  await expect.poll(async () => (await copied()).length).toBe(2);
  expect((await copied())[1]).toBe(markdown);

  await page.getByTitle('Operations Center',{exact:true}).click();
  const operations = page.locator('section').filter({has:page.getByRole('heading',{name:'Operations Center',exact:true})});
  await operations.getByRole('button',{name:'Export',exact:true}).click();
  await operations.getByRole('button',{name:'Copy chat Markdown',exact:true}).click();
  await expect.poll(async () => (await copied()).length).toBe(3);
  expect((await copied())[2]).toBe(markdown);
  const response = page.waitForEvent('download');
  await operations.getByRole('button',{name:'Download chat JSON',exact:true}).click();
  const result = await response;
  const data = await readFile((await result.path())!, 'utf8');
  verifyChat(data);
  expect(Object.keys(JSON.parse(data))).toEqual(['format','session','messages']);
  expect(result.suggestedFilename()).toBe('Manus-Selected _Notes_.json');
});

test('large PDF is blocked, complete text-format download remains available', async ({page}) => {
  const dialog = await openExport(page, 'Large notes');
  await dialog.getByLabel('Format', {exact:true}).selectOption('pdf');
  await expect(dialog.getByRole('alert')).toContainText('PDF text exceeds 128 KiB');
  await expect(dialog.getByRole('button', {name:'Request download'})).toBeDisabled();
  await dialog.getByLabel('Format', {exact:true}).selectOption('json');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByText(/Showing only the first 32,768/)).toBeVisible();
  expect((await dialog.locator('pre').innerText()).length).toBeLessThanOrEqual(32_768);
  const result = page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Request download'}).click();
  const file = await result;
  const transcript = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(transcript.messages[0].content).toBe('🌳'.repeat(35_000));
  await expect(dialog.getByRole('status')).toContainText('Download requested.');
});

test('oversized PDF page count fails without downloading a partial file', async ({page}) => {
  test.setTimeout(60_000);
  const dialog = await openExport(page, 'Many pages');
  await dialog.getByLabel('Format', {exact:true}).selectOption('pdf');
  let downloads = 0; page.on('download',()=> downloads++);
  await dialog.getByRole('button',{name:'Request download'}).click();
  await expect(dialog.getByRole('alert')).toContainText('PDF would exceed 32 pages', {timeout:40_000});
  expect(downloads).toBe(0);
  await expect(dialog.getByRole('button',{name:'Request download'})).toBeEnabled();
  await dialog.getByLabel('Format',{exact:true}).selectOption('csv');
  const requested = page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Request download'}).click();
  const file = await requested;
  expect(await file.failure()).toBeNull();
  expect(downloads).toBe(1);
});

test('cancel closes active PDF preparation without issuing a download', async ({page}) => {
  const dialog = await openExport(page, 'Cancel PDF');
  await dialog.getByLabel('Format', {exact:true}).selectOption('pdf');
  let downloads = 0; page.on('download',()=> downloads++);
  await dialog.getByRole('button',{name:'Request download'}).click();
  await dialog.getByRole('button',{name:'Cancel preparation'}).click();
  await expect(dialog).toBeHidden();
  await page.waitForTimeout(250);
  expect(downloads).toBe(0);
  // The underlying session controls can be used again immediately.
  await expect(await openExport(page, 'Selected <Notes>')).toBeVisible();
});

test('verified local note provenance appears only for the valid visible result, with no hidden note inputs', async ({page}) => {
  const label='Verified local note lookup (not model-generated)';
  const hidden=/HIDDEN_NOTE_TITLE|HIDDEN_NOTE_ID|HIDDEN_NOTE_BODY|HIDDEN_TASK_ID|privateNoteTask|OTHER_SESSION_ONLY/;
  const dialog=await openExport(page,'Note provenance fixture');
  await expect(dialog.getByText(/no hidden note fields are added/)).toBeVisible();
  const markdown=await dialog.locator('pre[aria-label="Export preview"]').innerText();
  expect(markdown.split(label)).toHaveLength(2);
  expect(markdown).not.toMatch(hidden);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  const json=await download(page,'json','Note provenance fixture');
  expect(json.data.toString()).not.toMatch(hidden);
  const messages=JSON.parse(json.data.toString()).messages;
  expect(messages.filter((m:{source?:string})=>!!m.source)).toEqual([
    {role:'assistant',timestamp:'2025-05-05T16:00:00.002Z',content:'001234',source:'verified-note-lookup'},
  ]);
  const csv=await download(page,'csv','Note provenance fixture');
  const output=csv.data.toString();
  expect(output).not.toMatch(hidden);
  expect(output.split(label)).toHaveLength(2);
  expect(output).toContain('"session_id","session_title","role","timestamp","message","source"');
  expect(output).toContain('"assistant","2025-05-05T16:00:00.002Z","001234","'+label+'"');
});

test('scoped export copy includes visible private answers but refuses delayed stale fallback across sessions',async({page})=>{
  type Probe={attempts:string[];fallbacks:number;delay:boolean;reject?:()=>void};
  await page.evaluate(()=>{
    const probe:Probe={attempts:[],fallbacks:0,delay:true};
    Object.defineProperty(window,'manusScopedCopyProbe',{value:probe});
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:(text:string)=>{
        probe.attempts.push(text);
        if(!probe.delay)return Promise.resolve();
        return new Promise<void>((_resolve,reject)=>{probe.reject=()=>reject(Error('Synthetic delayed clipboard denial'));});
      }
    }});
    // No real clipboard access: both the direct write and legacy fallback
    // are replaced by local counters before any copy is requested.
    Object.defineProperty(document,'execCommand',{configurable:true,value:()=>{probe.fallbacks++;return true;}});
  });
  const state=()=>page.evaluate(()=>{
    const probe=(window as unknown as {manusScopedCopyProbe:Probe}).manusScopedCopyProbe;
    return {attempts:[...probe.attempts],fallbacks:probe.fallbacks};
  });
  const reject=()=>page.evaluate(async()=>{
    const probe=(window as unknown as {manusScopedCopyProbe:Probe}).manusScopedCopyProbe;
    probe.reject?.();await Promise.resolve();await Promise.resolve();
  });
  const select=async(title:string)=>{
    const row=page.locator('div.group').filter({has:page.getByText(title,{exact:true})})
      .filter({has:page.getByTitle('Session options')}).last();
    await row.getByText(title,{exact:true}).click();
  };
  await select('Selected <Notes>');
  const headerA=page.getByTitle('Copy saved chat as Markdown, including visible file or note answers');
  await headerA.click();
  await expect.poll(async()=>(await state()).attempts.length).toBe(1);
  await select('Other chat');
  await reject();
  await expect(page.getByTitle('Copy saved chat as Markdown')).toHaveText('Export');
  expect((await state()).fallbacks).toBe(0);

  await select('Selected <Notes>');
  await page.getByTitle('Operations Center',{exact:true}).click();
  const operations=page.locator('section').filter({has:page.getByText('Operations Center',{exact:true})});
  await operations.getByRole('button',{name:'Export',exact:true}).click();
  await expect(operations.getByText(/including any visible file or note-based answers/)).toBeVisible();
  await operations.getByRole('button',{name:'Copy chat Markdown',exact:true}).click();
  await expect.poll(async()=>(await state()).attempts.length).toBe(2);
  // Returning to the same session ID must not revive the earlier epoch.
  await select('Other chat');await select('Selected <Notes>');await reject();
  await expect(operations.getByRole('button',{name:'Copy chat Markdown',exact:true})).toBeVisible();
  expect((await state()).fallbacks).toBe(0);

  await page.evaluate(()=>{(window as unknown as {manusScopedCopyProbe:Probe}).manusScopedCopyProbe.delay=false;});
  await operations.getByRole('button',{name:'Copy chat Markdown',exact:true}).click();
  await expect.poll(async()=>(await state()).attempts.length).toBe(3);
  const a=(await state()).attempts[2];
  expect(a).toContain('VISIBLE_FILE_ANSWER_FIXTURE');expect(a).toContain('VISIBLE_NOTE_ANSWER_FIXTURE');
  expect(a).not.toMatch(/HIDDEN_FILE_SOURCE|HIDDEN_NOTE_SOURCE|OTHER_SESSION_ONLY|privateFileTask|privateNoteTask|WORKSPACE_FILE_ONLY/);
  await select('Other chat');
  await expect(operations.getByRole('button',{name:'Copy chat Markdown',exact:true})).toBeVisible();
  await operations.getByRole('button',{name:'Copy chat Markdown',exact:true}).click();
  await expect.poll(async()=>(await state()).attempts.length).toBe(4);
  expect((await state()).attempts[3]).toContain('OTHER_SESSION_ONLY');
  expect((await state()).attempts[3]).not.toMatch(/VISIBLE_FILE_ANSWER_FIXTURE|VISIBLE_NOTE_ANSWER_FIXTURE/);

  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill('SYNTHETIC_UNSENT_BRIEF_B');
  const brief=page.getByRole('button',{name:'Copy Brief',exact:true});
  if(!await brief.isVisible())await page.getByRole('button',{name:'Options',exact:true}).click();
  await page.evaluate(()=>{(window as unknown as {manusScopedCopyProbe:Probe}).manusScopedCopyProbe.delay=true;});
  await brief.click();
  await expect.poll(async()=>(await state()).attempts.length).toBe(5);
  expect((await state()).attempts[4]).toContain('SYNTHETIC_UNSENT_BRIEF_B');
  await select('Selected <Notes>');await reject();
  await expect(headerA).toHaveText('Export');
  expect((await state()).fallbacks).toBe(0);
});
