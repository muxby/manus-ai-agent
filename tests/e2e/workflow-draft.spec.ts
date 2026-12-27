import { expect, test } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

test.describe(() => {
test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
});

test('draw, undo, redo, save and reopen a local workflow through the real editor', async ({ page }) => {
  const open = () => page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const canvas = page.locator('.react-flow__pane');
  const nodes = page.locator('.react-flow__node');
  const edges = page.locator('.react-flow__edge');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });

  await open();
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await expect(page.getByText('Sample diagram · Not saved')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run Now', exact: true })).toBeDisabled();
  await expect(page.getByText(/Scheduling and webhooks aren’t available/)).toBeVisible();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  // HTML drag from the visible palette at a measured screen position.
  const newNode = page.locator('.react-flow__node[data-id^="node_"]');
  const dropStep = async (label: string) => {
    await page.getByRole('complementary', { name: 'Step Library' }).getByText(label, { exact: true }).dragTo(canvas, { targetPosition: { x: 220, y: 100 } });
    await expect(nodes).toHaveCount(3);
    await expect(newNode.getByText(label, { exact: true })).toBeVisible();
    // screenToFlowPosition must put the node at the drop point despite zoom and canvas offsets.
    const originalDrop = await canvas.boundingBox();
    const placedNode = await nodes.last().boundingBox();
    expect(placedNode!.x).toBeCloseTo(originalDrop!.x + 220, 0);
    expect(placedNode!.y).toBeCloseTo(originalDrop!.y + 100, 0);
    await page.getByRole('button', { name: /^fit view$/i }).click();
  };
  const draw = async (sourceHandle: import('@playwright/test').Locator, targetHandle: import('@playwright/test').Locator) => {
    await expect(sourceHandle).toBeInViewport();
    await expect(targetHandle).toBeInViewport();
    // Keep the original Playwright actionability checks, then verify exact
    // unobstructed DOM hits at stable centers rather than XYFlow snapping.
    await sourceHandle.hover();
    await targetHandle.hover();
    const source = (await sourceHandle.elementHandle())!;
    const target = (await targetHandle.elementHandle())!;
    const stableCenters = () => page.evaluate(async ({source,target}) => {
      const center = (element: Element) => {
        const box = element.getBoundingClientRect();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        return {x,y,hit:element.isConnected && document.elementFromPoint(x,y)===element};
      };
      const a=center(source), b=center(target);
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      const nextA=center(source), nextB=center(target);
      if (!a.hit || !b.hit || !nextA.hit || !nextB.hit ||
          a.x!==nextA.x || a.y!==nextA.y || b.x!==nextB.x || b.y!==nextB.y) return null;
      return {sx:nextA.x,sy:nextA.y,tx:nextB.x,ty:nextB.y};
    },{source,target});
    await expect.poll(stableCenters).not.toBeNull();
    const points=await stableCenters();
    if (!points) throw Error('Expected both exact workflow handles under the pointer');
    await page.mouse.move(points.sx,points.sy);
    await page.mouse.down();
    await page.mouse.move(points.tx,points.ty,{steps:14});
    await page.mouse.up();
  };

  // Preserve the original attempted wire: a second Text input leading to
  // the already occupied Word count input. It is invalid under the same
  // existing rules as the manual connection form, not a valid diagram edit.
  await dropStep('Text input');
  await expect(nodes.filter({ has: page.getByText('Text input', { exact: true }) })).toHaveCount(2);
  await draw(newNode.locator('.source'),nodes.filter({hasText:'Word count'}).locator('.target'));
  const rejected=page.getByRole('status').filter({hasText:'That input already has a connection.'});
  await expect(rejected).toHaveText('That input already has a connection. Remove it before adding another.');
  await expect(edges).toHaveCount(1);
  // A selection is not a canonical diagram edit, so it retains the notice.
  await newNode.click();
  await expect(rejected).toHaveText('That input already has a connection. Remove it before adding another.');
  await expect(edges).toHaveCount(1);
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBeNull();
  // One Undo removes the added node, not a refused wire's phantom edit.
  await undo.click();
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await expect(page.getByText('Sample diagram · Not saved',{exact:true})).toBeVisible();
  await expect(rejected).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(1);
  await expect(page.getByText('Unsaved changes',{exact:true})).toBeVisible();
  await expect(rejected).toHaveCount(0);
  await undo.click();
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await expect(page.getByText('Sample diagram · Not saved',{exact:true})).toBeVisible();
  await expect(rejected).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBeNull();

  // Draw a legitimate new fork from the original Text input's ordinary
  // output to a newly added Normalize whitespace step's unoccupied input.
  await dropStep('Normalize whitespace');
  await expect(nodes.filter({has:page.getByText('Text input',{exact:true})})).toHaveCount(1);
  await draw(nodes.filter({hasText:'Text input'}).locator('.source'),newNode.locator('.target'));
  await expect(edges).toHaveCount(2);
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await undo.click();
  await expect(edges).toHaveCount(1);
  await undo.click();
  await expect(nodes).toHaveCount(2);
  await expect(page.getByText('Sample diagram · Not saved')).toBeVisible();
  await redo.click();
  await expect(nodes).toHaveCount(3);
  await redo.click();
  await expect(edges).toHaveCount(2);

  // Deleting a node and its incident edge is one undoable edit.
  await newNode.click();
  await page.keyboard.press('Backspace');
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await undo.click();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(2);

  // A movement made of many pointer events is only one history entry.
  const nodeElement = newNode.getByText('Normalize whitespace', { exact: true });
  await nodeElement.hover();
  const original = (await nodeElement.boundingBox())!;
  await page.mouse.move(original.x + 15, original.y + 5);
  await page.mouse.down();
  await page.mouse.move(original.x + 90, original.y + 75, { steps: 20 });
  await page.mouse.up();
  expect((await nodeElement.boundingBox())!.x).toBeGreaterThan(original.x + 40);
  await undo.click();
  expect((await nodeElement.boundingBox())!.x).toBeCloseTo(original.x, 0);

  const newId = await newNode.getAttribute('data-id');
  expect(newId).toMatch(/^node_/);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
  const saved = await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workflow-draft')!));
  expect(saved.edges).toHaveLength(2);
  expect(saved.edges).toEqual([
    expect.objectContaining({source:'1',target:'2',sourceHandle:null,targetHandle:null}),
    expect.objectContaining({source:'1',target:newId,sourceHandle:null,targetHandle:null}),
  ]);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await open();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(2);
  await expect(page.getByText('Saved on this device')).toBeVisible();

  await page.reload();
  await open();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(2);
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await expect(undo).toBeDisabled();
});

