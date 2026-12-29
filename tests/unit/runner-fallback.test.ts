import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelProvider } from '../../src/agent-core/os';
import type { AgentEvent } from '../../src/agent-core/types';
import { completedTokenUsage } from '../../src/agent-core/os/providerUsage';
import { useAgentRunner } from '../../src/hooks/useAgentRunner';
import { agentIPC } from '../../src/lib/tauri';
import { encodeQueuedRun } from '../../src/agent-core/sessionHistory';
import { encodeComposerBrief } from '../../src/agent-core/composerBrief';
import { useTaskQueueStore } from '../../src/store/useTaskQueueStore';
import { useWorkspaceIndexStore } from '../../src/store/useWorkspaceIndexStore';
import { memoryNoteUnavailable, stageMemoryNote, revokeTaskMemoryNote } from '../../src/tools/memoryNotes';
import { attachmentUnavailable, revokeSessionAttachments, revokeAttachmentFiles, stageAttachmentFiles, bindAttachmentFiles, ReadAttachmentTool } from '../../src/tools/attachments';
import { Agent } from '../../src/agent-core/agent';
import { selectWorkspace, revokeWorkspace, workspaceObservationUnavailable, workspaceTools } from '../../src/tools/workspace';

const mock = vi.hoisted(() => ({
  listeners: new Map<string, (evt: { payload: any }) => any>(),
  cleanup: undefined as undefined | (() => void),
  events: [] as (AgentEvent & { runId: string })[],
  isRunning: vi.fn(),
  provider: vi.fn(),
  getKey: vi.fn(),
  registry: { getAll: (): Array<{name:string;schema:Record<string,unknown>}> => [{name: 'test_counter', schema: {type:'object',properties:{}}}], execute: vi.fn() },
}));
// Exercise the actual 'agent:start' listener, Agent, parser and working memory.
// Replace the React lifecycle, tool execution and all IO with deterministic fakes.
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => () => void) => { mock.cleanup = effect(); },
}));
vi.mock('../../src/lib/tauri', () => ({
  listen: async (key: string, handler: any) => {
    mock.listeners.set(key, handler);
    return () => { if (mock.listeners.get(key) === handler) mock.listeners.delete(key); };
  },
  agentIPC: {
    emitEvent: async (runId: string, event: AgentEvent) => { mock.events.push({ ...event, runId }); },
    abort: vi.fn(), isRunning: mock.isRunning,
  },
}));
vi.mock('../../src/store/useSettingsStore', () => ({ getApiKey: mock.getKey }));
vi.mock('../../src/tools/registry', () => ({ globalRegistry: mock.registry }));
vi.mock('../../src/agent-core/os', () => ({ ProviderFactory: { create: mock.provider } }));
vi.mock('../../src/agent-core/prompts/system', () => ({ buildSystemPrompt: () => 'test' }));
vi.mock('../../src/agent-core/AgentConfigService', () => ({ agentConfigService: { getConfig: () => ({maxIterations: 3}) } }));
vi.mock('../../src/sandbox/SandboxConfigService', () => ({ sandboxConfigService: { getWorkingDirectory: () => '/test' } }));
vi.mock('../../src/providers/ProviderRegistry', () => ({
  providerRegistry: { getDefaultModelConfig: () => ({provider: 'openai', model: 'test'}), getProvider: () => ({defaultModel: 'test'}) },
}));

function start(runId = 'test-run', sessionId = 'test') {
  return mock.listeners.get('agent:start')!({payload: {text: 'hello', sessionId, runId}});
}
function settings(fallbackProviderIds?: string[]) {
  vi.stubGlobal('localStorage', {getItem: () => JSON.stringify({state: {
    modelConfig: {provider: 'openai', model: 'test'}, fallbackProviderIds,
  }})});
}
const answer: ModelProvider = { async *chat() { yield {type: 'text', text: 'Final Answer: done'}; } };
const failing: ModelProvider = { async *chat() { throw new Error('sensitive SDK detail'); } };
const terminals = () => mock.events.filter(e => e.type === 'error' || e.type === 'final_answer');

