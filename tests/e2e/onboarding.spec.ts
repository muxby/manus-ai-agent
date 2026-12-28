import { test, expect } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const origin = new URL(url).origin;
const endpoint = 'http://localhost:11434';
const selectedModel = 'qwen2.5:1.5b';
const objective = 'Summarize this synthetic onboarding fixture.';
const draft = '/text '+objective;
const fixtureAnswer = 'A draft becomes a task only after Send.';

test.describe('Onboarding Flow', () => {
  test('local no-key setup preserves the draft and only runs it after explicit submission', async ({ page }) => {
    const requests: Array<{method:string; url:string}> = [];
    const chat: Array<{model:string; messages:Array<{role:string;content:string}>}> = [];
    await page.route('**/*', route => {
      const request = route.request();
      const address = new URL(request.url());
      if (address.origin === origin) return route.continue();
      requests.push({method:request.method(),url:address.href});
      if (request.method() === 'GET' && address.href === endpoint+'/api/tags') {
        return route.fulfill({json:{models:[{name:'test-model:latest'},{name:selectedModel}]}});
      }
      if (request.method() === 'POST' && address.href === endpoint+'/api/chat') {
        chat.push(request.postDataJSON());
        return route.fulfill({contentType:'application/x-ndjson',body:[
          JSON.stringify({done:false,message:{content:fixtureAnswer}}),
          JSON.stringify({done:true}),
        ].join('\n')+'\n'});
      }
      return route.abort();
    });
    await page.goto(url);

    await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
    await page.getByRole('button',{name:'Get Started',exact:true}).click();

    await expect(page.getByText('Choose Your Model')).toBeVisible();
    await expect(page.getByLabel('Cloud API key')).toBeDisabled();
    await page.getByRole('button',{name:/^Ollama \(Local\)/}).click();
    await expect(page.getByLabel('Cloud API key')).toHaveCount(0);
    const advance = page.getByRole('button',{name:'Continue',exact:true});
    await expect(advance).toBeDisabled();
    expect(requests).toEqual([]);
    await page.getByRole('button',{name:'Find Ollama models',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('Found 2 model tag(s) at the selected Ollama endpoint.');
    await expect(advance).toBeDisabled();
    await page.getByRole('combobox',{name:'Choose a local Ollama model'}).selectOption(selectedModel);
    await advance.click();

    await expect(page.getByRole('heading',{name:'Permissions',exact:true})).toBeVisible();
    await expect(page.getByText('Setup does not grant the agent access to your files or desktop.')).toBeVisible();
    await expect(page.getByText('A separate system confirmation is required.',{exact:false})).toBeVisible();
    await expect(page.getByRole('button',{name:/Filesystem Access|Browser Automation|Shell Commands/})).toHaveCount(0);
    await advance.click();
    expect(requests).toEqual([{method:'GET',url:endpoint+'/api/tags'},{method:'GET',url:endpoint+'/api/tags'}]);

    await expect(page.getByRole('heading',{name:'First Task',exact:true})).toBeVisible();
    const draftInput = page.getByRole('textbox',{name:'First task draft'});
    const review = page.getByRole('button',{name:'Review setup',exact:true});
    await draftInput.fill(draft);
    await review.click();

    await expect(page.getByText("You're All Set!")).toBeVisible();
    await page.getByRole('button',{name:'Back',exact:true}).click();
    await expect(draftInput).toHaveValue(draft);
    await review.click();
    await page.getByRole('button',{name:'Open workspace with draft',exact:true}).click();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
    const composer = page.getByPlaceholder('Describe your next objective...');
    await expect(composer).toHaveValue(draft);
    expect(chat).toEqual([]);
    await page.reload();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
    await expect(page.getByText('Welcome to AI Agent')).toHaveCount(0);
    await expect(composer).toHaveValue(draft);
    expect(chat).toEqual([]);
    const preference = await page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
    expect(preference).toMatchObject({
      onboarding_complete:true,
      modelConfig:{provider:'ollama',model:selectedModel,baseUrl:endpoint},
      providerAccessPoints:{ollama:endpoint},
    });
    expect(preference.modelConfig).not.toHaveProperty('apiKey');
    await composer.press('Enter');
    await expect(page.getByText(fixtureAnswer,{exact:true}).first()).toBeVisible();
    expect(chat).toHaveLength(1);
    expect(chat[0].model).toBe(selectedModel);
    expect(chat[0].messages.at(-1)).toEqual({role:'user',content:objective});
    expect(requests).toEqual([
      {method:'GET',url:endpoint+'/api/tags'},
      {method:'GET',url:endpoint+'/api/tags'},
      {method:'GET',url:endpoint+'/api/tags'},
      {method:'POST',url:endpoint+'/api/chat'},
    ]);
  });

  test('can skip onboarding directly to workspace', async ({ page }) => {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(url);
    await page.getByRole('button',{name:'Skip Setup',exact:true}).click();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
  });
});

test('setup restores an existing scoped model without probing until Continue, and runtime still checks it', async ({page}) => {
  const savedPoint='http://127.0.0.1:12011';
  const nextPoint='http://127.0.0.1:12012';
  const requests:string[]=[];
  let listed=true;
  await page.route('**/*', route=>{
    const address=new URL(route.request().url());
    if(address.origin===origin)return route.continue();
    requests.push(route.request().method()+' '+address.href);
    if(address.href===savedPoint+'/api/tags'&&route.request().method()==='GET')
      return route.fulfill({json:{models:[{name:listed?selectedModel:'another-test-model'}]}});
    return route.abort();
  });
  await page.addInitScript(({savedPoint,selectedModel})=>{
    if(localStorage.getItem('ai-agent-settings'))return;
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{
      onboarding_complete:false,shownTips:[],
      modelConfig:{provider:'ollama',model:selectedModel,baseUrl:savedPoint,maxTokens:1973,temperature:0.42},
      providerAccessPoints:{ollama:savedPoint},fallbackProviderIds:[],
    },version:0}));
  },{savedPoint,selectedModel});
  await page.goto(url);
  const setup=page.getByRole('region',{name:'Starting setup'});
  await expect(setup.getByRole('heading',{name:'Welcome to AI Agent'})).toBeFocused();
  await setup.getByRole('button',{name:'Get Started'}).click();
  const modelHeading=setup.getByRole('heading',{name:'Choose Your Model'});
  await expect(modelHeading).toBeFocused();
  const progress=setup.getByRole('progressbar',{name:'Setup progress'});
  await expect(progress).toHaveAttribute('aria-valuetext','Step 2 of 5: Model');
  await expect(setup.getByRole('button',{name:/^Ollama \(Local\)/})).toHaveAttribute('aria-pressed','true');
  const local=setup.getByRole('combobox',{name:'Choose a local Ollama model'});
  const access=setup.getByLabel('API Access Point',{exact:true});
  const advance=setup.getByRole('button',{name:'Continue',exact:true});
  await expect(access).toHaveValue(savedPoint);
  await expect(local).toHaveValue(selectedModel);
  await expect(setup.getByText(/Availability has not been checked in this setup step/)).toBeVisible();
  await expect(advance).toBeEnabled();
  expect(requests).toEqual([]);
  // Keyboard focus moves to the next heading and back again rather than the
  // setup's action buttons; the already-saved choice remains visible.
  await advance.focus();
  await advance.press('Enter');
  await expect(setup.getByRole('heading',{name:'Permissions',exact:true})).toBeFocused();
  expect(requests).toEqual(['GET '+savedPoint+'/api/tags']);
  await expect(progress).toHaveAttribute('aria-valuetext','Step 3 of 5: Permissions');
  await setup.getByRole('button',{name:'Back',exact:true}).click();
  await expect(modelHeading).toBeFocused();
  await expect(local).toHaveValue(selectedModel);
  await access.fill(nextPoint);
  await expect(local).toHaveCount(0);
  await expect(advance).toBeDisabled();
  expect(requests).toEqual(['GET '+savedPoint+'/api/tags']);
  // An uncommitted access point does not overwrite saved preferences.
  await setup.getByRole('button',{name:'Back',exact:true}).click();
  await setup.getByRole('button',{name:'Get Started'}).click();
  await expect(access).toHaveValue(savedPoint);
  await expect(local).toHaveValue(selectedModel);
  await advance.click();
  await expect(setup.getByRole('heading',{name:'Permissions',exact:true})).toBeVisible();
  await advance.click();
  await setup.getByRole('button',{name:'Review setup'}).click();
  await setup.getByRole('button',{name:'Open workspace',exact:true}).click();
  expect(requests).toEqual(['GET '+savedPoint+'/api/tags','GET '+savedPoint+'/api/tags']);
  const preference=await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
  expect(preference.modelConfig).toEqual({provider:'ollama',model:selectedModel,baseUrl:savedPoint,maxTokens:1973,temperature:0.42});
  const composer=page.getByPlaceholder('Describe your next objective...');
  listed=false;
  await composer.fill('/text Attempt an uninstalled synthetic choice');
  await composer.press('Enter');
  await expect(page.getByText(/Ollama is reachable, but model tag qwen2.5:1.5b is not listed/).first()).toBeVisible();
  expect(requests).toEqual(['GET '+savedPoint+'/api/tags','GET '+savedPoint+'/api/tags','GET '+savedPoint+'/api/tags']);
});

