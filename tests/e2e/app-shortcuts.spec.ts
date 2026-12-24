import { expect, test, type Page } from '@playwright/test';

const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
async function launch(page:Page) {
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin ? r.continue() : r.abort());
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3']}})));
  await page.goto(url); await expect(page.getByPlaceholder('Describe your next objective...')).toBeVisible();
}
const count=(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.sessions?.length ?? 0);

test('New blank session fires once per press, never opens templates and does not repeat while held',async({page})=>{
  await launch(page); const initial=await count(page);
  await page.keyboard.down('Control'); await page.keyboard.down('n'); await page.keyboard.down('n'); await page.keyboard.up('n'); await page.keyboard.up('Control');
  await expect.poll(()=>count(page)).toBe(initial+1);
  await expect(page.getByRole('heading',{name:'Session Templates'})).toHaveCount(0);
  await page.keyboard.press('Control+k'); await expect(page.getByPlaceholder('What do you want to do?')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByPlaceholder('What do you want to do?')).toHaveCount(0);
  await page.keyboard.press('Control+,'); await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
});

test('remap, re-use and restore the real command without conflicts after reload',async({page})=>{
  await launch(page); await page.getByRole('button',{name:'Application settings'}).click(); await page.getByRole('button',{name:'Keyboard Shortcuts'}).click();
  await expect(page.getByRole('combobox')).toHaveCount(4);
  const binding=page.getByLabel('Shortcut for Command palette',{exact:true});
  await binding.selectOption('3'); await expect(binding).toHaveValue('3');
  await expect(page.getByLabel('Shortcut for Open settings').locator('option[value="3"]')).toBeDisabled();
  await page.getByRole('button',{name:'Back to workspace'}).click(); await page.reload();
  await expect(page.getByPlaceholder('Describe your next objective...')).toBeVisible();
  const palette=page.getByPlaceholder('What do you want to do?');
  await page.keyboard.press('Control+k'); await expect(palette).toHaveCount(0);
  await page.keyboard.press('Alt+Shift+Digit3'); await expect(palette).toBeVisible(); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+,'); await page.getByRole('button',{name:'Keyboard Shortcuts'}).click(); await expect(binding).toHaveValue('3');
  await binding.selectOption('default'); await page.keyboard.press('Control+k'); await expect(palette).toBeVisible();
});

test('clipboard privacy: startup and palette never collect clipboard text, literal paste marker remains input, explicit copy still works',async({page})=>{
  // Stub both operations before any app module evaluates. The private-looking
  // canary is inert fixture text, not any actual clipboard or secret.
  const canary='UNSOLICITED_CLIPBOARD_FIXTURE_ONLY';
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.addInitScript(canary=>{
    const state={reads:0,writes:[] as string[]};
    const fake={readText:async()=>{state.reads++;return canary;},writeText:async(text:string)=>{state.writes.push(text);}};
    Object.defineProperty(navigator,'clipboard',{value:fake,configurable:true});
    (window as any).__clipboardPrivacyFixture={state,fake};
  },canary);
  await page.goto(url);
  await expect(page.getByText('Welcome to AI Agent')).toBeVisible();
  expect(await page.evaluate(()=>navigator.clipboard===(window as any).__clipboardPrivacyFixture.fake)).toBe(true);
  // The old singleton performed a read every second on module load.
  await page.waitForTimeout(1200);
  expect(await page.evaluate(()=>(window as any).__clipboardPrivacyFixture.state)).toEqual({reads:0,writes:[]});
  await page.getByRole('button',{name:'Skip Setup',exact:true}).click();
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Keep literal @paste inside this draft.');
  await expect(composer).toHaveValue('Keep literal @paste inside this draft.');
  // No old global capture event can expose or insert clipboard data.
  await page.evaluate(canary=>window.dispatchEvent(new CustomEvent('clipboard-captured',{detail:{text:canary}})),canary);
  await expect(page.getByText(/Clipboard captured/)).toHaveCount(0);
  await expect(composer).toHaveValue('Keep literal @paste inside this draft.');
  expect(await page.evaluate(canary=>Object.values(localStorage).some(value=>value.includes(canary)),canary)).toBe(false);
  // A user-issued normal paste event is not intercepted. No OS clipboard is
  // accessed by this synthetic event, so default insertion is not asserted.
  const allowed=await composer.evaluate(node=>{
    const data=new DataTransfer();data.setData('text/plain','explicit fixture paste');
    return node.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
  });
  expect(allowed).toBe(true);
  const initialSessions=await count(page);
  await page.keyboard.press('Control+n');
  // Verify the actual new session is selected in the sidebar; copying must
  // target a real saved session rather than an unselected workspace draft.
  await expect.poll(()=>count(page)).toBe(initialSessions+1);
  const getSelected=()=>page.evaluate(()=>{
    const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
    const selected=state?.sessions?.find((row:{id:string})=>row.id===state?.currentSessionId);
    return selected ? {id:selected.id,title:selected.title}:null;
  });
  await expect.poll(getSelected).toMatchObject({title:'New Session'});
  const selected=(await getSelected())!;
  const selectedRow=page.locator('[data-session-id="'+selected.id+'"]');
  await expect(selectedRow).toBeVisible();
  await expect(selectedRow).toHaveClass(/border-accent-purple/);
  await page.keyboard.press('Control+k');
  const palette=page.getByPlaceholder('What do you want to do?');
  await expect(palette).toBeVisible();
  await expect(page.getByText(/Clipboard History/)).toHaveCount(0);
  await expect(page.getByText(canary,{exact:true})).toHaveCount(0);
  await page.waitForTimeout(1100);
  expect(await page.evaluate(()=>(window as any).__clipboardPrivacyFixture.state)).toEqual({reads:0,writes:[]});
  await page.getByRole('button',{name:/^Copy current session/}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__clipboardPrivacyFixture.state.writes.length)).toBe(1);
  const result=await page.evaluate(()=>(window as any).__clipboardPrivacyFixture.state);
  expect(result.reads).toBe(0);
  expect(result.writes[0]).toContain('# Session transcript');
  expect(result.writes[0]).toContain('New Session');
  expect(result.writes[0]).not.toContain(canary);
  expect(result.writes[0]).not.toContain('Keep literal @paste');
  expect(await page.evaluate(canary=>Object.values(localStorage).some(value=>value.includes(canary)),canary)).toBe(false);
});

