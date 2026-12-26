import { expect, test } from '@playwright/test';

test('AI Models checks configuration offline and only discovers local models on request', async ({ page }) => {
  const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  let discoveryCalls = 0;
  let unexpectedCalls = 0;
  const providerCalls: string[] = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const method=route.request().method();
    if (url.origin === new URL(appUrl).origin && ['GET','HEAD'].includes(method) && !/^\/api(?:\/|$)/.test(url.pathname)) return route.continue();
    if (url.href === 'http://localhost:11434/api/tags' && method==='GET') {
      discoveryCalls += 1;
      return route.fulfill({ json: { models: [{ name: 'test-local' }] } });
    }
    if (['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com'].includes(url.hostname)) {
      providerCalls.push(url.hostname);
    }
    unexpectedCalls += 1;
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
  const primary=page.getByRole('combobox',{name:'Primary reasoning model'});
  const notice=page.getByText('Model choice only. The default agent uses text chat and its own approved tool flow, not provider-native vision or function calling. Context limits, provider availability, and account/model access have not been verified.',{exact:true});
  const expectCloudNotice=async()=>{
    await expect(notice).toBeVisible();
    await expect(primary).toHaveAttribute('aria-describedby','primary-model-choice-notice');
    for(const badge of ['Vision','Function Calling','Extended Context']) {
      await expect(page.getByText(badge,{exact:true})).toHaveCount(0);
    }
    await expect(page.getByText(/^ctx:/)).toHaveCount(0);
  };
  await expect(primary).toHaveValue('claude-3-5-sonnet-20241022');
  expect(await primary.locator('optgroup option').evaluateAll(options=>options.map(option=>(option as HTMLOptionElement).value)))
    .toEqual(['claude-3-5-sonnet-20241022','claude-3-opus','gpt-4o','gpt-4-turbo','gemini-1.5-pro']);
  await expectCloudNotice();
  for(const [model,provider] of [
    ['gpt-4o','openai'],['gemini-1.5-pro','google'],['claude-3-5-sonnet-20241022','anthropic'],
  ]) {
    await primary.selectOption(model);
    await expect(primary).toHaveValue(model);
    await expectCloudNotice();
    const settings=await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
    expect(settings.modelConfig).toMatchObject({provider,model});
    expect(settings.providerAccessPoints).toEqual({anthropic:'https://old.invalid'});
    expect(settings.fallbackProviderIds).toEqual([]);
  }
  expect(discoveryCalls).toBe(0);
  expect(unexpectedCalls).toBe(0);
  const check = page.getByRole('button', { name: 'Check local configuration' });
  await check.click();
  await expect(page.getByRole('status').filter({hasText:'Saved cloud API keys can only be used at the official provider access point.'})).toBeVisible();
  expect(discoveryCalls).toBe(0);
  await page.getByRole('button', { name: 'Find Ollama models' }).click();
  await expect(page.getByText(/Found 1 model tag\(s\) at the selected Ollama endpoint/)).toBeVisible();
  await page.locator('select').filter({ has: page.locator('option[value="local:test-local"]') }).selectOption('local:test-local');
  await expect(page.getByText('Saved cloud API keys can only be used at the official provider access point.',{exact:false})).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig.baseUrl)).toBeUndefined();
  await expect(page.getByRole('status').filter({hasText:'Ollama is reachable and lists model tag test-local.'})).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(primary).not.toHaveAttribute('aria-describedby','primary-model-choice-notice');
  expect(discoveryCalls).toBe(2);
  expect(providerCalls).toEqual([]);
  expect(unexpectedCalls).toBe(0);
});

