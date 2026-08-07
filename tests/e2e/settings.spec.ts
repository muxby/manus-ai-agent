


import { test, expect } from '@playwright/test';

const completeOnboarding = () => {
  window.localStorage.clear();
  window.localStorage.setItem('ai-agent-settings', JSON.stringify({
    state: {
      onboarding_complete: true,
      shownTips: [],
      modelConfig: { provider: 'anthropic', model: 'claude-3-5-sonnet-20241022', maxTokens: 4096, temperature: 0.7 },
      fallbackProviderIds: [],
    },
    version: 0,
  }));
};

test.describe('Settings Management', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(completeOnboarding);
    await page.goto('http://localhost:3000');
  });

  test('can navigate to settings and update values', async ({ page }) => {
     await page.getByRole('button', { name: /^settings/i }).click();

     await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

     await page.getByRole('button', { name: /AI Models/i }).click();
     await expect(page.getByText('Primary Reasoning Model')).toBeVisible();
     await page.getByPlaceholder('Search settings...').fill('keyboard');
     await expect(page.getByText('Keyboard Shortcuts')).toBeVisible();
  });
});
