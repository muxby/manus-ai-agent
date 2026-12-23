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

  const input = page.getByLabel('Text to count', { exact: true });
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
  await prompt.getByRole('button', { name: /^Stop task/ }).click();
  await expect(prompt).toBeHidden();
  await expect(page.getByText('Workflow cancelled. No result was produced.')).toBeVisible();
  await expect(page.getByText('Word count: 5')).toHaveCount(0);

  await run.click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.getByText('Word count: 5')).toBeVisible();
  await expect(prompt).toBeHidden();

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
  await page.getByLabel('Text to count', { exact: true }).fill('test input');
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  await expect(run).toBeEnabled();
  await page.getByText('Loop', { exact: true }).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 220, y: 100 } });
  await expect(page.getByText(/Remove unsupported steps/)).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(page.getByRole('dialog', { name: 'Permission Required', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(run).toBeEnabled();
});
