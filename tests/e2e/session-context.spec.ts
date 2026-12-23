import { expect, test } from '@playwright/test';

test('reloaded same-session follow-up receives chat only, no unrelated sessions or tool outputs', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  const provider = 'http://127.0.0.1:11983';
  const code = 'AZURE-KITE-742';
  const toolText = 'uncopied purple tool token 8542';
  const toolAnswer = 'PRIVATE TOOL EXCERPT ' + toolText;
  const requests: Array<Array<{ role: string; content: string }>> = [];

  await page.addInitScript((baseUrl: string) => {
    localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
      onboarding_complete: true, shownTips: [], fallbackProviderIds: [],
      modelConfig: { provider: 'ollama', model: 'synthetic-history-fixture', baseUrl, maxTokens: 256, temperature: 0 },
      providerAccessPoints: { ollama: baseUrl },
    } }));
  }, provider);

  await page.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.origin === origin) return route.continue();
    if (u.origin !== provider) return route.abort();
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
    if (req.method() === 'GET' && u.pathname === '/api/tags') {
      return route.fulfill({ headers, json: {models:[{name:'synthetic-history-fixture'}]} });
    }
    if (req.method() !== 'POST' || u.pathname !== '/api/chat') return route.abort();
    const messages = req.postDataJSON().messages;
    requests.push(messages);
    const last = messages.at(-1).content;
    const answer = last.includes('Count the words in')
      ? 'Action: Utility.wordCount\nAction Input: ' + JSON.stringify({ text: toolText })
      : last.startsWith('Observation: ')
        ? 'Final Answer: ' + toolAnswer
        : last.includes('Store this note code')
          ? 'Final Answer: Note stored: ' + code
          : (messages.some((msg: {role: string; content: string}) =>
              msg.role === 'assistant' && msg.content === 'Note stored: ' + code)
            ? 'Prior note: ' + code
            : 'Earlier note unavailable.');
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n'});
  });

  await page.goto(url);
  const composer = page.getByPlaceholder('Describe your next objective...');
  const submit = async (text: string) => { await composer.fill(text); await composer.press('Enter'); };
  const first = 'Store this note code: '+code+'. No tools.';
  await submit(first);
  await expect(page.getByText('Note stored: '+code,{exact:true}).first()).toBeVisible();
  const firstRequest = requests[0];
  expect(firstRequest.map(message => message.role)).toEqual(['system','user']);
  expect(firstRequest[0].content).toContain('do not have access to tools');
  expect(firstRequest[1].content).toBe(first);
  // Exercise the ordinary agent and its actual approval prompt between the
  // first no-tool turn and the later no-tool follow-up.
  await submit('Count the words in a synthetic note using Utility.wordCount.');
  await expect(page.getByRole('heading',{name:'Permission Required',exact:true})).toBeVisible();
  expect(requests[1].filter(message => message.role==='assistant')).toContainEqual({role:'assistant',content:'Note stored: '+code});
  await page.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText(toolAnswer, {exact:true}).first()).toBeVisible();
  const wireAfterTool = requests.length;

  await page.reload();
  await expect(composer).toBeVisible();
  // Long transcripts are rendered through a virtualized feed. Inspect the
  // persisted pair rather than requiring an off-screen message to be mounted.
  expect(await page.evaluate((answer) => {
    const sessionId = JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId;
    return JSON.parse(localStorage.getItem('manus-transcript-store')!).state.messagesBySession[sessionId]
      .some((message: { role: string; content: string }) => message.role === 'assistant' && message.content === answer);
  }, 'Note stored: '+code)).toBe(true);
  await submit('/text What was the earlier note code?');
  const followup = 'Prior note: ' + code;
  await expect(page.getByText(followup, {exact:true}).first()).toBeVisible();
  const wire = requests[wireAfterTool];
  expect(wire.map(message => message.role)).toEqual(['system','user','assistant','user']);
  expect(wire[1].content).toBe(first);
  expect(wire[2].content).toBe('Note stored: ' + code);
  expect(wire[3].content).toBe('What was the earlier note code?');
  expect(JSON.stringify(wire)).not.toContain(toolText);
  expect(JSON.stringify(wire)).not.toContain('Count the words');
  expect(JSON.stringify(wire)).not.toContain('Observation:');

  const sessionId = () => page.evaluate((): string | null =>
    JSON.parse(localStorage.getItem('manus-agent-store') ?? '{}').state?.currentSessionId ?? null);
  const originalSession = await sessionId();
  expect(originalSession).toBeTruthy();
  await page.getByRole('button',{name:'New Session',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Session Templates',exact:true})).toBeVisible();
  await page.getByRole('button',{name:/^Content Writing Write blog/}).click();
  await expect.poll(async () => {
    const selected = await sessionId();
    return !!selected && selected !== originalSession;
  }).toBe(true);
  const wireBeforeSeparate = requests.length;
  await submit('/text What was the earlier note code?');
  await expect(page.getByText('Earlier note unavailable.',{exact:true}).first()).toBeVisible();
  expect(requests).toHaveLength(wireBeforeSeparate + 1);
  const separate = requests.at(-1)!;
  expect(separate.map(message => message.role)).toEqual(['system','user']);
  expect(JSON.stringify(separate)).not.toContain(code);
});
