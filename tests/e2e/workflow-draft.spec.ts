import { expect, test } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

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

  // HTML drag from the visible palette, then add a connection between actual handles.
  await page.getByRole('complementary', { name: 'Step Library' }).getByText('Text input', { exact: true }).dragTo(canvas, { targetPosition: { x: 220, y: 100 } });
  await expect(nodes).toHaveCount(3);
  await expect(nodes.filter({ has: page.getByText('Text input', { exact: true }) })).toHaveCount(2);
  // screenToFlowPosition must put the node at the drop point despite zoom and canvas offsets.
  const originalDrop = await canvas.boundingBox();
  const placedNode = await nodes.last().boundingBox();
  expect(placedNode!.x).toBeCloseTo(originalDrop!.x + 220, 0);
  expect(placedNode!.y).toBeCloseTo(originalDrop!.y + 100, 0);
  await page.getByRole('button', { name: /^fit view$/i }).click();
  const newNode = page.locator('.react-flow__node[data-id^="node_"]');
  const sourceHandle = newNode.locator('.source');
  const targetHandle = nodes.filter({ hasText: 'Word count' }).locator('.target');
  await expect(sourceHandle).toBeInViewport();
  await expect(targetHandle).toBeInViewport();
  // Playwright waits for the fit animation to stabilize before the pointer moves.
  await sourceHandle.hover();
  await targetHandle.hover();
  const a = (await sourceHandle.boundingBox())!;
  const b = (await targetHandle.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 14 });
  await page.mouse.up();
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
  const nodeElement = newNode.getByText('Text input', { exact: true });
  await nodeElement.hover();
  const original = (await nodeElement.boundingBox())!;
  await page.mouse.move(original.x + 15, original.y + 5);
  await page.mouse.down();
  await page.mouse.move(original.x + 90, original.y + 75, { steps: 20 });
  await page.mouse.up();
  expect((await nodeElement.boundingBox())!.x).toBeGreaterThan(original.x + 40);
  await undo.click();
  expect((await nodeElement.boundingBox())!.x).toBeCloseTo(original.x, 0);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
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
  await page.getByRole('complementary', { name: 'Step Library' }).getByText('Loop', { exact: true })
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
  await expect(outputs.locator('section').nth(1).locator('pre')).toHaveText('one two three');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(nodes).toHaveCount(3);
  await expect(edges).toHaveCount(2);
  await expect(input).toHaveValue('');
  await expect(outputs).toHaveCount(0);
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
