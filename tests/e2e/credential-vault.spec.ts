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
  const otherDraft=page.getByRole('textbox',{name:'OpenAI API access point'});
  await otherDraft.fill('https://api.openai.com/v1/');
  await page.getByRole('textbox',{name:'Ollama Local API access point'}).fill('http://127.0.0.1:12345/');
  await page.getByRole('button',{name:'Save Ollama Local access point'}).click();
  await expect(page.getByRole('status').filter({hasText:'Saved access point: http://127.0.0.1:12345'})).toBeVisible();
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
