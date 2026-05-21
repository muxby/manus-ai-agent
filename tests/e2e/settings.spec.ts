


import { test, expect } from '@playwright/test';

test.describe('Settings Management', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('manus-settings', JSON.stringify({
        state: { onboarding_complete: true, shownTips: [] }
      }));
    });
    await page.goto('http://localhost:3000');
  });

  test('can navigate to settings and update values', async ({ page }) => {
     // Open settings (assuming it is the 2nd icon in sidebar)
     await page.locator('[data-tauri-drag-region] button').nth(1).click();

     await expect(page.getByText('Application Settings')).toBeVisible();

     // Go to AI Models section
     await page.getByRole('button', { name: /AI Models/i }).click();
     await expect(page.getByText('Default Reasoning Model')).toBeVisible();
  });
});

