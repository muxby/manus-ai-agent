import {expect,test} from '@playwright/test';
const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
test('manually loaded data-only recipe runs exact text after one-use approval; deny, unload and session departure clear it',async({page})=>{
  const outbound:string[]=[];
  await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).origin!==new URL(base).origin||!['GET','HEAD'].includes(req.method())){
      outbound.push(req.method()+' '+req.url());return r.abort();
    }
    return r.continue();
  });
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[]}})));
  await page.goto(base);await page.getByRole('button',{name:'Plugins',exact:true}).click();
  const panel=page.getByRole('region',{name:'Local text plugins'});
  await panel.getByRole('button',{name:'Use example recipe'}).click();
  await panel.getByRole('button',{name:'Review recipe',exact:true}).click();
  await expect(panel.getByText('Steps: trim-lines → drop-empty-lines → count-lines')).toBeVisible();
  await expect(panel.getByLabel('Text for this plugin')).toHaveCount(0);
  const enable=panel.getByRole('button',{name:'Enable reviewed recipe'});
  await enable.evaluate(b=>(b as HTMLButtonElement).click());await expect(panel.getByLabel('Text for this plugin')).toHaveCount(0);
  await enable.focus();await enable.press('Enter');
  await panel.getByLabel('Text for this plugin').fill('alpha\n\n beta \n gamma');
  await panel.getByRole('button',{name:'Preview one run'}).click();
  await panel.getByRole('button',{name:'Deny run'}).click();
  await expect(panel.getByLabel('Plugin output')).toHaveCount(0);
  await panel.getByRole('button',{name:'Preview one run'}).click();
  const confirm=panel.getByRole('button',{name:'Approve and run once'});
  await confirm.evaluate(b=>(b as HTMLButtonElement).click());await expect(panel.getByLabel('Plugin output')).toHaveCount(0);
  await confirm.click();
  await expect(panel.getByLabel('Plugin output').locator('pre')).toHaveText('3');
  await expect(panel.getByRole('button',{name:'Approve and run once'})).toHaveCount(0);
  await panel.getByRole('button',{name:'Unload recipe'}).click();
  await expect(panel.getByLabel('Plugin output')).toHaveCount(0);
  await page.getByRole('button',{name:'Back to workspace'}).click();
  await page.getByRole('button',{name:'Plugins',exact:true}).click();
  await expect(panel.getByLabel('Recipe JSON')).toHaveValue('');
  expect(outbound).toEqual([]);
});
