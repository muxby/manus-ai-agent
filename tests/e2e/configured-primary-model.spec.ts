import { expect, test } from '@playwright/test';

const appUrl = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
test('Settings displays the actual saved provider/model, has no fake fast-model selector, and preserves a selection across reload', async ({page}) => {
  const external: string[] = [];
  await page.route('**/*', r => {
    if (new URL(r.request().url()).origin === new URL(appUrl).origin) return r.continue();
    external.push(new URL(r.request().url()).origin); return r.abort();
  });
  await page.addInitScript(() => {
    if (localStorage.getItem('ai-agent-settings')) return;
    localStorage.setItem('ai-agent-settings', JSON.stringify({version:0, state:{
      onboarding_complete:true, modelConfig:{provider:'google', model:'gemini-2.0-flash-exp', temperature:0.7, maxTokens:4096},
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
  await select.selectOption('gpt-4o');
  expect(await saved()).toMatchObject({provider:'openai',model:'gpt-4o'});
  await page.reload(); await settings();
  await expect(select.locator('option:checked')).toHaveText('GPT-4o');
  expect(await saved()).toMatchObject({provider:'openai',model:'gpt-4o'});
  expect(external).toEqual([]);
});
