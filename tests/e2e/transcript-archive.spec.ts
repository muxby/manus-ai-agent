import { test, expect } from '@playwright/test';

test('opens a selected exported transcript only as an inert, temporary local archive',async({page})=>{
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('archive-test-initialized'))return;
    sessionStorage.setItem('archive-test-initialized','yes');
    localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',maxTokens:256,temperature:0},fallbackProviderIds:[]},version:0}));
    localStorage.setItem('manus-agent-store',JSON.stringify({state:{sessions:[],currentSessionId:null},version:0}));
  });
  const baseUrl=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const externalRequests:string[]=[];
  const inferenceRequests:string[]=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(/\/api\/(chat|generate)|\/chat\/completions|messages$|generateContent/.test(url.pathname)&&route.request().method()==='POST')inferenceRequests.push(url.origin);
    if(url.origin===new URL(baseUrl).origin)return route.continue();
    externalRequests.push(url.origin);return route.abort();
  });
  await page.goto(baseUrl);
  await page.getByRole('button',{name:'History',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Session History'})).toBeVisible();
  const snapshot=()=>page.evaluate(()=>{
    const data:Record<string,string|null>={};
    for(const id of ['manus-agent-store','manus-transcript-store','manus-task-queue-store','manus-workspace-index'])data[id]=localStorage.getItem(id);
    return data;
  });
  const before=await snapshot();
  await page.getByRole('button',{name:'Open exported transcript',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Open exported transcript'});
  const picker=dialog.getByLabel('Select exported JSON transcript');
  const archive={format:'manus-chat-transcript-v1',session:{id:'never-reuse-private-id',title:'Selected synthetic archive',status:'completed',timestamp:null},
    messages:[{role:'user',timestamp:null,content:'<script>window.archiveExecuted=true</script><img src="https://example.invalid/pixel">\u202E'},
      {role:'assistant',timestamp:null,content:'A'.repeat(16384)+'End of second message'},
      {role:'assistant',timestamp:null,content:'000123',source:'verified-note-lookup'}]};
  const setArchive=(data:unknown)=>picker.setInputFiles({name:'Manus-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await setArchive(archive);
  await expect(dialog.getByRole('heading',{name:'Selected synthetic archive'})).toBeVisible();
  const body=dialog.getByLabel('Archived message text');
  await expect(body).toContainText('<script>window.archiveExecuted=true</script>');
  await expect(body).toContainText('⟦U+202E⟧');
  await expect(body.locator('script,img,a')).toHaveCount(0);
  expect(await page.evaluate(()=>Reflect.has(window,'archiveExecuted'))).toBe(false);
  await dialog.getByRole('button',{name:'Next message'}).click();
  await expect(dialog.getByText('Page 1 of 2',{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Next page'}).click();
  await expect(body).toHaveText('End of second message');
  await dialog.getByRole('button',{name:'Next message'}).click();
  await expect(body).toHaveText('000123');
  await expect(dialog.getByText(/this viewer cannot verify that claim/)).toBeVisible();
  await setArchive({...archive,toolCalls:[]});
  await expect(dialog.getByRole('alert')).toContainText('not a supported Manus JSON transcript');
  await expect(dialog.getByRole('region',{name:'Read-only transcript archive'})).toHaveCount(0);
  await setArchive(archive);
  await expect(body).toContainText('<script>');
  await dialog.getByRole('button',{name:'Close archive'}).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button',{name:'Open exported transcript',exact:true}).click();
  await expect(dialog.getByRole('region',{name:'Read-only transcript archive'})).toHaveCount(0);
  await dialog.getByRole('button',{name:'Close archive'}).click();
  expect(await snapshot()).toEqual(before);
  expect(externalRequests).not.toContain('https://example.invalid');
  expect(inferenceRequests).toEqual([]);
  await expect(page.getByText('No sessions yet. Start a task from the workspace to populate history.')).toBeVisible();
});
