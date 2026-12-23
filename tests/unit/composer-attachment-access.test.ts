import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachmentFiles, mergeAttachmentSelection, revokeAttachmentFiles, revokeMatchingAttachments,
  revokeSessionAttachments, stageAttachmentFiles } from '../../src/tools/attachments';
import { globalRegistry } from '../../src/tools/registry';
import { type PermissionRequest, type PermissionResponse, permissionManager } from '../../src/agent-core/security/permissions';
import type { ToolContext } from '../../src/tools/types';

const sessionId = 'attachment-test-session';
const taskId = 'attachment-test-task';
const model = 'ollama/qa (http://127.0.0.1:11434)';
const context = (overrides: Partial<ToolContext> = {}): ToolContext => ({
  sessionId, attachmentTaskId: taskId, attachmentDestination: () => model,
  workingDirectory: '', signal: new AbortController().signal, onProgress: () => {}, ...overrides,
});
const txt = (name: string, body = 'pine lantern 7442') => new File([body], name, {type:'text/plain'});
const read = (name: string, ctx = context()) => globalRegistry.execute('Attachments.readText', {name}, ctx);
function mockApproval(answer: PermissionResponse | ((request: PermissionRequest, reply: (response: PermissionResponse) => void) => void)) {
  const listener = vi.fn((request: PermissionRequest, reply: (response: PermissionResponse) => void) => {
    if (typeof answer === 'function') answer(request,reply); else reply(answer);
  });
  permissionManager.on('request',listener);
  return listener;
}
afterEach(() => {
  permissionManager.removeAllListeners('request');
  revokeSessionAttachments(sessionId);
  revokeSessionAttachments('other-session');
  vi.restoreAllMocks();
});

describe('selected text attachment capability', () => {
  it('does not read bytes until exact filename and model are approved; never remembers broad allow', async () => {
    const file = txt('note.txt');
    const bytes = vi.spyOn(file,'arrayBuffer');
    stageAttachmentFiles(sessionId,taskId,[file]);
    let seenReply!: (response: PermissionResponse) => void;
    const onPrompt = mockApproval((req,reply) => {
      expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).toContain('note.txt');
      expect(req.actionDescription).toContain(model);
      expect(bytes).not.toHaveBeenCalled();
      seenReply = reply;
    });
    const pending = read('note.txt');
    await vi.waitFor(() => expect(onPrompt).toHaveBeenCalledTimes(1));
    expect(bytes).not.toHaveBeenCalled();
    // Even a legacy broad response only permits this exact read.
    seenReply({granted:true,scope:'always'});
    await expect(pending).resolves.toMatchObject({success:true,output:{name:'note.txt',text:'pine lantern 7442'}});
    expect(bytes).toHaveBeenCalledTimes(1);
    permissionManager.removeAllListeners('request');
    const denied = mockApproval({granted:false,scope:'once'});
    await expect(read('note.txt')).resolves.toMatchObject({success:false,errorCode:'permission_denied',output:null});
    expect(denied).toHaveBeenCalledTimes(1);
    expect(bytes).toHaveBeenCalledTimes(1);
  });

  it('rejects different sessions, tasks, paths, missing model, and extra arguments before consent', async () => {
    const file = txt('note.txt');
    const bytes = vi.spyOn(file,'arrayBuffer');
    stageAttachmentFiles(sessionId,taskId,[file]);
    const listener = mockApproval({granted:true,scope:'once'});
    for (const result of await Promise.all([
      read('note.txt',context({sessionId:'other-session'})),
      read('note.txt',context({attachmentTaskId:'other-task'})),
      read('../note.txt'), read('note.txt',context({attachmentDestination:undefined})),
      globalRegistry.execute('Attachments.readText',{name:'note.txt',path:'/tmp/data'},context()),
    ])) expect(result).toMatchObject({success:false,output:null});
    expect(listener).not.toHaveBeenCalled();
    expect(bytes).not.toHaveBeenCalled();
  });

  it('revoking or replacing a file before approval prevents any bytes being read', async () => {
    const file = txt('note.txt');
    const bytes = vi.spyOn(file,'arrayBuffer');
    stageAttachmentFiles(sessionId,taskId,[file,txt('keep.txt')]);
    let seenReply!: (response: PermissionResponse) => void;
    const listener = mockApproval((_request,reply) => { seenReply = reply; });
    const pending = read('note.txt');
    await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce());
    const replacement = txt('NOTE.TXT','replacement data');
    revokeMatchingAttachments(sessionId,[replacement]);
    expect(attachmentFiles(sessionId,taskId).map(f=>f.name)).toEqual(['keep.txt']);
    seenReply({granted:true,scope:'once'});
    await expect(pending).resolves.toMatchObject({success:false,output:null});
    expect(bytes).not.toHaveBeenCalled();
    revokeAttachmentFiles(sessionId,taskId);
    expect(attachmentFiles(sessionId,taskId)).toEqual([]);
  });

  it('checks aliases, non-text and oversized selections without opening them', () => {
    const one = txt('note.txt');
    const replacement = txt('NOTE.TXT','replacement');
    const result = mergeAttachmentSelection([one],[replacement,txt('.private.txt'),txt('id_rsa.txt'),
      txt('credentials.json'),txt('image.png'),txt('bad\nname.txt'),txt('big.txt','a'.repeat(4097))]);
    expect(result).toEqual({files:[replacement],refused:6});
  });

  it('does not forward binary bytes disguised as an allowed name', async () => {
    const file = new File([new Uint8Array([0xff,0x00])],'fake.txt');
    stageAttachmentFiles(sessionId,taskId,[file]);
    mockApproval({granted:true,scope:'once'});
    await expect(read('fake.txt')).resolves.toMatchObject({success:false,
      output:null,error:'Only UTF-8 text attachments are supported.'});
  });

  it('discards in-flight byte results if an authorized read was revoked before decoding', async () => {
    const file = txt('note.txt');
    let release!: (value: ArrayBuffer) => void;
    const bytes = vi.spyOn(file,'arrayBuffer').mockImplementationOnce(() => new Promise(resolve => {release=resolve;}));
    stageAttachmentFiles(sessionId,taskId,[file]);
    mockApproval({granted:true,scope:'once'});
    const pending = read('note.txt');
    await vi.waitFor(() => expect(bytes).toHaveBeenCalledOnce());
    revokeAttachmentFiles(sessionId,taskId,'note.txt');
    release(new Uint8Array([0x61]).buffer);
    await expect(pending).resolves.toMatchObject({success:false,output:null});
  });
});
