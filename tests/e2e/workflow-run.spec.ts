import { expect, test } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

test('a manual local workflow counts real words only after its scoped approval', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST') posts.push(request.url());
  });
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();

  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const prompt = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  await expect(run).toBeDisabled();

  // A remembered general System permission in the assistant is not consent to
  // execute a workflow. Only setup touches the module; all runs use visible UI.
  await page.evaluate(async () => {
    const moduleUrl = '/src/agent-core/security/permissions.ts';
    const { permissionManager } = await import(moduleUrl);
    permissionManager.addPermission({
      id: 'test-remembered-system-permission', tool_category: 'system:access',
      granted: true, granted_at: Date.now(), scope: 'always',
    });
  });

  await input.fill('These five words sound right');
  await run.click();
  await expect(prompt).toBeVisible();
  await expect(prompt.getByText(/count words in this workflow’s text locally/i)).toBeVisible();
  await expect(page.getByText('Word count: 5')).toHaveCount(0);
  await expect(prompt.getByRole('button', { name: /^Allow always/ })).toHaveCount(0);
  await expect(prompt.getByRole('button', { name: /^Allow this session/ })).toHaveCount(0);
  await prompt.getByRole('button', { name: /^Deny/ }).click();
  await expect(prompt).toBeHidden();
  await expect(page.getByText('Permission denied. Nothing was run.')).toBeVisible();

  await run.click();
  await expect(prompt).toBeVisible();
  // Check the real background controls via DOM while the consent modal owns focus.
  const stop = page.locator('button').filter({ hasText: /^\s*Stop Run\s*$/ });
  await expect(stop).toBeVisible();
  await expect(page.locator('button').filter({ hasText: /^\s*Run Now\s*$/ })).toBeDisabled();
  await expect(page.locator('#workflow-run-text')).toBeDisabled();
  for (const title of [/^\s*Close\s*$/, /^\s*Save\s*$/, /^\s*Transfer diagram\s*$/]) {
    await expect(page.locator('button').filter({ hasText: title })).toBeDisabled();
  }
  await prompt.getByRole('button', { name: /^Stop workflow/ }).click();
  await expect(prompt).toBeHidden();
  await expect(page.getByText('Workflow cancelled. No final result was returned.')).toBeVisible();
  await expect(stop).toHaveCount(0);
  await expect(run).toBeEnabled();
  await expect(input).toHaveValue('These five words sound right');
  await expect(page.getByText('Word count: 5')).toHaveCount(0);

  await run.click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.getByText('Word count: 5')).toBeVisible();
  await expect(prompt).toBeHidden();

  // A changed diagram hides the old result; undo restores the diagram only.
  await page.getByRole('complementary', { name: 'Step Library' }).getByText('Parallel Form', { exact: true })
    .dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 220, y: 100 } });
  await expect(page.getByText(/Remove unsupported steps/)).toBeVisible();
  await expect(page.getByText('Word count: 5')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(run).toBeEnabled();
  await expect(page.getByText('Word count: 5')).toHaveCount(0);

  await input.fill('three\nword\tlines');
  await expect(page.getByText('Word count: 5')).toHaveCount(0);
  await run.click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.getByText('Word count: 3')).toBeVisible();
  await expect(prompt).toBeHidden();
  expect(posts).toEqual([]);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(input).toHaveValue('');
  await expect(page.getByText('Word count: 3')).toHaveCount(0);
});

test('oversized explicit workflow paste preserves the existing input and requires resolution before running', async ({ page }) => {
  const blocked: string[] = [];
  const appOrigin = new URL(url).origin;
  await page.route('**/*', route => {
    const request=route.request(), target=new URL(request.url());
    if (target.origin===appOrigin && ['GET','HEAD'].includes(request.method()) && !/^\/api(?:\/|$)/.test(target.pathname)) return route.continue();
    blocked.push(request.method()+' '+target.origin);return route.abort();
  });
  await page.goto(url);
  await page.getByRole('button',{name:/skip setup/i}).click();
  const open=()=>page.getByRole('button',{name:'Workflows',exact:true}).click();
  await open();
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const notice=page.locator('#workflow-paste-notice');
  const keep=page.getByRole('button',{name:'Keep existing text',exact:true});
  const before=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'));
  const original='keep these words';
  await input.fill(original);
  await run.click();
  await expect(approval).toBeVisible();
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText('Word count: 3',{exact:true})).toBeVisible();
  await expect(approval).toHaveCount(0);

  // A synthetic DOM ClipboardEvent exercises the actual textarea handler
  // without accessing the OS clipboard or claiming default browser insertion.
  const paste=async(text:string,start:number,end:number)=>input.evaluate((element,{text,start,end})=>{
    const textarea=element as HTMLTextAreaElement;
    textarea.setSelectionRange(start,end);
    const data=new DataTransfer();data.setData('text/plain',text);
    const event=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data});
    const allowed=textarea.dispatchEvent(event);
    return {allowed,prevented:event.defaultPrevented,value:textarea.value};
  },{text,start,end});
  const available=8192-(original.length-4);
  expect(await paste('x'.repeat(available+1),0,4)).toEqual({allowed:false,prevented:true,value:original});
  await expect(input).toHaveValue(original);
  await expect(notice).toContainText('Paste exceeds 8,192 characters. Nothing was inserted.');
  await expect(input).toHaveAttribute('aria-describedby','workflow-paste-notice');
  await expect(page.getByText('Resolve the refused paste before running.',{exact:true})).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(approval).toHaveCount(0);
  await expect(page.getByText('Word count: 3',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe(before);

  // This fits the normalized textarea capacity exactly when replacing four
  // code units. The synthetic allowed event inserts nothing; it must not
  // silently acknowledge the earlier refusal absent an actual valid edit.
  expect(await paste('x'.repeat(available-1)+'\r\n',0,4)).toEqual({allowed:true,prevented:false,value:original});
  await expect(notice).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(input).toHaveValue(original);
  await keep.press('Enter');
  await expect(notice).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(run).toBeEnabled();
  await run.click();
  await expect(approval).toBeVisible();
  await expect(page.getByText('Word count: 3',{exact:true})).toHaveCount(0);
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText('Word count: 3',{exact:true})).toBeVisible();
  await expect(approval).toHaveCount(0);

  expect(await paste('x'.repeat(8193),0,original.length)).toEqual({allowed:false,prevented:true,value:original});
  await expect(run).toBeDisabled();
  await input.fill('two words');
  await expect(notice).toHaveCount(0);
  await expect(run).toBeEnabled();
  await expect(page.getByText('Word count: 3',{exact:true})).toHaveCount(0);
  await expect(approval).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe(before);

  // Saving only the diagram is not an input acknowledgment or reset.
  expect(await paste('x'.repeat(8193),0,9)).toEqual({allowed:false,prevented:true,value:'two words'});
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(notice).toBeVisible();
  await expect(run).toBeDisabled();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'));
  expect(saved).not.toBeNull();
  expect(saved).not.toContain('two words');
  expect(saved).not.toContain('keep these words');
  // Saving the diagram leaves the refused paste's existing run input
  // intact. Closing now requires explicit confirmation before that input
  // and its unresolved paste notice are retired.
  const expectedClose='Discard this workflow’s temporary run input and results? Run text is not saved.';
  const observedClose:{type:string;message:string}[]=[];
  page.once('dialog',async dialog=>{
    const observed={type:dialog.type(),message:dialog.message()};
    observedClose.push(observed);
    if(observed.type==='confirm'&&observed.message===expectedClose)await dialog.accept();
    else await dialog.dismiss();
  });
  await page.getByRole('button',{name:'Close',exact:true}).click();
  expect(observedClose).toEqual([{type:'confirm',message:expectedClose}]);
  await open();
  await expect(input).toHaveValue('');
  await expect(notice).toHaveCount(0);
  await expect(run).toBeDisabled();
  await expect(approval).toHaveCount(0);
  expect(blocked).toEqual([]);
});

test('an unsupported step is visible but prevents execution before permission is requested', async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await page.getByLabel('Input text', { exact: true }).fill('test input');
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  await expect(run).toBeEnabled();
  await page.getByText('Parallel Form', { exact: true }).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 220, y: 100 } });
  await expect(page.getByText(/Remove unsupported steps/)).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(page.getByRole('dialog', { name: 'Permission Required', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(run).toBeEnabled();
});

test('a saved local text chain runs in order, stops on a denied step, and needs fresh consent to rerun', async ({ page }) => {
  const external: string[] = [];
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    if (origin === new URL(url).origin) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('manus-workflow-draft') !== null) return;
    // Open a previously saved diagram, not a simulated runner or result.
    localStorage.setItem('manus-workflow-draft', JSON.stringify({
      version: 1,
      nodes: [
        { id: 'c', type: 'CreateSlug', data: { label: 'Create slug' }, position: { x: 250, y: 260 } },
        { id: 'a', type: 'UserMessage', data: { label: 'Text input' }, position: { x: 250, y: 50 } },
        { id: 'b', type: 'NormalizeWhitespace', data: { label: 'Normalize whitespace' }, position: { x: 250, y: 155 } },
      ],
      edges: [{ id: 'e2', source: 'b', target: 'c' }, { id: 'e1', source: 'a', target: 'b' }],
    }));
  });
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const canvas = page.getByTestId('rf__wrapper');
  for (const name of ['Text input', 'Normalize whitespace', 'Create slug']) {
    await expect(canvas.locator('.react-flow__node').getByText(name, { exact: true })).toBeVisible();
  }
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const prompt = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  const output = page.getByLabel('Final text', { exact: true });
  const approve = () => prompt.getByRole('button', { name: /^Allow once/ }).click();
  const checkStep = async (index: number, label: string, tool: string) => {
    await expect(page.getByText(`Step ${index} of 2: ${label}. Waiting for approval or a result.`)).toBeVisible();
    await expect(prompt.getByText(tool, { exact: true })).toBeVisible();
    await expect(prompt.getByRole('button', { name: /^Allow always/ })).toHaveCount(0);
    await expect(output).toHaveCount(0);
  };
  await input.fill(' \t Field notes   for\n Tuesday! ');
  await run.click();
  await checkStep(1, 'Normalize whitespace', 'Workflow.normalizeWhitespace');
  await approve();
  await checkStep(2, 'Create slug', 'Utility.slugify');
  await prompt.getByRole('button', { name: /^Deny/ }).click();
  await expect(page.getByText(/Step 2 \(Create slug\) was denied/)).toBeVisible();
  await expect(output).toHaveCount(0);

  await run.click();
  await checkStep(1, 'Normalize whitespace', 'Workflow.normalizeWhitespace');
  await approve();
  await checkStep(2, 'Create slug', 'Utility.slugify');
  await approve();
  await expect(output).toBeVisible();
  await expect(output).toHaveValue('field-notes-for-tuesday');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = await page.evaluate(() => localStorage.getItem('manus-workflow-draft'));
  expect(saved).not.toContain('field-notes-for-tuesday');
  expect(saved).not.toContain('Field notes');
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(canvas.locator('.react-flow__node').getByText('Create slug', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(output).toHaveCount(0);
  expect(posts).toEqual([]);
  expect(external).toEqual([]);
});

test('a saved local fork keeps separate parent values and never publishes partial leaves', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem('manus-workflow-draft') !== null) return;
    const nodes = ['UserMessage', 'NormalizeWhitespace', 'CreateSlug', 'ToolCall', 'ToolCall']
      .map((type, index) => ({ id: String(index), type, data: { label: type }, position: { x: 100 + 125 * (index % 2), y: 70 + 100 * index } }));
    const edges = [['0','1'], ['1','2'], ['1','3'], ['2','4']].map(([source,target]) => ({id:source+target,source,target}));
    localStorage.setItem('manus-workflow-draft', JSON.stringify({ version: 1, nodes, edges }));
  });
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const prompt = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  const results = page.getByLabel('Final branch results', { exact: true });
  await input.fill('Field notes  Tuesday');
  const labels = ['Normalize whitespace', 'Create slug', 'Word count', 'Word count'];
  const tools = ['Workflow.normalizeWhitespace','Utility.slugify','Utility.wordCount','Utility.wordCount'];
  for (const denial of [true, false]) {
    await run.click();
    for (let i=0; i<labels.length; i++) {
      await expect(page.getByText('Step ' + (i+1) + ' of 4: ' + labels[i] + '. Waiting for approval or a result.')).toBeVisible();
      await expect(prompt.getByText(tools[i], { exact: true })).toBeVisible();
      await expect(prompt.getByRole('button', { name: /^Allow always/ })).toHaveCount(0);
      await expect(results).toHaveCount(0);
      await prompt.getByRole('button', { name: denial && i === 3 ? /^Deny/ : /^Allow once/ }).click();
    }
    if (denial) {
      await expect(page.getByText(/Step 4 \(Word count\) was denied/)).toBeVisible();
      await expect(results).toHaveCount(0);
    } else {
      await expect(results.locator('section').nth(0)).toHaveText(/Step 3: Word count.*Word count: 3/);
      await expect(results.locator('section').nth(1)).toHaveText(/Step 4: Word count.*Word count: 1/);
    }
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).not.toContain('Field notes');
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(input).toHaveValue('');
  await expect(results).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('an explicit Join text restores named input ports and requires approval after both branches', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem('manus-workflow-draft') !== null) return;
    localStorage.setItem('manus-workflow-draft', JSON.stringify({
      version: 1,
      nodes: [
        { id: '0', type: 'UserMessage', data: { label: 'Text input' }, position: { x: 220, y: 30 } },
        { id: '1', type: 'JoinText', data: { label: 'Join text' }, position: { x: 220, y: 300 } },
        { id: '2', type: 'CreateSlug', data: { label: 'Create slug' }, position: { x: 400, y: 160 } },
        { id: '3', type: 'NormalizeWhitespace', data: { label: 'Normalize whitespace' }, position: { x: 40, y: 160 } },
      ],
      edges: [
        { id: 'second', source: '2', target: '1', targetHandle: 'second' },
        { id: 'first', source: '3', target: '1', targetHandle: 'first' },
        { id: 'slug', source: '0', target: '2' },
        { id: 'normalize', source: '0', target: '3' },
      ],
    }));
  });
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const node = page.getByTestId('rf__wrapper').locator('.react-flow__node').filter({ hasText: 'Join text' });
  for (const label of ['First','Second','One line break']) await expect(node.getByText(label, {exact:true})).toBeVisible();
  await expect(node.locator('.target[data-handleid="first"]')).toHaveCount(1);
  await expect(node.locator('.target[data-handleid="second"]')).toHaveCount(1);
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const prompt = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  const output = page.getByLabel('Final text', { exact: true });
  await input.fill('  Field notes    Tuesday  ');
  const labels = ['Create slug','Normalize whitespace','Join text'];
  const tools = ['Utility.slugify','Workflow.normalizeWhitespace','Workflow.joinText'];
  for (const deny of [true,false]) {
    await run.click();
    for (let i=0;i<labels.length;i++) {
      await expect(page.getByText('Step ' + (i+1) + ' of 3: ' + labels[i] + '. Waiting for approval or a result.')).toBeVisible();
      await expect(prompt.getByText(tools[i], { exact: true })).toBeVisible();
      await expect(prompt.getByRole('button', { name: /^Allow always/ })).toHaveCount(0);
      await expect(output).toHaveCount(0);
      if (i===2) await expect(prompt.getByText(/join the First and Second text inputs in that order/i)).toBeVisible();
      await prompt.getByRole('button', { name: deny && i===2 ? /^Deny/ : /^Allow once/ }).click();
    }
    if (deny) {
      await expect(page.getByText(/Step 3 \(Join text\) was denied/)).toBeVisible();
      await expect(output).toHaveCount(0);
    } else {
      await expect(output).toBeVisible();
      await expect(output).toHaveValue('Field notes Tuesday\nfield-notes-tuesday');
    }
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = await page.evaluate(() => localStorage.getItem('manus-workflow-draft'));
  expect(saved).toContain('"targetHandle":"first"');
  expect(saved).toContain('"targetHandle":"second"');
  expect(saved).not.toContain('Field notes Tuesday');
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(node.locator('.target[data-handleid="first"]')).toHaveCount(1);
  await expect(node.locator('.target[data-handleid="second"]')).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(output).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('clean up a local line list with ordered approval, deny and fresh rerun', async ({ page }) => {
  const posts: string[] = [];
  const external: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
    external.push(route.request().url()); return route.abort();
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('manus-workflow-draft') !== null) return;
    localStorage.setItem('manus-workflow-draft', JSON.stringify({
      version:1,
      nodes:[
        {id:'input',type:'UserMessage',position:{x:250,y:50},data:{label:'Text input'}},
        {id:'trim',type:'TrimNonblankLines',position:{x:250,y:150},data:{label:'Trim nonblank lines'}},
        {id:'dedup',type:'DeduplicateLines',position:{x:250,y:250},data:{label:'Remove duplicate lines'}},
      ],
      edges:[{id:'a',source:'input',target:'trim'},{id:'b',source:'trim',target:'dedup'}],
    }));
  });
  await page.goto(url);
  await page.getByRole('button', {name:/skip setup/i}).click();
  await page.getByRole('button', {name:'Workflows',exact:true}).click();
  const library = page.getByRole('complementary', {name:'Step Library'});
  const nodes = page.locator('.react-flow__node');
  for (const label of ['Trim nonblank lines','Remove duplicate lines']) {
    await expect(library.getByText(label,{exact:true})).toBeVisible();
    await expect(nodes.getByText(label,{exact:true})).toHaveCount(1);
  }
  const input = page.getByLabel('Input text',{exact:true});
  const run = page.getByRole('button',{name:'Run Now',exact:true});
  const prompt = page.getByRole('dialog',{name:'Permission Required',exact:true});
  const output = page.getByLabel('Final text',{exact:true});
  await expect(run).toBeDisabled();
  const fixture = ' Alpha \n \nAlpha\n alpha\nنقطة\n نقطة \n 🙂 ';
  await input.fill(fixture);
  for (const deny of [true,false]) {
    await run.click();
    await expect(prompt.getByText('Workflow.trimNonblankLines',{exact:true})).toBeVisible();
    await expect(prompt.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
    await expect(output).toHaveCount(0);
    await prompt.getByRole('button',{name:/^Allow once/}).click();
    await expect(prompt.getByText('Workflow.deduplicateLines',{exact:true})).toBeVisible();
    await expect(prompt.getByRole('button',{name:/^Allow this session/})).toHaveCount(0);
    await expect(output).toHaveCount(0);
    await prompt.getByRole('button',{name:deny?/^Deny/:/^Allow once/}).click();
    if(deny) {
      await expect(page.getByText(/Step 2 \(Remove duplicate lines\) was denied/)).toBeVisible();
      await expect(output).toHaveCount(0);
    } else {
      await expect(output).toBeVisible();
      await expect(output).toHaveValue('Alpha\nalpha\nنقطة\n🙂');
    }
  }
  await page.getByRole('button',{name:'Save',exact:true}).click();
  const saved = await page.evaluate(()=>localStorage.getItem('manus-workflow-draft')!);
  expect(saved).toContain('TrimNonblankLines');
  expect(saved).toContain('DeduplicateLines');
  expect(saved).not.toContain('نقطة');
  await page.reload();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(nodes.getByText('Remove duplicate lines',{exact:true})).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(output).toHaveCount(0);
  await expect(run).toBeDisabled();
  expect(posts).toEqual([]);
  expect(external).toEqual([]);
});


