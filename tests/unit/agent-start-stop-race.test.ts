import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {AgentEvent} from '../../src/agent-core/types';
import type {RunScope,ScopedAgentEvent} from '../../src/agent-core/runScope';
import type {ModelProvider} from '../../src/agent-core/os';
import {completedTokenUsage} from '../../src/agent-core/os/providerUsage';
import {scopedProviderUsageTotals} from '../../src/lib/recordedUsage';
import {useAgentRunner} from '../../src/hooks/useAgentRunner';
import {useAgentStream} from '../../src/hooks/useAgentStream';
import {permissionManager} from '../../src/agent-core/security/permissions';
import {encodeComposerBrief} from '../../src/agent-core/composerBrief';
import {encodeQueuedRun} from '../../src/agent-core/sessionHistory';
import {stageAttachmentFiles,revokeSessionAttachments,attachmentFiles,attachmentUnavailable} from '../../src/tools/attachments';
import {jsonVerbatimUnavailable} from '../../src/agent-core/htmlVerbatimReport';
import {useTaskQueueStore} from '../../src/store/useTaskQueueStore';
import {WordCountTool} from '../../src/tools/utilities';
import {normalizeAgentEvent} from '../../src/store/useTranscriptStore';

type Handler=(event:{payload:any})=>any;
type Latch={open:()=>void;promise:Promise<void>};
type StartPlan={
  accept:Latch;accepted:Latch;ack:Latch;enteredProbe:Latch;blockProbe?:Latch;
  scope?:RunScope;runner?:Promise<unknown[]>;reject?:boolean;
};

const mock=vi.hoisted(()=>({
  state:[] as unknown[],cleanups:[] as Array<()=>void>,
  listeners:new Map<string,Set<Handler>>(),events:[] as ScopedAgentEvent[],
  active:null as RunScope|null,plan:null as StartPlan|null,abortFailures:0,loseAbortEmission:false,
  getKey:vi.fn(),provider:vi.fn(),chat:vi.fn(),start:vi.fn(),abort:vi.fn(),isRunning:vi.fn(),emitEvent:vi.fn(),
}));
vi.mock('react',()=>({
  useRef:(current:unknown)=>({current}),
  useCallback:(fn:unknown)=>fn,
  useEffect:(fn:()=>()=>void)=>{mock.cleanups.push(fn());},
  useState:(initial:unknown)=>{
    const index=mock.state.length;mock.state.push(initial);
    return [initial,(value:unknown)=>{mock.state[index]=typeof value==='function'?value(mock.state[index]):value;}];
  },
}));
vi.mock('../../src/lib/tauri',async importOriginal=>({
  ...await importOriginal<typeof import('../../src/lib/tauri')>(),
  listen:async(key:string,handler:Handler)=>{
    const handlers=mock.listeners.get(key)??new Set<Handler>();
    handlers.add(handler);mock.listeners.set(key,handlers);
    return ()=>{handlers.delete(handler);};
  },
  observeAgentStart:async()=>()=>{},
  agentIPC:{start:mock.start,abort:mock.abort,isRunning:mock.isRunning,emitEvent:mock.emitEvent},
}));
vi.mock('../../src/store/useSettingsStore',()=>({getApiKey:mock.getKey}));
vi.mock('../../src/agent-core/os',()=>({ProviderFactory:{create:mock.provider}}));

function latch():Latch{let open!:()=>void;const promise=new Promise<void>(resolve=>{open=resolve;});return {open,promise};}
function planned():StartPlan{
  const plan={accept:latch(),accepted:latch(),ack:latch(),enteredProbe:latch()};
  mock.plan=plan;return plan;
}
function emit(event:ScopedAgentEvent){
  mock.events.push(event);
  for(const handler of mock.listeners.get('agent:event')??[])handler({payload:event});
}
const terminals=(id:string)=>mock.events.filter(event=>event.runId===id&&(event.type==='error'||event.type==='final_answer'));
const held=()=>expect(mock.state[1]).toBe(true);
const released=()=>expect(mock.state[1]).toBe(false);
const noModel=()=>{
  expect(mock.getKey).not.toHaveBeenCalled();expect(mock.provider).not.toHaveBeenCalled();expect(mock.chat).not.toHaveBeenCalled();
};

