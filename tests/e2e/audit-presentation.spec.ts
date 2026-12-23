import { expect,test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
test('audit details and both downloads expose only origin and recorded synthetic counts',async({page})=>{
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.goto(url); await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'Audit Log',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Local Activity Log'})).toBeVisible();
  const csv=page.getByRole('button',{name:'Export CSV'}), summary=page.getByRole('button',{name:'Activity summary'});
  await expect(csv).toBeDisabled();await expect(summary).toBeDisabled();
  // Local fixture calls the same event writer that actual tools call; no network/file tool is executed.
  await page.evaluate(async()=>{
    const modulePath='/src/agent-core/security/audit.ts';
    const {auditService}=await import(modulePath);
    await auditService.writeLog({event_type:'network:blocked',actor:'agent',success:false,
      url:'https://account:private-marker@example.test:8443/secret/private-marker?token=private-marker#private-marker',
      file_path:'/class/private-marker',details:{fixture:'private-marker'}});
  });
  await expect(page.getByRole('cell',{name:'https://example.test:8443',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Details',exact:true}).click();
  await expect(page.getByText('No additional details recorded.')).toBeVisible();
  expect(await page.locator('main').count() ? await page.locator('main').innerText() : await page.locator('body').innerText()).not.toContain('private-marker');
  for(const [button,contains] of [[csv,'https://example.test:8443'],[summary,'Blocked network events: 1']] as const) {
    const done=page.waitForEvent('download');await button.click();const download=await done;
    const data=await readFile((await download.path())!,'utf8');
    expect(data).toContain(contains);expect(data).not.toContain('private-marker');expect(data).not.toContain('/secret/');
  }
});
