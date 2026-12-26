import {pickWorkspaceFolder,openWorkspaceFolderChooser} from './workspace-folder-picker';
import { expect, test, type FileChooser } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

test('selecting a real folder is visible, revocable, and not persisted across reload', async ({ page }, info) => {
  const fixture = info.outputPath('workspace-sample');
  await mkdir(join(fixture, 'notes'), { recursive: true });
  await writeFile(join(fixture, 'notes', 'brief.txt'), 'A short, synthetic note.');
  const base = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(base).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(base);
  await page.getByRole('button', { name: /skip setup/i }).click();
  const disconnect = page.getByRole('button', { name: 'Disconnect folder' });
  await pickWorkspaceFolder(page,fixture);
  await expect(page.getByText(/workspace-sample · 1 eligible text file/)).toBeVisible();
  await disconnect.click();
  await expect(disconnect).toHaveCount(0);
  await pickWorkspaceFolder(page,fixture);
  await expect(disconnect).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Choose workspace folder' })).toBeVisible();
  await expect(disconnect).toHaveCount(0);
});

test('eligible workspace names are local, exact, scoped to the selection, and never alter the task draft', async ({page},info)=>{
  const fixture=info.outputPath('selected-file-names');
  const replacement=info.outputPath('replacement-file-names');
  await mkdir(join(fixture,'notes'),{recursive:true});
  await mkdir(join(fixture,'اردو'),{recursive:true});
  await mkdir(join(fixture,'.hidden'),{recursive:true});
  await mkdir(replacement,{recursive:true});
  await writeFile(join(fixture,'notes','résumé 2.TXT'),'SYNTHETIC_PRIVATE_RESUME');
  await writeFile(join(fixture,'notes','alpha.txt'),'SYNTHETIC_PRIVATE_ALPHA');
  await writeFile(join(fixture,'اردو','100%.txt'),'SYNTHETIC_PRIVATE_UNICODE');
  await writeFile(join(fixture,'.hidden','not-eligible.txt'),'SYNTHETIC_PRIVATE_HIDDEN');
  await writeFile(join(fixture,'credentials.txt'),'SYNTHETIC_PRIVATE_CREDENTIAL');
  await writeFile(join(fixture,'image.png'),'SYNTHETIC_PRIVATE_BINARY');
  await writeFile(join(fixture,'large.txt'),'a'.repeat(65537));
  await writeFile(join(replacement,'other.txt'),'SYNTHETIC_PRIVATE_REPLACEMENT');

  const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const origin=new URL(base).origin;
  const posts:string[]=[];
  const endpoint='http://127.0.0.1:11989';
  await page.addInitScript(baseUrl=>{
    if(sessionStorage.getItem('workspace-name-panel-fixture'))return;
    sessionStorage.setItem('workspace-name-panel-fixture','yes');
    localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'local-fixture',baseUrl,maxTokens:256,temperature:0},
      providerAccessPoints:{ollama:baseUrl}
    }}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{sessions:[
      {id:'workspace-name-a',title:'Workspace A',status:'idle',timestamp:Date.now()},
      {id:'workspace-name-b',title:'Workspace B',status:'idle',timestamp:Date.now()-1},
    ],currentSessionId:'workspace-name-a'}}));
  },endpoint);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(route.request().method()==='POST')posts.push(url.origin+url.pathname);
    return url.origin===origin?route.continue():route.abort();
  });
  await page.goto(base);
  const editor=page.getByPlaceholder('Describe your next objective...');
  const show=page.getByRole('button',{name:'View eligible files',exact:true});
  const hide=page.getByRole('button',{name:'Hide eligible files',exact:true});
  const panel=page.getByRole('region',{name:'Eligible workspace file names'});
  const query=page.getByLabel('Filter relative paths');
  const draft='Keep this draft exactly.\nNo metadata should be inserted.';
  const names=['notes/alpha.txt','notes/résumé 2.TXT','اردو/100%.txt'];
  await editor.fill(draft);
  await expect(show).toHaveCount(0);
  await pickWorkspaceFolder(page,fixture);
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0); // Closed by default.
  await show.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('3 of 3 eligible files');
  await expect(panel.locator('li')).toHaveText(names);
  expect(await panel.textContent()).not.toMatch(/SYNTHETIC_PRIVATE|credentials\.txt|image\.png|large\.txt|not-eligible|selected-file-names\//);
  await query.fill('RÉSUMÉ');
  await expect(panel.locator('li')).toHaveText(['notes/résumé 2.TXT']);
  await expect(panel.getByRole('status')).toHaveText('1 of 3 eligible files');
  await query.fill('not a file');
  await expect(panel.getByText('No matching relative names.')).toBeVisible();
  await expect(editor).toHaveValue(draft);
  await hide.click();
  await expect(panel).toHaveCount(0);
  await show.click();
  await expect(query).toHaveValue('');
  await query.fill('اردو');
  await expect(panel.locator('li')).toHaveText(['اردو/100%.txt']);

  // A selection with the same root/name set is still a fresh grant.
  await pickWorkspaceFolder(page,fixture);
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0);
  await show.click();
  await expect(query).toHaveValue('');
  await expect(panel.locator('li')).toHaveText(names);
  await pickWorkspaceFolder(page,replacement);
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0);
  await show.click();
  await expect(panel.locator('li')).toHaveText(['other.txt']);
  const selectSession=async(id:string)=>{
    await page.locator(`[data-session-id="${id}"]`).click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  await selectSession('workspace-name-b');
  await expect(show).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(editor).toHaveValue('');
  await selectSession('workspace-name-a');
  await expect(show).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(editor).toHaveValue(draft);
  await show.click();
  await expect(panel.locator('li')).toHaveText(['other.txt']);
  await page.getByRole('button',{name:'Disconnect folder'}).click();
  await expect(show).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await pickWorkspaceFolder(page,fixture);
  await show.click();
  await page.reload();
  await expect(show).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(editor).toHaveValue(draft);

  const saved=await page.evaluate(()=>Array.from({length:localStorage.length},(_,i)=>localStorage.getItem(localStorage.key(i)!)).join(' '));
  for(const name of [...names,'other.txt','SYNTHETIC_PRIVATE','not-eligible.txt'])expect(saved).not.toContain(name);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[])).toEqual([]);
  expect(posts).toEqual([]);
});