describe('owned Stop racing with asynchronous native startup acknowledgement',()=>{
  let stream:ReturnType<typeof useAgentStream>;
  let runner:ReturnType<typeof useAgentRunner>;
  beforeEach(async()=>{
    vi.resetAllMocks();
    mock.state.length=0;mock.cleanups.length=0;mock.listeners.clear();mock.events.length=0;
    mock.active=null;mock.plan=null;mock.abortFailures=0;mock.loseAbortEmission=false;
    vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='ai-agent-settings'?JSON.stringify({state:{
      modelConfig:{provider:'openai',model:'gpt-4o-mini'},fallbackProviderIds:['google']}}):null,
      setItem:()=>{},removeItem:()=>{}});
    vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('Unexpected real transport');}));
    mock.getKey.mockResolvedValue('synthetic-only');
    mock.provider.mockReturnValue({chat:mock.chat});
    mock.chat.mockImplementation(async function*(){yield {type:'text',text:'Final Answer: synthetic final'};});
    // Simulated native bridge, matching RunGate semantics: abort of a
    // nonactive exact ID is a successful no-op, not a terminal event.
    mock.start.mockImplementation(async(text:string,scope:RunScope)=>{
      const plan=mock.plan!;plan.scope=scope;
      await plan.accept.promise;
      if(plan.reject)throw Error('Synthetic start failed');
      if(mock.active)throw Error('Agent already running');
      mock.active=scope;
      plan.runner=Promise.all([...(mock.listeners.get('agent:start')??[])].map(fn=>fn({payload:{text,...scope}})));
      plan.accepted.open();
      await plan.ack.promise;
    });
    mock.abort.mockImplementation(async(id:string)=>{
      if(mock.abortFailures>0){mock.abortFailures--;throw Error('Synthetic bridge abort failure');}
      if(mock.active?.runId!==id)return;
      const owner=mock.active;mock.active=null;
      if(mock.loseAbortEmission){mock.loseAbortEmission=false;throw Error('Synthetic native emit failed after RunGate release');}
      emit({type:'error',message:'Agent was aborted by user.',recoverable:true,...owner});
    });
    mock.isRunning.mockImplementation(async(id:string)=>{
      const snapshot=mock.active?.runId===id,plan=mock.plan;
      if(plan?.blockProbe&&plan.scope?.runId===id){plan.enteredProbe.open();await plan.blockProbe.promise;}
      return snapshot;
    });
    mock.emitEvent.mockImplementation(async(id:string,event:AgentEvent)=>{
      if(mock.active?.runId!==id)return;
      const owner=mock.active;
      if(event.type==='error'||event.type==='final_answer')mock.active=null;
      emit({...event,...owner});
    });
    runner=useAgentRunner();stream=useAgentStream();
    await Promise.resolve();
    expect(stream.canStart()).toBe(true);
  });
  afterEach(()=>{
    mock.cleanups.splice(0).forEach(fn=>fn());
    permissionManager.removeAllListeners('request');
    vi.unstubAllGlobals();
  });

  it('retries exactly the still-owned accepted run, with no model or release before a real terminal event',async()=>{
    const plan=planned(),start=stream.executeTask('Synthetic objective','session-a');
    held();await stream.abort();
    expect(mock.abort).toHaveBeenCalledExactlyOnceWith(plan.scope!.runId);held();expect(mock.active).toBeNull();
    plan.accept.open();await plan.accepted.promise;await plan.runner;
    noModel();expect(mock.isRunning).not.toHaveBeenCalled();expect(mock.active).toEqual(plan.scope);held();
    plan.ack.open();await start;
    expect(mock.abort.mock.calls).toEqual([[plan.scope!.runId],[plan.scope!.runId]]);
    released();expect(mock.active).toBeNull();
    expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores a stale successful running probe and old start ack after an exact terminal and fresh run',async()=>{
    const old=planned();old.blockProbe=latch();
    const oldStart=stream.executeTask('Synthetic old','session-a');old.accept.open();await old.enteredProbe.promise;
    await stream.abort();released();
    const fresh=planned(),freshStart=stream.executeTask('Synthetic fresh','session-b');held();
    old.ack.open();await oldStart;old.blockProbe.open();await old.runner;
    expect(mock.abort).toHaveBeenCalledExactlyOnceWith(old.scope!.runId);noModel();
    fresh.accept.open();await fresh.accepted.promise;await fresh.runner;fresh.ack.open();await freshStart;
    released();expect(mock.active).toBeNull();expect(mock.chat).toHaveBeenCalledOnce();
    expect(terminals(fresh.scope!.runId)).toMatchObject([{type:'final_answer',content:'synthetic final'}]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps cancellation pending and retryable when both bridge abort attempts fail',async()=>{
    const plan=planned();mock.abortFailures=2;
    const start=stream.executeTask('Synthetic pending','session-a');
    await stream.abort();held();
    expect(mock.state[0]).toEqual(expect.arrayContaining([expect.objectContaining({message:'Could not confirm cancellation. Try Stop again.'})]));
    plan.accept.open();await plan.accepted.promise;await plan.runner;noModel();
    plan.ack.open();await start;held();expect(mock.active).toEqual(plan.scope);
    expect(terminals(plan.scope!.runId)).toEqual([]);expect(mock.abort).toHaveBeenCalledTimes(2);
    await stream.abort();released();expect(mock.abort).toHaveBeenCalledTimes(3);
    expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
  });

  it('keeps a lost native terminal held until a new acknowledged exact Stop and inactive probe; reports unknown outcome, not aborted',async()=>{
    const plan=planned(),start=stream.executeTask('Synthetic objective','session-a');
    await stream.abort();held();expect(mock.isRunning).not.toHaveBeenCalled();
    plan.accept.open();await plan.accepted.promise;await plan.runner;noModel();
    mock.loseAbortEmission=true;plan.ack.open();await start;
    expect(mock.active).toBeNull();held();expect(mock.isRunning).not.toHaveBeenCalled();
    expect(terminals(plan.scope!.runId)).toEqual([]);
    const probe=latch(),entered=latch();
    mock.isRunning.mockImplementationOnce(async(id:string)=>{expect(id).toBe(plan.scope!.runId);entered.open();await probe.promise;return false;});
    const retry=stream.abort();await entered.promise;held();probe.open();await retry;released();
    expect(terminals(plan.scope!.runId)).toEqual([]); // no invented native terminal
    const local=(mock.state[0] as ScopedAgentEvent[]).at(-1);
    expect(local).toMatchObject({type:'error',message:expect.stringContaining('outcome is unknown'),...plan.scope});
    expect(local?.type==='error'&&local.message).not.toBe('Agent was aborted by user.');
  });

  it('leaves a run held after true, rejected or malformed post-ack status probes, only releasing on authoritative false',async()=>{
    const plan=planned(),start=stream.executeTask('Synthetic held','session-a');
    await stream.abort();plan.accept.open();await plan.accepted.promise;await plan.runner;noModel();
    mock.loseAbortEmission=true;plan.ack.open();await start;held();
    mock.isRunning.mockResolvedValueOnce(true);await stream.abort();held();
    mock.isRunning.mockRejectedValueOnce(Error('Synthetic probe unavailable'));await stream.abort();held();
    mock.isRunning.mockResolvedValueOnce('false');await stream.abort();held();
    expect((mock.state[0] as ScopedAgentEvent[]).filter(e=>e.type==='error')).toEqual([]);
    mock.isRunning.mockResolvedValueOnce(false);await stream.abort();released();
    expect((mock.state[0] as ScopedAgentEvent[]).at(-1)).toMatchObject({type:'error',message:expect.stringContaining('outcome is unknown')});
    expect(terminals(plan.scope!.runId)).toEqual([]);
  });

  it('ignores older exact false probe when superseded by a newer unacknowledged cancellation attempt',async()=>{
    const plan=planned(),start=stream.executeTask('Synthetic held','session-a');
    await stream.abort();plan.accept.open();await plan.accepted.promise;await plan.runner;
    mock.loseAbortEmission=true;plan.ack.open();await start;held();
    const probe=latch(),entered=latch();mock.isRunning.mockImplementationOnce(async()=>{entered.open();await probe.promise;return false;});
    const first=stream.abort();await entered.promise;
    mock.abortFailures=1;await stream.abort();held();probe.open();await first;held();
    expect((mock.state[0] as ScopedAgentEvent[]).filter(e=>e.type==='error')).toEqual([]);
    await stream.abort();released();
  });

  it('real terminal wins an in-flight stale inactive probe, which cannot affect the next owned run',async()=>{
    const old=planned(),oldStart=stream.executeTask('Synthetic old','session-a');
    await stream.abort();old.accept.open();await old.accepted.promise;await old.runner;
    mock.loseAbortEmission=true;old.ack.open();await oldStart;held();
    const probe=latch(),entered=latch();mock.isRunning.mockImplementationOnce(async()=>{entered.open();await probe.promise;return false;});
    const oldRetry=stream.abort();await entered.promise;
    // Delayed real delivery, not a new native invocation.
    emit({type:'error',message:'Agent was aborted by user.',...old.scope!});released();
    const fresh=planned(),freshStart=stream.executeTask('Synthetic new','session-b');held();
    probe.open();await oldRetry;held();
    expect(mock.state[0]).toEqual([]);
    fresh.accept.open();await fresh.accepted.promise;await fresh.runner;fresh.ack.open();await freshStart;
    released();expect(terminals(fresh.scope!.runId)).toMatchObject([{type:'final_answer',content:'synthetic final'}]);
    expect((mock.state[0] as ScopedAgentEvent[]).some(e=>e.type==='error')).toBe(false);
  });

  it('reports a genuine startup failure rather than inventing a native abort acknowledgement',async()=>{
    const plan=planned();plan.reject=true;
    const start=stream.executeTask('Synthetic rejected','session-a');await stream.abort();held();
    plan.accept.open();await start;released();noModel();
    expect(mock.state[0]).toMatchObject([{type:'error',message:'Synthetic start failed',runId:plan.scope!.runId}]);
    expect(terminals(plan.scope!.runId)).toEqual([]);expect(mock.abort).toHaveBeenCalledOnce();
  });

  it('synchronously aborts an already-dispatched real Agent signal despite native stop failure, without a late final or fallback',async()=>{
    const chatting=latch();let signal:AbortSignal|undefined;
    const chat:ModelProvider['chat']=async function*(_messages,options){
      signal=options?.signal;chatting.open();
      await new Promise<void>((_,reject)=>{
        if(signal!.aborted)reject(signal!.reason);
        else signal!.addEventListener('abort',()=>reject(signal!.reason),{once:true});
      });
    };
    mock.chat.mockImplementation(chat);
    const plan=planned(),start=stream.executeTask('Synthetic pending inference','session-a');
    plan.accept.open();await plan.accepted.promise;plan.ack.open();await start;await chatting.promise;
    expect(signal?.aborted).toBe(false);
    mock.abortFailures=1;await stream.abort();expect(signal?.aborted).toBe(true);
    await plan.runner;held();
    expect(terminals(plan.scope!.runId)).toEqual([]);expect(mock.chat).toHaveBeenCalledOnce();expect(mock.provider).toHaveBeenCalledOnce();
    await stream.abort();released();
    expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
  });

  it('does not publish terminal-shaped usage received before clean provider exhaustion when the owned run stops',async()=>{
    const pending=latch();let signal:AbortSignal|undefined;
    const chat:ModelProvider['chat']=async function*(_messages,options){
      signal=options?.signal;
      yield {type:'text',text:'Final Answer: synthetic incomplete'};
      yield {type:'usage',usage:completedTokenUsage(99,7)!};
      pending.open();
      await new Promise<void>((_,reject)=>{
        if(signal!.aborted)reject(signal!.reason);
        else signal!.addEventListener('abort',()=>reject(signal!.reason),{once:true});
      });
    };
    mock.chat.mockImplementation(chat);
    const plan=planned(),start=stream.executeTask('Synthetic pending terminal metadata','session-a');
    plan.accept.open();await plan.accepted.promise;plan.ack.open();await start;await pending.promise;
    expect(mock.events.filter(e=>e.type==='token_usage')).toEqual([]);
    mock.abortFailures=1;await stream.abort();expect(signal?.aborted).toBe(true);
    await plan.runner;held();
    expect(mock.events.filter(e=>e.type==='token_usage')).toEqual([]);
    expect(scopedProviderUsageTotals(mock.events)).toEqual({prompt:null,completion:null});
    expect(terminals(plan.scope!.runId)).toEqual([]);
    await stream.abort();released();
    expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
    expect(mock.provider).toHaveBeenCalledOnce();
  });

  it('cancels actual pending registry consent and refuses a late approval before bridge acknowledgement',async()=>{
    mock.chat.mockImplementation(async function*(){yield {type:'text',text:'Action: Utility.wordCount\nAction Input: {"text":"synthetic"}'};});
    const waiting=latch();let allow!:()=>void;
    permissionManager.on('request',(_request,respond)=>{allow=()=>respond({granted:true,scope:'once'});waiting.open();});
    const plan=planned(),start=stream.executeTask('Synthetic pending permission','session-a');
    plan.accept.open();await plan.accepted.promise;plan.ack.open();await start;await waiting.promise;
    mock.abortFailures=1;await stream.abort();await plan.runner;held();allow();
    await Promise.resolve();
    expect(mock.chat).toHaveBeenCalledOnce();
    expect(mock.events.filter(event=>event.type==='tool_result'||event.type==='final_answer')).toEqual([]);
    await stream.abort();released();
    expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
  });

  const modalWarning='Could not confirm cancellation. Try Stop again.';
  const streamEvents=()=>mock.state[0] as ScopedAgentEvent[];
  const warnings=()=>streamEvents().filter(event=>event.type==='status_change'&&event.message===modalWarning);
  async function openQueuedWordCountModal(ackBefore:boolean){
    const sessionId='modal-stop-session',taskId='modal-stop-task';
    const payload=encodeComposerBrief({objective:'Use Utility.wordCount with {"text":"synthetic words"}',context:''});
    const queued={id:taskId,sessionId,title:'Synthetic word count',payload,status:'running' as const,attempts:1,createdAt:0,updatedAt:0};
    const next={...queued,id:'modal-next',title:'Next synthetic task',status:'queued' as const,attempts:0,createdAt:1};
    useTaskQueueStore.setState({tasks:[queued,next]});
    mock.chat.mockImplementation(async function*(){yield {type:'text',text:'Action: Utility.wordCount\nAction Input: {"text":"synthetic words"}'};});
    const waiting=latch();let signal!:AbortSignal,allow!:()=>void;
    const consent=vi.fn((request,respond)=>{
      expect(request.toolName).toBe('Utility.wordCount');expect(request.onceOnly).toBe(true);
      expect(JSON.parse(request.preview.content)).toEqual({text:'synthetic words'});
      signal=request.signal;allow=()=>respond({granted:true,scope:'once'});waiting.open();
    });
    permissionManager.on('request',consent);
    const plan=planned(),start=stream.executeTask(encodeQueuedRun(taskId,payload),sessionId);
    plan.accept.open();await plan.accepted.promise;
    if(ackBefore){plan.ack.open();await start;}
    await Promise.race([waiting.promise,plan.runner!.then(()=>{throw Error('Synthetic runner finished before its permission prompt.');})]);
    expect(consent).toHaveBeenCalledOnce();expect(runner.canStopForPermission(signal)).toBe(true);
    expect(runner.stopForPermission(new AbortController().signal)).toBeUndefined();expect(mock.abort).not.toHaveBeenCalled();
    expect(signal.aborted).toBe(false);
    return{plan,start,signal,allow,queued,next};
  }
  it.each(['reject-before-release','reject-after-release'] as const)(
    'shows a truthful modal Stop warning without executing or releasing the queue: %s',async(mode)=>{
      const execute=vi.spyOn(WordCountTool,'execute');
      try{
        const {plan,start,signal,allow,queued,next}=await openQueuedWordCountModal(mode==='reject-after-release');
        const probes=mock.isRunning.mock.calls.length;
        if(mode==='reject-before-release')mock.abortFailures=1;else mock.loseAbortEmission=true;
        const stopped=runner.stopForPermission(signal);
        expect(signal.aborted).toBe(true);expect(runner.canStopForPermission(signal)).toBe(false);
        await stopped;await plan.runner;allow();await Promise.resolve();
        if(mode==='reject-before-release'){plan.ack.open();await start;}
        held();expect(stream.canStart()).toBe(false);
        expect(mock.abort).toHaveBeenCalledExactlyOnceWith(plan.scope!.runId);
        expect(mock.isRunning).toHaveBeenCalledTimes(probes); // rejection is not an authoritative inactive receipt
        expect(mock.active).toEqual(mode==='reject-before-release'?plan.scope:null);
        expect(warnings()).toEqual([expect.objectContaining({type:'status_change',status:'acting',message:modalWarning,...plan.scope})]);
        expect(normalizeAgentEvent(warnings()[0],queued.sessionId).detail).toBe(modalWarning);
        expect(useTaskQueueStore.getState().tasks).toEqual([queued,next]);
        const reserve=vi.fn();expect(await stream.executeTask(next.payload,next.sessionId,reserve)).toBe(false);
        expect(reserve).not.toHaveBeenCalled();expect(mock.start).toHaveBeenCalledOnce();
        expect(execute).not.toHaveBeenCalled();expect(mock.chat).toHaveBeenCalledOnce();expect(mock.provider).toHaveBeenCalledOnce();
        expect(mock.events.filter(e=>e.type==='tool_result'||e.type==='final_answer')).toEqual([]);
        expect(terminals(plan.scope!.runId)).toEqual([]);expect(streamEvents().some(e=>e.type==='error')).toBe(false);
        expect(JSON.stringify(streamEvents())).not.toMatch(/Synthetic bridge abort failure|Synthetic native emit failed/);
        // Only a subsequent explicit composer Stop can acknowledge a real
        // abort or the existing app-local unknown outcome when the terminal was lost.
        await stream.abort();released();expect(stream.canStart()).toBe(true);
        expect(mock.abort.mock.calls).toEqual([[plan.scope!.runId],[plan.scope!.runId]]);
        if(mode==='reject-before-release'){
          expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
        }else{
          expect(terminals(plan.scope!.runId)).toEqual([]);
          expect(streamEvents().at(-1)).toMatchObject({type:'error',message:expect.stringContaining('outcome is unknown'),...plan.scope});
        }
        expect(execute).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
        expect(mock.chat).toHaveBeenCalledOnce();expect(mock.provider).toHaveBeenCalledOnce();
      }finally{execute.mockRestore();useTaskQueueStore.setState({tasks:[]});}
    });
  it.each(['newer-unconfirmed-stop','next-owned-run'] as const)(
    'discards an older delayed modal rejection after %s',async(mode)=>{
      const execute=vi.spyOn(WordCountTool,'execute');
      const rejectGate=latch();
      try{
        const {plan,signal,allow}=await openQueuedWordCountModal(true);
        mock.abort.mockImplementationOnce(async(id:string)=>{
          expect(id).toBe(plan.scope!.runId);await rejectGate.promise;throw Error('SYNTHETIC_MODAL_REJECTION');
        });
        const stopped=runner.stopForPermission(signal);expect(signal.aborted).toBe(true);
        await plan.runner;held();allow();expect(mock.abort).toHaveBeenCalledExactlyOnceWith(plan.scope!.runId);
        expect(warnings()).toEqual([]);expect(execute).not.toHaveBeenCalled();
        let fresh:StartPlan|undefined,freshStart:Promise<boolean|undefined>|undefined;
        if(mode==='newer-unconfirmed-stop'){
          mock.abortFailures=1;await stream.abort();held();expect(warnings()).toHaveLength(1);
        }else{
          await stream.abort();released();expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
          mock.chat.mockImplementation(async function*(){yield {type:'text',text:'Final Answer: synthetic fresh'};});
          fresh=planned();freshStart=stream.executeTask('Fresh synthetic objective','fresh-session');held();
          expect(streamEvents()).toEqual([]);
        }
        rejectGate.open();await stopped;
        expect(mock.abort.mock.calls).toEqual([[plan.scope!.runId],[plan.scope!.runId]]);
        expect(mock.chat).toHaveBeenCalledOnce();expect(mock.provider).toHaveBeenCalledOnce();expect(execute).not.toHaveBeenCalled();
        expect(warnings()).toHaveLength(mode==='newer-unconfirmed-stop'?1:0);
        expect(JSON.stringify(streamEvents())).not.toContain('SYNTHETIC_MODAL_REJECTION');
        if(fresh){
          expect(streamEvents()).toEqual([]);held();fresh.accept.open();await fresh.accepted.promise;await fresh.runner;fresh.ack.open();await freshStart;
          released();expect(terminals(fresh.scope!.runId)).toMatchObject([{type:'final_answer',content:'synthetic fresh'}]);
          expect(warnings()).toEqual([]);expect(mock.chat).toHaveBeenCalledTimes(2);expect(mock.provider).toHaveBeenCalledTimes(2);
        }else{
          await stream.abort();released();expect(mock.abort.mock.calls).toEqual(Array(3).fill([plan.scope!.runId]));
          expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
        }
        expect(mock.events.filter(e=>e.type==='tool_result')).toEqual([]);
        expect(execute).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
      }finally{rejectGate.open();execute.mockRestore();useTaskQueueStore.setState({tasks:[]});}
    });

  it.each(['bound-selection','expired-selection'] as const)(
    'refuses closed exact JSON before any provider availability check and releases the bound run: %s',async(mode)=>{
      const sessionId='json-refusal-runner-session',taskId='json-refusal-runner-task',name='selected.json';
      const marker='SYNTHETIC_JSON_RUNNER_REFUSAL_7610';
      const objective='Use Attachments.readText on the selected file '+name+'. Reply with only the exact UTF-8 text.';
      const file=new File([JSON.stringify({marker})],name,{type:'application/json'}),bytes=vi.spyOn(file,'arrayBuffer');
      const payload=encodeComposerBrief({objective,context:'Attached references: '+name,attachmentCount:1});
      if(mode==='bound-selection')expect(stageAttachmentFiles(sessionId,taskId,[file])).toBe(true);
      useTaskQueueStore.setState({tasks:[{id:taskId,sessionId,title:'Selected file task',payload,status:'running',
        attachmentCount:1,attempts:1,createdAt:0,updatedAt:0}]});
      vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='ai-agent-settings'?JSON.stringify({state:{
        modelConfig:{provider:'ollama',model:'fixture'},providerAccessPoints:{ollama:'http://localhost:11434'},fallbackProviderIds:['openai'],
      }}):null,setItem:()=>{},removeItem:()=>{}});
      const unexpectedTransport=vi.fn(async()=>{throw Error('Synthetic Ollama offline; should not be contacted');});
      vi.stubGlobal('fetch',unexpectedTransport);
      const consent=vi.fn((_request,respond)=>respond({granted:false,scope:'once'}));
      permissionManager.on('request',consent);
      try{
        const plan=planned(),start=stream.executeTask(encodeQueuedRun(taskId,payload),sessionId);
        plan.accept.open();await plan.accepted.promise;plan.ack.open();await start;await plan.runner;
        released();
        expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',
          message:mode==='bound-selection'?jsonVerbatimUnavailable:attachmentUnavailable}]);
        noModel();expect(unexpectedTransport).not.toHaveBeenCalled();expect(consent).not.toHaveBeenCalled();expect(bytes).not.toHaveBeenCalled();
        expect(mock.events.filter(event=>event.type==='tool_call'||event.type==='tool_result'||event.type==='final_answer')).toEqual([]);
        expect(JSON.stringify(mock.events)).not.toContain(marker);
        expect(attachmentFiles(sessionId,taskId)).toEqual([]);
      }finally{revokeSessionAttachments(sessionId);useTaskQueueStore.setState({tasks:[]});}
    });

  it.each(['allow','stop-before-extraction','stop-before-transfer','stop-during-report'] as const)(
    'composes exact HTML two-stage consent and owned Stop: %s',async(mode)=>{
      const sessionId='html-owned-stop-session',taskId='html-owned-stop-task',name='fragment.html';
      const marker='SYNTHETIC_HTML_EXACT_STOP_CANARY_8741',raw='<p>'+marker+'</p><script>UNAPPROVED_RAW_MARKUP</script>';
      const objective='Use Attachments.readText on the selected file '+name+'. Reply with only the exact extracted plain text.';
      const file=new File([raw],name,{type:'text/html'}),bytes=vi.spyOn(file,'arrayBuffer');
      const payload=encodeComposerBrief({objective,context:'Attached references: '+name,attachmentCount:1});
      expect(stageAttachmentFiles(sessionId,taskId,[file])).toBe(true);
      useTaskQueueStore.setState({tasks:[{id:taskId,sessionId,title:'Selected file task',payload,status:'running',
        attachmentCount:1,attempts:1,createdAt:0,updatedAt:0}]});
      const endpoint='http://localhost:11434';
      vi.stubGlobal('localStorage',{getItem:(key:string)=>key==='ai-agent-settings'?JSON.stringify({state:{
        modelConfig:{provider:'ollama',model:'fixture'},providerAccessPoints:{ollama:endpoint},fallbackProviderIds:['openai'],
      }}):null,setItem:()=>{},removeItem:()=>{}});
      const requests:Array<{messages:unknown[];format?:unknown}>=[],waiting=latch(),reportStarted=latch();
      let lateAllow:(()=>void)|undefined;
      const categories:string[]=[];
      permissionManager.on('request',(request,respond)=>{
        categories.push(request.category);
        expect(request.onceOnly).toBe(true);
        if(request.category==='attachment:html-extract'){
          expect(request.preview).toBeUndefined();expect(bytes).not.toHaveBeenCalled();
          if(mode==='stop-before-extraction'){lateAllow=()=>respond({granted:true,scope:'once'});waiting.open();return;}
        }else{
          expect(request.category).toBe('attachment:html-transfer');
          expect(request.preview).toEqual({kind:'attachment',content:marker});
          expect(request.actionDescription).toContain('ollama/fixture (http://localhost:11434)');
          expect(requests).toHaveLength(1);
          if(mode==='stop-before-transfer'){lateAllow=()=>respond({granted:true,scope:'once'});waiting.open();return;}
        }
        respond({granted:true,scope:'once'});
      });
      const transport=vi.fn(async(url:string,init?:RequestInit)=>{
        if(url===endpoint+'/api/tags')return new Response(JSON.stringify({models:[{name:'fixture'}]}),{status:200});
        if(url!==endpoint+'/api/chat')throw Error('Unexpected transport request');
        requests.push(JSON.parse(init?.body as string));
        if(requests.length===2&&mode==='stop-during-report'){
          reportStarted.open();
          return new Promise<Response>((_resolve,reject)=>{
            const signal=init?.signal!;
            if(signal.aborted)reject(signal.reason);
            else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
          });
        }
        const text=requests.length===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name}):JSON.stringify(marker);
        return new Response(JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true,prompt_eval_count:10*requests.length,eval_count:2*requests.length})+'\n',{status:200});
      });
      vi.stubGlobal('fetch',transport);
      const {OllamaProvider}=await vi.importActual<typeof import('../../src/agent-core/os')>('../../src/agent-core/os');
      mock.provider.mockImplementation(config=>new OllamaProvider(config));
      const plan=planned(),start=stream.executeTask(encodeQueuedRun(taskId,payload),sessionId);
      try{
        plan.accept.open();await plan.accepted.promise;plan.ack.open();await start;
        if(mode==='allow'){
          await plan.runner;
          expect(categories).toEqual(['attachment:html-extract','attachment:html-transfer']);
          expect(bytes).toHaveBeenCalledOnce();expect(requests).toHaveLength(2);
          expect(requests[1].format).toEqual({type:'string'});expect(JSON.stringify(requests[1])).toContain(marker);
          expect(terminals(plan.scope!.runId)).toMatchObject([{type:'final_answer',content:marker,privateFileTask:true,htmlVerbatimReport:true}]);
          released();
        }else{
          await (mode==='stop-during-report'?reportStarted.promise:waiting.promise);
          mock.abortFailures=1;await stream.abort();
          await plan.runner;held();lateAllow?.();
          await Promise.resolve();
          expect(terminals(plan.scope!.runId)).toEqual([]);
          expect(requests).toHaveLength(mode==='stop-during-report'?2:1);
          expect(categories).toEqual(mode==='stop-before-extraction'?['attachment:html-extract']:['attachment:html-extract','attachment:html-transfer']);
          expect(bytes).toHaveBeenCalledTimes(mode==='stop-before-extraction'?0:1);
          if(mode!=='stop-during-report')expect(mock.events.filter(e=>e.type==='tool_result')).toEqual([]);
          await stream.abort();released();
          expect(terminals(plan.scope!.runId)).toMatchObject([{type:'error',message:'Agent was aborted by user.'}]);
        }
        const usage=mock.events.filter(e=>e.type==='token_usage');
        expect(usage).toMatchObject(mode==='allow'?[
          {type:'token_usage',prompt:10,completion:2,total:12,usageSource:'provider-reported',usageAttempt:1,usageSequence:1,...plan.scope!},
          {type:'token_usage',prompt:20,completion:4,total:24,usageSource:'provider-reported',usageAttempt:1,usageSequence:2,...plan.scope!},
        ]:[{type:'token_usage',prompt:10,completion:2,total:12,usageSource:'provider-reported',usageAttempt:1,usageSequence:1,...plan.scope!}]);
        expect(scopedProviderUsageTotals(mock.events)).toEqual(mode==='allow'?{prompt:30,completion:6}:{prompt:10,completion:2});
        expect(mock.provider).toHaveBeenCalledOnce();expect(mock.getKey).not.toHaveBeenCalled();
        expect(JSON.stringify(requests[0])).not.toContain(marker);
        expect(JSON.stringify(requests)).not.toMatch(/UNAPPROVED_RAW_MARKUP|<script>/);
        expect(JSON.stringify(mock.events.filter(e=>e.type!=='final_answer'))).not.toContain(marker);
        if(mode!=='allow')expect(JSON.stringify(mock.events)).not.toContain(marker);
        expect(transport.mock.calls.every(([url])=>url===endpoint+'/api/tags'||url===endpoint+'/api/chat')).toBe(true);
      }finally{
        revokeSessionAttachments(sessionId);
        useTaskQueueStore.setState({tasks:[]});
      }
    });

});
