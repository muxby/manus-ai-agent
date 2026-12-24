import { expect, test } from '@playwright/test';

test('browser clearly identifies that workspace creation is desktop-only', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await expect(page.getByText('Browser workspace is read-only. Open the desktop app to create files.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose output folder' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose workspace folder' })).toBeVisible();
});

// Match the compact composer used by the installed native window. Scrolling
// the named optional-control region must not clip the actual input or Send.
test('compact composer has a focusable scroll region for folder access', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 640});
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', {name:/skip setup/i}).click();
  const region = page.getByRole('region', {name:'Composer controls and folder access'});
  await expect(region).toHaveAttribute('tabindex', '0');
  const folder = region.getByRole('button', {name:'Choose workspace folder'});
  await region.getByRole('button', {name:'Options', exact:true}).click();
  await expect.poll(() => region.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await region.focus();
  await expect(region).toBeFocused();
  await folder.scrollIntoViewIfNeeded();
  await expect(folder).toBeInViewport();
  await expect.poll(() => region.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  for (const locator of [folder, page.getByPlaceholder('Describe your next objective...'), page.getByRole('button',{name:'Send objective'})]) {
    await expect.poll(() => locator.evaluate(el => {
      const r=el.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return r.top>=0 && r.bottom<=window.innerHeight && !!hit && el.contains(hit);
    })).toBe(true);
  }
  await expect(region.getByRole('button',{name:'Choose output folder'})).toHaveCount(0);
});
