import { expect, test, type Page } from '@playwright/test';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

async function browse(page: Page) {
  const externalRequests: string[] = [];
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
    externalRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto(url);
  return externalRequests;
}

async function openAbout(page: Page) {
  await page.getByRole('button', { name: 'Application settings', exact: true }).click();
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'About Manus', exact: true })).toBeVisible();
}

test('startup shows no update/install UI; About explains manual updates in browser preview', async ({ page }) => {
  await page.clock.install();
  const external = await browse(page);
  await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
  await page.getByRole('button', { name: /skip setup/i }).click();
  await expect(page.getByText('Manus Command Deck')).toBeVisible();
  await page.clock.fastForward(7_000);
  await expect(page.getByRole('button', { name: /Install now|Restart to update|Check for updates/i })).toHaveCount(0);
  await expect(page.getByText(/Manus v[0-9].* is available/i)).toHaveCount(0);

  await openAbout(page);
  await expect(page.getByRole('status').filter({ hasText: 'Browser preview' })).toBeVisible();
  await expect(page.getByText('Manual updates only', { exact: true })).toBeVisible();
  await expect(page.getByText(/does not check for or install updates automatically/)).toBeVisible();
  expect(external).toEqual([]);
});

for (const response of ['7.8.9-test.2', null] as const) {
  test(response ? 'About displays the version returned by the native metadata bridge' :
    'About does not invent a desktop version if native metadata is unavailable', async ({ page }) => {
    await page.addInitScript(version => {
      const probe = { calls: [] as string[] };
      Object.assign(window, {
        isTauri: true,
        manusVersionProbe: probe,
        __TAURI_INTERNALS__: {
          transformCallback: () => 20,
          invoke: async (command: string) => {
            if (command === 'plugin:app|version') {
              probe.calls.push(command);
              if (version === null) throw new Error('Metadata unavailable in bridge fixture');
              return version;
            }
            if (command === 'plugin:event|listen') return 1;
            if (command === 'plugin:event|unlisten') return;
            throw new Error(`No native test fixture for ${command}`);
          },
        },
      });
    }, response);
    const external = await browse(page);
    const calls = () => page.evaluate(() =>
      (window as Window & { manusVersionProbe?: { calls: string[] } }).manusVersionProbe?.calls);
    await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
    expect(await calls()).toEqual([]);
    await openAbout(page);
    await expect(page.getByRole('status').filter({ hasText: response ?? 'Version unavailable' })).toBeVisible();
    expect(await calls()).toEqual(['plugin:app|version']);
    await expect(page.getByText('Manual updates only', { exact: true })).toBeVisible();
    expect(external).toEqual([]);
  });
}
