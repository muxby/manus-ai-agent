import { expect,test } from '@playwright/test';

test('settings search treats punctuation as typed text and remains navigable',async({page})=>{
  const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const errors:string[]=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings', JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3']}})));
  await page.goto(url); await page.getByRole('button',{name:'Application settings'}).click();
  const input=page.getByPlaceholder('Search settings...');
  for(const value of ['model (','api [','model +','model \\', 'model .*']) {
    await input.fill(value); await expect(input).toHaveValue(value);
    await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
  }
  await input.fill('Primary Reasoning Model'); await expect(page.locator('mark').filter({hasText:'Primary Reasoning Model'}).first()).toBeVisible();
  await input.fill(''); await page.getByRole('button',{name:'Back to workspace'}).click();
  await expect(page.getByPlaceholder('Describe your next objective...')).toBeVisible(); expect(errors).toEqual([]);
});
