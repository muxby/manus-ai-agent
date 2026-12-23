import { expect, test } from '@playwright/test';

// UI geometry fixture only. Real local model, tool approval and denial are checked separately
// against the installed Linux package; a browser pass does not replace that check.
for (const [width, height] of [[1720, 980], [1366, 768], [1280, 640]]) {
  test(`busy workspace leaves a usable next-task composer at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(app).origin
      ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const sessionId = 'viewport-test', now = Date.now();
      const save = (key: string, state: unknown) => localStorage.setItem(key, JSON.stringify({ version: 0, state }));
      save('ai-agent-settings', { onboarding_complete: true, shownTips: [], fallbackProviderIds: [] });
      save('manus-agent-store', { sessions: [{ id: sessionId, title: 'Counting test', status: 'completed', timestamp: now }], currentSessionId: sessionId });
      save('manus-task-queue-store', { runnerEnabled: false, tasks: Array.from({ length: 2 }, (_, i) => ({
        id: 't' + i, sessionId, title: 'Count these seven words', payload: 'Count', status: 'completed',
        createdAt: now + i, updatedAt: now + i, attempts: 1,
      })) });
      const events = Array.from({ length: 10 }, (_, i) => ({
        id: 'e' + i, sessionId, timestamp: now + i, type: i % 2 ? 'tool_result' : 'stream_text',
        label: i % 2 ? 'Result: Utility.wordCount' : 'Stream',
        detail: i % 2 ? '7' : 'Count the specified words and return a concise answer. '.repeat(2),
      }));
      save('manus-transcript-store', {
        messagesBySession: { [sessionId]: [{ id: 'a', role: 'assistant', content: 'Seven words.', timestamp: now }] },
        eventsBySession: { [sessionId]: events }, summariesBySession: { [sessionId]: 'Seven words.' },
      });
    });
    await page.goto(app);
    const input = page.getByPlaceholder('Describe your next objective...');
    const send = page.getByRole('button', {name:'Send objective'});
    const details = page.getByRole('region', {name:'Run details'});
    await expect(details.getByRole('heading', {name:'Run Timeline'})).toBeAttached();
    await expect.poll(() => details.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    const expectComposerHitTargets = async () => {
      for (const control of [input, send]) {
        await expect.poll(() => control.evaluate(el => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return r.top >= 0 && r.bottom <= window.innerHeight && !!hit && el.contains(hit);
        })).toBe(true);
      }
    };
    // Before any test action can auto-scroll the page, both targets must already work.
    await expectComposerHitTargets();
    if (height === 640) {
      const options = page.getByRole('button', {name:'Options', exact:true});
      await options.click();
      await expect(options).toHaveAttribute('aria-expanded', 'true');
      // Bring a deeper control into view without losing the bottom action row.
      const clear = page.getByRole('button', {name:'Clear', exact:true});
      await clear.scrollIntoViewIfNeeded();
      await expectComposerHitTargets();
    }
    await input.fill('Visible follow-up task');
    await send.click();
    await expect(input).toHaveValue('');
    await expect(details.getByText('queued', {exact:true})).toBeAttached();
  });
}

test('context guidance describes real limits and keeps its last selection visibly locked', async ({ page }) => {
  const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(app).origin
    ? route.continue() : route.abort());
  await page.addInitScript(() => localStorage.setItem('ai-agent-settings', JSON.stringify({
    version: 0, state: { onboarding_complete: true, shownTips: [], fallbackProviderIds: [] },
  })));
  await page.goto(app);

  const composer = page.getByRole('group', { name: 'Composer context guidance' });
  const dashboard = page.getByRole('group', { name: 'Dashboard context guidance' });
  const workspace = composer.getByRole('button', { name: 'Workspace', exact: true });
  const command = composer.getByRole('button', { name: 'Command guidance', exact: true });
  const dashboardWorkspace = dashboard.getByRole('button', { name: 'Workspace', exact: true });
  const dashboardCommand = dashboard.getByRole('button', { name: 'Command guidance', exact: true });
  await expect(composer.getByRole('button', { name: 'Web guidance' })).toHaveAttribute('title', /does not search or browse/);
  await expect(command).toHaveAttribute('title', /without running them/);

  await composer.getByRole('button', { name: 'Code review', exact: true }).click();
  await composer.getByRole('button', { name: 'Visual review', exact: true }).click();
  for (const control of [workspace, dashboardWorkspace]) {
    await expect(control).toHaveAttribute('aria-pressed', 'true');
    await expect(control).toBeDisabled();
  }

  await dashboardCommand.click();
  await expect(workspace).toBeEnabled();
  await expect(command).toHaveAttribute('aria-pressed', 'true');
  await workspace.click();
  await expect(dashboardWorkspace).toHaveAttribute('aria-pressed', 'false');
  for (const control of [command, dashboardCommand]) {
    await expect(control).toHaveAttribute('aria-pressed', 'true');
    await expect(control).toBeDisabled();
  }
});