test('configure a literal line filter, deny and rerun, persist only its diagram configuration', async ({ page }) => {
  const posts: string[]=[];
  page.on('request',req=>{if(req.method()==='POST')posts.push(req.url())});
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.addInitScript(()=>{
    if(localStorage.getItem('manus-workflow-draft')!==null)return;
    localStorage.setItem('manus-workflow-draft',JSON.stringify({version:1,nodes:[
      {id:'input',type:'UserMessage',position:{x:100,y:50},data:{label:'Text input'}},
      {id:'filter',type:'FilterLines',position:{x:100,y:150},data:{label:'Keep matching lines',filterLiteral:''}},
    ],edges:[{id:'match',source:'input',target:'filter'}]}));
  });
  await page.goto(url);
  await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'Step Library'}).getByRole('button',{name:'Add Keep matching lines',exact:true})).toBeVisible();
  const nodes=page.locator('.react-flow__node');
  await expect(nodes.getByText('Keep matching lines',{exact:true})).toHaveCount(1);
  const literal=page.getByRole('textbox',{name:'Matching literal 1',exact:true});
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const output=page.getByLabel('Final text',{exact:true});
  const permission=page.getByRole('dialog',{name:'Permission Required',exact:true});
  await input.fill('private-run-canary [x].*  \n[x] not literal\n[x].* two\n[X].*');
  await expect(run).toBeDisabled();
  await expect(page.getByText(/Configure each Keep matching lines/)).toBeVisible();
  await literal.fill('[x].*');
  await expect(run).toBeEnabled();
  for(const deny of [true,false]){
    await run.click();
    await expect(permission.getByText('Workflow.filterLines',{exact:true})).toBeVisible();
    await expect(permission.getByText(/Matching literal: "\[x\]\.\*"\./)).toBeVisible();
    await expect(permission).not.toContainText('private-run-canary');
    await expect(permission.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
    await expect(output).toHaveCount(0);
    await permission.getByRole('button',{name:deny?/^Deny/:/^Allow once/}).click();
    if(deny){
      await expect(page.getByText('Permission denied. Nothing was run.')).toBeVisible();
      await expect(output).toHaveCount(0);
    }else{
      await expect(output).toBeVisible();
      await expect(output).toHaveValue('private-run-canary [x].*  \n[x].* two');
    }
  }
  await literal.fill('not a match');
  await expect(output).toHaveCount(0);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(literal).toHaveValue('[x].*');
  await expect(output).toHaveCount(0);
  await page.getByRole('button',{name:'Save',exact:true}).click();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft')!);
  expect(saved).toContain('"filterLiteral":"[x].*"');
  expect(saved).not.toContain('private-run-canary');
  await page.getByRole('button',{name:'Transfer diagram',exact:true}).click();
  const transfer=page.getByRole('dialog',{name:'Transfer diagram',exact:true});
  const exported=await transfer.getByLabel('Diagram JSON').inputValue();
  expect(exported).toContain('"filterLiteral": "[x].*"');
  expect(exported).not.toContain('private-run-canary');
  await transfer.getByRole('button',{name:'Close',exact:true}).click();
  await page.reload();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(literal).toHaveValue('[x].*');
  await expect(input).toHaveValue('');
  await expect(output).toHaveCount(0);
  await expect(run).toBeDisabled();
  expect(posts).toEqual([]);
});


test('pointer connections share the named condition port rules without editing on refusal', async ({ page }) => {
  const blocked: string[] = [];
  await page.route('**/*', route => {
    const request = route.request();
    if (new URL(request.url()).origin === new URL(url).origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
    blocked.push(`${request.method()} ${new URL(request.url()).origin}`);
    return route.abort();
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => {
    if (localStorage.getItem('manus-workflow-draft') !== null) return;
    localStorage.setItem('manus-workflow-draft', JSON.stringify({ version: 1, nodes: [
      { id: 'input', type: 'UserMessage', position: { x: 230, y: 50 }, data: { label: 'Text input' } },
      { id: 'if', type: 'Condition', position: { x: 230, y: 180 }, data: { label: 'If text contains', conditionLiteral: 'urgent' } },
      { id: 'matched', type: 'NormalizeWhitespace', position: { x: 25, y: 370 }, data: { label: 'Normalize whitespace' } },
      { id: 'other', type: 'CreateSlug', position: { x: 320, y: 370 }, data: { label: 'Create slug' } },
    ], edges: [
      { id: 'to-condition', source: 'input', target: 'if' },
      { id: 'match-edge', source: 'if', sourceHandle: 'match', target: 'matched' },
    ] }));
  });
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  const edges = page.locator('.react-flow__edge');
  const approval = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  const status = page.getByRole('status').filter({ hasText: /Saved on this device|condition output already|Unsaved changes/ });
  const storedBefore = await page.evaluate(() => localStorage.getItem('manus-workflow-draft'));
  expect(storedBefore).not.toBeNull();
  await input.fill('urgent pointer fixture');
  await expect(edges).toHaveCount(2);
  await expect(status).toHaveText('Saved on this device');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await expect(run).toBeDisabled();

  // Exercise XYFlow's real mouse-down/move/up path, not its callback or a
  // direct reducer dispatch. The occupied Match port and free Otherwise port
  // both point at the same currently unconnected target.
  const target = page.locator('.react-flow__node[data-id="other"] .react-flow__handle.target');
  const dragFrom = async (port: 'match' | 'otherwise') => {
    const source = page.locator(`.react-flow__node[data-id="if"] .react-flow__handle.source[data-handleid="${port}"]`);
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    // A bounding box under the manual-workflow panel is not a reachable
    // handle. XYFlow can snap to a nearby handle even when the pointer hits
    // something else, so require both exact DOM hits at stable centers.
    const stableHandleCenters = () => page.evaluate(async output => {
      const from = document.querySelector(`.react-flow__node[data-id="if"] .react-flow__handle.source[data-handleid="${output}"]`);
      const to = document.querySelector('.react-flow__node[data-id="other"] .react-flow__handle.target');
      if (!from || !to) return null;
      const center = (element: Element) => {
        const rect = element.getBoundingClientRect();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        return { x, y, hit: document.elementFromPoint(x, y) === element };
      };
      const firstFrom = center(from), firstTo = center(to);
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const nextFrom = center(from), nextTo = center(to);
      if (!firstFrom.hit || !firstTo.hit || !nextFrom.hit || !nextTo.hit ||
          firstFrom.x !== nextFrom.x || firstFrom.y !== nextFrom.y ||
          firstTo.x !== nextTo.x || firstTo.y !== nextTo.y) return null;
      return { sx: nextFrom.x, sy: nextFrom.y, tx: nextTo.x, ty: nextTo.y };
    }, port);
    await expect.poll(stableHandleCenters).not.toBeNull();
    const points = await stableHandleCenters();
    if (!points) throw Error('Expected both exact condition and target handles under the pointer');
    const { sx, sy, tx, ty } = points;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(tx, ty, { steps: 16 });
    await page.mouse.up();
  };
  await dragFrom('match');
  await expect(status).toHaveText('That condition output already has a connection. Remove it before adding another.');
  await expect(edges).toHaveCount(2);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await expect(run).toBeDisabled();
  await expect(input).toHaveValue('urgent pointer fixture');
  await expect(approval).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBe(storedBefore);

  await dragFrom('otherwise');
  await expect(edges).toHaveCount(3);
  await expect(status).toHaveText('Unsaved changes');
  await expect(undo).toBeEnabled();
  await expect(run).toBeEnabled();
  await expect(input).toHaveValue('urgent pointer fixture');
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBe(storedBefore);
  await undo.click();
  await expect(edges).toHaveCount(2);
  await expect(run).toBeDisabled();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(edges).toHaveCount(3);
  await expect(run).toBeEnabled();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(status).toHaveText('Saved on this device');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('manus-workflow-draft')!));
  expect(saved.edges).toHaveLength(3);
  expect(saved.edges.filter((edge: { source: string }) => edge.source === 'if')).toEqual([
    expect.objectContaining({ sourceHandle: 'match', target: 'matched', targetHandle: null }),
    expect.objectContaining({ sourceHandle: 'otherwise', target: 'other', targetHandle: null }),
  ]);
  expect(JSON.stringify(saved)).not.toContain('urgent pointer fixture');
  await expect(approval).toHaveCount(0);
  expect(blocked).toEqual([]);
});

test('configure and connect exclusive condition paths, approve one branch only and save without run data', async ({ page }) => {
  const posts:string[]=[];
  page.on('request',req=>{if(req.method()==='POST')posts.push(req.url())});
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.addInitScript(()=>{
    if(localStorage.getItem('manus-workflow-draft')!==null)return;
    localStorage.setItem('manus-workflow-draft',JSON.stringify({version:1,nodes:[
      {id:'input',type:'UserMessage',position:{x:100,y:50},data:{label:'Text input'}},
      {id:'if',type:'Condition',position:{x:100,y:150},data:{label:'If text contains',conditionLiteral:''}},
      {id:'matched',type:'NormalizeWhitespace',position:{x:10,y:300},data:{label:'Normalize whitespace'}},
      {id:'other',type:'CreateSlug',position:{x:300,y:300},data:{label:'Create slug'}},
    ],edges:[{id:'to-condition',source:'input',target:'if'}]}));
  });
  await page.goto(url);
  await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'Step Library'}).getByRole('button',{name:'Add If text contains',exact:true})).toBeVisible();
  const condition=page.locator('.react-flow__node').filter({hasText:'If text contains'});
  await expect(condition.getByText('Match',{exact:true})).toHaveCount(1);
  await expect(condition.getByText('Otherwise',{exact:true})).toHaveCount(1);

  const literal=page.getByRole('textbox',{name:'Condition literal 1',exact:true});
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  await input.fill('  urgent  private-branch-canary ');
  await expect(run).toBeDisabled();
  await expect(page.getByText(/Configure If text contains/)).toBeVisible();
  await literal.fill('urgent');
  await expect(run).toBeDisabled();

  const connect=page.getByRole('button',{name:'Connect steps',exact:true});
  const dialog=page.getByRole('dialog',{name:'Connect steps',exact:true});
  const from=dialog.getByRole('combobox',{name:'From step',exact:true});
  const to=dialog.getByRole('combobox',{name:'To step',exact:true});
  const port=dialog.getByRole('combobox',{name:'Condition output',exact:true});
  const submit=dialog.getByRole('button',{name:'Add connection',exact:true});
  await connect.press('Enter');
  await from.selectOption('if');
  await expect(port).toHaveAccessibleName('Condition output');
  await to.selectOption('matched');
  await expect(submit).toBeDisabled();
  await port.selectOption('match');
  await submit.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(run).toBeDisabled();
  await connect.press('Enter');
  await from.selectOption('if');
  await to.selectOption('other');
  await port.selectOption('match');
  await expect(dialog.getByText(/condition output already has a connection/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await port.selectOption('otherwise');
  await expect(submit).toBeEnabled();
  await submit.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await expect(run).toBeEnabled();

  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const output=page.getByLabel('Final text',{exact:true});
  const path=page.getByLabel('Condition path',{exact:true});
  await run.click();
  await expect(approval.getByText('Workflow.containsLiteral',{exact:true})).toBeVisible();
  await expect(approval.getByText(/Matching literal: "urgent"\./)).toBeVisible();
  await expect(approval).not.toContainText('private-branch-canary');
  await approval.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText('Permission denied. Nothing was run.')).toBeVisible();
  await expect(output).toHaveCount(0);
  await expect(path).toHaveCount(0);

  for(const matched of [true,false]){
    if(!matched)await input.fill('  URGENT  note ');
    await run.click();
    await expect(approval.getByText('Workflow.containsLiteral',{exact:true})).toBeVisible();
    await expect(output).toHaveCount(0);
    await approval.getByRole('button',{name:/^Allow once/}).click();
    await expect(approval.getByText(matched?'Workflow.normalizeWhitespace':'Utility.slugify',{exact:true})).toBeVisible();
    await approval.getByRole('button',{name:/^Allow once/}).click();
    await expect(output).toBeVisible();
    await expect(output).toHaveValue(matched?'urgent private-branch-canary':'urgent-note');
    await expect(path).toHaveText('Condition chose '+(matched?'Match':'Otherwise')+'; skipped 1 graph step.');
    await expect(approval).toHaveCount(0);
  }
  await page.getByRole('button',{name:'Save',exact:true}).click();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft')!);
  expect(saved).toContain('"conditionLiteral":"urgent"');
  expect(saved).toContain('"sourceHandle":"match"');
  expect(saved).toContain('"sourceHandle":"otherwise"');
  expect(saved).not.toContain('private-branch-canary');
  await page.reload();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(literal).toHaveValue('urgent');
  await expect(input).toHaveValue('');
  await expect(output).toHaveCount(0);
  await expect(path).toHaveCount(0);
  await expect(run).toBeDisabled();
  expect(posts).toEqual([]);
});