test('local setup surfaces connection errors and Manage Endpoints preserves a custom local access point', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 560 });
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
    await page.getByRole('button', {name: 'Models', exact: true}).click();
  };
  await page.goto(appUrl);
  await page.getByRole('button', {name: /skip setup/i}).click();
  await settings();
  const modelsHeading = page.getByRole('heading', { name: 'AI Models', exact: true });
  const area = page.locator('#settings-content-area');
  const scrollTop = () => area.evaluate(el => el.scrollTop);
  await expect(modelsHeading).toBeFocused();
  expect(await scrollTop()).toBe(0);
  const scan = page.getByRole('button', {name: 'Find Ollama models'});
  await expect(scan).toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(scan).toBeFocused();
  await scan.click();
  await expect(page.getByRole('status').filter({hasText: /Could not reach Ollama/})).toBeVisible();
  await expect(page.getByText('ollama pull qwen2.5:1.5b', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Manage Endpoints'}).click();
  await expect(page.getByRole('heading', {name:'API Keys & Access Points', exact:true})).toBeFocused();
  expect(await scrollTop()).toBe(0);
  const local = page.getByRole('textbox', {name: 'Ollama Local API access point'});
  const save = page.getByRole('button', {name: 'Save Ollama Local access point'});
  await local.scrollIntoViewIfNeeded();
  expect(await scrollTop()).toBeGreaterThan(0);
  await local.fill('https://other-service.invalid');
  await expect(local).toBeFocused();
  expect(await scrollTop()).toBeGreaterThan(0);
  await save.click();
  await expect(page.getByRole('status').filter({hasText: /Ollama requires a loopback URL/})).toBeVisible();
  await local.fill('http://127.0.0.1:12011/');
  await save.click();
  await expect(page.getByRole('status').filter({hasText: 'Saved access point.'})).toBeVisible();
  // The source has sufficient scroll range to keep the discovery control
  // outside the viewport on the next category if navigation does not reset.
  await area.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await scrollTop()).toBeGreaterThan(0);
  await page.getByRole('button', {name: 'AI Models', exact: true}).click();
  await expect(modelsHeading).toBeFocused();
  expect(await scrollTop()).toBe(0);
  await expect(scan).toBeInViewport();
  expect(calls).toEqual([original]);
  await scan.click();
  await page.getByRole('combobox', {name: 'Choose a local Ollama model'}).selectOption('qwen2.5:1.5b');
  await expect(page.getByText('Primary model: qwen2.5:1.5b (loopback, no Manus API key)')).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:'Ollama is reachable and lists model tag qwen2.5:1.5b.'})).toBeVisible();
  expect(calls).toEqual([original, configured, configured]);
  await page.reload();
  await settings();
  await expect(page.getByRole('combobox', {name: 'Primary reasoning model'})).toHaveValue('local:qwen2.5:1.5b');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state)).toMatchObject({
    modelConfig: {provider: 'ollama', model: 'qwen2.5:1.5b', baseUrl: 'http://127.0.0.1:12011'},
    providerAccessPoints: {ollama: 'http://127.0.0.1:12011'},
  });
  const search=page.getByPlaceholder('Search settings...');
  await search.fill('keyboard shortcut');
  await expect(page.getByRole('heading',{name:'Keyboard Shortcuts',exact:true})).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('keyboard shortcut');
  await page.getByRole('button',{name:'AI Models',exact:true}).click();
  await expect(search).toHaveValue('');
  await expect(modelsHeading).toBeFocused();
  expect(await scrollTop()).toBe(0);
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
  await expect(page.getByText(/Ollama is reachable, but model tag qwen2.5:1.5b is not listed/).first()).toBeVisible();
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

test('an unconfirmed legacy local endpoint never shows a ready check at the default address',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const chosen='http://127.0.0.1:12011',calls:string[]=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===new URL(app).origin)return route.continue();
    calls.push(route.request().method()+' '+url.href);
    if(url.href===chosen+'/api/tags')return route.fulfill({json:{models:[{name:'fixture:1b'}]}});
    return route.abort();
  });
  await page.addInitScript(chosen=>{
    if(localStorage.getItem('ai-agent-settings'))return;
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,
      modelConfig:{provider:'ollama',model:'fixture:1b',baseUrl:chosen,maxTokens:256,temperature:0},providerAccessPoints:{},fallbackProviderIds:[]},version:0}));
  },chosen);
  await page.goto(app);
  const settings=async()=>{await page.getByRole('button',{name:/^settings/i}).click();await page.getByRole('button',{name:'AI Models',exact:true}).click();};
  await settings();
  await expect(page.getByRole('status').filter({hasText:'Confirm the access point for the selected Ollama provider'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Find Ollama models'})).toBeDisabled();
  expect(calls).toEqual([]);
  await page.getByRole('button',{name:'Back to workspace'}).click();
  const input=page.getByPlaceholder('Describe your next objective...');
  await input.fill('/text No unconfirmed endpoint request');
  await input.press('Enter');
  await expect(page.getByText(/Confirm the access point for the selected Ollama provider/).first()).toBeVisible();
  expect(calls).toEqual([]);
  await settings();
  await page.getByRole('button',{name:'Manage Endpoints'}).click();
  // The legacy address is visible as a draft, not silently replaced by the
  // default, and opening Settings has not confirmed or probed it.
  await expect(page.getByRole('textbox',{name:'Ollama Local API access point'})).toHaveValue(chosen);
  await expect(page.getByText('This previously configured access point is not confirmed for this provider.',{exact:false})).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state.providerAccessPoints.ollama)).toBeUndefined();
  expect(calls).toEqual([]);
  await page.getByRole('button',{name:'Save Ollama Local access point'}).click();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state.providerAccessPoints.ollama)).toBe(chosen);
  await page.getByRole('button',{name:'AI Models',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Ollama is reachable and lists model tag fixture:1b.'})).toContainText('on-device execution was not verified');
  expect(calls).toEqual(['GET '+chosen+'/api/tags']);
});

