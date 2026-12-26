import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWorkspace, revokeWorkspace, selectWorkspace, subscribeWorkspace, workspaceTools } from '../../src/tools/workspace';
import { globalRegistry } from '../../src/tools/registry';
import { auditService } from '../../src/agent-core/security/audit';
import { permissionManager, type PermissionRequest } from '../../src/agent-core/security/permissions';
import type { ToolContext } from '../../src/tools/types';

const localModel = {provider:'ollama', model:'qwen2.5:1.5b', endpoint:'http://127.0.0.1:11434'};
const ctx = (id = 'workspace-a'): ToolContext => ({
  sessionId: id, signal: new AbortController().signal, onProgress() {}, workingDirectory: '',
  workspaceDestination: () => localModel,
});
function picked(relativePath: string, text: string | Uint8Array = 'sample') {
  const f = new Blob([text as BlobPart]) as unknown as File;
  Object.defineProperties(f, {name: {value: relativePath.split('/').pop()}, webkitRelativePath: {value: relativePath}});
  return f;
}
const [list, read] = workspaceTools;
afterEach(() => {
  permissionManager.removeAllListeners('request');
  for (const permission of permissionManager.getPermissions()) {
    if (permission.tool_category.startsWith('workspace:')) permissionManager.revokePermission(permission.id);
  }
  revokeWorkspace('workspace-a'); revokeWorkspace('workspace-b'); vi.restoreAllMocks();
});