test('fixed Repeat text requires separate approval for every additional copy, with deny, stop and fresh rerun', async ({page})=>{
  const posts:string[]=[];
  page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.goto(url);
  await page.getByRole('button',{name:/skip setup/i}).click();
  const graph={version:1,nodes:[
    {id:'input',type:'UserMessage',position:{x:250,y:50},data:{label:'Input'}},
    {id:'repeat',type:'Loop',position:{x:250,y:180},data:{label:'Old Loop'}}, // No count in legacy draft.
    {id:'count',type:'ToolCall',position:{x:250,y:310},data:{label:'Words'}},
  ],edges:[
    {id:'a',source:'input',target:'repeat'},
    {id:'b',source:'repeat',target:'count'},
  ]};
  await page.evaluate(graph=>localStorage.setItem('manus-workflow-draft',JSON.stringify(graph)),graph);
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(page.locator('.react-flow__node').getByText('Repeat text (fixed count)',{exact:true})).toHaveCount(1);
  const input=page.getByLabel('Input text',{exact:true});
  const copies=page.getByRole('combobox',{name:'Total copies 1',exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const prompt=page.getByRole('dialog',{name:'Permission Required',exact:true});
  await input.fill('two private-repeat-canary');
  await expect(copies).toHaveValue('');
  await expect(run).toBeDisabled();
  await expect(page.getByText(/Configure each Repeat text/)).toBeVisible();
  await copies.selectOption('3');
  await expect(run).toBeEnabled();
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(copies).toHaveValue('');
  await expect(run).toBeDisabled();
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  await expect(copies).toHaveValue('3');

  const firstTwo=async()=>{
    await run.click();
    await expect(prompt.getByText('Workflow.appendRepeatCopy',{exact:true})).toBeVisible();
    await expect(prompt.getByText(/Copy 2 of 3\./)).toBeVisible();
    await expect(prompt).not.toContainText('private-repeat-canary');
    await expect(page.locator('#workflow-repeat-repeat')).toBeDisabled();
    await expect(prompt.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
    await prompt.getByRole('button',{name:/^Allow once/}).click();
    await expect(prompt.getByText(/Copy 3 of 3\./)).toBeVisible();
    await expect(page.getByText('Word count: 6',{exact:true})).toHaveCount(0);
    await expect(page.getByLabel('Final text',{exact:true})).toHaveCount(0);
  };
  await firstTwo();
  await prompt.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText(/Operation 2 .*copy 3 of 3.* was denied/)).toBeVisible();
  await expect(page.getByText('Word count: 6',{exact:true})).toHaveCount(0);
  await firstTwo();
  await prompt.getByRole('button',{name:/^Stop workflow/}).click();
  await expect(page.getByText('Workflow cancelled. No final result was returned.')).toBeVisible();
  await expect(page.getByText('Word count: 6',{exact:true})).toHaveCount(0);
  await firstTwo();
  await prompt.getByRole('button',{name:/^Allow once/}).click();
  await expect(prompt.getByText('Utility.wordCount',{exact:true})).toBeVisible();
  await prompt.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText('Word count: 6',{exact:true})).toBeVisible();
  await expect(prompt).toHaveCount(0);
  await page.getByRole('button',{name:'Save',exact:true}).click();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft')!);
  expect(saved).toContain('"repeatCount":3');
  expect(saved).not.toContain('private-repeat-canary');
  await page.reload();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(copies).toHaveValue('3');
  await expect(input).toHaveValue('');
  await expect(run).toBeDisabled();
  await expect(page.getByText('Word count: 6',{exact:true})).toHaveCount(0);
  await expect(prompt).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('ordinary workflow preflight shows the compiler plan and why Run is unavailable, without running anything',async({page})=>{
  const posts:string[]=[];const external:string[]=[];
  page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.route('**/*',route=>{if(new URL(route.request().url()).origin===new URL(url).origin)return route.continue();external.push(route.request().url());return route.abort();});
  await page.goto(url);await page.getByRole('button',{name:/skip setup/i}).click();
  await page.evaluate(()=>localStorage.setItem('manus-workflow-draft',JSON.stringify({version:1,nodes:[
    {id:'root',type:'UserMessage',position:{x:100,y:0},data:{label:'Input'}},
    {id:'condition',type:'Condition',position:{x:100,y:100},data:{label:'Condition',conditionLiteral:'flag'}},
    {id:'a-repeat',type:'Loop',position:{x:0,y:220},data:{label:'Repeat',repeatCount:3}},
    {id:'b-trim',type:'TrimNonblankLines',position:{x:200,y:220},data:{label:'Trim'}},
  ],edges:[{id:'a',source:'root',target:'condition'},{id:'b',source:'condition',sourceHandle:'match',target:'a-repeat'},
    {id:'c',source:'condition',sourceHandle:'otherwise',target:'b-trim'}]})));
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const readiness=page.locator('#workflow-run-requirements');
  const summary=page.getByText('Planned local operations (4)',{exact:true});
  const plan=page.getByRole('list',{name:'Planned local operation plan',exact:true});
  const prompt=page.getByRole('dialog',{name:'Permission Required',exact:true});
  await expect(run).toBeDisabled();await expect(readiness).toHaveText('Enter input text to run this diagram.');
  await expect(summary).toBeVisible();await summary.click();await expect(plan).toBeVisible();
  await expect(plan.getByRole('listitem')).toHaveText([
    'If text contains · literal "flag"','Match only · Repeat text (fixed count): copy 2 of 3','Match only · Repeat text (fixed count): copy 3 of 3','Otherwise only · Trim nonblank lines',
  ]);
  const input=page.getByLabel('Input text',{exact:true});
  await input.fill('synthetic input value');
  await expect(readiness).toHaveText('Ready to run locally. Each operation requires approval.');await expect(run).toBeEnabled();
  await expect(plan).not.toContainText('synthetic input value');await expect(prompt).toHaveCount(0);
  await page.getByRole('button',{name:'Add Parallel Form',exact:true}).click();
  await expect(page.getByText('Parallel · Diagram only',{exact:true})).toBeVisible();
  await expect(readiness).toContainText('Remove unsupported steps');await expect(run).toBeDisabled();
  await expect(summary).toHaveCount(0);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(readiness).toHaveText('Ready to run locally. Each operation requires approval.');await expect(run).toBeEnabled();
  await expect(summary).toBeVisible();await expect(prompt).toHaveCount(0);expect(posts).toEqual([]);expect(external).toEqual([]);
});

test('visible Review checkpoint previews exact local text, denies or stops downstream, and passes unchanged only by fresh approval',async({page})=>{
  const posts:string[]=[];const external:string[]=[];
  page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.route('**/*',route=>{if(new URL(route.request().url()).origin===new URL(url).origin)return route.continue();external.push(route.request().url());return route.abort();});
  await page.goto(url);await page.getByRole('button',{name:/skip setup/i}).click();
  await page.evaluate(()=>localStorage.setItem('manus-workflow-draft',JSON.stringify({version:1,nodes:[
    {id:'root',type:'UserMessage',position:{x:100,y:0},data:{label:'Input'}},
    {id:'review',type:'ReviewText',position:{x:100,y:100},data:{label:'Review'}},
    {id:'count',type:'ToolCall',position:{x:100,y:220},data:{label:'Count'}},
  ],edges:[{id:'a',source:'root',target:'review'},{id:'b',source:'review',target:'count'}]})));
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(page.getByText('Review text · Checkpoint',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Add Review text (checkpoint)',exact:true})).toBeVisible();
  const input=page.getByLabel('Input text',{exact:true}),run=page.getByRole('button',{name:'Run Now',exact:true});
  const prompt=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const preview=prompt.getByRole('textbox',{name:'Exact workflow review text',exact:true});
  const text='  REVIEW-CANARY bright\n second line  ';
  await input.fill(text);await run.click();await expect(prompt).toBeVisible();await expect(preview).toHaveValue(text);
  expect(await preview.evaluate(el=>(el as HTMLTextAreaElement).readOnly)).toBe(true);
  await expect(prompt.getByText(/continue with it unchanged only after your approval.*No text is sent to a model/i)).toBeVisible();
  await expect(prompt.getByText(/Allow once passes this same text.*No text is sent to a model/i)).toBeVisible();
  await expect(prompt.getByRole('button',{name:/^Allow always|^Allow this session/})).toHaveCount(0);
  await expect(page.getByText('Word count: 4',{exact:true})).toHaveCount(0);
  await prompt.getByRole('button',{name:/^Deny/}).click();await expect(prompt).toBeHidden();
  await expect(page.getByText('Permission denied. Nothing was run.',{exact:true})).toBeVisible();await expect(run).toBeEnabled();
  await run.click();await expect(preview).toHaveValue(text);
  await prompt.getByRole('button',{name:/^Stop workflow/}).click();await expect(prompt).toBeHidden();
  await expect(page.getByText('Workflow cancelled. No final result was returned.',{exact:true})).toBeVisible();await expect(run).toBeEnabled();
  await run.click();await expect(preview).toHaveValue(text);await prompt.getByRole('button',{name:/^Allow once/}).click();
  await expect(prompt.getByText('Utility.wordCount',{exact:true})).toBeVisible();await expect(preview).toHaveCount(0);
  await expect(page.getByText('Word count: 4',{exact:true})).toHaveCount(0);
  await prompt.getByRole('button',{name:/^Allow once/}).click();await expect(prompt).toBeHidden();
  await expect(page.getByText('Word count: 4',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByText('Saved on this device',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).not.toContain('REVIEW-CANARY');
  expect(posts).toEqual([]);expect(external).toEqual([]);
});

test('visible Split first line connects exact ports and approves both local parts before their separate downstream steps',async({page})=>{
  const posts:string[]=[];const external:string[]=[];
  page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.route('**/*',route=>{if(new URL(route.request().url()).origin===new URL(url).origin)return route.continue();external.push(route.request().url());return route.abort();});
  await page.goto(url);await page.getByRole('button',{name:/skip setup/i}).click();
  await page.evaluate(()=>localStorage.setItem('manus-workflow-draft',JSON.stringify({version:1,nodes:[
    {id:'root',type:'UserMessage',position:{x:100,y:0},data:{label:'Input'}},
    {id:'split',type:'SplitFirstLine',position:{x:100,y:100},data:{label:'Split'}},
    {id:'z-first',type:'ReviewText',position:{x:0,y:250},data:{label:'First review'}},
    {id:'a-rest',type:'ReviewText',position:{x:250,y:250},data:{label:'Rest review'}},
    {id:'join',type:'JoinText',position:{x:100,y:400},data:{label:'Join'}},
  ],edges:[{id:'root',source:'root',target:'split'},{id:'first',source:'z-first',target:'join',targetHandle:'first'},
    {id:'second',source:'a-rest',target:'join',targetHandle:'second'}]})));
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const add=page.getByRole('button',{name:'Add Split first line',exact:true});await expect(add).toBeVisible();
  const split=page.locator('.react-flow__node').filter({hasText:'Split first line'});
  await expect(split.getByText('First line',{exact:true})).toBeVisible();await expect(split.getByText('Rest',{exact:true})).toBeVisible();
  const input=page.getByLabel('Input text',{exact:true}),run=page.getByRole('button',{name:'Run Now',exact:true});
  const first='  SPLIT-CANARY first  ',rest='  rest line\n tail  ',text=first+'\n'+rest;
  await input.fill(text);await expect(run).toBeDisabled();await expect(page.locator('#workflow-run-requirements')).toContainText('First line output');
  const connect=page.getByRole('button',{name:'Connect steps',exact:true});
  const dialog=page.getByRole('dialog',{name:'Connect steps',exact:true});
  const from=dialog.getByRole('combobox',{name:'From step',exact:true}),to=dialog.getByRole('combobox',{name:'To step',exact:true});
  const port=dialog.getByRole('combobox',{name:'Split output',exact:true}),submit=dialog.getByRole('button',{name:'Add connection',exact:true});
  await connect.click();await from.selectOption('split');await to.selectOption('z-first');await expect(submit).toBeDisabled();
  await port.selectOption('first-line');await submit.click();await expect(dialog).toHaveCount(0);await expect(run).toBeDisabled();
  await connect.click();await from.selectOption('split');await to.selectOption('a-rest');await port.selectOption('first-line');
  await expect(dialog.getByText(/Each split output needs its own distinct step/)).toBeVisible();await expect(submit).toBeDisabled();
  await port.selectOption('rest');await submit.click();await expect(dialog).toHaveCount(0);await expect(run).toBeEnabled();
  await page.getByText('Planned local operations (4)',{exact:true}).click();
  const plan=page.getByRole('list',{name:'Planned local operation plan',exact:true});
  await expect(plan.getByRole('listitem')).toHaveText(['Split first line','Rest · Review text','First line · Review text','Mixed inputs · Join text']);
  await expect(plan).not.toContainText('SPLIT-CANARY');
  const prompt=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const firstBox=prompt.getByRole('textbox',{name:'Exact split first line',exact:true}),restBox=prompt.getByRole('textbox',{name:'Exact split rest',exact:true});
  const preview=prompt.getByRole('textbox',{name:'Exact workflow review text',exact:true});
  const output=page.getByLabel('Final text',{exact:true});
  const openSplit=async()=>{await run.click();await expect(prompt.getByText('Workflow.splitFirstLine',{exact:true})).toBeVisible();
    await expect(firstBox).toHaveValue(first);await expect(restBox).toHaveValue(rest);
    expect(await firstBox.evaluate(el=>(el as HTMLTextAreaElement).readOnly)).toBe(true);
    expect(await restBox.evaluate(el=>(el as HTMLTextAreaElement).readOnly)).toBe(true);
    await expect(prompt.getByText(/First delimiter to remove: LF/)).toBeVisible();
    await expect(prompt.getByRole('button',{name:/^Allow always|^Allow this session/})).toHaveCount(0);await expect(output).toHaveCount(0);};
  await openSplit();await prompt.getByRole('button',{name:/^Deny/}).click();await expect(page.getByText('Permission denied. Nothing was run.',{exact:true})).toBeVisible();
  await openSplit();await prompt.getByRole('button',{name:/^Stop workflow/}).click();await expect(page.getByText('Workflow cancelled. No final result was returned.',{exact:true})).toBeVisible();
  await openSplit();await prompt.getByRole('button',{name:/^Allow once/}).click();await expect(preview).toHaveValue(rest);
  await expect(firstBox).toHaveCount(0);await prompt.getByRole('button',{name:/^Allow once/}).click();await expect(preview).toHaveValue(first);
  await expect(output).toHaveCount(0);await prompt.getByRole('button',{name:/^Deny/}).click();await expect(page.getByText(/First line · Review text.* was denied/)).toBeVisible();
  await openSplit();await prompt.getByRole('button',{name:/^Allow once/}).click();await expect(preview).toHaveValue(rest);
  await prompt.getByRole('button',{name:/^Allow once/}).click();await expect(preview).toHaveValue(first);
  await prompt.getByRole('button',{name:/^Allow once/}).click();await expect(prompt.getByText('Workflow.joinText',{exact:true})).toBeVisible();
  await expect(output).toHaveCount(0);await expect(prompt).not.toContainText('SPLIT-CANARY');
  await prompt.getByRole('button',{name:/^Allow once/}).click();await expect(output).toBeVisible();await expect(output).toHaveValue(text);
  await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByText('Saved on this device',{exact:true})).toBeVisible();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft')!);
  expect(saved).toContain('"sourceHandle":"first-line"');expect(saved).toContain('"sourceHandle":"rest"');expect(saved).not.toContain('SPLIT-CANARY');
  await page.reload();await page.getByRole('button',{name:'Workflows',exact:true}).click();await expect(input).toHaveValue('');await expect(run).toBeDisabled();
  await expect(output).toHaveCount(0);await expect(prompt).toHaveCount(0);expect(posts).toEqual([]);expect(external).toEqual([]);
});

// The result dock precedes the graph in visual and DOM order. The
// explicit keyboard navigation beside the later input provides a natural
// Tab/Enter route, without changing positive tab order or auto-focusing.
async function jumpFromWorkflowInput(page:import('@playwright/test').Page,input:import('@playwright/test').Locator){
  const jump=page.getByRole('button',{name:'Jump to workflow result',exact:true});
  const dock=page.getByRole('region',{name:'Workflow run result',exact:true});
  await expect(jump).toHaveCount(1);
  await input.focus();await page.keyboard.press('Tab');await expect(jump).toBeFocused();
  // Script-only click cannot move focus on behalf of the user.
  await jump.evaluate(el=>(el as HTMLButtonElement).click());await expect(jump).toBeFocused();
  await page.keyboard.press('Enter');await expect(dock).toBeFocused();
  await page.keyboard.press('Tab');
}

test.describe('exact manual workflow final text fields', () => {
  test.use({ serviceWorkers: 'block' });

  test('empty filter output is distinct from literal former placeholder and never persisted', async ({ page }) => {
    const key = 'manus-workflow-draft';
    const raw = JSON.stringify({ version: 1, nodes: [
      {id:'input',type:'UserMessage',position:{x:100,y:60},data:{label:'Text input'}},
      {id:'filter',type:'FilterLines',position:{x:100,y:160},data:{label:'Keep matching lines',filterLiteral:'empty text'}},
    ], edges: [{id:'link',source:'input',target:'filter'}] });
    const forbidden: string[] = [];
    await page.route('**/*', route => {
      const request = route.request(), origin = new URL(request.url()).origin;
      if (origin === new URL(url).origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
      forbidden.push(request.method() + ' ' + origin); return route.abort();
    });
    await page.addInitScript(({ key, raw }) => { if (localStorage.getItem(key) === null) localStorage.setItem(key, raw); }, { key, raw });
    await page.goto(url);
    await page.getByRole('button', { name: /skip setup/i }).click();
    await page.getByRole('button', { name: 'Workflows', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Input text', exact: true });
    const run = page.getByRole('button', { name: 'Run Now', exact: true });
    const prompt = page.getByRole('dialog', { name: 'Permission Required', exact: true });
    // Label locators also count elements beneath the modal's inert layer.
    const output = page.getByLabel('Final text', { exact: true });
    const empty = page.getByText('Empty text (0 characters).', { exact: true });
    const start = async () => {
      await run.click();
      await expect(prompt.getByText('Workflow.filterLines', { exact: true })).toBeVisible();
      await expect(output).toHaveCount(0);
      await expect(page.getByRole('button',{name:'Jump to workflow result',exact:true})).toHaveCount(0);
      await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(0);
      await expect(empty).toHaveCount(0);
    };
    await input.fill('no matching line');
    await start();
    await prompt.getByRole('button', { name: /^Allow once/ }).click();
    await expect(prompt).toHaveCount(0);
    await expect(output).toBeVisible();
    await expect(output).toHaveValue('');
    await expect(page.getByRole('textbox', { name: 'Final text', exact: true })).toHaveCount(1);
    await expect(output).toHaveAccessibleDescription('Empty text (0 characters).');
    await expect(empty).toBeVisible();
    await expect(output).not.toBeEditable();
    await jumpFromWorkflowInput(page,input);
    await expect(output).toBeFocused();

    await input.fill('(empty text)');
    await expect(output).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Jump to workflow result',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(0);
    await start();
    await prompt.getByRole('button', { name: /^Deny/ }).click();
    await expect(page.getByText('Permission denied. Nothing was run.', { exact: true })).toBeVisible();
    await expect(output).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Jump to workflow result',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(0);
    await start();
    await prompt.getByRole('button', { name: /^Allow once/ }).click();
    await expect(output).toBeVisible();
    await expect(output).toHaveValue('(empty text)');
    await expect(output).not.toBeEditable();
    await expect(output).toHaveAccessibleDescription('Read-only exact text. Scroll to review the entire result.');
    await expect(empty).toHaveCount(0);
    await jumpFromWorkflowInput(page,input);
    await expect(output).toBeFocused();
    expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe(raw);
    await page.reload();
    await page.getByRole('button', { name: 'Workflows', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(output).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Jump to workflow result',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(0);
    expect(forbidden).toEqual([]);
  });

  test('whitespace-only and nonempty branches remain separate exact keyboard-accessible results', async ({ page }) => {
    const key = 'manus-workflow-draft';
    const nodes = [
      {id:'input',type:'UserMessage',position:{x:100,y:60},data:{label:'Text input'}},
      {id:'split',type:'SplitFirstLine',position:{x:100,y:160},data:{label:'Split first line'}},
      {id:'a-first',type:'ReviewText',position:{x:60,y:260},data:{label:'Review first'}},
      {id:'z-rest',type:'ReviewText',position:{x:250,y:260},data:{label:'Review rest'}},
    ];
    const edges = [
      {id:'root',source:'input',target:'split'},
      {id:'first',source:'split',sourceHandle:'first-line',target:'a-first'},
      {id:'rest',source:'split',sourceHandle:'rest',target:'z-rest'},
    ];
    const raw = JSON.stringify({version:1,nodes,edges});
    const forbidden: string[] = [];
    await page.route('**/*', route => {
      const request = route.request(), origin = new URL(request.url()).origin;
      if (origin === new URL(url).origin && ['GET', 'HEAD'].includes(request.method())) return route.continue();
      forbidden.push(request.method() + ' ' + origin); return route.abort();
    });
    await page.addInitScript(({ key, raw }) => { if (localStorage.getItem(key) === null) localStorage.setItem(key, raw); }, { key, raw });
    await page.goto(url);
    await page.getByRole('button', { name: /skip setup/i }).click();
    await page.getByRole('button', { name: 'Workflows', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Input text', exact: true });
    const run = page.getByRole('button', { name: 'Run Now', exact: true });
    const prompt = page.getByRole('dialog', { name: 'Permission Required', exact: true });
    // Assert against the DOM even while the permission modal makes it inert.
    const results = page.getByLabel('Final branch results', { exact: true });
    const first = results.getByRole('textbox', { name: 'Final branch text for step 2', exact: true });
    const rest = results.getByRole('textbox', { name: 'Final branch text for step 3', exact: true });
    const prefix = ' \t ', suffix = '  output-canary 🙂\n tail  ';
    await input.fill(prefix + '\n' + suffix);
    await run.click();
    await expect(prompt.getByText('Workflow.splitFirstLine', { exact: true })).toBeVisible();
    await expect(results).toHaveCount(0);
    await prompt.getByRole('button', { name: /^Allow once/ }).click();
    const review = prompt.getByRole('textbox', { name: 'Exact workflow review text', exact: true });
    await expect(review).toHaveValue(prefix);
    await expect(results).toHaveCount(0);
    await prompt.getByRole('button', { name: /^Allow once/ }).click();
    await expect(review).toHaveValue(suffix);
    await expect(results).toHaveCount(0);
    await prompt.getByRole('button', { name: /^Allow once/ }).click();
    await expect(results).toBeVisible();
    await expect(page.getByRole('region', { name: 'Final branch results', exact: true })).toHaveCount(1);
    await expect(results.locator('section')).toHaveCount(2);
    await expect(results.locator('section').nth(0)).toContainText('Step 2: First line · Review text');
    await expect(results.locator('section').nth(1)).toContainText('Step 3: Rest · Review text');
    await expect(first).toBeVisible(); await expect(first).toHaveValue(prefix); await expect(first).not.toBeEditable();
    await expect(rest).toBeVisible(); await expect(rest).toHaveValue(suffix); await expect(rest).not.toBeEditable();
    await expect(results.getByText('Empty text (0 characters).', { exact: true })).toHaveCount(0);
    await jumpFromWorkflowInput(page,input);
    await expect(first).toBeFocused();
    await page.keyboard.press('Tab'); await expect(rest).toBeFocused();
    expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe(raw);
    // A session A→B→A in the still-owned editor permanently retires the
    // result navigation; the former region may remain displayed, but no
    // old control can claim it for a new owner.
    const oldJump=await page.getByRole('button',{name:'Jump to workflow result',exact:true}).elementHandle();
    const oldReturn=await page.getByRole('button',{name:'Return to workflow input',exact:true}).elementHandle();
    if(!oldJump||!oldReturn)throw Error('Expected current result navigation controls');
    await page.evaluate(async()=>{
      const path='/src/store/useAgentStore.ts';
      const {useAgentStore}=await import(path);
      const original=useAgentStore.getState().currentSessionId;
      useAgentStore.setState({currentSessionId:'retired-workflow-navigation-fixture'});
      useAgentStore.setState({currentSessionId:original});
    });
    await expect(page.getByRole('button',{name:'Jump to workflow result',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(0);
    await input.focus();await oldJump.evaluate(el=>(el as HTMLButtonElement).click());await expect(input).toBeFocused();
    await rest.focus();await oldReturn.evaluate(el=>(el as HTMLButtonElement).click());await expect(rest).toBeFocused();
    await input.fill('a different run'); await expect(results).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Jump to workflow result',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(0);
    expect(forbidden).toEqual([]);
  });
});



test.describe('completed local text result reuse',()=>{
test.use({serviceWorkers:'block'});
test('reviewed final local text becomes exact next input, with cancellation, stale owner and fresh Run consent',async({page})=>{
  const origin=new URL(url).origin,blocked:string[]=[];
  let staticRequests=0;
  await page.context().route('**/*',route=>{
    const request=route.request(),target=new URL(request.url());
    let decoded:string|undefined;
    try{decoded=decodeURIComponent(target.pathname);}catch{/* Refuse ambiguous paths. */}
    if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&decoded!==undefined&&
      !/[\\%\u0000-\u001f\u007f]/.test(decoded)&&!/^\/+api(?:\/|$)/i.test(decoded)&&
      !decoded.split('/').some(part=>part==='.'||part==='..')){staticRequests++;return route.continue();}
    blocked.push(request.method()+' '+target.origin+target.pathname);return route.abort();
  });
  await page.addInitScript(()=>{
    if(!localStorage.getItem('ai-agent-settings'))localStorage.setItem('ai-agent-settings',JSON.stringify({
      version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]},
    }));
    if(!localStorage.getItem('manus-agent-store'))localStorage.setItem('manus-agent-store',JSON.stringify({
      version:0,state:{sessions:[{id:'reuse-a',title:'Reuse A',status:'idle',timestamp:1},{id:'reuse-b',title:'Reuse B',status:'idle',timestamp:2}],currentSessionId:'reuse-a'},
    }));
    if(!localStorage.getItem('manus-workflow-draft'))localStorage.setItem('manus-workflow-draft',JSON.stringify({
      version:1,nodes:[
        {id:'input',type:'UserMessage',position:{x:200,y:30},data:{label:'Input'}},
        {id:'normalize',type:'NormalizeWhitespace',position:{x:200,y:150},data:{label:'Normalize'}},
      ],edges:[{id:'edge',source:'input',target:'normalize'}],
    }));
  });
  await page.goto(url);
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const result=page.getByLabel('Final text',{exact:true});
  const reuse=page.getByRole('button',{name:'Use final text as next run input',exact:true});
  const review=page.getByRole('dialog',{name:'Review next run input',exact:true});
  const current=review.getByLabel('Exact current run input',{exact:true});
  const next=review.getByLabel('Exact next run input',{exact:true});
  const replace=review.getByRole('button',{name:'Replace run input',exact:true});
  const original='  reuse-canary  α\n\t beta\u200b  ',expected='reuse-canary α beta\u200b';
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'));
  expect(saved).not.toBeNull();
  const provePrivate=async()=>{
    expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe(saved);
    expect(await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]))).not.toContain('reuse-canary');
    expect(blocked).toEqual([]);expect(staticRequests).toBeGreaterThan(0);
  };
  const doRun=async()=>{
    await run.click();await expect(approval).toBeVisible();
    await expect(approval.getByText('Workflow.normalizeWhitespace',{exact:true})).toBeVisible();
    await approval.getByRole('button',{name:/^Allow once/}).click();
    await expect(result).toHaveValue(expected);
    await expect(approval).toHaveCount(0);
    await expect(reuse).toBeEnabled();
  };
  const openReview=async()=>{
    await reuse.click();await expect(review).toBeVisible();
    await expect(current).toBeVisible();await expect(next).toBeVisible();
    expect(JSON.parse(await current.inputValue())).toBe(original);
    const encoded=await next.inputValue();
    expect(JSON.parse(encoded)).toBe(expected);
    expect(encoded).toContain('\\u200b');
    await expect(input).toBeDisabled();
    // The modal hides the background from role queries; check the exact real control in the DOM.
    const backgroundRun=page.locator('button').filter({hasText:/^\s*Run Now\s*$/});
    await expect(backgroundRun).toHaveCount(1);await expect(backgroundRun).toBeDisabled();
    await expect(approval).toHaveCount(0);
  };
  await input.fill(original);await doRun();
  await openReview();
  await review.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(review).toHaveCount(0);await expect(input).toHaveValue(original);
  await expect(result).toHaveValue(expected);await expect(reuse).toBeEnabled();
  await provePrivate();

  // The exact visible review fields are part of the receipt. A changed
  // read-only DOM value is not the text the user originally reviewed.
  await openReview();
  await next.evaluate(element=>{(element as HTMLTextAreaElement).value='"tampered preview"';});
  await replace.click();
  await expect(review).toHaveCount(0);await expect(input).toHaveValue(original);
  await expect(result).toHaveValue(expected);await expect(reuse).toBeEnabled();
  await expect(page.getByText('The reviewed result or current workflow changed. Nothing was replaced.',{exact:true})).toBeVisible();
  await provePrivate();

  // A refused paste is not erased by the result reuse control.
  await input.evaluate(element=>{
    const data=new DataTransfer();data.setData('text/plain','x'.repeat(8193));
    const event=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data});
    element.dispatchEvent(event);
  });
  await expect(page.locator('#workflow-paste-notice')).toBeVisible();
  await expect(reuse).toBeDisabled();await expect(result).toHaveValue(expected);
  await page.getByRole('button',{name:'Keep existing text',exact:true}).click();
  await expect(reuse).toBeEnabled();

  // A same-view, same-turn session A-B-A must retire the reviewed
  // receipt even if React never renders the intermediate owner.
  await openReview();
  await page.evaluate(async()=>{
    const modulePath='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(modulePath);
    if(useAgentStore.getState().currentSessionId!=='reuse-a')throw Error('Wrong synthetic owner');
    useAgentStore.getState().setCurrentSession('reuse-b');
    useAgentStore.getState().setCurrentSession('reuse-a');
  });
  await expect(review).toHaveCount(0);await expect(input).toHaveValue(original);
  await expect(result).toHaveValue(expected);await expect(reuse).toBeDisabled();
  await expect(approval).toHaveCount(0);await provePrivate();

  // A fresh manual run has fresh consent and a new result owner.
  await doRun();await openReview();
  // A synthetic click cannot accept the exact review.
  await replace.evaluate(element=>(element as HTMLButtonElement).click());
  await expect(review).toBeVisible();await expect(input).toHaveValue(original);
  await replace.click();
  await expect(review).toHaveCount(0);await expect(result).toHaveCount(0);
  await expect(input).toHaveValue(expected);await expect(run).toBeEnabled();
  await expect(approval).toHaveCount(0);await provePrivate();
  await run.click();await expect(approval).toBeVisible();
  await expect(approval.getByText('Workflow.normalizeWhitespace',{exact:true})).toBeVisible();
  await approval.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText('Permission denied. Nothing was run.',{exact:true})).toBeVisible();
  await expect(result).toHaveCount(0);await expect(input).toHaveValue(expected);
  await provePrivate();
});
});

type ParallelTrace = {worker:string;kind:string;phase?:string;operation?:string}[];
async function openRealParallelFixture(page:import('@playwright/test').Page,strictReuse=false){
  const origin=new URL(url).origin;
  const blocked:string[]=[],workerAssets:string[]=[],workers:import('@playwright/test').Worker[]=[];
  let staticRequests=0;
  // The Playwright server uses Vite dev modules. Count only the singular
  // dedicated worker entry, never the eagerly loaded plural launcher.
  const workerEntry='/src/components/workflows/parallelTextWorker.ts';
  page.on('worker',worker=>{
    const target=new URL(worker.url());
    if(target.origin===origin&&target.pathname===workerEntry)workers.push(worker);
  });
  await page.context().route('**/*',route=>{
    const request=route.request(),target=new URL(request.url()),method=request.method();
    let decoded:string|undefined;
    try{decoded=decodeURIComponent(target.pathname);}catch{/* Ambiguous encoding is not static. */}
    if(target.origin===origin&&['GET','HEAD'].includes(method)&&decoded!==undefined
      && !/[\\%\u0000-\u001f]/.test(decoded)&&!/^\/+api(?:\/|$)/i.test(decoded)
      && (!strictReuse||(!/\u007f/.test(decoded)&&!decoded.split('/').some(part=>part==='.'||part==='..')))){
      staticRequests++;
      if(target.pathname===workerEntry)workerAssets.push(target.pathname);
      return route.continue();
    }
    blocked.push(method+' '+target.origin+target.pathname);return route.abort();
  });
  await page.addInitScript(()=>{
    if(!localStorage.getItem('ai-agent-settings'))localStorage.setItem('ai-agent-settings',JSON.stringify({
      version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]},
    }));
    if(!localStorage.getItem('manus-workflow-draft'))localStorage.setItem('manus-workflow-draft',JSON.stringify({
      version:1,nodes:[
        {id:'root',type:'UserMessage',position:{x:200,y:30},data:{label:'Input'}},
        {id:'pair',type:'Parallel',position:{x:200,y:150},data:{label:'Legacy parallel'}},
      ],edges:[{id:'edge',source:'root',target:'pair'}],
    }));

    // Observe actual native browser Worker construction and messages. Never
    // substitute a result, a renderer transform, or a fake worker. A test
    // can hold delivery of an actual completed reply to exercise Stop.
    const NativeWorker=window.Worker;
    const trace:Array<{worker:string;kind:string;phase?:string;operation?:string}>=[];
    let holdResults=false;
    const held:Array<()=>void>=[];
    const observer={trace,setHold(value:boolean){holdResults=value;},release(){for(const deliver of held.splice(0))deliver();}};
    (window as any).__parallelWorkerFixture=observer;
    window.Worker=new Proxy(NativeWorker,{
      construct(target,args){
        const worker=Reflect.construct(target,args,target) as Worker;
        const options=args[1] as WorkerOptions|undefined;
        const name=options?.name;
        if(name!=='manus-parallel-first'&&name!=='manus-parallel-second')return worker;
        trace.push({worker:name,kind:'create'});
        const send=worker.postMessage.bind(worker);
        const stop=worker.terminate.bind(worker);
        worker.postMessage=((message:any,...rest:any[])=>{
          trace.push({worker:name,kind:'post',phase:message.kind,operation:message.operation});
          Reflect.apply(send,worker,[message,...rest]);
        }) as Worker['postMessage'];
        worker.terminate=()=>{
          trace.push({worker:name,kind:'terminate'});
          stop();
        };
        worker.addEventListener('message',event=>{
          const kind=event.data?.kind;
          trace.push({worker:name,kind:'receive',phase:kind,operation:event.data?.operation});
          if(holdResults&&kind==='result'){
            // The exact reply already came from a real worker. Keep the
            // renderer handler pending to test retired result delivery.
            event.stopImmediatePropagation();
            const deliver=worker.onmessage;
            held.push(()=>deliver?.call(worker,event));
          }
        });
        return worker;
      },
    });
  });
  await page.goto(url);
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const trace=():Promise<ParallelTrace>=>page.evaluate(()=>(window as any).__parallelWorkerFixture.trace);
  const selectPair=async()=>{
    await expect(page.getByText('Parallel · Diagram only',{exact:true})).toBeVisible();
    await expect(run).toBeDisabled();
    await page.getByLabel('First operation 1',{exact:true}).selectOption('NormalizeWhitespace');
    await page.getByLabel('Second operation 1',{exact:true}).selectOption('DeduplicateLines');
    await page.getByRole('button',{name:'Apply parallel text pair',exact:true}).click();
    await expect(page.getByText('Parallel text pair · Two workers',{exact:true})).toBeVisible();
    await expect(run).toBeDisabled();
  };
  const approveBranch=async(phase:'First'|'Second',inputText:string)=>{
    await expect(dialog.getByText(new RegExp('approve the '+phase+' branch','i'))).toBeVisible();
    const preview=dialog.getByLabel('Exact parallel branch input',{exact:true});
    await expect(preview).toBeVisible();
    const encoded=await preview.inputValue();
    expect(JSON.parse(encoded)).toBe(inputText);
    expect(encoded).not.toMatch(/[\u007f-\u009f\u2028\u2029\p{Cf}]/u);
    await expect(dialog.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
    await expect(dialog.getByRole('button',{name:/^Allow this session/})).toHaveCount(0);
    await dialog.getByRole('button',{name:/^Allow once/}).click();
  };
  const setHold=(value:boolean)=>page.evaluate(value=>(window as any).__parallelWorkerFixture.setHold(value),value);
  const release=()=>page.evaluate(()=>(window as any).__parallelWorkerFixture.release());
  return {input,run,dialog,trace,workers,workerAssets,blocked,staticCount:()=>staticRequests,selectPair,approveBranch,setHold,release};
}

// An element existing in the DOM, even a Playwright-visible textarea,
// need not intersect the actual WebView/graph clipping chain. Check the
// real result dock geometry before any value getter or focus can scroll it.
async function visibleWorkflowFinal(page:import('@playwright/test').Page,expected:string){
  const dock=page.getByRole('region',{name:'Workflow run result',exact:true});
  await expect(dock).toHaveCount(1);
  const output=dock.getByLabel('Final text',{exact:true});
  await expect(page.getByLabel('Final text',{exact:true})).toHaveCount(1);
  await expect.poll(()=>dock.evaluate(region=>{
    const output=region.querySelector('textarea[aria-label="Final text"]');
    const statuses=document.querySelectorAll('#workflow-run-status');
    const status=statuses.length===1&&region.contains(statuses[0])&&statuses[0].getAttribute('role')==='status'&&
      statuses[0].textContent==='Workflow completed.'?statuses[0]:null;
    const input=document.querySelector('textarea#workflow-run-text'),panel=input?.closest('.react-flow__panel.top.right');
    if(!output||!status||!input||!panel||region.contains(input)||region.closest('.react-flow__panel')||
        output.closest('.react-flow__panel')||!output.isConnected)return false;
    const visible=(node:Element)=>{
      const box=node.getBoundingClientRect();if(box.width<=0||box.height<=0)return false;
      let l=0,t=0,r=innerWidth,b=innerHeight;
      for(let cursor:Element|null=node;cursor;cursor=cursor.parentElement){
        const css=getComputedStyle(cursor);
        if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)<=0)return false;
        if(cursor===node)continue;
        const rect=cursor.getBoundingClientRect(),left=rect.left+cursor.clientLeft,top=rect.top+cursor.clientTop;
        if(/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowX)){l=Math.max(l,left);r=Math.min(r,left+cursor.clientWidth);}
        if(/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowY)){t=Math.max(t,top);b=Math.min(b,top+cursor.clientHeight);}
      }
      // One CSS pixel is solely the border/client rounding allowance. The
      // whole control box must be in the actual visible clipping chain.
      return box.left>=l-1&&box.right<=r+1&&box.top>=t-1&&box.bottom<=b+1&&
        document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2)===node;
    };
    const panelBox=panel.getBoundingClientRect();
    return visible(output)&&visible(status)&&panelBox.top>=0&&panelBox.bottom<=innerHeight+1;
  })).toBe(true);
  await expect(output).not.toBeEditable();
  await expect(output).toHaveValue(expected);
  return {dock,output};
}

// A separate browser-side observation, not the product helper. Do not
// read a textarea value or auto-scroll a locator to establish reachability.
async function workflowControlAccess(control:import('@playwright/test').Locator){
  return control.evaluate(node=>{
    const box=node.getBoundingClientRect(),viewport=window.visualViewport;
    const pageGeometry=[innerWidth,innerHeight,scrollX,scrollY,viewport?.width??innerWidth,viewport?.height??innerHeight,
      viewport?.offsetLeft??0,viewport?.offsetTop??0,viewport?.scale??1];
    let l=0,t=0,r=innerWidth,b=innerHeight;
    const outer: Array<[number,number]>=[];let panelTop:number|null=null,panelLeft:number|null=null;
    let visible=box.width>0&&box.height>0;
    for(let ancestor:Element|null=node;ancestor;ancestor=ancestor.parentElement){
      const css=getComputedStyle(ancestor);
      if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)<=0||ancestor.hasAttribute('hidden')||
        ancestor.getAttribute('aria-hidden')==='true'||ancestor.hasAttribute('inert'))visible=false;
      if(ancestor===node)continue;
      if(ancestor.matches('.react-flow__panel.top.right')){panelTop=ancestor.scrollTop;panelLeft=ancestor.scrollLeft;}
      else outer.push([ancestor.scrollLeft,ancestor.scrollTop]);
      const rect=ancestor.getBoundingClientRect(),left=rect.left+ancestor.clientLeft,top=rect.top+ancestor.clientTop;
      if(/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowX)){l=Math.max(l,left);r=Math.min(r,left+ancestor.clientWidth);}
      if(/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowY)){t=Math.max(t,top);b=Math.min(b,top+ancestor.clientHeight);}
    }
    const fullHit=visible&&box.left>=l-1&&box.top>=t-1&&box.right<=r+1&&box.bottom<=b+1&&
      document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2)===node;
    return {fullHit,panelTop,panelLeft,outer,pageGeometry,focused:document.activeElement===node};
  });
}

