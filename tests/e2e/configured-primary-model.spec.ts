import { expect, test } from '@playwright/test';

import { allowOnlyPreviewAssets, isolatedPreviewUrl as appUrl } from './fixtures/isolated-preview';

test.use({ serviceWorkers: 'block' });
test('Settings displays the actual saved provider/model, has no fake fast-model selector, and preserves a selection across reload', async ({page}) => {
  const external = await allowOnlyPreviewAssets(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('ai-agent-settings')) return;
    localStorage.setItem('ai-agent-settings', JSON.stringify({version:0, state:{
      onboarding_complete:true, modelConfig:{provider:'google', model:'gemini-2.0-flash-exp', baseUrl:'https://unapproved-fixture.invalid', temperature:0.7, maxTokens:4096},
      providerAccessPoints:{}, fallbackProviderIds:[],
    }}));
  });
  const settings = async () => {
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'AI Models',exact:true}).click();
  };
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state.modelConfig);
  await page.goto(appUrl); await settings();
  const select=page.getByRole('combobox',{name:'Primary reasoning model'});
  await expect(select.locator('option:checked')).toHaveText('google: gemini-2.0-flash-exp (currently configured)');
  expect(await saved()).toMatchObject({provider:'google',model:'gemini-2.0-flash-exp'});
  await expect(page.getByText('Helpers use the same model as the active run. A separate fast model cannot be configured.')).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveCount(1);
  await page.getByRole('button',{name:'Check local configuration',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'No provider or keychain was contacted.'})).toBeVisible();
  await select.selectOption('gpt-4o');
  expect(await saved()).toMatchObject({provider:'openai',model:'gpt-4o'});
  expect((await saved()).baseUrl).toBeUndefined();
  await expect(page.getByRole('status').filter({hasText:'No provider or keychain was contacted.'})).toHaveCount(0);
  await page.reload(); await settings();
  await expect(select.locator('option:checked')).toHaveText('GPT-4o');
  expect(await saved()).toMatchObject({provider:'openai',model:'gpt-4o'});
  await page.getByRole('button',{name:'Check local configuration',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Could not check local credential storage. The provider was not contacted.'})).toBeVisible();
  expect(external).toEqual([]);
});

// Potential fallback order uses the same selected offline Chromium suite.
type Page = import('@playwright/test').Page;
const localAddress = 'http://127.0.0.1:12011';
const tag = 'fixture-local:1b';
const savedOrder = ['google', 'openai', 'anthropic'];

async function prepare(page: Page, primary: 'openai' | 'ollama') {
  const unexpected: string[] = [];
  let tagChecks = 0;
  const origin = new URL(appUrl).origin;
  await page.route('**/*', route => {
    const request = route.request(), target = new URL(request.url());
    if (target.origin === origin && ['GET', 'HEAD'].includes(request.method()) && !/^\/api(?:\/|$)/.test(target.pathname)) return route.continue();
    // One existing mounted selected-model status check; never inference.
    if (primary === 'ollama' && request.method() === 'GET' && target.href === localAddress + '/api/tags') {
      tagChecks++;
      return route.fulfill({ json: { models: [{ name: tag }] } });
    }
    unexpected.push(request.method());
    return route.abort();
  });
  await page.addInitScript(({primary, localAddress, tag, savedOrder}) => {
    if (!localStorage.getItem('ai-agent-settings')) localStorage.setItem('ai-agent-settings', JSON.stringify({ version: 0, state: {
      onboarding_complete: true, shownTips: ['tip1', 'tip2', 'tip3'], fallbackProviderIds: savedOrder,
      modelConfig: primary === 'ollama' ? { provider: 'ollama', model: tag, baseUrl: localAddress, maxTokens: 256, temperature: 0 }
        : { provider: 'openai', model: 'gpt-4o', maxTokens: 256, temperature: 0 },
      providerAccessPoints: primary === 'ollama' ? {ollama: localAddress} : {},
    } }));
    localStorage.setItem('manus-task-queue-store', JSON.stringify({ version: 0, state: { tasks: [], runnerEnabled: false } }));
  }, { primary, localAddress, tag, savedOrder });
  await page.goto(appUrl);
  const settings = () => page.evaluate(() => JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
  const before = await settings();
  await page.getByRole('button', { name: 'Application settings', exact: true }).click();
  await page.getByRole('button', { name: 'AI Models', exact: true }).click();
  const preview = page.getByRole('group', { name: 'Potential provider order for current primary', exact: true });
  await expect(preview).toBeVisible();
  await expect(preview.getByText(/not a readiness check or authorization to send a task/)).toBeVisible();
  return { preview, settings, before, unexpected, tagChecks: () => tagChecks };
}

test('saved duplicate primary is listed once in the potential sequence and selection only changes the existing primary preference', async ({page}) => {
  const {preview, settings, before, unexpected, tagChecks} = await prepare(page, 'openai');
  const order = preview.getByRole('listitem');
  await expect(order).toHaveText(['openai · primary', 'google · fallback', 'anthropic · fallback']);
  await expect(preview.getByText(/Primary appears once, even if saved below/)).toBeVisible();
  await expect(page.getByText('Saved fallback preferences', { exact: true })).toBeVisible();
  expect(await settings()).toEqual(before);
  await page.getByRole('combobox', {name:'Primary reasoning model'}).selectOption('gemini-1.5-pro');
  await expect(order).toHaveText(['google · primary', 'openai · fallback', 'anthropic · fallback']);
  const after = await settings();
  expect(after.modelConfig).toMatchObject({provider:'google', model:'gemini-1.5-pro'});
  expect(after.fallbackProviderIds).toEqual(savedOrder);
  expect(after.providerAccessPoints).toEqual(before.providerAccessPoints);
  expect(tagChecks()).toBe(0);
  expect(unexpected).toEqual([]);
});

test('local primary preview remains Ollama-only while the existing status check and saved cloud preferences remain independent',async ({page})=>{
  const {preview, settings, before, unexpected, tagChecks} = await prepare(page, 'ollama');
  await expect(preview.getByRole('listitem')).toHaveText(['ollama · primary']);
  await expect(preview.getByText(/Saved fallback preferences below do not apply to this primary/)).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:`Ollama is reachable and lists model tag ${tag}.`})).toBeVisible();
  await expect(page.getByText('Saved fallback preferences', {exact:true})).toBeVisible();
  expect(await settings()).toEqual(before);
  expect((await settings()).fallbackProviderIds).toEqual(savedOrder);
  expect(tagChecks()).toBe(1);
  expect(unexpected).toEqual([]);
});