test('an explicitly cancelled old scan cannot replace a newer endpoint and selection',async ({page})=>{
  const freshPoint='http://127.0.0.1:12012';
  const calls:string[]=[];
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  let complete!:()=>void;
  const oldDone=new Promise<void>(resolve=>{complete=resolve;});
  await page.route('**/*', async route=>{
    const address=new URL(route.request().url());
    if(address.origin===origin)return route.continue();
    calls.push(route.request().method()+' '+address.href);
    if(address.href===endpoint+'/api/tags'){
      await held;
      // An intercepted request may have been aborted before fulfillment.
      try{await route.fulfill({json:{models:[{name:'stale-old-model'}]}});}catch{/* cancelled */}
      finally{complete();}
      return;
    }
    if(address.href===freshPoint+'/api/tags')return route.fulfill({json:{models:[{name:'fresh-new-model'}]}});
    return route.abort();
  });
  try{
    await page.goto(url);
    const setup=page.getByRole('region',{name:'Starting setup'});
    await setup.getByRole('button',{name:'Get Started'}).click();
    await setup.getByRole('button',{name:/^Ollama \(Local\)/}).click();
    const scan=setup.getByRole('button',{name:'Find Ollama models',exact:true});
    await scan.click();
    await expect.poll(()=>calls.slice()).toEqual(['GET '+endpoint+'/api/tags']);
    await setup.getByRole('button',{name:'Cancel scan',exact:true}).click();
    await expect(setup.getByRole('status')).toContainText('Scan cancelled.');
    await setup.getByLabel('API Access Point',{exact:true}).fill(freshPoint);
    await scan.click();
    const local=setup.getByRole('combobox',{name:'Choose a local Ollama model'});
    await expect(local).toHaveValue('fresh-new-model');
    release();
    await oldDone;
    await expect(local).toHaveValue('fresh-new-model');
    await expect(local.locator('option[value="stale-old-model"]')).toHaveCount(0);
    await setup.getByRole('button',{name:'Continue',exact:true}).click();
    await expect(setup.getByRole('heading',{name:'Permissions',exact:true})).toBeVisible();
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig))
      .toMatchObject({provider:'ollama',model:'fresh-new-model',baseUrl:freshPoint});
    expect(calls).toEqual(['GET '+endpoint+'/api/tags','GET '+freshPoint+'/api/tags','GET '+freshPoint+'/api/tags']);
  }finally{release();}
});

