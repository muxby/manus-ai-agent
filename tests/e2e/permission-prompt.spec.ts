import { expect, test } from '@playwright/test';

test('the workspace prompts for a tool and honors Deny and Allow once', async ({ page }) => {
  const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*', (route) => {
    const requestOrigin = new URL(route.request().url()).origin;
    return requestOrigin === new URL(appUrl).origin ? route.continue() : route.abort();
  });
  await page.addInitScript(() => {
    localStorage.setItem('ai-agent-settings', JSON.stringify({
      state: { onboarding_complete: true },
      version: 0,
    }));
  });
  await page.goto(appUrl);
  await expect(page.getByText('Manus Command Deck')).toBeVisible();

  const moduleUrl = '/src/agent-core/security/permissions.ts';
  // The workspace shell can paint before the overlay effect subscribes.
  // Trigger the test-only request only once the real handler is ready.
  await expect.poll(async () => {
    try {
      return await page.evaluate(async (url) => {
        const { permissionManager } = await import(url);
        return permissionManager.listenerCount('request');
      }, moduleUrl);
    } catch {
      // The dev server may reload once during dependency optimization.
      return 0;
    }
  }).toBeGreaterThan(0);

  const requestPermission = (cancel: boolean = false) => page.evaluate(async ({ moduleUrl, cancel }) => {
    const { permissionManager } = await import(moduleUrl);
    document.body.dataset.testPermissionResult = 'pending';
    // Ask for consent only. No tool, provider, or native command runs.
    const controller = new AbortController();
    if (cancel) document.body.addEventListener('cancel-test-permission', () => controller.abort(), { once: true });
    void permissionManager.checkPermission('ExampleTool', 'test:example', 'Read a sample note', controller.signal)
      .then((granted: boolean) => { document.body.dataset.testPermissionResult = String(granted); });
  }, { moduleUrl, cancel });

  const prompt = page.getByRole('heading', { name: 'Permission Required', exact: true });
  await requestPermission();
  await expect(prompt).toBeVisible();
  await expect(page.getByText('Read a sample note')).toBeVisible();
  await page.getByRole('button', { name: /^Deny/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-test-permission-result', 'false');
  await expect(prompt).toBeHidden();

  await requestPermission();
  await expect(prompt).toBeVisible();
  await page.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-test-permission-result', 'true');
  await expect(prompt).toBeHidden();

  await requestPermission();
  await expect(prompt).toBeVisible();
  await page.getByRole('button', { name: /^Deny/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-test-permission-result', 'false');

  await requestPermission(true);
  await expect(prompt).toBeVisible();
  await page.evaluate(() => document.body.dispatchEvent(new Event('cancel-test-permission')));
  await expect(page.locator('body')).toHaveAttribute('data-test-permission-result', 'false');
  await expect(prompt).toBeHidden();
});

test('native permission modal traps keyboard focus, denies on Escape, and restores the original draft',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000',origin=new URL(url).origin;
  const unexpected:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url()).origin;
    if(target===origin && ['GET','HEAD'].includes(request.method())) return route.continue();
    unexpected.push(target); return route.abort();
  });
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3']}})));
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Unsubmitted synthetic draft.');
  await composer.focus();
  const moduleUrl='/src/agent-core/security/permissions.ts';
  await expect.poll(async()=>page.evaluate(async moduleUrl=>{
    const {permissionManager}=await import(moduleUrl);
    return permissionManager.listenerCount('request');
  },moduleUrl)).toBeGreaterThan(0);
  await page.evaluate(async moduleUrl=>{
    const {permissionManager}=await import(moduleUrl);
    document.body.dataset.first='pending';document.body.dataset.second='pending';
    void permissionManager.checkPermission('FirstFixture','test:keyboard-one','Check first synthetic action',
      undefined,true,{kind:'utility',content:JSON.stringify({text:'synthetic '+ 'preview '.repeat(120)})})
      .then((granted:boolean)=>{document.body.dataset.first=String(granted);});
    void permissionManager.checkPermission('SecondFixture','test:keyboard-two','Check second synthetic action',undefined,true)
      .then((granted:boolean)=>{document.body.dataset.second=String(granted);});
  },moduleUrl);
  const body=page.locator('body'),dialog=page.getByRole('dialog',{name:'Permission Required'});
  const heading=dialog.getByRole('heading',{name:'Permission Required'});
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(node=>node instanceof HTMLDialogElement && node.open && node.matches(':modal'))).toBe(true);
  await expect(heading).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body).toHaveAttribute('data-first','pending');
  // Underlying focus and shortcuts cannot jump away from the true modal.
  await page.evaluate(()=>document.querySelector<HTMLElement>('[aria-label="Application settings"]')?.focus());
  await expect(heading).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.getByPlaceholder('What do you want to do?')).toHaveCount(0);
  await page.keyboard.press('Tab');
  const preview=dialog.getByLabel('Exact utility input');
  await expect(preview).toBeFocused();
  await page.keyboard.press('Tab');
  const allow=dialog.getByRole('button',{name:/^Allow once/}),deny=dialog.getByRole('button',{name:/^Deny/});
  await expect(allow).toBeFocused();
  await page.keyboard.press('Tab');await expect(deny).toBeFocused();
  await page.keyboard.press('Tab');await expect(preview).toBeFocused();
  await page.keyboard.press('Shift+Tab');await expect(deny).toBeFocused();
  await expect(body).toHaveAttribute('data-first','pending');
  await page.keyboard.press('Escape');
  await expect(body).toHaveAttribute('data-first','false');
  await expect(dialog.getByText('Check second synthetic action',{exact:true})).toBeVisible();
  await expect(heading).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body).toHaveAttribute('data-second','pending');
  await page.keyboard.press('Tab');await expect(allow).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body).toHaveAttribute('data-second','true');
  await expect(dialog).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('Unsubmitted synthetic draft.');
  expect(unexpected).toEqual([]);
});

