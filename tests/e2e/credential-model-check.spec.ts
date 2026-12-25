// Dev-browser UI fixture only. A synthetic presence/delete boundary never
// reads or supplies a real key; native keychain behavior has separate tests.
import { expect, test, type Page } from '@playwright/test';
import { allowOnlyPreviewAssets, isolatedPreviewUrl as appUrl } from './fixtures/isolated-preview';

type ModelCheckFixture = {
  waitingCheck:boolean; waitingDelete:boolean;
  holdCheck:boolean; finishCheck?:()=>void; finishDelete?:()=>void;
  failDelete:boolean;
};
type FixtureWindow=Window&{modelCheckFixture:ModelCheckFixture};

async function setup(page:Page) {
  const external=await allowOnlyPreviewAssets(page);
  await page.addInitScript(()=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:['tip1','tip2','tip3'],
      modelConfig:{provider:'openai',model:'gpt-4o',maxTokens:128,temperature:0},
      providerAccessPoints:{},fallbackProviderIds:[],
    }}));
    localStorage.setItem('manus-task-queue-store',JSON.stringify({version:0,state:{tasks:[],runnerEnabled:false}}));
  });
  await page.goto(appUrl);
  await page.evaluate(async()=>{
    const moduleUrl='/src/secrets/SecretManager.ts';
    const {secretManager}=await import(moduleUrl);
    let saved=true;
    const fixture:ModelCheckFixture={waitingCheck:false,waitingDelete:false,holdCheck:false,failDelete:false};
    (window as unknown as FixtureWindow).modelCheckFixture=fixture;
    secretManager.hasSecret=async(provider:string)=>{
      if(provider!=='openai')return false;
      const atStart=saved;
      if(fixture.holdCheck){
        fixture.holdCheck=false;fixture.waitingCheck=true;
        await new Promise<void>(resolve=>{fixture.finishCheck=resolve;});
        fixture.waitingCheck=false;
      }
      return atStart;
    };
    secretManager.deleteSecret=async(provider:string)=>{
      if(provider!=='openai')throw Error('Unexpected fixture slot');
      fixture.waitingDelete=true;
      await new Promise<void>(resolve=>{fixture.finishDelete=resolve;});
      fixture.waitingDelete=false;
      if(fixture.failDelete)throw Error('Synthetic keychain is locked.');
      saved=false;
    };
  });
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByPlaceholder('Search settings...').fill('API key');
  await expect(page.getByText('Key saved',{exact:true})).toHaveCount(1);
  return {external,check:page.getByRole('button',{name:'Check local configuration',exact:true}),
    deletion:page.getByRole('button',{name:'Delete Key',exact:true}),
    ready:page.getByRole('status').filter({hasText:'A saved API key was found.'}),
    pending:page.getByRole('status').filter({hasText:'A keychain change is in progress.'}),
    stale:page.getByRole('status').filter({hasText:'Credential status changed.'})};
}
test.use({serviceWorkers:'block'});
test('a displayed local key receipt disappears at delete start and cannot survive a failed mutation',async({page})=>{
  const {external,check,deletion,ready,pending,stale}=await setup(page);
  await check.click();await expect(ready).toBeVisible();
  await page.evaluate(()=>{(window as unknown as FixtureWindow).modelCheckFixture.failDelete=true;});
  await deletion.click();await expect(pending).toBeVisible();
  await expect(check).toBeDisabled();await expect(ready).toHaveCount(0);
  await page.evaluate(()=>(window as unknown as FixtureWindow).modelCheckFixture.finishDelete?.());
  await expect(stale).toBeVisible();await expect(ready).toHaveCount(0);
  await expect(check).toBeEnabled();await check.click();
  await expect(ready).toBeVisible(); // fresh synthetic vault check confirms the failed delete
  expect(external).toEqual([]);
});
test('a deferred old local check cannot show a green result after a real UI delete completes',async({page})=>{
  const {external,check,deletion,ready,pending,stale}=await setup(page);
  await check.click();await expect(ready).toBeVisible();
  await page.evaluate(()=>{(window as unknown as FixtureWindow).modelCheckFixture.holdCheck=true;});
  await check.click();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as FixtureWindow).modelCheckFixture.waitingCheck)).toBe(true);
  await deletion.click();await expect(pending).toBeVisible();
  await expect(check).toBeDisabled();await expect(ready).toHaveCount(0);
  await page.evaluate(()=>(window as unknown as FixtureWindow).modelCheckFixture.finishDelete?.());
  await expect(stale).toBeVisible();await expect(check).toBeEnabled();
  await check.click();
  const missing=page.getByRole('status').filter({hasText:'No readable API key was found'});
  await expect(missing).toBeVisible();
  await page.evaluate(()=>(window as unknown as FixtureWindow).modelCheckFixture.finishCheck?.());
  await expect.poll(()=>page.evaluate(()=>(window as unknown as FixtureWindow).modelCheckFixture.waitingCheck)).toBe(false);
  await expect(missing).toBeVisible();await expect(ready).toHaveCount(0);
  expect(external).toEqual([]);
});
