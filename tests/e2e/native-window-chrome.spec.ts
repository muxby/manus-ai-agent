import { expect, test } from '@playwright/test';

test('first-run setup stays below the app controls; browser preview shows no OS caption buttons', async ({ page }) => {
  const base = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(base).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto(base);

  const openSettings = page.getByRole('banner', { name: 'Manus controls' })
    .getByRole('button', { name: 'Application settings' });
  await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
  // Playwright's actionability checks fail if the wizard sits over this button.
  await openSettings.click({ trial: true });
  await expect(page.getByRole('button', { name: /^(Minimize|Maximize|Restore|Close) window$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Get Started' }).click();
  await expect(page.getByText('Choose Your Model')).toBeVisible();
  await openSettings.click({ trial: true });
  await page.getByRole('button', { name: 'Skip Setup' }).click();

  await expect(page.getByText('Manus Command Deck')).toBeVisible();
  await openSettings.click({ trial: true });
  await expect(page.getByRole('button', { name: /^(Minimize|Maximize|Restore|Close) window$/ })).toHaveCount(0);
});