test('a host unable to open the native permission modal never grants the request',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000',origin=new URL(url).origin;
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[]}})));
  await page.goto(url);
  await expect(page.getByPlaceholder('Describe your next objective...')).toBeVisible();
  const moduleUrl='/src/agent-core/security/permissions.ts';
  await expect.poll(()=>page.evaluate(async moduleUrl=>{
    const {permissionManager}=await import(moduleUrl);return permissionManager.listenerCount('request');
  },moduleUrl)).toBeGreaterThan(0);
  await page.evaluate(async moduleUrl=>{
    const {permissionManager}=await import(moduleUrl);
    const original=HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal=function(){throw new DOMException('Synthetic dialog failure','InvalidStateError');};
    document.body.dataset.failClosed='pending';
    void permissionManager.checkPermission('HostFixture','test:dialog-unavailable','Synthetic unavailable host',undefined,true)
      .then((granted:boolean)=>{document.body.dataset.failClosed=String(granted);})
      .finally(()=>{HTMLDialogElement.prototype.showModal=original;});
  },moduleUrl);
  await expect(page.locator('body')).toHaveAttribute('data-fail-closed','false');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog).toHaveCount(0);
  // A host closing a visible modal without an explicit action must also deny.
  await page.evaluate(async moduleUrl=>{
    const {permissionManager}=await import(moduleUrl);
    document.body.dataset.closed='pending';
    void permissionManager.checkPermission('CloseFixture','test:unexpected-close','Synthetic native close',undefined,true)
      .then((granted:boolean)=>{document.body.dataset.closed=String(granted);});
  },moduleUrl);
  await expect(dialog).toBeVisible();
  await dialog.evaluate((node:HTMLDialogElement)=>node.close());
  await expect(page.locator('body')).toHaveAttribute('data-closed','false');
  await expect(dialog).toHaveCount(0);
});

