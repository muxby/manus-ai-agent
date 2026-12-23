import { expect, test } from '@playwright/test';

test('browser clearly identifies that workspace creation is desktop-only', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await expect(page.getByText('Browser workspace is read-only. Open the desktop app to create files.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose output folder' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose workspace folder' })).toBeVisible();
});