describe('agent:start provider selection', () => {
  beforeEach(() => {
    mock.events.length = 0;
    mock.listeners.clear();
    vi.resetAllMocks();
    mock.getKey.mockResolvedValue('fake');
    mock.isRunning.mockResolvedValue(true);
    settings(['google']);
    useAgentRunner();
  });
  afterEach(() => { mock.cleanup?.(); vi.unstubAllGlobals(); });

  it('retries a failed first stream without emitting a terminal error', async () => {
    mock.provider.mockReturnValueOnce(failing).mockReturnValueOnce(answer);
    await start();
    expect(mock.provider.mock.calls.map(([c]) => c.provider)).toEqual(['openai', 'google']);
    expect(terminals()).toMatchObject([{type: 'final_answer', content: 'done'}]);
    expect(JSON.stringify(mock.events)).not.toContain('sensitive SDK detail');
  });
  it('publishes scoped completed provider counts once before the final answer, never failed candidate metadata', async () => {
    mock.provider.mockReturnValueOnce({async *chat(){yield {type:'usage',usage:completedTokenUsage(900,900)};}})
      .mockReturnValueOnce({async *chat(){yield {type:'text',text:'Final Answer: done'};yield {type:'usage',usage:completedTokenUsage(13,7)};}});
    await start();
    expect(mock.provider.mock.calls.map(([config])=>config.provider)).toEqual(['openai','google']);
    expect(mock.events.filter(e=>e.type==='token_usage')).toMatchObject([{runId:'test-run',prompt:13,completion:7,total:20,usageSource:'provider-reported',usageAttempt:2,usageSequence:1}]);
    expect(mock.events.find(e=>e.type==='orchestrator_event'&&e.eventType==='sub_agent_failed')).toMatchObject({data:{attempt:1,totalCandidates:2}});
    expect(mock.events.findIndex(e=>e.type==='token_usage')).toBeLessThan(mock.events.findIndex(e=>e.type==='final_answer'));
    expect(terminals()).toMatchObject([{type:'final_answer',content:'done'}]);
  });
  it('counts both actual completed provider streams in a tool round without replay',async()=>{
    const chat=vi.fn().mockImplementationOnce(async function*(){
      yield {type:'text',text:'Action: test_counter\nAction Input: {}'};
      yield {type:'usage',usage:completedTokenUsage(11,3)};
    }).mockImplementationOnce(async function*(){
      yield {type:'text',text:'Final Answer: counted'};
      yield {type:'usage',usage:completedTokenUsage(21,5)};
    });
    mock.provider.mockReturnValue({chat});
    mock.registry.execute.mockResolvedValue({success:true,output:'counted',duration_ms:1});
    await start();
    expect(mock.registry.execute).toHaveBeenCalledOnce();expect(chat).toHaveBeenCalledTimes(2);
    expect(mock.events.filter(e=>e.type==='token_usage')).toMatchObject([
      {prompt:11,completion:3,total:14,usageAttempt:1,usageSequence:1},{prompt:21,completion:5,total:26,usageAttempt:1,usageSequence:2},
    ]);
    expect(mock.provider).toHaveBeenCalledOnce();
    expect(terminals()).toMatchObject([{type:'final_answer',content:'counted'}]);
  });
  it('counts the primary, two bounded reviewers and synthesis on their same selected provider without exposing their messages',async()=>{
    const replies=['Final Answer: base','review note one','review note two','combined'];
    let count=0;
    mock.provider.mockReturnValue({async *chat(){
      const index=count++;
      yield {type:'text',text:replies[index]};
      yield {type:'usage',usage:{...completedTokenUsage(10+index,5)!,raw:'private raw metadata fixture'}};
    }});
    await mock.listeners.get('agent:start')!({payload:{text:'/panel Draft a comparison.',sessionId:'test',runId:'test-run'}});
    const observed=mock.events.filter(e=>e.type==='token_usage');
    expect(observed).toMatchObject([0,1,2,3].map(index=>({prompt:10+index,completion:5,total:15+index,usageSequence:index+1,usageAttempt:1,usageSource:'provider-reported'})));
    expect(JSON.stringify(observed)).not.toContain('private raw metadata fixture');
    expect(mock.provider).toHaveBeenCalledOnce();expect(mock.registry.execute).not.toHaveBeenCalled();expect(count).toBe(4);
    expect(terminals()).toMatchObject([{type:'final_answer',content:'combined'}]);
  });
  it('cancellation before stream exhaustion does not emit a late usage or terminal event',async()=>{
    mock.provider.mockReturnValue({async *chat(){
      yield {type:'text',text:'Final Answer: done'};
      yield {type:'usage',usage:completedTokenUsage(13,7)};
      mock.listeners.get('agent:event')!({payload:{type:'error',message:'Agent was aborted by user.',runId:'test-run',sessionId:'test'}});
    }});
    await start();
    expect(mock.events.filter(e=>e.type==='token_usage')).toEqual([]);
    expect(terminals()).toEqual([]);expect(mock.provider).toHaveBeenCalledOnce();
  });
  it('uses the selected provider’s official endpoint, not a stale primary URL', async () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ state: {
      modelConfig: { provider: 'openai', model: 'test', baseUrl: 'https://old.invalid' },
      providerAccessPoints: { openai: 'https://api.openai.com/v1' },
      fallbackProviderIds: [],
    } }) });
    mock.provider.mockReturnValue(answer);
    await start();
    expect(mock.provider).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      provider: 'openai', baseUrl: 'https://api.openai.com/v1',
    }));
  });

  it('blocks a previously saved custom cloud endpoint before reading any key or sending a prompt', async () => {
    vi.stubGlobal('localStorage', {getItem:()=>JSON.stringify({state:{modelConfig:{provider:'openai',model:'test'},
      providerAccessPoints:{openai:'https://proxy.example.invalid/v1'},fallbackProviderIds:[]}})});
    await start();
    expect(mock.getKey).not.toHaveBeenCalled();
    expect(mock.provider).not.toHaveBeenCalled();
    expect(terminals()).toMatchObject([{type:'error',message:expect.stringContaining('official provider')}]);
  });
  it('requires an explicit provider-scoped address for a legacy unbound override', async () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ state: {
      modelConfig: { provider: 'google', model: 'test', baseUrl: 'https://unbound.invalid' },
      providerAccessPoints: { openai: 'https://unbound.invalid' },
      fallbackProviderIds: [],
    } }) });
    await start();
    expect(mock.provider).not.toHaveBeenCalled();
    expect(mock.getKey).not.toHaveBeenCalled();
    expect(terminals()).toMatchObject([{ type: 'error', message: expect.stringContaining('Confirm the access point') }]);
  });
  it('reports a single terminal event if all candidates fail or return an empty stream', async () => {
    mock.provider.mockReturnValueOnce({async *chat() {}}).mockReturnValue(failing);
    await start();
    expect(terminals()).toMatchObject([{type: 'error', message: expect.stringContaining('No configured provider')}]);
  });
  it('does not replay an already-dispatched tool after provider loss', async () => {
    const chat = vi.fn().mockImplementationOnce(async function* () {
      yield {type: 'text', text: 'Action: test_counter\nAction Input: {}'};
    }).mockImplementationOnce(failing.chat);
    mock.registry.execute.mockResolvedValue({success: true, output: 'counted', duration_ms: 1});
    mock.provider.mockReturnValueOnce({chat}).mockReturnValueOnce(answer);
    await start();
    expect(mock.registry.execute).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledTimes(2);
    expect(mock.provider).toHaveBeenCalledTimes(1);
    expect(terminals()).toMatchObject([{type: 'error', message: expect.stringContaining('not restarted')}]);
  });
  it('does not combine a partial first response with another provider', async () => {
    mock.provider.mockReturnValueOnce({async *chat() {
      yield {type: 'text', text: 'partial'};
      throw new Error('socket closed');
    }}).mockReturnValueOnce(answer);
    await start();
    expect(mock.provider).toHaveBeenCalledTimes(1);
    expect(terminals()).toMatchObject([{type: 'error', message: expect.stringContaining('not restarted')}]);
  });
  it('does not activate a fallback that was not configured', async () => {
    settings(undefined);
    mock.provider.mockReturnValue(failing);
    await start();
    expect(mock.provider.mock.calls.map(([c]) => c.provider)).toEqual(['openai']);
  });
  it('does not reinterpret an invalid fallback name as a new provider', async () => {
    settings(['invalid', 'invalid']);
    mock.provider.mockReturnValue(failing);
    await start();
    expect(mock.provider.mock.calls.map(([c]) => c.provider)).toEqual(['openai']);
  });
  it('a native cancellation does not start the next provider or emit a stale terminal event', async () => {
    mock.provider.mockReturnValueOnce({async *chat() {
      mock.listeners.get('agent:event')!({payload: {type: 'error', message: 'Agent was aborted by user.', sessionId: 'test', runId: 'test-run'}});
      throw new Error('stopped');
    }});
    await start();
    expect(mock.provider).toHaveBeenCalledTimes(1);
    expect(terminals()).toEqual([]);
  });
  it('ignores a stale start which was stopped before the local listener could act', async () => {
    mock.isRunning.mockResolvedValue(false);
    await start('stale', 'closed');
    expect(mock.getKey).not.toHaveBeenCalled();
    expect(mock.provider).not.toHaveBeenCalled();
    expect(mock.events).toEqual([]);
  });
  it('ignores aborts addressed to a previous run or a different session', async () => {
    let began!: () => void;
    let release!: () => void;
    let actualSignal: AbortSignal | undefined;
    const started = new Promise<void>(resolve => { began = resolve; });
    mock.provider.mockReturnValueOnce({async *chat(_messages: unknown, options: { signal: AbortSignal }) {
      actualSignal = options.signal;
      began();
      await new Promise<void>(resolve => { release = resolve; });
      yield { type: 'text', text: 'Final Answer: correct session' };
    }});
    const running = start('fresh-run', 'fresh-session');
    await started;
    for (const scope of [
      { runId: 'old-run', sessionId: 'fresh-session' },
      { runId: 'fresh-run', sessionId: 'other-session' },
    ]) {
      mock.listeners.get('agent:event')!({payload: {
        type: 'error', message: 'Agent was aborted by user.', ...scope,
      }});
    }
    expect(actualSignal?.aborted).toBe(false);
    release();
    await running;
    expect(terminals()).toMatchObject([{
      type: 'final_answer', content: 'correct session', runId: 'fresh-run',
    }]);
  });
  it('passes the run abort signal to the in-flight request', async () => {
    let abortSignal: AbortSignal | undefined;
    let began!: () => void;
    const started = new Promise<void>(resolve => { began = resolve; });
    mock.provider.mockReturnValueOnce({async *chat(_messages: unknown, options: { signal: AbortSignal }) {
      abortSignal = options.signal;
      began();
      await new Promise<void>(resolve => options.signal.addEventListener('abort', () => resolve(), {once: true}));
    }});
    const run = start();
    await started;
    mock.listeners.get('agent:event')!({payload: {type: 'error', message: 'Agent was aborted by user.', sessionId: 'test', runId: 'test-run'}});
    await run;
    expect(abortSignal?.aborted).toBe(true);
    expect(mock.provider).toHaveBeenCalledTimes(1);
  });
  it('rejects mixed directives, then runs only the repaired action and uses its observation', async () => {
    const mixed = 'Thought: count\nAction: test_counter\nAction Input: {}\n' +
      'Action: other_counter\nAction Input: {}\nFinal Answer: made-up count';
    const chat = vi.fn().mockImplementationOnce(async function* () {
      yield {type: 'text', text: mixed};
    }).mockImplementationOnce(async function* () {
      expect(mock.registry.execute).not.toHaveBeenCalled();
      yield {type: 'text', text: 'Action: test_counter\nAction Input: {}'};
    }).mockImplementationOnce(async function* () {
      yield {type: 'text', text: 'Final Answer: Verified 7 words.'};
    });
    mock.registry.execute.mockResolvedValue({success: true, output: 7, duration_ms: 1});
    mock.provider.mockReturnValue({chat});
    await start();
    expect(chat).toHaveBeenCalledTimes(3);
    const repair = chat.mock.calls[1][0].at(-1).content;
    expect(repair).toContain('Protocol correction:');
    expect(repair).toContain('No attempted tool call from that response ran.');
    expect(chat.mock.calls[2][0].at(-1)).toEqual({role: 'user', content: 'Observation: 7'});
    expect(mock.registry.execute).toHaveBeenCalledExactlyOnceWith('test_counter', {}, expect.anything());
    expect(terminals()).toMatchObject([{type: 'final_answer', content: 'Verified 7 words.'}]);
    expect(JSON.stringify(mock.events)).not.toContain('made-up count');
    expect(JSON.stringify(chat.mock.calls)).not.toContain('made-up count');
  });

  it('bounds retries and does not accept a bare final answer instead of a repaired action', async () => {
    const chat = vi.fn().mockImplementationOnce(async function* () {
      yield {type: 'text', text: 'Action: test_counter\nAction Input: {broken'};
    }).mockImplementation(async function* () {
      yield {type: 'text', text: 'Final Answer: I counted 100.'};
    });
    mock.provider.mockReturnValue({chat});
    await start();
    expect(chat).toHaveBeenCalledTimes(3);
    expect(mock.registry.execute).not.toHaveBeenCalled();
    expect(terminals()).toMatchObject([{type: 'error', message: expect.stringContaining('could not produce a valid step')}]);
    expect(JSON.stringify(mock.events)).not.toContain('I counted 100.');
  });

  it.each(['attachment','note'] as const)('does not POST a %s task revoked during awaited provider status IPC', async (selection) => {
    const sessionId='dispatch-session', taskId='dispatch-task', runId='dispatch-run';
    const file=new File(['private-test-only-canary'],'private-fixture.txt',{type:'text/plain'});
    const bytes=vi.spyOn(file,'arrayBuffer');
    const isNote=selection==='note';
    const payload=encodeComposerBrief(isNote
      ? {objective:'Use Memory.readNote on the selected note.',context:'One selected note'}
      : {objective:'Use Attachments.readText to read private-fixture.txt.',
        context:'Attached references: private-fixture.txt',attachmentCount:1});
    vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify({state:{modelConfig:{provider:'ollama',model:'fixture'},
      providerAccessPoints:{ollama:'http://localhost:11434'},fallbackProviderIds:['openai']}}),
      setItem:()=>{}});
    const fetchFixture=vi.fn(async (url:string)=>{
      if(url==='http://localhost:11434/api/tags')
        return new Response(JSON.stringify({models:[{name:'fixture'}]}),{status:200});
      throw Error('Unexpected request');
    });
    vi.stubGlobal('fetch',fetchFixture);
    const {OllamaProvider}=await vi.importActual<typeof import('../../src/agent-core/os')>('../../src/agent-core/os');
    mock.provider.mockImplementation(config=>new OllamaProvider(config));
    useTaskQueueStore.setState({tasks:[{id:taskId, sessionId,title:'test',payload,status:'running',
      createdAt:0,updatedAt:0,attachmentCount:isNote?undefined:1,requiresLocalNote:isNote?true:undefined,attempts:1}]});
    if(isNote) {
      const id=useWorkspaceIndexStore.getState().saveMemoryNote('Private dispatch note','private-test-only-canary');
      const note=useWorkspaceIndexStore.getState().documents.find(item=>item.id===id)!;
      expect(stageMemoryNote(sessionId,taskId,note)).toBe(true);
    }else expect(stageAttachmentFiles(sessionId,taskId,[file])).toBe(true);
    let parked!:()=>void;
    let release!:()=>void;
    const atStatus=new Promise<void>(r=>{parked=r;});
    const resume=new Promise<void>(r=>{release=r;});
    const original=agentIPC.emitEvent;
    const emit=vi.spyOn(agentIPC,'emitEvent').mockImplementation(async (run,event)=>{
      if(event.type==='orchestrator_event'&&event.eventType==='task_delegated') {
        parked();
        await resume;
      }
      await original(run,event);
    });
    try {
      const pending=mock.listeners.get('agent:start')!({payload:{text:encodeQueuedRun(taskId,payload),sessionId,runId}});
      await atStatus;
      expect(fetchFixture.mock.calls.map(([url])=>url)).toEqual(['http://localhost:11434/api/tags']);
      if(isNote)revokeTaskMemoryNote(sessionId,taskId);
      else revokeAttachmentFiles(sessionId,taskId,'private-fixture.txt');
      release();
      await pending;
      expect(fetchFixture.mock.calls.map(([url])=>url)).toEqual(['http://localhost:11434/api/tags']);
      expect(bytes).not.toHaveBeenCalled();
      expect(mock.registry.execute).not.toHaveBeenCalled();
      expect(mock.getKey).not.toHaveBeenCalled();
      expect(terminals()).toMatchObject([{type:'error',message:isNote?memoryNoteUnavailable:attachmentUnavailable,runId}]);
      expect(JSON.stringify(mock.events)).not.toContain('private-test-only-canary');
    } finally {
      release();
      emit.mockRestore();
      revokeSessionAttachments(sessionId);
      revokeTaskMemoryNote(sessionId,taskId);
      useWorkspaceIndexStore.setState({documents:[]});
      useTaskQueueStore.setState({tasks:[]});
    }
  });

  it('suppresses the queued final if a workspace grant is revoked before deferred IPC publication',async()=>{
    const marker='SYNTHETIC_DEFERRED_WORKSPACE_4981', endpoint='http://localhost:11434';
    const file=new File([marker],'note.txt',{type:'text/plain'});
    Object.defineProperty(file,'webkitRelativePath',{value:'fixture/note.txt'});
    selectWorkspace('test',[file]);
    vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify({state:{modelConfig:{provider:'ollama',model:'fixture'},
      providerAccessPoints:{ollama:endpoint},fallbackProviderIds:['openai']}}),setItem:()=>{}});
    const posted:unknown[]=[];
    const transport=vi.fn(async(url:string,init?:RequestInit)=>{
      if(url===endpoint+'/api/tags')return new Response(JSON.stringify({models:[{name:'fixture'}]}),{status:200});
      if(url!==endpoint+'/api/chat')throw Error('Unexpected transport request');
      posted.push(JSON.parse(init?.body as string).messages);
      const text=posted.length===1
        ? 'Action: Workspace.readText\nAction Input: {"path":"note.txt"}'
        : 'Final Answer: '+marker;
      return new Response(JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true})+'\n',{status:200});
    });
    vi.stubGlobal('fetch',transport);
    const {OllamaProvider}=await vi.importActual<typeof import('../../src/agent-core/os')>('../../src/agent-core/os');
    mock.provider.mockImplementation(config=>new OllamaProvider(config));
    // As elsewhere in this hook suite, only registry execution is a fixture.
    // The independent workspace-observation-scope suite reads real synthetic
    // File objects through the actual registry and permission manager.
    const registry=vi.spyOn(mock.registry,'getAll').mockReturnValue([workspaceTools.find(t=>t.name==='Workspace.readText')!]);
    mock.registry.execute.mockResolvedValue({success:true,output:{path:'note.txt',text:marker,nextOffset:null},duration_ms:1});
    let parked=false,finished=false,release!:()=>void;
    const resume=new Promise<void>(r=>{release=r;});
    const originalEmit=agentIPC.emitEvent;
    const emit=vi.spyOn(agentIPC,'emitEvent').mockImplementation(async(run,event)=>{
      if(event.type==='tool_result'&&event.success){parked=true;await resume;}
      await originalEmit(run,event);
    });
    const originalRun=Agent.prototype.run;
    const run=vi.spyOn(Agent.prototype,'run').mockImplementation(async function(this:Agent,...args:Parameters<Agent['run']>){
      try { return await originalRun.apply(this,args); } finally {finished=true;}
    });
    let pending:Promise<unknown>|undefined;
    try {
      pending=start();
      // The real Agent finished after the second mocked HTTP response, but
      // the final IPC event is queued behind a still-pending activity event.
      await vi.waitFor(()=>expect(parked&&finished).toBe(true));
      expect(posted).toHaveLength(2);
      expect(JSON.stringify(posted[0])).not.toContain(marker);
      expect(JSON.stringify(posted[1])).toContain(marker);
      expect(terminals()).toEqual([]);
      revokeWorkspace('test');
      release();
      await pending;
      expect(mock.registry.execute).toHaveBeenCalledTimes(1);
      expect(mock.provider).toHaveBeenCalledTimes(1);
      expect(mock.getKey).not.toHaveBeenCalled();
      expect(terminals()).toMatchObject([{type:'error',message:workspaceObservationUnavailable,runId:'test-run'}]);
      expect(JSON.stringify(mock.events)).not.toContain(marker);
    } finally {
      release();
      await pending?.catch(()=>{});
      emit.mockRestore();run.mockRestore();registry.mockRestore();
      revokeWorkspace('test');
    }
  });

  it('suppresses a grounded HTML final after same-task same-name File replacement during deferred IPC publication',async()=>{
    const marker='SYNTHETIC_DEFERRED_HTML_736198',endpoint='http://localhost:11434',sessionId='test',runId='test-run',taskId='html-task',name='fixture.html';
    const objective='Use Attachments.readText on the selected file '+name+'. Reply with only the exact extracted plain text.';
    const payload=encodeComposerBrief({objective,context:'Attached references:\n- '+name+' (1 KB)',attachmentCount:1});
    const original=new File(['<p>'+marker+'</p>'],name,{type:'text/html'});
    expect(stageAttachmentFiles(sessionId,taskId,[original])).toBe(true);
    useTaskQueueStore.setState({tasks:[{id:taskId,sessionId,title:'Selected file task',payload,status:'running',
      attachmentCount:1,attempts:1,createdAt:0,updatedAt:0}]});
    vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify({state:{modelConfig:{provider:'ollama',model:'fixture'},
      providerAccessPoints:{ollama:endpoint},fallbackProviderIds:['openai']}}),setItem:()=>{}});
    const posted:Array<{messages:unknown[];format?:unknown}>=[],transport=vi.fn(async(url:string,init?:RequestInit)=>{
      if(url===endpoint+'/api/tags')return new Response(JSON.stringify({models:[{name:'fixture'}]}),{status:200});
      if(url!==endpoint+'/api/chat')throw Error('Unexpected transport request');
      posted.push(JSON.parse(init?.body as string));
      const text=posted.length===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name}):JSON.stringify(marker);
      return new Response(JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true})+'\n',{status:200});
    });
    vi.stubGlobal('fetch',transport);
    const {OllamaProvider}=await vi.importActual<typeof import('../../src/agent-core/os')>('../../src/agent-core/os');
    mock.provider.mockImplementation(config=>new OllamaProvider(config));
    // Registry result fixture only; real dual-consent File/registry evidence
    // is covered by html-verbatim-report.test.ts. This tests the actual
    // deferred bridge guard against replacement after the Agent has finished.
    const registry=vi.spyOn(mock.registry,'getAll').mockReturnValue([ReadAttachmentTool]);
    mock.registry.execute.mockResolvedValue({success:true,output:{name,text:marker},duration_ms:1});
    let parked=false,finished=false,release!:()=>void;
    const resume=new Promise<void>(r=>{release=r;});
    const originalEmit=agentIPC.emitEvent,emit=vi.spyOn(agentIPC,'emitEvent').mockImplementation(async(run,event)=>{
      if(event.type==='tool_result'&&event.success){parked=true;await resume;}
      await originalEmit(run,event);
    });
    const originalRun=Agent.prototype.run,run=vi.spyOn(Agent.prototype,'run').mockImplementation(async function(this:Agent,...args:Parameters<Agent['run']>){
      try{return await originalRun.apply(this,args);}finally{finished=true;}
    });
    let pending:Promise<unknown>|undefined;
    try{
      pending=mock.listeners.get('agent:start')!({payload:{text:encodeQueuedRun(taskId,payload),sessionId,runId}});
      await vi.waitFor(()=>expect(parked&&finished).toBe(true));
      expect(posted).toHaveLength(2);expect(posted[1].format).toEqual({type:'string'});
      expect(terminals()).toEqual([]);
      revokeSessionAttachments(sessionId);
      const replacement=new File(['<p>Unapproved replacement</p>'],name,{type:'text/html'}),bytes=vi.spyOn(replacement,'arrayBuffer');
      expect(stageAttachmentFiles(sessionId,taskId,[replacement])).toBe(true);
      expect(bindAttachmentFiles(sessionId,taskId,runId,1)).toBe(true);
      release();await pending;
      expect(mock.registry.execute).toHaveBeenCalledTimes(1);
      expect(mock.provider).toHaveBeenCalledTimes(1);expect(bytes).not.toHaveBeenCalled();
      expect(terminals()).toMatchObject([{type:'error',message:attachmentUnavailable,runId}]);
      expect(JSON.stringify(mock.events)).not.toContain(marker);
    }finally{
      release();await pending?.catch(()=>{});emit.mockRestore();run.mockRestore();registry.mockRestore();
      revokeSessionAttachments(sessionId);useTaskQueueStore.setState({tasks:[]});
    }
  });


  it.each([
    {label:'dropped flag',record:true as true|undefined,envelope:undefined},
    {label:'forged flag',record:undefined,envelope:true as const},
    {label:'malformed saved flag',record:false as unknown as true,envelope:undefined},
  ])('rejects a $label before any provider availability, credential or tool access',async({record,envelope})=>{
    const taskId='history-mismatch',sessionId='history-owner',payload=encodeComposerBrief({objective:'Synthetic history mismatch objective',context:'Fixture'});
    const transport=vi.fn();
    vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify({state:{modelConfig:{provider:'ollama',model:'fixture'},
      providerAccessPoints:{ollama:'http://localhost:11434'},fallbackProviderIds:[]}}),setItem:()=>{}});
    vi.stubGlobal('fetch',transport);
    useTaskQueueStore.setState({tasks:[{id:taskId,sessionId,title:'Synthetic task',payload,status:'running',
      createdAt:0,updatedAt:0,attempts:1,historyIsolated:record}]});
    try{
      await mock.listeners.get('agent:start')!({payload:{text:encodeQueuedRun(taskId,payload,envelope),sessionId,runId:'history-mismatch-run'}});
      expect(terminals()).toMatchObject([{type:'error',message:expect.stringContaining('history choice'),runId:'history-mismatch-run'}]);
      expect(transport).not.toHaveBeenCalled();expect(mock.provider).not.toHaveBeenCalled();
      expect(mock.getKey).not.toHaveBeenCalled();expect(mock.registry.execute).not.toHaveBeenCalled();
    }finally{useTaskQueueStore.setState({tasks:[]});}
  });

  it.each(['ordinary','selected-note'] as const)('rechecks the accepted history choice at deferred provider dispatch and preserves %s status privacy',async(kind)=>{
    const sessionId='history-deferred-owner',taskId='history-deferred-task',runId='history-deferred-run';
    const note=kind==='selected-note',marker='SYNTHETIC_SELECTED_HISTORY_NOTE';
    const payload=encodeComposerBrief(note
      ?{objective:'Use Memory.readNote on the selected note.',context:'One selected note'}
      :{objective:'Synthetic ordinary history isolation.',context:'Fixture'});
    vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify({state:{modelConfig:{provider:'ollama',model:'fixture'},
      providerAccessPoints:{ollama:'http://localhost:11434'},fallbackProviderIds:[]}}),setItem:()=>{}});
    const transport=vi.fn(async(url:string)=>{
      if(url==='http://localhost:11434/api/tags')return new Response(JSON.stringify({models:[{name:'fixture'}]}),{status:200});
      throw Error('Unexpected provider request');
    });
    vi.stubGlobal('fetch',transport);
    const {OllamaProvider}=await vi.importActual<typeof import('../../src/agent-core/os')>('../../src/agent-core/os');
    mock.provider.mockImplementation(config=>new OllamaProvider(config));
    const row={id:taskId,sessionId,title:'Synthetic task',payload,status:'running' as const,
      createdAt:0,updatedAt:0,attempts:1,historyIsolated:true as const,requiresLocalNote:note?true:undefined};
    useTaskQueueStore.setState({tasks:[row]});
    if(note){
      const id=useWorkspaceIndexStore.getState().saveMemoryNote('Synthetic deferred note',marker);
      const document=useWorkspaceIndexStore.getState().documents.find(item=>item.id===id)!;
      expect(stageMemoryNote(sessionId,taskId,document)).toBe(true);
    }
    let parked!:()=>void,release!:()=>void;
    const atStatus=new Promise<void>(r=>{parked=r;}),resume=new Promise<void>(r=>{release=r;});
    const original=agentIPC.emitEvent;
    const emit=vi.spyOn(agentIPC,'emitEvent').mockImplementation(async(run,event)=>{
      if(event.type==='orchestrator_event'&&event.eventType==='task_delegated'){parked();await resume;}
      await original(run,event);
    });
    let pending:Promise<unknown>|undefined;
    try{
      pending=mock.listeners.get('agent:start')!({payload:{text:encodeQueuedRun(taskId,payload,true),sessionId,runId}});
      await atStatus;
      expect(transport.mock.calls.map(([url])=>url)).toEqual(['http://localhost:11434/api/tags']);
      const notices=mock.events.filter(e=>e.type==='status_change'&&e.historyContextNotice);
      if(note)expect(notices).toEqual([]);
      else expect(notices).toMatchObject([{message:'Earlier chat was excluded for this task and its retries. Later ordinary tasks may still use eligible conversation history.'}]);
      // Runtime fixture: replace the exact running record during awaited
      // status delivery, never alter an actual user approval or task.
      useTaskQueueStore.setState({tasks:[{...row,historyIsolated:undefined}]});
      release();await pending;
      expect(transport.mock.calls.map(([url])=>url)).toEqual(['http://localhost:11434/api/tags']);
      expect(mock.registry.execute).not.toHaveBeenCalled();expect(mock.getKey).not.toHaveBeenCalled();
      expect(terminals()).toMatchObject([{type:'error',runId,message:note?'Selected-note task stopped. Select the note again with local Ollama and tools enabled; no later task can reuse its access.':expect.stringContaining('history choice')}]);
      expect(JSON.stringify(mock.events)).not.toContain(marker);
    }finally{
      release();await pending?.catch(()=>{});emit.mockRestore();
      revokeTaskMemoryNote(sessionId,taskId);useWorkspaceIndexStore.setState({documents:[]});useTaskQueueStore.setState({tasks:[]});
    }
  });
  it('a failure during configuration still releases the active run through an error event', async () => {
    mock.getKey.mockRejectedValue(new Error('vault unavailable'));
    await start();
    expect(mock.provider).not.toHaveBeenCalled();
    expect(terminals()).toMatchObject([{type: 'error'}]);
  });
});

