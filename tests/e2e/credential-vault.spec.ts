import { expect, test } from '@playwright/test';
const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
test('ordinary browser never solicits a key or pretends to use the OS keychain; endpoints remain independently editable',async({page})=>{
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.goto(url); await page.getByRole('button',{name:'Get Started'}).click();
  await expect(page.getByLabel('Cloud API key')).toBeDisabled();
  await expect(page.getByText(/Key storage is unavailable here/)).toBeVisible();
  await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'API Keys',exact:true}).click();
  await expect(page.getByLabel('OpenAI API key',{exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Show entered OpenAI key'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Delete Key'})).toHaveCount(0);
  await expect(page.getByText('Key saved',{exact:true})).toHaveCount(0);
  await page.getByRole('textbox',{name:'Ollama Local API access point'}).fill('http://127.0.0.1:12345/');
  await page.getByRole('button',{name:'Save Ollama Local access point'}).click();
  await expect(page.getByRole('status').filter({hasText:'Saved access point: http://127.0.0.1:12345'})).toBeVisible();
});