test('file consent exposes the entire actual read-only preview value, including line endings, without granting or editing',async({page})=>{
  const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(url).origin;
  const unexpected:string[]=[];
  await page.route('**/*',route=>{const request=route.request();if(new URL(request.url()).origin===origin&&['GET','HEAD'].includes(request.method()))return route.continue();unexpected.push(request.method());return route.abort();});
  const owner='synthetic-file-preview-owner';
  await page.addInitScript(owner=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3']}}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{currentSessionId:owner,
      sessions:[{id:owner,title:'Synthetic file preview',status:'idle',timestamp:1}]}}));
  },owner);
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');await composer.fill('Unsubmitted synthetic composer draft.');await composer.focus();
  const moduleUrl='/src/agent-core/security/permissions.ts';
  await expect.poll(()=>page.evaluate(async moduleUrl=>(await import(moduleUrl)).permissionManager.listenerCount('request'),moduleUrl)).toBeGreaterThan(0);
  const target='C:\\synthetic-output\\fixture.txt';
  const longLf=Array.from({length:24},(_,i)=>`line ${i+1} \t synthetic 🌱`).join('\n')+' \n';
  const cases=[
    {content:longLf,formatted:longLf,notice:'Read-only exact text.',approve:false},
    {content:'a\r\nb\rc\n\t"\\end\n',formatted:JSON.stringify('a\r\nb\rc\n\t"\\end\n'),notice:'Read-only JSON string notation preserves the exact carriage return and line feed positions.',approve:true},
    {content:'',formatted:'',notice:'Empty text file (0 bytes).',approve:false},
  ];
  const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const body=page.locator('body');
  for(const fixture of cases){
    await page.evaluate(async ({moduleUrl,owner,target,content})=>{
      const {permissionManager}=await import(moduleUrl);
      document.body.dataset.filePreviewDecision='pending';
      // Actual permission handler, synthetic request only. No registry tool,
      // native dialog, provider, output folder or file creation is invoked.
      void permissionManager.checkPermission('Workspace.createText','workspace:new-text','Create one new synthetic text file without replacing any existing file',new AbortController().signal,true,{owner,target,content,followup:'Allow once opens a desktop confirmation. The file is created only after you confirm there too.'})
        .then((granted:boolean)=>{document.body.dataset.filePreviewDecision=String(granted);});
    },{moduleUrl,owner,target,content:fixture.content});
    const heading=dialog.getByRole('heading',{name:'Permission Required',exact:true});
    await expect(heading).toBeFocused();
    expect(await dialog.evaluate(node=>node instanceof HTMLDialogElement&&node.open&&node.matches(':modal'))).toBe(true);
    await expect(dialog.getByText(target,{exact:true})).toBeVisible();
    await expect(dialog.getByText('Workspace.createText',{exact:true})).toBeVisible();
    await expect(dialog.getByText('Full text preview',{exact:true})).toBeVisible();
    await expect(dialog.getByText(fixture.notice,{exact:false})).toBeVisible();
    await expect(dialog.getByText('Allow once opens a desktop confirmation. The file is created only after you confirm there too.',{exact:true})).toBeVisible();
    const preview=dialog.getByRole('textbox',{name:'Exact file text preview',exact:true});
    await expect(preview).toHaveCount(1);await expect(preview).toBeVisible();
    await expect(preview).toBeEnabled();await expect(preview).toHaveJSProperty('readOnly',true);await expect(preview).toHaveValue(fixture.formatted);
    await expect(dialog.locator('pre[aria-label="Exact file text preview"]')).toHaveCount(0);
    await expect(dialog.getByRole('button',{name:/^Allow always|^Allow this session/})).toHaveCount(0);
    if(fixture.content===longLf){
      expect(await preview.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
      expect((await preview.inputValue()).endsWith(' \n')).toBe(true);
    }else if(fixture.content){expect(JSON.parse(await preview.inputValue())).toBe(fixture.content);}
    await page.keyboard.press('Enter');await expect(body).toHaveAttribute('data-file-preview-decision','pending');
    await page.keyboard.press('Tab');await expect(preview).toBeFocused();
    await page.keyboard.type('not an edit');await page.keyboard.press('Enter');
    await expect(preview).toHaveValue(fixture.formatted);await expect(body).toHaveAttribute('data-file-preview-decision','pending');
    const allow=dialog.getByRole('button',{name:/^Allow once/}),deny=dialog.getByRole('button',{name:/^Deny/});
    await page.keyboard.press('Tab');await expect(allow).toBeFocused();
    await page.keyboard.press('Tab');await expect(deny).toBeFocused();
    if(fixture.approve)await allow.click();else await deny.click();
    await expect(body).toHaveAttribute('data-file-preview-decision',String(fixture.approve));
    await expect(dialog).toHaveCount(0);await expect(preview).toHaveCount(0);
    await expect(composer).toBeFocused();await expect(composer).toHaveValue('Unsubmitted synthetic composer draft.');
  }
  expect(unexpected).toEqual([]);
});
