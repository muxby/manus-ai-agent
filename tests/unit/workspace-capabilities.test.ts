import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWorkspace, revokeWorkspace, selectWorkspace, workspaceTools } from '../../src/tools/workspace';
import { globalRegistry } from '../../src/tools/registry';
import type { ToolContext } from '../../src/tools/types';

const ctx = (id = 'workspace-a'): ToolContext => ({
  sessionId: id, signal: new AbortController().signal, onProgress() {}, workingDirectory: '',
});
function picked(relativePath: string, text: string | Uint8Array = 'sample') {
  const f = new Blob([text as BlobPart]) as unknown as File;
  Object.defineProperties(f, {name: {value: relativePath.split('/').pop()}, webkitRelativePath: {value: relativePath}});
  return f;
}
const [list, read] = workspaceTools;
afterEach(() => { revokeWorkspace('workspace-a'); revokeWorkspace('workspace-b'); vi.restoreAllMocks(); });

describe('explicit read-only workspace capability', () => {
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
});
