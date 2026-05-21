


import { test, expect } from '@playwright/test';

test.describe('Onboarding Flow', () => {
  test('completes full onboarding gracefully', async ({ page }) => {
    await page.goto('http://localhost:3000');

    // Step 1: Welcome
    await expect(page.getByText('Your AI agent for everything')).toBeVisible();
    await page.getByRole('button', { name: /get started/i }).click();

    // Step 2: Model
    await expect(page.getByText('Choose Your AI Brain')).toBeVisible();
    await page.getByRole('button', { name: /cloud models/i }).click();
    await page.getByPlaceholder('sk-ant-api03-...').fill('sk-test-key-for-e2e-12345');
    // Blur to test inline validation
    await page.getByPlaceholder('sk-ant-api03-...').blur();
    await page.getByRole('button', { name: /continue/i }).click();

    // Step 3: Permissions
    await expect(page.getByText('Set Boundaries')).toBeVisible();
    await page.getByRole('button', { name: /continue/i }).click();

    // Step 4: First Task
    await expect(page.getByText('Your First Task')).toBeVisible();
    await page.getByRole('button', { name: /summarize a document/i }).click();

    // Verify workspace active
    await expect(page.getByText('Agent Workspace')).toBeVisible();
  });

  test('can skip onboarding directly to workspace', async ({ page }) => {
    await page.goto('http://localhost:3000');
    await page.locator('text=Skip Setup').click();
    await expect(page.getByText('Agent Workspace')).toBeVisible();
  });
});

