import { expect, test } from '@playwright/test';

// Script only the model's wire responses. The real composer, provider decoder,
// agent, permission dialog, tool registry, and word counter remain in use.
for (const consent of ['allow', 'deny'] as const) {
  test(`composer → permission (${consent}) → word-count observation → visible answer`, async ({ page }) => {
    const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
    const origin = new URL(appUrl).origin;
    const provider = 'http://127.0.0.1:11981';
    const phrase = 'copper  hummingbird\nflies over seven green hills';
    const task = `Use Utility.wordCount to count words in this text: ${phrase}`;
    const messages: string[] = [];
    const external: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.href !== `${provider}/api/chat`) {
        external.push(url.origin);
        return route.abort();
      }
      const cors = { 'access-control-allow-origin': origin,
        'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
      if (req.method() === 'OPTIONS') return route.fulfill({ headers: cors, status: 204 });
      if (req.method() !== 'POST' || messages.length >= 2) return route.abort();
      const last: string = req.postDataJSON().messages.at(-1).content;
      messages.push(last);
      const response = messages.length === 1
        ? `Thought: Count the words.\nAction: Utility.wordCount\nAction Input: ${JSON.stringify({ text: phrase })}`
        : 'Final Answer: ' + (last.startsWith('Observation: Error:')
          ? 'The word-count request was denied.'
          : `Confirmed tool count: ${last.replace('Observation: ', '')} words.`);
      return route.fulfill({ headers: { ...cors, 'content-type': 'application/x-ndjson' },
        body: JSON.stringify({ done: false, message: { role: 'assistant', content: response } })
          + '\n' + JSON.stringify({ done: true }) + '\n' });
    });
    await page.addInitScript((baseUrl: string) => {
      localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
        onboarding_complete: true, shownTips: [], fallbackProviderIds: [],
        modelConfig: { provider: 'ollama', model: 'fixture', baseUrl, maxTokens: 4096, temperature: 0 },
        providerAccessPoints: { ollama: baseUrl },
      } }));
    }, provider);

    await page.goto(appUrl);
    const composer = page.locator('textarea').first();
    await composer.fill(task);
    await composer.press('Enter');
    await expect(page.getByRole('heading', { name: 'Permission Required', exact: true })).toBeVisible();
    await expect(page.getByText('Execute tool Utility.wordCount', { exact: true })).toBeVisible();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(task);

    await page.getByRole('button', { name: consent === 'allow' ? /^Allow once/ : /^Deny/ }).click();
    await expect.poll(() => messages.length).toBe(2);
    expect(messages[1]).toBe(consent === 'allow'
      ? 'Observation: 7' : 'Observation: Error: Permission denied for Utility.wordCount');
    const expected = consent === 'allow' ? 'Confirmed tool count: 7 words.' : 'The word-count request was denied.';
    await expect(page.getByText(expected, { exact: true }).first()).toBeVisible();
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}
