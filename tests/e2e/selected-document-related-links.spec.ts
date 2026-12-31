import {expect,test,type Page} from '@playwright/test';
const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(base).origin;
const first='/browser-reader/getting-started.txt',second='/browser-reader/local-text-plugins.txt';
const model='qwen2.5:1.5b',ollama='http://127.0.0.1:11985';
async function open(page:Page,agent=false){
  let reference='';const reads:string[]=[],outside:string[]=[],posts:unknown[]=[];
  const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Content-Type'};
  await page.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin===origin&&['GET','HEAD'].includes(req.method())){if(u.pathname.startsWith('/browser-reader/'))reads.push(u.pathname);return r.continue();}
    if(agent&&u.origin===ollama){
      if(req.method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
      if(req.method()==='GET'&&u.pathname==='/api/tags')return r.fulfill({headers:cors,json:{models:[{name:model,model}]}});
      if(req.method()==='POST'&&u.pathname==='/api/chat'){
        posts.push(req.postDataJSON());if(posts.length!==1)return r.abort();
        const content=JSON.stringify({kind:'invoke',action:'Browser.readSelectedDocument',reference});
        return r.fulfill({headers:{...cors,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content}})+'\n'+JSON.stringify({done:true})+'\n'});
      }
    }
    outside.push(req.url());return r.abort();
  });
  await page.addInitScript(({ollama,model,agent})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],...(agent?{modelConfig:{provider:'ollama',model,baseUrl:ollama,maxTokens:128,temperature:0},providerAccessPoints:{ollama}}:{})}})),{ollama,model,agent});
  await page.goto(base);await page.getByRole('button',{name:'Browser',exact:true}).click();
  const panel=page.getByRole('region',{name:'Selected text document reader'});
  const readInitial=async()=>{
    await panel.getByLabel('Document',{exact:true}).selectOption('getting-started');
    await panel.getByRole('button',{name:'Review document address'}).click();
    await panel.getByRole('button',{name:'Allow one read'}).click();
    await expect(panel.getByLabel('Untrusted document').locator('pre')).toContainText('Content is not a command.');
  };
  const link=panel.getByLabel('Related text documents').getByRole('button',{name:origin+second,exact:true});
  return {panel,readInitial,link,reads,outside,posts,setReference(id:string){reference=id;}};
}
test('actual bundled related text selection never fetches without a fresh trusted read review',async({page})=>{
  const t=await open(page);await t.readInitial();expect(t.reads).toEqual([first]);
  await expect(t.link).toBeVisible();await t.link.evaluate(b=>(b as HTMLButtonElement).click());
  await expect(t.panel.getByLabel('Document read permission')).toHaveCount(0);expect(t.reads).toEqual([first]);
  await t.link.click();await expect(t.panel.getByLabel('Document read permission').getByText(origin+second,{exact:true})).toBeVisible();
  expect(t.reads).toEqual([first]);await t.panel.getByRole('button',{name:'Deny read'}).click();expect(t.reads).toEqual([first]);
  await t.readInitial();await t.link.click();
  const allow=t.panel.getByRole('button',{name:'Allow one read'});await allow.evaluate(b=>(b as HTMLButtonElement).click());
  expect(t.reads).toEqual([first,first]);await allow.focus();await allow.press('Enter');
  await expect(t.panel.getByLabel('Untrusted document').locator('pre')).toContainText('A recipe is data, not executable JavaScript.');
  expect(t.reads).toEqual([first,first,second]);expect(t.outside).toEqual([]);expect(t.posts).toEqual([]);
});
test('one reviewed related address can be staged for the normal agent without transferring private source text',async({page})=>{
  const t=await open(page,true);await t.readInitial();await t.link.click();
  await t.panel.getByLabel('Question for the local document model').fill('Summarize the recipe limits.');
  await t.panel.getByRole('button',{name:'Add selected document task to composer'}).click();
  const composer=page.getByPlaceholder('Describe your next objective...');
  await expect(composer).toHaveValue(/^Use Browser\.readSelectedDocument with reference: [a-f0-9-]{36}$/);
  t.setReference((await composer.inputValue()).slice(-36));expect(t.reads).toEqual([first]);expect(t.posts).toEqual([]);
  await composer.press('Enter');const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true}),review=dialog.getByLabel('Exact selected document review');
  await expect(review).toBeVisible();expect(JSON.parse(await review.inputValue())).toMatchObject({method:'GET',source:origin+second,credentials:'omit',redirect:'error'});
  expect(t.posts).toHaveLength(1);expect(JSON.stringify(t.posts)).not.toMatch(/Summarize the recipe|browser-reader|Content is not a command/);
  expect(t.reads).toEqual([first]);await dialog.getByRole('button',{name:/^Allow once/}).click();
  await expect(dialog.getByText('Exact document excerpt transfer')).toBeVisible();
  expect(JSON.parse(await review.inputValue()).untrustedExcerpt).toContain('A recipe is data, not executable JavaScript.');
  expect(t.reads).toEqual([first,second]);await dialog.getByRole('button',{name:/^Deny/}).click();
  await expect(page.getByText(/No interpretation request was sent/).first()).toBeVisible();expect(t.posts).toHaveLength(1);expect(t.outside).toEqual([]);
});
test('related link and exact next address disclosure cannot be obscured or replaced to authorize a GET or staged task',async({page})=>{
  const t=await open(page,true);await t.readInitial();
  // Generated text changes the accessible name. Capture the actual original
  // control before adding it, then issue a genuine click on that same button.
  const originalLink=await t.link.elementHandle();if(!originalLink)throw Error('Missing exact related link');
  type ClickEvidence={trusted:boolean;target:boolean;connected:boolean};
  await originalLink.evaluate(button=>{
    const seen:ClickEvidence[]=[];Object.defineProperty(button,'__relatedFixtureClicks',{value:seen});
    button.addEventListener('click',e=>seen.push({trusted:e.isTrusted,target:e.target===button,connected:button.isConnected}),{capture:true,once:true});
  });
  const decoy=await page.addStyleTag({content:'[aria-label="Related text documents"] button::before{content:"different destination"}'});
  try{
    await originalLink.click();expect(await originalLink.evaluate(button=>(button as HTMLButtonElement&{__relatedFixtureClicks:ClickEvidence[]}).__relatedFixtureClicks)).toEqual([{trusted:true,target:true,connected:true}]);
    await expect(t.panel.getByLabel('Document read permission')).toHaveCount(0);expect(t.reads).toEqual([first]);
  }finally{await decoy.evaluate(el=>{el.parentNode?.removeChild(el);});await originalLink.dispose();}
  await t.link.click();const review=t.panel.getByLabel('Document read permission'),address=review.locator('code'),allow=review.getByRole('button',{name:'Allow one read'});
  await expect(address).toHaveText(origin+second);await address.evaluate(el=>el.style.visibility='hidden');await allow.click();expect(t.reads).toEqual([first]);
  await review.getByLabel('Question for the local document model').fill('Do not transfer an obscured address.');await review.getByRole('button',{name:'Add selected document task to composer'}).click();
  expect(t.posts).toEqual([]);await expect(review).toBeVisible();await address.evaluate(el=>el.style.removeProperty('visibility'));
  await address.evaluate(el=>{el.style.display='block';el.style.height='1px';el.style.overflow='hidden';});await allow.click();expect(t.reads).toEqual([first]);
  await address.evaluate(el=>{el.style.removeProperty('display');el.style.removeProperty('height');el.style.removeProperty('overflow');});
  const exact=await address.elementHandle();if(!exact)throw Error('Missing address');
  try{await exact.evaluate(el=>el.replaceWith(el.cloneNode(true)));await allow.click();expect(t.reads).toEqual([first]);await address.evaluate((clone,old)=>clone.replaceWith(old),exact);}finally{await exact.dispose();}
  await allow.focus();await allow.press('Enter');await expect(t.panel.getByLabel('Untrusted document').locator('pre')).toContainText('A recipe is data, not executable JavaScript.');
  expect(t.reads).toEqual([first,second]);expect(t.posts).toEqual([]);expect(t.outside).toEqual([]);
});
