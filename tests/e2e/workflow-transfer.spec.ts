import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const fixture = {
  version: 1,
  nodes: [
    { id: 'input', type: 'UserMessage', data: { label: 'Text input' }, position: { x: 250, y: 50 } },
    { id: 'slug', type: 'CreateSlug', data: { label: 'Create slug' }, position: { x: 250, y: 160 } },
  ],
  edges: [{ id: 'input-slug', source: 'input', target: 'slug' }],
};
const open = async page => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
};

test('transfer only a local diagram, reject unsafe files, replace with Undo, then manually run after consent', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await open(page);
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const permission = page.getByRole('dialog', { name: 'Permission Required', exact: true });
  const transfer = page.getByRole('button', { name: 'Transfer diagram' });
  const dialog = page.getByRole('dialog', { name: 'Transfer diagram', exact: true });
  await input.fill('private test run text');
  await run.click();
  await permission.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.getByText('Word count: 4')).toBeVisible();
  await transfer.click();
  const exported = await dialog.getByLabel('Diagram JSON').inputValue();
  expect(exported).not.toContain('private test');
  expect(exported).not.toContain('Word count: 4');
  expect(Object.keys(JSON.parse(exported)).sort()).toEqual(['edges', 'nodes', 'version']);
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download JSON' }).click()]);
  expect(download.suggestedFilename()).toBe('manus-workflow.json');
  expect(await readFile((await download.path())!, 'utf8')).toBe(exported);
  await dialog.getByRole('button', { name: 'Import JSON' }).click();
  const paste = dialog.getByLabel('JSON to import');
  const replace = dialog.getByRole('button', { name: 'Replace diagram' });
  const invalid=JSON.stringify({ ...fixture, execute: true });
  await paste.fill(invalid);
  await expect(dialog.getByRole('alert')).toHaveText(/Invalid workflow diagram/);
  await expect(replace).toBeDisabled();
  await dialog.getByLabel('Choose JSON file').setInputFiles({
    name: 'too-big.json', mimeType: 'application/json', buffer: Buffer.alloc(256 * 1024 + 1, 32),
  });
  await expect(dialog.getByText(/at most 256 KiB/)).toBeVisible();
  await expect(paste).toHaveValue(invalid);
  await expect(replace).toBeDisabled();
  await dialog.getByLabel('Choose JSON file').setInputFiles({
    name: 'valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(dialog.getByText(/Valid diagram: 2 nodes, 1 connections/)).toBeVisible();
  await expect(replace).toBeEnabled();
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Word count' })).toHaveCount(1);
  await expect(permission).toHaveCount(0);
  await replace.click();
  await expect(dialog).toBeHidden();
  const nodes = page.locator('.react-flow__node');
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(run).toBeDisabled();
  await expect(page.getByText('Word count: 4')).toHaveCount(0);
  await expect(permission).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBeNull();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);

  await input.fill('Local transfer works!');
  await run.click();
  await expect(permission.getByText('Utility.slugify', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Final text', { exact: true })).toHaveCount(0);
  await permission.getByRole('button', { name: /^Allow once/ }).click();
  await expect(page.getByLabel('Final text', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Final text', { exact: true })).toHaveValue('local-transfer-works');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(page.getByLabel('Final text', { exact: true })).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('closing a transfer changes nothing and imported diagram-only steps still cannot run', async ({ page }) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Transfer diagram', exact: true });
  const transfer = page.getByRole('button', { name: 'Transfer diagram' });
  const input = page.getByLabel('Input text', { exact: true });
  const run = page.getByRole('button', { name: 'Run Now', exact: true });
  const graph = structuredClone(fixture);
  graph.nodes[1].type = 'Parallel';
  for (const replace of [false, true]) {
    await transfer.click();
    await dialog.getByRole('button', { name: 'Import JSON' }).click();
    await dialog.getByLabel('JSON to import').fill(JSON.stringify(graph));
    await expect(dialog.getByText(/Valid diagram/)).toBeVisible();
    await dialog.getByRole('button', { name: replace ? 'Replace diagram' : 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    if (!replace) await expect(page.locator('.react-flow__node').filter({ hasText: 'Word count' })).toHaveCount(1);
  }
  await input.fill('test text');
  await expect(page.getByText(/Remove unsupported steps/)).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(page.getByRole('dialog', { name: 'Permission Required', exact: true })).toHaveCount(0);
});

test('Transfer diagram restores its keyboard trigger after Escape, Close and an explicit import', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await open(page);
  const transfer = page.getByRole('button', { name: 'Transfer diagram', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Transfer diagram', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  const input = page.getByLabel('Input text', { exact: true });
  const nodes = page.locator('.react-flow__node');
  const permission = page.getByRole('dialog', { name: 'Permission Required', exact: true });

  await input.fill('local test input stays until import');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await transfer.focus();
  const enter = async () => page.keyboard.press('Enter');
  const openImport = async () => {
    await expect(transfer).toBeFocused();
    await enter();
    await expect(dialog).toBeVisible();
    const importTab = dialog.getByRole('button', { name: 'Import JSON', exact: true });
    await importTab.focus();
    await enter();
    const paste = dialog.getByLabel('JSON to import');
    await paste.fill(JSON.stringify(fixture));
    await expect(dialog.getByRole('button', { name: 'Replace diagram', exact: true })).toBeEnabled();
  };
  const unchanged = async () => {
    await expect(dialog).toBeHidden();
    await expect(transfer).toBeEnabled();
    await expect(transfer).toBeFocused();
    await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(1);
    await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(0);
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    await expect(input).toHaveValue('local test input stays until import');
    await expect(permission).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBeNull();
  };

  await openImport();
  await page.keyboard.press('Escape');
  await unchanged();

  await openImport();
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
  await enter();
  await unchanged();

  await openImport();
  await dialog.getByRole('button', { name: 'Replace diagram', exact: true }).focus();
  await enter();
  await expect(dialog).toBeHidden();
  await expect(transfer).toBeEnabled();
  await expect(transfer).toBeFocused();
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(1);
  await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(0);
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Run Now', exact: true })).toBeDisabled();
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect(nodes.filter({ hasText: 'Word count' })).toHaveCount(1);
  await expect(nodes.filter({ hasText: 'Create slug' })).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await expect(permission).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('manus-workflow-draft'))).toBeNull();
  expect(posts).toEqual([]);
});


test('refused and retired import file reads preserve the exact current JSON until deliberate recovery or a successful new read', async ({page})=>{
  const blocked:string[]=[];
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url());
    if(target.origin===new URL(url).origin && ['GET','HEAD'].includes(request.method()) && !/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    blocked.push(request.method()+' '+target.origin+target.pathname);return route.abort();
  });
  await page.goto(url);
  await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Workflows',exact:true}).click();
  const input=page.getByLabel('Input text',{exact:true});
  const run=page.getByRole('button',{name:'Run Now',exact:true});
  const permission=page.getByRole('dialog',{name:'Permission Required',exact:true});
  const transfer=page.getByRole('button',{name:'Transfer diagram',exact:true});
  const dialog=page.getByRole('dialog',{name:'Transfer diagram',exact:true});
  const paste=dialog.getByLabel('JSON to import');
  const picker=dialog.getByLabel('Choose JSON file');
  const replace=dialog.getByRole('button',{name:'Replace diagram',exact:true});
  const keep=dialog.getByRole('button',{name:'Keep existing JSON',exact:true});
  const original='  '+JSON.stringify(fixture,null,2)+'\n';
  const edited=JSON.stringify({...fixture,nodes:fixture.nodes.map(node=>({...node,data:{label:node.data.label+' edited'}}))});
  const selected=JSON.stringify(fixture);
  const oldRunText='three local words';
  await input.fill(oldRunText);await run.click();
  await permission.getByRole('button',{name:/^Allow once/}).click();
  await expect(page.getByText('Word count: 3',{exact:true})).toBeVisible();
  const openImport=async()=>{
    await transfer.click();await dialog.getByRole('button',{name:'Import JSON',exact:true}).click();
    await expect(paste).toBeVisible();
  };
  const unchanged=async()=>{
    await expect(page.locator('.react-flow__node').filter({hasText:'Word count'})).toHaveCount(1);
    await expect(page.locator('.react-flow__node').filter({hasText:'Create slug'})).toHaveCount(0);
    await expect(input).toHaveValue(oldRunText);
    await expect(page.getByText('Word count: 3',{exact:true})).toBeVisible();
    await expect(permission).toHaveCount(0);
    expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBeNull();
    expect(blocked).toEqual([]);
  };
  await openImport();
  await paste.fill(original);await expect(replace).toBeEnabled();
  await picker.setInputFiles({name:'oversized.json',mimeType:'application/json',buffer:Buffer.alloc(256*1024+1,32)});
  await expect(dialog.getByText(/at most 256 KiB/)).toBeVisible();
  await expect(paste).toHaveValue(original);await expect(replace).toBeDisabled();
  await unchanged();
  await keep.click();await expect(paste).toBeFocused();
  await expect(paste).toHaveValue(original);await expect(replace).toBeEnabled();
  await expect(keep).toHaveCount(0);

  // This is an actual invalid UTF-8 File read, not a simulated decode error.
  await picker.setInputFiles({name:'invalid-utf8.json',mimeType:'application/json',buffer:Buffer.from([0xff,0x80,0xfe])});
  await expect(dialog.getByText(/Could not read this UTF-8/)).toBeVisible();
  await expect(paste).toHaveValue(original);await expect(replace).toBeDisabled();
  await paste.fill('{ unfinished');await expect(replace).toBeDisabled();await expect(keep).toBeVisible();
  await paste.fill(edited);await expect(replace).toBeEnabled();await expect(keep).toHaveCount(0);
  await unchanged();

  // An empty change on the exact active ordinary file input represents no
  // selected file. This synthetic event does not claim native chooser behavior.
  await picker.evaluate(element=>{
    const control=element as HTMLInputElement;
    if(!control.isConnected || control.files?.length!==0)throw Error('Expected the current empty picker');
    control.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await expect(paste).toHaveValue(edited);await expect(replace).toBeEnabled();

  // Delay only the exact synthetic files in this fixture. The real
  // File.arrayBuffer is used, with result delivery held by an owned gate.
  const heldNames=['held-edit.json','held-tab.json','held-close.json','held-replaced.json'];
  await page.evaluate(names=>{
    const original=File.prototype.arrayBuffer,previous=Object.getOwnPropertyDescriptor(File.prototype,'arrayBuffer');
    const states=new Map<string,{started:number;delivered:number;release:()=>void}>();
    Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,writable:true,value:function(this:File){
      if(this.name==='file-read-rejection.json')return Promise.reject(Error('synthetic selected file read failure'));
      if(!names.includes(this.name))return original.call(this);
      const existing=states.get(this.name);
      if(existing){existing.started++;return Promise.reject(Error('Unexpected duplicate selected-file read'));}
      const read=original.call(this);
      let release!:()=>void;
      const gate=new Promise<void>(resolve=>{release=resolve;});
      const state={started:1,delivered:0,release};
      states.set(this.name,state);
      return gate.then(()=>read).then(bytes=>{state.delivered++;return bytes;});
    }});
    Object.defineProperty(window,'__workflowImportReadFixture',{configurable:true,value:{
      states,restore(){
        for(const state of states.values())state.release();
        if(previous)Object.defineProperty(File.prototype,'arrayBuffer',previous);
        else Reflect.deleteProperty(File.prototype,'arrayBuffer');
      },
    }});
  },heldNames);
  const readState=(name:string)=>page.evaluate(name=>{
    const state=(window as any).__workflowImportReadFixture.states.get(name);
    return state?{started:state.started,delivered:state.delivered}:null;
  },name);
  const begin=async(name:string)=>{
    await picker.setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(selected)});
    await expect.poll(()=>readState(name)).toEqual({started:1,delivered:0});
    await expect(dialog.getByText(/Reading selected file/)).toBeVisible();
    await expect(replace).toBeDisabled();
  };
  const release=async(name:string)=>{
    await page.evaluate(name=>(window as any).__workflowImportReadFixture.states.get(name).release(),name);
    await expect.poll(()=>readState(name)).toEqual({started:1,delivered:1});
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  };
  try{
    await picker.setInputFiles({name:'file-read-rejection.json',mimeType:'application/json',buffer:Buffer.from(selected)});
    await expect(dialog.getByText(/Could not read this UTF-8/)).toBeVisible();
    await expect(paste).toHaveValue(edited);await expect(replace).toBeDisabled();
    await keep.click();await expect(paste).toBeFocused();await expect(replace).toBeEnabled();

    await begin('held-edit.json');await expect(paste).toHaveValue(edited);
    await paste.fill('{ another partial edit');await expect(keep).toBeVisible();await expect(replace).toBeDisabled();
    await paste.fill(original);await expect(replace).toBeEnabled();
    await release('held-edit.json');await expect(paste).toHaveValue(original);await expect(replace).toBeEnabled();
    await unchanged();

    await begin('held-tab.json');
    await dialog.getByRole('button',{name:'Export JSON',exact:true}).click();
    await dialog.getByRole('button',{name:'Import JSON',exact:true}).click();
    await expect(paste).toHaveValue(original);await expect(keep).toBeVisible();await expect(replace).toBeDisabled();
    await release('held-tab.json');await expect(paste).toHaveValue(original);await expect(replace).toBeDisabled();
    await keep.click();await expect(paste).toBeFocused();await expect(replace).toBeEnabled();

    await begin('held-close.json');
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await expect(dialog).toBeHidden();await expect(transfer).toBeFocused();
    await openImport();await expect(paste).toHaveValue('');await paste.fill(edited);
    await release('held-close.json');await expect(paste).toHaveValue(edited);await expect(replace).toBeEnabled();
    await unchanged();

    await begin('held-replaced.json');
    // A different successful file decode intentionally replaces only the
    // import text, even while an older selected-file promise is pending.
    await picker.setInputFiles({name:'fresh-valid.json',mimeType:'application/json',buffer:Buffer.from(original)});
    await expect(paste).toHaveValue(original);await expect(replace).toBeEnabled();
    await release('held-replaced.json');await expect(paste).toHaveValue(original);await expect(replace).toBeEnabled();
    await unchanged();
    // Replacement still needs its distinct explicit button, and Run its
    // existing explicit approval. Nothing was saved or executed by a file read.
    await replace.click();await expect(dialog).toBeHidden();
    await expect(page.locator('.react-flow__node').filter({hasText:'Create slug'})).toHaveCount(1);
    await expect(input).toHaveValue('');await expect(run).toBeDisabled();
    await expect(page.getByText('Word count: 3',{exact:true})).toHaveCount(0);
    await expect(permission).toHaveCount(0);
    await page.getByRole('button',{name:'Undo',exact:true}).click();
    await expect(page.locator('.react-flow__node').filter({hasText:'Word count'})).toHaveCount(1);
    await page.getByRole('button',{name:'Redo',exact:true}).click();
    await expect(page.locator('.react-flow__node').filter({hasText:'Create slug'})).toHaveCount(1);
    await input.fill('Local import recovery');
    await run.click();await permission.getByRole('button',{name:/^Allow once/}).click();
    await expect(page.getByLabel('Final text',{exact:true})).toHaveValue('local-import-recovery');
    expect(await page.evaluate(()=>localStorage.getItem('manus-workflow-draft'))).toBeNull();
    expect(blocked).toEqual([]);
  }finally{
    await page.evaluate(()=>{
      (window as any).__workflowImportReadFixture?.restore();
      Reflect.deleteProperty(window,'__workflowImportReadFixture');
    });
  }
});
