import { expect, test } from '@playwright/test';

test('AI Models checks configuration offline and only discovers local models on request', async ({ page }) => {
  const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  let discoveryCalls = 0;
  const providerCalls: string[] = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(appUrl).origin) return route.continue();
    if (url.href === 'http://localhost:11434/api/tags') {
      discoveryCalls += 1;
      return route.fulfill({ json: { models: [{ name: 'test-local' }] } });
    }
    if (['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com'].includes(url.hostname)) {
      providerCalls.push(url.hostname);
    }
    return route.abort();
  });
  await page.addInitScript(() => localStorage.setItem('ai-agent-settings', JSON.stringify({
    state: {
      onboarding_complete: true, shownTips: [],
      modelConfig: { provider: 'anthropic', model: 'claude-3-5-sonnet-20241022', baseUrl: 'https://old.invalid', maxTokens: 4096, temperature: 0.7 },
      providerAccessPoints: { anthropic: 'https://old.invalid' }, fallbackProviderIds: [],
    },
    version: 0,
  })));
  await page.goto(appUrl);
  await page.getByRole('button', { name: /^settings/i }).click();
  await page.getByRole('button', { name: /AI Models/i }).click();
  const check = page.getByRole('button', { name: 'Check local configuration' });
  await check.click();
  await expect(page.getByText(/No readable API key was found|Could not check local credential storage/)).toBeVisible();
  expect(discoveryCalls).toBe(0);
  await page.getByRole('button', { name: 'Find Ollama models' }).click();
  await expect(page.getByText('Found 1 local model(s).')).toBeVisible();
  await page.locator('select').filter({ has: page.locator('option[value="local:test-local"]') }).selectOption('local:test-local');
  await expect(page.getByText(/No readable API key was found|Could not check local credential storage/)).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig.baseUrl)).toBeUndefined();
  await expect(page.getByRole('status').filter({hasText:'test-local is installed and Ollama is reachable.'})).toBeVisible();
  expect(discoveryCalls).toBe(2);
  expect(providerCalls).toEqual([]);
});

test('local setup surfaces connection errors and Manage Endpoints preserves a custom local access point', async ({ page }) => {
  const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const original = 'http://localhost:11434/api/tags';
  const configured = 'http://127.0.0.1:12011/api/tags';
  const calls: string[] = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(appUrl).origin) return route.continue();
    calls.push(url.href);
    if (url.href === configured) {
      return route.fulfill({json: {models: [{name: 'qwen2.5:1.5b'}]}});
    }
    return route.abort();
  });
  const settings = async () => {
    await page.getByRole('button', {name: /^settings/i}).click();
    await page.getByRole('button', {name: 'AI Models', exact: true}).click();
  };
  await page.goto(appUrl);
  await page.getByRole('button', {name: /skip setup/i}).click();
  await settings();
  const scan = page.getByRole('button', {name: 'Find Ollama models'});
  await expect(scan).toBeInViewport();
  await scan.click();
  await expect(page.getByRole('status').filter({hasText: /Could not reach Ollama/})).toBeVisible();
  await expect(page.getByText('ollama pull qwen2.5:1.5b', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Manage Endpoints'}).click();
  await expect(page.getByText('API Keys & Access Points', {exact: true})).toBeVisible();
  const local = page.getByRole('textbox', {name: 'Ollama Local API access point'});
  const save = page.getByRole('button', {name: 'Save Ollama Local access point'});
  await save.click();
  await expect(page.getByRole('status').filter({hasText:'Saved access point: http://localhost:11434'})).toBeVisible();
  await local.fill('https://other-service.invalid');
  await expect(page.getByRole('status').filter({hasText:'Saved access point:'})).toHaveCount(0);
  await save.click();
  await expect(page.getByRole('status').filter({hasText: /Ollama requires a loopback URL/})).toBeVisible();
  await local.fill('http://127.0.0.1:12011/');
  await save.click();
  await expect(page.getByRole('status').filter({hasText: 'Saved access point: http://127.0.0.1:12011'})).toBeVisible();
  // The editor's last row is far down the settings viewport. Returning to
  // AI Models must reveal the actual configured endpoint before any scan.
  await expect.poll(() => page.locator('#settings-content-area').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.getByRole('button', {name: 'AI Models', exact: true}).click();
  await expect(page.getByText('Access point: http://127.0.0.1:12011', {exact:true})).toBeInViewport();
  await expect(scan).toBeInViewport();
  await expect.poll(() => page.locator('#settings-content-area').evaluate(el => el.scrollTop)).toBe(0);
  await scan.click();
  await page.getByRole('combobox', {name: 'Choose a local Ollama model'}).selectOption('qwen2.5:1.5b');
  await expect(page.getByText('Primary model: qwen2.5:1.5b (local, no API key)')).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:'qwen2.5:1.5b is installed and Ollama is reachable.'})).toBeVisible();
  expect(calls).toEqual([original, configured, configured]);
  await page.reload();
  await settings();
  await expect(page.getByRole('combobox', {name: 'Primary reasoning model'})).toHaveValue('local:qwen2.5:1.5b');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state)).toMatchObject({
    modelConfig: {provider: 'ollama', model: 'qwen2.5:1.5b', baseUrl: 'http://127.0.0.1:12011'},
    providerAccessPoints: {ollama: 'http://127.0.0.1:12011'},
  });
});

