import { expect, test } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const origin = new URL(url).origin;
const modelUrl = 'http://127.0.0.1:11981';

test('the original session records its completion when a different session and Settings are open', async ({ page }) => {
  let finish!: () => void;
  const replyGate = new Promise<void>(resolve => { finish = resolve; });
  let modelRequests = 0;
  await page.route('**/*', async route => {
    const request = route.request();
    const link = new URL(request.url());
    if (link.origin === origin) return route.continue();
    if (link.origin !== modelUrl) return route.abort();
    const cors = { 'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
    if (request.method() === 'OPTIONS') return route.fulfill({ headers: cors, status: 204 });
    if (link.pathname === '/api/tags') return route.fulfill({ headers: cors, json: { models: [{ name: 'fixture' }] } });
    if (link.pathname !== '/api/chat' || request.method() !== 'POST') return route.abort();
    modelRequests++;
    await replyGate;
    return route.fulfill({ headers: { ...cors, 'content-type': 'application/x-ndjson' },
      body: JSON.stringify({ done: false, message: { role: 'assistant', content: 'Final Answer: Original session result.' } })
        + '\n' + JSON.stringify({ done: true }) + '\n' });
  });
  await page.addInitScript(baseUrl => {
    const timestamp = Date.now();
    localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
      onboarding_complete: true, fallbackProviderIds: [],
      modelConfig: { provider: 'ollama', model: 'fixture', baseUrl, maxTokens: 4096, temperature: 0 },
      providerAccessPoints: { ollama: baseUrl },
    } }));
    localStorage.setItem('manus-agent-store', JSON.stringify({ version: 0, state: {
      currentSessionId: 'original', sessions: [
        { id: 'original', title: 'Original session', timestamp, status: 'idle' },
        { id: 'other', title: 'Other session', timestamp, status: 'idle' },
      ],
    } }));
  }, modelUrl);

  try {
    await page.goto(url);
    const composer = page.getByPlaceholder('Describe your next objective...');
    await composer.fill('Return the result to the original session only');
    await composer.press('Enter');
    await expect.poll(() => modelRequests).toBe(1);

    await page.getByText('Other session', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Other session', exact: true })).toBeVisible();
    // Recent Objectives is a separate workspace-wide shortcut list. The
    // other session should still have no running task or transcript here.
    await expect(page.getByText('No queued tasks yet.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abort', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Application settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(composer).toBeHidden();

    finish();
    await expect.poll(() => page.evaluate(() => {
      const { state } = JSON.parse(localStorage.getItem('manus-transcript-store')!);
      return (state.messagesBySession.original || [])
        .filter((item: { role: string }) => item.role === 'assistant').map((item: { content: string }) => item.content);
    })).toEqual(['Original session result.']);
    await expect.poll(() => page.evaluate(() => {
      const { state } = JSON.parse(localStorage.getItem('manus-task-queue-store')!);
      return state.tasks.filter((task: { sessionId: string }) => task.sessionId === 'original')
        .map((task: { status: string }) => task.status);
    })).toEqual(['completed']);

    await page.getByRole('button', { name: 'Back to workspace', exact: true }).click();
    await expect(page.getByText('Original session result.', { exact: true })).toHaveCount(0);
    await page.getByText('Original session', { exact: true }).click();
    await expect(page.getByText('Original session result.', { exact: true }).first()).toBeVisible();
    expect(modelRequests).toBe(1);
  } finally {
    finish();
  }
});

test('an interrupted persisted run is reported as failed and is not replayed', async ({ page }) => {
  const external: string[] = [];
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => {
    const updatedAt = Date.now();
    localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: { onboarding_complete: true } }));
    localStorage.setItem('manus-agent-store', JSON.stringify({ version: 0, state: {
      currentSessionId: 'interrupted', sessions: [{ id: 'interrupted', title: 'Interrupted session', timestamp: updatedAt, status: 'running' }],
    } }));
    localStorage.setItem('manus-task-queue-store', JSON.stringify({ version: 0, state: {
      runnerEnabled: true, tasks: [{ id: 'interrupted-task', sessionId: 'interrupted', title: 'Interrupted task',
        payload: 'Do not replay this task', status: 'running', createdAt: updatedAt, updatedAt, attempts: 1 }],
    } }));
  });
  await page.goto(url);
  await expect(page.getByText(/Task interrupted before this app session started/)).toBeVisible();
  expect(external).toEqual([]);
});
