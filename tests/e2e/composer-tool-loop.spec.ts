import { expect, test } from '@playwright/test';

// Script only the model's wire responses. The real composer, provider decoder,
// agent, permission dialog, tool registry, and word counter remain in use.
for (const consent of ['allow', 'deny', 'repair'] as const) {
  test(`composer → permission (${consent}) → word-count observation → visible answer`, async ({ page }) => {
    const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
    const origin = new URL(appUrl).origin;
    const provider = 'http://127.0.0.1:11981';
    const phrase = 'copper  hummingbird\nflies over seven green hills';
    const task = `Use Utility.wordCount to count words in this text: ${phrase}`;
    const messages: string[] = [];
    let releaseRepair!: () => void;
    const repairGate = new Promise<void>(resolve => { releaseRepair = resolve; });
    const repair = consent === 'repair';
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
      if (req.method() !== 'POST' || messages.length >= (repair ? 3 : 2)) return route.abort();
      const last: string = req.postDataJSON().messages.at(-1).content;
      messages.push(last);
      const action = `Thought: Count the words.\nAction: Utility.wordCount\nAction Input: ${JSON.stringify({ text: phrase })}`;
      let response: string;
      if (messages.length === 1) {
        response = repair
          ? action + '\nAction: Utility.wordCount\nAction Input: {"text":"extra"}\nFinal Answer: An invented answer.'
          : action;
      } else if (repair && messages.length === 2) {
        await repairGate;
        response = action;
      } else {
        response = 'Final Answer: ' + (last.startsWith('Observation: Error:')
          ? 'The word-count request was denied.'
          : `Confirmed tool count: ${last.replace('Observation: ', '')} words.`);
      }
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
    try {
      if (repair) {
        await expect.poll(() => messages.length).toBe(2);
        expect(messages[1]).toMatch(/Protocol correction:.*No attempted tool call/);
        await expect(page.getByRole('heading', { name: 'Permission Required', exact: true })).toHaveCount(0);
        await expect(page.getByText('An invented answer.', { exact: true })).toHaveCount(0);
      }
    } finally {
      releaseRepair();
    }
    await expect(page.getByRole('heading', { name: 'Permission Required', exact: true })).toBeVisible();
    await expect(page.getByText('Execute tool Utility.wordCount', { exact: true })).toBeVisible();
    expect(messages).toHaveLength(repair ? 2 : 1);
    expect(messages[0]).toContain(task);

    await page.getByRole('button', { name: consent === 'deny' ? /^Deny/ : /^Allow once/ }).click();
    await expect.poll(() => messages.length).toBe(repair ? 3 : 2);
    expect(messages.at(-1)).toBe(consent === 'deny'
      ? 'Observation: Error: Permission denied for Utility.wordCount' : 'Observation: 7');
    const expected = consent === 'deny' ? 'The word-count request was denied.' : 'Confirmed tool count: 7 words.';
    await expect(page.getByText(expected, { exact: true }).first()).toBeVisible();
    await expect(page.getByText('An invented answer.', { exact: true })).toHaveCount(0);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}
