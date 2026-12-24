import {expect,test} from '@playwright/test';
for(const kind of ['valid','invalid','deny','unsupported'] as const)test('restricted JSON schema tool: '+kind,async({page})=>{
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
  const provider='http://127.0.0.1:11984';
  const schema={'$schema':'https://json-schema.org/draft/2020-12/schema',type:'object',additionalProperties:false,
    properties:{name:{type:'string',minLength:2},age:{type:'integer',minimum:18},active:{type:'boolean'}},required:['name','age','active']};
  const input={schemaStr:JSON.stringify(kind==='unsupported'?{...schema,$ref:'https://schema.invalid/not-loaded'}:schema),
    dataStr:JSON.stringify(kind==='invalid'?{name:'Café 🍎',age:17,active:false,extra:'ordinary text'}:{name:'Café 🍎',age:21,active:false})};
  const requests:Array<Array<{role:string;content:string}>>=[],external:string[]=[];
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==provider){external.push(u.origin);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'schema-fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    requests.push(req.postDataJSON().messages);
    const reply=requests.length===1||kind==='unsupported'
      ?'Action: Utility.jsonSchemaValidate\nAction Input: '+JSON.stringify(input)
      :'Final Answer: Fixture reported validation result.';
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.addInitScript(baseUrl=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
    onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:'ollama',model:'schema-fixture',baseUrl,maxTokens:4096,temperature:0},providerAccessPoints:{ollama:baseUrl}
  }})),provider);
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  // Natural-language request leaves validation of the model's proposed schema
  // to the actual bounded utility preflight rather than a test-side parser.
  await editor.fill('Use Utility.jsonSchemaValidate on the supplied schema and document: '+JSON.stringify(input));
  await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  const events=async()=>page.evaluate(()=>{
    const raw=JSON.parse(localStorage.getItem('manus-transcript-store')!).state.eventsBySession;
    return Object.values(raw).flat() as Array<{type:string;label:string;detail:string;success?:boolean}>;
  });
  if(kind==='unsupported'){
    await expect(page.getByText(/The model could not produce a valid step/).first()).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect((await events()).some(e=>e.type==='tool_call'||e.type==='tool_result'||e.type==='final_answer')).toBe(false);
    expect(requests).toHaveLength(3);
    expect(external).toEqual([]);
    return;
  }
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Execute tool Utility.jsonSchemaValidate',{exact:true})).toBeVisible();
  expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual(input);
  await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
  expect(requests).toHaveLength(1);
  if(kind==='deny'){
    await dialog.getByRole('button',{name:/^Deny/}).click();
    await expect(page.getByText(/Permission not granted for Utility.jsonSchemaValidate/).first()).toBeVisible();
    expect(requests).toHaveLength(1);
    expect((await events()).some(e=>e.type==='tool_result'&&e.success||e.type==='final_answer')).toBe(false);
  }else{
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText('Fixture reported validation result.',{exact:true}).first()).toBeVisible();
    expect(requests).toHaveLength(2);
    const observation=requests[1].at(-1)!.content;
    expect(observation.startsWith('Observation: ')).toBe(true);
    const expected=kind==='valid'?{valid:true,issues:[]}:
      {valid:false,issues:[{code:'unexpected-property'},{field:'age',code:'minimum'}]};
    expect(JSON.parse(observation.slice('Observation: '.length))).toEqual(expected);
    const results=(await events()).filter(e=>e.type==='tool_result'&&e.label==='Result: Utility.jsonSchemaValidate');
    expect(results).toHaveLength(1);expect(results[0].success).toBe(true);
    expect(JSON.parse(results[0].detail)).toEqual(expected);
  }
  expect(external).toEqual([]);
});
