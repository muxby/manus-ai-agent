


import { test, expect } from '@playwright/test';

test.describe('Session Management', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('manus-settings', JSON.stringify({
        state: { onboarding_complete: true, shownTips: [] }
      }));
    });
    await page.goto('http://localhost:3000');
  });

  test('can create and switch sessions', async ({ page }) => {
     // Start a chat
     await page.locator('textarea').first().fill('First session text');
     await page.keyboard.press('Enter');

     // Wait for session to be saved
     await page.waitForTimeout(500);

     // Click New Session
     await page.getByRole('button', { name: /new session/i }).click();

     // Verify the input is empty
     await expect(page.locator('textarea').first()).toHaveValue('');

     // Navigate to history to see it
     await page.locator('[data-tauri-drag-region] button').nth(4).click(); // assuming History is 5th icon
     await expect(page.getByText('First session text')).toBeVisible();
  });
});

