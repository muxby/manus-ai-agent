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

test.describe('Application Smoke Coverage', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(completeOnboarding);
    await page.goto('http://localhost:3000');
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
  });

  test('main sidebar navigation buttons open their feature views', async ({ page }) => {
    await page.getByRole('button', { name: 'Activity', exact: true }).click();
    await expect(page.getByText('Activity Dashboard')).toBeVisible();
    await page.mouse.click(10, 10);
    await expect(page.getByText('Activity Dashboard')).toBeHidden();

    await page.getByRole('button', { name: 'Prompts', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Prompt Library' })).toBeVisible();
    await page.getByText("Explain like I'm 5").click();
    await expect(page.locator('textarea').first()).toHaveValue(/Explain the following concept/);

    await page.getByRole('button', { name: 'History', exact: true }).click();
    await expect(page.getByText('Session History')).toBeVisible();
    await page.getByTitle('Back to workspace').click();

    await page.getByRole('button', { name: 'Workflows', exact: true }).click();
    await expect(page.getByText('Data Extraction Pipeline')).toBeVisible();
    await page.getByRole('button', { name: /close/i }).click();

    await page.getByRole('button', { name: 'Plugins', exact: true }).click();
    await expect(page.getByText('Plugin Manager')).toBeVisible();
    await page.getByRole('button', { name: /marketplace/i }).click();
    await expect(page.getByText(/marketplace/i)).toBeVisible();
    await page.getByTitle('Back to workspace').click();

    await page.getByRole('button', { name: /^settings/i }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  });

  test('composer buttons update preview, copy state, modes, and context filters', async ({ page }) => {
    const composer = page.locator('textarea').first();
    await composer.fill('Build a smoke test plan');

    await page.getByTitle('Prioritize implementation, UI polish, working controls, and verification.').click();
    await page.getByTitle('Run safe local commands for inspection, checks, and development servers.').click();

    // Refine/Preview/Copy/Clear live behind the composer's "Options" disclosure.
    await page.getByRole('button', { name: /options/i }).click();

    await page.getByRole('button', { name: /refine/i }).click();
    await expect(composer).toHaveValue(/Success criteria:/);

    await page.getByRole('button', { name: /preview brief/i }).click();
    await expect(page.getByText('Command Brief Preview')).toBeVisible();
    await page.getByRole('button', { name: /^copy$/i }).click();
    await expect(page.getByRole('button', { name: /copied/i }).first()).toBeVisible();
    await page.getByRole('button', { name: /continue editing/i }).click();

    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(composer).toHaveValue('');
  });
});
