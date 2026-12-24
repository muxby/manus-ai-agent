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
  await expect(page.getByText('Workflow cancelled. No result was produced.')).toBeVisible();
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
  await page.getByRole('complementary', { name: 'Step Library' }).getByText('Loop', { exact: true })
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

test('an unsupported step is visible but prevents execution before permission is requested', async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await page.getByLabel('Input text', { exact: true }).fill('test input');
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  await expect(run).toBeEnabled();
  await page.getByText('Loop', { exact: true }).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 220, y: 100 } });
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
  await expect(output).toHaveText('field-notes-for-tuesday');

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
      expect(await output.textContent()).toBe('Field notes Tuesday\nfield-notes-tuesday');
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
      await expect.poll(()=>output.textContent()).toBe('Alpha\nalpha\nنقطة\n🙂');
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
      await expect.poll(()=>output.textContent()).toBe('private-run-canary [x].*  \n[x].* two');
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
