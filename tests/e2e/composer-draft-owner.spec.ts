import { expect, test } from '@playwright/test';

test('unsent composer text stays with its selected session through switch, reload, submit and delete',async({page})=>{
  const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const inference:string[]=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(/\/api\/(chat|generate)|\/chat\/completions|messages$|generateContent/.test(url.pathname)&&route.request().method()==='POST')inference.push(url.origin);
    return url.origin===new URL(base).origin?route.continue():route.abort();
  });
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('draft-owner-fixture'))return;
    sessionStorage.setItem('draft-owner-fixture','yes');localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({state:{onboarding_complete:true,shownTips:[],
      modelConfig:{provider:'ollama',model:'qwen2.5:1.5b',maxTokens:256,temperature:0},fallbackProviderIds:[]},version:0}));
    localStorage.setItem('manus-agent-store',JSON.stringify({state:{sessions:[
      {id:'draft_a',title:'Fixture A',status:'idle',timestamp:Date.now()},
      {id:'draft_b',title:'Fixture B',status:'idle',timestamp:Date.now()-1},
    ],currentSessionId:'draft_a'},version:0}));
    localStorage.setItem('manus-composer-draft','UNOWNED LEGACY TEXT');
    localStorage.setItem('manus-composer-draft-v2:session:draft_a','A initial private synthetic draft');
    localStorage.setItem('manus-composer-draft-v2:session:draft_b','B initial synthetic draft');
    localStorage.setItem('manus-composer-draft-v2:new','separate new-session draft');
  });
  await page.goto(base);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const select=async(id:string)=>{
    await page.locator(`[data-session-id="${id}"]`).click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await expect(editor).toHaveValue('A initial private synthetic draft');
  await editor.fill('A unsent, kept in A');
  const old=await editor.elementHandle();
  await select('draft_b');
  await expect(editor).toHaveValue('B initial synthetic draft');
  expect(await old!.evaluate(el=>el.isConnected)).toBe(false);
  // Former unowned draft events cannot append text to whichever session is active.
  await page.evaluate(()=>{
    window.dispatchEvent(new CustomEvent('manus:insert-composer-text',{detail:{text:'UNOWNED INPUT'}}));
    window.dispatchEvent(new CustomEvent('url-dropped',{detail:{url:'https://example.invalid/stale'}}));
  });
  await expect(editor).toHaveValue('B initial synthetic draft');
  await editor.fill('B submitted fixture');
  await select('draft_a');await expect(editor).toHaveValue('A unsent, kept in A');
  await page.reload();await expect(editor).toHaveValue('A unsent, kept in A');
  await select('draft_b');await expect(editor).toHaveValue('B submitted fixture');
  const options=button('Options');if(await options.getAttribute('aria-expanded')!=='true')await options.click();
  await button('Auto-run On').click();
  await button('Send objective').click();
  await expect(editor).toHaveValue('');
  const task=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks.find((item:{sessionId:string})=>item.sessionId==='draft_b'));
  expect(task.status).toBe('queued');expect(task.payload).toContain('B submitted fixture');expect(task.payload).not.toContain('A unsent');expect(task.payload).not.toContain('UNOWNED LEGACY TEXT');
  await select('draft_a');await expect(editor).toHaveValue('A unsent, kept in A');
  await page.reload();await expect(editor).toHaveValue('A unsent, kept in A');
  await page.locator('[data-session-id="draft_a"]').getByRole('button',{name:'Session options'}).click({force:true});
  await button('Delete').click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click();
  await expect(editor).toHaveValue('separate new-session draft');
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:draft_a'))).toBeNull();
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:session:draft_b'))).toBeNull();
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft'))).toBe('UNOWNED LEGACY TEXT');
  // A successful send from the unselected composer consumes only its separate
  // original draft before selecting the new session.
  if(await options.getAttribute('aria-expanded')!=='true')await options.click();
  await expect(button('Auto-run Off')).toBeVisible();
  await button('Send objective').click();
  await expect(editor).toHaveValue('');
  expect(await page.evaluate(()=>localStorage.getItem('manus-composer-draft-v2:new'))).toBeNull();
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks);
  expect(saved.some((item:{payload:string})=>item.payload.includes('separate new-session draft'))).toBe(true);
  expect(saved.every((item:{payload:string})=>!item.payload.includes('A unsent')&&!item.payload.includes('UNOWNED LEGACY TEXT'))).toBe(true);
  expect(inference).toEqual([]);
});
