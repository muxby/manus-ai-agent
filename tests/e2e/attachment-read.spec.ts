import { expect, test, type Page } from '@playwright/test';

const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const origin = new URL(app).origin;
const provider = 'http://127.0.0.1:11988';
const filename = 'test-note.txt';
const contents = 'LIME-MAPLE-834: Alpine moss grows slowly.';
type Message = { role: string; content: string };
const protocolFailure = 'The model could not produce a valid step. No action or answer from the rejected step was used.';
const propose = 'Action: Attachments.readText\nAction Input: '+JSON.stringify({name:filename});

async function open(page: Page) {
  const requests: Message[][] = [];
  await page.addInitScript(baseUrl => {
    localStorage.setItem('ai-agent-settings', JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'attachment-fixture',baseUrl,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:baseUrl},
    }}));
  },provider);
  await page.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.origin === origin) return route.continue();
    if (u.origin !== provider) return route.abort();
    const headers = {'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS',
      'access-control-allow-headers':'content-type'};
    if (req.method() === 'OPTIONS') return route.fulfill({headers,status:204});
    if (req.method() === 'GET' && u.pathname === '/api/tags') {
      return route.fulfill({headers,json:{models:[{name:'attachment-fixture'}]}});
    }
    if (req.method() !== 'POST' || u.pathname !== '/api/chat') return route.abort();
    const messages: Message[] = req.postDataJSON().messages;
    requests.push(messages);
    const system = messages[0].content, last = messages.at(-1)!.content;
    const reply = system.includes('You do not have access to tools')
      ? 'Text only has no attachment access.'
      : last.startsWith('Observation:')
        ? 'Final Answer: '+(last.includes(contents) ? contents : 'Unexpected observation without attachment contents.')
        : propose;
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(app);
  const attach = async () => page.getByLabel('Attach text files',{exact:true}).setInputFiles({
    name:filename,mimeType:'text/plain',buffer:Buffer.from(contents),
  });
  const submit = async (value: string) => {
    const editor = page.getByPlaceholder('Describe your next objective...');
    await editor.fill(value); await editor.press('Enter');
  };
  return {attach, submit, requests};
}

for (const consent of ['allow','deny'] as const) {
  test(`selected file stays hidden until approval: ${consent}`, async ({page}) => {
    const {attach,submit,requests} = await open(page);
    await attach();
    await expect(page.getByRole('button',{name:filename,exact:true})).toBeVisible();
    await submit('Use Attachments.readText to read test-note.txt and return its exact contents.');
    const dialog = page.getByRole('dialog',{name:'Permission Required'});
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/read “test-note.txt” and send the text to ollama\/attachment-fixture/)).toBeVisible();
    await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests[0])).toContain(filename);
    expect(JSON.stringify(requests)).not.toContain(contents);
    expect(await page.evaluate(() => localStorage.getItem('manus-task-queue-store'))).not.toContain(contents);
    if (consent==='deny') {
      await dialog.getByRole('button',{name:/^Deny/}).click();
      await expect(page.getByText(/Permission not granted for Attachments.readText/).first()).toBeVisible();
      expect(requests).toHaveLength(1);
    } else {
      await dialog.getByRole('button',{name:/^Allow once/}).click();
      await expect(page.getByText(contents,{exact:true}).first()).toBeVisible();
      expect(requests).toHaveLength(2);
      expect(requests[1].at(-1)!.content).toContain(contents);
      await expect(page.getByRole('button',{name:'Revoke '+filename})).toHaveCount(0);
    }
  });
}

test('reloading loses access, and text-only never grants it', async ({page}) => {
  const {attach,submit,requests} = await open(page);
  await page.getByRole('button',{name:'Auto-run On'}).click();
  await attach();
  await submit('Read test-note.txt after this task starts.');
  await expect(page.getByRole('button',{name:'Revoke '+filename})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button',{name:'Auto-run Off'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Revoke '+filename})).toHaveCount(0);
  await page.getByRole('button',{name:'Auto-run Off'}).click();
  // Deliberately propose the unavailable tool on every retry. The runtime must
  // reject it before exposing an actionable proposal, never ask for access, and
  // finish with an honest error rather than inventing a tool observation.
  await expect(page.getByText(protocolFailure,{exact:false}).first()).toBeVisible();
  expect(requests).toHaveLength(3);
  for (const [attempt, messages] of requests.entries()) {
    expect(messages[0].content).not.toContain('**Attachments.readText**');
    expect(messages.some(message => message.content.startsWith('Observation:'))).toBe(false);
    if (attempt > 0) {
      expect(messages.at(-1)!.content).toContain('The proposed tool was not offered for this step.');
    }
  }
  expect(JSON.stringify(requests)).not.toContain(contents);
  const eventTypes = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state;
    const events = Object.values(state?.eventsBySession ?? {}).flat() as Array<{type:string}>;
    return events.map(event => event.type);
  });
  expect(eventTypes).toContain('error');
  expect(eventTypes).not.toContain('tool_call');
  expect(eventTypes).not.toContain('tool_result');
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  const priorRequests = requests.length;
  await attach();
  await submit('/text Can you read the attached file?');
  await expect(page.getByText('Text only has no attachment access.',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('dialog',{name:'Permission Required'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Revoke '+filename})).toHaveCount(0);
  expect(requests).toHaveLength(priorRequests+1);
  expect(JSON.stringify(requests.at(-1))).not.toContain(filename);
  expect(JSON.stringify(requests.at(-1))).not.toContain(contents);
});
