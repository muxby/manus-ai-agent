import {expect,test} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

for(const allow of [true,false])test('selected workspace line read: '+(allow?'allow exact range':'deny no contents'),async({page},info)=>{
  const folder=info.outputPath('line-fixture');
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'sample.txt'),'OUTSIDE_FIRST\r\n  REQUESTED_CAFE 🍎\r\nREQUESTED_THIRD اردو\nOUTSIDE_LAST\n');
  await writeFile(join(folder,'other.txt'),'OTHER_FILE_PRIVATE');
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000', origin=new URL(app).origin;
  const provider='http://127.0.0.1:11987', input={path:'sample.txt',startLine:2,endLine:3};
  const requests:Array<Array<{role:string;content:string}>>=[];
  const external:string[]=[];
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin===origin)return route.continue();
    if(u.origin!==provider){external.push(u.origin);return route.abort();}
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});
    if(req.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'lines-fixture'}]}});
    if(req.method()!=='POST'||u.pathname!=='/api/chat')return route.abort();
    const messages=req.postDataJSON().messages;
    requests.push(messages);
    const reply=requests.length===1?'Action: Workspace.readLines\nAction Input: '+JSON.stringify(input):'Final Answer: The approved range contains two lines.';
    return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
  });
  await page.addInitScript(baseUrl=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:'ollama',model:'lines-fixture',baseUrl,maxTokens:4096,temperature:0},providerAccessPoints:{ollama:baseUrl}
    }}));
  },provider);
  await page.goto(app);
  await page.getByLabel('Select workspace folder').setInputFiles(folder);
  await expect(page.getByText(/line-fixture · 2 eligible text files/)).toBeVisible();
  const editor=page.getByPlaceholder('Describe your next objective...');
  await editor.fill('Use Workspace.readLines on sample.txt, lines 2 through 3. Return how many lines you read.');
  await editor.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Read lines 2–3 of “sample.txt” and send the text to ollama\/lines-fixture/)).toBeVisible();
  await expect(dialog.getByText(/The loopback Ollama service may forward requests\./)).toBeVisible();
  expect(JSON.parse((await dialog.getByLabel('Exact utility input').textContent())!)).toEqual(input);
  await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests)).not.toMatch(/REQUESTED_CAFE|REQUESTED_THIRD|OUTSIDE_FIRST|OUTSIDE_LAST|OTHER_FILE_PRIVATE/);
  if(allow){
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByText('The approved range contains two lines.',{exact:true}).first()).toBeVisible();
    expect(requests).toHaveLength(2);
    const observation=requests[1].at(-1)!.content;
    expect(observation.startsWith('Observation: ')).toBe(true);
    expect(JSON.parse(observation.slice('Observation: '.length))).toEqual({
      path:'sample.txt',startLine:2,endLine:3,lines:[{line:2,text:'  REQUESTED_CAFE 🍎'},{line:3,text:'REQUESTED_THIRD اردو'}]
    });
    expect(JSON.stringify(requests)).not.toMatch(/OUTSIDE_FIRST|OUTSIDE_LAST|OTHER_FILE_PRIVATE/);
    await expect.poll(()=>page.evaluate(()=>{
      const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      const index=JSON.parse(localStorage.getItem('manus-workspace-index')||'{}').state;
      const rows=Object.values(state?.messagesBySession||{}).flat() as Array<{role:string;content:string;privateFileTask?:boolean}>;
      const eventText=JSON.stringify({events:state?.eventsBySession,summaries:state?.summariesBySession,index:index?.documents});
      return {final:rows.some(row=>row.role==='assistant'&&row.content==='The approved range contains two lines.'&&row.privateFileTask===true),
        rawLinesRecorded:/REQUESTED_CAFE|REQUESTED_THIRD|OUTSIDE_FIRST|OUTSIDE_LAST|OTHER_FILE_PRIVATE/.test(eventText)};
    })).toEqual({final:true,rawLinesRecorded:false});
  }else{
    await dialog.getByRole('button',{name:/^Deny/}).click();
    await expect(page.getByText(/Permission not granted for Workspace.readLines/).first()).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests)).not.toMatch(/REQUESTED_CAFE|REQUESTED_THIRD|OUTSIDE_FIRST|OUTSIDE_LAST|OTHER_FILE_PRIVATE/);
  }
  expect(external).toEqual([]);
});
