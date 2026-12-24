import { expect, test } from '@playwright/test';

test('browser clearly identifies that workspace creation is desktop-only', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await expect(page.getByText('Browser workspace is read-only. Open the desktop app to create files.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose output folder' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Browse from folder (optional)' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose workspace folder' })).toBeVisible();
});


// Renderer integration with an explicit native-bridge fixture. This does not
// exercise a real OS picker; the hosted native acceptance is a separate gate.
test('desktop browse-start field is transient and never becomes a grant (bridge fixture)', async ({ page }) => {
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(url).origin;
  const marker = '/synthetic/private-browse-parent';
  const actual = '/synthetic/actual-selection';
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(({actual}) => {
    const calls: Array<{ command: string; args: unknown }> = [];
    Object.assign(window, {
      isTauri: true,
      manusBrowseProbe: calls,
      __TAURI_INTERNALS__: {
        transformCallback: () => 20,
        invoke: async (command: string, args: unknown) => {
          if (command === 'plugin:event|listen') return 1;
          if (command === 'plugin:event|unlisten') return;
          if (command === 'native_window_preview_state') return { available: false };
          if (command === 'workspace_pick_output') {
            calls.push({command,args});
            return calls.length === 1 ? null : { id:'58ff1a55-c6e8-4dcf-8f90-7a6060453f66',target:actual };
          }
          if (command === 'workspace_revoke_output') { calls.push({command,args}); return; }
          throw new Error('Unspecified native bridge fixture command');
        },
      },
    });
  }, {actual});
  await page.goto(url);
  await page.getByRole('button', {name:/skip setup/i}).click();
  const input = page.getByRole('textbox', {name:'Browse from folder (optional)',exact:true});
  const choose = page.getByRole('button', {name:'Choose output folder',exact:true});
  await expect(input).toBeVisible();
  await expect(page.getByText('Opens the native picker there; no access until you choose a folder.')).toBeVisible();
  await input.fill(marker);
  await choose.click();
  await expect(page.getByText('No output folder selected.',{exact:true})).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button',{name:'Disconnect output folder'})).toHaveCount(0);
  await input.fill(marker);
  await choose.click();
  await expect(page.getByText(actual+' · create new .txt only',{exact:true})).toBeVisible();
  await expect(input).toHaveValue('');
  const probe = await page.evaluate(() => ({
    calls: (window as Window & {manusBrowseProbe?: Array<{command:string;args:Record<string,unknown>}>}).manusBrowseProbe,
    persisted: JSON.stringify(localStorage),
  }));
  expect(probe.calls?.map(call => call.command)).toEqual(['workspace_pick_output','workspace_pick_output']);
  expect(probe.calls?.map(call => call.args.startDirectory)).toEqual([marker,marker]);
  expect(probe.persisted).not.toContain(marker);
  expect(await page.getByRole('button',{name:'Disconnect output folder'}).count()).toBe(1);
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