for (const exit of ['Back','Skip Setup','Settings'] as const) {
  test('leaving setup via '+exit+' cancels pending discovery without adopting its result',async({page})=>{
    const calls:string[]=[];
    let release!:()=>void;
    const held=new Promise<void>(resolve=>{release=resolve;});
    let complete!:()=>void;
    const oldDone=new Promise<void>(resolve=>{complete=resolve;});
    await page.route('**/*',async route=>{
      const address=new URL(route.request().url());
      if(address.origin===origin)return route.continue();
      calls.push(route.request().method()+' '+address.href);
      if(address.href===endpoint+'/api/tags'){
        await held;
        try{await route.fulfill({json:{models:[{name:'discarded-local-model'}]}});}catch{/* cancelled */}
        finally{complete();}
        return;
      }
      return route.abort();
    });
    try{
      await page.goto(url);
      const setup=page.getByRole('region',{name:'Starting setup'});
      await setup.getByRole('button',{name:'Get Started'}).click();
      await setup.getByRole('button',{name:/^Ollama \(Local\)/}).click();
      await setup.getByRole('button',{name:'Find Ollama models',exact:true}).click();
      await expect.poll(()=>calls.slice()).toEqual(['GET '+endpoint+'/api/tags']);
      // Use the persistent app header for Settings to verify that the setup
      // does not cover this navigation control while scanning.
      if(exit==='Settings')await page.getByRole('button',{name:'Application settings'}).click();
      else await setup.getByRole('button',{name:exit,exact:true}).click();
      if(exit==='Skip Setup')await expect(page.getByText('Manus Command Deck')).toBeVisible();
      else if(exit==='Settings')await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
      else await expect(setup.getByRole('heading',{name:'Welcome to AI Agent'})).toBeFocused();
      release();
      await oldDone;
      if(exit==='Skip Setup')await page.getByRole('button',{name:'Application settings'}).click();
      if(exit!=='Back')await page.getByRole('button',{name:'Run Setup',exact:true}).click();
      await setup.getByRole('button',{name:'Get Started'}).click();
      await setup.getByRole('button',{name:/^Ollama \(Local\)/}).click();
      await expect(setup.getByRole('combobox',{name:'Choose a local Ollama model'})).toHaveCount(0);
      await expect(setup.getByRole('button',{name:'Continue',exact:true})).toBeDisabled();
      expect(calls).toEqual(['GET '+endpoint+'/api/tags']);
    }finally{release();}
  });
}