test.describe('configured manual Parallel text pair (actual dedicated workers)',()=>{
test.use({serviceWorkers:'block'});
test('explicit version-3 pair uses two real dedicated workers only after both previews, then joins exact outputs',async({page})=>{
  const f=await openRealParallelFixture(page);
  const text='  alpha\u200b  \n beta\u202e\u2028x\u2029y\n  alpha\u200b  ';
  const first='alpha\u200b beta\u202e x y alpha\u200b',second='  alpha\u200b  \n beta\u202e\u2028x\u2029y';
  await f.selectPair();
  await f.input.fill(text);
  await expect(f.run).toBeEnabled();
  const plan=page.getByText('Planned local operations (3)',{exact:true});
  await plan.click();
  await expect(page.getByRole('list',{name:'Planned local operation plan',exact:true}).getByRole('listitem')).toHaveText([
    'First branch · Normalize whitespace (approval before either worker starts)',
    'Second branch · Remove duplicate lines (both approvals before joint start)',
    'Join text · First, one LF, Second (separate approval after both results)',
  ]);
  expect(await f.trace()).toEqual([]);expect(f.workerAssets).toEqual([]);
  await f.run.click();
  await expect(f.dialog.getByText(/approve the First branch/)).toBeVisible();
  expect(await f.trace()).toEqual([]);
  await f.approveBranch('First',text);
  await expect(f.dialog.getByText(/approve the Second branch/)).toBeVisible();
  // First approval deliberately does not start either actual worker.
  expect(await f.trace()).toEqual([]);expect(f.workerAssets).toEqual([]);
  await f.approveBranch('Second',text);
  const join=f.dialog.getByLabel('Exact parallel join inputs',{exact:true});
  await expect(join).toBeVisible();
  const joinPreview=await join.inputValue();
  expect(JSON.parse(joinPreview)).toEqual({first,second});
  expect(joinPreview).not.toMatch(/[\u007f-\u009f\u2028\u2029\p{Cf}]/u);
  expect(joinPreview).toContain('\\u200b');expect(joinPreview).toContain('\\u202e');
  expect(joinPreview).toContain('\\u2028');expect(joinPreview).toContain('\\u2029');
  await expect(page.getByLabel('Final text',{exact:true})).toHaveCount(0);
  await expect.poll(()=>f.workers.length).toBe(2);
  expect(f.workers[0]).not.toBe(f.workers[1]);
  expect(f.workerAssets.length).toBeGreaterThan(0);
  const events=await f.trace();
  const indices=(kind:string,phase?:string)=>events.flatMap((entry,i)=>entry.kind===kind&&(phase===undefined||entry.phase===phase)?[i]:[]);
  expect(events.filter(entry=>entry.kind==='create').map(entry=>entry.worker)).toEqual(['manus-parallel-first','manus-parallel-second']);
  expect(indices('post','prepare')).toHaveLength(2);
  expect(indices('receive','ready')).toHaveLength(2);
  expect(indices('post','start')).toHaveLength(2);
  expect(indices('receive','result')).toHaveLength(2);
  expect(Math.max(...indices('receive','ready'))).toBeLessThan(Math.min(...indices('post','start')));
  expect(Math.max(...indices('post','start'))).toBeLessThan(Math.min(...indices('receive','result')));
  expect(events.filter(entry=>entry.kind==='terminate').map(entry=>entry.worker).sort()).toEqual(['manus-parallel-first','manus-parallel-second']);
  // Resize while the real exact Join preview still owns approval. The
  // initial completed render itself must fit the constrained desktop.
  await page.setViewportSize({width:1280,height:520});
  await f.dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(f.dialog).toBeHidden();
  // Prove the exact actual result is reachable without wheel, hidden value
  // read or scroll-to-locator.
  const {dock,output}=await visibleWorkflowFinal(page,first+'\n'+second);
  await expect(dock.getByRole('button',{name:'Use final text as next run input',exact:true})).toBeEnabled();
  await output.click();await expect(output).toBeFocused();
  const back=dock.getByRole('button',{name:'Return to workflow input',exact:true});
  await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(1);
  // This action must itself already be visible, not made visible by a
  // locator click. Keyboard Tab from the exact result reaches it naturally.
  await expect.poll(async()=>(await workflowControlAccess(back)).fullHit).toBe(true);
  const priorInput=await workflowControlAccess(f.input);
  expect(priorInput.panelTop).not.toBeNull();
  const priorTrace=await f.trace();
  await back.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(output).toBeFocused();
  expect(await workflowControlAccess(f.input)).toEqual(priorInput);
  await page.keyboard.press('Tab');await expect(back).toBeFocused();
  await expect.poll(async()=>(await workflowControlAccess(back)).fullHit).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(async()=>{
    const access=await workflowControlAccess(f.input);
    return access.fullHit&&access.focused;
  }).toBe(true);
  const afterInput=await workflowControlAccess(f.input);
  expect(afterInput.pageGeometry).toEqual(priorInput.pageGeometry);
  expect(afterInput.outer).toEqual(priorInput.outer);
  expect(afterInput.panelLeft).toEqual(priorInput.panelLeft);
  if(priorInput.fullHit)expect(afterInput.panelTop).toBe(priorInput.panelTop);
  else expect(afterInput.panelTop).not.toBe(priorInput.panelTop);
  // Only after actual full-hit focus can the original input be read.
  await expect(f.input).toHaveValue(text);
  await visibleWorkflowFinal(page,first+'\n'+second);
  await expect(f.dialog).toHaveCount(0);expect(await f.trace()).toEqual(priorTrace);
  // A directly visible real pointer action repeats navigation safely without
  // changing the already reachable panel or exact input/result.
  await expect.poll(async()=>(await workflowControlAccess(back)).fullHit).toBe(true);
  const backBox=await back.boundingBox();
  if(!backBox)throw Error('Expected reachable return button');
  await page.mouse.click(backBox.x+backBox.width/2,backBox.y+backBox.height/2);
  await expect.poll(async()=>{
    const access=await workflowControlAccess(f.input);
    return access.fullHit&&access.focused;
  }).toBe(true);
  expect(await workflowControlAccess(f.input)).toEqual(afterInput);
  await expect(f.input).toHaveValue(text);expect(await f.trace()).toEqual(priorTrace);
  await expect(f.dialog).toHaveCount(0);
  await page.getByRole('button',{name:'Save',exact:true}).click();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft')!);
  expect(JSON.parse(saved)).toMatchObject({version:3,format:'bounded-parallel-text-pair',
    nodes:[{type:'UserMessage'},{type:'Parallel',data:{parallelPair:{first:'NormalizeWhitespace',second:'DeduplicateLines',join:'ordered-lf'}}}]});
  expect(saved).not.toContain('alpha');
  await page.reload();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(page.getByText('Parallel text pair · Two workers',{exact:true})).toBeVisible();
  await expect(f.input).toHaveValue('');
  await expect(f.run).toBeDisabled();
  await expect(page.getByLabel('Final text',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Workflow run result',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Return to workflow input',exact:true})).toHaveCount(0);
  expect(await f.trace()).toEqual([]);
  expect(f.staticCount()).toBeGreaterThan(0);
  expect(f.blocked).toEqual([]);
});


test('completed real Parallel join can become exact next input; over-limit join cannot replace current pair input',async({page})=>{
  test.setTimeout(45_000);
  const f=await openRealParallelFixture(page,true);
  await f.selectPair();
  const result=page.getByLabel('Final text',{exact:true});
  const reuse=page.getByRole('button',{name:'Use final text as next run input',exact:true});
  const review=page.getByRole('dialog',{name:'Review next run input',exact:true});
  const join=async(text:string,first:string,second:string)=>{
    await f.input.fill(text);await f.run.click();
    await f.approveBranch('First',text);await f.approveBranch('Second',text);
    const preview=f.dialog.getByLabel('Exact parallel join inputs',{exact:true});
    await expect(preview).toBeVisible();expect(JSON.parse(await preview.inputValue())).toEqual({first,second});
    await f.dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(f.dialog).toBeHidden();
    const {dock}=await visibleWorkflowFinal(page,first+'\n'+second);
    await expect(dock.getByRole('button',{name:'Use final text as next run input',exact:true})).toHaveCount(1);
  };
  const text='  pair-reuse-canary\n beta\n  pair-reuse-canary',first='pair-reuse-canary beta pair-reuse-canary',second='  pair-reuse-canary\n beta';
  const joined=first+'\n'+second;
  await join(text,first,second);
  await expect(reuse).toBeEnabled();
  const trace=await f.trace();
  expect(trace.filter(entry=>entry.kind==='create')).toHaveLength(2);
  await reuse.click();await expect(review).toBeVisible();
  expect(JSON.parse(await review.getByLabel('Exact current run input',{exact:true}).inputValue())).toBe(text);
  expect(JSON.parse(await review.getByLabel('Exact next run input',{exact:true}).inputValue())).toBe(joined);
  await review.getByRole('button',{name:'Replace run input',exact:true}).click();
  await expect(f.input).toHaveValue(joined);
  await expect(result).toHaveCount(0);await expect(review).toHaveCount(0);
  await expect(f.dialog).toHaveCount(0);
  expect(await f.trace()).toEqual(trace);

  // Two actual valid 3,000-character branch results join to 6,001
  // characters: legal final output, but not a legal 4,095-character
  // input for this same configured Parallel pair.
  const large='x'.repeat(3000);
  await join(large,large,large);
  await expect(result).toHaveValue(large+'\n'+large);
  await expect(reuse).toBeDisabled();
  await expect(page.getByText('The final text exceeds the current workflow input limit of 4,095 characters.',{exact:true})).toBeVisible();
  await expect(f.input).toHaveValue(large);await expect(review).toHaveCount(0);
  await expect(f.dialog).toHaveCount(0);
  expect((await f.trace()).filter(entry=>entry.kind==='create')).toHaveLength(4);
  expect(await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]))).not.toContain('pair-reuse-canary');
  expect(f.blocked).toEqual([]);expect(f.staticCount()).toBeGreaterThan(0);
});

