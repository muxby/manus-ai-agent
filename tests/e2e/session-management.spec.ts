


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

test.describe('Session Management', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(completeOnboarding);
    await page.goto('http://localhost:3000');
  });

  test('can create a session from templates and filter it', async ({ page }) => {
     await expect(page.getByText('Manus Command Deck')).toBeVisible();

     await page.getByRole('button', { name: /new session/i }).click();
     await expect(page.getByRole('heading', { name: 'Session Templates' })).toBeVisible();
     await page.locator('.fixed').getByRole('button', { name: /code review/i }).click();

     await expect(page.getByText(/1 of 1 sessions/i)).toBeVisible();
     await page.getByPlaceholder('Search sessions...').fill('code');
     await expect(page.getByText(/1 of 1 sessions/i)).toBeVisible();
     await page.getByRole('button', { name: 'Done' }).click();
     await expect(page.getByText('No matches')).toBeVisible();
  });

  test('can favorite a session and open it from history', async ({ page }) => {
     const input = page.locator('textarea').first();
     await input.fill('Favorite smoke session');
     await page.keyboard.press('Enter');

     await expect(page.getByText('Favorite smoke session').first()).toBeAttached();
     await page.getByRole('button', { name: /add to favorites/i }).click();

     await page.getByRole('button', { name: /^favorites/i }).click();
     await expect(page.getByText(/1 of 1 sessions/i)).toBeVisible();

     await page.getByRole('button', { name: /history/i }).click();
     await expect(page.getByText('Session History')).toBeVisible();
     await page.getByRole('button', { name: /open/i }).first().click();
     await expect(page.locator('.workspace-stage').getByText('Favorite smoke session').first()).toBeVisible();
  });
});