test('in-app notices: synthetic local task completion and blocked launch produce generic status without OS access',async({page})=>{
  const model='notification-fixture:1b';
  const point='http://localhost:11434';
  const canary='SYNTHETIC_PRIVATE_NOTICE_PAYLOAD';
  let installed=true;
  const calls:string[]=[];
  await page.addInitScript(({model,point})=>{
    const spy={requests:0,posts:0,permissionReads:0};
    class FakeNotification {
      static get permission(){spy.permissionReads++;return 'default';}
      static async requestPermission(){spy.requests++;return 'denied';}
      constructor(){spy.posts++;}
    }
    Object.defineProperty(window,'Notification',{value:FakeNotification,configurable:true});
    (window as any).__notificationPrivacyFixture=spy;
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model,baseUrl:point,maxTokens:4096,temperature:0.7},
      providerAccessPoints:{ollama:point},fallbackProviderIds:[],
    }}));
  },{model,point});
  await page.route('**/*',route=>{
    const request=route.request(), address=new URL(request.url());
    if(address.origin===origin)return route.continue();
    calls.push(request.method()+' '+address.href);
    if(address.href===point+'/api/tags'&&request.method()==='GET')
      return route.fulfill({json:{models:[{name:installed?model:'other-fixture:1b'}]}});
    if(address.href===point+'/api/chat'&&request.method()==='POST')
      return route.fulfill({contentType:'application/x-ndjson',body:[
        JSON.stringify({done:false,message:{content:canary}}),
        JSON.stringify({done:true}),
      ].join('\n')+'\n'});
    return route.abort();
  });
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await expect(composer).toBeVisible();
  const osSpy=()=>page.evaluate(()=>(window as any).__notificationPrivacyFixture);
  expect(await osSpy()).toEqual({requests:0,posts:0,permissionReads:0});
  const bell=page.getByRole('button',{name:'Notifications',exact:true});
  const panel=page.getByRole('dialog',{name:'Notifications',exact:true});
  await bell.click();
  await expect(panel.getByText('No notifications', {exact:true})).toBeVisible();
  await expect(panel.getByText(/No operating-system notifications/)).toBeVisible();
  await composer.click();
  await composer.fill('/text '+canary);
  await composer.press('Enter');
  await expect(page.getByText(canary,{exact:true}).first()).toBeVisible();
  await bell.click();
  const done=panel.getByRole('listitem').filter({hasText:'Task completed'});
  await expect(done).toBeVisible();
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  await expect(panel.getByText(canary,{exact:true})).toHaveCount(0);
  await done.getByRole('button',{name:'Mark notification read',exact:true}).click();
  await panel.getByRole('button',{name:'Unread',exact:true}).click();
  await expect(panel.getByText('No unread notifications', {exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'All',exact:true}).click();
  await expect(done).toBeVisible();
  await composer.click();
  installed=false;
  await composer.fill('/text Attempt blocked local fixture '+canary);
  await composer.press('Enter');
  await expect(page.getByText(new RegExp(model.replace(':','\\:')+' is not listed')).first()).toBeVisible();
  await bell.click();
  const failed=panel.getByRole('listitem').filter({hasText:'Task did not finish'});
  await expect(failed).toBeVisible();
  await expect(done).toBeVisible();
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  expect(await panel.innerText()).not.toContain(canary);
  expect(await panel.innerText()).not.toContain(model);
  // Successful notices no longer disappear automatically after five seconds.
  await page.waitForTimeout(5100);
  await expect(done).toBeVisible();
  await done.getByRole('button',{name:'Dismiss notification',exact:true}).click();
  await expect(done).toHaveCount(0);
  await expect(failed).toBeVisible();
  await panel.getByRole('button',{name:'Dismiss all',exact:true}).click();
  await expect(panel.getByText('No notifications',{exact:true})).toBeVisible();
  await expect(panel.getByRole('listitem')).toHaveCount(0);
  expect(await osSpy()).toEqual({requests:0,posts:0,permissionReads:0});
  expect(calls).toEqual(['GET '+point+'/api/tags','POST '+point+'/api/chat','GET '+point+'/api/tags']);
});

