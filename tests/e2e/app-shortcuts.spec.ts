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

test('palette focus: keyboard navigation stays inside, every dismissal restores draft focus, reopen has fresh search',async({page})=>{
  await launch(page);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Synthetic unsent draft.');
  await composer.focus();
  const open=()=>page.keyboard.press('Control+k');
  const dialog=page.getByRole('dialog',{name:'Command palette',exact:true});
  const search=dialog.getByRole('textbox',{name:'Search commands'});
  const close=dialog.getByRole('button',{name:'Close command palette',exact:true});
  await open();
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(node=>node instanceof HTMLDialogElement&&node.open&&node.matches(':modal'))).toBe(true);
  await expect(search).toBeFocused();
  // Native modality prevents a background focus request.
  await page.evaluate(()=>document.querySelector<HTMLElement>('[aria-label="Application settings"]')?.focus());
  await expect(search).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button',{name:/Diagnostics/})).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(search).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button',{name:/^New Session/})).toBeFocused();
  await search.fill('unmatched fixture command');
  await expect(dialog.getByRole('status')).toHaveText('No matching commands.');
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(composer).toBeFocused();
  await open();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await open(); // same shortcut toggles, even while this modal is open
  await expect(dialog).toHaveCount(0);
  await expect(composer).toBeFocused();
  await open();
  await close.click();
  await expect(dialog).toHaveCount(0);
  await expect(composer).toBeFocused();
  await open();
  await expect(search).toBeFocused();
  await page.mouse.click(8,8);
  await expect(dialog).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('Synthetic unsent draft.');
});

test('palette focus: a real pending consent modal stays above the palette and Escape denies only that request',async({page})=>{
  await launch(page);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Consent isolation fixture.');
  await composer.focus();
  await page.keyboard.press('Control+k');
  const palette=page.getByRole('dialog',{name:'Command palette',exact:true});
  const search=palette.getByRole('textbox',{name:'Search commands'});
  await search.fill('History');
  const permissionModule='/src/agent-core/security/permissions.ts';
  await expect.poll(()=>page.evaluate(async path=>{
    const {permissionManager}=await import(path);
    return permissionManager.listenerCount('request');
  },permissionModule)).toBeGreaterThan(0);
  // Ask the actual permission UI for a synthetic consent decision only.
  // No tool, model, native command or filesystem action runs.
  await page.evaluate(async path=>{
    const {permissionManager}=await import(path);
    document.body.dataset.paletteConsent='pending';
    void permissionManager.checkPermission('PaletteFixture','test:palette-focus','Synthetic consent only',undefined,true)
      .then((granted:boolean)=>{document.body.dataset.paletteConsent=String(granted);});
  },permissionModule);
  const approval=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const heading=approval.getByRole('heading',{name:'Permission Required',exact:true});
  await expect(heading).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(heading).toBeFocused();
  expect(await page.locator('dialog[aria-label="Command palette"]').evaluate(node=>(node as HTMLDialogElement).open)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-palette-consent','pending');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-palette-consent','false');
  await expect(approval).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('History');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('Consent isolation fixture.');
});

test('palette focus: an explicitly initiated synthetic copy cannot close a reopened palette, failed copy can be dismissed',async({page})=>{
  await page.addInitScript(()=>{
    const state={writes:0,fallbacks:0,release:()=>{},fail:false};
    const fake={writeText:(_text:string)=>{
      ++state.writes;
      if(state.fail)return Promise.reject(new Error('Synthetic denial'));
      return new Promise<void>(resolve=>{state.release=resolve;});
    }};
    Object.defineProperty(navigator,'clipboard',{value:fake,configurable:true});
    Object.defineProperty(document,'execCommand',{value:()=>{++state.fallbacks;return false;},configurable:true});
    (window as any).__paletteCopyFixture={state,fake};
  });
  await launch(page);
  expect(await page.evaluate(()=>navigator.clipboard===(window as any).__paletteCopyFixture.fake)).toBe(true);
  await page.keyboard.press('Control+n');
  await page.keyboard.press('Control+k');
  const palette=page.getByRole('dialog',{name:'Command palette',exact:true});
  const search=palette.getByRole('textbox',{name:'Search commands'});
  const copy=palette.getByRole('button',{name:/^Copy current session/});
  await copy.click();
  await expect(palette.getByRole('status')).toContainText('Copying current session');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await search.fill('History');
  await page.evaluate(()=>(window as any).__paletteCopyFixture.state.release());
  await expect(search).toHaveValue('History');
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('status')).toHaveCount(0);
  await search.fill('');
  await page.evaluate(()=>(window as any).__paletteCopyFixture.state.fail=true);
  await copy.click();
  await expect(palette.getByRole('alert')).toContainText('Copy did not finish.');
  expect(await page.evaluate(()=>{
    const {writes,fallbacks}=(window as any).__paletteCopyFixture.state;return {writes,fallbacks};
  })).toEqual({writes:2,fallbacks:1});
  await palette.getByRole('button',{name:'Close command palette',exact:true}).click();
  await expect(palette).toHaveCount(0);
});

