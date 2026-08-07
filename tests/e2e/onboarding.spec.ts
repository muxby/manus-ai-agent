


import { test, expect } from '@playwright/test';

test.describe('Onboarding Flow', () => {
  test('completes full onboarding gracefully', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.clear());
    await page.goto('http://localhost:3000');

    await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
    await page.getByRole('button', { name: /get started/i }).click();

    await expect(page.getByText('Choose Your Model')).toBeVisible();
    await page.getByPlaceholder('Enter your API key').fill('sk-test-key-for-e2e-12345');
    await page.getByRole('button', { name: /continue/i }).click();

    await expect(page.getByText('Permissions')).toBeVisible();
    await page.getByRole('button', { name: /continue/i }).click();

    await expect(page.getByText('First Task')).toBeVisible();
    await page.getByPlaceholder('Describe a task...').fill('Create a short project summary');
    await page.getByRole('button', { name: /launch agent/i }).click();

    await expect(page.getByText("You're All Set!")).toBeVisible();
    await page.getByRole('button', { name: /start using agent/i }).click();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
  });

  test('can skip onboarding directly to workspace', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.clear());
    await page.goto('http://localhost:3000');
    await page.getByRole('button', { name: /skip setup/i }).click();
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
  });
});
