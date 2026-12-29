import {pickWorkspaceFolder,openWorkspaceFolderChooser} from './workspace-folder-picker';
import { expect, test, type FileChooser, type Locator } from '@playwright/test';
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


test.describe('reviewed exact count objective from eligible workspace names',()=>{
  test.use({serviceWorkers:'block'});
  test('one current local file and literal fill only the clean draft, then ordinary Send and consent reach exact count',async({page,context},info)=>{
    test.setTimeout(90_000);
    const folder=info.outputPath('count-draft-folder'),path='reports/résumé 2.TXT',name='résumé 2.TXT';
    const needle='needle "tag"',input={path,literal:needle};
    const objective='Use Workspace.findLiteralLines with arguments: '+JSON.stringify(input)+'. Reply with only the exact matching-line count.';
    const markerOne='LOCAL_COUNT_DRAFT_ROW_ONE',markerTwo='LOCAL_COUNT_DRAFT_ROW_TWO',neighbor='LOCAL_COUNT_DRAFT_NEIGHBOR';
    await mkdir(join(folder,'reports'),{recursive:true});
    await writeFile(join(folder,path),'outside\r\n'+needle+' '+markerOne+'\nother\r'+needle+' '+markerTwo+'\n');
    await writeFile(join(folder,'other.txt'),needle+' '+neighbor);
    const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(base).origin;
    const endpoint='http://127.0.0.1:11993',model='workspace-count-draft-fixture',A='count-draft-a',B='count-draft-b';
    const keyA='manus-composer-draft-v2:session:'+A,keyB='manus-composer-draft-v2:session:'+B;
    const posts:Array<{model:string;messages:Array<{role:string;content:string}>;format?:unknown}>=[];
    const unexpected:string[]=[],pageErrors:string[]=[];let tags=0;
    page.on('pageerror',error=>pageErrors.push(error.message));
    await page.setViewportSize({width:1920,height:1800});
    await page.addInitScript(({A,B,keyB,endpoint,model,name})=>{
      const save=(key:string,state:unknown)=>localStorage.setItem(key,JSON.stringify({version:0,state}));
      save('ai-agent-settings',{onboarding_complete:true,shownTips:[],fallbackProviderIds:[],
        modelConfig:{provider:'ollama',model,baseUrl:endpoint,maxTokens:256,temperature:0},providerAccessPoints:{ollama:endpoint}});
      save('manus-agent-store',{currentSessionId:A,sessions:[
        {id:A,title:'Count draft A',status:'idle',timestamp:Date.now()},
        {id:B,title:'Count draft B',status:'idle',timestamp:Date.now()-1},
      ]});
      localStorage.setItem(keyB,'Keep the other synthetic draft.');
      const reads:string[]=[];
      Object.defineProperty(window,'__countDraftFixtureReads',{value:reads});
      for(const method of ['arrayBuffer','text','stream','slice'] as const){
        const original=File.prototype[method];
        Object.defineProperty(File.prototype,method,{configurable:true,writable:true,value:function(this:File,...args:unknown[]){
          if([name,'other.txt','count-draft-ordinary.txt'].includes(this.name))reads.push(method+':'+this.name);
          return Reflect.apply(original,this,args);
        }});
      }
    },{A,B,keyB,endpoint,model,name});
    await context.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(url.pathname))return route.continue();
      unexpected.push(request.method()+' '+url.origin+url.pathname);return route.abort();
    });
    await page.route(endpoint+'/**',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==endpoint||url.search||url.hash||!['/api/tags','/api/chat'].includes(url.pathname))return route.fallback();
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
      if(request.method()==='OPTIONS')return route.fulfill({headers,status:204});
      if(request.method()==='GET'&&url.pathname==='/api/tags'){
        tags++;return route.fulfill({headers,json:{models:[{name:model}]}});
      }
      if(request.method()!=='POST'||url.pathname!=='/api/chat')return route.fallback();
      posts.push(request.postDataJSON());
      if(posts.length>2){unexpected.push('extra local model request');return route.abort();}
      const content=posts.length===1?'Action: Workspace.findLiteralLines\nAction Input: '+JSON.stringify(input):'2';
      return route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},body:
        JSON.stringify({done:false,message:{content}})+'\n'+JSON.stringify({done:true})+'\n'});
    });
    await page.goto(base);
    const editor=page.getByPlaceholder('Describe your next objective...');
    const show=page.getByRole('button',{name:'View eligible files',exact:true});
    const panel=page.getByRole('region',{name:'Eligible workspace file names'});
    const query=panel.getByLabel('Filter relative paths');
    const row=panel.getByRole('button',{name:'Prepare matching-line count for '+path,exact:true});
    const stage=panel.getByRole('region',{name:'Prepare exact matching-line count draft'});
    const literal=stage.getByLabel('Case-sensitive literal to count');
    const review=stage.getByRole('button',{name:'Review exact count draft',exact:true});
    const preview=stage.getByLabel('Exact matching-line count objective');
    const fill=stage.getByRole('button',{name:'Fill reviewed count draft',exact:true});
    const dialog=page.getByRole('dialog',{name:'Permission Required'});
    const reads=()=>page.evaluate(()=>{
      const descriptor=Object.getOwnPropertyDescriptor(window,'__countDraftFixtureReads');
      const value:unknown=descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      if(!Array.isArray(value)||value.length>16||!value.every((entry:unknown)=>typeof entry==='string'&&entry.length<=256))
        throw Error('Missing exact synthetic workspace read counters');
      return [...value];
    });
    const saved=()=>page.evaluate(({keyA,keyB})=>({
      a:localStorage.getItem(keyA),b:localStorage.getItem(keyB),queue:localStorage.getItem('manus-task-queue-store'),
      transcript:localStorage.getItem('manus-transcript-store'),approval:localStorage.getItem('manus-approval-store'),
    }),{keyA,keyB});
    const noExecution=async()=>{
      expect(posts).toEqual([]);expect(tags).toBe(0);expect(await reads()).toEqual([]);expect(unexpected).toEqual([]);
      await expect(dialog).toHaveCount(0);
    };
    // These new positive actions must be fully exposed on the actual
    // desktop, not merely center-clickable or a locator's hidden scroll.
    // The tall fixture has space for the optional controls and preview.
    const readyHandle=async(control:Locator,checkPreview=control===fill)=>{
      await expect(control).toHaveCount(1);
      const exact=await control.elementHandle();if(!exact)throw Error('Missing exact visible count-draft control');
      const permitReveal=control!==fill||checkPreview;
      try{
        let readiness=await exact.evaluate(async(el,{checkPreview,permitReveal,A})=>{
          if(!(el instanceof HTMLButtonElement)||el.disabled)return {ready:false,category:'button'};
          const agentPath='/src/store/useAgentStore.ts',{useAgentStore}=await import(agentPath);
          const owner=()=>{
            const state=useAgentStore.getState(),matches=state.sessions.filter((record:{id:string})=>record.id===A);
            return state.view==='workspace'&&state.currentSessionId===A&&matches.length===1?matches[0]:null;
          };
          const originalOwner=owner(),workspace=el.closest('.workspace-stage'),panel=el.closest('[aria-label="Eligible workspace file names"]');
          if(!originalOwner||!workspace||!panel)return {ready:false,category:'owner-surface'};
          const targets:HTMLElement[]=[el];
          const presentation=checkPreview?el.closest('[aria-label="Prepare exact matching-line count draft"]'):null;
          if(checkPreview){
            const fields=presentation?.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Exact matching-line count objective"]');
            if(!fields||fields.length!==1||!fields[0].readOnly)return {ready:false,category:'preview'};
            targets.push(fields[0]);
          }
          const view=window.visualViewport;
          const current=()=>owner()===originalOwner&&workspace.isConnected&&panel.isConnected&&workspace.contains(panel)&&
            document.querySelectorAll('.workspace-stage').length===1&&document.querySelector('.workspace-stage')===workspace&&
            el.isConnected&&!el.disabled&&panel.contains(el)&&!document.hidden&&document.visibilityState==='visible'&&document.hasFocus()&&
            !document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')&&window.visualViewport===view&&
            (!checkPreview||!!presentation?.isConnected&&panel.contains(presentation)&&presentation.contains(el)&&
              targets[1].isConnected&&presentation.contains(targets[1])&&
              presentation.querySelectorAll('textarea[aria-label="Exact matching-line count objective"]').length===1&&
              presentation.querySelector('textarea[aria-label="Exact matching-line count objective"]')===targets[1]&&
              targets[1] instanceof HTMLTextAreaElement&&targets[1].readOnly&&!targets[1].disabled);
          const clips=(value:string)=>/^(auto|scroll|overlay|hidden|clip)$/.test(value);
          const measure=(target:HTMLElement,viewport:number[])=>{
            const rect=target.getBoundingClientRect(),box=[rect.left,rect.top,rect.right,rect.bottom];
            let l=0,t=0,r=viewport[2],b=viewport[3],drawn=target.isConnected&&rect.width>0&&rect.height>0&&box.every(Number.isFinite);
            const chain:unknown[][]=[];
            for(let node:HTMLElement|null=target;node;node=node.parentElement){
              if(chain.length>=128){drawn=false;break;}
              const css=getComputedStyle(node),bounds=node.getBoundingClientRect();
              const values=[bounds.left,bounds.top,bounds.right,bounds.bottom,node.clientLeft,node.clientTop,node.clientWidth,node.clientHeight,node.scrollLeft,node.scrollTop];
              if(!values.every(Number.isFinite)||node.hidden||node.inert||node.getAttribute('aria-hidden')==='true'||Number(css.opacity)!==1||
                css.display==='none'||css.visibility!=='visible'||[css.filter,css.clipPath,css.getPropertyValue('mask-image'),css.getPropertyValue('-webkit-mask-image')]
                  .some(value=>!!value&&value!=='none'))drawn=false;
              chain.push([...values,css.overflowX,css.overflowY]);
              if(node===target)continue;
              const x=bounds.left+node.clientLeft,y=bounds.top+node.clientTop;
              if(clips(css.overflowX)){l=Math.max(l,x);r=Math.min(r,x+node.clientWidth);}
              if(clips(css.overflowY)){t=Math.max(t,y);b=Math.min(b,y+node.clientHeight);}
            }
            const clip=[l,t,r,b],horizontal=drawn&&rect.left>=l&&rect.right<=r,vertical=drawn&&rect.top>=t&&rect.bottom<=b;
            const dx=Math.min(6,rect.width/4),dy=Math.min(6,rect.height/4);
            const hits=horizontal&&vertical?[[rect.left+dx,rect.top+dy],[rect.right-dx,rect.top+dy],[rect.left+dx,rect.bottom-dy],
              [rect.right-dx,rect.bottom-dy],[(rect.left+rect.right)/2,(rect.top+rect.bottom)/2]].filter(([x,y])=>{
                const hit=document.elementFromPoint(x,y);return !!hit&&target.contains(hit);
              }).length:0;
            return {ready:horizontal&&vertical&&hits===5,drawn,horizontal,vertical,rect:box.every(Number.isFinite)?box:[],
              clip:clip.every(Number.isFinite)?clip:[],hits,ancestors:chain.length,key:JSON.stringify([chain,box,clip,hits])};
          };
          const sample=()=>{
            if(!current())return {ready:false,category:'owner-control',targets:[],viewport:null,key:''};
            const width=innerWidth,height=innerHeight,v=window.visualViewport;
            if(![width,height].every(Number.isFinite)||width<=0||height<=0||
              (v&&(v.scale!==1||v.offsetLeft!==0||v.offsetTop!==0||![v.width,v.height].every(Number.isFinite)||v.width<=0||v.height<=0)))
              return {ready:false,category:'viewport',targets:[],viewport:null,key:''};
            const viewport=[width,height,Math.min(width,v?.width??width),Math.min(height,v?.height??height)];
            const measured=targets.map(target=>measure(target,viewport));
            const ready=measured.every(g=>g.ready)&&current()&&innerWidth===width&&innerHeight===height;
            const first=measured.find(g=>!g.ready);
            return {ready,category:ready?'exposed':!first?'changed':!first.drawn?'drawn':!first.horizontal?'horizontal-clip':!first.vertical?'vertical-clip':'hit',
              targets:measured,viewport,key:JSON.stringify([viewport,measured.map(g=>g.key)])};
          };
          const brief=(state:ReturnType<typeof sample>)=>({ready:state.ready,category:state.category,viewport:state.viewport,
            targets:state.targets.map(({rect,clip,hits,drawn,horizontal,vertical,ancestors})=>({rect,clip,hits,drawn,horizontal,vertical,ancestors}))});
          // Locate only the existing optional controls scroller above the
          // exact eligible-name panel, never a nested preview/list scroller.
          const scrollingSurface=()=>{
            for(let node=panel.parentElement;node&&workspace.contains(node);node=node.parentElement)
              if(/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight)return node;
            return null;
          };
          const shape=(scroller:HTMLElement)=>JSON.stringify([scroller.scrollHeight,scroller.clientWidth,scroller.clientHeight,scroller.scrollLeft]);
          const outer=(scroller:HTMLElement)=>{
            const offsets:number[][]=[];
            for(let node=scroller.parentElement;node;node=node.parentElement)offsets.push([node.scrollLeft,node.scrollTop,node.clientWidth,node.clientHeight]);
            return JSON.stringify([scrollX,scrollY,offsets]);
          };
          const offer=(state:ReturnType<typeof sample>)=>{
            const fail=(category:string)=>({category});
            if(!permitReveal||state.ready||!state.viewport||!current()||state.targets.length!==targets.length||
              state.targets.some(g=>!g.drawn||!g.horizontal)||state.targets.every(g=>g.vertical))return fail('not-vertical-reveal');
            const scroller=scrollingSurface();
            if(!scroller)return fail('no-owned-optional-overflow');
            // Any nested vertical clip must already fit its target; moving
            // the outer scroller cannot reveal content clipped inside it.
            for(const [index,target] of targets.entries()){
              const rect=state.targets[index].rect;
              for(let node=target.parentElement;node&&node!==scroller;node=node.parentElement){
                const css=getComputedStyle(node),box=node.getBoundingClientRect(),y=box.top+node.clientTop;
                if(clips(css.overflowY)&&(rect[1]<y||rect[3]>y+node.clientHeight))return fail('nested-clip');
              }
            }
            const g=measure(scroller,state.viewport),box=scroller.getBoundingClientRect(),top=scroller.scrollTop,max=scroller.scrollHeight-scroller.clientHeight;
            if(!g.drawn||g.clip.length!==4||![top,max].every(Number.isFinite)||top<0||top>max)return fail('scroller-geometry');
            const x=box.left+scroller.clientLeft,y=box.top+scroller.clientTop;
            // Fixed scroller/client and ancestor intersection. A nested
            // clip that fits its target moves with that target.
            const fixedTop=Math.max(y,g.clip[1]),fixedBottom=Math.min(y+scroller.clientHeight,g.clip[3]);
            const low=Math.max(...state.targets.map(target=>target.rect[3]-fixedBottom),-top);
            const high=Math.min(...state.targets.map(target=>target.rect[1]-fixedTop),max-top);
            if(![low,high].every(Number.isFinite)||Math.ceil(low)>Math.floor(high))return fail('no-exact-common-fit');
            const delta=low>0?Math.min(Math.ceil(low)+4,Math.floor(high)):
              high<0?Math.max(Math.floor(high)-4,Math.ceil(low)):0;
            if(!delta||Math.abs(delta)>Math.min(320,scroller.clientHeight))return fail('wheel-bound');
            const left=Math.max(x,g.clip[0])+6,right=Math.min(x+scroller.clientWidth,g.clip[2])-6;
            const upper=fixedTop+6,bottom=fixedBottom-6;
            if(right<=left||bottom<=upper)return fail('empty-scroller');
            let point:{x:number;y:number}|null=null;
            for(const fy of [.5,.25,.75,.1,.9]){
              for(const fx of [.5,.25,.75,.1,.9]){
                const px=left+(right-left)*fx,py=upper+(bottom-upper)*fy,hit=document.elementFromPoint(px,py);
                if(!hit||!scroller.contains(hit)||hit.closest('input,textarea,select,[contenteditable="true"]'))continue;
                let nested=false;
                for(let node:Element|null=hit;node&&node!==scroller;node=node.parentElement)
                  if(/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight){nested=true;break;}
                if(!nested){point={x:px,y:py};break;}
              }
              if(point)break;
            }
            if(!point||!current())return fail('no-visible-nonnested-hit');
            const wheel={point,delta,top,max},snapshotShape=shape(scroller),outside=outer(scroller);
            return {category:'vertical-reveal',wheel,scroller,snapshotShape,outside,
              key:JSON.stringify([state.key,g.key,wheel,snapshotShape,outside])};
          };
          let previous='',stable=0,state=sample(),plan=offer(state);
          const deadline=performance.now()+4000;
          for(let frame=0;frame<120&&performance.now()<deadline;frame++){
            await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
            state=sample();plan=offer(state);
            const key=state.ready?'exposed:'+state.key:('wheel' in plan&&plan.wheel?'wheel:'+plan.key:'');
            stable=key?(key===previous?stable+1:1):0;previous=key;
            if(stable===3)break;
          }
          if(stable!==3)return {...brief(state),ready:false,stable,scrollCategory:plan.category};
          if(state.ready)return {...brief(state),stable};
          if(!('wheel' in plan)||!plan.wheel)return {...brief(state),ready:false,stable,scrollCategory:plan.category};
          const offered=plan;let positioned=false,finished=false;
          Object.defineProperty(el,'__fixtureCountReadyReveal',{configurable:true,value:Object.freeze({
            recheck:()=>{
              const fresh=offer(sample());
              if(positioned||finished||!('wheel' in fresh)||!fresh.wheel||fresh.scroller!==offered.scroller||fresh.key!==offered.key)
                return {ready:false,category:'wheel-target-changed'};
              positioned=true;return {ready:true,wheel:offered.wheel};
            },
            finish:async()=>{
              if(!positioned||finished)return {ready:false,category:'wheel-not-current'};
              finished=true;
              const scroller=offered.scroller,unchanged=()=>current()&&scrollingSurface()===scroller&&
                shape(scroller)===offered.snapshotShape&&outer(scroller)===offered.outside;
              const moved=()=>offered.wheel.delta*(scroller.scrollTop-offered.wheel.top)>0;
              let previous='',stable=0,observed=sample();
              const until=performance.now()+4000;
              for(let frame=0;frame<120&&performance.now()<until;frame++){
                await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
                observed=sample();
                if(!unchanged())return {...brief(observed),ready:false,category:'wheel-outer-or-owner-changed'};
                const key=observed.ready&&moved()?observed.key:'';
                stable=key?(key===previous?stable+1:1):0;previous=key;
                if(stable===3)break;
              }
              if(stable!==3||!unchanged()||!moved())return {...brief(observed),ready:false,stable,
                category:'wheel-did-not-fully-reveal',before:offered.wheel.top,after:scroller.scrollTop};
              return {...brief(observed),stable};
            },
          })});
          return {...brief(state),ready:false,stable,wheel:offered.wheel};
        },{checkPreview,permitReveal,A});
        if(!readiness.ready&&'wheel' in readiness&&readiness.wheel){
          const planned=readiness.wheel;
          const invoke=async(operation:'recheck'|'finish')=>exact.evaluate(async(el,operation)=>{
            const descriptor=Object.getOwnPropertyDescriptor(el,'__fixtureCountReadyReveal');
            const value:unknown=descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
            if(!value||typeof value!=='object'||!('recheck' in value)||!('finish' in value)||
              typeof value.recheck!=='function'||typeof value.finish!=='function')throw Error('Missing exact visible count-draft reveal.');
            return operation==='recheck'?value.recheck():await value.finish();
          },operation);
          await page.mouse.move(planned.point.x,planned.point.y);
          expect(await invoke('recheck')).toEqual({ready:true,wheel:planned});
          await page.mouse.wheel(0,planned.delta);
          readiness=await invoke('finish');
        }
        if(!readiness.ready)throw Error('Current count-draft exposure precondition: '+JSON.stringify(readiness));
        return exact;
      }catch(error){await exact.dispose();throw error;}
    };
    const clickReady=async(control:Locator)=>{
      const exact=await readyHandle(control);try{await exact.click();}finally{await exact.dispose();}
    };
    const openNames=async()=>{
      await show.click();await expect(panel).toBeVisible();await query.fill('RÉSUMÉ');
      await expect(panel.locator('li')).toHaveText([path]);
    };
    const prepare=async()=>{
      await clickReady(row);await expect(stage).toBeVisible();await literal.fill(needle);await clickReady(review);
      await expect(preview).toHaveValue(objective);await expect(preview).toHaveAttribute('readonly','');
    };
    await editor.fill('Do not replace this existing synthetic draft.');
    await pickWorkspaceFolder(page,folder);await openNames();
    await expect(row).toHaveCount(0);await expect(editor).toHaveValue('Do not replace this existing synthetic draft.');
    await editor.fill(' ');await expect(row).toHaveCount(0);await expect(editor).toHaveValue(' ');
    await editor.fill('');await expect(row).toHaveCount(1);
    const baseline=await saved();
    await row.evaluate(el=>(el as HTMLButtonElement).click());await expect(stage).toHaveCount(0);
    await clickReady(row);await expect(stage).toBeVisible();
    await literal.fill(' ');await expect(review).toBeDisabled();
    await literal.fill(needle);await review.evaluate(el=>(el as HTMLButtonElement).click());await expect(preview).toHaveCount(0);
    await clickReady(review);await expect(preview).toHaveValue(objective);
    await fill.evaluate(el=>(el as HTMLButtonElement).click());await expect(editor).toHaveValue('');
    expect(await saved()).toEqual(baseline);await noExecution();

    // A real compact optional-controls viewport can show the Fill button
    // while only a sliver of the textarea is exposed. Drive the existing
    // scroller with a genuine wheel chosen from its measured fit interval,
    // then prove the actual partial/full geometry at the trusted click.
    const clippedButton=await fill.elementHandle();
    if(!clippedButton)throw Error('Missing current count review Fill control');
    const clipInfo=(bind=false)=>clippedButton.evaluate((button,bind)=>{
      const property='__fixtureCountClipBinding';
      const descriptor=Object.getOwnPropertyDescriptor(button,property);
      const old:unknown=descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
      if(old&&typeof old==='object'&&'sample' in old&&typeof old.sample==='function')return old.sample();
      const presentation=button.closest('[aria-label="Prepare exact matching-line count draft"]');
      const fields=presentation?.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Exact matching-line count objective"]');
      if(!(button instanceof HTMLButtonElement)||!presentation||!fields||fields.length!==1)return {valid:false};
      const field=fields[0];
      let surface=presentation.parentElement;
      while(surface&&(!/^(auto|scroll|overlay)$/.test(getComputedStyle(surface).overflowY)||surface.scrollHeight<=surface.clientHeight))
        surface=surface.parentElement;
      const scroller=surface;
      if(!scroller||!scroller.closest('.workspace-stage'))return {valid:false};
      const sample=()=>{
        if(!button.isConnected||!presentation.isConnected||!field.isConnected||!field.readOnly||
          !presentation.contains(button)||!presentation.contains(field)||!scroller.isConnected||!scroller.contains(presentation)||
          document.querySelectorAll('.workspace-stage').length!==1||document.hidden||!document.hasFocus())return {valid:false};
        const viewport=window.visualViewport;
        if(viewport&&(viewport.scale!==1||viewport.offsetLeft!==0||viewport.offsetTop!==0))return {valid:false};
        const visible=(element:HTMLElement)=>{
          const rect=element.getBoundingClientRect();
          let l=0,t=0,r=Math.min(innerWidth,viewport?.width??innerWidth),b=Math.min(innerHeight,viewport?.height??innerHeight);
          for(let node=element.parentElement;node;node=node.parentElement){
            const css=getComputedStyle(node),box=node.getBoundingClientRect(),x=box.left+node.clientLeft,y=box.top+node.clientTop;
            if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);r=Math.min(r,x+node.clientWidth);}
            if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);b=Math.min(b,y+node.clientHeight);}
          }
          const horizontal=rect.left>=l&&rect.right<=r&&rect.width>0,vertical=rect.top>=t&&rect.bottom<=b&&rect.height>0;
          const low=Math.max(t,rect.top),high=Math.min(b,rect.bottom),left=Math.max(l,rect.left),right=Math.min(r,rect.right);
          const dx=Math.min(6,(right-left)/4),dy=Math.min(6,(high-low)/4);
          const hit=right>left&&high>low?document.elementFromPoint((left+right)/2,(low+high)/2):null;
          const middle=!!hit&&element.contains(hit);
          const full=horizontal&&vertical&&middle&&[[left+dx,low+dy],[right-dx,low+dy],[left+dx,high-dy],[right-dx,high-dy]]
            .every(([x,y])=>{const at=document.elementFromPoint(x,y);return !!at&&element.contains(at);});
          return {rect:[rect.left,rect.top,rect.right,rect.bottom],clip:[l,t,r,b],horizontal,full,
            partial:horizontal&&rect.top<t&&high>low&&middle};
        };
        const f=visible(field),c=visible(button),g=visible(scroller);
        const top=scroller.scrollTop,max=scroller.scrollHeight-scroller.clientHeight;
        const low=Math.max(c.rect[3]-c.clip[3],f.rect[1]-f.clip[1]+2,-top);
        const high=Math.min(c.rect[1]-c.clip[1],f.rect[3]-f.clip[1]-2,max-top);
        // Target a positive intersection at the old preview's midpoint,
        // not an entirely hidden field or a clipped Fill button.
        let delta:number|null=null;
        if(c.horizontal&&f.horizontal&&[low,high,top,max].every(Number.isFinite)&&Math.ceil(low)<=Math.floor(high)){
          delta=Math.round((Math.ceil(low)+Math.floor(high))/2);
          if(Math.abs(delta)>1000)delta=null;
        }
        const box=scroller.getBoundingClientRect(),x=box.left+scroller.clientLeft,y=box.top+scroller.clientTop;
        const left=Math.max(x,g.clip[0])+6,right=Math.min(x+scroller.clientWidth,g.clip[2])-6;
        const upper=Math.max(y,g.clip[1])+6,bottom=Math.min(y+scroller.clientHeight,g.clip[3])-6;
        let point:{x:number;y:number}|null=null;
        if(right>left&&bottom>upper)for(const fy of [.5,.25,.75,.1,.9]){
          for(const fx of [.5,.25,.75,.1,.9]){
            const px=left+(right-left)*fx,py=upper+(bottom-upper)*fy,hit=document.elementFromPoint(px,py);
            if(!hit||!scroller.contains(hit)||hit.closest('input,textarea,select,[contenteditable="true"]'))continue;
            let nested=false;
            for(let el:Element|null=hit;el&&el!==scroller;el=el.parentElement)
              if(/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)&&el.scrollHeight>el.clientHeight){nested=true;break;}
            if(!nested){point={x:px,y:py};break;}
          }
          if(point)break;
        }
        const outer:number[][]=[];
        for(let parent=scroller.parentElement;parent;parent=parent.parentElement)outer.push([parent.scrollTop,parent.scrollLeft]);
        return {valid:true,delta,point,top,max,left:scroller.scrollLeft,outer,window:[window.scrollX,window.scrollY],
          partial:f.partial,fillFull:c.full,previewRect:f.rect,previewClip:f.clip,fillRect:c.rect,fillClip:c.clip};
      };
      if(bind)Object.defineProperty(button,property,{configurable:true,value:Object.freeze({sample})});
      return sample();
    },bind);
    let plan=await clipInfo();
    try{
      // Actual viewport changes, never injected clipping styles.
      for(const height of [680,600,540,480]){
        await page.setViewportSize({width:1920,height});
        await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
        plan=await clipInfo();
        if(plan.valid&&plan.point&&typeof plan.delta==='number'&&plan.delta!==0)break;
      }
      expect(plan.valid).toBe(true);expect(plan.point).toBeTruthy();expect(typeof plan.delta).toBe('number');expect(plan.delta).not.toBe(0);
      plan=await clipInfo(true);
      if(!plan.valid||!plan.point||typeof plan.delta!=='number'||!plan.delta)throw Error('No actual bounded clipped-preview wheel target');
      const firstPlan=plan;
      await page.mouse.move(firstPlan.point.x,firstPlan.point.y);
      expect(await clipInfo()).toEqual(firstPlan);
      await page.mouse.wheel(0,firstPlan.delta);
      await expect.poll(async()=>{
        const after=await clipInfo();
        return !!after.valid&&after.partial&&after.fillFull&&firstPlan.delta*(after.top-firstPlan.top)>0;
      }).toBe(true);
      const revealed=await clipInfo();
      expect(revealed.outer).toEqual(firstPlan.outer);expect(revealed.window).toEqual(firstPlan.window);expect(revealed.left).toBe(firstPlan.left);
      await clippedButton.evaluate(button=>{
        const binding:unknown=Object.getOwnPropertyDescriptor(button,'__fixtureCountClipBinding')?.value;
        if(!binding||typeof binding!=='object'||!('sample' in binding)||typeof binding.sample!=='function')throw Error('Missing current clipped field geometry');
        const sample=binding.sample;
        const marker={trusted:false,partial:false,full:false};
        Object.defineProperty(button,'__fixtureCountClipClick',{value:marker});
        button.addEventListener('click',event=>{
          if(!event.isTrusted||event.currentTarget!==button)return;
          const current=sample();marker.trusted=true;marker.partial=current.partial===true;marker.full=current.fillFull===true;
        },{capture:true,once:true});
      });
      const readyClipped=await readyHandle(fill,false);
      try{await readyClipped.click();}finally{await readyClipped.dispose();}
      expect(await clippedButton.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__fixtureCountClipClick')?.value))
        .toEqual({trusted:true,partial:true,full:true});
      await expect(editor).toHaveValue('');expect(await saved()).toEqual(baseline);await noExecution();
      await expect(stage).toBeVisible(); // No valid review was consumed.
    }finally{
      await clippedButton.dispose();
      await page.setViewportSize({width:1920,height:1800});
    }

    // A raw literal change between trusted capture and bubble is not the
    // reviewed value, even without an input event to update React state.
    const changedLiteral=await readyHandle(fill);
    await changedLiteral.evaluate(button=>{
      const fields=button.closest('[aria-label="Prepare exact matching-line count draft"]')?.querySelectorAll<HTMLInputElement>('input[type="text"]');
      if(!fields||fields.length!==1||!fields[0].isConnected)throw Error('Missing exact current synthetic literal');
      const field=fields[0],marker={trusted:false,changed:false};
      Object.defineProperty(button,'__fixtureCountDraftLiteral',{value:marker});
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!field.isConnected)return;
        marker.trusted=true;field.value='Changed synthetic literal.';marker.changed=field.value==='Changed synthetic literal.';
      },{capture:true,once:true});
    });
    await changedLiteral.click();
    expect(await changedLiteral.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__fixtureCountDraftLiteral')?.value)).toEqual({trusted:true,changed:true});
    await changedLiteral.dispose();await expect(stage).toHaveCount(0);await expect(editor).toHaveValue('');
    expect(await saved()).toEqual(baseline);await noExecution();
    await prepare();

    // The final observed saved-draft read arms a same-owner preference
    // getter. Its last current-state check tampers with the raw preview
    // without a React event, after earlier field checks succeeded.
    const lastCurrent=await readyHandle(fill);
    await lastCurrent.evaluate(async(button,key)=>{
      const settingsPath='/src/store/useSettingsStore.ts',{useSettingsStore}=await import(settingsPath);
      const storage=Storage.prototype,storageRead=Object.getOwnPropertyDescriptor(storage,'getItem');
      const modelRead=Object.getOwnPropertyDescriptor(useSettingsStore,'getState');
      const fields=button.closest('[aria-label="Prepare exact matching-line count draft"]')?.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Exact matching-line count objective"]');
      if(!storageRead||typeof storageRead.value!=='function'||!modelRead||typeof modelRead.value!=='function'||
        !fields||fields.length!==1||!fields[0].isConnected||!fields[0].readOnly)throw Error('Missing exact current late preference fixture');
      const field=fields[0],marker={trusted:false,draftReads:0,preferenceReads:0,tampered:false};
      Object.defineProperty(button,'__fixtureCountDraftLastCurrent',{value:marker});
      Object.defineProperty(button,'__fixtureCountDraftLastRestore',{value:()=>{
        Object.defineProperty(storage,'getItem',storageRead);Object.defineProperty(useSettingsStore,'getState',modelRead);
      }});
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!field.isConnected)return;
        marker.trusted=true;
        Object.defineProperty(storage,'getItem',{...storageRead,value:function(this:Storage,name:string){
          const value=Reflect.apply(storageRead.value,this,[name]);
          if(this===localStorage&&name===key){
            Object.defineProperty(storage,'getItem',storageRead);marker.draftReads++;
            Object.defineProperty(useSettingsStore,'getState',{...modelRead,value:function(this:unknown,...args:unknown[]){
              const state=Reflect.apply(modelRead.value,this,args);marker.preferenceReads++;
              // The final callback does exactly two stageCurrent checks,
              // each with two live preference reads. No owner or setting
              // changes; only the actual reviewed textarea's raw value.
              if(marker.preferenceReads===4){
                Object.defineProperty(useSettingsStore,'getState',modelRead);
                field.value='Changed after last current-state read.';marker.tampered=field.value==='Changed after last current-state read.';
              }
              return state;
            }});
          }
          return value;
        }});
      },{capture:true,once:true});
    },keyA);
    try{
      await lastCurrent.click();
      expect(await lastCurrent.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__fixtureCountDraftLastCurrent')?.value))
        .toEqual({trusted:true,draftReads:1,preferenceReads:4,tampered:true});
    }finally{
      await lastCurrent.evaluate(button=>{const restore=Object.getOwnPropertyDescriptor(button,'__fixtureCountDraftLastRestore')?.value;
        if(typeof restore==='function')restore();});
      await lastCurrent.dispose();
    }
    await expect(stage).toHaveCount(0);await expect(editor).toHaveValue('');
    expect(await saved()).toEqual(baseline);await noExecution();
    await prepare();

    // The same trusted fill must not survive a reentrant retirement during
    // the actual saved-draft read. The synthetic discard grants no access.
    const first=await readyHandle(fill);
    await first.evaluate((button,key)=>{
      const discard=Array.from(button.closest('[aria-label="Prepare exact matching-line count draft"]')?.querySelectorAll('button')??[])
        .find(el=>el.textContent==='Discard count draft review');
      if(!(discard instanceof HTMLButtonElement)||!discard.isConnected)throw Error('Missing current synthetic discard control');
      const proto=Storage.prototype,original=Object.getOwnPropertyDescriptor(proto,'getItem');
      if(!original||typeof original.value!=='function')throw Error('Missing saved draft getter');
      const marker={trusted:false,reads:0,discard:false};
      Object.defineProperty(button,'__fixtureCountDraftRetire',{value:marker});
      Object.defineProperty(button,'__fixtureCountDraftRestore',{value:()=>Object.defineProperty(proto,'getItem',original)});
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
        marker.trusted=true;
        Object.defineProperty(proto,'getItem',{...original,value:function(this:Storage,name:string){
          const value=Reflect.apply(original.value,this,[name]);
          if(this===localStorage&&name===key){
            Object.defineProperty(proto,'getItem',original);marker.reads++;
            if(discard.isConnected){discard.click();marker.discard=true;}
          }
          return value;
        }});
      },{capture:true,once:true});
    },keyA);
    try{
      await first.click();
      const proof=await first.evaluate(button=>{
        const descriptor=Object.getOwnPropertyDescriptor(button,'__fixtureCountDraftRetire');
        return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:null;
      });
      expect(proof).toEqual({trusted:true,reads:1,discard:true});
    }finally{
      await first.evaluate(button=>{const restore=Object.getOwnPropertyDescriptor(button,'__fixtureCountDraftRestore')?.value;if(typeof restore==='function')restore();});
      await first.dispose();
    }
    await expect(stage).toHaveCount(0);await expect(editor).toHaveValue('');expect(await saved()).toEqual(baseline);await noExecution();

    // A changed saved value is never overwritten, even if the in-memory
    // draft is still empty and the exact local review remains visible.
    await prepare();
    await page.evaluate(key=>localStorage.setItem(key,'External synthetic saved draft.'),keyA);
    await clickReady(fill);await expect(stage).toHaveCount(0);await expect(editor).toHaveValue('');
    expect((await saved()).a).toBe('External synthetic saved draft.');
    await page.evaluate(key=>localStorage.removeItem(key),keyA);
    expect(await saved()).toEqual(baseline);await noExecution();

    // A same-owner model preference ABA is not the original review.
    await prepare();
    const oldRecipient=await readyHandle(fill);
    await oldRecipient.evaluate(async button=>{
      const settingsPath='/src/store/useSettingsStore.ts',{useSettingsStore}=await import(settingsPath);
      const marker={trusted:false,changed:false,restored:false};
      Object.defineProperty(button,'__fixtureCountDraftModel',{value:marker});
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||!button.isConnected)return;
        const before=useSettingsStore.getState().modelConfig,changed={...before,model:'alternate-count-fixture'};
        marker.trusted=true;useSettingsStore.setState({modelConfig:changed});
        marker.changed=useSettingsStore.getState().modelConfig===changed;useSettingsStore.setState({modelConfig:before});
        marker.restored=useSettingsStore.getState().modelConfig===before;
      },{capture:true,once:true});
    });
    await oldRecipient.click();
    expect(await oldRecipient.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__fixtureCountDraftModel')?.value))
      .toEqual({trusted:true,changed:true,restored:true});
    await oldRecipient.dispose();await expect(stage).toHaveCount(0);await expect(editor).toHaveValue('');
    expect(await saved()).toEqual(baseline);await noExecution();

    // Retire the exact pending confirmation on a same-task session ABA.
    await prepare();
    const stale=await readyHandle(fill);
    await stale.evaluate(async(button,{A,B})=>{
      const agentPath='/src/store/useAgentStore.ts',{useAgentStore}=await import(agentPath);
      const marker={trusted:false,changed:false,restored:false};
      Object.defineProperty(button,'__fixtureCountDraftOwner',{value:marker});
      button.addEventListener('click',event=>{
        if(!event.isTrusted||event.currentTarget!==button||useAgentStore.getState().currentSessionId!==A)return;
        marker.trusted=true;useAgentStore.getState().setCurrentSession(B);
        marker.changed=useAgentStore.getState().currentSessionId===B;useAgentStore.getState().setCurrentSession(A);
        marker.restored=useAgentStore.getState().currentSessionId===A;
      },{capture:true,once:true});
    },{A,B});
    await stale.click();
    expect(await stale.evaluate(button=>Object.getOwnPropertyDescriptor(button,'__fixtureCountDraftOwner')?.value))
      .toEqual({trusted:true,changed:true,restored:true});
    await stale.dispose();await expect(panel).toHaveCount(0);expect(await saved()).toEqual(baseline);await noExecution();

    // A fresh directory selection with identical names is still a new
    // grant, never authority for an earlier reviewed objective.
    await openNames();await prepare();
    await pickWorkspaceFolder(page,folder);await expect(panel).toHaveCount(0);
    expect(await saved()).toEqual(baseline);await noExecution();
    await openNames();await prepare();
    await page.getByLabel('Attach text files',{exact:true}).setInputFiles({name:'count-draft-ordinary.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic separate attachment.')});
    await expect(stage).toHaveCount(0);await expect(row).toHaveCount(0);expect(await saved()).toEqual(baseline);
    await page.getByTitle('Remove attachment').click();await expect(row).toHaveCount(1);await noExecution();

    // Explicit local fill: the exact closed request is the whole editable
    // draft. No permission, File read, provider or task happens here.
    await prepare();await clickReady(fill);
    await expect(editor).toHaveValue(objective);expect(await saved()).toEqual({...baseline,a:objective});
    await noExecution();
    // Only the user's subsequent ordinary Send+Allow once may reach the
    // existing strict count tool. Script the model wire, not the file read.
    await editor.press('Enter');await expect(dialog).toBeVisible();
    expect(JSON.parse(await dialog.getByLabel('Exact workspace literal search').inputValue())).toEqual({
      ...input,recipient:{provider:'ollama',model,endpoint},
    });
    expect(posts).toHaveLength(1);expect(posts[0].messages.filter(item=>item.role==='user')).toEqual([{role:'user',content:objective}]);
    expect(await reads()).toEqual([]);
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.locator('[data-message-id] .prose').filter({hasText:/^2$/})).toBeVisible();
    expect(await reads()).toEqual(['arrayBuffer:'+name]);expect(posts).toHaveLength(2);
    expect(posts[1].format).toEqual({anyOf:[{type:'integer'},{type:'null'}]});
    expect(posts[1].messages[1]).toEqual({role:'user',content:'Approved workspace search observation: '+JSON.stringify({path,matchingLines:[2,4],count:2})});
    expect(JSON.stringify(posts)).not.toContain(markerOne);expect(JSON.stringify(posts)).not.toContain(markerTwo);expect(JSON.stringify(posts)).not.toContain(neighbor);
    await expect.poll(()=>page.evaluate(({A,markerOne,markerTwo,neighbor})=>{
      const state=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
      const queue=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state;
      const index=JSON.parse(localStorage.getItem('manus-workspace-index')||'{}').state;
      const answers=(state?.messagesBySession?.[A]||[]).filter((item:{role:string})=>item.role==='assistant').map((item:{content:string;privateFileTask?:boolean})=>({content:item.content,private:item.privateFileTask===true}));
      const activity=JSON.stringify({events:state?.eventsBySession,summaries:state?.summariesBySession,index:index?.documents});
      return {answers,taskStates:(queue?.tasks||[]).map((item:{status:string})=>item.status),
        privateRecorded:[markerOne,markerTwo,neighbor,'matchingLines'].some(value=>activity.includes(value))};
    },{A,markerOne,markerTwo,neighbor})).toEqual({answers:[{content:'2',private:true}],taskStates:['completed'],privateRecorded:false});
    const finalSaved=await saved();expect(finalSaved.a).toBeNull();expect(finalSaved.b).toBe(baseline.b);
    expect(unexpected).toEqual([]);expect(pageErrors).toEqual([]);
  });
});
