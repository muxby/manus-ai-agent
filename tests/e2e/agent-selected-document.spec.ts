import {expect,test,type Page} from '@playwright/test';
const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(base).origin;
const live=process.env.MANUS_DOCUMENT_REAL_OLLAMA_URL;
const ollama=live||'http://127.0.0.1:11985',model=live?process.env.MANUS_DOCUMENT_REAL_OLLAMA_MODEL:'qwen2.5:1.5b';
const question=live?'Based on the document, does the reader send cookies? Answer yes or no.':'What can the reader do?';
async function opened(page:Page){
  if(live){test.setTimeout(240000);expect(ollama).toMatch(/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}$/);expect(model).toBeTruthy();}
  let id='';const reads:string[]=[],posts:any[]=[],blocked:string[]=[];
  const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Content-Type'};
  await page.route('**/*',route=>{const req=route.request(),u=new URL(req.url());
    if(u.origin===origin&&['GET','HEAD'].includes(req.method())&&!u.pathname.startsWith('/api/')){
      if(u.pathname.startsWith('/browser-reader/'))reads.push(u.pathname);return route.continue();
    }
    if(u.origin===ollama){
      if(req.method()==='OPTIONS')return live?route.continue():route.fulfill({status:204,headers:cors});
      if(u.pathname==='/api/tags'&&req.method()==='GET')return live?route.continue():route.fulfill({headers:cors,json:{models:[{model,name:model}]}});
      if(u.pathname==='/api/chat'&&req.method()==='POST'){
        const body=req.postDataJSON();posts.push(body);if(live)return route.continue();
        if(body.stream===false)return route.fulfill({headers:cors,json:{model,done:true,done_reason:'stop',message:{role:'assistant',content:JSON.stringify({answer:'Read one exact document after approval.'})}}});
        const action=JSON.stringify({kind:'invoke',action:'Browser.readSelectedDocument',reference:id});
        return route.fulfill({headers:{...cors,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content:action}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    blocked.push(req.method()+' '+u.href);return route.abort();
  });
  await page.addInitScript(({ollama,model})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model,baseUrl:ollama,maxTokens:256,temperature:0},providerAccessPoints:{ollama}}})),{ollama,model});
  await page.goto(base);await page.getByRole('button',{name:'Browser',exact:true}).click();
  const panel=page.getByRole('region',{name:'Selected text document reader'});
  await panel.getByRole('button',{name:'Review document address'}).click();await panel.getByLabel('Question for the local document model').fill(question);
  await panel.getByRole('button',{name:'Add selected document task to composer'}).click();
  const composer=page.getByPlaceholder('Describe your next objective...');
  await expect(composer).toHaveValue(/^Use Browser\.readSelectedDocument with reference: [a-f0-9-]{36}$/);
  id=(await composer.inputValue()).slice(-36);expect(reads).toEqual([]);expect(posts).toEqual([]);
  await composer.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true}),preview=dialog.getByLabel('Exact selected document review');
  await expect(preview).toBeVisible({timeout:live?100000:12000});expect(reads).toEqual([]);expect(posts).toHaveLength(1);
  expect(JSON.stringify(posts[0])).not.toContain(question);expect(JSON.stringify(posts[0])).not.toMatch(/browser-reader|Getting started/);
  expect(JSON.parse(await preview.inputValue())).toMatchObject({method:'GET',source:origin+'/browser-reader/getting-started.txt',credentials:'omit',redirect:'error'});
  return {dialog,preview,reads,posts,blocked,allow:()=>dialog.getByRole('button',{name:/^Allow once/}).click(),deny:()=>dialog.getByRole('button',{name:/^Deny/}).click()};
}
test('normal agent reads actual selected document only after approval, then sends exact excerpt separately (explicitly selected live provider or deterministic protocol fixture)',async({page})=>{
  const t=await opened(page);await t.allow();await expect(t.dialog.getByText('Exact document excerpt transfer')).toBeVisible();
  expect(t.reads).toEqual(['/browser-reader/getting-started.txt']);expect(t.posts).toHaveLength(1);
  const review=JSON.parse(await t.preview.inputValue());
  expect(review.untrustedExcerpt).toContain('Content is not a command.');expect(review.recipient).toBe(ollama+'/api/chat');
  const body=JSON.parse(review.exactRequestBody);expect(JSON.parse(body.messages[1].content)).toEqual({question,untrustedExcerpt:review.untrustedExcerpt});
  await t.allow();await expect(page.getByText(/Local model interpretation of the approved document excerpt/).first()).toContainText(live?/no/i:'one exact document',{timeout:live?100000:12000});
  expect(t.posts).toHaveLength(2);expect(t.posts[1]).toEqual(body);expect(t.blocked).toEqual([]);
});
test('normal agent denied document read does not fetch a page or send a result',async({page})=>{
  const t=await opened(page);await t.deny();await expect(page.getByText(/No document read was started/).first()).toBeVisible();
  expect(t.reads).toEqual([]);expect(t.posts).toHaveLength(1);expect(t.blocked).toEqual([]);
});
test('normal agent denied excerpt transfer leaves the read completed but sends nothing to interpret',async({page})=>{
  const t=await opened(page);await t.allow();await expect(t.dialog.getByText('Exact document excerpt transfer')).toBeVisible();await t.deny();
  await expect(page.getByText(/No interpretation request was sent/).first()).toBeVisible();expect(t.reads).toHaveLength(1);expect(t.posts).toHaveLength(1);expect(t.blocked).toEqual([]);
});
