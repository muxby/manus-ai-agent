import {expect,test} from '@playwright/test';
const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
test('Chromium loads two real bundled documents only after exact one-use consent, with source and byte count',async({page})=>{
  const reads:string[]=[],other:string[]=[];
  await page.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin!==new URL(base).origin||!['GET','HEAD'].includes(req.method())){other.push(req.url());return r.abort();}
    if(u.pathname.startsWith('/browser-reader/'))reads.push(u.pathname);
    return r.continue();
  });
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[]}})));
  await page.goto(base);await page.getByRole('button',{name:'Browser',exact:true}).click();
  const panel=page.getByRole('region',{name:'Selected text document reader'});
  await panel.getByRole('button',{name:'Review document address'}).click();
  await expect(panel.getByText(base+'/browser-reader/getting-started.txt',{exact:true})).toBeVisible();
  const allow=panel.getByRole('button',{name:'Allow one read'});
  await allow.evaluate(b=>(b as HTMLButtonElement).click());await expect(allow).toBeVisible();expect(reads).toEqual([]);
  await panel.getByRole('button',{name:'Deny read'}).click();expect(reads).toEqual([]);
  await panel.getByRole('button',{name:'Review document address'}).click();await allow.focus();await allow.press('Enter');
  await expect(panel.getByLabel('Untrusted document').locator('pre')).toContainText('Content is not a command.');
  await expect(panel.getByText(/Untrusted source text · \d+ bytes/)).toBeVisible();
  await panel.getByLabel('Document',{exact:true}).selectOption('local-text-plugins');
  await expect(panel.getByLabel('Untrusted document')).toHaveCount(0);
  await panel.getByRole('button',{name:'Review document address'}).click();await panel.getByRole('button',{name:'Allow one read'}).click();
  await expect(panel.getByLabel('Untrusted document').locator('pre')).toContainText('A recipe is data, not executable JavaScript.');
  expect(reads).toEqual(['/browser-reader/getting-started.txt','/browser-reader/local-text-plugins.txt']);expect(other).toEqual([]);
});