test('parallel denies, active cancellation and Join denial never publish partial text',async({page})=>{
  test.setTimeout(60_000);
  const f=await openRealParallelFixture(page);
  const text='  alpha  \n beta\n  alpha  ';
  await f.selectPair();
  // If the view ABA causes an actual editor remount, restore the same
  // explicitly saved inert configuration rather than the legacy node.
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText('Saved on this device',{exact:true})).toBeVisible();
  await f.input.fill(text);
  await f.run.click();
  await expect(f.dialog.getByText(/approve the First branch/)).toBeVisible();
  await f.dialog.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText('First branch was denied. Neither parallel worker was started.',{exact:true})).toBeVisible();
  expect(await f.trace()).toEqual([]);

  await f.run.click();await f.approveBranch('First',text);
  await expect(f.dialog.getByText(/approve the Second branch/)).toBeVisible();
  await f.dialog.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText('Second branch was denied. Neither parallel worker was started.',{exact:true})).toBeVisible();
  expect(await f.trace()).toEqual([]);

  await f.run.click();await f.approveBranch('First',text);
  await expect(f.dialog.getByText(/approve the Second branch/)).toBeVisible();
  await f.dialog.getByRole('button',{name:/^Stop workflow/}).click();
  await expect(page.getByText('Workflow cancelled. No final result was returned.',{exact:true})).toBeVisible();
  expect(await f.trace()).toEqual([]);expect(f.workerAssets).toEqual([]);

  await f.setHold(true);
  await f.run.click();await f.approveBranch('First',text);await f.approveBranch('Second',text);
  // Both real workers respond, but the actual reply delivery to the
  // owning controller is held by the fixture until after Stop.
  await expect.poll(async()=>(await f.trace()).filter(entry=>entry.kind==='receive'&&entry.phase==='result').length).toBe(2);
  await expect(f.dialog).toHaveCount(0);
  await page.getByRole('button',{name:'Stop Run',exact:true}).click();
  await expect(page.getByText('Workflow cancelled. No final result was returned.',{exact:true})).toBeVisible();
  await expect.poll(async()=>(await f.trace()).filter(entry=>entry.kind==='terminate').length).toBe(2);
  await f.release();
  await expect(f.dialog).toHaveCount(0);
  await expect(page.getByLabel('Final text',{exact:true})).toHaveCount(0);

  // The exact workflow owner retires synchronously on a view loss even
  // when React observes the same view again before it renders. These are
  // actual worker replies held for delivery, not fabricated computations.
  await f.run.click();await f.approveBranch('First',text);await f.approveBranch('Second',text);
  await expect.poll(async()=>(await f.trace()).filter(entry=>entry.kind==='receive'&&entry.phase==='result').length).toBe(4);
  await page.evaluate(async()=>{
    const module='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(module);
    const store=useAgentStore.getState();
    store.setView('settings');
    store.setView('workflows');
  });
  await expect.poll(async()=>(await f.trace()).filter(entry=>entry.kind==='terminate').length).toBe(4);
  await f.release();await f.setHold(false);
  await expect(f.dialog).toHaveCount(0);
  await expect(page.getByLabel('Final text',{exact:true})).toHaveCount(0);
  await f.input.fill(text);
  await expect(f.run).toBeEnabled();

  await f.run.click();await f.approveBranch('First',text);await f.approveBranch('Second',text);
  await expect(f.dialog.getByLabel('Exact parallel join inputs',{exact:true})).toBeVisible();
  await f.dialog.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText('The ordered join was denied. No final result was returned.',{exact:true})).toBeVisible();
  await expect(f.dialog).toHaveCount(0);
  await expect(page.getByLabel('Final text',{exact:true})).toHaveCount(0);
  await expect.poll(()=>f.workers.length).toBe(6);
  expect((await f.trace()).filter(entry=>entry.kind==='terminate')).toHaveLength(6);
  expect(f.staticCount()).toBeGreaterThan(0);
  expect(f.blocked).toEqual([]);
});
});


