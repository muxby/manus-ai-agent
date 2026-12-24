import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionRequest, PermissionResponse } from '../../src/agent-core/security/permissions';
import type { ToolContext } from '../../src/tools/types';

const host = vi.hoisted(() => ({ desktop: true, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async importOriginal => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  isTauri: () => host.desktop,
}));
vi.mock('../../src/lib/ipc', () => ({invoke: host.invoke}));

import { permissionManager } from '../../src/agent-core/security/permissions';
import { chooseOutputFolder, disconnectOutputFolder, getOutputFolder, newTextProposal,
  outputFolderCancelNotice, outputTarget, OUTPUT_MAX_FOLDER_UTF16, OUTPUT_BROWSE_START_MAX_UTF16 } from '../../src/tools/workspace/output';
import { globalRegistry } from '../../src/tools/registry';
import { auditService } from '../../src/agent-core/security/audit';

const id = '58ff1a55-c6e8-4dcf-8f90-7a6060453f66';
const sessionId = 'selected-output-session';
const runId = 'selected-output-run';
const destination = {provider:'ollama',model:'qwen-test',endpoint:'http://127.0.0.1:11434/api/chat'};
const text = 'Café\nکراچی\n🌿';
const ctx = (overrides: Partial<ToolContext> = {}): ToolContext => ({
  sessionId, runId, workspaceDestination: () => destination, workingDirectory:'', signal:new AbortController().signal, onProgress:()=>{}, ...overrides,
});
const create = (data: unknown = {name:'fixture.txt',text}, context = ctx()) =>
  globalRegistry.execute('Workspace.createText',data,context);
const responses = (reply: PermissionResponse) => {
  const seen = vi.fn((_req: PermissionRequest, respond: (r: PermissionResponse)=>void) => respond(reply));
  permissionManager.on('request',seen);
  return seen;
};

beforeEach(() => {
  host.desktop = true;
  host.invoke.mockReset();
  host.invoke.mockImplementation((command: string) => {
    if (command==='workspace_pick_output') return Promise.resolve({id,target:'/sandbox/selected'});
    if (command==='workspace_revoke_output') return Promise.resolve();
    if (command==='workspace_create_new_text') return Promise.resolve({created:true,bytes:new TextEncoder().encode(text).length});
    return Promise.reject(Error('unexpected command'));
  });
});
afterEach(async () => {
  host.desktop = true;
  await disconnectOutputFolder(sessionId);
  permissionManager.removeAllListeners('request');
});

