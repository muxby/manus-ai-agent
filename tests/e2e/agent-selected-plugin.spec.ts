import {expect,test} from '@playwright/test';
const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(base).origin;
const live=process.env.MANUS_PLUGIN_REAL_OLLAMA_URL;
const ollama=live||'http://127.0.0.1:11985',model=live?process.env.MANUS_PLUGIN_REAL_OLLAMA_MODEL:'qwen2.5:1.5b';
for(const grant of [true,false])test('normal agent '+(grant?'runs exactly one enabled local recipe':'denies the local recipe')+' without giving input or output to a model',async({page})=>{
 test.setTimeout(live?180000:60000);
 if(live){expect(ollama).toMatch(/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}$/);expect(model).toBeTruthy();}
 let id='';const posts:unknown[]=[],unknown:string[]=[];
 const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Content-Type'};
 await page.route('**/*',r=>{const req=r.request(),u=new URL(req.url());
   if(u.origin===origin&&['GET','HEAD'].includes(req.method())&&!u.pathname.startsWith('/api/'))return r.continue();
   if(u.origin===ollama){
     if(req.method()==='OPTIONS')return live?r.continue():r.fulfill({status:204,headers});
     if(u.pathname==='/api/tags'&&req.method()==='GET')return live?r.continue():r.fulfill({headers,json:{models:[{model,name:model}]}});
     if(u.pathname==='/api/chat'&&req.method()==='POST'){
       posts.push(req.postDataJSON());if(live)return r.continue();
       const content=JSON.stringify({kind:'invoke',action:'Plugin.runSelectedRecipe',reference:id});
       return r.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:JSON.stringify({done:false,message:{content}})+'\n'+JSON.stringify({done:true})+'\n'});
     }
   }
   unknown.push(req.method()+' '+req.url());return r.abort();
 });
 await page.addInitScript(({ollama,model})=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model,baseUrl:ollama,maxTokens:256,temperature:0},providerAccessPoints:{ollama}}})),{ollama,model});
 await page.goto(base);await page.getByRole('button',{name:'Plugins',exact:true}).click();
 const panel=page.getByRole('region',{name:'Local text plugins'});await panel.getByRole('button',{name:'Use example recipe'}).click();
 await panel.getByRole('button',{name:'Review recipe',exact:true}).click();await panel.getByRole('button',{name:'Enable reviewed recipe'}).click();
 const input='PRIVATE_LOCAL_INPUT alpha\n\n beta\n gamma';
 await panel.getByLabel('Text for this plugin').fill(input);await panel.getByRole('button',{name:'Preview one run'}).click();
 const stage=panel.getByRole('button',{name:'Add selected recipe task to composer'});await stage.evaluate(b=>(b as HTMLButtonElement).click());await expect(stage).toBeVisible();await stage.click();
 const composer=page.getByPlaceholder('Describe your next objective...');await expect(composer).toHaveValue(/^Use Plugin\.runSelectedRecipe with reference: [a-f0-9-]{36}$/);
 id=(await composer.inputValue()).slice(-36);expect(posts).toHaveLength(0);await composer.press('Enter');
 const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true}),preview=dialog.getByLabel('Exact selected recipe review');
 await expect(preview).toBeVisible({timeout:live?100000:12000});
 expect(JSON.parse(await preview.inputValue())).toMatchObject({format:'local-text/v1',name:'Count nonempty lines',steps:['trim-lines','drop-empty-lines','count-lines'],input});
 await dialog.getByRole('button',{name:grant?/^Allow once/:/^Deny/}).click();
 if(grant)await expect(page.getByText(/Output of the approved local recipe/).first()).toContainText('"3"');
 else await expect(page.getByText(/The selected recipe did not run/).first()).toBeVisible();
 expect(posts).toHaveLength(1);expect(JSON.stringify(posts)).not.toMatch(/PRIVATE_LOCAL_INPUT|Count nonempty lines|trim-lines/);expect(unknown).toEqual([]);
});