test.describe('fixed manual For each nonblank line (local sequential iteration)',()=>{
test.use({serviceWorkers:'block'});
test('v4 terminal normalizes exact nonblank lines only after separate real approvals and ordered join',async({page})=>{
  test.setTimeout(60_000);
  const origin=new URL(url).origin,blocked:string[]=[];
  let staticRequests=0;
  await page.context().route('**/*',route=>{
    const request=route.request(),target=new URL(request.url()),method=request.method();
    let decoded:string|undefined;
    try{decoded=decodeURIComponent(target.pathname);}catch{/* Reject ambiguous encoding. */}
    if(target.origin===origin&&['GET','HEAD'].includes(method)&&decoded!==undefined
      && !/[\\%\u0000-\u001f\u007f]/.test(decoded)&&!/^\/+api(?:\/|$)/i.test(decoded)
      && !decoded.split('/').some(segment=>segment==='.'||segment==='..')){
      staticRequests++;return route.continue();
    }
    blocked.push(method+' '+target.origin+target.pathname);return route.abort();
  });
  await page.addInitScript(()=>{
    if(!localStorage.getItem('ai-agent-settings'))localStorage.setItem('ai-agent-settings',JSON.stringify({
      version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]},
    }));
    if(!localStorage.getItem('manus-workflow-draft'))localStorage.setItem('manus-workflow-draft',JSON.stringify({
      version:1,nodes:[{id:'root',type:'UserMessage',position:{x:200,y:30},data:{label:'Input'}}],edges:[],
    }));
  });
  await page.goto(url);
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await page.getByRole('button',{name:'Add For each nonblank line',exact:true}).click();
  await expect(page.getByText('For each nonblank line · Normalize whitespace',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Connect steps',exact:true}).click();
  const connect=page.getByRole('dialog',{name:'Connect steps',exact:true});
  await connect.getByLabel('From step',{exact:true}).selectOption('root');
  const target=connect.getByLabel('To step',{exact:true}).locator('option').filter({hasText:/^2\. For each nonblank line \(x -?\d+, y -?\d+\)$/});
  await expect(target).toHaveCount(1);
  const destination=await target.getAttribute('value');expect(destination).toBeTruthy();
  await connect.getByLabel('To step',{exact:true}).selectOption(destination!);
  await connect.getByRole('button',{name:'Add connection',exact:true}).click();
  const input=page.getByLabel('Input text',{exact:true}),run=page.getByRole('button',{name:'Run Now',exact:true});
  const prompt=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const preview=prompt.getByLabel('Exact line iteration input',{exact:true});
  const final=page.getByLabel('Final text',{exact:true});
  const once=prompt.getByRole('button',{name:/^Allow once/});
  const deny=prompt.getByRole('button',{name:/^Deny/});
  const lines=['  line-iteration-canary α\t beta','  δεύτερη\u200b  line',' third '];
  const text=lines[0]+'\n\n'+lines[1]+'\n \n'+lines[2];
  const mapped=['line-iteration-canary α beta','δεύτερη\u200b line','third'];
  await input.fill('one');await expect(run).toBeDisabled();
  await expect(page.getByText(/Enter 2–5 nonblank LF-separated lines/)).toBeVisible();
  await input.fill('a\nb\nc\nd\ne\nf');await expect(run).toBeDisabled();
  await input.fill(text);await expect(run).toBeEnabled();
  await page.getByText('Planned local operations (4)',{exact:true}).click();
  await expect(page.getByRole('list',{name:'Planned local operation plan',exact:true}).getByRole('listitem')).toHaveText([
    'Line 1 of 3 · Normalize whitespace (separate approval)',
    'Line 2 of 3 · Normalize whitespace (separate approval)',
    'Line 3 of 3 · Normalize whitespace (separate approval)',
    'Join normalized lines in input order with one LF (separate approval)',
  ]);
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText('Saved on this device',{exact:true})).toBeVisible();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft')!);
  expect(JSON.parse(saved)).toMatchObject({version:4,format:'bounded-manual-line-iteration',
    nodes:[{type:'UserMessage'},{type:'ForEachLine',data:{lineIteration:{operation:'NormalizeWhitespace',join:'ordered-lf',maxLines:5}}}]});
  expect(saved).not.toContain('line-iteration-canary');
  const review=async(index:number)=>{
    await expect(prompt.getByText(new RegExp('exact nonblank line '+(index+1)+' of '+lines.length))).toBeVisible();
    await expect(preview).toBeVisible();
    await expect(preview).not.toBeEditable();
    const encoded=await preview.inputValue();
    expect(JSON.parse(encoded)).toBe(lines[index]);
    expect(encoded).not.toMatch(/[\u007f-\u009f\u2028\u2029\p{Cf}]/u);
    await expect(prompt.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
    await expect(prompt.getByRole('button',{name:/^Allow this session/})).toHaveCount(0);
    await expect(final).toHaveCount(0);
  };
  await run.click();await review(0);
  // A synthetic click must not consume the exact human approval.
  await once.evaluate(button=>(button as HTMLButtonElement).click());
  await review(0);
  // Dom tampering cannot approve a line different from the review.
  await preview.evaluate(field=>{(field as HTMLTextAreaElement).value='"different"';});
  await once.click();
  await expect(page.getByText('First line was denied. Nothing was run.',{exact:true})).toBeVisible();
  await expect(final).toHaveCount(0);

  // Denial after an actual completed line must not publish partial text.
  await run.click();await review(0);await once.click();await review(1);await deny.click();
  await expect(page.getByText('Line 2 was denied. No final result was returned.',{exact:true})).toBeVisible();
  await expect(final).toHaveCount(0);

  await run.click();await review(0);await once.click();await review(1);
  await prompt.getByRole('button',{name:/^Stop workflow/}).click();
  await expect(page.getByText('Workflow cancelled. No final result was returned.',{exact:true})).toBeVisible();
  await expect(final).toHaveCount(0);

  // The same editor view after a synchronous A→B→A does not revive the
  // retired exact consent, even when React never paints the middle view.
  await run.click();await review(0);await once.click();await review(1);
  await page.evaluate(async()=>{
    const module='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(module);
    const store=useAgentStore.getState();
    store.setView('settings');store.setView('workflows');
  });
  await expect(prompt).toHaveCount(0);
  await expect(final).toHaveCount(0);
  await input.fill(text);await expect(run).toBeEnabled();

  const join=prompt.getByLabel('Exact line iteration join inputs',{exact:true});
  const reviewJoin=async()=>{
    await expect(join).toBeVisible();await expect(join).not.toBeEditable();
    const encoded=await join.inputValue();
    expect(JSON.parse(encoded)).toEqual(mapped);
    expect(encoded).toContain('\\u200b');
    await expect(final).toHaveCount(0);
    await expect(prompt.getByRole('button',{name:/^Allow always/})).toHaveCount(0);
    await expect(prompt.getByRole('button',{name:/^Allow this session/})).toHaveCount(0);
  };
  await run.click();for(let i=0;i<lines.length;i++){await review(i);await once.click();}
  await reviewJoin();await deny.click();
  await expect(page.getByText('The ordered line join was denied. No final result was returned.',{exact:true})).toBeVisible();
  await expect(final).toHaveCount(0);
  await run.click();for(let i=0;i<lines.length;i++){await review(i);await once.click();}
  await reviewJoin();await once.click();
  await expect(final).toHaveValue(mapped.join('\n'));
  await expect(final).not.toBeEditable();
  await expect(prompt).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe(saved);
  const stored=await page.evaluate(()=>Object.values({...localStorage,...sessionStorage}).join('\n'));
  expect(stored).not.toContain('line-iteration-canary');
  await page.reload();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(page.getByText('For each nonblank line · Normalize whitespace',{exact:true})).toBeVisible();
  await expect(input).toHaveValue('');await expect(run).toBeDisabled();
  await expect(final).toHaveCount(0);
  expect(staticRequests).toBeGreaterThan(0);expect(blocked).toEqual([]);
});
});

test('explicit completed workflow text becomes a reviewed current-session composer draft, never a task',async({page})=>{
  const origin=new URL(url).origin,blocked:string[]=[];
  let staticRequests=0;
  await page.context().route('**/*',route=>{
    const request=route.request(),target=new URL(request.url());
    if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname)){
      staticRequests++;return route.continue();
    }
    blocked.push(request.method()+' '+target.origin+target.pathname);return route.abort();
  });
  const keys={a:'manus-composer-draft-v2:session:handoff-a',b:'manus-composer-draft-v2:session:handoff-b'};
  const existing='existing draft  \n',other='other session only';
  await page.addInitScript(({keys,existing,other})=>{
    if(!localStorage.getItem('ai-agent-settings'))localStorage.setItem('ai-agent-settings',JSON.stringify({
      version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]},
    }));
    if(!localStorage.getItem('manus-agent-store'))localStorage.setItem('manus-agent-store',JSON.stringify({
      version:0,state:{sessions:[{id:'handoff-a',title:'Handoff A',status:'idle',timestamp:1},{id:'handoff-b',title:'Handoff B',status:'idle',timestamp:2}],currentSessionId:'handoff-a'},
    }));
    if(!localStorage.getItem('manus-workflow-draft'))localStorage.setItem('manus-workflow-draft',JSON.stringify({
      version:1,nodes:[
        {id:'input',type:'UserMessage',position:{x:200,y:30},data:{label:'Input'}},
        {id:'normalize',type:'NormalizeWhitespace',position:{x:200,y:150},data:{label:'Normalize'}},
      ],edges:[{id:'edge',source:'input',target:'normalize'}],
    }));
    if(localStorage.getItem(keys.a)===null)localStorage.setItem(keys.a,existing);
    if(localStorage.getItem(keys.b)===null)localStorage.setItem(keys.b,other);
  },{keys,existing,other});
  await page.goto(url);
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const input=page.getByLabel('Input text',{exact:true}),run=page.getByRole('button',{name:'Run Now',exact:true});
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const result=page.getByLabel('Final text',{exact:true});
  const action=page.getByRole('button',{name:'Add final text to composer draft',exact:true});
  const review=page.getByRole('dialog',{name:'Review workflow text for composer',exact:true});
  const preview=review.getByLabel('Exact workflow output',{exact:true});
  const confirm=review.getByRole('button',{name:'Append reviewed text to draft',exact:true});
  const task='  workflow-draft-canary α\n beta   ',output='workflow-draft-canary α beta';
  const fixed=()=>page.evaluate(()=>['manus-workflow-draft','manus-transcript-store','manus-task-queue-store']
    .map(k=>localStorage.getItem(k)));
  const values=()=>page.evaluate(keys=>[localStorage.getItem(keys.a),localStorage.getItem(keys.b)],keys);
  const doRun=async()=>{
    await run.click();await expect(approval).toBeVisible();
    await expect(approval.getByText('Workflow.normalizeWhitespace',{exact:true})).toBeVisible();
    await approval.getByRole('button',{name:/^Allow once/}).click();
    await expect(result).toHaveValue(output);await expect(action).toBeEnabled();
    await expect(approval).toHaveCount(0);
  };
  const openReview=async()=>{
    await action.click();await expect(review).toBeVisible();
    expect(JSON.parse(await preview.inputValue())).toBe(output);
    await expect(input).toBeDisabled();await expect(page.locator('button').filter({hasText:/^\s*Run Now\s*$/})).toBeDisabled();
    await expect(approval).toHaveCount(0);
  };
  await input.fill(task);await doRun();
  let before=await fixed();
  await action.evaluate(element=>(element as HTMLButtonElement).click());
  await expect(review).toHaveCount(0);expect(await values()).toEqual([existing,other]);
  await openReview();
  await review.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(review).toHaveCount(0);expect(await values()).toEqual([existing,other]);
  await openReview();
  await preview.evaluate(element=>{(element as HTMLTextAreaElement).value='"tampered workflow output"';});
  await confirm.click();await expect(review).toHaveCount(0);
  await expect(page.getByText(/reviewed workflow result, session or composer draft changed/i)).toBeVisible();
  expect(await values()).toEqual([existing,other]);expect(await fixed()).toEqual(before);
  await openReview();
  await page.evaluate(({key})=>localStorage.setItem(key,'external changed draft'),{key:keys.a});
  await confirm.click();await expect(review).toHaveCount(0);
  await expect(page.getByText(/saved composer draft changed/i)).toBeVisible();
  expect(await values()).toEqual(['external changed draft',other]);expect(await fixed()).toEqual(before);
  await page.evaluate(({key,existing})=>localStorage.setItem(key,existing),{key:keys.a,existing});
  await openReview();
  await page.evaluate(async()=>{
    const modulePath='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(modulePath);
    if(useAgentStore.getState().currentSessionId!=='handoff-a')throw Error('Wrong synthetic session');
    useAgentStore.getState().setCurrentSession('handoff-b');
    useAgentStore.getState().setCurrentSession('handoff-a');
  });
  await expect(review).toHaveCount(0);await expect(action).toBeDisabled();await expect(result).toHaveValue(output);
  expect(await values()).toEqual([existing,other]);await expect(approval).toHaveCount(0);
  await doRun();before=await fixed();await openReview();
  await confirm.evaluate(element=>(element as HTMLButtonElement).click());
  await expect(review).toBeVisible();expect(await values()).toEqual([existing,other]);
  await confirm.click();await expect(review).toHaveCount(0);
  await expect(page.getByText(/Added to this session’s editable composer draft/)).toBeVisible();
  await expect(input).toHaveValue(task);await expect(result).toHaveValue(output);
  const expected=existing+'\n\n'+output;
  expect(await values()).toEqual([expected,other]);expect(await fixed()).toEqual(before);
  await expect(approval).toHaveCount(0);expect(blocked).toEqual([]);expect(staticRequests).toBeGreaterThan(0);
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue(expected);
  expect(await values()).toEqual([expected,other]);expect(await fixed()).toEqual(before);
  expect(blocked).toEqual([]);
});


