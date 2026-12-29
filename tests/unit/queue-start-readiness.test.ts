import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {ScopedAgentEvent,RunScope} from '../../src/agent-core/runScope';
import {nextReadyQueuedTask,matchingQueuedTask,matchingRunningTask,validQueueHistoryChoice} from '../../src/agent-core/queueDispatch';
import type {QueueDispatchState} from '../../src/agent-core/queueDispatch';
import type {TaskQueueItem} from '../../src/store/useTaskQueueStore';
import {useAgentStream} from '../../src/hooks/useAgentStream';

type Handler=(event:{payload:unknown})=>void;
const mock=vi.hoisted(()=>({
  state:[] as unknown[],cleanups:[] as Array<()=>void>,unlisten:vi.fn(),
  handler:null as Handler|null,start:vi.fn(),abort:vi.fn(),isRunning:vi.fn(),listen:vi.fn(),events:[] as ScopedAgentEvent[],
}));
vi.mock('react',()=>({
  useRef:(current:unknown)=>({current}),useCallback:(fn:unknown)=>fn,
  useEffect:(fn:()=>()=>void)=>{mock.cleanups.push(fn());},
  useState:(initial:unknown)=>{
    const index=mock.state.length;mock.state.push(initial);
    return [initial,(value:unknown)=>{mock.state[index]=typeof value==='function'?value(mock.state[index]):value;}];
  },
}));
vi.mock('../../src/lib/tauri',()=>({
  listen:mock.listen,
  agentIPC:{start:mock.start,abort:mock.abort,isRunning:mock.isRunning},
}));

function latch(){let resolve!:()=>void,reject!:(e:Error)=>void;const promise=new Promise<void>((ok,no)=>{resolve=ok;reject=no;});return{promise,resolve,reject};}
const task=(id:string,createdAt:number,status:TaskQueueItem['status']='queued',patch:Partial<TaskQueueItem>={}):TaskQueueItem=>
  ({id,sessionId:'fixture',title:id,payload:'synthetic '+id,status,createdAt,updatedAt:createdAt,attempts:0,...patch});
const ready:QueueDispatchState={runnerEnabled:true,runnerReady:true,streamReady:true,isRunning:false,hasActiveTask:false};

describe('default queue waits for both owned lifecycle listeners and live queued records',()=>{
  it('does not dispatch restored, paused or busy work before runtime and output readiness',()=>{
    const rows=[task('new',4),task('old',2),task('cancelled-first',0,'cancelled'),task('paused',1,'paused')];
    for(const [key,value] of Object.entries({runnerEnabled:false,runnerReady:false,streamReady:false,isRunning:true,hasActiveTask:true})){
      expect(nextReadyQueuedTask(rows,{...ready,[key]:value})).toBeUndefined();
    }
    expect(nextReadyQueuedTask(rows,ready)?.id).toBe('old');
    expect(rows.map(r=>r.id)).toEqual(['new','old','cancelled-first','paused']);
  });
  it('refuses stale snapshots whose exact queue record changed or is no longer queued',()=>{
    const old=task('same',1);
    for(const status of ['paused','running','completed','failed','cancelled'] as const)
      expect(matchingQueuedTask([{...old,status}],old)).toBeUndefined();
    for(const patch of [{sessionId:'other'},{payload:'replacement'},{id:'other'}])
      expect(matchingQueuedTask([{...old,...patch}],old)).toBeUndefined();
    expect(matchingQueuedTask([old],old)).toBe(old);
    // Input follows the store's newest-first insertion order.
    expect(matchingQueuedTask([old,task('earlier',0)],old)).toBeUndefined();
  });
});

