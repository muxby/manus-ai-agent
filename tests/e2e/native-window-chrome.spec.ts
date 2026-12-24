import { expect, test } from '@playwright/test';

test('first-run setup stays below the app controls; browser preview shows no OS caption buttons', async ({ page }) => {
  const base = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(base).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto(base);

  const openSettings = page.getByRole('banner', { name: 'Manus controls' })
    .getByRole('button', { name: 'Application settings' });
  await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
  // Playwright's actionability checks fail if the wizard sits over this button.
  await openSettings.click({ trial: true });
  await expect(page.getByRole('button', { name: /^(Minimize|Maximize|Restore|Close) window$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Get Started' }).click();
  await expect(page.getByText('Choose Your Model')).toBeVisible();
  await openSettings.click({ trial: true });
  await page.getByRole('button', { name: 'Skip Setup' }).click();

  await expect(page.getByText('Manus Command Deck')).toBeVisible();
  await openSettings.click({ trial: true });
  await expect(page.getByRole('button', { name: /^(Minimize|Maximize|Restore|Close) window$/ })).toHaveCount(0);
});

test('header popovers remain actionable and nonblocking during unskipped first-run setup',async({page})=>{
  const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(base).origin?route.continue():route.abort());
  await page.setViewportSize({width:680,height:500}); await page.goto(base);
  const setup=page.getByRole('region',{name:'Starting setup'});
  await expect(setup.getByRole('heading',{name:'Welcome to AI Agent'})).toBeVisible();
  for(const name of ['Notifications','Approval Center']){
    const trigger=page.getByRole('button',{name,exact:true});
    const panel=page.getByRole('dialog',{name,exact:true});
    await trigger.click(); await expect(panel).toBeVisible();
    // A visibility-only assertion does not detect an overlay intercepting a
    // pointer action. Exercise the real controls before dismissing.
    if(name==='Notifications'){
      await panel.getByRole('button',{name:'Unread',exact:true}).click();
      await expect(panel.getByText('No unread notifications',{exact:true})).toBeVisible();
    }
    await panel.getByRole('button',{name:/^Close /}).click();
    await expect(panel).toBeHidden(); await expect(trigger).toBeFocused();
    await trigger.click(); await page.keyboard.press('Escape');
    await expect(panel).toBeHidden(); await expect(trigger).toBeFocused();
  }
  await page.setViewportSize({width:1280,height:640});
  await page.getByRole('button',{name:'Notifications',exact:true}).click();
  await setup.getByRole('button',{name:'Get Started',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Notifications',exact:true})).toBeHidden();
  await expect(setup.getByRole('heading',{name:'Choose Your Model'})).toBeFocused();
  await setup.getByRole('button',{name:'Skip Setup',exact:true}).click();
  await expect(page.getByText('Manus Command Deck')).toBeVisible();
});
