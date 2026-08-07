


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
  window.localStorage.setItem('manus-agent-store', JSON.stringify({
    state: { sessions: [], currentSessionId: null },
    version: 0,
  }));
};

test.describe('Agent Basic Interactions', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(completeOnboarding);
    await page.goto('http://localhost:3000');
  });

  test('submitting a task creates a visible session and clears composer', async ({ page }) => {
    await expect(page.getByText('Manus Command Deck')).toBeVisible();

    const input = page.locator('textarea').first();
    await input.fill('What is the capital of France?');
    await page.keyboard.press('Enter');

    await expect(input).toHaveValue('');
    await expect(page.getByText(/1 of 1 sessions/i)).toBeVisible();
  });
});
