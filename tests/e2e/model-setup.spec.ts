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
  await page.getByRole('button', { name: 'Find Ollama models on localhost:11434' }).click();
  await expect(page.getByText('Found 1 local model(s).')).toBeVisible();
  await page.locator('select').filter({ has: page.locator('option[value="local:test-local"]') }).selectOption('local:test-local');
  await expect(page.getByText(/No readable API key was found|Could not check local credential storage/)).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig.baseUrl)).toBeUndefined();
  await check.click();
  await expect(page.getByText(/Server availability and model installation were not checked/)).toBeVisible();
  expect(discoveryCalls).toBe(1);
  expect(providerCalls).toEqual([]);
});