test('a late old endpoint scan cannot replace results at the newly saved loopback',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',a='http://localhost:11434',b='http://127.0.0.1:12012';
  const calls:string[]=[];
  let release!:()=>void,complete!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;}),done=new Promise<void>(resolve=>{complete=resolve;});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===new URL(app).origin)return route.continue();
    calls.push(route.request().method()+' '+url.href);
    if(url.href===a+'/api/tags'){
      await held;
      try{await route.fulfill({json:{models:[{name:'stale-tag:1b'}]}});}catch{/* aborted */}
      finally{complete();}
      return;
    }
    if(url.href===b+'/api/tags')return route.fulfill({json:{models:[{name:'fresh-tag:1b'},{name:'remote:cloud',remote_model:'synthetic'}]}});
    return route.abort();
  });
  await page.addInitScript(()=>{
    if(localStorage.getItem('ai-agent-settings'))return;
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,modelConfig:{provider:'openai',model:'gpt-4o',maxTokens:256,temperature:0},providerAccessPoints:{},fallbackProviderIds:[]},version:0}));
  });
  try{
    await page.goto(app);
    await page.getByRole('button',{name:/^settings/i}).click();
    await page.getByRole('button',{name:'AI Models',exact:true}).click();
    await page.getByRole('button',{name:'Find Ollama models'}).click();
    await expect.poll(()=>calls.slice()).toEqual(['GET '+a+'/api/tags']);
    await page.getByRole('button',{name:'Manage Endpoints'}).click();
    await page.getByRole('textbox',{name:'Ollama Local API access point'}).fill(b);
    await page.getByRole('button',{name:'Save Ollama Local access point'}).click();
    await page.getByRole('button',{name:'AI Models',exact:true}).click();
    await page.getByRole('button',{name:'Find Ollama models'}).click();
    const picker=page.getByRole('combobox',{name:'Choose a local Ollama model'});
    await expect(picker.locator('option[value="fresh-tag:1b"]')).toHaveCount(1);
    await expect(picker.locator('option[value="remote:cloud"]')).toHaveCount(0);
    release();await done;
    await expect(picker.locator('option[value="stale-tag:1b"]')).toHaveCount(0);
    await picker.selectOption('fresh-tag:1b');
    await expect(page.getByRole('status').filter({hasText:'Ollama is reachable and lists model tag fresh-tag:1b.'})).toBeVisible();
    expect(calls).toEqual(['GET '+a+'/api/tags','GET '+b+'/api/tags','GET '+b+'/api/tags']);
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig)).toMatchObject({provider:'ollama',model:'fresh-tag:1b',baseUrl:b});
  }finally{release();}
});

test('a newer same-endpoint catalog refresh replaces old selected-model availability without duplicate checks',async({page})=>{
  const appUrl=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const endpoint='http://127.0.0.1:12119',tag='qwen2.5:1.5b';
  const calls:string[]=[];
  let mode:'listed'|'empty'|'remote'|'unavailable'='listed';
  let waiting:(()=>void)|undefined;
  let held:Promise<void>|undefined;
  await page.route('**/*',async route=>{
    const address=new URL(route.request().url());
    if(address.origin===new URL(appUrl).origin)return route.continue();
    calls.push(route.request().method()+' '+address.href);
    if(address.href!==endpoint+'/api/tags'||route.request().method()!=='GET')return route.abort();
    if(held)await held;
    if(mode==='unavailable')return route.abort();
    return route.fulfill({json:{models:mode==='empty'?[]:mode==='remote'?[{name:tag,remote_model:'synthetic-remote'}]:[{name:tag}]}});
  });
  await page.addInitScript(({endpoint,tag})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model:tag,baseUrl:endpoint,maxTokens:256,temperature:0},providerAccessPoints:{ollama:endpoint},fallbackProviderIds:[]}})),{endpoint,tag});
  try{
    await page.goto(appUrl); await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await page.getByRole('button',{name:'AI Models',exact:true}).click();
    const available=page.getByRole('status').filter({hasText:`Ollama is reachable and lists model tag ${tag}.`});
    const scan=page.getByRole('button',{name:'Find Ollama models',exact:true});
    const recheck=page.getByRole('button',{name:'Check again',exact:true});
    await expect(available).toBeVisible(); expect(calls).toHaveLength(1);
    mode='empty'; held=new Promise<void>(resolve=>{waiting=resolve;});
    await scan.click(); await expect.poll(()=>calls.length).toBe(2);
    await expect(available).toHaveCount(0); await expect(recheck).toBeDisabled();
    waiting?.(); held=undefined;
    await expect(page.getByRole('status').filter({hasText:`model tag ${tag} is not listed`})).toBeVisible();
    await expect(recheck).toBeEnabled(); expect(calls).toHaveLength(2);
    mode='remote'; await scan.click();
    await expect(page.getByRole('status').filter({hasText:`model tag ${tag} is explicitly remote/cloud-backed`})).toBeVisible();
    await expect(available).toHaveCount(0); expect(calls).toHaveLength(3);
    mode='unavailable'; await scan.click();
    await expect(page.getByRole('status').filter({hasText:`Ollama is unavailable at ${endpoint}`})).toBeVisible();
    await expect(available).toHaveCount(0); await expect(recheck).toBeEnabled(); expect(calls).toHaveLength(4);
    mode='listed'; await recheck.click(); await expect(available).toBeVisible();
    expect(calls).toEqual(Array(5).fill('GET '+endpoint+'/api/tags'));
  }finally{waiting?.();}
});