test('directory chooser one-shot ownership rejects late selections across session, view, revoke and new launch',async({page},info)=>{
  test.setTimeout(120_000);
  const one=info.outputPath('folder-one'),two=info.outputPath('folder-two');
  await mkdir(one,{recursive:true});await mkdir(two,{recursive:true});
  await writeFile(join(one,'first.txt'),'SYNTHETIC_PRIVATE_ONE_DO_NOT_READ');
  await writeFile(join(two,'second.txt'),'SYNTHETIC_PRIVATE_TWO_DO_NOT_READ');
  const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(base).origin;
  const posts:string[]=[];
  await page.addInitScript(()=>{
    if(sessionStorage.getItem('folder-picker-lease-fixture'))return;
    sessionStorage.setItem('folder-picker-lease-fixture','yes');localStorage.clear();
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'local-fixture',baseUrl:'http://127.0.0.1:11989',maxTokens:256,temperature:0}}}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{sessions:[
      {id:'picker-owner-a',title:'Picker A',status:'idle',timestamp:Date.now()},
      {id:'picker-owner-b',title:'Picker B',status:'idle',timestamp:Date.now()-1},
    ],currentSessionId:'picker-owner-b'}}));
  });
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(route.request().method()==='POST')posts.push(url.origin+url.pathname);
    return url.origin===origin?route.continue():route.abort();
  });
  await page.goto(base);
  const A='picker-owner-a',B='picker-owner-b';
  const switchTo=async(id:string)=>{
    await page.locator(`[data-session-id="${id}"]`).click();
    await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state.currentSessionId)).toBe(id);
  };
  const grant=(id:string|null)=>page.evaluate(async owner=>{
    const url='/src/tools/workspace/index.ts';const {getWorkspace}=await import(url);
    const g=getWorkspace(owner);return g?{id:g.id,label:g.label,paths:[...g.files.keys()]}:null;
  },id);
  const late=async(chooser:FileChooser,folder:string)=>{
    const stale=chooser.element();
    await expect.poll(()=>stale.evaluate(el=>el.isConnected)).toBe(false);
    try{await chooser.setFiles(folder,{timeout:2_000});}
    catch(error){expect(String(error)).toMatch(/detached|not attached|not connected|timeout|disposed/i);}
  };
  // A change dispatched on an unlaunched input may not inspect even metadata.
  const reads=await page.evaluate(()=>{
    const node=document.querySelector<HTMLInputElement>('input[aria-label="Select workspace folder"]')!;
    let count=0;
    Object.defineProperty(node,'files',{configurable:true,get(){count++;return null;}});
    node.dispatchEvent(new Event('change',{bubbles:true}));
    Reflect.deleteProperty(node,'files');
    return count;
  });
  expect(reads).toBe(0);
  await page.getByLabel('Select workspace folder').setInputFiles(one); // deliberately unlaunched
  expect(await grant(B)).toBeNull();
  await pickWorkspaceFolder(page,two);
  const validB=await grant(B);
  expect(validB?.paths).toEqual(['second.txt']);
  // An authorized first access can itself be reentrant. A change during
  // FileList getter, length or File metadata must not commit over live B.
  for(const phase of ['getter','length','metadata'] as const){
    await switchTo(A);
    const reentrant=await openWorkspaceFolderChooser(page);
    const touches=await page.evaluate(async({phase,owner})=>{
      const url='/src/store/useAgentStore.ts';const {useAgentStore}=await import(url);
      const node=document.querySelector<HTMLInputElement>('input[aria-label="Select workspace folder"]')!;
      const counts={length:0,index:0,metadata:0};
      const change=()=>useAgentStore.getState().setCurrentSession(owner);
      const file=new File(['SYNTHETIC_ONLY'],'late.txt',{type:'text/plain'});
      Object.defineProperty(file,'webkitRelativePath',{get(){counts.metadata++;change();return 'late/late.txt';}});
      const fake={
        get length(){counts.length++;if(phase==='length')change();return 1;},
        get 0(){counts.index++;return file;}
      };
      Object.defineProperty(node,'files',{configurable:true,get(){
        if(phase==='getter')change();
        return phase==='metadata'?[file]:fake;
      }});
      node.dispatchEvent(new Event('change',{bubbles:true}));
      Reflect.deleteProperty(node,'files');
      return counts;
    },{phase,owner:B});
    expect(touches).toEqual(phase==='getter'?{length:0,index:0,metadata:0}
      :phase==='length'?{length:1,index:0,metadata:0}:{length:0,index:0,metadata:1});
    await late(reentrant,one);
    expect(await grant(B)).toEqual(validB);expect(await grant(A)).toBeNull();
  }
  await switchTo(A);
  const lateA=await openWorkspaceFolderChooser(page);
  await switchTo(B);
  await late(lateA,one);
  expect(await grant(B)).toEqual(validB);
  expect(await grant(A)).toBeNull();

  await switchTo(A);
  const aba=await openWorkspaceFolderChooser(page);
  // Actual store notification in one JS task, before React must render B.
  await page.evaluate(({a,b})=>{
    // Dynamic import is resolved by Vite from the real fixture app.
    return (async()=>{const url='/src/store/useAgentStore.ts';const {useAgentStore}=await import(url);
      useAgentStore.getState().setCurrentSession(b);useAgentStore.getState().setCurrentSession(a);
    })();
  },{a:A,b:B});
  await late(aba,one);
  expect(await grant(B)).toEqual(validB);
  const viewAba=await openWorkspaceFolderChooser(page);
  await page.evaluate(async()=>{
    const url='/src/store/useAgentStore.ts';const {useAgentStore}=await import(url);
    useAgentStore.getState().setView('settings');useAgentStore.getState().setView('workspace');
  });
  await late(viewAba,one);
  expect(await grant(A)).toBeNull();

  // Turning off context and selecting a profile without workspace must
  // retire pending selections even when there is no grant for this session.
  const toggle=page.getByRole('group',{name:'Composer context guidance'}).getByRole('button',{name:'Workspace',exact:true});
  await expect(toggle).toHaveAttribute('aria-pressed','true');
  const noGrant=await openWorkspaceFolderChooser(page);
  await toggle.click();await late(noGrant,one);
  expect(await grant(A)).toBeNull();
  await toggle.click();
  // A newer grant arrives in the same task before context is turned off.
  // Unlike stale explicit Disconnect, context disable revokes the live owner's grant.
  const contextReplace=await openWorkspaceFolderChooser(page);
  await page.evaluate(async owner=>{
    const url='/src/tools/workspace/index.ts';const {selectWorkspace}=await import(url);
    const button=[...document.querySelectorAll<HTMLButtonElement>('[aria-label="Composer context guidance"] button')].find(el=>el.textContent==='Workspace')!;
    const file=new File(['SYNTHETIC_ONLY'],'context.txt',{type:'text/plain'});
    Object.defineProperty(file,'webkitRelativePath',{value:'newer/context.txt'});
    selectWorkspace(owner,[file]);button.click();
  },A);
  await late(contextReplace,one);expect(await grant(A)).toBeNull();
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await toggle.click();
  // A new grant installed *during* revoke is not the revoked object.
  // Keep workspace context on instead of silently claiming it is disabled.
  await page.evaluate(async owner=>{
    const url='/src/tools/workspace/index.ts';const {selectWorkspace,subscribeWorkspace}=await import(url);
    const button=[...document.querySelectorAll<HTMLButtonElement>('[aria-label="Composer context guidance"] button')].find(el=>el.textContent==='Workspace')!;
    const make=(name:string)=>{
      const f=new File(['SYNTHETIC_ONLY'],name,{type:'text/plain'});
      Object.defineProperty(f,'webkitRelativePath',{value:'newer/'+name});
      return f;
    };
    selectWorkspace(owner,[make('before-revoke.txt')]);
    const off=subscribeWorkspace(()=>{off();selectWorkspace(owner,[make('during-revoke.txt')]);});
    button.click();
  },A);
  await expect(toggle).toHaveAttribute('aria-pressed','true');
  expect((await grant(A))?.paths).toEqual(['during-revoke.txt']);
  await toggle.click();
  expect(await grant(A)).toBeNull();
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await toggle.click();
  await page.evaluate(async()=>{
    const url='/src/store/useAgentProfileStore.ts';const {useAgentProfileStore}=await import(url);
    useAgentProfileStore.getState().upsertProfile({id:'no-workspace-fixture',name:'No workspace fixture',description:'Synthetic only',
      instructions:'No workspace',defaultMode:'auto',defaultContext:['code']});
  });
  const options=page.getByRole('button',{name:'Options',exact:true});
  if(await options.getAttribute('aria-expanded')!=='true')await options.click();
  const profile=await openWorkspaceFolderChooser(page);
  await page.getByRole('button',{name:'No workspace fixture',exact:true}).click();
  await late(profile,one);expect(await grant(A)).toBeNull();
  await toggle.click();
  const profileReplace=await openWorkspaceFolderChooser(page);
  await page.evaluate(async owner=>{
    const url='/src/tools/workspace/index.ts';const {selectWorkspace}=await import(url);
    const button=[...document.querySelectorAll<HTMLButtonElement>('button')].find(el=>el.textContent==='No workspace fixture')!;
    const file=new File(['SYNTHETIC_ONLY'],'profile.txt',{type:'text/plain'});
    Object.defineProperty(file,'webkitRelativePath',{value:'newer/profile.txt'});
    selectWorkspace(owner,[file]);button.click();
  },A);
  await late(profileReplace,one);expect(await grant(A)).toBeNull();
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await page.getByRole('button',{name:'Tools',exact:true}).click();
  const catalog=page.getByRole('list',{name:'Default agent tools',exact:true});
  await expect(catalog.getByText('Choose a workspace folder',{exact:true})).toHaveCount(2);
  await expect(catalog.getByText('Choose a folder for line reads',{exact:true})).toBeVisible();

  await switchTo(B);
  const oldLaunch=await openWorkspaceFolderChooser(page);
  await pickWorkspaceFolder(page,one);
  const newB=await grant(B);expect(newB?.paths).toEqual(['first.txt']);
  await late(oldLaunch,two);expect(await grant(B)).toEqual(newB);

  // Stale displayed Disconnect handler cannot revoke a newer exact grant.
  await page.evaluate(async owner=>{
    const old=[...document.querySelectorAll('button')].find(el=>el.textContent==='Disconnect folder')!;
    const url='/src/tools/workspace/index.ts';const {selectWorkspace}=await import(url);
    const file=new File(['SYNTHETIC_ONLY'],'replacement.txt',{type:'text/plain'});
    Object.defineProperty(file,'webkitRelativePath',{value:'replacement/replacement.txt'});
    selectWorkspace(owner,[file]);
    // If React has already committed the new selection, this is no longer a
    // stale displayed button. Pure ownership tests also cover the identity.
    if(old.parentElement?.textContent?.includes('folder-one'))old.click();
  },B);
  expect((await grant(B))?.paths).toEqual(['replacement.txt']);
  const revoke=await openWorkspaceFolderChooser(page);
  await page.getByRole('button',{name:'Disconnect folder',exact:true}).click();
  await late(revoke,one);
  expect(await grant(B)).toBeNull();

  // Late picker opened at a new-chat scope cannot create a ghost session.
  await page.evaluate(async()=>{
    const url='/src/store/useAgentStore.ts';const {useAgentStore}=await import(url);
    useAgentStore.setState({currentSessionId:null});
  });
  const oldDraft=await openWorkspaceFolderChooser(page);
  await page.evaluate(async owner=>{
    const url='/src/store/useAgentStore.ts';const {useAgentStore}=await import(url);
    useAgentStore.getState().setCurrentSession(owner);useAgentStore.setState({currentSessionId:null});
  },B);
  await late(oldDraft,one);
  const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')!).state);
  expect((await state()).sessions).toHaveLength(2);
  expect((await state()).currentSessionId).toBeNull();

  // Test the synchronous grant-notification boundary on an otherwise valid
  // null-owner launch. The callback changes owner before session creation.
  const beforeCommit=await openWorkspaceFolderChooser(page);
  await page.evaluate(async owner=>{
    const workspaceUrl='/src/tools/workspace/index.ts',storeUrl='/src/store/useAgentStore.ts';
    const {subscribeWorkspace}=await import(workspaceUrl);const {useAgentStore}=await import(storeUrl);
    let count=0;
    const off=subscribeWorkspace(()=>{
      count++;
      if(count===1)useAgentStore.getState().setCurrentSession(owner);
      else if(count===2)off();
    });
    Object.defineProperty(window,'__fixtureFolderNotifications',{configurable:true,get:()=>count});
  },B);
  await beforeCommit.setFiles(two);
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'__fixtureFolderNotifications'))).toBe(2); // commit then exact orphan revoke
  expect((await state()).sessions).toHaveLength(2);
  expect((await state()).currentSessionId).toBe(B);
  await page.evaluate(async()=>{
    const url='/src/store/useAgentStore.ts';const {useAgentStore}=await import(url);
    useAgentStore.setState({currentSessionId:null});
  });
  const replacedCommit=await openWorkspaceFolderChooser(page);
  await page.evaluate(async owner=>{
    const workspaceUrl='/src/tools/workspace/index.ts',storeUrl='/src/store/useAgentStore.ts';
    const {subscribeWorkspace,selectWorkspace}=await import(workspaceUrl);const {useAgentStore}=await import(storeUrl);
    const off=subscribeWorkspace(()=>{
      off();useAgentStore.getState().setCurrentSession(owner);
      const file=new File(['SYNTHETIC_ONLY'],'newer.txt',{type:'text/plain'});
      Object.defineProperty(file,'webkitRelativePath',{value:'newer/newer.txt'});
      selectWorkspace(owner,[file]);
    });
  },B);
  await replacedCommit.setFiles(two);
  expect((await state()).sessions).toHaveLength(2);
  expect((await grant(B))?.paths).toEqual(['newer.txt']); // exact orphan cleanup must not touch replacement.
  await page.evaluate(async()=>{
    const url='/src/store/useAgentStore.ts';const {useAgentStore}=await import(url);
    useAgentStore.setState({currentSessionId:null});
  });
  // Same generated owner ID, no owner/view transition: a synchronous revoke
  // cannot look like undefined===undefined success, and a replacement cannot
  // be mistaken for this selection. Neither creates a session.
  for(const mode of ['revoke','replace'] as const){
    const id=mode==='revoke'?'00000000-0000-4000-8000-000000000123':'00000000-0000-4000-8000-000000000124';
    const pending=await openWorkspaceFolderChooser(page);
    await page.evaluate(async({id,mode})=>{
      const url='/src/tools/workspace/index.ts';const {subscribeWorkspace,getWorkspace,revokeWorkspace,selectWorkspace}=await import(url);
      const prior=Object.getOwnPropertyDescriptor(crypto,'randomUUID'),random=crypto.randomUUID.bind(crypto);
      let first=true,seen=false;
      Object.defineProperty(crypto,'randomUUID',{configurable:true,value:()=>{
        if(first){first=false;return id;}return random();
      }});
      const off=subscribeWorkspace(()=>{
        off();
        if(prior)Object.defineProperty(crypto,'randomUUID',prior);else Reflect.deleteProperty(crypto,'randomUUID');
        seen=!!getWorkspace(id);
        if(mode==='revoke')revokeWorkspace(id);
        else{
          const file=new File(['SYNTHETIC_ONLY'],'same-id-newer.txt',{type:'text/plain'});
          Object.defineProperty(file,'webkitRelativePath',{value:'newer/same-id-newer.txt'});
          selectWorkspace(id,[file]);
        }
      });
      Object.defineProperty(window,'__fixtureSameIdGrantSeen',{configurable:true,get:()=>seen});
    },{id,mode});
    await pending.setFiles(two);
    await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'__fixtureSameIdGrantSeen'))).toBe(true);
    expect((await state()).sessions).toHaveLength(2);
    expect((await state()).currentSessionId).toBeNull();
    if(mode==='revoke')expect(await grant(id)).toBeNull();
    else {
      expect((await grant(id))?.paths).toEqual(['same-id-newer.txt']);
      // Remove only the synthetic fixture replacement after asserting it survived.
      await page.evaluate(async owner=>{
        const url='/src/tools/workspace/index.ts';const {revokeWorkspace}=await import(url);revokeWorkspace(owner);
      },id);
    }
  }
  await pickWorkspaceFolder(page,two);
  await expect.poll(async()=>(await state()).sessions.length).toBe(3);
  const created=(await state()).currentSessionId as string;
  expect((await grant(created))?.paths).toEqual(['second.txt']);
  const nativeCancel=await openWorkspaceFolderChooser(page);
  await nativeCancel.element().evaluate(el=>el.dispatchEvent(new Event('cancel')));
  await late(nativeCancel,one);
  expect((await grant(created))?.paths).toEqual(['second.txt']);
  // Playwright's webkitdirectory chooser rejects setFiles([]) before an
  // event reaches the app. Exercise the distinct empty-change path on the
  // actual freshly launched, still-current directory input instead.
  const beforeEmpty=await grant(created);
  const cancel=await openWorkspaceFolderChooser(page);
  // Chromium FileChooser handles live in Playwright's utility world.
  // Adopt this exact element into the app's main world so React reads the
  // temporary JS property installed for this synthetic empty-change event.
  const emptyReads=await page.evaluate(element=>{
    const input=element as HTMLInputElement;
    if(!input.isConnected||input!==document.querySelector('input[aria-label="Select workspace folder"]'))
      throw Error('Expected the exact current launched directory input.');
    const empty=new DataTransfer().files;
    if(empty.length!==0||input.files?.length!==0)throw Error('Expected a fresh empty directory input.');
    const prior=Object.getOwnPropertyDescriptor(input,'files');
    let reads=0;
    Object.defineProperty(input,'files',{configurable:true,get(){reads++;return empty;}});
    try{input.dispatchEvent(new Event('change',{bubbles:true}));}
    finally{if(prior)Object.defineProperty(input,'files',prior);else Reflect.deleteProperty(input,'files');}
    return reads;
  },cancel.element());
  expect(emptyReads).toBe(1);
  await expect.poll(()=>cancel.element().evaluate(el=>el.isConnected)).toBe(false);
  expect(await grant(created)).toEqual(beforeEmpty);
  await late(cancel,one);
  expect((await grant(created))?.paths).toEqual(['second.txt']);
  await pickWorkspaceFolder(page,one);
  expect((await grant(created))?.paths).toEqual(['first.txt']);
  expect((await state()).sessions).toHaveLength(3);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[])).toEqual([]);
  expect(posts).toEqual([]);
});
