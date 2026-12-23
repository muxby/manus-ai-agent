import { expect, test } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

test.beforeEach(async ({ page }) => {
  await page.route('**/*', r => new URL(r.request().url()).origin === new URL(url).origin ? r.continue() : r.abort());
  await page.addInitScript(() => {
    localStorage.setItem('manus-approval-store', JSON.stringify({ version: 0, state: { requests: [
      { id: 'status-test', actionDescription: 'An example pending request', status: 'pending', createdAt: 1234 },
    ] } }));
  });
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await expect(page.getByText('Manus Command Deck')).toBeVisible();
});

for (const name of ['Notifications', 'Approval Center']) {
  test(name + ' is dismissible and never steals the outside click or grants permission', async ({ page }) => {
    const trigger = page.getByRole('button', { name, exact: true });
    const panel = page.getByRole('dialog', { name, exact: true });
    const composer = page.getByPlaceholder('Describe your next objective...');
    await trigger.click();
    await expect(panel).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    if (name === 'Notifications') {
      await panel.getByRole('button', { name: 'Unread' }).click();
      await expect(panel.getByText('No notifications')).toBeVisible();
    } else {
      await expect(panel.getByText('An example pending request')).toBeVisible();
    }
    await composer.click(); // One real click must both close the popover AND focus the actual target.
    await expect(panel).toBeHidden();
    await expect(composer).toBeFocused();
    await page.keyboard.type('My draft');
    await expect(composer).toHaveValue('My draft');
    await trigger.click();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await panel.getByRole('button', { name: /^Close / }).click();
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await trigger.click();
    await expect(panel).toBeHidden();
    await expect(composer).toHaveValue('My draft');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('manus-approval-store')!).state.requests[0].status)).toBe('pending');
  });
}

test('switches header panels and opens Settings on the first click, including in a small window', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 500 });
  const bell = page.getByRole('button', { name: 'Notifications', exact: true });
  const shield = page.getByRole('button', { name: 'Approval Center', exact: true });
  const notices = page.getByRole('dialog', { name: 'Notifications' });
  const approvals = page.getByRole('dialog', { name: 'Approval Center' });
  await bell.click();
  await expect(notices).toBeVisible();
  await shield.click();
  await expect(notices).toBeHidden();
  await expect(approvals).toBeVisible();
  const bounds = await approvals.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(680);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(500);
  await bell.click();
  await expect(approvals).toBeHidden();
  await expect(notices).toBeVisible();
  await page.getByRole('button', { name: 'Application settings' }).click();
  await expect(notices).toBeHidden();
  await expect(page.getByRole('button', { name: /AI Models/i })).toBeVisible();
});
