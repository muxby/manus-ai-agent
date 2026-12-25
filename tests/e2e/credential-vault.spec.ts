import { expect, test, type Page } from '@playwright/test';
import { allowOnlyPreviewAssets, isolatedPreviewUrl as appUrl } from './fixtures/isolated-preview';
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
  const otherDraft=page.getByRole('textbox',{name:'OpenAI API access point'});
  await otherDraft.fill('https://api.openai.com/v1/');
  await page.getByRole('textbox',{name:'Ollama Local API access point'}).fill('http://127.0.0.1:12345/');
  await page.getByRole('button',{name:'Save Ollama Local access point'}).click();
  await expect(page.getByRole('status').filter({hasText:'Saved access point.'})).toBeVisible();
  await expect(otherDraft).toHaveValue('https://api.openai.com/v1/');
});


test('invalid legacy credential URL is not displayed or silently replaced until a reviewed explicit endpoint save',async({page})=>{
  const legacy='https://fixture:SYNTHETIC_PRIVATE_ENDPOINT_CANARY@api.openai.com/v1';
  const calls:string[]=[];
  await page.route('**/*',route=>{const address=new URL(route.request().url());if(address.origin===new URL(url).origin)return route.continue();calls.push(address.href);return route.abort();});
  await page.addInitScript(legacy=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'openai',model:'gpt-4o',baseUrl:legacy,maxTokens:128,temperature:0},providerAccessPoints:{},fallbackProviderIds:[]}})),legacy);
  await page.goto(url); await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'API Keys',exact:true}).click();
  const address=page.getByRole('textbox',{name:'OpenAI API access point'});
  const save=page.getByRole('button',{name:'Save OpenAI access',exact:true});
  await expect(address).toHaveValue(''); await expect(save).toBeDisabled();
  await expect(page.getByText('The saved access point is invalid or unsupported.',{exact:false})).toBeVisible();
  await expect(page.getByText('SYNTHETIC_PRIVATE_ENDPOINT_CANARY',{exact:false})).toHaveCount(0);
  const preferences=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ai-agent-settings')!).state);
  expect((await preferences()).modelConfig.baseUrl).toBe(legacy); expect((await preferences()).providerAccessPoints.openai).toBeUndefined();
  await page.getByRole('button',{name:'Use default OpenAI access point',exact:true}).click();
  await expect(address).toHaveValue('https://api.openai.com/v1'); await expect(save).toBeEnabled();
  // Default selection is a draft only, with no endpoint bind or network call.
  expect((await preferences()).modelConfig.baseUrl).toBe(legacy); expect((await preferences()).providerAccessPoints.openai).toBeUndefined(); expect(calls).toEqual([]);
  await save.click(); await expect(page.getByRole('status').filter({hasText:'Saved access point.'})).toBeVisible();
  expect((await preferences()).providerAccessPoints.openai).toBe('https://api.openai.com/v1');
  expect((await preferences()).modelConfig.baseUrl).toBe('https://api.openai.com/v1'); expect(calls).toEqual([]);
});

// Dev-browser UI fixture only. A synthetic presence/delete boundary never
// reads or supplies a real key; native keychain behavior has separate tests.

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

test.describe('synthetic keychain change receipt ownership',()=>{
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
    // Wait for the old promise's UI opportunity, not just the synthetic resolver.
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(missing).toBeVisible();await expect(ready).toHaveCount(0);
    expect(external).toEqual([]);
  });
});
