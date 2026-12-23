import { expect, test } from '@playwright/test';

// Script only the model's wire responses. The real composer, provider decoder,
// agent, permission dialog, tool registry, and word counter remain in use.
for (const consent of ['allow', 'deny', 'repair', 'stop'] as const) {
  test(`composer → permission (${consent}) → truthful terminal output`, async ({ page }) => {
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
      if (url.href !== `${provider}/api/chat` && url.href !== `${provider}/api/tags`) {
        external.push(url.origin);
        return route.abort();
      }
      const cors = { 'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
      if (req.method() === 'OPTIONS') return route.fulfill({ headers: cors, status: 204 });
      if (url.pathname === '/api/tags' && req.method() === 'GET') {
        return route.fulfill({ headers: cors, json: {models: [{name: 'fixture'}]} });
      }
      if (req.method() !== 'POST' || messages.length >= (repair ? 3 : 2)) return route.abort();
      const body = req.postDataJSON();
      const last: string = body.messages.at(-1).content;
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
        // Script the model only; the real tool ran behind actual consent. The model
        // report must use an unconstrained integer-or-null schema, not an enum with the answer.
        expect(body.format).toEqual({anyOf:[{type:'integer'},{type:'null'}]});
        response = last.split('\nObservation: ').at(-1)!;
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
    const argsPreview = page.getByRole('dialog').getByLabel('Exact utility input');
    await expect(argsPreview).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', {name: /Allow always|Allow this session/})).toHaveCount(0);
    expect(JSON.parse((await argsPreview.textContent())!)).toEqual({ text: phrase });
    expect(messages).toHaveLength(repair ? 2 : 1);
    expect(messages[0]).toContain(task);

    if (consent === 'stop') {
      await page.getByRole('dialog', { name: 'Permission Required' }).getByRole('button', { name: /^Stop task/ }).click();
      await expect(page.getByRole('dialog', { name: 'Permission Required' })).toBeHidden();
      await expect(page.getByText('cancelled', { exact: true })).toBeVisible();
      expect(messages).toHaveLength(1);
      const session = await page.evaluate(() => JSON.parse(localStorage.getItem('manus-transcript-store')!));
      const events: Array<{type: string}> = Object.values(session.state.eventsBySession).flat() as Array<{type: string}>;
      expect(events.some(event => event.type === 'tool_result' || event.type === 'final_answer')).toBe(false);
    } else if (consent === 'deny') {
      await page.getByRole('button', { name: /^Deny/ }).click();
      const diagnostic = 'Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped.';
      await expect(page.getByText(diagnostic, { exact: true }).first()).toBeVisible();
      expect(messages).toHaveLength(1);
      await expect(page.getByText('Invented count after denial: 11 words.', { exact: true })).toHaveCount(0);
    } else {
      await page.getByRole('button', { name: /^Allow once/ }).click();
      await expect.poll(() => messages.length).toBe(repair ? 3 : 2);
      expect(messages.at(-1)).toMatch(/\nObservation: 7$/);
      await expect(page.locator('[data-index] .prose').getByText('7',{exact:true}).last()).toBeVisible();
    }
    await expect(page.getByText('An invented answer.', { exact: true })).toHaveCount(0);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('composer runs exact base, UTF-8 Base64 and color conversions after one-time consent', async ({page}) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  const provider = 'http://127.0.0.1:11981';
  const cases = [
    { tool: 'numberBaseConvert', args: {input:'0x20000000000001', toBase:10}, want:'9007199254740993' },
    { tool: 'base64Encode', args: {content:'࿿',urlSafe:true}, want:'4L-_' },
    { tool: 'base64Decode', args: {input:'4L-_'}, want:'࿿' },
    { tool: 'colorConvert', args: {color:'hsv(330, 100%, 100%)',targetFormat:'hex'}, want:'#ff0080' },
  ] as const;
  let active=0;
  const observations: string[]=[];
  const unexpected: string[]=[];
  await page.addInitScript((baseUrl:string)=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'fixture',baseUrl,maxTokens:4096,temperature:0},
      providerAccessPoints:{ollama:baseUrl},
    }}));
  },provider);
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if (u.origin===origin) return route.continue();
    if (u.origin!==provider || !['/api/chat','/api/tags'].includes(u.pathname)) {
      unexpected.push(u.origin); return route.abort();
    }
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if (req.method()==='OPTIONS') return route.fulfill({headers,status:204});
    if (req.method()==='GET' && u.pathname==='/api/tags') return route.fulfill({headers,json:{models:[{name:'fixture'}]}});
    if (req.method()!=='POST' || u.pathname!=='/api/chat') return route.abort();
    const last:string=req.postDataJSON().messages.at(-1).content;
    let content:string;
    if (last.startsWith('Observation: ')) {
      const value=last.slice('Observation: '.length);
      observations.push(value); content='Final Answer: Converted value: '+value;
    } else {
      const c=cases[active];
      content='Action: Utility.'+c.tool+'\nAction Input: '+JSON.stringify(c.args);
    }
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
      JSON.stringify({done:false,message:{content}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  for (const [i,c] of cases.entries()) {
    active=i;
    await composer.fill('Use Utility.'+c.tool+' with these parameters: '+JSON.stringify(c.args));
    await composer.press('Enter');
    const dialog=page.getByRole('dialog',{name:'Permission Required'});
    await expect(dialog).toBeVisible();
    expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual(c.args);
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText('Converted value: '+c.want,{exact:true}).first()).toBeVisible();
  }
  expect(observations).toEqual(cases.map(c=>c.want));
  expect(unexpected).toEqual([]);
});
