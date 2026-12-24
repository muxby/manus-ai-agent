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