test('rapid palette reopen: close from New Session cannot asynchronously close the next palette',async({page})=>{
  await launch(page);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.focus();
  const initial=await count(page);
  // Dispatch both shortcut keydowns into the actual app handler in one JS
  // turn, the worst-case timing for two queued keyboard actions. No store
  // mutation and no clipboard or inference.
  await page.evaluate(()=>{
    const target=document.activeElement;
    if(!(target instanceof HTMLElement))throw Error('No active keyboard target.');
    for(const key of ['n','k']){
      target.dispatchEvent(new KeyboardEvent('keydown',{
        key,code:'Key'+key.toUpperCase(),ctrlKey:true,bubbles:true,cancelable:true,
      }));
    }
  });
  await expect.poll(()=>count(page)).toBe(initial+1);
  const selected=await page.evaluate(()=>{
    const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
    return state?.sessions?.find((row:{id:string})=>row.id===state?.currentSessionId)?.id;
  });
  expect(selected).toBeTruthy();
  await expect(page.locator('[data-session-id="'+selected+'"]')).toHaveClass(/border-accent-purple/);
  // Let the already-queued macrotasks run. This is an observation boundary,
  // not a timing workaround: the app must still own the open palette.
  const opened=()=>page.evaluate(async()=>{
    await new Promise<void>(resolve=>window.setTimeout(resolve,0));
    const moduleUrl='/src/store/useUIStore.ts';
    const {useUIStore}=await import(moduleUrl);
    return useUIStore.getState().commandPaletteOpen;
  });
  await expect.poll(opened).toBe(true);
  await expect(page.getByPlaceholder('What do you want to do?')).toBeVisible();
  await expect(page.getByRole('button',{name:/^Copy current session/})).toBeVisible();
  // The same pair works even if the previous palette is still open: a
  // shortcut reads current UI state, not the prior render's stale boolean.
  await page.evaluate(()=>{
    for(const key of ['n','k'])window.dispatchEvent(new KeyboardEvent('keydown',{
      key,code:'Key'+key.toUpperCase(),ctrlKey:true,bubbles:true,cancelable:true,
    }));
  });
  await expect.poll(()=>count(page)).toBe(initial+2);
  await expect.poll(opened).toBe(true);
  await expect(page.getByRole('button',{name:/^Copy current session/})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('What do you want to do?')).toHaveCount(0);
});