test('onboarding rechecks the chosen tag before saving and rejects an explicitly remote replacement',async({page})=>{
  const calls:string[]=[];
  let probes=0;
  await page.route('**/*',route=>{
    const address=new URL(route.request().url());
    if(address.origin===origin)return route.continue();
    calls.push(route.request().method()+' '+address.href);
    if(address.href===endpoint+'/api/tags'&&route.request().method()==='GET'){
      probes++;
      return route.fulfill({json:{models:[probes===1?{name:selectedModel}:{name:selectedModel,remote_model:'synthetic',remote_host:'https://synthetic-remote.invalid'}]}});
    }
    return route.abort();
  });
  await page.goto(url);
  await page.getByRole('button',{name:'Get Started',exact:true}).click();
  await page.getByRole('button',{name:/^Ollama \(Local\)/}).click();
  await page.getByRole('button',{name:'Find Ollama models',exact:true}).click();
  const model=page.getByRole('combobox',{name:'Choose a local Ollama model'});
  await expect(model).toHaveValue(selectedModel);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  const rejectedStatus = page.getByRole('region',{name:'Starting setup'}).getByRole('status')
    .and(page.getByText(`The selected Ollama model tag ${selectedModel} is explicitly remote/cloud-backed. Choose another model tag. No inference was run.`,{exact:true}));
  await expect(rejectedStatus).toBeVisible();
  await expect(page.getByRole('heading',{name:'Choose Your Model',exact:true})).toBeVisible();
  expect(calls).toEqual(['GET '+endpoint+'/api/tags','GET '+endpoint+'/api/tags']);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')??'{}').state?.modelConfig?.provider)).not.toBe('ollama');
});

test('rerunning setup hides unsafe saved endpoint text and requires an explicitly reviewed valid replacement',async({page})=>{
  const legacy='https://fixture:SYNTHETIC_PRIVATE_WIZARD_URL_CANARY@api.openai.com/v1';
  const calls:string[]=[];
  await page.route('**/*',route=>{const address=new URL(route.request().url());if(address.origin===origin)return route.continue();calls.push(address.href);return route.abort();});
  await page.addInitScript(legacy=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'openai',model:'gpt-4o',baseUrl:legacy,maxTokens:256,temperature:0},providerAccessPoints:{},fallbackProviderIds:[]}})),legacy);
  await page.goto(url);
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'Run Setup',exact:true}).click();
  const setup=page.getByRole('region',{name:'Starting setup'});
  await setup.getByRole('button',{name:'Get Started',exact:true}).click();
  const address=setup.getByLabel('API Access Point',{exact:true});
  const next=setup.getByRole('button',{name:'Continue',exact:true});
  await expect(address).toHaveValue(''); await expect(address).toHaveAttribute('aria-invalid','true');
  await expect(setup.getByText('A saved invalid address was hidden.',{exact:false})).toBeVisible();
  await expect(setup.getByText('SYNTHETIC_PRIVATE_WIZARD_URL_CANARY',{exact:false})).toHaveCount(0);
  await expect(next).toBeDisabled();
  const preferences=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
  expect((await preferences()).modelConfig.baseUrl).toBe(legacy);expect((await preferences()).providerAccessPoints.openai).toBeUndefined();expect(calls).toEqual([]);
  const useDefault=setup.getByRole('button',{name:'Use default access point (review and Continue)',exact:true});
  await useDefault.click();await expect(address).toHaveValue('https://api.openai.com/v1');await expect(next).toBeEnabled();
  // Selecting a default is not a save. Clearing it still requires explicit
  // repair rather than falling through to the normal empty/default path.
  await address.fill(''); await expect(next).toBeDisabled(); await useDefault.click();
  expect((await preferences()).modelConfig.baseUrl).toBe(legacy);expect((await preferences()).providerAccessPoints.openai).toBeUndefined();expect(calls).toEqual([]);
  await next.click();await expect(setup.getByRole('heading',{name:'Permissions',exact:true})).toBeVisible();
  expect((await preferences()).modelConfig.baseUrl).toBe('https://api.openai.com/v1');
  expect((await preferences()).providerAccessPoints.openai).toBe('https://api.openai.com/v1'); expect(calls).toEqual([]);
});


