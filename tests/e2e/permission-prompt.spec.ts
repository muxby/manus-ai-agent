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

  const requestPermission = (cancel: boolean = false) => page.evaluate(async ({ moduleUrl, cancel }) => {
    const { permissionManager } = await import(moduleUrl);
    document.body.dataset.testPermissionResult = 'pending';
    // Ask for consent only. No tool, provider, or native command runs.
    const controller = new AbortController();
    if (cancel) document.body.addEventListener('cancel-test-permission', () => controller.abort(), { once: true });
    void permissionManager.checkPermission('ExampleTool', 'test:example', 'Read a sample note', controller.signal)
      .then((granted: boolean) => { document.body.dataset.testPermissionResult = String(granted); });
  }, { moduleUrl: '/src/agent-core/security/permissions.ts', cancel });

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