test('explicit selected Ollama recheck replaces the old picker and status from one current catalog',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const endpoint='http://127.0.0.1:12121',selected='qwen2.5:1.5b',retired='llama3.2:latest',replacement='new-local:1b',fresh='llama3.1:latest';
  const calls:string[]=[];
  let mode:'original'|'replacement'|'failed'|'recovered'='original';
  let release:(()=>void)|undefined,held:Promise<void>|undefined;
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),method=route.request().method();
    if(url.origin===new URL(app).origin)return route.continue();
    calls.push(method+' '+url.href);
    if(url.href!==endpoint+'/api/tags'||method!=='GET')return route.abort();
    const captured=mode;
    if(held)await held;
    if(captured==='failed')return route.abort();
    const models=captured==='original'?[{name:selected},{name:retired}]:captured==='replacement'?
      [{name:replacement},{name:retired,remote_model:'synthetic-remote'},{name:'remote:cloud'}]:[{name:selected},{name:fresh}];
    return route.fulfill({json:{models}});
  });
  await page.addInitScript(({endpoint,selected})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model:selected,baseUrl:endpoint,maxTokens:256,temperature:0},providerAccessPoints:{ollama:endpoint},fallbackProviderIds:[]}})),{endpoint,selected});
  const storedModel=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig);
  try{
    await page.goto(app); await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await page.getByRole('button',{name:'AI Models',exact:true}).click();
    const available=page.getByRole('status').filter({hasText:`Ollama is reachable and lists model tag ${selected}.`});
    const foundTwo=page.getByRole('status').filter({hasText:'Found 2 model tag(s)'});
    const foundOne=page.getByRole('status').filter({hasText:'Found 1 model tag(s)'});
    const picker=page.getByRole('combobox',{name:'Choose a local Ollama model'});
    const primary=page.getByRole('combobox',{name:'Primary reasoning model'});
    const find=page.getByRole('button',{name:'Find Ollama models',exact:true});
    const recheck=page.getByRole('button',{name:'Check again',exact:true});
    await expect(available).toBeVisible(); expect(calls).toHaveLength(1);
    await expect(foundTwo).toHaveCount(0);
    await expect(picker.locator(`option[value="${retired}"]`)).toHaveCount(0);
    await find.click(); await expect(foundTwo).toBeVisible();
    await expect(picker.locator(`option[value="${retired}"]`)).toHaveCount(1);
    await expect(primary.locator(`option[value="local:${retired}"]`)).toHaveCount(1);
    expect(calls).toHaveLength(2);
    mode='replacement'; held=new Promise<void>(resolve=>{release=resolve;});
    await recheck.click(); await expect.poll(()=>calls.length).toBe(3);
    // A pending newer explicit check is not allowed to leave the previous
    // picker or count available for another model selection.
    await expect(foundTwo).toHaveCount(0); await expect(available).toHaveCount(0);
    await expect(picker.locator(`option[value="${retired}"]`)).toHaveCount(0);
    await expect(primary.locator(`option[value="local:${retired}"]`)).toHaveCount(0);
    await expect(recheck).toBeDisabled();
    release?.(); held=undefined;
    await expect(foundOne).toContainText('2 explicitly remote/cloud-backed tag(s) excluded');
    await expect(page.getByRole('status').filter({hasText:`model tag ${selected} is not listed`})).toBeVisible();
    await expect(picker).toHaveValue(selected); await expect(primary).toHaveValue(`local:${selected}`);
    await expect(picker.locator(`option[value="${selected}"]`)).toBeDisabled();
    await expect(picker.locator(`option[value="${replacement}"]`)).toHaveCount(1);
    await expect(picker.locator(`option[value="${retired}"]`)).toHaveCount(0);
    await expect(picker.locator('option[value="remote:cloud"]')).toHaveCount(0);
    expect(calls).toHaveLength(3);
    mode='failed'; await recheck.click();
    await expect(page.getByRole('status').filter({hasText:`Ollama is unavailable at ${endpoint}`})).toBeVisible();
    await expect(foundOne).toHaveCount(0);
    await expect(picker.locator(`option[value="${replacement}"]`)).toHaveCount(0);
    await expect(primary.locator(`option[value="local:${replacement}"]`)).toHaveCount(0);
    expect(calls).toHaveLength(4);
    mode='recovered'; await recheck.click();
    await expect(available).toBeVisible(); await expect(foundTwo).toBeVisible();
    await expect(page.getByRole('status').filter({hasText:/Could not reach Ollama/})).toHaveCount(0);
    await expect(picker.locator(`option[value="${fresh}"]`)).toHaveCount(1);
    await expect(primary.locator(`option[value="local:${fresh}"]`)).toHaveCount(1);
    await expect(picker.locator(`option[value="${retired}"]`)).toHaveCount(0);
    expect(await storedModel()).toMatchObject({provider:'ollama',model:selected,baseUrl:endpoint});
    expect(calls).toEqual(Array(5).fill('GET '+endpoint+'/api/tags'));
  }finally{release?.();}
});

