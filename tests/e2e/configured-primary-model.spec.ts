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