describe('actual owned stream with asynchronous synthetic event subscription',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();mock.state.length=0;mock.cleanups.length=0;mock.handler=null;mock.events.length=0;
    // Real stream, synthetic bridge only. An instantaneous terminal is
    // deliverable only when our output subscription completed registration.
    mock.start.mockImplementation(async(_text:string,scope:RunScope)=>{
      const final={type:'final_answer',content:'synthetic final',...scope} as ScopedAgentEvent;
      mock.events.push(final);mock.handler?.({payload:final});
    });
  });
  afterEach(()=>{mock.cleanups.splice(0).forEach(fn=>fn());});
  async function delayedStream(){
    const gate=latch();
    mock.listen.mockImplementation(async(_key:string,fn:Handler)=>{
      await gate.promise;mock.handler=fn;return()=>{mock.unlisten();if(mock.handler===fn)mock.handler=null;};
    });
    const stream=useAgentStream();
    await Promise.resolve();return{gate,stream};
  }
  it('does not mark a queue record running or contact native start while output registration is pending; instant final after ready is received',async()=>{
    const {gate,stream}=await delayedStream(),reserve=vi.fn();
    expect(stream.canStart()).toBe(false);
    await expect(stream.executeTask('synthetic','fixture',reserve)).resolves.toBe(false);
    expect(reserve).not.toHaveBeenCalled();expect(mock.start).not.toHaveBeenCalled();expect(mock.state[0]).toEqual([]);
    gate.resolve();await vi.waitFor(()=>expect(stream.canStart()).toBe(true));
    reserve.mockImplementation(()=>expect(mock.start).not.toHaveBeenCalled());
    await stream.executeTask('synthetic','fixture',reserve);
    expect(reserve).toHaveBeenCalledOnce();expect(mock.start).toHaveBeenCalledOnce();
    expect(mock.state[0]).toEqual([expect.objectContaining({type:'final_answer',content:'synthetic final',sessionId:'fixture'})]);
    expect(mock.state[1]).toBe(false);expect(stream.canStart()).toBe(true);
  });
  it('a rejected subscription holds the queue without starting or inventing a terminal',async()=>{
    const {gate,stream}=await delayedStream(),reserve=vi.fn();
    gate.reject(Error('Synthetic listener failure'));
    await gate.promise.catch(()=>{});
    await Promise.resolve();
    expect(stream.canStart()).toBe(false);
    expect(mock.state[2]).toBe(false);
    expect(await stream.executeTask('synthetic','fixture',reserve)).toBe(false);
    expect(mock.start).not.toHaveBeenCalled();expect(reserve).not.toHaveBeenCalled();
    expect(mock.state[0]).toEqual([]);expect(mock.state[1]).toBe(false);
  });
  it('a late registration from a disposed stream cannot dispatch or own a later task',async()=>{
    const {gate,stream}=await delayedStream();const reserve=vi.fn();
    mock.cleanups.splice(0).forEach(fn=>fn());
    gate.resolve();await vi.waitFor(()=>expect(mock.unlisten).toHaveBeenCalledOnce());
    expect(mock.handler).toBeNull();
    expect(stream.canStart()).toBe(false);
    await expect(stream.executeTask('synthetic','fixture',reserve)).resolves.toBe(false);
    expect(mock.start).not.toHaveBeenCalled();expect(reserve).not.toHaveBeenCalled();
  });
});

it('binds the exact accepted history choice through queued and running dispatch and refuses ambiguous or malformed running tasks',()=>{
  const ordinary=task('one',1),isolated=task('one',1,'queued',{historyIsolated:true});
  expect(matchingQueuedTask([isolated],ordinary)).toBeUndefined();
  expect(matchingQueuedTask([ordinary],isolated)).toBeUndefined();
  expect(matchingQueuedTask([isolated],isolated)).toBe(isolated);
  const run={...isolated,status:'running' as const,attempts:1};
  expect(matchingRunningTask([run],isolated)).toBe(run);
  expect(matchingRunningTask([run],ordinary)).toBeUndefined();
  expect(matchingRunningTask([isolated],isolated)).toBeUndefined();
  expect(matchingRunningTask([run,{...run,sessionId:'another'}],isolated)).toBeUndefined();
  expect(matchingRunningTask([{...run,sessionId:'another'}],isolated)).toBeUndefined();
  expect(matchingRunningTask([{...run,payload:'changed'}],isolated)).toBeUndefined();
  for(const marker of [null,false,'true',0,1,{}]){
    const malformed={...run,historyIsolated:marker as unknown as true};
    expect(validQueueHistoryChoice(marker)).toBe(false);
    expect(matchingRunningTask([malformed],malformed)).toBeUndefined();
  }
  expect(validQueueHistoryChoice(true)).toBe(true);
  expect(validQueueHistoryChoice(undefined)).toBe(true);
});