test('cancel explicit settings catalog scan retires its exact response and leaves independent checks alone',async({page})=>{
  test.setTimeout(60_000);
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const endpoint='http://127.0.0.1:12123', selected='qwen2.5:1.5b', old='old-model:1b', stale='stale-model:1b', fresh='fresh-model:1b';
  const calls:string[]=[];
  let mode:'original'|'stale'|'fresh'='original';
  await page.route('**/*',route=>{
    const url=new URL(route.request().url()),method=route.request().method();
    if(url.origin===origin&&['GET','HEAD'].includes(method))return route.continue();
    calls.push(method+' '+url.href);
    if(url.href!==endpoint+'/api/tags'||method!=='GET')return route.abort();
    return route.fulfill({json:{models:[{name:selected},{name:mode==='original'?old:mode==='stale'?stale:fresh}]}});
  });
  await page.addInitScript(({endpoint,selected})=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model:selected,baseUrl:endpoint,maxTokens:256,temperature:0},providerAccessPoints:{ollama:endpoint},fallbackProviderIds:[]}}));
    // Hold only the chosen synthetic GET's already received response. The
    // app's exact AbortSignal is still observable, and we deliberately let
    // the old response settle late even after it has been cancelled.
    const original=window.fetch.bind(window);
    const fixture={holdNext:false,held:false,delivered:0,signal:undefined as AbortSignal|undefined,release:undefined as (()=>void)|undefined};
    Object.defineProperty(window,'__cancelSettingsOllamaScan',{value:fixture});
    window.fetch=async(input,init)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href);
      if(url.href!==endpoint+'/api/tags'||!fixture.holdNext)return original(input,init);
      fixture.holdNext=false;fixture.signal=init?.signal??undefined;
      const response=await original(input,init);
      // Copy only this synthetic fixture's bytes before withholding delivery.
      const heldResponse=new Response(await response.arrayBuffer(),{status:response.status,headers:response.headers});
      return await new Promise<Response>(resolve=>{
        fixture.held=true;
        fixture.release=()=>{
          fixture.held=false;fixture.delivered++;fixture.release=undefined;resolve(heldResponse);
        };
      });
    };
  },{endpoint,selected});
  const observed=()=>page.evaluate(()=>{
    const f=Reflect.get(window,'__cancelSettingsOllamaScan');
    return {held:f.held,aborted:f.signal?.aborted??false,delivered:f.delivered};
  });
  const hold=()=>page.evaluate(()=>{Reflect.get(window,'__cancelSettingsOllamaScan').holdNext=true;});
  const release=()=>page.evaluate(()=>Reflect.get(window,'__cancelSettingsOllamaScan').release?.());
  const stored=()=>page.evaluate(()=>{
    const state=JSON.parse(localStorage.getItem('ai-agent-settings')!).state;
    return {modelConfig:state.modelConfig,providerAccessPoints:state.providerAccessPoints};
  });
  try{
    await page.goto(app);await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await page.getByRole('button',{name:'AI Models',exact:true}).click();
    const available=(tag:string)=>page.getByRole('status').filter({hasText:'Ollama is reachable and lists model tag '+tag+'.'});
    const scan=page.getByRole('button',{name:'Find Ollama models',exact:true});
    const recheck=page.getByRole('button',{name:'Check again',exact:true});
    const cancel=page.getByRole('button',{name:'Cancel scan',exact:true});
    const picker=page.getByRole('combobox',{name:'Choose a local Ollama model'});
    const scanCancelled=page.getByRole('status').filter({hasText:'Scan cancelled. No new model list was verified.'});
    const checkCancelled=page.getByRole('status').filter({hasText:'Selected model check cancelled. Availability was not verified.'});
    await expect(available(selected)).toBeVisible();expect(calls).toHaveLength(1);
    await scan.click();await expect(picker.locator(`option[value="${old}"]`)).toHaveCount(1);
    expect(calls).toHaveLength(2);
    const before=await stored();
    mode='stale';await hold();await recheck.click();
    await expect.poll(observed).toEqual({held:true,aborted:false,delivered:0});
    expect(calls).toHaveLength(3);await expect(available(selected)).toHaveCount(0);
    await expect(picker.locator(`option[value="${old}"]`)).toHaveCount(0);
    await expect(recheck).toBeDisabled();
    await cancel.click();
    await expect(scanCancelled).toBeVisible();await expect(checkCancelled).toBeVisible();
    expect(await observed()).toEqual({held:true,aborted:true,delivered:0});
    await expect(cancel).toHaveCount(0);await expect(scan).toBeEnabled();await expect(recheck).toBeEnabled();
    await expect(available(selected)).toHaveCount(0);
    await expect(picker).toHaveValue(selected);expect(await stored()).toEqual(before);
    expect(calls).toHaveLength(3); // Cancel does not make another request.
    mode='fresh';await recheck.click();
    await expect(available(selected)).toBeVisible();
    await expect(picker.locator(`option[value="${fresh}"]`)).toHaveCount(1);
    expect(calls).toHaveLength(4);await expect(scanCancelled).toHaveCount(0);await expect(checkCancelled).toHaveCount(0);
    await release();await expect.poll(observed).toEqual({held:false,aborted:true,delivered:1});
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(available(selected)).toBeVisible();
    await expect(picker.locator(`option[value="${stale}"]`)).toHaveCount(0);
    await expect(picker.locator(`option[value="${fresh}"]`)).toHaveCount(1);

    // A separate selected-tag check owns its own request if the model
    // preference changes while the old manual scan is still pending.
    mode='stale';await hold();await scan.click();
    await expect.poll(observed).toEqual({held:true,aborted:false,delivered:1});
    expect(calls).toHaveLength(5);
    mode='fresh';
    await page.evaluate(async tag=>{
      const path='/src/store/useSettingsStore.ts';const {useSettingsStore}=await import(path);
      useSettingsStore.getState().setModelConfig({model:tag});
    },fresh);
    await expect(available(fresh)).toBeVisible();expect(calls).toHaveLength(6);
    const newer=await stored();expect(newer.modelConfig.model).toBe(fresh);
    await cancel.click();await expect(scanCancelled).toBeVisible();
    expect(await observed()).toEqual({held:true,aborted:true,delivered:1});
    await expect(checkCancelled).toHaveCount(0);
    await expect(available(fresh)).toBeVisible();await expect(recheck).toBeEnabled();
    expect(await stored()).toEqual(newer);expect(calls).toHaveLength(6);
    await release();await expect.poll(observed).toEqual({held:false,aborted:true,delivered:2});
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(available(fresh)).toBeVisible();await expect(picker).toHaveValue(fresh);
    await expect(picker.locator(`option[value="${stale}"]`)).toHaveCount(0);
    expect(calls).toEqual(Array(6).fill('GET '+endpoint+'/api/tags'));
  }finally{if(!page.isClosed())await release().catch(()=>{});}
});