test('startup preference never claims model verification when entering the workspace without setup', async ({page}) => {
  // No model, endpoint or key is tested. The only change is the startup preference.
  const outside: string[] = [];
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    outside.push(route.request().method() + ' ' + route.request().url());
    return route.abort();
  });
  const saved = {provider:'ollama', model:'fixture-not-checked:1b', maxTokens:256, temperature:0};
  await page.addInitScript(saved => {
    if (localStorage.getItem('ai-agent-settings')) return;
    localStorage.setItem('ai-agent-settings', JSON.stringify({version:0,state:{
      onboarding_complete:false, shownTips:[], modelConfig:saved,
      providerAccessPoints:{}, fallbackProviderIds:[],
    }}));
  },saved);
  const preferences = () => page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
  await page.goto(url);
  const setup = page.getByRole('region',{name:'Starting setup'});
  await setup.getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Startup wizard preference'})).toBeVisible();
  await expect(page.getByText('Starts in setup',{exact:true})).toBeVisible();
  await expect(page.getByText(/This preference selects the startup screen; it does not verify the model, endpoint or API key/)).toBeVisible();
  const before = await preferences();
  expect(before.onboarding_complete).toBe(false);
  await page.getByRole('button',{name:'Continue without setup',exact:true}).click();
  await expect(page.getByText('Manus Command Deck')).toBeVisible();
  expect((await preferences()).onboarding_complete).toBe(true);
  expect((await preferences()).modelConfig).toEqual(before.modelConfig);
  expect((await preferences()).providerAccessPoints).toEqual(before.providerAccessPoints);
  expect((await preferences()).fallbackProviderIds).toEqual(before.fallbackProviderIds);
  await page.reload();
  await expect(page.getByText('Manus Command Deck')).toBeVisible();
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await expect(page.getByText('Starts in workspace',{exact:true})).toBeVisible();
  await expect(page.getByText(/Saved model preference: ollama - fixture-not-checked:1b/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Return to workspace',exact:true})).toBeVisible();
  expect(outside).toEqual([]);
  // Reopen the wizard normally; the same saved preference is not treated as a
  // verification result, nor does opening the wizard contact the endpoint.
  await page.getByRole('button',{name:'Run Setup',exact:true}).click();
  await expect(setup.getByRole('heading',{name:'Welcome to AI Agent'})).toBeVisible();
  expect((await preferences()).onboarding_complete).toBe(false);
  expect(outside).toEqual([]);
});

test('setup discovery retains the exact saved Ollama alias only for an eligible same-endpoint catalog tag',async({page})=>{
  const first='http://127.0.0.1:12123',second='http://127.0.0.1:12124';
  const alias='llama3.2',latest='llama3.2:latest',different='llama3.2:3b',alternative='qwen2.5:1.5b';
  const requests:string[]=[];let mode:'eligible'|'remote'='eligible';
  await page.route('**/*',route=>{
    const address=new URL(route.request().url()),method=route.request().method();
    if(address.origin===origin)return route.continue();
    requests.push(method+' '+address.href);
    if(method!=='GET'||![first+'/api/tags',second+'/api/tags'].includes(address.href))return route.abort();
    const models=address.origin===first&&mode==='remote'?
      [{name:latest,remote_model:'synthetic-remote'},{name:alias},{name:different},{name:alternative}]:[{name:latest},{name:alternative}];
    return route.fulfill({json:{models}});
  });
  const modelConfig={provider:'ollama',model:alias,baseUrl:first,maxTokens:1973,temperature:0.42};
  await page.addInitScript(({first,modelConfig})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:false,shownTips:[],modelConfig,providerAccessPoints:{ollama:first},fallbackProviderIds:[]}})),{first,modelConfig});
  const preferences=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
  const savedUnchanged=async()=>{
    const state=await preferences();expect(state.modelConfig).toEqual(modelConfig);
    expect(state.providerAccessPoints).toEqual({ollama:first});expect(state.onboarding_complete).toBe(false);
  };
  await page.goto(url);
  const setup=page.getByRole('region',{name:'Starting setup'});
  await setup.getByRole('button',{name:'Get Started',exact:true}).click();
  const advance=setup.getByRole('button',{name:'Continue',exact:true});
  const local=setup.getByRole('combobox',{name:'Choose a local Ollama model'});
  const access=setup.getByLabel('API Access Point',{exact:true});
  const find=setup.getByRole('button',{name:'Find Ollama models',exact:true});
  await expect(access).toHaveValue(first);await expect(local).toHaveValue(alias);
  await expect(setup.getByText(/Availability has not been checked in this setup step/)).toBeVisible();
  expect(requests).toEqual([]);
  await find.click();
  await expect(setup.getByRole('status').filter({hasText:'Found 2 model tag(s)'})).toBeVisible();
  await expect(local).toHaveValue(alias);await expect(local.locator(`option[value="${latest}"]`)).toHaveCount(1);
  await expect(advance).toBeEnabled();await savedUnchanged();expect(requests).toEqual(['GET '+first+'/api/tags']);
  await advance.click();await expect(setup.getByRole('heading',{name:'Permissions',exact:true})).toBeVisible();
  await savedUnchanged();expect(requests).toEqual(Array(2).fill('GET '+first+'/api/tags'));
  await setup.getByRole('button',{name:'Back',exact:true}).click();
  await expect(local).toHaveValue(alias);mode='remote';await find.click();
  await expect(setup.getByRole('status').filter({hasText:'Found 2 model tag(s)'})).toContainText('2 explicitly remote/cloud-backed tag(s) excluded');
  await expect(local).toHaveValue('');await expect(local.locator(`option[value="${alias}"]`)).toHaveCount(0);
  await expect(local.locator(`option[value="${latest}"]`)).toHaveCount(0);await expect(local.locator(`option[value="${different}"]`)).toHaveCount(1);
  await expect(advance).toBeDisabled();await savedUnchanged();expect(requests).toHaveLength(3);
  await access.fill(second);await expect(local).toHaveCount(0);await expect(advance).toBeDisabled();
  expect(requests).toHaveLength(3);await find.click();
  await expect(setup.getByRole('status').filter({hasText:'Found 2 model tag(s)'})).toBeVisible();
  await expect(local).toHaveValue('');await expect(local.locator(`option[value="${latest}"]`)).toHaveCount(1);
  await expect(advance).toBeDisabled();await savedUnchanged();
  expect(requests).toEqual([...Array(3).fill('GET '+first+'/api/tags'),'GET '+second+'/api/tags']);
});