test('recover from a corrupt workflow draft without silently replacing it', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('manus-workflow-draft', '{invalid'));
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await expect(page.getByText('Could not read the saved draft. Showing the sample diagram.')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBe('{invalid');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
});


test('reject an oversized stored diagram, never run it, and clear only on confirmation', async ({ page }) => {
  const rejectedSize = 256 * 1024 + 1;
  await page.evaluate(size => {
    localStorage.setItem('manus-workflow-draft', ' '.repeat(size));
    localStorage.setItem('unrelated-draft-canary', 'keep');
  }, rejectedSize);
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const clear = page.getByRole('button', { name: 'Clear unreadable draft', exact: true });
  await expect(page.getByText('Could not read the saved draft. Showing the sample diagram.')).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await expect(page.getByLabel('Input text', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Run Now', exact: true })).toBeDisabled();
  await expect(page.getByRole('dialog', { name: 'Permission Required', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft')!.length)).toBe(rejectedSize);
  page.once('dialog', dialog => dialog.dismiss());
  await clear.click();
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft')!.length)).toBe(rejectedSize);

  // Clear never resets unsaved edits to the open diagram.
  await page.getByRole('complementary', { name: 'Step Library' }).getByText('Parallel Form', { exact: true })
    .dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 220, y: 100 } });
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  page.once('dialog', dialog => dialog.accept());
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('unrelated-draft-canary'))).toBe('keep');
  await expect(page.getByRole('button', { name: 'Run Now', exact: true })).toBeDisabled();
});