test('a saved bare Ollama alias stays enabled only for an eligible equivalent listed tag',async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',endpoint='http://127.0.0.1:12122';
  const selected='llama3.2',latest='llama3.2:latest',different='llama3.2:3b',alternative='qwen2.5:1.5b';
  const calls:string[]=[];
  let mode:'eligible'|'different'|'remote'='eligible';
  await page.route('**/*',route=>{
    const url=new URL(route.request().url()),method=route.request().method();
    if(url.origin===new URL(app).origin)return route.continue();
    calls.push(method+' '+url.href);
    if(url.href!==endpoint+'/api/tags'||method!=='GET')return route.abort();
    const models=mode==='eligible'?[{name:latest},{name:alternative}]:mode==='different'?[{name:different},{name:alternative}]:
      [{name:latest,remote_model:'synthetic-remote'},{name:selected},{name:alternative}];
    return route.fulfill({json:{models}});
  });
  await page.addInitScript(({endpoint,selected})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model:selected,baseUrl:endpoint,maxTokens:256,temperature:0},providerAccessPoints:{ollama:endpoint},fallbackProviderIds:[]}})),{endpoint,selected});
  await page.goto(app);await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'AI Models',exact:true}).click();
  const available=page.getByRole('status').filter({hasText:`Ollama is reachable and lists model tag ${selected}.`});
  const picker=page.getByRole('combobox',{name:'Choose a local Ollama model'}),primary=page.getByRole('combobox',{name:'Primary reasoning model'});
  const selectedOption=picker.locator(`option[value="${selected}"]`),primaryOption=primary.locator(`option[value="local:${selected}"]`);
  const latestOption=picker.locator(`option[value="${latest}"]`),primaryLatest=primary.locator(`option[value="local:${latest}"]`);
  const confirmSelection=async()=>{
    await expect(picker).toHaveValue(selected);await expect(primary).toHaveValue(`local:${selected}`);
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig)).toMatchObject({provider:'ollama',model:selected,baseUrl:endpoint});
  };
  const recheck=page.getByRole('button',{name:'Check again',exact:true});
  await expect(available).toBeVisible();expect(calls).toHaveLength(1);
  await page.getByRole('button',{name:'Find Ollama models',exact:true}).click();
  await expect(latestOption).toHaveCount(1);await expect(primaryLatest).toHaveCount(1);
  await expect(available).toBeVisible();await expect(selectedOption).toBeEnabled();await expect(primaryOption).toBeEnabled();
  await confirmSelection();expect(calls).toHaveLength(2);
  mode='different';await recheck.click();
  await expect(page.getByRole('status').filter({hasText:`model tag ${selected} is not listed`})).toBeVisible();
  await expect(selectedOption).toBeDisabled();await expect(primaryOption).toBeDisabled();
  await expect(picker.locator(`option[value="${different}"]`)).toBeEnabled();await confirmSelection();expect(calls).toHaveLength(3);
  mode='remote';await recheck.click();
  await expect(page.getByRole('status').filter({hasText:`model tag ${selected} is explicitly remote/cloud-backed`})).toBeVisible();
  await expect(selectedOption).toBeDisabled();await expect(primaryOption).toBeDisabled();
  await expect(latestOption).toHaveCount(0);await expect(primaryLatest).toHaveCount(0);
  await confirmSelection();expect(calls).toHaveLength(4);
  mode='eligible';await recheck.click();
  await expect(available).toBeVisible();await expect(selectedOption).toBeEnabled();await expect(primaryOption).toBeEnabled();
  await confirmSelection();expect(calls).toEqual(Array(5).fill('GET '+endpoint+'/api/tags'));
});