test('setup requires an explicit valid model choice after a malformed saved Ollama tag',async({page})=>{
  const accessPoint='http://127.0.0.1:12125';
  const malformed='local:local:qwen2.5:1.5b';
  const modelConfig={provider:'ollama',model:malformed,baseUrl:accessPoint,maxTokens:1973,temperature:0.42};
  const requests:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(),address=new URL(request.url()),method=request.method();
    if(address.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(address.pathname))return route.continue();
    requests.push(method+' '+address.href);
    if(method==='GET'&&address.href===accessPoint+'/api/tags')
      return route.fulfill({json:{models:[{name:selectedModel},{name:'alternative:1b'}]}});
    return route.abort();
  });
  await page.addInitScript(({accessPoint,modelConfig})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
    onboarding_complete:false,shownTips:[],modelConfig,providerAccessPoints:{ollama:accessPoint},fallbackProviderIds:[]
  }})),{accessPoint,modelConfig});
  const preferences=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
  const savedUnchanged=async()=>{
    const state=await preferences();expect(state.modelConfig).toEqual(modelConfig);
    expect(state.providerAccessPoints).toEqual({ollama:accessPoint});expect(state.fallbackProviderIds).toEqual([]);
    expect(state.onboarding_complete).toBe(false);
  };
  await page.goto(url);
  const setup=page.getByRole('region',{name:'Starting setup'});
  await setup.getByRole('button',{name:'Get Started',exact:true}).click();
  await expect(setup.getByRole('heading',{name:'Choose Your Model'})).toBeFocused();
  await expect(setup.getByRole('button',{name:/^Ollama \(Local\)/})).toHaveAttribute('aria-pressed','true');
  await expect(setup.getByLabel('API Access Point',{exact:true})).toHaveValue(accessPoint);
  const local=setup.getByRole('combobox',{name:'Choose a local Ollama model'});
  const advance=setup.getByRole('button',{name:'Continue',exact:true});
  await expect(local).toHaveCount(0);
  await expect(setup.getByText(/Saved or retained model:/)).toHaveCount(0);
  await expect(advance).toBeDisabled();await savedUnchanged();expect(requests).toEqual([]);
  // The user may explicitly discover and select a valid tag. The old
  // malformed preference must not be repaired or silently chosen for them.
  await setup.getByRole('button',{name:'Find Ollama models',exact:true}).click();
  await expect(setup.getByRole('status').filter({hasText:'Found 2 model tag(s)'})).toBeVisible();
  await expect(local).toHaveValue('');await expect(advance).toBeDisabled();
  await savedUnchanged();expect(requests).toEqual(['GET '+accessPoint+'/api/tags']);
  await local.selectOption(selectedModel);await expect(advance).toBeEnabled();
  await savedUnchanged();expect(requests).toEqual(['GET '+accessPoint+'/api/tags']);
  await advance.click();await expect(setup.getByRole('heading',{name:'Permissions',exact:true})).toBeVisible();
  const state=await preferences();expect(state.modelConfig).toEqual({...modelConfig,model:selectedModel});
  expect(state.providerAccessPoints).toEqual({ollama:accessPoint});expect(state.fallbackProviderIds).toEqual([]);
  expect(state.onboarding_complete).toBe(false);
  expect(requests).toEqual(Array(2).fill('GET '+accessPoint+'/api/tags'));
});