describe('workspace output frontend gate (desktop IPC fixture)', () => {
  it('validates UTF-8 byte limits, basename and controls before any write', () => {
    expect(newTextProposal({name:'ok.txt',text})).toEqual({name:'ok.txt',text});
    for (const name of ['../outside.txt','x/file.txt','x\\file.txt','CON.txt','.git.txt','name.md','a.txt:other','a.txt\n']) {
      expect(newTextProposal({name,text})).toBeUndefined();
    }
    expect(newTextProposal({name:'ok.txt',text:'é'.repeat(2049)})).toBeUndefined();
    expect(newTextProposal({name:'ok.txt',text:'a\0'})).toBeUndefined();
    expect(newTextProposal({name:'ok.txt',text,sessionId})).toBeUndefined();
  });

  it('caps the folder in UTF-16 units and revokes only the exact malformed return', async () => {
    for (const target of [
      '/' + 'a'.repeat(OUTPUT_MAX_FOLDER_UTF16 - 1),
      '/' + '🌿'.repeat((OUTPUT_MAX_FOLDER_UTF16 - 1) / 2),
    ]) {
      host.invoke.mockResolvedValueOnce({id,target});
      const selected = await chooseOutputFolder(sessionId);
      expect(selected?.target).toHaveLength(OUTPUT_MAX_FOLDER_UTF16);
      expect(outputTarget(selected!, {name:'a'.repeat(60)+'.txt',text})).toHaveLength(4096);
      await disconnectOutputFolder(sessionId);
      for (const invalidTarget of [target+'a', '/invalid\u202e', '/invalid\uD800']) {
        host.invoke.mockClear();
        host.invoke.mockResolvedValueOnce({id,target:invalidTarget});
        await expect(chooseOutputFolder(sessionId)).rejects.toThrow(/shorter output folder/);
        expect(getOutputFolder(sessionId)).toBeUndefined();
        expect(host.invoke.mock.calls).toEqual([
          ['workspace_pick_output',{sessionId}],
          ['workspace_revoke_output',{sessionId,id}],
        ]);
      }
    }
    host.invoke.mockClear();
    host.invoke.mockResolvedValueOnce({id:'-'.repeat(36),target:'/valid'});
    await expect(chooseOutputFolder(sessionId)).rejects.toThrow(/Reopen the app/);
    expect(host.invoke.mock.calls).toEqual([['workspace_pick_output',{sessionId}]]);
  });

  it('does not keep or misreport an output grant after replacement is cancelled', async () => {
    await chooseOutputFolder(sessionId);
    host.invoke.mockClear();
    host.invoke.mockImplementationOnce(() => Promise.resolve())
      .mockResolvedValueOnce(null);
    await expect(chooseOutputFolder(sessionId)).resolves.toBeUndefined();
    expect(getOutputFolder(sessionId)).toBeUndefined();
    await expect(create()).resolves.toMatchObject({success:false,output:null});
    expect(host.invoke.mock.calls).toEqual([
      ['workspace_revoke_output',{sessionId,id}],
      ['workspace_pick_output',{sessionId}],
    ]);
    expect(outputFolderCancelNotice(true)).toContain('disconnects the previous folder, even if you cancel');
    expect(outputFolderCancelNotice(false)).toBe('No output folder selected.');
  });

  it('passes explicit browse text only to the picker and grants only the actual selected target', async () => {
    const startDirectory = '/synthetic/private-browse-parent';
    host.invoke.mockResolvedValueOnce(null);
    await expect(chooseOutputFolder(sessionId, startDirectory)).resolves.toBeUndefined();
    expect(getOutputFolder(sessionId)).toBeUndefined();
    expect(host.invoke.mock.calls).toEqual([['workspace_pick_output',{sessionId,startDirectory}]]);
    await expect(create()).resolves.toMatchObject({success:false});
    host.invoke.mockClear();
    host.invoke.mockResolvedValueOnce({id,target:'/sandbox/actually-selected'});
    await expect(chooseOutputFolder(sessionId, startDirectory)).resolves.toEqual({sessionId,id,target:'/sandbox/actually-selected'});
    expect(host.invoke.mock.calls).toEqual([['workspace_pick_output',{sessionId,startDirectory}]]);
    responses({granted:true,scope:'once'});
    await expect(create()).resolves.toMatchObject({success:true,output:{name:'fixture.txt'}});
    expect(host.invoke).toHaveBeenLastCalledWith('workspace_create_new_text',{sessionId,runId,id,name:'fixture.txt',text});
    expect(JSON.stringify(await auditService.getLogs())).not.toContain(startDirectory);
    expect(JSON.stringify(getOutputFolder(sessionId))).not.toContain(startDirectory);
  });

  it('omits blank starting location and sends no malformed browse text across native IPC', async () => {
    await chooseOutputFolder(sessionId, '');
    expect(host.invoke).toHaveBeenLastCalledWith('workspace_pick_output',{sessionId});
    await disconnectOutputFolder(sessionId);
    host.invoke.mockClear();
    for (const invalid of ['/' + 'x'.repeat(OUTPUT_BROWSE_START_MAX_UTF16), '/bad\u202e', '/bad\n']) {
      await expect(chooseOutputFolder(sessionId, invalid)).rejects.toThrow('Use an existing ordinary absolute folder');
      expect(getOutputFolder(sessionId)).toBeUndefined();
    }
    expect(host.invoke).not.toHaveBeenCalled();
  });

  it('keeps malformed selections unavailable even if defensive revocation fails', async () => {
    host.invoke.mockResolvedValueOnce({id,target:'/invalid\u202e'})
      .mockRejectedValueOnce(Error('native bridge unavailable'));
    await expect(chooseOutputFolder(sessionId)).rejects.toThrow(/Reopen the app/);
    expect(getOutputFolder(sessionId)).toBeUndefined();
    await expect(create()).resolves.toMatchObject({success:false,output:null});
    expect(host.invoke.mock.calls).toEqual([
      ['workspace_pick_output',{sessionId}],
      ['workspace_revoke_output',{sessionId,id}],
    ]);
  });

  it('sends no create request in a browser, in another session, or without consent', async () => {
    host.desktop = false;
    await expect(chooseOutputFolder(sessionId)).rejects.toThrow(/desktop app/);
    await expect(create()).resolves.toMatchObject({success:false,output:null});
    expect(host.invoke).not.toHaveBeenCalled();
    host.desktop = true;
    await chooseOutputFolder(sessionId);
    const deny = responses({granted:false,scope:'once'});
    await expect(create(undefined,ctx({sessionId:'other-session'}))).resolves.toMatchObject({success:false});
    expect(deny).not.toHaveBeenCalled();
    await expect(create()).resolves.toMatchObject({success:false,errorCode:'permission_denied'});
    expect(deny).toHaveBeenCalledOnce();
    expect(host.invoke.mock.calls.map(call=>call[0])).toEqual(['workspace_pick_output']);
  });

  it('keeps manual workflow tools and native output approval in separate capability paths', async () => {
    await chooseOutputFolder(sessionId);
    const granted = responses({ granted: true, scope: 'once' });
    const toolNames = globalRegistry.getAll().map(tool => tool.name);
    expect(toolNames).toContain('Workspace.createText');
    expect(toolNames).not.toContain('Workflow.normalizeWhitespace');

    // A valid native selection/run plus a valid output proposal cannot enter
    // through the manual workflow route.
    await expect(globalRegistry.execute('Workspace.createText', { name: 'fixture.txt', text },
      ctx(), 'interactive-text-workflow')).resolves.toMatchObject({ success: false, error: 'Unsupported workflow tool.' });
    await expect(globalRegistry.execute('Workflow.normalizeWhitespace', { text }, ctx()))
      .resolves.toMatchObject({ success: false });
    expect(granted).not.toHaveBeenCalled();
    expect(host.invoke.mock.calls.map(call => call[0])).toEqual(['workspace_pick_output']);

    await expect(globalRegistry.execute('Workflow.normalizeWhitespace', { text: ' test   words ' },
      ctx(), 'interactive-text-workflow')).resolves.toMatchObject({ success: true, output: 'test words' });
    expect(granted.mock.calls[0][0]).toMatchObject({ category: 'workflow:normalize-whitespace', onceOnly: true });
    expect(granted.mock.calls[0][0].preview).toBeUndefined();
    expect(host.invoke.mock.calls.map(call => call[0])).toEqual(['workspace_pick_output']);

    await expect(create()).resolves.toMatchObject({ success: true, output: { name: 'fixture.txt' } });
    expect(granted.mock.calls[1][0]).toMatchObject({
      category: 'workspace:new-text', onceOnly: true, preview: { target: '/sandbox/selected/fixture.txt', content: text },
    });
    expect(host.invoke.mock.calls.map(call => call[0])).toEqual(['workspace_pick_output', 'workspace_create_new_text']);
    const logs = await auditService.getLogs();
    expect(logs).toEqual(expect.arrayContaining([
      expect.objectContaining({ tool_name: 'Workflow.normalizeWhitespace', actor: 'manual-workflow', success: true }),
      expect.objectContaining({ tool_name: 'Workspace.createText', actor: 'agent', success: true }),
    ]));
    expect(JSON.stringify(logs)).not.toContain('test words');
  });

  it('uses only the immutable approved preview and waits for a native receipt', async () => {
    await chooseOutputFolder(sessionId);
    const data = {name:'fixture.txt',text};
    permissionManager.on('request',(request: PermissionRequest, reply: (r:PermissionResponse)=>void) => {
      expect(request.onceOnly).toBe(true);
      expect(request.actionDescription).toContain('ollama/qwen-test (http://127.0.0.1:11434/api/chat)');
      expect(request.preview).toMatchObject({target:'/sandbox/selected/fixture.txt',content:text});
      expect(host.invoke.mock.calls.map(call=>call[0])).toEqual(['workspace_pick_output']);
      data.name = 'unexpected.txt';
      data.text = 'unexpected';
      reply({granted:true,scope:'once'});
    });
    await expect(create(data)).resolves.toMatchObject({success:true,
      output:{name:'fixture.txt',bytes:new TextEncoder().encode(text).length}});
    expect(host.invoke).toHaveBeenLastCalledWith('workspace_create_new_text',{sessionId,runId,id,name:'fixture.txt',text});
  });

  it('does not call the native write after revocation during approval', async () => {
    await chooseOutputFolder(sessionId);
    let approve!: () => void;
    permissionManager.on('request',(_req: PermissionRequest, reply: (r:PermissionResponse)=>void) => {
      approve = () => reply({granted:true,scope:'once'});
    });
    const pending = create();
    await vi.waitFor(() => expect(approve).toBeTypeOf('function'));
    await disconnectOutputFolder(sessionId);
    approve();
    await expect(pending).resolves.toMatchObject({success:false,output:null});
    expect(host.invoke.mock.calls.map(call=>call[0])).toEqual(['workspace_pick_output','workspace_revoke_output']);
  });

  it('blocks a missing run and a changed model endpoint before native invocation', async () => {
    await chooseOutputFolder(sessionId);
    await expect(create(undefined,ctx({runId:undefined}))).resolves.toMatchObject({success:false,error:'No active run for this output folder.'});
    await expect(create(undefined,ctx({workspaceDestination:()=>undefined}))).resolves.toMatchObject({success:false});
    let approve!: () => void;
    let endpoint = destination.endpoint;
    permissionManager.on('request',(_req: PermissionRequest, reply: (r:PermissionResponse)=>void) => {
      approve = () => reply({granted:true,scope:'once'});
    });
    const pending = create(undefined,ctx({workspaceDestination:()=>({...destination,endpoint})}));
    await vi.waitFor(() => expect(approve).toBeTypeOf('function'));
    endpoint = 'http://127.0.0.1:11434/separate/chat';
    approve();
    await expect(pending).resolves.toMatchObject({success:false,error:expect.stringMatching(/model destination changed/)});
    expect(host.invoke.mock.calls.map(call=>call[0])).toEqual(['workspace_pick_output']);
  });

  it('does not report success on native cancellation, existing file, or a broken receipt', async () => {
    await chooseOutputFolder(sessionId);
    responses({granted:true,scope:'once'});
    host.invoke.mockResolvedValueOnce({created:false,bytes:0});
    await expect(create()).resolves.toMatchObject({success:false,errorCode:'permission_denied',output:null});
    host.invoke.mockRejectedValueOnce('A file already exists with that name.');
    await expect(create()).resolves.toMatchObject({success:false,output:null,error:'A file already exists with that name.'});
    host.invoke.mockResolvedValueOnce({created:true,bytes:1});
    await expect(create()).resolves.toMatchObject({success:false,output:null});
  });
});
