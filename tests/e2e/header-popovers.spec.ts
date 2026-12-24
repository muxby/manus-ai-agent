import { expect, test } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

test.beforeEach(async ({ page }) => {
  await page.route('**/*', r => new URL(r.request().url()).origin === new URL(url).origin ? r.continue() : r.abort());
  await page.addInitScript(() => {
    // This slice reviews in-app controls, not the old OS notification path.
    // No real permission request or external notification in these fixtures.
    class InertNotification {
      static permission='denied';
      static async requestPermission(){return 'denied';}
      constructor(){throw Error('OS notification prohibited in this fixture.');}
    }
    Object.defineProperty(window,'Notification',{value:InertNotification,configurable:true});
    localStorage.setItem('manus-approval-store', JSON.stringify({ version: 0, state: { requests: [
      { id: 'status-test', actionDescription: 'An example pending request', context: { secret: 'SYNTHETIC_LEGACY_CONTEXT' }, status: 'pending', createdAt: 1234 },
      { id: 'resolved-test', actionDescription: 'An example old resolved request', status: 'approved', createdAt: 1000 },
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
      await expect(panel.getByText('No unread notifications')).toBeVisible();
    } else {
      await expect(panel.getByText('Unresolved record (not active)')).toBeVisible();
      await expect(panel.getByText('An example pending request')).toHaveCount(0);
      await expect(panel.getByRole('button',{name:/^(Approve|Deny)$/})).toHaveCount(0);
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

test('legacy approval history is read-only and does not replace or settle actual permission',async({page})=>{
  const shield=page.getByRole('button',{name:'Approval Center',exact:true});
  const panel=page.getByRole('dialog',{name:'Approval Center',exact:true});
  const readRows=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-approval-store')!).state.requests);
  const initial=await readRows();
  await shield.click();
  await expect(panel.getByText('Legacy history only')).toBeVisible();
  await expect(panel.getByText('Unresolved record (not active)')).toBeVisible();
  await expect(panel.getByText('Recorded approved (unverified)')).toBeVisible();
  await expect(panel.getByText(/An example pending request|An example old resolved request|SYNTHETIC_LEGACY_CONTEXT/)).toHaveCount(0);
  await expect(panel.getByRole('button',{name:/^(Approve|Deny)$/})).toHaveCount(0);
  expect(await readRows()).toEqual(initial);

  const moduleUrl='/src/agent-core/security/permissions.ts';
  await expect.poll(()=>page.evaluate(async url=>{
    const {permissionManager}=await import(url);return permissionManager.listenerCount('request');
  },moduleUrl)).toBeGreaterThan(0);
  await page.evaluate(async url=>{
    const {permissionManager}=await import(url);
    document.body.dataset.legacyConsent='pending';
    // Actual consent handler, synthetic requested decision only. No tool runs.
    void permissionManager.checkPermission('LegacyHistoryFixture','test:legacy-history','Synthetic approval only',undefined,true)
      .then((granted:boolean)=>{document.body.dataset.legacyConsent=String(granted);});
  },moduleUrl);
  const permission=page.getByRole('dialog',{name:'Permission Required',exact:true});
  await expect(permission.getByRole('heading',{name:'Permission Required'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-legacy-consent','false');
  await expect(permission).toHaveCount(0);
  expect(await readRows()).toEqual(initial);
  // Explicitly clearing resolved history removes only old terminal records.
  if(!await panel.isVisible())await shield.click();
  await panel.getByRole('button',{name:'Clear Resolved',exact:true}).click();
  await expect(panel.getByText('Recorded approved (unverified)')).toHaveCount(0);
  await expect(panel.getByText('Unresolved record (not active)')).toBeVisible();
  expect(await readRows()).toEqual([initial[0]]);
  await expect(panel.getByRole('button',{name:'Clear Resolved',exact:true})).toBeDisabled();
});