test.describe('review one distinct completed workflow branch for the local composer',()=>{
  test.use({serviceWorkers:'block'});
  test('only an explicitly selected approved text branch can append to the exact current draft',async({page})=>{
    test.setTimeout(90_000);
    const origin=new URL(url).origin,blocked:string[]=[];
    const owner='branch-handoff-a',otherOwner='branch-handoff-b';
    const keys={a:'manus-composer-draft-v2:session:'+owner,b:'manus-composer-draft-v2:session:'+otherOwner};
    const existing='Existing branch draft  \n',other='Other draft stays separate.',inputText='  Garden  Notes Tuesday  ';
    const normalized='Garden Notes Tuesday',slug='garden-notes-tuesday';
    await page.setViewportSize({width:1600,height:1100});
    await page.route('**/*',route=>{
      const req=route.request(),target=new URL(req.url());let path:string;
      try{path=decodeURIComponent(target.pathname);}catch{path='\u0000';}
      if(target.origin===origin&&['GET','HEAD'].includes(req.method())&&
        !/[\u0000-\u0020\u007f%\\]/.test(path)&&!path.split('/').some(part=>part==='.'||part==='..')&&
        !/^\/+api(?:\/|$)/i.test(path))return route.continue();
      blocked.push(req.method()+' '+target.origin+target.pathname);return route.abort();
    });
    await page.addInitScript(({owner,otherOwner,keys,existing,other})=>{
      const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      if(!localStorage.getItem('ai-agent-settings'))save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[]});
      if(!localStorage.getItem('manus-agent-store'))save('manus-agent-store',{sessions:[
        {id:owner,title:'Branch handoff fixture A',status:'idle',timestamp:2},
        {id:otherOwner,title:'Branch handoff fixture B',status:'idle',timestamp:1},
      ],currentSessionId:owner});
      if(!localStorage.getItem('manus-task-queue-store'))save('manus-task-queue-store',{tasks:[],runnerEnabled:false});
      if(localStorage.getItem('manus-workflow-draft')===null)localStorage.setItem('manus-workflow-draft',JSON.stringify({
        version:1,nodes:[
          {id:'input',type:'UserMessage',position:{x:200,y:30},data:{label:'Input'}},
          {id:'a-normalize',type:'NormalizeWhitespace',position:{x:90,y:180},data:{label:'Normalize'}},
          {id:'b-slug',type:'CreateSlug',position:{x:350,y:180},data:{label:'Slug'}},
          {id:'c-count',type:'ToolCall',position:{x:610,y:180},data:{label:'Count'}},
        ],
        edges:['a-normalize','b-slug','c-count'].map(target=>({id:'edge-'+target,source:'input',target})),
      }));
      if(localStorage.getItem(keys.a)===null)localStorage.setItem(keys.a,existing);
      if(localStorage.getItem(keys.b)===null)localStorage.setItem(keys.b,other);
    },{owner,otherOwner,keys,existing,other});
    await page.goto(url);
    await page.getByRole('button',{name:'Workflows',exact:true}).click();
    const input=page.getByLabel('Input text',{exact:true}),run=page.getByRole('button',{name:'Run Now',exact:true});
    const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
    const region=page.getByRole('region',{name:'Final branch results',exact:true});
    const branch=(step:number)=>region.getByRole('button',{name:'Review step '+step+' text for draft',exact:true});
    const review=page.getByRole('dialog',{name:'Review workflow branch text for composer',exact:true});
    const preview=review.getByLabel('Exact selected branch text',{exact:true});
    const submitted=review.getByLabel('Exact submitted branch run input',{exact:true});
    const confirm=review.getByRole('button',{name:'Append reviewed branch text to draft',exact:true});
    const fixed=()=>page.evaluate(()=>['manus-workflow-draft','manus-transcript-store','manus-task-queue-store','manus-approval-store']
      .map(key=>localStorage.getItem(key)));
    const drafts=()=>page.evaluate(keys=>[localStorage.getItem(keys.a),localStorage.getItem(keys.b)],keys);
    const settle=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const fullHit=(control:ReturnType<typeof page.getByRole>)=>control.evaluate(el=>{
      const box=el.getBoundingClientRect();let l=0,t=0,r=innerWidth,b=innerHeight;
      if(!el.isConnected||box.width<=0||box.height<=0)return false;
      for(let node:Element|null=el;node;node=node.parentElement){
        const css=getComputedStyle(node),rect=node.getBoundingClientRect();
        if(node.hasAttribute('hidden')||node.hasAttribute('inert')||node.getAttribute('aria-hidden')==='true'||
          css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1)return false;
        if(node===el)continue;
        const x=rect.left+node.clientLeft,y=rect.top+node.clientTop;
        if(css.overflowX!=='visible'){l=Math.max(l,x);r=Math.min(r,x+node.clientWidth);}
        if(css.overflowY!=='visible'){t=Math.max(t,y);b=Math.min(b,y+node.clientHeight);}
      }
      if(box.left<l||box.top<t||box.right>r||box.bottom>b)return false;
      const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
      return [[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],[box.right-dx,box.bottom-dy],
        [(box.left+box.right)/2,(box.top+box.bottom)/2]].every(([x,y])=>{
          const hit=document.elementFromPoint(x,y);return !!hit&&el.contains(hit);
        });
    });
    const doRun=async(deny=false)=>{
      await run.click();
      const tools=['Workflow.normalizeWhitespace','Utility.slugify','Utility.wordCount'];
      for(let index=0;index<tools.length;index++){
        await expect(approval).toBeVisible();
        await expect(approval.getByText(tools[index],{exact:true})).toBeVisible();
        await expect(region).toHaveCount(0);
        await approval.getByRole('button',{name:deny&&index===2?/^Deny/:/^Allow once/}).click();
      }
      await expect(approval).toHaveCount(0);
      if(deny){
        await expect(page.getByText(/Step 3 \(Word count\) was denied/)).toBeVisible();
        await expect(region).toHaveCount(0);return;
      }
      await expect(region).toBeVisible();await expect(region.locator('section')).toHaveCount(3);
      await expect(branch(1)).toBeEnabled();await expect(branch(2)).toBeEnabled();
      await expect(branch(3)).toHaveCount(0);
      await expect(page.getByRole('button',{name:'Add final text to composer draft',exact:true})).toHaveCount(0);
      await expect(page.getByRole('button',{name:'Use final text as next run input',exact:true})).toHaveCount(0);
    };
    const openReview=async(step:number,text:string,label:string)=>{
      await branch(step).click();await expect(review).toBeVisible();
      const chosen=review.getByText('Selected completed branch: Step '+step+' · '+label,{exact:true});
      for(const control of [chosen,submitted,preview,confirm])await expect.poll(()=>fullHit(control)).toBe(true);
      expect(JSON.parse(await preview.inputValue())).toBe(text);
      expect(JSON.parse(await submitted.inputValue())).toBe(inputText);
      await expect(preview).not.toBeEditable();await expect(submitted).not.toBeEditable();
      await expect(input).toBeDisabled();
      const backgroundRun=page.locator('button').filter({hasText:/^\s*Run Now\s*$/});
      await expect(backgroundRun).toHaveCount(1);await expect(backgroundRun).toBeDisabled();
      await expect(approval).toHaveCount(0);
    };
    await input.fill(inputText);
    await doRun(true);
    expect(await drafts()).toEqual([existing,other]);await expect(review).toHaveCount(0);
    await doRun();
    let baseline=await fixed();
    await branch(1).evaluate(button=>(button as HTMLButtonElement).click());
    await expect(review).toHaveCount(0);expect(await drafts()).toEqual([existing,other]);

    // Pointer hit alone is not a visible-source proof. Make the actual
    // current trigger nearly invisible without changing its geometry and
    // verify a genuine hit is refused before preparing any branch review.
    await branch(1).focus();await expect.poll(()=>fullHit(branch(1))).toBe(true);
    const faded=await branch(1).elementHandle();if(!faded)throw Error('Missing exact exposed branch trigger');
    await faded.evaluate(button=>{
      const card=button.closest('[data-workflow-branch-step]');
      if(!(card instanceof HTMLElement)||!card.contains(button))throw Error('Expected exact actual branch card');
      const original=card.getAttribute('style'),marker={trusted:false,controlOpacity:'',ancestorOpacity:'',hit:false};
      Object.defineProperty(button,'__branchOpacityFixture',{configurable:true,value:marker});
      Object.defineProperty(button,'__branchOpacityRestore',{configurable:true,value:()=>{
        if(original===null)card.removeAttribute('style');else card.setAttribute('style',original);
      }});
      card.style.opacity='0.001';
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
        const r=button.getBoundingClientRect(),hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
        marker.trusted=true;marker.controlOpacity=getComputedStyle(button).opacity;
        marker.ancestorOpacity=getComputedStyle(card).opacity;marker.hit=!!hit&&button.contains(hit);
      },{capture:true,once:true});
    });
    try{
      await faded.click();
      expect(await faded.evaluate(button=>{
        const descriptor=Object.getOwnPropertyDescriptor(button,'__branchOpacityFixture');
        return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      })).toEqual({trusted:true,controlOpacity:'1',ancestorOpacity:'0.001',hit:true});
      await expect(review).toHaveCount(0);expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);
    }finally{
      await faded.evaluate(button=>{
        const restore:unknown=Object.getOwnPropertyDescriptor(button,'__branchOpacityRestore')?.value;
        if(typeof restore!=='function')throw Error('Missing exact trigger opacity restore');restore();
      });
    }
    await expect.poll(()=>fullHit(branch(1))).toBe(true);

    // The actual trusted trigger exposes a single distinct branch, not a
    // hidden result or a keyboard action delegated to another row.
    await openReview(1,normalized,'Normalize whitespace');
    await review.getByRole('button',{name:'Cancel',exact:true}).click();await expect(review).toHaveCount(0);
    expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);

    const exact=await branch(2).elementHandle();if(!exact)throw Error('Expected exact selected branch action');
    await exact.evaluate(button=>{
      const original=button.textContent,marker={calls:0,trusted:false,changed:false};
      Object.defineProperty(button,'__branchTriggerFixture',{configurable:true,value:marker});
      Object.defineProperty(button,'__branchTriggerRestore',{configurable:true,value:()=>{button.textContent=original;}});
      button.addEventListener('click',event=>{
        if(event.isTrusted&&event.currentTarget===button&&button.isConnected){
          marker.calls++;marker.trusted=true;button.textContent='Review step 1 text for draft';
          marker.changed=button.textContent==='Review step 1 text for draft';
        }
      },{capture:true,once:true});
    });
    // The app capture preceded this trusted target-native mutation; bubble
    // must not silently accept a different displayed branch label.
    await exact.click();
    expect(await exact.evaluate(button=>{
      const descriptor=Object.getOwnPropertyDescriptor(button,'__branchTriggerFixture');
      return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
    })).toEqual({calls:1,trusted:true,changed:true});
    await expect(review).toHaveCount(0);expect(await drafts()).toEqual([existing,other]);
    await exact.evaluate(button=>{
      const descriptor=Object.getOwnPropertyDescriptor(button,'__branchTriggerRestore'),restore:unknown=descriptor?.value;
      if(typeof restore!=='function')throw Error('Missing exact trigger restore');restore();
    });

    await openReview(2,slug,'Create slug');
    const fadedPreview=await preview.elementHandle(),visibleConfirm=await confirm.elementHandle();
    if(!fadedPreview||!visibleConfirm)throw Error('Missing exact exposed branch review');
    await visibleConfirm.evaluate((button,field)=>{
      if(!(field instanceof HTMLTextAreaElement)||!button.closest('[role="dialog"]')?.contains(field)||!field.readOnly)
        throw Error('Expected current exact read-only branch preview');
      const original=field.getAttribute('style'),marker={trusted:false,opacity:'',hit:false};
      Object.defineProperty(button,'__branchPreviewOpacityFixture',{configurable:true,value:marker});
      Object.defineProperty(button,'__branchPreviewOpacityRestore',{configurable:true,value:()=>{
        if(original===null)field.removeAttribute('style');else field.setAttribute('style',original);
      }});
      field.style.opacity='0.001';
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!field.isConnected)return;
        const r=field.getBoundingClientRect(),hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
        marker.trusted=true;marker.opacity=getComputedStyle(field).opacity;marker.hit=!!hit&&field.contains(hit);
      },{capture:true,once:true});
    },fadedPreview);
    try{
      await visibleConfirm.click();
      expect(await visibleConfirm.evaluate(button=>{
        const descriptor=Object.getOwnPropertyDescriptor(button,'__branchPreviewOpacityFixture');
        return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      })).toEqual({trusted:true,opacity:'0.001',hit:true});
      await expect(review).toHaveCount(0);expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);
    }finally{
      await visibleConfirm.evaluate(button=>{
        const restore:unknown=Object.getOwnPropertyDescriptor(button,'__branchPreviewOpacityRestore')?.value;
        if(typeof restore!=='function')throw Error('Missing exact preview opacity restore');restore();
      });
    }

    await openReview(2,slug,'Create slug');
    await preview.evaluate(field=>{if(!(field instanceof HTMLTextAreaElement))throw Error('Missing actual preview');field.value='"different branch text"';});
    await confirm.click();await expect(review).toHaveCount(0);
    await expect(page.getByText(/reviewed workflow result, session or composer draft changed/i)).toBeVisible();
    expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);

    await openReview(2,slug,'Create slug');
    await page.evaluate(key=>localStorage.setItem(key,'Externally changed branch draft.'),keys.a);
    await confirm.click();await expect(review).toHaveCount(0);
    await expect(page.getByText(/saved composer draft changed/i)).toBeVisible();
    expect(await drafts()).toEqual(['Externally changed branch draft.',other]);expect(await fixed()).toEqual(baseline);
    await page.evaluate(({key,existing})=>localStorage.setItem(key,existing),{key:keys.a,existing});

    // A raw storage getter may change the *actual current exposed review*
    // after the observed-value read. The existing CAS must recheck this
    // exact branch and modal before the setter, not append the stale text.
    await openReview(2,slug,'Create slug');
    await confirm.evaluate((button,key)=>{
      const dialog=button.closest('[role="dialog"]'),field=dialog?.querySelector('textarea[aria-label="Exact selected branch text"]');
      if(!(field instanceof HTMLTextAreaElement)||!dialog?.isConnected||!field.readOnly)throw Error('Missing exact live branch preview');
      const descriptor=Object.getOwnPropertyDescriptor(Storage.prototype,'getItem');
      if(!descriptor?.configurable||!Object.hasOwn(descriptor,'value')||typeof descriptor.value!=='function')throw Error('Missing original fixture storage getter');
      const original=descriptor.value,marker={trusted:false,reads:0,changed:false};
      Object.defineProperty(window,'__branchCasFixture',{configurable:true,value:marker});
      Object.defineProperty(window,'__branchCasRestore',{configurable:true,value:()=>Object.defineProperty(Storage.prototype,'getItem',descriptor)});
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
        marker.trusted=true;
        Object.defineProperty(Storage.prototype,'getItem',{...descriptor,value:function(this:Storage,name:string){
          const value=Reflect.apply(original,this,[name]);
          if(name===key){
            Object.defineProperty(Storage.prototype,'getItem',descriptor);
            marker.reads++;
            const r=field.getBoundingClientRect(),hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
            if(field.isConnected&&dialog.contains(field)&&r.width>0&&r.height>0&&field.contains(hit)){
              field.value='"changed during observed read"';marker.changed=field.value==='"changed during observed read"';
            }
          }
          return value;
        }});
      },{capture:true,once:true});
    },keys.a);
    try{
      await confirm.click();await expect(review).toHaveCount(0);
      expect(await page.evaluate(()=>{
        const descriptor=Object.getOwnPropertyDescriptor(window,'__branchCasFixture');
        return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      })).toEqual({trusted:true,reads:1,changed:true});
      expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);
    }finally{
      await page.evaluate(()=>{
        const restore:unknown=Object.getOwnPropertyDescriptor(window,'__branchCasRestore')?.value;
        if(typeof restore!=='function')throw Error('Missing exact storage fixture restore');restore();
        Reflect.deleteProperty(window,'__branchCasRestore');Reflect.deleteProperty(window,'__branchCasFixture');
      });
    }

    await openReview(2,slug,'Create slug');
    const recordAba=await page.evaluate(async owner=>{
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      const before=useAgentStore.getState().sessions,selected=before.find((row:{id:string})=>row.id===owner);
      if(!selected||useAgentStore.getState().currentSessionId!==owner)return false;
      const replacement={...selected};
      useAgentStore.setState({sessions:before.map((row:{id:string})=>row===selected?replacement:row)});
      const changed=useAgentStore.getState().sessions.find((row:{id:string})=>row.id===owner)===replacement;
      useAgentStore.setState({sessions:before});
      return changed&&useAgentStore.getState().sessions===before;
    },owner);
    expect(recordAba).toBe(true);await expect(review).toHaveCount(0);await expect(branch(2)).toBeDisabled();
    expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);
    await doRun();baseline=await fixed();
    await openReview(2,slug,'Create slug');
    const retired=await confirm.elementHandle();
    const aba=await page.evaluate(async({owner,otherOwner})=>{
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      if(useAgentStore.getState().currentSessionId!==owner)return false;
      useAgentStore.getState().setCurrentSession(otherOwner);
      const changed=useAgentStore.getState().currentSessionId===otherOwner;
      useAgentStore.getState().setCurrentSession(owner);
      return changed&&useAgentStore.getState().currentSessionId===owner;
    },{owner,otherOwner});
    expect(aba).toBe(true);await expect(review).toHaveCount(0);await expect(branch(2)).toBeDisabled();
    await retired?.evaluate(button=>(button as HTMLButtonElement).click());
    await settle();expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);

    // A trusted branch click can also race an actual input event and
    // same-label restoration before its bubble handler. First use the
    // real existing Return control to expose the original editor input;
    // no hidden field is read to construct this synthetic ABA fixture.
    await doRun();baseline=await fixed();
    await page.getByRole('button',{name:'Return to workflow input',exact:true}).click();
    await expect(input).toBeFocused();await expect.poll(()=>fullHit(input)).toBe(true);
    const originalInput=await input.elementHandle(),preMutation=await branch(2).elementHandle();
    if(!originalInput||!preMutation)throw Error('Expected actual visible input and exact branch action');
    await preMutation.evaluate((button,field)=>{
      if(!(field instanceof HTMLTextAreaElement)||!field.isConnected||!button.isConnected)throw Error('Expected exact real input');
      const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')?.set;
      if(typeof setter!=='function')throw Error('Missing native input setter');
      const marker={trusted:false,visible:false,changed:false,restored:false};
      Object.defineProperty(button,'__branchInputAbaFixture',{configurable:true,value:marker});
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!button.isConnected||!field.isConnected)return;
        marker.trusted=true;
        const rect=field.getBoundingClientRect(),hit=document.elementFromPoint((rect.left+rect.right)/2,(rect.top+rect.bottom)/2);
        marker.visible=rect.width>0&&rect.height>0&&field.contains(hit)&&!field.disabled;
        if(!marker.visible)return;
        const previous=field.value;
        Reflect.apply(setter,field,['Different synthetic run input.']);field.dispatchEvent(new Event('input',{bubbles:true}));
        marker.changed=field.value==='Different synthetic run input.';
        Reflect.apply(setter,field,[previous]);field.dispatchEvent(new Event('input',{bubbles:true}));
        marker.restored=field.value===previous;
      },{capture:true,once:true});
    },originalInput);
    await preMutation.click();
    expect(await preMutation.evaluate(button=>{
      const descriptor=Object.getOwnPropertyDescriptor(button,'__branchInputAbaFixture');
      return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
    })).toEqual({trusted:true,visible:true,changed:true,restored:true});
    await expect(region).toHaveCount(0);await expect(review).toHaveCount(0);
    await expect(input).toHaveValue(inputText);
    expect(await drafts()).toEqual([existing,other]);expect(await fixed()).toEqual(baseline);

    // A fresh genuine completed local run is the only new source.
    await doRun();baseline=await fixed();await openReview(2,slug,'Create slug');
    await confirm.evaluate(button=>(button as HTMLButtonElement).click());
    await expect(review).toBeVisible();expect(await drafts()).toEqual([existing,other]);
    await confirm.click();await expect(review).toHaveCount(0);
    await expect(page.getByText(/Added only the selected completed branch text/)).toBeVisible();
    const expected=existing+'\n\n'+slug;
    expect(await drafts()).toEqual([expected,other]);expect(await fixed()).toEqual(baseline);
    await expect(region).toHaveCount(1);await expect(approval).toHaveCount(0);expect(blocked).toEqual([]);

    // Real graph edit and Undo cannot resurrect the reviewed branch result.
    const stale=await branch(2).elementHandle();
    await page.getByRole('button',{name:'Add Normalize whitespace',exact:true}).click();
    await expect(region).toHaveCount(0);
    await page.getByRole('button',{name:'Undo',exact:true}).click();
    await expect(region).toHaveCount(0);
    await stale?.evaluate(button=>(button as HTMLButtonElement).click());
    await expect(review).toHaveCount(0);expect(await drafts()).toEqual([expected,other]);
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue(expected);
    expect(await drafts()).toEqual([expected,other]);expect(blocked).toEqual([]);
  });
});

import { mkdir as workflowFileMkdir, writeFile as workflowFileWrite, readFile as workflowFileRead, rm as workflowFileRemove } from 'node:fs/promises';
import { dirname as workflowFileDirname, isAbsolute as workflowFileIsAbsolute } from 'node:path';

