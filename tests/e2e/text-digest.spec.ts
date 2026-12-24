import {expect,test} from '@playwright/test';
import {createHash} from 'node:crypto';

for(const allow of [true,false])test('real SHA-256 utility: '+(allow?'exact approved digest':'denied without result'),async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const provider='http://127.0.0.1:11986',content='  Integrity example 🍎\r\nUnicode café اردو\n',input={content,algorithm:'sha256'};
  const expected=createHash('sha256').update(content,'utf8').digest('hex');
  const messages:Array<Array<{role:string;content:string}>>=[];
  const external:string[]=[];
  await page.route('**/*',async route=>{
    const r=route.request(),u=new URL(r.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==provider){external.push(u.origin);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(r.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(r.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'digest-fixture'}]}});
    if(r.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    messages.push(r.postDataJSON().messages);
    // Fixture supplies model wire text only. The app's real Web Crypto digest,
    // consent, parser and observation are not mocked.
    const reply=messages.length===1?'Action: Utility.textHash\nAction Input: '+JSON.stringify(input):'Final Answer: '+expected;
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.addInitScript(baseUrl=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
    onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:'ollama',model:'digest-fixture',baseUrl,maxTokens:4096,temperature:0},providerAccessPoints:{ollama:baseUrl}
  }})),provider);
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill('Use Utility.textHash with arguments: '+JSON.stringify(input));await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Execute tool Utility.textHash',{exact:true})).toBeVisible();
  expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual(input);
  await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
  expect(messages).toHaveLength(1);
  expect(JSON.stringify(messages)).not.toContain(expected);
  if(allow){
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText(expected,{exact:true}).first()).toBeVisible();
    expect(messages).toHaveLength(2);
    expect(messages[1].at(-1)?.content).toBe('Observation: '+expected);
    const events=await page.evaluate(()=>{
      const raw=JSON.parse(localStorage.getItem('manus-transcript-store')!).state.eventsBySession;
      return Object.values(raw).flat() as Array<{type:string;label:string;detail:string;success?:boolean}>;
    });
    const results=events.filter(e=>e.type==='tool_result'&&e.label==='Result: Utility.textHash');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({detail:expected,success:true});
  }else{
    await dialog.getByRole('button',{name:/^Deny/}).click();
    await expect(page.getByText(/Permission not granted for Utility.textHash/).first()).toBeVisible();
    expect(messages).toHaveLength(1);
    expect(JSON.stringify(messages)).not.toContain(expected);
    const events=await page.evaluate(()=>{
      const raw=JSON.parse(localStorage.getItem('manus-transcript-store')!).state.eventsBySession;
      return Object.values(raw).flat() as Array<{type:string;success?:boolean}>;
    });
    expect(events.some(e=>e.type==='tool_result'&&e.success)).toBe(false);
    expect(events.some(e=>e.type==='final_answer')).toBe(false);
  }
  expect(external).toEqual([]);
});