test('settings scan settlement restores only its disappearing Cancel focus',async({page})=>{
  test.setTimeout(60_000);
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const endpoint='http://127.0.0.1:12127';
  const calls:string[]=[];
  let models:Array<{name:string}>=[];
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    if(url.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(url.pathname))return route.continue();
    calls.push(method+' '+url.href);
    if(method==='GET'&&url.href===endpoint+'/api/tags')return route.fulfill({json:{models}});
    return route.abort();
  });
  await page.addInitScript(endpoint=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'anthropic',model:'claude-3-5-sonnet-20241022',baseUrl:'https://api.anthropic.com',maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:endpoint,anthropic:'https://api.anthropic.com'},fallbackProviderIds:[]}}));
    // Hold only the response to an explicitly triggered synthetic scan.
    // Deliberately deliver its bytes after abort as well, so late settlement
    // must not revive the removed focus lease. No real server/model is used.
    const original=window.fetch.bind(window);
    const fixture={holdNext:false,held:false,delivered:0,signal:undefined as AbortSignal|undefined,release:undefined as (()=>void)|undefined};
    Object.defineProperty(window,'__settingsScanFocusFixture',{value:fixture});
    window.fetch=async(input,init)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href);
      if(url.href!==endpoint+'/api/tags'||!fixture.holdNext)return original(input,init);
      fixture.holdNext=false;fixture.signal=init?.signal??undefined;
      const response=await original(input,init);
      const heldResponse=new Response(await response.arrayBuffer(),{status:response.status,headers:response.headers});
      return await new Promise<Response>(resolve=>{
        fixture.held=true;fixture.release=()=>{
          fixture.held=false;fixture.delivered++;fixture.release=undefined;resolve(heldResponse);
        };
      });
    };
  },endpoint);
  const observed=()=>page.evaluate(()=>{
    const f=Reflect.get(window,'__settingsScanFocusFixture');
    return {held:f.held,aborted:f.signal?.aborted??false,delivered:f.delivered};
  });
  const hold=()=>page.evaluate(()=>{Reflect.get(window,'__settingsScanFocusFixture').holdNext=true;});
  const release=()=>page.evaluate(()=>Reflect.get(window,'__settingsScanFocusFixture')?.release?.());
  const stored=()=>page.evaluate(()=>{
    const state=JSON.parse(localStorage.getItem('ai-agent-settings')!).state;
    return {modelConfig:state.modelConfig,providerAccessPoints:state.providerAccessPoints,fallbackProviderIds:state.fallbackProviderIds};
  });
  const frameBarrier=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const expectedCalls=(count:number)=>Array(count).fill('GET '+endpoint+'/api/tags');
  try{
    await page.goto(app);await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await page.getByRole('button',{name:'AI Models',exact:true}).click();
    const find=page.getByRole('button',{name:'Find Ollama models',exact:true});
    const cancel=page.getByRole('button',{name:'Cancel scan',exact:true});
    const help=page.getByText('Ollama setup and Windows troubleshooting',{exact:true});
    const before=await stored();expect(calls).toEqual([]);
    const startScan=async(index:number,returned:Array<{name:string}>)=>{
      models=returned;await hold();await find.press('Enter');
      await expect(cancel).toBeVisible();await expect.poll(observed).toEqual({held:true,aborted:false,delivered:index-1});
      expect(calls).toEqual(expectedCalls(index));
    };
    const keyboardFocusCancel=async()=>{
      // When a scan is pending the Find control is disabled and the local
      // picker is empty for this cloud-primary setup. Shift+Tab from the
      // stable help summary goes to Cancel without invoking it.
      await help.focus();await page.keyboard.press('Shift+Tab');await expect(cancel).toBeFocused();
    };
    await startScan(1,[{name:'first-focus-fixture'}]);
    await keyboardFocusCancel();await release();
    await expect(page.getByRole('status').filter({hasText:'Found 1 model tag(s)'})).toBeVisible();
    await expect(cancel).toHaveCount(0);await expect(find).toBeFocused();
    expect(calls).toEqual(expectedCalls(1));expect(await stored()).toEqual(before);

    // Natural empty settlement must not steal focus from the help control.
    await startScan(2,[]);await keyboardFocusCancel();await page.keyboard.press('Tab');await expect(help).toBeFocused();await release();
    await expect(page.getByRole('status').filter({hasText:'no eligible model tags were listed'})).toBeVisible();
    await expect(cancel).toHaveCount(0);await expect(help).toBeFocused();
    expect(calls).toEqual(expectedCalls(2));expect(await stored()).toEqual(before);

    // Explicit keyboard cancellation returns focus to Find. Its retired
    // response cannot steal focus again when delivered after abort.
    await startScan(3,[{name:'retired-focus-fixture'}]);await keyboardFocusCancel();await cancel.press('Enter');
    await expect(page.getByRole('status').filter({hasText:'Scan cancelled. No new model list was verified.'})).toBeVisible();
    await expect(cancel).toHaveCount(0);await expect(find).toBeFocused();
    expect(await observed()).toEqual({held:true,aborted:true,delivered:2});
    await help.focus();await release();await expect.poll(observed).toEqual({held:false,aborted:true,delivered:3});await frameBarrier();
    await expect(help).toBeFocused();await expect(page.getByRole('combobox',{name:'Choose a local Ollama model'})).toHaveCount(0);
    expect(calls).toEqual(expectedCalls(3));expect(await stored()).toEqual(before);

    // Leaving the Settings category revokes the exact in-flight scan and
    // removes its controls. Late delivery must not focus the hidden row.
    await startScan(4,[{name:'unmounted-focus-fixture'}]);await keyboardFocusCancel();
    await page.getByRole('button',{name:'General',exact:true}).click();
    const heading=page.getByRole('heading',{name:'General',exact:true});await expect(heading).toBeFocused();
    await expect(cancel).toHaveCount(0);await expect.poll(observed).toEqual({held:true,aborted:true,delivered:3});
    await release();await expect.poll(observed).toEqual({held:false,aborted:true,delivered:4});await frameBarrier();
    await expect(heading).toBeFocused();await expect(find).toHaveCount(0);
    expect(calls).toEqual(expectedCalls(4));expect(await stored()).toEqual(before);
  }finally{await release();}
});
