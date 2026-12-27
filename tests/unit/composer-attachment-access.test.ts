import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

// Vitest runs this suite in Node, not a browser. Zustand's persist middleware
// captures storage when the store is imported, so install a per-suite
// in-memory Web Storage adapter before any static dependency is evaluated.
vi.hoisted(() => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage', {
    getItem: (key:string) => values.get(key) ?? null,
    setItem: (key:string,value:string) => { values.set(key,value); },
    removeItem: (key:string) => { values.delete(key); },
  });
});
import { Agent } from '../../src/agent-core/agent';
import { encodeComposerBrief } from '../../src/agent-core/composerBrief';
import { useTaskQueueStore } from '../../src/store/useTaskQueueStore';
import { attachmentFiles, attachmentScopeCurrent, attachmentUnavailable, bindAttachmentFiles, mergeAttachmentSelection,
  ReadAttachmentTool, releaseAttachmentRun, revokeAttachmentFiles, revokeMatchingAttachments,
  revokeSessionAttachments, stageAttachmentFiles } from '../../src/tools/attachments';
import { globalRegistry } from '../../src/tools/registry';
import { type PermissionRequest, type PermissionResponse, permissionManager } from '../../src/agent-core/security/permissions';
import type { ToolContext } from '../../src/tools/types';