test('palette unavailable tools: unsupported browser/code/search are disabled and never insert a prompt',async({page})=>{
  await launch(page);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await composer.fill('Keep the synthetic draft.');
  await page.evaluate(()=>{
    document.body.dataset.unavailableInsert='0';
    window.addEventListener('manus:insert-composer-text',()=>{
      document.body.dataset.unavailableInsert=String(Number(document.body.dataset.unavailableInsert)+1);
    });
  });
  await composer.focus();
  await page.keyboard.press('Control+k');
  const palette=page.getByRole('dialog',{name:'Command palette',exact:true});
  const search=palette.getByRole('textbox',{name:'Search commands'});
  for(const [label,description] of [
    ['Autonomous browsing unavailable','Default agent cannot browse websites.'],
    ['Code execution unavailable','Default agent cannot execute Python'],
    ['Web search unavailable','Default agent cannot perform live web searches.'],
  ] as const) {
    const item=palette.getByRole('button',{name:new RegExp('^'+label)});
    await expect(item).toBeDisabled();
    await expect(item).toContainText(description);
  }
  await expect(palette.getByRole('button',{name:/^Run Browser|^Execute Code|^Search Web/})).toHaveCount(0);
  await expect(palette.getByRole('button',{name:/^Open Diagnostics/})).toBeEnabled();
  await search.fill('live web searches');
  await expect(palette.getByRole('button',{name:/^Web search unavailable/})).toBeVisible();
  await page.keyboard.press('Tab');
  // The disabled result is deliberately skipped; Enter only closes the palette.
  await expect(palette.getByRole('button',{name:'Close command palette',exact:true})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('Keep the synthetic draft.');
  await expect(page.locator('body')).toHaveAttribute('data-unavailable-insert','0');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
});


test('fixed voice shortcut opens controls only for intentional workspace key presses',async({page})=>{
  await page.addInitScript(()=>{
    (window as any).__voiceShortcutMicCalls=0;
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>{
      (window as any).__voiceShortcutMicCalls++;
      throw new Error('Synthetic shortcut fixture must not request microphone access.');
    }});
  });
  const outside:string[]=[];
  // No capture, speech generation, transcription, device access or service.
  await page.route('**/*',r=>{const address=new URL(r.request().url());if(address.origin===new URL(url).origin)return r.continue();outside.push(address.href);return r.abort();});
  await page.addInitScript(()=>localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:['tip1','tip2','tip3']}})));
  await page.goto(url);
  const composer=page.getByPlaceholder('Describe your next objective...');
  await expect(composer).toBeVisible();
  await composer.fill('Keep this typed draft.');
  const voice=page.getByRole('button',{name:'Voice dictation',exact:true});
  const panel=page.getByRole('region',{name:'Local voice dictation'});
  const press=(extras:Pick<KeyboardEventInit,'isComposing'|'repeat'|'shiftKey'|'altKey'|'metaKey'|'ctrlKey'>={},consumed=false)=>page.evaluate(({extras,consumed})=>{
    const target=document.activeElement??document.body;
    if(consumed)target.addEventListener('keydown',e=>e.preventDefault(),{once:true});
    const event=new KeyboardEvent('keydown',{key:' ',code:'Space',ctrlKey:true,bubbles:true,cancelable:true,...extras});
    target.dispatchEvent(event);return event.defaultPrevented;
  },{extras,consumed});
  for(const extras of [{isComposing:true},{repeat:true},{shiftKey:true},{altKey:true},{metaKey:true},{ctrlKey:false}]){
    expect(await press(extras)).toBe(false);
    await expect(voice).toHaveAttribute('aria-expanded','false');
    await expect(composer).toBeFocused();
  }
  expect(await press({},true)).toBe(true);
  await expect(voice).toHaveAttribute('aria-expanded','false');
  expect(await press()).toBe(true);
  await expect(panel).toBeVisible();
  await expect(voice).toHaveAttribute('aria-expanded','true');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(composer).toHaveValue('Keep this typed draft.');
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await page.getByRole('button',{name:'Keyboard Shortcuts',exact:true}).click();
  await expect(page.getByRole('row').filter({hasText:'Open voice dictation controls'})).toContainText('Ctrl+Space / ⌘+Space (fixed)');
  await expect(page.getByRole('combobox')).toHaveCount(4);
  const search=page.getByPlaceholder('Search settings...');
  await search.fill('voice dictation');
  await expect(page.getByRole('row').filter({hasText:'Open voice dictation controls'})).toBeVisible();
  expect(await press()).toBe(false); // Hidden workspace must not consume the key or move focus.
  await expect(search).toBeFocused();
  await expect(panel).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).__voiceShortcutMicCalls)).toBe(0);
  expect(outside).toEqual([]);
});