test('skipping setup leaves a passive model preference and a direct AI Models route without sending or losing the keyboard draft',async({page})=>{
  const requests:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(),address=new URL(request.url());
    if(address.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(address.pathname))return route.continue();
    requests.push(request.method()+' '+address.origin+address.pathname);return route.abort();
  });
  await page.goto(url);
  await page.getByRole('button',{name:'Skip Setup',exact:true}).click();
  await expect(page.getByText('Manus Command Deck')).toBeVisible();
  const model=page.getByRole('group',{name:'Composer model preference',exact:true});
  await expect(model).toContainText('Primary preference: Anthropic / claude-3-5-sonnet-20241022');
  await expect(model).toContainText('API key presence is unverified. Choose Ollama to use without an API key.');
  const composer=page.getByPlaceholder('Describe your next objective...');
  const text='  Keep my local draft  \nSecond line ';
  await composer.click();await page.keyboard.type('  Keep my local draft  ');
  await composer.press('Shift+Enter');await page.keyboard.type('Second line ');
  await expect(composer).toHaveValue(text);
  const savedDraft=()=>page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:new'));
  await expect.poll(savedDraft).toBe(text);
  const capture=()=>page.evaluate(()=>({
    settings:JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig,
    tasks:localStorage.getItem('manus-task-queue-store'),
    transcript:localStorage.getItem('manus-transcript-store'),
  }));
  const before=await capture();
  const configure=model.getByRole('button',{name:'Configure AI models',exact:true});
  await configure.focus();await page.keyboard.press('Enter');
  await expect(page.getByRole('button',{name:'Find Ollama models',exact:true})).toBeVisible();
  await expect(page.getByText('Startup wizard preference',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
  await expect(composer).toHaveValue(text);expect(await savedDraft()).toBe(text);
  expect(await capture()).toEqual(before);
  // The explicit route is not a persisted preference or a later gear default.
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await expect(page.getByText('Startup wizard preference',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Find Ollama models',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
  await expect(composer).toHaveValue(text);expect(await savedDraft()).toBe(text);
  expect(await capture()).toEqual(before);expect(requests).toEqual([]);
  const persisted=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state);
  expect(persisted).not.toHaveProperty('settingsEntry');
});

for(const fixture of [
  {provider:'ollama',model:'qwen2.5:1.5b',bound:'http://127.0.0.1:12027',title:'Primary preference: Ollama / qwen2.5:1.5b',detail:'Server and selected tag are checked when a task starts'},
  {provider:'ollama',model:'qwen2.5:1.5b',bound:'https://UNSAFE-POINT-CANARY.invalid',title:'Primary preference: Ollama / qwen2.5:1.5b',detail:'Confirm the Ollama loopback access point'},
  {provider:'UNSUPPORTED-PROVIDER-CANARY',model:'UNSUPPORTED-MODEL-CANARY',bound:'',title:'Unsupported model preference',detail:'Choose a supported provider in AI Models'},
] as const){
  test('composer preference is passive and truthful for '+fixture.detail,async({page})=>{
    const requests:string[]=[];
    await page.route('**/*',route=>{
      const request=route.request(),address=new URL(request.url());
      if(address.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(address.pathname))return route.continue();
      requests.push(request.method()+' '+address.origin+address.pathname);
      if(fixture.bound==='http://127.0.0.1:12027'&&request.method()==='GET'&&address.href===fixture.bound+'/api/tags'){
        return route.fulfill({headers:{'access-control-allow-origin':origin},json:{models:[{name:fixture.model}]}});
      }
      return route.abort();
    });
    await page.addInitScript(({provider,model,bound})=>{
      localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3'],
        providerAccessPoints:{ollama:bound},fallbackProviderIds:[],modelConfig:{provider,model,baseUrl:bound,maxTokens:4096,temperature:0.7}}}));
    },fixture);
    await page.goto(url);
    const status=page.getByRole('group',{name:'Composer model preference',exact:true});
    await expect(status).toContainText(fixture.title);await expect(status).toContainText(fixture.detail);
    expect(await status.innerText()).not.toMatch(/UNSAFE-POINT-CANARY|UNSUPPORTED-PROVIDER-CANARY|UNSUPPORTED-MODEL-CANARY/);
    await expect(status.getByRole('button',{name:'Configure AI models',exact:true})).toBeEnabled();
    const composer=page.getByPlaceholder('Describe your next objective...');
    await expect(composer).toBeEditable();
    expect(requests).toEqual([]);
    if(fixture.bound==='http://127.0.0.1:12027'){
      await composer.click();await page.keyboard.type('Do not send this local draft.');
      // Entering AI Models explicitly retains its existing selected-tag check.
      // The passive composer itself must never contact the model.
      await status.getByRole('button',{name:'Configure AI models',exact:true}).click();
      await expect(page.getByText('Ollama is reachable and lists model tag qwen2.5:1.5b. No inference was run; on-device execution was not verified.',{exact:true})).toBeVisible();
      expect(requests).toEqual(['GET '+fixture.bound+'/api/tags']);
      await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
      await expect(composer).toHaveValue('Do not send this local draft.');
      expect(requests).toEqual(['GET '+fixture.bound+'/api/tags']);
    }
  });
}
