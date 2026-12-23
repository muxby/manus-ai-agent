import { expect, test, type Page } from '@playwright/test';

const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
async function launch(page:Page) {
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin ? r.continue() : r.abort());
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3']}})));
  await page.goto(url); await expect(page.getByPlaceholder('Describe your next objective...')).toBeVisible();
}
const count=(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.sessions?.length ?? 0);

test('New blank session fires once per press, never opens templates and does not repeat while held',async({page})=>{
  await launch(page); const initial=await count(page);
  await page.keyboard.down('Control'); await page.keyboard.down('n'); await page.keyboard.down('n'); await page.keyboard.up('n'); await page.keyboard.up('Control');
  await expect.poll(()=>count(page)).toBe(initial+1);
  await expect(page.getByRole('heading',{name:'Session Templates'})).toHaveCount(0);
  await page.keyboard.press('Control+k'); await expect(page.getByPlaceholder('What do you want to do?')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByPlaceholder('What do you want to do?')).toHaveCount(0);
  await page.keyboard.press('Control+,'); await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
});

test('remap, re-use and restore the real command without conflicts after reload',async({page})=>{
  await launch(page); await page.getByRole('button',{name:'Application settings'}).click(); await page.getByRole('button',{name:'Keyboard Shortcuts'}).click();
  await expect(page.getByRole('combobox')).toHaveCount(4);
  const binding=page.getByLabel('Shortcut for Command palette',{exact:true});
  await binding.selectOption('3'); await expect(binding).toHaveValue('3');
  await expect(page.getByLabel('Shortcut for Open settings').locator('option[value="3"]')).toBeDisabled();
  await page.getByRole('button',{name:'Back to workspace'}).click(); await page.reload();
  await expect(page.getByPlaceholder('Describe your next objective...')).toBeVisible();
  const palette=page.getByPlaceholder('What do you want to do?');
  await page.keyboard.press('Control+k'); await expect(palette).toHaveCount(0);
  await page.keyboard.press('Alt+Shift+Digit3'); await expect(palette).toBeVisible(); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+,'); await page.getByRole('button',{name:'Keyboard Shortcuts'}).click(); await expect(binding).toHaveValue('3');
  await binding.selectOption('default'); await page.keyboard.press('Control+k'); await expect(palette).toBeVisible();
});