test.describe('reviewed ordinary local file into the empty Manual workflow input',()=>{
  type ChooserEvent=Readonly<{type:string;trusted:boolean;target:boolean;currentTarget:boolean;connected:boolean}>;
  let fixtureOrdinal=0;
  // Playwright 1.59.1 buffered FileChooser.setFiles dispatches untrusted
  // DataTransfer events. Use an actual, isolated synthetic path for every
  // genuine selection, including a response to a retired exact input.
  async function syntheticWorkflowFile(name:string,text:string){
    expect(name).toMatch(/^workflow-fixture-[a-z0-9-]+\.[a-z]+$/);
    const bytes=Buffer.from(text,'utf8'),path=test.info().outputPath('workflow-file-input',String(++fixtureOrdinal),name);
    expect(workflowFileIsAbsolute(path)).toBe(true);
    await workflowFileMkdir(workflowFileDirname(path),{recursive:true});
    await workflowFileWrite(path,bytes);expect(await workflowFileRead(path)).toEqual(bytes);
    return path;
  }
  // Keep synthetic bytes on disk while the browser performs deferred
  // File.arrayBuffer reads. Remove only this test's own fixture directory.
  test.afterEach(async({},testInfo)=>{
    await workflowFileRemove(testInfo.outputPath('workflow-file-input'),{recursive:true,force:true});
  });
  const chooserEvents=(chooser:import('@playwright/test').FileChooser)=>chooser.element().evaluate(el=>
    (el as HTMLInputElement&{__workflowFileChooserEvents:ChooserEvent[]}).__workflowFileChooserEvents);
  const actualEvents=(connected:boolean)=>['input','change'].map(type=>({type,trusted:true,target:true,currentTarget:true,connected}));

  const A='workflow-file-reader-a',B='workflow-file-reader-b';
  async function openFileFixture(page:import('@playwright/test').Page){
    const origin=new URL(url).origin,blocked:string[]=[];
    await page.setViewportSize({width:1920,height:1300});
    await page.route('**/*',route=>{
      const request=route.request(),u=new URL(request.url());
      if(u.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(u.pathname))return route.continue();
      blocked.push(request.method()+' '+u.origin+u.pathname);return route.abort();
    });
    await page.addInitScript(({A,B})=>{
      const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      save('ai-agent-settings',{onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[]});
      save('manus-agent-store',{currentSessionId:A,sessions:[
        {id:A,title:'Workflow file A',status:'idle',timestamp:2},{id:B,title:'Workflow file B',status:'idle',timestamp:1},
      ]});
      const fixture={reads:[] as string[],hold:null as string|null,release:null as null|(()=>void)};
      Object.defineProperty(window,'__workflowLocalFileFixture',{value:fixture});
      const original=File.prototype.arrayBuffer;
      File.prototype.arrayBuffer=async function(){
        if(this.name.startsWith('workflow-fixture-')){
          fixture.reads.push(this.name);
          if(fixture.hold===this.name)await new Promise<void>(resolve=>{fixture.release=resolve;});
        }
        return original.call(this);
      };
    },{A,B});
    await page.goto(url);await page.getByRole('button',{name:'Workflows',exact:true}).click();
    const input=page.getByLabel('Input text',{exact:true}),run=page.getByRole('button',{name:'Run Now',exact:true}),
      panel=page.getByRole('region',{name:'Workflow input file',exact:true}),
      choose=panel.getByRole('button',{name:'Choose workflow input file',exact:true}),
      review=panel.getByRole('button',{name:'Review selected workflow file locally',exact:true}),
      preview=panel.getByLabel('Exact reviewed workflow file text (escaped)',{exact:true}),
      apply=panel.getByRole('button',{name:'Use reviewed file text as input',exact:true}),
      cancel=panel.getByRole('button',{name:'Cancel workflow input file',exact:true}),
      prompt=page.getByRole('dialog',{name:'Permission Required',exact:true});
    const openChooser=async()=>{
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),choose.click()]);
      const root=await panel.elementHandle();
      if(!root)throw Error('Expected exact live workflow input-file panel');
      try{
        expect(chooser.isMultiple()).toBe(false);
        await chooser.element().evaluate((el,host)=>{
          const input=el as HTMLInputElement&{__workflowFileChooserEvents?:ChooserEvent[]};
          if(!(el instanceof HTMLInputElement)||input.type!=='file'||input.multiple||!input.isConnected||
            input.getAttribute('aria-label')!=='Select one workflow text file'||!host.isConnected||!host.contains(input))throw Error('Expected actual owned chooser input');
          const events:ChooserEvent[]=[];Object.defineProperty(input,'__workflowFileChooserEvents',{value:events});
          // Observe actual input/change identity only. Do not dispatch an
          // event, set files, or modify the product's authority checks.
          for(const type of ['input','change'])input.addEventListener(type,event=>events.push({type:event.type,trusted:event.isTrusted,
            target:event.target===input,currentTarget:event.currentTarget===input,connected:input.isConnected}),{capture:true});
        },root);
      }finally{await root.dispose();}
      return chooser;
    };
    const select=async(chooser:import('@playwright/test').FileChooser,name:string,text:string)=>{
      await chooser.setFiles(await syntheticWorkflowFile(name,text));
      expect(await chooserEvents(chooser)).toEqual(actualEvents(true));
    };
    const pick=async(name:string,text:string)=>select(await openChooser(),name,text);
    const reads=()=>page.evaluate(()=>[...Object.getOwnPropertyDescriptor(window,'__workflowLocalFileFixture')!.value.reads] as string[]);
    const snapshot=()=>page.evaluate(({A,B})=>{
      const keys=['manus-task-queue-store','manus-transcript-store','manus-approval-store','manus-workflow-draft',
        'manus-composer-draft-v2:session:'+A,'manus-composer-draft-v2:session:'+B];
      return keys.map(key=>[key,localStorage.getItem(key)]);
    },{A,B});
    await expect(input).toHaveValue('');await expect(run).toBeDisabled();await expect(choose).toBeEnabled();
    return {input,run,panel,choose,review,preview,apply,cancel,prompt,openChooser,select,pick,reads,snapshot,blocked};
  }
  test('trusted local Review and Apply import exact text once, then ordinary independent Deny and Allow govern the actual workflow',async({page})=>{
    const f=await openFileFixture(page),text='  These five\nwords sound\tright  ',name='workflow-fixture-words.txt',baseline=await f.snapshot();
    await f.pick(name,text);
    await expect(f.panel.getByText(/Selected file: workflow-fixture-words.txt/)).toBeVisible();
    expect(await f.reads()).toEqual([]);await expect(f.preview).toHaveCount(0);await expect(f.apply).toHaveCount(0);
    await expect(f.input).toHaveValue('');await expect(f.run).toBeDisabled();expect(await f.snapshot()).toEqual(baseline);
    await f.review.click();
    await expect(f.preview).toHaveValue(JSON.stringify(text));expect(await f.reads()).toEqual([name]);
    await expect(f.input).toHaveValue('');await expect(f.prompt).toHaveCount(0);expect(await f.snapshot()).toEqual(baseline);
    // A synthetic DOM click is not the reviewed input action.
    await f.apply.evaluate(el=>(el as HTMLButtonElement).click());
    await expect(f.input).toHaveValue('');await expect(f.preview).toHaveValue(JSON.stringify(text));
    await f.apply.click();
    await expect(f.input).toHaveValue(text);await expect(f.preview).toHaveCount(0);await expect(f.apply).toHaveCount(0);
    await expect(f.prompt).toHaveCount(0);await expect(f.run).toBeEnabled();await expect(f.choose).toBeDisabled();
    expect(await f.reads()).toEqual([name]);expect(await f.snapshot()).toEqual(baseline);expect(f.blocked).toEqual([]);
    await f.run.click();
    await expect(f.prompt.getByText(/count words in this workflow’s text locally/i)).toBeVisible();
    await expect(page.getByText('Word count: 5')).toHaveCount(0);
    await f.prompt.getByRole('button',{name:/^Deny/}).click();
    await expect(f.prompt).toBeHidden();await expect(page.getByText('Permission denied. Nothing was run.')).toBeVisible();
    await expect(f.input).toHaveValue(text);await expect(page.getByText('Word count: 5')).toHaveCount(0);
    // A fresh explicit workflow run still requires its own one-time consent.
    await f.run.click();await expect(f.prompt).toBeVisible();
    await expect(f.prompt.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
    await f.prompt.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText('Word count: 5')).toBeVisible();expect(f.blocked).toEqual([]);
  });
  test('rejects unissued picks, unsupported bytes and retired exact file reviews without overwriting input or running anything',async({page})=>{
    test.setTimeout(60_000);
    const f=await openFileFixture(page),baseline=await f.snapshot();
    // The hidden file input cannot grant anything without the real picker
    // activation, even if the browser has been given a synthetic File.
    await f.panel.getByLabel('Select one workflow text file',{exact:true}).setInputFiles({
      name:'workflow-fixture-unissued.txt',mimeType:'text/plain',buffer:Buffer.from('not chosen')});
    await expect(f.review).toHaveCount(0);expect(await f.reads()).toEqual([]);
    const pendingChooser=await f.openChooser(),oldInput=pendingChooser.element();
    const trusted=await f.panel.getByLabel('Select one workflow text file',{exact:true}).evaluate(el=>{
      if(!(el instanceof HTMLInputElement))throw Error('Missing actual issued picker');
      const transfer=new DataTransfer();transfer.items.add(new File(['synthetic change'],'workflow-fixture-synthetic.txt',{type:'text/plain'}));
      el.files=transfer.files;
      const event=new Event('change',{bubbles:true});el.dispatchEvent(event);return event.isTrusted;
    });
    expect(trusted).toBe(false);await expect(f.review).toHaveCount(0);expect(await f.reads()).toEqual([]);
    expect(await chooserEvents(pendingChooser)).toEqual([{type:'change',trusted:false,target:true,currentTarget:true,connected:true}]);
    // A fresh genuine Choose creates a different exact input before the
    // retired native result is attempted. Chromium may reject the detached
    // old node or emit events on it; it must never change the fresh owner.
    const fresh=await f.openChooser(),freshInput=fresh.element();
    expect(await oldInput.evaluate(el=>el.isConnected)).toBe(false);
    expect(await freshInput.evaluate((el,old)=>el!==old&&el.isConnected,oldInput)).toBe(true);
    const retiredPath=await syntheticWorkflowFile('workflow-fixture-retired.txt','retired chooser');
    let oldOutcome='native path returned';
    try{await pendingChooser.setFiles(retiredPath,{timeout:2000});}
    catch(error){
      const message=String(error);
      expect(message).toMatch(/detached|not attached|not connected|Timeout 2000ms exceeded/i);
      oldOutcome=/Timeout 2000ms exceeded/i.test(message)?'detached input: operation timed out':'detached input: operation refused';
    }
    const lateEvents=(await chooserEvents(pendingChooser)).slice(1);
    if(lateEvents.length)expect(lateEvents).toEqual(actualEvents(false));
    test.info().annotations.push({type:'retired-chooser-response',description:oldOutcome+'; trusted disconnected events '+lateEvents.length});
    expect(await oldInput.evaluate(el=>el.isConnected)).toBe(false);
    expect(await freshInput.evaluate(el=>el.isConnected)).toBe(true);
    expect(await chooserEvents(fresh)).toEqual([]);
    await expect(f.panel.getByRole('status')).toContainText('Choose a file or cancel');
    await expect(f.review).toHaveCount(0);await expect(f.preview).toHaveCount(0);expect(await f.reads()).toEqual([]);
    await expect(f.input).toHaveValue('');await expect(f.run).toBeDisabled();expect(await f.snapshot()).toEqual(baseline);
    const freshName='workflow-fixture-fresh.txt';
    await f.select(fresh,freshName,'fresh issued file');await f.review.click();
    await expect(f.preview).toHaveValue('"fresh issued file"');expect(await f.reads()).toEqual([freshName]);
    await f.cancel.click();await expect(f.preview).toHaveCount(0);await expect(f.input).toHaveValue('');
    await f.pick('workflow-fixture-forbidden.pdf','not PDF');
    await expect(f.panel.getByRole('status')).toContainText('PDF, Word, HTML and binary');
    expect(await f.reads()).toEqual([freshName]);await expect(f.input).toHaveValue('');
    await f.pick('workflow-fixture-crlf.txt','one\r\ntwo');
    await f.review.click();await expect(f.panel.getByRole('status')).toContainText('CR or CRLF');
    await expect(f.preview).toHaveCount(0);await expect(f.input).toHaveValue('');
    const held='workflow-fixture-held.txt';
    await page.evaluate(name=>{Object.getOwnPropertyDescriptor(window,'__workflowLocalFileFixture')!.value.hold=name;},held);
    await f.pick(held,'late reviewed text');await f.review.click();
    await expect.poll(f.reads).toEqual([freshName,'workflow-fixture-crlf.txt',held]);
    await expect(f.panel.getByRole('status')).toContainText('Reading');
    await f.cancel.click();await expect(f.preview).toHaveCount(0);
    await page.evaluate(()=>{
      const fixture=Object.getOwnPropertyDescriptor(window,'__workflowLocalFileFixture')!.value;
      if(typeof fixture.release!=='function')throw Error('Missing held synthetic read');
      fixture.release();fixture.release=null;fixture.hold=null;
    });
    await expect(f.apply).toHaveCount(0);await expect(f.input).toHaveValue('');
    await f.pick('workflow-fixture-review.txt','first reviewed text');await f.review.click();
    await expect(f.preview).toHaveValue('"first reviewed text"');
    const old=await f.apply.elementHandle();if(!old)throw Error('Expected exact prior Apply control');
    await f.input.fill('Keep existing input');
    await expect(f.preview).toHaveCount(0);await expect(f.choose).toBeDisabled();
    await old.evaluate(el=>(el as HTMLButtonElement).click());await old.dispose();
    await expect(f.input).toHaveValue('Keep existing input');await f.input.fill('');
    await f.pick('workflow-fixture-aba.txt','retire through same-owner view ABA');await f.review.click();
    await expect(f.preview).toHaveValue('"retire through same-owner view ABA"');
    await page.evaluate(async()=>{
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      const original=useAgentStore.getState().view;
      useAgentStore.setState({view:'settings'});useAgentStore.setState({view:original});
    });
    await expect(f.preview).toHaveCount(0);await expect(f.input).toHaveValue('');
    await f.pick('workflow-fixture-owner.txt','retire through session ABA');await f.review.click();
    await expect(f.preview).toHaveValue('"retire through session ABA"');
    await page.evaluate(async({A,B})=>{
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      useAgentStore.setState({currentSessionId:B});useAgentStore.setState({currentSessionId:A});
    },{A,B});
    await expect(f.preview).toHaveCount(0);await expect(f.input).toHaveValue('');
    await f.pick('workflow-fixture-same-record.txt','retire through same-ID record replacement');await f.review.click();
    await expect(f.preview).toHaveValue('"retire through same-ID record replacement"');
    await page.evaluate(async owner=>{
      const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
      const original=useAgentStore.getState().sessions;
      useAgentStore.setState({sessions:original.map((row:{id:string})=>row.id===owner?{...row,title:'Same-ID replacement'}:row)});
      useAgentStore.setState({sessions:original});
    },A);
    await expect(f.preview).toHaveCount(0);await expect(f.input).toHaveValue('');
    // A genuine Apply must not use the stale empty value returned by a
    // reentrant last field read. Mount the instrumentation during the
    // native target capture, after React's capture minted its receipt.
    await f.pick('workflow-fixture-reentrant.txt','must never be inserted');await f.review.click();
    await expect(f.preview).toHaveValue('"must never be inserted"');
    const applying=await f.apply.elementHandle(),field=await f.input.elementHandle();
    if(!applying||!field)throw Error('Missing exact current Apply/input controls');
    try{
      await applying.evaluate(async(button,{field,A})=>{
        if(!(button instanceof HTMLButtonElement)||!(field instanceof HTMLTextAreaElement))throw Error('Missing precise fixture controls');
        const path='/src/store/useAgentStore.ts',{useAgentStore}=await import(path);
        const own=Object.getOwnPropertyDescriptor(field,'value'),native=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
        const get=own?.get??native?.get,set=own?.set??native?.set;
        if(!get||!set||own&&own.configurable!==true)throw Error('Expected inspectable actual controlled textarea');
        const marker={trusted:false,reads:0,injected:false,empty:false,ownerRestored:false};
        Object.defineProperty(button,'__workflowFileApplyMarker',{value:marker,configurable:true});
        const restore=()=>{if(own)Object.defineProperty(field,'value',own);else Reflect.deleteProperty(field,'value');};
        Object.defineProperty(field,'__workflowFileRestoreValue',{value:restore,configurable:true});
        button.addEventListener('click',event=>{
          if(!event.isTrusted)return;marker.trusted=true;
          Object.defineProperty(field,'value',{configurable:true,enumerable:own?.enumerable??false,
            get(){
              const value=get.call(this);marker.reads++;
              // Bubble review reads the field twice, then parent current,
              // re-review twice, parent current, re-review twice, and the
              // final raw controls check. Inject on that ninth raw read.
              if(marker.reads===9){
                marker.empty=value==='';
                const original=useAgentStore.getState().sessions;
                useAgentStore.setState({sessions:original.map((row:{id:string})=>row.id===A?{...row,title:'Reentrant same owner'}:row)});
                useAgentStore.setState({sessions:original});
                marker.ownerRestored=useAgentStore.getState().sessions===original;marker.injected=true;
              }
              return value;
            },
            set(value){set.call(this,value);}});
        },{capture:true,once:true});
      },{field,A});
      await applying.click();
      const marker=await applying.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__workflowFileApplyMarker')?.value);
      expect(marker).toMatchObject({trusted:true,injected:true,empty:true,ownerRestored:true});
      expect(marker.reads).toBeGreaterThanOrEqual(9);
    }finally{
      await field.evaluate(el=>{
        const restore:unknown=Object.getOwnPropertyDescriptor(el,'__workflowFileRestoreValue')?.value;
        if(typeof restore==='function')restore();
        Reflect.deleteProperty(el,'__workflowFileRestoreValue');
      });
      await applying.dispose();await field.dispose();
    }
    await expect(f.preview).toHaveCount(0);await expect(f.input).toHaveValue('');
    // Do not let an imported-file review acknowledge an existing refused
    // paste. The ordinary Keep existing text action must still resolve it.
    await f.pick('workflow-fixture-paste.txt','retire through paste refusal');await f.review.click();
    await expect(f.preview).toHaveValue('"retire through paste refusal"');
    const refused=await f.input.evaluate(el=>{
      const data=new DataTransfer();data.setData('text/plain','x'.repeat(8193));
      const event=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data});
      return !el.dispatchEvent(event)&&event.defaultPrevented;
    });
    expect(refused).toBe(true);
    await expect(f.preview).toHaveCount(0);await expect(f.choose).toBeDisabled();await expect(f.run).toBeDisabled();
    await page.getByRole('button',{name:'Keep existing text',exact:true}).click();await expect(f.choose).toBeEnabled();
    await expect(f.input).toHaveValue('');
    await f.pick('workflow-fixture-old.txt','old file');await f.review.click();
    await expect(f.preview).toHaveValue('"old file"');
    await f.pick('workflow-fixture-new.txt','new file');
    await expect(f.preview).toHaveCount(0);await expect(f.apply).toHaveCount(0);
    await f.review.click();await expect(f.preview).toHaveValue('"new file"');
    await page.getByRole('button',{name:'Add Normalize whitespace',exact:true}).click();
    await expect(f.preview).toHaveCount(0);await expect(f.input).toHaveValue('');
    await expect(f.prompt).toHaveCount(0);await expect(f.run).toBeDisabled();
    expect(await f.snapshot()).toEqual(baseline);expect(f.blocked).toEqual([]);
  });
});
