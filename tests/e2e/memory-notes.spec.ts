import {expect,test,type Page} from '@playwright/test';
const url=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
const origin=new URL(url).origin;
const provider='http://127.0.0.1:11988';
const privateText='MEMORY-PRIVATE-FIXTURE 42 <img src="/invalid" /> اردو';
async function settings(page:Page) {
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'Memory & Storage',exact:true}).click();
}
test('local note CRUD survives reload without fake storage, model access or unrelated deletion', async({page})=>{
  const external:string[]=[];
  const localChats:unknown[]=[];
  let localRequests=0;
  await page.route('**/*',route=>{
    const request=route.request(), u=new URL(request.url());
    if(u.origin===origin) return route.continue();
    if(u.origin===provider) {
      localRequests++;
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(request.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(request.method()==='GET'&&u.pathname==='/api/tags')return route.fulfill({headers,json:{models:[{name:'memory-fixture'}]}});
      if(request.method()==='POST'&&u.pathname==='/api/chat'){
        localChats.push(request.postDataJSON());
        return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:'Final Answer: Ordinary fixture response.'}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    external.push(request.method());return route.abort();
  });
  await page.addInitScript(provider=>{
    const seed=(key:string,state:object)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify({version:0,state}));};
    seed('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],modelConfig:{provider:'ollama',model:'memory-fixture',baseUrl:provider,maxTokens:256,temperature:0},providerAccessPoints:{ollama:provider}});
    seed('manus-workspace-index',{documents:[{id:'file:unrelated',source:'file',title:'Other index',content:'OTHER_PAYLOAD',updatedAt:1}]});
  },provider);
  await page.goto(url); await settings(page);
  const manager=page.getByRole('group',{name:'Manage manual memory notes'});
  await expect(page.getByText('0 notes · 0 bytes')).toBeVisible();
  await expect(page.getByText('1 other saved search record')).toBeVisible();
  await expect(page.getByRole('button',{name:/Clear Vectors|Vacuum DB|Export Sessions|Clear Artifacts/})).toHaveCount(0);
  await manager.getByLabel('Memory title').fill('Synthetic note');
  await manager.getByLabel('Memory text').fill('🍎'.repeat(1025));
  await manager.getByRole('button',{name:'Add memory note'}).click();
  await expect(manager.getByRole('status')).toHaveText(/4 KiB/);
  await manager.getByLabel('Memory text').fill(privateText);
  await manager.getByRole('button',{name:'Add memory note'}).click();
  await expect(manager.getByRole('status')).toHaveText('Memory note added.');
  await expect(manager.locator('img')).toHaveCount(0);
  await expect(manager.getByText(privateText,{exact:true})).toBeVisible();
  const expectedBytes=Buffer.byteLength('Synthetic note')+Buffer.byteLength(privateText);
  await expect(page.getByText('1 note · '+expectedBytes+' bytes')).toBeVisible();
  expect(localRequests).toBe(0);
  await page.getByRole('button',{name:'Back to workspace'}).click();
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Reply with an ordinary greeting.');
  await composer.press('Enter');
  await expect(page.getByText('Ordinary fixture response.',{exact:true}).first()).toBeVisible();
  expect(localChats).toHaveLength(1);
  expect(JSON.stringify(localChats)).not.toContain('MEMORY-PRIVATE-FIXTURE');
  expect(JSON.stringify(localChats)).not.toContain('Synthetic note');
  expect(JSON.stringify(localChats)).not.toContain('Memory.readNote');
  const otherRecords=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.filter((d:{source:string})=>d.source!=='memory'));
  const preserved=await otherRecords();
  expect(preserved.map((d:{id:string})=>d.id)).toContain('file:unrelated');
  expect(preserved).toHaveLength(2); // completed ordinary task has its own session index record
  const noteID=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.find((d:{source:string})=>d.source==='memory').id);
  await page.reload();await settings(page);
  const note=manager.getByRole('article',{name:'Synthetic note'});
  await expect(note.getByText(privateText,{exact:true})).toBeVisible();
  await note.getByRole('button',{name:'Edit',exact:true}).click();
  await manager.getByLabel('Memory text').fill('Edited local text');
  await manager.getByRole('button',{name:'Save changes'}).click();
  await expect(note.getByText('Edited local text',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-workspace-index')!).state.documents.find((d:{source:string})=>d.source==='memory').id)).toBe(noteID);
  await note.getByRole('button',{name:'Remove',exact:true}).click();
  await note.getByRole('button',{name:'Keep note'}).click();
  await expect(note).toBeVisible();
  await note.getByRole('button',{name:'Remove',exact:true}).click();
  await note.getByRole('button',{name:'Confirm removal'}).click();
  await expect(note).toHaveCount(0);
  await page.reload();await settings(page);
  await expect(page.getByText('No manual memory notes saved.')).toBeVisible();
  await expect(page.getByText('2 other saved search records')).toBeVisible();
  const after=await otherRecords();
  // The normal session index refresh runs on reload and renews updatedAt. Its
  // identity, text and all other fields must match, and file records stay exact.
  const withoutSessionRefresh=(rows:Array<Record<string,unknown>>)=>rows.map(row=>row.source==='session'
    ? {...row,updatedAt:0}:row);
  expect(withoutSessionRefresh(after)).toEqual(withoutSessionRefresh(preserved));
  expect(external).toEqual([]);
});
