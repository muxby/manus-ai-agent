import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const fixture = {
  version: 1,
  nodes: [
    { id: 'input', type: 'UserMessage', data: { label: 'Text input' }, position: { x: 250, y: 50 } },
    { id: 'slug', type: 'CreateSlug', data: { label: 'Create slug' }, position: { x: 250, y: 160 } },
  ],
  edges: [{ id: 'input-slug', source: 'input', target: 'slug' }],
};
const open = async page => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
};

test('transfer only a local diagram, reject unsafe files, replace with Undo, then manually run after consent', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await open(page);
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const permission = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  const transfer = page.getByRole('button', { name: 'Transfer diagram' });
  const dialog = page.getByRole('dialog', { name: 'Transfer diagram', exact: true });
  await input.fill('private test run text');
  await run.click();
  await permission.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.getByText('Word count: 4')).toBeVisible();
  await transfer.click();
  const exported = await dialog.getByLabel('Diagram JSON').inputValue();
  expect(exported).not.toContain('private test');
  expect(exported).not.toContain('Word count: 4');
  expect(Object.keys(JSON.parse(exported)).sort()).toEqual(['edges', 'nodes', 'version']);
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download JSON' }).click()]);
  expect(download.suggestedFilename()).toBe('manus-workflow.json');
  expect(await readFile((await download.path())!, 'utf8')).toBe(exported);
  await dialog.getByRole('button', { name: 'Import JSON' }).click();
  const paste = dialog.getByLabel('JSON to import');
  const replace = dialog.getByRole('button', { name: 'Replace diagram' });
  await paste.fill(JSON.stringify({ ...fixture, execute: true }));
  await expect(dialog.getByRole('alert')).toHaveText(/Invalid workflow diagram/);
  await expect(replace).toBeDisabled();
  await dialog.getByLabel('Choose JSON file').setInputFiles({
    name: 'too-big.json', mimeType: 'application/json', buffer: Buffer.alloc(256 * 1024 + 1, 32),
  });
  await expect(dialog.getByText(/at most 256 KiB/)).toBeVisible();
  await expect(replace).toBeDisabled();
  await dialog.getByLabel('Choose JSON file').setInputFiles({
    name: 'valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(dialog.getByText(/Valid diagram: 2 nodes, 1 connections/)).toBeVisible();
  await expect(replace).toBeEnabled();
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Word count' })).toHaveCount(1);
  await expect(permission).toHaveCount(0);
  await replace.click();
  await expect(dialog).toBeHidden();
  const nodes = page.locator('.react-flow__node');
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(run).toBeDisabled();
  await expect(page.getByText('Word count: 4')).toHaveCount(0);
  await expect(permission).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBeNull();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);

  await input.fill('Local transfer works!');
  await run.click();
  await expect(permission.getByText('Utility.slugify', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Final text', { exact: true })).toHaveCount(0);
  await permission.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.getByLabel('Final text', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Final text', { exact: true })).toHaveValue('local-transfer-works');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(page.getByLabel('Final text', { exact: true })).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('closing a transfer changes nothing and imported diagram-only steps still cannot run', async ({ page }) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Transfer diagram', exact: true });
  const transfer = page.getByRole('button', { name: 'Transfer diagram' });
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const graph = structuredClone(fixture);
  graph.nodes[1].type = 'Parallel';
  for (const replace of [false, true]) {
    await transfer.click();
    await dialog.getByRole('button', { name: 'Import JSON' }).click();
    await dialog.getByLabel('JSON to import').fill(JSON.stringify(graph));
    await expect(dialog.getByText(/Valid diagram/)).toBeVisible();
    await dialog.getByRole('button', { name: replace ? 'Replace diagram' : 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    if (!replace) await expect(page.locator('.react-flow__node').filter({ hasText: 'Word count' })).toHaveCount(1);
  }
  await input.fill('test text');
  await expect(page.getByText(/Remove unsupported steps/)).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(page.getByRole('dialog', { name: 'Permission Required', exact: true })).toHaveCount(0);
});

test('Transfer diagram restores its keyboard trigger after Escape, Close and an explicit import', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await open(page);
  const transfer = page.getByRole('button', { name: 'Transfer diagram', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Transfer diagram', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  const input = page.getByLabel('Input text', { exact: true });
  const nodes = page.locator('.react-flow__node');
  const permission = page.getByRole('dialog', { name: 'Permission Required', exact: true });

  await input.fill('local test input stays until import');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await transfer.focus();
  const enter = async () => page.keyboard.press('Enter');
  const openImport = async () => {
    await expect(transfer).toBeFocused();
    await enter();
    await expect(dialog).toBeVisible();
    const importTab = dialog.getByRole('button', { name: 'Import JSON', exact: true });
    await importTab.focus();
    await enter();
    const paste = dialog.getByLabel('JSON to import');
    await paste.fill(JSON.stringify(fixture));
    await expect(dialog.getByRole('button', { name: 'Replace diagram', exact: true })).toBeEnabled();
  };
  const unchanged = async () => {
    await expect(dialog).toBeHidden();
    await expect(transfer).toBeEnabled();
    await expect(transfer).toBeFocused();
    await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(1);
    await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(0);
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    await expect(input).toHaveValue('local test input stays until import');
    await expect(permission).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBeNull();
  };

  await openImport();
  await page.keyboard.press('Escape');
  await unchanged();

  await openImport();
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
  await enter();
  await unchanged();

  await openImport();
  await dialog.getByRole('button', { name: 'Replace diagram', exact: true }).focus();
  await enter();
  await expect(dialog).toBeHidden();
  await expect(transfer).toBeEnabled();
  await expect(transfer).toBeFocused();
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);
  await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(0);
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Run Now', exact: true })).toBeDisabled();
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(1);
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await expect(permission).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBeNull();
  expect(posts).toEqual([]);
});
