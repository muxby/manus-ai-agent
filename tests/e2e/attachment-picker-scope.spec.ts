import { expect, test } from '@playwright/test';

test('a late chooser and unbound drop cannot attach to or revoke a different session',async({page})=>{
  const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const inferenceRequests:string[]=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(/\/api\/(chat|generate)|\/chat\/completions|messages$|generateContent/.test(url.pathname)&&route.request().method()==='POST')inferenceRequests.push(url.origin);
    return url.origin===new URL(base).origin?route.continue():route.abort();
  });
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('picker-scope-fixture'))return;
    sessionStorage.setItem('picker-scope-fixture','yes');
    localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',maxTokens:256,temperature:0},fallbackProviderIds:[]},version:0}));
    localStorage.setItem('manus-agent-store',JSON.stringify({state:{sessions:[
      {id:'picker_a',title:'Fixture A',status:'idle',timestamp:Date.now()},
      {id:'picker_b',title:'Fixture B',status:'idle',timestamp:Date.now()-1},
    ],currentSessionId:'picker_a'},version:0}));
  });
  await page.goto(base);
  const pickerButton=page.getByRole('button',{name:'Attach text file',exact:true});
  const editor=page.getByPlaceholder('Describe your next objective...');
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const choose=async()=>{const next=page.waitForEvent('filechooser');await pickerButton.click();return await next;};
  const file=(name:string)=>({name,mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC-INPUT-ONLY')});
  const select=async(id:string)=>{
    await page.locator(`[data-session-id="${id}"]`).click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await select('picker_b');
  // Keep one actual queued grant in B. The late A selection uses its exact
  // filename; it must not invalidate the separate task's file set.
  const options=button('Options');
  if(await options.getAttribute('aria-expanded')!=='true')await options.click();
  await button('Auto-run On').click();
  await (await choose()).setFiles(file('shared-synthetic.txt'));
  await expect(button('shared-synthetic.txt')).toBeVisible();
  await editor.fill('Queue synthetic-only fixture');
  await button('Send objective').click();
  const grant=button('Revoke shared-synthetic.txt');
  await expect(grant).toBeVisible();
  await select('picker_a');
  const late=await choose(),oldInput=late.element();
  await expect.poll(()=>oldInput.evaluate(el=>el.isConnected)).toBe(true);
  await select('picker_b');
  // The pending native chooser targets the old DOM input, not the new
  // mounted input. Chromium may refuse setting a detached element itself.
  await expect.poll(()=>oldInput.evaluate(el=>el.isConnected)).toBe(false);
  try{await late.setFiles(file('shared-synthetic.txt'),{timeout:2000});}
  catch(error){expect(String(error)).toMatch(/detached|not attached|not connected|timeout/i);}
  await expect(button('shared-synthetic.txt')).toHaveCount(0);
  await expect(grant).toBeVisible();
  // No viable producer owns the old global event. It cannot be retargeted
  // into B merely because B is selected.
  await page.evaluate(()=>{
    window.dispatchEvent(new CustomEvent('files-dropped',{detail:{files:[new File(['SYNTHETIC-INPUT-ONLY'],'shared-synthetic.txt',{type:'text/plain'})]}}));
  });
  await expect(button('shared-synthetic.txt')).toHaveCount(0);
  await expect(grant).toBeVisible();
  // A fresh chooser on B and the physical current composer drop stay usable.
  await (await choose()).setFiles(file('fresh-b.txt'));
  await expect(button('fresh-b.txt')).toBeVisible();
  const transfer=await page.evaluateHandle(()=>{
    const data=new DataTransfer();
    data.items.add(new File(['SYNTHETIC-DROP-ONLY'],'dropped-b.txt',{type:'text/plain'}));
    return data;
  });
  await editor.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," glass ")][1]').dispatchEvent('drop',{dataTransfer:transfer});
  await expect(button('dropped-b.txt')).toBeVisible();
  await transfer.dispose();
  await select('picker_a');
  await expect(button('fresh-b.txt')).toHaveCount(0);
  await expect(button('dropped-b.txt')).toHaveCount(0);
  await expect(grant).toHaveCount(0);
  await select('picker_b');
  await expect(button('fresh-b.txt')).toHaveCount(0);
  await expect(button('dropped-b.txt')).toHaveCount(0);
  await expect(grant).toBeVisible();
  expect(inferenceRequests).toEqual([]);
});