test('a rejected draft recovery never deletes or replaces another valid saved diagram', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('manus-workflow-draft', '{bad'));
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const valid = JSON.stringify({
    version:1, nodes:[
      {id:'a',type:'UserMessage',position:{x:50,y:50},data:{label:'Input'}},
      {id:'b',type:'CreateSlug',position:{x:50,y:200},data:{label:'Slug'}},
    ], edges:[{id:'ab',source:'a',target:'b'}],
  });
  await page.evaluate(json => localStorage.setItem('manus-workflow-draft', json), valid);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Clear unreadable draft', exact: true }).click();
  await expect(page.getByText(/saved draft has changed/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBe(valid);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBe(valid);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(page.locator('.react-flow__node').filter({ hasText:'Create slug' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Run Now', exact: true })).toBeDisabled();
});


test('preserve a different diagram version through stale Save and explicit Reload, then restore a compatible conditional draft inertly', async ({ page }) => {
  const key='manus-workflow-draft';
  const compatible=(literal:string)=>JSON.stringify({version:1,nodes:[
    {id:'input',type:'UserMessage',position:{x:250,y:50},data:{label:'Input'}},
    {id:'condition',type:'Condition',position:{x:250,y:180},data:{label:'Condition',conditionLiteral:literal}},
    {id:'matched',type:'NormalizeWhitespace',position:{x:50,y:320},data:{label:'Match'}},
    {id:'otherwise',type:'CreateSlug',position:{x:450,y:320},data:{label:'Otherwise'}},
  ],edges:[
    {id:'root',source:'input',target:'condition'},
    {id:'m',source:'condition',sourceHandle:'match',target:'matched'},
    {id:'o',source:'condition',sourceHandle:'otherwise',target:'otherwise'},
  ]});
  const original=compatible('urgent');
  const future=JSON.stringify({version:2,opaque:{private:'future-version-private-canary'}});
  await page.evaluate(({key,original})=>localStorage.setItem(key,original),{key,original});
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const save=page.getByRole('button',{name:'Save',exact:true});
  const reload=page.getByRole('button',{name:'Reload saved diagram',exact:true});
  const clear=page.getByRole('button',{name:'Clear unreadable draft',exact:true});
  const input=page.getByLabel('Input text',{exact:true});
  const literal=page.getByLabel('Condition literal 1',{exact:true});
  await expect(literal).toHaveValue('urgent');
  await literal.fill('open edit');
  await input.fill('open run text');
  await page.evaluate(({key,future})=>localStorage.setItem(key,future),{key,future});
  // Same-window change fires no storage event. Save must still recheck.
  await save.click();
  await expect(page.getByText(/saved workflow uses a different diagram version/)).toBeVisible();
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(future);
  await expect(save).toBeDisabled();
  await expect(clear).toHaveCount(0);

  page.once('dialog',d=>d.accept());
  await reload.click();
  await expect(save).toBeDisabled();
  await expect(clear).toHaveCount(0);
  await expect(reload).toBeVisible();
  await expect(literal).toHaveValue('open edit');
  await expect(input).toHaveValue('open run text');
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(future);
  await expect(page.getByText('future-version-private-canary',{exact:false})).toHaveCount(0);

  // A new compatible version can be restored only after explicit Reload.
  const replacement=compatible('new condition');
  await page.evaluate(({key,replacement})=>localStorage.setItem(key,replacement),{key,replacement});
  await expect(save).toBeDisabled();
  page.once('dialog',d=>d.accept());
  await reload.click();
  await expect(literal).toHaveValue('new condition');
  await expect(input).toHaveValue('');
  await expect(save).toBeEnabled();
  await expect(reload).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Run Now',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeDisabled();
  await expect(page.getByRole('dialog',{name:'Permission Required',exact:true})).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(replacement);
});

test('build and run a workflow using accessible Add and Connect controls without dragging', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  const library = page.getByRole('complementary', { name: 'Step Library' });
  const add = library.getByRole('button', { name: 'Add Normalize whitespace', exact: true });
  await add.focus();
  await expect(add).toBeFocused();
  await add.press('Enter');
  const nodes = page.locator('.react-flow__node'), edges = page.locator('.react-flow__edge');
  await expect(nodes).toHaveCount(3);
  await expect(nodes.getByText('Normalize whitespace', { exact: true })).toHaveCount(1);

  const open = page.getByRole('button', { name: 'Connect steps', exact: true });
  await open.focus();
  await open.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Connect steps', exact: true });
  await expect(dialog).toBeVisible();
  const from = dialog.getByRole('combobox', { name: 'From step', exact: true });
  const to = dialog.getByRole('combobox', { name: 'To step', exact: true });
  await expect(from).toHaveAccessibleName('From step');
  await expect(to).toHaveAccessibleName('To step');
  // Explicit labels must stay independent of their option text as well.
  await expect(dialog.getByLabel('From step', { exact: true })).toHaveCount(1);
  await expect(dialog.getByLabel('To step', { exact: true })).toHaveCount(1);
  const submit = dialog.getByRole('button', { name: 'Add connection', exact: true });
  await expect(submit).toBeDisabled();
  await from.selectOption('1');
  const newNodeId = await to.getByRole('option', { name: /Normalize whitespace/ }).getAttribute('value');
  expect(newNodeId).toBeTruthy();
  await to.selectOption(newNodeId!);
  await expect(submit).toBeEnabled();
  await submit.focus();
  await submit.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(edges).toHaveCount(2);
  await expect(page.getByText('Unsaved changes')).toBeVisible();

  // The same connection cannot be added twice; dismissing keeps the exact graph.
  await open.press('Enter');
  await from.selectOption('1');
  await to.selectOption(newNodeId!);
  await expect(dialog.getByText(/already connected/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(edges).toHaveCount(2);

  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  await input.fill('  one   two  three ');
  await expect(run).toBeEnabled();
  await run.press('Enter');
  const approval = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  await expect(approval.getByText('Utility.wordCount', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Final branch results', { exact: true })).toHaveCount(0);
  await approval.getByRole('button', { name: /^Allow once/ }).click();
  await expect(approval.getByText('Workflow.normalizeWhitespace', { exact: true })).toBeVisible();
  await approval.getByRole('button', { name: /^Allow once/ }).click();
  const outputs = page.getByLabel('Final branch results', { exact: true });
  await expect(outputs.locator('section').nth(0)).toHaveText(/Word count: 3/);
  const branchText = outputs.locator('section').nth(1).getByRole('textbox', { name: 'Final branch text for step 2', exact: true });
  await expect(branchText).toBeVisible();
  await expect(branchText).toHaveValue('one two three');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(2);
  await expect(input).toHaveValue('');
  await expect(outputs).toHaveCount(0);
  expect(posts).toEqual([]);
});


test('remove named conditional connections or whole steps by keyboard, then undo, redo and explicitly save', async ({ page }) => {
  const key='manus-workflow-draft';
  const raw=JSON.stringify({version:1,nodes:[
    {id:'input',type:'UserMessage',position:{x:250,y:50},data:{label:'Input'}},
    {id:'condition',type:'Condition',position:{x:250,y:170},data:{label:'Condition',conditionLiteral:'urgent'}},
    {id:'matched',type:'NormalizeWhitespace',position:{x:50,y:310},data:{label:'Match'}},
    {id:'other',type:'CreateSlug',position:{x:450,y:310},data:{label:'Otherwise'}},
  ],edges:[
    {id:'root',source:'input',target:'condition'},
    {id:'match',source:'condition',sourceHandle:'match',target:'matched'},
    {id:'otherwise',source:'condition',sourceHandle:'otherwise',target:'other'},
  ]});
  const posts:string[]=[];
  page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key,raw});
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const summary=page.getByText('Remove steps or connections',{exact:true});
  await summary.focus();
  await summary.press('Enter');
  const select=page.getByRole('combobox',{name:'Item to remove',exact:true});
  await expect(select).toBeVisible();
  await expect(select).toHaveAccessibleName('Item to remove');
  await expect(page.getByLabel('Item to remove',{exact:true})).toHaveCount(1);
  const remove=page.getByRole('button',{name:'Remove selected item',exact:true});
  const undo=page.getByRole('button',{name:'Undo',exact:true});
  const redo=page.getByRole('button',{name:'Redo',exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const nodes=page.locator('.react-flow__node'), edges=page.locator('.react-flow__edge');
  await page.getByLabel('Input text',{exact:true}).fill('urgent note');
  await expect(run).toBeEnabled();
  await expect(remove).toBeDisabled();
  await expect(select.getByRole('option',{name:/Match output/})).toHaveAttribute('value','edge:match');
  await select.selectOption('edge:match');
  await expect(page.getByText('Remove only this connection. You can undo this edit.',{exact:true})).toBeVisible();
  await remove.focus();
  await remove.press('Enter');
  await expect(summary).toBeFocused();
  await expect(nodes).toHaveCount(4);
  await expect(edges).toHaveCount(2);
  await expect(run).toBeDisabled();
  await expect(select).toHaveValue('');
  await expect(remove).toBeDisabled();
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(raw);

  await undo.click();
  await expect(edges).toHaveCount(3);
  await expect(run).toBeEnabled();
  await redo.click();
  await expect(edges).toHaveCount(2);
  await expect(run).toBeDisabled();
  await undo.click();
  await expect(edges).toHaveCount(3);

  // A different diagram edit invalidates an old removal choice, even after Undo.
  await select.selectOption('node:condition');
  await page.getByRole('button',{name:'Add Word count',exact:true}).click();
  await expect(nodes).toHaveCount(5);
  await expect(select).toHaveValue('');
  await expect(remove).toBeDisabled();
  await undo.click();
  await expect(nodes).toHaveCount(4);
  await expect(select).toHaveValue('');
  await select.selectOption('node:condition');
  await expect(page.getByText('Remove this step and 3 connected arrows. You can undo this edit.',{exact:true})).toBeVisible();
  await remove.focus();
  await remove.press('Enter');
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(0);
  await undo.click();
  await expect(nodes).toHaveCount(4);
  await expect(edges).toHaveCount(3);
  await expect(page.getByLabel('Condition literal 1',{exact:true})).toHaveValue('urgent');
  await expect(run).toBeEnabled();
  await redo.click();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(raw);

  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.reload();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(0);
  await expect(page.getByLabel('Input text',{exact:true})).toHaveValue('');
  await expect(run).toBeDisabled();
  await expect(page.getByRole('dialog',{name:'Permission Required',exact:true})).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('two open workflow editors preserve unsaved edits and reject overwriting a newer saved diagram', async ({ page }) => {
  const open = page.getByRole('button', {name:'Workflows',exact:true});
  await open.click();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await page.getByRole('button',{name:'Add Normalize whitespace',exact:true}).click();
  const ours = page.locator('.react-flow__node');
  await expect(ours.getByText('Normalize whitespace',{exact:true})).toHaveCount(1);
  const input = page.getByLabel('Input text',{exact:true});
  await input.fill('unsaved run text');

  const other = await page.context().newPage();
  try {
    await other.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin ? route.continue():route.abort());
    await other.goto(url);
    const skip=other.getByRole('button',{name:/skip setup/i});
    if(await skip.isVisible()) await skip.click();
    await other.getByRole('button',{name:'Workflows',exact:true}).click();
    await other.getByRole('button',{name:'Add Create slug',exact:true}).click();
    await other.getByRole('button',{name:'Save',exact:true}).click();
    await expect(other.getByText('Saved on this device')).toBeVisible();
    const latest = await other.evaluate(()=>localStorage.getItem('manus-workflow-draft'));
    expect(latest).toContain('CreateSlug');
    expect(latest).not.toContain('NormalizeWhitespace');

    // The first window sees the real cross-tab storage event but keeps its draft.
    const reload = page.getByRole('button',{name:'Reload saved diagram',exact:true});
    await expect(reload).toBeVisible();
    await expect(ours.getByText('Normalize whitespace',{exact:true})).toHaveCount(1);
    await page.getByRole('button',{name:'Save',exact:true}).click();
    await expect(page.getByText(/saved draft has changed/)).toBeVisible();
    expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe(latest);

    page.once('dialog',dialog=>dialog.dismiss());
    await reload.click();
    await expect(ours.getByText('Normalize whitespace',{exact:true})).toHaveCount(1);
    await expect(input).toHaveValue('unsaved run text');

    page.once('dialog',dialog=>dialog.accept());
    await reload.click();
    await expect(reload).toHaveCount(0);
    await expect(ours.getByText('Create slug',{exact:true})).toHaveCount(1);
    await expect(ours.getByText('Normalize whitespace',{exact:true})).toHaveCount(0);
    await expect(input).toHaveValue('');
    await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeDisabled();
    await expect(page.getByRole('button',{name:'Run Now',exact:true})).toBeDisabled();
    await expect(page.getByRole('dialog',{name:'Permission Required',exact:true})).toHaveCount(0);
    await expect(page.getByText('Saved on this device')).toBeVisible();
    expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe(latest);
  } finally { await other.close(); }
});

test('an unreadable newer stored draft is not silently overwritten or loaded over current edits', async ({ page }) => {
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByRole('button',{name:'Add Normalize whitespace',exact:true}).click();
  await page.evaluate(()=>localStorage.setItem('manus-workflow-draft','{new invalid'));
  // Same-window writes do not emit a storage event; Save still rechecks.
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText(/saved draft has changed/)).toBeVisible();
  const reload=page.getByRole('button',{name:'Reload saved diagram',exact:true});
  await expect(reload).toBeVisible();
  page.once('dialog',dialog=>dialog.accept());
  await reload.click();
  await expect(page.getByText('The latest saved draft is unreadable. Your open diagram is unchanged.')).toBeVisible();
  await expect(page.locator('.react-flow__node').getByText('Normalize whitespace',{exact:true})).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Clear unreadable draft',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe('{new invalid');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toContain('NormalizeWhitespace');
  await expect(page.getByRole('dialog',{name:'Permission Required',exact:true})).toHaveCount(0);
});

test('named local workflow presets save inert copies, reject stale selections and load only on an explicit editor action', async ({page})=>{
  const posts:string[]=[];
  page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const open=page.getByRole('button',{name:'Workflow presets',exact:true});
  const dialog=page.getByRole('dialog',{name:'Workflow presets',exact:true});
  const name=dialog.getByRole('textbox',{name:'Preset name',exact:true});
  const chooser=dialog.getByRole('combobox',{name:'Saved preset',exact:true});
  const save=dialog.getByRole('button',{name:'Save new preset',exact:true});
  const load=dialog.getByRole('button',{name:'Load preset into editor',exact:true});
  const remove=dialog.getByRole('button',{name:'Remove selected preset',exact:true});
  const nodes=page.locator('.react-flow__node'),edges=page.locator('.react-flow__edge');
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const key='manus-workflow-presets-v1';
  const draft='manus-workflow-draft';
  await input.fill('private-preset-run-canary');
  await open.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('No presets saved on this device.')).toBeVisible();
  await expect(page.locator('#workflow-run-text')).toBeDisabled();
  await name.fill('Word count template');
  await save.click();
  await expect(dialog.getByText(/Preset copy saved on this device/)).toBeVisible();
  const first=await page.evaluate(key=>localStorage.getItem(key)!,key);
  expect(first).not.toContain('private-preset-run-canary');
  expect(await page.evaluate(key=>localStorage.getItem(key),draft)).toBeNull();
  await dialog.getByRole('button',{name:'Close presets',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(input).toHaveValue('private-preset-run-canary');

  // Save a second inert/incomplete distinct diagram without replacing the first.
  await page.getByRole('button',{name:'Add Normalize whitespace',exact:true}).click();
  await expect(nodes).toHaveCount(3);
  await open.click();
  await name.fill('Unconnected sketch');
  await save.click();
  await expect(chooser.getByRole('option',{name:'Word count template',exact:true})).toHaveCount(1);
  await expect(chooser.getByRole('option',{name:'Unconnected sketch',exact:true})).toHaveCount(1);
  await chooser.selectOption('Word count template');
  await expect(dialog.getByText(/2 nodes · 1 connection/)).toBeVisible();
  await load.click();
  await expect(dialog).toHaveCount(0);
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(run).toBeDisabled();
  await expect(approval).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),draft)).toBeNull();
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(nodes).toHaveCount(3);
  await open.click();
  await chooser.selectOption('Word count template');
  await load.click();
  await expect(nodes).toHaveCount(2);

  // A user must explicitly start and approve the existing manual run.
  await input.fill('three safe words');
  await run.click();
  await expect(approval.getByText('Utility.wordCount',{exact:true})).toBeVisible();
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText('Word count: 3',{exact:true})).toBeVisible();

  // Replace library in the same window (no storage event). A selected stale
  // item must not load, remove or save over the latest exact library.
  await open.click();
  await chooser.selectOption('Word count template');
  const latest=JSON.stringify({version:1,entries:[{name:'Fresh repeat',diagram:JSON.stringify({
    version:1,nodes:[
      {id:'root',type:'UserMessage',position:{x:100,y:50},data:{label:'Input'}},
      {id:'loop',type:'Loop',position:{x:100,y:180},data:{label:'Repeat',repeatCount:2}},
    ],edges:[{id:'link',source:'root',target:'loop'}],
  })}]});
  await page.evaluate(({key,latest})=>localStorage.setItem(key,latest),{key,latest});
  await load.click();
  await expect(dialog.getByRole('alert')).toContainText('Saved presets changed');
  await expect(chooser).toHaveValue('');
  await expect(chooser.getByRole('option',{name:'Fresh repeat',exact:true})).toHaveCount(1);
  await expect(nodes.getByText('Word count',{exact:true})).toHaveCount(1);
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(latest);
  await chooser.selectOption('Fresh repeat');
  await load.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('combobox',{name:'Total copies 1',exact:true})).toHaveValue('2');
  await expect(input).toHaveValue('');
  await expect(page.getByText('Word count: 3',{exact:true})).toHaveCount(0);
  await expect(run).toBeDisabled();
  await expect(approval).toHaveCount(0);

  await open.click();
  await chooser.selectOption('Fresh repeat');
  page.once('dialog',d=>d.accept());
  await remove.click();
  await expect(dialog.getByText('No presets saved on this device.')).toBeVisible();
  await dialog.getByRole('button',{name:'Close presets',exact:true}).click();
  await expect(nodes.getByText('Repeat text (fixed count)',{exact:true})).toHaveCount(1);
  expect(await page.evaluate(key=>localStorage.getItem(key),draft)).toBeNull();
  expect(posts).toEqual([]);
});

test('insert a named linear preset as visible steps, with stale selection protection and fresh manual approvals', async ({page})=>{
  const posts:string[]=[];
  page.on('request',request=>{if(request.method()==='POST')posts.push(request.url());});
  const draftKey='manus-workflow-draft',presetsKey='manus-workflow-presets-v1';
  const current=JSON.stringify({version:1,nodes:[
    {id:'input',type:'UserMessage',position:{x:250,y:50},data:{label:'Input'}},
    {id:'normalize',type:'NormalizeWhitespace',position:{x:250,y:180},data:{label:'Normalize'}},
  ],edges:[{id:'base',source:'input',target:'normalize'}]});
  const library=(count:number)=>JSON.stringify({version:1,entries:[{name:'Repeat and count',diagram:JSON.stringify({
    version:1,nodes:[
      {id:'sourceRoot',type:'UserMessage',position:{x:100,y:50},data:{label:'Input'}},
      {id:'sourceRepeat',type:'Loop',position:{x:100,y:170},data:{label:'Repeat',repeatCount:count}},
      {id:'sourceCount',type:'ToolCall',position:{x:100,y:300},data:{label:'Count'}},
    ],edges:[{id:'s1',source:'sourceRoot',target:'sourceRepeat'},{id:'s2',source:'sourceRepeat',target:'sourceCount'}],
  })}]});
  const initial=library(3);
  await page.evaluate(({draftKey,presetsKey,current,initial})=>{
    localStorage.setItem(draftKey,current);localStorage.setItem(presetsKey,initial);
  },{draftKey,presetsKey,current,initial});
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const open=page.getByRole('button',{name:'Workflow presets',exact:true});
  const dialog=page.getByRole('dialog',{name:'Workflow presets',exact:true});
  const choose=dialog.getByRole('combobox',{name:'Saved preset',exact:true});
  const anchor=dialog.getByRole('combobox',{name:'Insert after text output',exact:true});
  const insert=dialog.getByRole('button',{name:'Insert preset steps',exact:true});
  const nodes=page.locator('.react-flow__node'),edges=page.locator('.react-flow__edge');
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const undo=page.getByRole('button',{name:'Undo',exact:true});
  const redo=page.getByRole('button',{name:'Redo',exact:true});
  await input.fill('private-insert-run-canary');
  await open.click();
  await choose.selectOption('Repeat and count');
  await expect(anchor).toHaveAccessibleName('Insert after text output');
  await expect(insert).toBeDisabled();
  await anchor.selectOption('normalize');
  await expect(dialog.getByText(/Ready to insert 2 visible step\(s\) and 3 planned operation\(s\)/)).toBeVisible();
  await insert.click();
  await expect(dialog).toHaveCount(0);
  await expect(nodes).toHaveCount(4);
  await expect(edges).toHaveCount(3);
  await expect(nodes.getByText('Repeat text (fixed count)',{exact:true})).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(run).toBeDisabled();
  await expect(approval).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),draftKey)).toBe(current);
  expect(await page.evaluate(key=>localStorage.getItem(key),presetsKey)).toBe(initial);
  await undo.click();
  await expect(nodes).toHaveCount(2);
  await redo.click();
  await expect(nodes).toHaveCount(4);
  await input.fill('  two   words ');
  await run.click();
  await expect(approval.getByText('Workflow.normalizeWhitespace',{exact:true})).toBeVisible();
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(approval.getByText(/Copy 2 of 3\./)).toBeVisible();
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(approval.getByText(/Copy 3 of 3\./)).toBeVisible();
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(approval.getByText('Utility.wordCount',{exact:true})).toBeVisible();
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText('Word count: 6',{exact:true})).toBeVisible();

  // Same-window replacement has no storage event; the exact stale preset
  // must be rejected before insertion even though its name is unchanged.
  await undo.click();
  await expect(nodes).toHaveCount(2);
  await open.click();
  await choose.selectOption('Repeat and count');
  await anchor.selectOption('normalize');
  await expect(insert).toBeEnabled();
  const latest=library(2);
  await page.evaluate(({key,latest})=>localStorage.setItem(key,latest),{key:presetsKey,latest});
  await insert.click();
  await expect(dialog.getByRole('alert')).toContainText('Saved presets changed');
  await expect(choose).toHaveValue('');
  await expect(nodes).toHaveCount(2);
  expect(await page.evaluate(key=>localStorage.getItem(key),presetsKey)).toBe(latest);
  await choose.selectOption('Repeat and count');
  await anchor.selectOption('normalize');
  await expect(dialog.getByText(/Ready to insert 2 visible step\(s\) and 2 planned operation\(s\)/)).toBeVisible();
  await insert.click();
  await expect(nodes).toHaveCount(4);
  await expect(page.getByRole('combobox',{name:'Total copies 1',exact:true})).toHaveValue('2');
  await expect(input).toHaveValue('');
  await expect(approval).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),draftKey)).toBe(current);
  expect(posts).toEqual([]);
});
});