const sessionId = 'attachment-test-session';
const taskId = 'attachment-test-task';
const runId = 'attachment-test-run';
const model = 'ollama/qa (http://127.0.0.1:11434)';
const destination = {provider:'ollama',model:'qa',endpoint:'http://127.0.0.1:11434'};
function stage(files:File[]){
  expect(stageAttachmentFiles(sessionId,taskId,files)).toBe(true);
  expect(bindAttachmentFiles(sessionId,taskId,runId,files.length)).toBe(true);
}
const context = (overrides: Partial<ToolContext> = {}): ToolContext => ({
  sessionId, runId, attachmentTaskId: taskId, workspaceDestination: () => destination,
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

afterAll(() => { vi.unstubAllGlobals(); });

describe('selected text attachment capability', () => {
  it('does not read bytes until exact filename and model are approved; never remembers broad allow', async () => {
    const file = txt('note.txt');
    const bytes = vi.spyOn(file,'arrayBuffer');
    stage([file]);
    let seenReply!: (response: PermissionResponse) => void;
    const onPrompt = mockApproval((req,reply) => {
      expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).toContain('note.txt');
      expect(req.actionDescription).toContain(model);
      expect(req.actionDescription).toContain('The loopback Ollama service may forward requests.');
      expect(req.actionDescription).toContain('Manus does not independently verify where inference runs.');
      expect(req.actionDescription).not.toContain('pine lantern 7442');
      expect(bytes).not.toHaveBeenCalled();
      seenReply = reply;
    });
    const pending = read('note.txt');
    await vi.waitFor(() => expect(onPrompt).toHaveBeenCalledTimes(1));
    expect(bytes).not.toHaveBeenCalled();
    // The exact visible Allow once reply authorizes this read, but not another.
    seenReply({granted:true,scope:'once'});
    await expect(pending).resolves.toMatchObject({success:true,output:{name:'note.txt',text:'pine lantern 7442'}});
    expect(bytes).toHaveBeenCalledTimes(1);
    permissionManager.removeAllListeners('request');
    const denied = mockApproval({granted:false,scope:'once'});
    await expect(read('note.txt')).resolves.toMatchObject({success:false,errorCode:'permission_denied',output:null});
    expect(denied).toHaveBeenCalledTimes(1);
    expect(bytes).toHaveBeenCalledTimes(1);
  });

  it.each(['always','session'] as const)('malformed %s attachment reply never reads bytes',async scope=>{
    const file=txt('note.txt'),bytes=vi.spyOn(file,'arrayBuffer');stage([file]);
    const request=mockApproval({granted:true,scope});
    await expect(read('note.txt')).resolves.toMatchObject({success:false,errorCode:'permission_denied',output:null});
    expect(request).toHaveBeenCalledOnce();expect(bytes).not.toHaveBeenCalled();
  });

  it('rejects different sessions, tasks, paths, missing model, and extra arguments before consent', async () => {
    const file = txt('note.txt');
    const bytes = vi.spyOn(file,'arrayBuffer');
    stage([file]);
    const listener = mockApproval({granted:true,scope:'once'});
    for (const result of await Promise.all([
      read('note.txt',context({sessionId:'other-session'})),
      read('note.txt',context({attachmentTaskId:'other-task'})),
      read('note.txt',context({runId:'other-run'})), read('note.txt',context({runId:undefined})),
      read('../note.txt'), read('note.txt',context({workspaceDestination:undefined})),
      read('note.txt',context({workspaceDestination:()=>({...destination,provider:'openai',endpoint:'https://remote.invalid'})})),
      read('note.txt',context({workspaceDestination:()=>({...destination,endpoint:'http://127.0.0.1:11434/api/chat'})})),
      globalRegistry.execute('Attachments.readText',{name:'note.txt',path:'/tmp/data'},context()),
    ])) expect(result).toMatchObject({success:false,output:null});
    expect(listener).not.toHaveBeenCalled();
    expect(bytes).not.toHaveBeenCalled();
  });

  it('revoking or replacing a file before approval prevents any bytes being read', async () => {
    const file = txt('note.txt');
    const bytes = vi.spyOn(file,'arrayBuffer');
    stage([file,txt('keep.txt')]);
    let seenReply!: (response: PermissionResponse) => void;
    const listener = mockApproval((_request,reply) => { seenReply = reply; });
    const pending = read('note.txt');
    await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce());
    const replacement = txt('NOTE.TXT','replacement data');
    revokeMatchingAttachments(sessionId,[replacement]);
    expect(attachmentFiles(sessionId,taskId).map(f=>f.name)).toEqual(['keep.txt']);
    expect(attachmentScopeCurrent(context())).toBe(false);
    expect(await read('keep.txt')).toMatchObject({success:false,output:null});
    expect(listener).toHaveBeenCalledOnce();
    seenReply({granted:true,scope:'once'});
    await expect(pending).resolves.toMatchObject({success:false,output:null});
    expect(bytes).not.toHaveBeenCalled();
    revokeAttachmentFiles(sessionId,taskId);
    expect(attachmentFiles(sessionId,taskId)).toEqual([]);
  });

  it('binds exact count and run, blocks direct/unbound reads and old run release', async()=>{
    const file=txt('note.txt');
    const bytes=vi.spyOn(file,'arrayBuffer');
    expect(stageAttachmentFiles(sessionId,taskId,[file])).toBe(true);
    expect(stageAttachmentFiles(sessionId,taskId,[txt('other.txt')])).toBe(false);
    expect(attachmentScopeCurrent(context())).toBe(false);
    const prompt=mockApproval({granted:true,scope:'once'});
    await expect(read('note.txt')).resolves.toMatchObject({success:false});
    expect(bindAttachmentFiles(sessionId,taskId,'wrong-count',2)).toBe(false);
    expect(bindAttachmentFiles('other-session',taskId,runId,1)).toBe(false);
    expect(bindAttachmentFiles(sessionId,taskId,runId,1)).toBe(true);
    expect(bindAttachmentFiles(sessionId,taskId,'new-run',1)).toBe(false);
    releaseAttachmentRun(sessionId,taskId,'new-run');
    expect(attachmentScopeCurrent(context())).toBe(true);
    await expect(ReadAttachmentTool.execute({name:'note.txt'},context())).resolves.toMatchObject({success:false});
    expect(prompt).not.toHaveBeenCalled();
    expect(bytes).not.toHaveBeenCalled();
    releaseAttachmentRun(sessionId,taskId,runId);
    expect(attachmentScopeCurrent(context())).toBe(false);
  });

  it('does not read when the exact recipient changes during consent',async()=>{
    const file=txt('note.txt');stage([file]);
    const bytes=vi.spyOn(file,'arrayBuffer');
    let recipient=destination;
    mockApproval((_request,reply)=>{
      recipient={...destination,endpoint:'http://127.0.0.1:11435'};
      reply({granted:true,scope:'once'});
    });
    await expect(read('note.txt',context({workspaceDestination:()=>recipient}))).resolves.toMatchObject({success:false,output:null});
    expect(bytes).not.toHaveBeenCalled();
  });

  it('fails an explicit unbound read before any provider request or consent',async()=>{
    const chat=vi.fn(async function*(){yield {type:'text',text:'Final Answer: guessed text'};});
    const prompt=mockApproval({granted:true,scope:'once'});
    const agent=new Agent({chat},globalRegistry);
    await expect(agent.run('Use Attachments.readText to read note.txt.',context({attachmentTaskId:undefined}))).rejects.toThrow(attachmentUnavailable);
    expect(chat).not.toHaveBeenCalled();expect(prompt).not.toHaveBeenCalled();
  });

  it('uses only the approved live observation in an attachment task and clears its working memory',async()=>{
    stage([txt('note.txt')]);
    const messages:unknown[][]=[];
    const replies=['Action: Attachments.readText\nAction Input: {"name":"note.txt"}',
      'Final Answer: pine lantern 7442','Final Answer: ordinary follow-up'];
    const chat=vi.fn(async function*(incoming:unknown[]){
      messages.push(incoming);
      yield {type:'text',text:replies.shift()!};
    });
    const agent=new Agent({chat},globalRegistry);
    const prompt=mockApproval({granted:true,scope:'once'});
    await expect(agent.run('Use Attachments.readText to read note.txt.',context(),[{role:'user',content:'OLD-CONTEXT'}])).resolves.toBe('pine lantern 7442');
    expect(chat).toHaveBeenCalledTimes(2);expect(prompt).toHaveBeenCalledOnce();
    expect(JSON.stringify(messages[0])).not.toContain('pine lantern 7442');
    expect(JSON.stringify(messages[0])).not.toContain('OLD-CONTEXT');
    expect(JSON.stringify(messages[1])).toContain('pine lantern 7442');
    expect(agent.getMemory().length).toBe(0);
    releaseAttachmentRun(sessionId,taskId,runId);
    await agent.run('Ordinary follow-up.',context({attachmentTaskId:undefined,runId:'ordinary'}));
    expect(JSON.stringify(messages[2])).not.toContain('pine lantern 7442');
    expect(JSON.stringify(messages[2])).not.toContain('Attachments.readText');
  });

  it('stops after a successful read if the original selection is revoked before another provider request',async()=>{
    stage([txt('note.txt')]);
    const chat=vi.fn(async function*(){yield {type:'text',text:'Action: Attachments.readText\nAction Input: {"name":"note.txt"}'};});
    mockApproval({granted:true,scope:'once'});
    const agent=new Agent({chat},globalRegistry,null,event=>{
      if(event.type==='tool_result' && event.success)revokeAttachmentFiles(sessionId,taskId);
    });
    await expect(agent.run('Use Attachments.readText to read note.txt.',context())).rejects.toThrow(attachmentUnavailable);
    expect(chat).toHaveBeenCalledOnce();
    expect(agent.getMemory().length).toBe(0);
  });

  it('marks attachment-bound pending tasks expired on reload and prevents old pause/retry from requeueing',()=>{
    const store=useTaskQueueStore.getState();
    const payload=encodeComposerBrief({objective:'Read attached file',context:'fixture',attachmentCount:1});
    const id=store.enqueueTask({sessionId,title:'attachment task',payload,attachmentCount:1});
    expect(stageAttachmentFiles(sessionId,id,[txt('note.txt')])).toBe(true);
    const first=useTaskQueueStore.getState().tasks.find(t=>t.id===id)!;
    // Exercise the actual persistence middleware, not an unavailable Node
    // storage fallback. The serialized task describes the count, never bytes.
    const persisted=JSON.parse(localStorage.getItem('manus-task-queue-store')!);
    expect(persisted.state.tasks.find((t:{id:string})=>t.id===id)?.attachmentCount).toBe(1);
    expect(JSON.stringify(persisted)).not.toContain('pine lantern 7442');
    const merge=useTaskQueueStore.persist.getOptions().merge!;
    const saved=merge({tasks:[
      first,{...first,id:'paused',status:'paused'},
      {...first,id:'running',status:'running'},{...first,id:'completed',status:'completed'},
      {...first,id:'ordinary',status:'queued',payload:'ordinary',attachmentCount:undefined},
    ]},useTaskQueueStore.getState());
    expect(saved.tasks.filter(t=>t.status==='failed').map(t=>t.id)).toEqual([id,'paused','running']);
    expect(saved.tasks.filter(t=>t.status==='failed').every(t=>t.error===attachmentUnavailable)).toBe(true);
    expect(saved.tasks.find(t=>t.id==='ordinary')?.status).toBe('queued');
    expect(saved.tasks.find(t=>t.id==='completed')?.status).toBe('completed');
    store.pauseTask(id);store.resumeTask(id);
    expect(useTaskQueueStore.getState().tasks.find(t=>t.id===id)).toMatchObject({status:'failed',error:attachmentUnavailable});
    store.requeueTask(id);
    expect(useTaskQueueStore.getState().tasks.find(t=>t.id===id)?.status).toBe('failed');
    expect(attachmentFiles(sessionId,id)).toEqual([]);
    store.clearFinished({kind:'session',sessionId});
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
    stage([file]);
    mockApproval({granted:true,scope:'once'});
    await expect(read('fake.txt')).resolves.toMatchObject({success:false,
      output:null,error:'Only UTF-8 text attachments are supported.'});
  });

  it('discards in-flight byte results if an authorized read was revoked before decoding', async () => {
    const file = txt('note.txt');
    let release!: (value: ArrayBuffer) => void;
    const bytes = vi.spyOn(file,'arrayBuffer').mockImplementationOnce(() => new Promise(resolve => {release=resolve;}));
    stage([file]);
    mockApproval({granted:true,scope:'once'});
    const pending = read('note.txt');
    await vi.waitFor(() => expect(bytes).toHaveBeenCalledOnce());
    revokeAttachmentFiles(sessionId,taskId,'note.txt');
    release(new Uint8Array([0x61]).buffer);
    await expect(pending).resolves.toMatchObject({success:false,output:null});
  });
});