describe('saved unsupported provider privacy', () => {
  afterEach(() => { mock.cleanup?.(); vi.unstubAllGlobals(); });
  it.each([
    ['current: registry-only provider','{"state":{"modelConfig":{"provider":"groq","model":"example"},"fallbackProviderIds":["openai"]}}',null],
    ['current: missing provider','{"state":{"modelConfig":{"model":"example"},"fallbackProviderIds":["openai"]}}',null],
    ['current: empty provider','{"state":{"modelConfig":{"provider":"","model":"example"}}}',null],
    ['current: unreadable settings','bad-json-synthetic-private',null],
    ['legacy: registry-only provider',null,'{"provider":"cohere","model":"example"}'],
    ['legacy: invalid provider type',null,'{"provider":false,"model":"example"}'],
    ['legacy: missing provider',null,'{"model":"example"}'],
    ['legacy: unreadable settings',null,'not-a-settings-file'],
  ])('blocks %s before looking up any provider credential, probing or sending a task',async(_label,current,legacy)=>{
    mock.events.length=0;mock.listeners.clear();vi.resetAllMocks();mock.isRunning.mockResolvedValue(true);
    vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='ai-agent-settings'?current:key==='manus-model-config'?legacy:null});
    const transport=vi.fn();vi.stubGlobal('fetch',transport);
    useAgentRunner();await start();
    expect(terminals()).toMatchObject([{type:'error',message:expect.stringContaining('No provider was contacted.')}]);
    expect(mock.getKey).not.toHaveBeenCalled();expect(mock.provider).not.toHaveBeenCalled();expect(transport).not.toHaveBeenCalled();
    expect(JSON.stringify(mock.events)).not.toContain('synthetic-private');
  });
  it('preserves the explicit supported fallback order and ignores unsupported optional entries',async()=>{
    mock.events.length=0;mock.listeners.clear();vi.resetAllMocks();mock.isRunning.mockResolvedValue(true);
    mock.getKey.mockResolvedValue('synthetic-only');mock.provider.mockReturnValueOnce(failing).mockReturnValueOnce(answer);
    settings(['cohere','google','openai','groq','google']);useAgentRunner();await start();
    expect(mock.getKey.mock.calls.map(([id])=>id)).toEqual(['openai','google']);
    expect(mock.provider.mock.calls.map(([c])=>c.provider)).toEqual(['openai','google']);
    expect(terminals()).toMatchObject([{type:'final_answer', content:'done'}]);
  });

  it.each([
    ['missing model tag',{provider:'ollama',model:''},{},'Select a valid Ollama model tag'],
    ['unconfirmed legacy endpoint',{provider:'ollama',model:'fixture:1b',baseUrl:'http://127.0.0.1:12011'},{},'Confirm the access point'],
  ])('rejects local selection with %s before any provider request',async(_name,modelConfig,providerAccessPoints,message)=>{
    mock.events.length=0;mock.listeners.clear();vi.resetAllMocks();mock.isRunning.mockResolvedValue(true);
    vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='ai-agent-settings'?JSON.stringify({state:{modelConfig,providerAccessPoints,fallbackProviderIds:['openai']}}):null});
    const transport=vi.fn();vi.stubGlobal('fetch',transport);
    useAgentRunner();await start();
    expect(terminals()).toMatchObject([{type:'error',message:expect.stringContaining(message)}]);
    expect(transport).not.toHaveBeenCalled();expect(mock.getKey).not.toHaveBeenCalled();expect(mock.provider).not.toHaveBeenCalled();
  });

  it('never starts inference or a cloud fallback for an explicitly remote Ollama tag',async()=>{
    mock.events.length=0;mock.listeners.clear();vi.resetAllMocks();mock.isRunning.mockResolvedValue(true);
    vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='ai-agent-settings'?JSON.stringify({state:{modelConfig:{provider:'ollama',model:'fixture:cloud'},providerAccessPoints:{ollama:'http://127.0.0.1:12011'},fallbackProviderIds:['openai']}}):null});
    const transport=vi.fn(async()=>new Response(JSON.stringify({models:[{name:'fixture:cloud',remote_model:'synthetic',remote_host:'https://synthetic-remote.invalid'}]})));
    vi.stubGlobal('fetch',transport);useAgentRunner();await start();
    expect(transport).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:12011/api/tags',expect.objectContaining({credentials:'omit',redirect:'error'}));
    expect(terminals()).toMatchObject([{type:'error',message:expect.stringContaining('explicitly remote/cloud-backed')}]);
    expect(JSON.stringify(mock.events)).not.toContain('synthetic-remote.invalid');
    expect(mock.getKey).not.toHaveBeenCalled();expect(mock.provider).not.toHaveBeenCalled();
  });
});