test.describe(() => {
  test.use({ serviceWorkers: 'block' });
test('Close protects temporary workflow input and results without persisting them, independently of diagram changes', async ({page,context})=>{
  const blocked:string[]=[];
  const origin=new URL(url).origin;
  // The new case owns its full navigation and every page in its fresh
  // context. No legacy page route can bypass this fallback or API refusal.
  await context.route('**/*',route=>{
    const request=route.request(), target=new URL(request.url());
    if(target.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    blocked.push(request.method()+' '+target.origin+target.pathname);return route.abort();
  });
  await page.goto(url);
  await page.getByRole('button',{name:/skip setup/i}).click();
  const open=page.getByRole('button',{name:'Workflows',exact:true});
  await open.click();
  const close=page.getByRole('button',{name:'Close',exact:true});
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const result=page.getByText('Word count: 3',{exact:true});
  const nodes=page.locator('.react-flow__node'),edges=page.locator('.react-flow__edge');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText('Saved on this device',{exact:true})).toBeVisible();
  const saved=await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'));
  expect(saved).not.toBeNull();
  const canary='close-guard-canary three words';
  const assertPrivate=async()=>{
    expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBe(saved);
    expect(await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]))).not.toContain('close-guard-canary');
    expect(blocked).toEqual([]);
  };
  const dialogs:{type:string;message:string}[]=[];
  let accept=false;
  page.on('dialog',async dialog=>{
    dialogs.push({type:dialog.type(),message:dialog.message()});
    if(accept)await dialog.accept();else await dialog.dismiss();
  });
  const confirmClose=async(message:string,allow:boolean)=>{
    accept=allow;
    const before=dialogs.length;
    await close.click();
    expect(dialogs.slice(before)).toEqual([{type:'confirm',message}]);
  };
  const inputMessage='Discard this workflow’s temporary run input and results? Run text is not saved.';
  const dirtyMessage='Discard unsaved changes to this workflow?';
  const combinedMessage='Discard unsaved changes to this workflow and its temporary run input and results? Run text is not saved.';

  // A successful local run does not save its input or result. Refusing to
  // close must preserve both and must not ask for any new operation.
  await input.fill(canary);
  await run.click();
  await expect(approval).toBeVisible();
  await expect(close).toBeDisabled();
  await approval.getByRole('button',{name:/^Allow once/}).click();
  await expect(result).toBeVisible();
  await expect(approval).toHaveCount(0);
  await confirmClose(inputMessage,false);
  await expect(input).toHaveValue(canary);
  await expect(result).toBeVisible();
  await expect(run).toBeEnabled();
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await expect(approval).toHaveCount(0);
  await assertPrivate();
  await confirmClose(inputMessage,true);
  await expect(open).toBeVisible();
  await open.click();
  await expect(input).toHaveValue('');
  await expect(result).toHaveCount(0);
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await expect(page.getByText('Saved on this device',{exact:true})).toBeVisible();
  await assertPrivate();

  // Whitespace cannot run but is still exact temporary input, not blank.
  const whitespace=' \t ';
  await input.fill(whitespace);
  await expect(run).toBeDisabled();
  await confirmClose(inputMessage,false);
  await expect(input).toHaveValue(whitespace);
  await input.fill('');

  // The original dirty-diagram confirmation still protects diagram-only
  // edits. Filling run text then requires the combined warning.
  await page.getByRole('button',{name:'Add Normalize whitespace',exact:true}).click();
  await expect(nodes).toHaveCount(3);
  await expect(page.getByText('Unsaved changes',{exact:true})).toBeVisible();
  await confirmClose(dirtyMessage,false);
  await expect(nodes).toHaveCount(3);
  await expect(input).toHaveValue('');
  await input.fill(canary);
  await confirmClose(combinedMessage,false);
  await expect(nodes).toHaveCount(3);
  await expect(input).toHaveValue(canary);
  await assertPrivate();
  await confirmClose(combinedMessage,true);
  await expect(open).toBeVisible();
  await open.click();
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(result).toHaveCount(0);
  await expect(run).toBeDisabled();
  await expect(approval).toHaveCount(0);
  await assertPrivate();

  // An unchanged saved diagram with genuinely blank input closes directly.
  const beforeBlank=dialogs.length;
  await close.click();
  await expect(open).toBeVisible();
  expect(dialogs).toHaveLength(beforeBlank);
  await assertPrivate();
});
});
