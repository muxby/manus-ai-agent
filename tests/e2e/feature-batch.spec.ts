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

test.describe('Feature Batch Coverage', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(completeOnboarding);
    await page.goto('http://localhost:3000');
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
  });

  test('records submitted tasks in transcript timeline and queue', async ({ page }) => {
    const input = page.locator('textarea').first();
    await input.fill('Persist transcript smoke');
    await page.keyboard.press('Enter');

    await expect(input).toHaveValue('');
    await expect(page.getByText('Task Queue')).toBeVisible();
    await expect(page.locator('.workspace-stage').getByText('Persist transcript smoke').first()).toBeVisible();
    await expect(page.getByText('Run Timeline')).toBeVisible();
    await expect(page.getByText(/No API key found|Provider Key Presence|Error/i).first()).toBeVisible();

    await page.getByRole('button', { name: /export/i }).click();
    await expect(page.getByRole('button', { name: /copied/i }).first()).toBeVisible();
  });

  test('command palette runs actions and seeds composer prompts', async ({ page }) => {
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    await expect(page.getByPlaceholder('What do you want to do?')).toBeVisible();
    await page.getByRole('button', { name: /search web/i }).click();

    await expect(page.locator('textarea').first()).toHaveValue(/Search the web for current information/);

    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    const diagnosticsCommand = page.getByRole('button', { name: /run diagnostics open health/i });
    await expect(diagnosticsCommand).toBeVisible();
    await diagnosticsCommand.click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Health', exact: true })).toHaveClass(/bg-accent-purple/);
    await expect(page.getByPlaceholder('What do you want to do?')).toBeHidden();
    await page.getByRole('button', { name: 'Run Diagnostics', exact: true }).click();
    await expect(page.getByText('Provider Key Presence')).toBeVisible();
    await expect(page.getByText(/No provider keys configured|provider key/i)).toBeVisible();
  });
});
