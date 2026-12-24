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

test.describe('Advanced Feature Coverage', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(completeOnboarding);
    await page.goto('http://localhost:3000');
    await expect(page.getByText('Manus Command Deck')).toBeVisible();
  });

  test('custom agent profiles are saved and included in command briefs', async ({ page }) => {
    // The profile selector and Preview Brief live behind the composer's "Options" disclosure.
    await page.getByRole('button', { name: /options/i }).click();

    await page.getByTitle('Create custom profile').click();
    await page.getByPlaceholder('Profile name').fill('Test Operator');
    await page.getByPlaceholder('Custom behavior instructions').fill('Custom verification behavior for profile smoke tests.');
    await page.getByRole('button', { name: /save profile/i }).click();

    await expect(page.getByRole('button', { name: /test operator/i })).toBeVisible();

    await page.locator('textarea').first().fill('Profile preview objective');
    await page.getByRole('button', { name: /preview brief/i }).click();
    await expect(page.getByText(/Agent profile: Test Operator/)).toBeVisible();
    await expect(page.getByText(/Custom verification behavior/)).toBeVisible();
  });

  test('operations center indexes memory and exposes export bundles', async ({ page }) => {
    await page.getByRole('button', { name: /ops/i }).click();
    await expect(page.getByText('Operations Center')).toBeVisible();
    const operations = page.locator('section').filter({ hasText: 'Operations Center' });

    await operations.getByRole('button', { name: /index/i }).click();
    await page.getByPlaceholder('Memory title').fill('Unique Memory Note');
    await page.getByPlaceholder('Memory content to make searchable').fill('The operations center can search indexed memory notes.');
    await page.getByRole('button', { name: /add memory/i }).click();
    await expect(page.getByText('Memory added.')).toBeVisible();

    await page.getByPlaceholder(/Search index/).fill('indexed memory notes');
    await expect(page.getByText('Unique Memory Note')).toBeVisible();

    await operations.getByRole('button', { name: /^search$/i }).click();
    await page.getByPlaceholder(/Search all transcripts/).fill('indexed memory notes');
    await expect(page.getByText('Unique Memory Note')).toBeVisible();

    await operations.getByRole('button', { name: /^export$/i }).click();
    await expect(page.getByRole('button', { name: /download json bundle/i })).toBeVisible();
  });
});

test.describe('Approval Center Coverage', () => {
  test('historical breakpoint records cannot approve an action from the global center', async ({ page }) => {
    await page.addInitScript(() => {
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
      window.localStorage.setItem('manus-approval-store', JSON.stringify({
        state: {
          requests: [{
            id: 'approval-e2e',
            actionDescription: 'Delete a generated temporary file',
            breakpointType: 'destructive-file-operation',
            status: 'pending',
            createdAt: Date.now(),
          }],
        },
        version: 0,
      }));
    });

    await page.goto('http://localhost:3000');
    await expect(page.getByText('Manus Command Deck')).toBeVisible();

    await page.getByTitle('Approval Center').click();
    const panel=page.getByRole('dialog',{name:'Approval Center',exact:true});
    await expect(panel.getByText('Unresolved record (not active)')).toBeVisible();
    await expect(panel.getByText('Delete a generated temporary file')).toHaveCount(0);
    await expect(panel.getByRole('button',{name:/^(Approve|Deny)$/})).toHaveCount(0);
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-approval-store')!).state.requests[0].status)).toBe('pending');
  });
});