test('a missing or disconnected primary Ollama model cannot start inference or reach a cloud fallback', async ({ page }) => {
  const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const calls: {method: string; url: string}[] = [];
  const probe = {method:'GET', url:'http://localhost:11434/api/tags'};
  let reachable = true;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(appUrl).origin) return route.continue();
    calls.push({method: route.request().method(), url: url.href});
    if (url.href === probe.url && route.request().method() === probe.method && reachable) {
      return route.fulfill({json: {models: [{name: 'different:1b'}]}});
    }
    return route.abort();
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('ai-agent-settings')) return;
    localStorage.setItem('ai-agent-settings', JSON.stringify({state: {
      onboarding_complete: true,
      modelConfig: { provider: 'ollama', model: 'qwen2.5:1.5b', maxTokens: 4096, temperature: 0.7 },
      providerAccessPoints: {}, fallbackProviderIds: ['openai'],
    }, version: 0}));
  });
  await page.goto(appUrl);
  const input = page.locator('textarea').first();
  await input.fill('/text Answer using the selected model');
  await input.press('Enter');
  await expect(page.getByText(/Ollama is reachable, but qwen2.5:1.5b is not installed/).first()).toBeVisible();
  expect(calls, 'The first submit only checks its selected local model').toEqual([probe]);

  reachable = false;
  await page.getByRole('button', {name: /^settings/i}).click();
  await expect(page.getByRole('heading', {name:'Settings', exact:true})).toBeVisible();
  expect(calls, 'Opening Settings does not check Ollama').toEqual([probe]);
  await page.getByPlaceholder('Search settings...').fill('keyboard shortcut');
  await expect(page.getByRole('heading', {name:'Keyboard Shortcuts', exact:true})).toBeVisible();
  expect(calls, 'Searching an unrelated setting does not check a hidden model row').toEqual([probe]);
  await page.getByRole('button', {name: 'AI Models', exact: true}).click();
  await expect(page.getByRole('status').filter({hasText: 'Ollama is unavailable at http://localhost:11434'})).toBeVisible();
  expect(calls, 'Opening the visible AI Models row checks Ollama exactly once').toEqual([probe, probe]);
  await page.getByRole('button', {name: 'Back to workspace'}).click();
  await expect(input).toBeVisible();
  expect(calls, 'Leaving Settings does not issue another probe').toEqual([probe, probe]);
  await input.fill('/text Retry without another provider');
  await input.press('Enter');
  await expect(page.getByText(/Ollama is unavailable at http:\/\/localhost:11434/).first()).toBeVisible();
  expect(calls, 'Neither submit may run inference or contact a cloud fallback').toEqual([probe, probe, probe]);
});
