import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

test('selecting a real folder is visible, revocable, and not persisted across reload', async ({ page }, info) => {
  const fixture = info.outputPath('workspace-sample');
  await mkdir(join(fixture, 'notes'), { recursive: true });
  await writeFile(join(fixture, 'notes', 'brief.txt'), 'A short, synthetic note.');
  const base = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(base).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(base);
  await page.getByRole('button', { name: /skip setup/i }).click();
  const choose = page.getByLabel('Select workspace folder');
  const disconnect = page.getByRole('button', { name: 'Disconnect folder' });
  await choose.setInputFiles(fixture);
  await expect(page.getByText(/workspace-sample · 1 eligible text file/)).toBeVisible();
  await disconnect.click();
  await expect(disconnect).toHaveCount(0);
  await choose.setInputFiles(fixture);
  await expect(disconnect).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Choose workspace folder' })).toBeVisible();
  await expect(disconnect).toHaveCount(0);
});

test('eligible workspace names are local, exact, scoped to the selection, and never alter the task draft', async ({page},info)=>{
  const fixture=info.outputPath('selected-file-names');
  const replacement=info.outputPath('replacement-file-names');
  await mkdir(join(fixture,'notes'),{recursive:true});
  await mkdir(join(fixture,'اردو'),{recursive:true});
  await mkdir(join(fixture,'.hidden'),{recursive:true});
  await mkdir(replacement,{recursive:true});
  await writeFile(join(fixture,'notes','résumé 2.TXT'),'SYNTHETIC_PRIVATE_RESUME');
  await writeFile(join(fixture,'notes','alpha.txt'),'SYNTHETIC_PRIVATE_ALPHA');
  await writeFile(join(fixture,'اردو','100%.txt'),'SYNTHETIC_PRIVATE_UNICODE');
  await writeFile(join(fixture,'.hidden','not-eligible.txt'),'SYNTHETIC_PRIVATE_HIDDEN');
  await writeFile(join(fixture,'credentials.txt'),'SYNTHETIC_PRIVATE_CREDENTIAL');
  await writeFile(join(fixture,'image.png'),'SYNTHETIC_PRIVATE_BINARY');
  await writeFile(join(fixture,'large.txt'),'a'.repeat(65537));
  await writeFile(join(replacement,'other.txt'),'SYNTHETIC_PRIVATE_REPLACEMENT');

  const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const origin=new URL(base).origin;
  const posts:string[]=[];
  const endpoint='http://127.0.0.1:11989';
  await page.addInitScript(baseUrl=>{
    if(sessionStorage.getItem('workspace-name-panel-fixture'))return;
    sessionStorage.setItem('workspace-name-panel-fixture','yes');
    localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'local-fixture',baseUrl,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:baseUrl}
    }}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{sessions:[
      {id:'workspace-name-a',title:'Workspace A',status:'idle',timestamp:Date.now()},
      {id:'workspace-name-b',title:'Workspace B',status:'idle',timestamp:Date.now()-1},
    ],currentSessionId:'workspace-name-a'}}));
  },endpoint);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(route.request().method()==='POST')posts.push(url.origin+url.pathname);
    return url.origin===origin?route.continue():route.abort();
  });
  await page.goto(base);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const chooser=page.getByLabel('Select workspace folder');
  const show=page.getByRole('button',{name:'View eligible files',exact:true});
  const hide=page.getByRole('button',{name:'Hide eligible files',exact:true});
  const panel=page.getByRole('region',{name:'Eligible workspace file names'});
  const query=page.getByLabel('Filter relative paths');
  const draft='Keep this draft exactly.\nNo metadata should be inserted.';
  const names=['notes/alpha.txt','notes/résumé 2.TXT','اردو/100%.txt'];
  await editor.fill(draft);
  await expect(show).toHaveCount(0);
  await chooser.setInputFiles(fixture);
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0); // Closed by default.
  await show.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('3 of 3 eligible files');
  await expect(panel.locator('li')).toHaveText(names);
  expect(await panel.textContent()).not.toMatch(/SYNTHETIC_PRIVATE|credentials\.txt|image\.png|large\.txt|not-eligible|selected-file-names\//);
  await query.fill('RÉSUMÉ');
  await expect(panel.locator('li')).toHaveText(['notes/résumé 2.TXT']);
  await expect(panel.getByRole('status')).toHaveText('1 of 3 eligible files');
  await query.fill('not a file');
  await expect(panel.getByText('No matching relative names.')).toBeVisible();
  await expect(editor).toHaveValue(draft);
  await hide.click();
  await expect(panel).toHaveCount(0);
  await show.click();
  await expect(query).toHaveValue('');
  await query.fill('اردو');
  await expect(panel.locator('li')).toHaveText(['اردو/100%.txt']);

  // A selection with the same root/name set is still a fresh grant.
  await chooser.setInputFiles(fixture);
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0);
  await show.click();
  await expect(query).toHaveValue('');
  await expect(panel.locator('li')).toHaveText(names);
  await chooser.setInputFiles(replacement);
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0);
  await show.click();
  await expect(panel.locator('li')).toHaveText(['other.txt']);
  const selectSession=async(id:string)=>{
    await page.locator(`[data-session-id="${id}"]`).click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await selectSession('workspace-name-b');
  await expect(show).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(editor).toHaveValue('');
  await selectSession('workspace-name-a');
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(editor).toHaveValue(draft);
  await show.click();
  await expect(panel.locator('li')).toHaveText(['other.txt']);
  await page.getByRole('button',{name:'Disconnect folder'}).click();
  await expect(show).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await chooser.setInputFiles(fixture);
  await show.click();
  await page.reload();
  await expect(show).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(editor).toHaveValue(draft);

  const saved=await page.evaluate(()=>Array.from({length:localStorage.length},(_,i)=>localStorage.getItem(localStorage.key(i)!)).join(' '));
  for(const name of [...names,'other.txt','SYNTHETIC_PRIVATE','not-eligible.txt'])expect(saved).not.toContain(name);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[])).toEqual([]);
  expect(posts).toEqual([]);
});