describe('explicit read-only workspace capability', () => {
  it('returns the exact committed selection when a synchronous listener revokes the very same owner',()=>{
    const off=subscribeWorkspace(()=>{off();revokeWorkspace('workspace-a');});
    const selected=selectWorkspace('workspace-a',[picked('original/first.txt')]);
    expect(selected).toBeDefined();
    expect(selected.label).toBe('original');
    expect(getWorkspace('workspace-a')).toBeUndefined();
  });
  it('never returns a newer same-owner grant installed by a synchronous selection listener',()=>{
    let replacement:ReturnType<typeof selectWorkspace>|undefined;
    const off=subscribeWorkspace(()=>{off();replacement=selectWorkspace('workspace-a',[picked('newer/second.txt')]);});
    const selected=selectWorkspace('workspace-a',[picked('original/first.txt')]);
    expect(selected).not.toBe(replacement);
    expect(selected.label).toBe('original');
    expect(replacement?.label).toBe('newer');
    expect(getWorkspace('workspace-a')).toBe(replacement);
  });
  it('fails closed before assignment when metadata access invalidates the consumed picker guard',()=>{
    const before=selectWorkspace('workspace-b',[picked('existing/b.txt')]);
    let active=true,newer:ReturnType<typeof selectWorkspace>|undefined;
    const reentrant=new Blob(['SYNTHETIC']) as File;
    Object.defineProperties(reentrant,{
      name:{value:'a.txt'},
      webkitRelativePath:{get(){
        active=false;
        newer=selectWorkspace('workspace-b',[picked('newer/b.txt')]);
        return 'late/a.txt';
      }},
    });
    expect(()=>selectWorkspace('workspace-a',[reentrant],()=>active)).toThrow('The workspace folder selection changed.');
    expect(newer).toBeDefined();expect(newer).not.toBe(before);
    expect(getWorkspace('workspace-b')).toBe(newer);
    expect(getWorkspace('workspace-a')).toBeUndefined();
  });
  it.each(['path','name','size'] as const)('stops immediately after a reentrant %s getter; no later metadata fields or new grant',phase=>{
    const before=selectWorkspace('workspace-b',[picked('existing/b.txt')]);
    let active=true;
    const accesses:string[]=[];
    const read=(field:typeof phase,value:string|number)=>{
      accesses.push(field);
      if(field===phase)active=false;
      return value;
    };
    const file=new Blob(['SYNTHETIC']) as File;
    Object.defineProperties(file,{
      webkitRelativePath:{get:()=>read('path','selected/a.txt')},
      name:{get:()=>read('name','a.txt')},
      size:{get:()=>read('size',9)},
    });
    expect(()=>selectWorkspace('workspace-a',[file],()=>active)).toThrow('The workspace folder selection changed.');
    expect(accesses).toEqual(phase==='path'?['path']:phase==='name'?['path','name']:['path','name','size']);
    expect(getWorkspace('workspace-a')).toBeUndefined();
    expect(getWorkspace('workspace-b')).toBe(before);
  });
  it('rechecks the final picker guard after constructing the exact selection ID',()=>{
    const before=selectWorkspace('workspace-b',[picked('existing/b.txt')]);
    let current=true;
    vi.spyOn(crypto,'randomUUID').mockImplementationOnce(()=>{
      current=false;
      return '00000000-0000-4000-8000-000000000123';
    });
    expect(()=>selectWorkspace('workspace-a',[picked('late/a.txt')],()=>current)).toThrow('The workspace folder selection changed.');
    expect(getWorkspace('workspace-a')).toBeUndefined();
    expect(getWorkspace('workspace-b')).toBe(before);
  });

  it('lists sorted relative file names and only reads exact selected text files', async () => {
    selectWorkspace('workspace-a', [
      picked('demo/x/one.md', 'amber river'), picked('demo/a.txt', 'apple'),
      picked('demo/.notes/key.txt'), picked('demo/photo.png'), picked('demo/secrets.json'), picked('demo/large.txt', 'a'.repeat(70000)),
    ]);
    expect((await list.execute({},ctx())).output).toEqual({ paths: ['a.txt','x/one.md'], nextOffset: null });
    expect((await read.execute({path:'x/one.md'},ctx())).output).toEqual({path:'x/one.md', text:'amber river', nextOffset:null});
    for (const path of ['b.txt','/demo/a.txt','../demo/a.txt','.notes/key.txt','secrets.json','photo.png','large.txt']) {
      expect((await read.execute({path},ctx())).success).toBe(false);
    }
  });
  it('does not expose ambiguous folder labels or relative names', async () => {
    const controls = ['\u0085','\u061c','\u200e','\u200f','\u2028','\u2029','\u202e','\u2066','\u2069','\uD800'];
    for (const c of controls) {
      expect(() => selectWorkspace('workspace-a',[picked(`root${c}/note.txt`)])).toThrow();
    }
    selectWorkspace('workspace-a',[
      picked('Café 🌿/کراچی/100%.txt', 'ordinary text'),
      ...controls.flatMap(c => [picked(`Café 🌿/draft${c}.txt`),picked(`Café 🌿/dir${c}/note.txt`)]),
    ]);
    expect(getWorkspace('workspace-a')?.label).toBe('Café 🌿');
    expect((await list.execute({},ctx())).output).toEqual({paths:['کراچی/100%.txt'],nextOffset:null});
    expect((await read.execute({path:'کراچی/100%.txt'},ctx())).success).toBe(true);
  });
  it('isolates sessions, revokes on replacing a selection, and forgets on disconnect', async () => {
    selectWorkspace('workspace-a',[picked('a/a.txt')]);
    expect((await list.execute({},ctx('workspace-b'))).success).toBe(false);
    selectWorkspace('workspace-b',[picked('b/b.txt')]);
    expect(getWorkspace('workspace-a')).toBeUndefined();
    revokeWorkspace('workspace-b');
    expect((await list.execute({},ctx('workspace-b'))).success).toBe(false);
  });
  it('bounds result sizes and rejects non-text and invalid offsets', async () => {
    selectWorkspace('workspace-a',[...Array.from({length:31}, (_,i)=>picked('demo/'+i+'.txt')),picked('demo/a.md', 'x'.repeat(5000)),picked('demo/b.txt',new Uint8Array([255]))]);
    expect((await list.execute({},ctx())).output).toMatchObject({nextOffset:25});
    expect((await read.execute({path:'a.md'},ctx())).output).toMatchObject({nextOffset:4096});
    expect((await read.execute({path:'a.md',offset:4096},ctx())).output).toMatchObject({text:'x'.repeat(904), nextOffset:null});
    expect((await read.execute({path:'b.txt'},ctx())).success).toBe(false);
    expect((await read.execute({path:'a.md',offset:-1},ctx())).success).toBe(false);
  });
  it('does not advertise or execute unrestricted paths, shell, network, or plugin fallback in default registry', () => {
    const names=globalRegistry.getAll().map(t=>t.name);
    expect(names).toContain('Workspace.readText');
    for(const name of ['FileSystem.readFile','FileSystem.readFileLines','FileSystem.writeFile','Code.executeBash','Knowledge.fetchDocument','Utility.urlShorten']) {
      expect(names).not.toContain(name);
      expect(globalRegistry.getByName(name)).toBeUndefined();
    }
  });
  it('only remembers a read permission for that file in that selection', async () => {
    selectWorkspace('workspace-a', [picked('demo/a.txt'), picked('demo/b.txt')]);
    const approve = vi.spyOn(globalRegistry, 'checkPermissionsSafe').mockResolvedValue(true);
    const request = (path: string) => globalRegistry.execute('Workspace.readText', { path }, ctx());
    expect((await request('a.txt')).success).toBe(true);
    expect((await request('b.txt')).success).toBe(true);
    const [a, b] = approve.mock.calls.map(call => call[3]);
    expect(a).toBeTruthy();
    expect(b).not.toBe(a);
    selectWorkspace('workspace-a', [picked('another/a.txt')]);
    expect((await request('a.txt')).success).toBe(true);
    expect(approve.mock.calls.at(-1)?.[3]).not.toBe(a);
  });
  it('fails closed if the selected directory changes during a permission prompt',async()=>{
    selectWorkspace('workspace-a',[picked('old/a.txt','old')]);
    vi.spyOn(globalRegistry,'checkPermissionsSafe').mockImplementationOnce(async()=>{
      selectWorkspace('workspace-a',[picked('new/a.txt','new')]); return true;
    });
    const r=await globalRegistry.execute('Workspace.readText',{path:'a.txt'},ctx());
    expect(r.success).toBe(false);
    expect(r.output).toBeNull();
  });
  it.each([
    ['Workspace.readText', {path:'a.txt'}],
    ['Workspace.listFiles', {}],
  ])('does not deliver %s after revocation during the final audit write', async (name, input) => {
    selectWorkspace('workspace-a', [picked('demo/a.txt', 'private test marker')]);
    vi.spyOn(globalRegistry, 'checkPermissionsSafe').mockResolvedValue(true);
    let release!: () => void;
    const writer = auditService.writeLog.bind(auditService);
    const audit = vi.spyOn(auditService, 'writeLog').mockImplementation(async entry => {
      if (entry.event_type === 'tool_execution_end') {
        expect(entry.success).toBe(true); // The local File operation already returned its result.
        await new Promise<void>(done => { release = done; });
      }
      return writer(entry);
    });
    const pending = globalRegistry.execute(name, input, ctx());
    await vi.waitFor(() => expect(audit).toHaveBeenCalledTimes(2));
    revokeWorkspace('workspace-a');
    release();
    await expect(pending).resolves.toMatchObject({success:false, output:null, error:'Workspace selection or model destination changed. Request access again.'});
  });

  it('requires explicit permission for another provider, model, or endpoint after remembered local access', async () => {
    const file = picked('demo/a.txt','private fixture');
    const reads = vi.spyOn(file,'arrayBuffer');
    selectWorkspace('workspace-a',[file]);
    const prompts: PermissionRequest[] = [];
    permissionManager.on('request', (prompt, respond) => {
      prompts.push(prompt);
      respond({granted:prompts.length === 1,scope:prompts.length === 1 ? 'always' : 'once'});
    });
    const readAt = (target: typeof localModel) => globalRegistry.execute('Workspace.readText',{path:'a.txt'},
      {...ctx(),workspaceDestination:()=>target});
    await expect(readAt(localModel)).resolves.toMatchObject({success:true,output:{text:'private fixture'}});
    await expect(readAt({...localModel})).resolves.toMatchObject({success:true});
    expect(prompts).toHaveLength(1);
    expect(prompts[0].actionDescription).toContain('ollama/qwen2.5:1.5b (http://127.0.0.1:11434)');
    for (const other of [
      {provider:'openai',model:'gpt-test',endpoint:'https://external.invalid/v1'},
      {...localModel,endpoint:'http://127.0.0.1:11435'},
      {...localModel,model:'different:1b'},
    ]) {
      await expect(readAt(other)).resolves.toMatchObject({success:false,output:null,errorCode:'permission_denied'});
      expect(prompts.at(-1)?.actionDescription).toContain(`${other.provider}/${other.model} (${other.endpoint})`);
    }
    expect(prompts).toHaveLength(4);
    expect(new Set(prompts.map(p => p.category)).size).toBe(4);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('refuses unknown or changed recipient without reading file bytes', async () => {
    const file = picked('demo/a.txt');
    const reads = vi.spyOn(file,'arrayBuffer');
    selectWorkspace('workspace-a',[file]);
    let destination: typeof localModel | undefined = undefined;
    const request = () => globalRegistry.execute('Workspace.readText',{path:'a.txt'},
      {...ctx(),workspaceDestination:()=>destination});
    const prompt = vi.fn((_request, respond) => {
      destination = {...localModel,endpoint:'http://127.0.0.1:11435'};
      respond({granted:true,scope:'once'});
    });
    permissionManager.on('request',prompt);
    await expect(request()).resolves.toMatchObject({success:false,output:null});
    expect(prompt).not.toHaveBeenCalled();
    destination = localModel;
    await expect(request()).resolves.toMatchObject({success:false,output:null,
      error:'Workspace selection or model destination changed. Request access again.'});
    expect(prompt).toHaveBeenCalledOnce();
    expect(reads).not.toHaveBeenCalled();
  });

});
