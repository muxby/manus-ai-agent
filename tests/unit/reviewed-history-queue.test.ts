import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
const disk=vi.hoisted(()=>{const map=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v),removeItem:(k:string)=>map.delete(k)});return map;});
import {encodeQueuedRun,decodeQueuedRun} from '../../src/agent-core/sessionHistory';
import {matchingQueuedTask,matchingRunningTask,validQueueHistoryChoice} from '../../src/agent-core/queueDispatch';
import {captureQueueRetry} from '../../src/agent-core/queueRetryReceipt';
import {useTaskQueueStore as store} from '../../src/store/useTaskQueueStore';
const key='manus-task-queue-store',input={sessionId:'fixture',title:'Current',payload:'synthetic current',historyIsolated:true as const,reviewedHistoryRequired:true as const};
beforeEach(()=>store.setState({tasks:[],runnerEnabled:true}));afterEach(()=>{store.setState({tasks:[],runnerEnabled:true});disk.clear();});
describe('restrictive reviewed queue marker',()=>{
  it('ordinary encoding unchanged, literal marker requires isolation, exact identity cannot remove flag',()=>{
    expect(decodeQueuedRun(encodeQueuedRun('x','objective'))).toEqual({taskId:'x',text:'objective'});
    expect(decodeQueuedRun(encodeQueuedRun('x','objective',true))).toEqual({taskId:'x',text:'objective',historyIsolated:true});
    expect(decodeQueuedRun(encodeQueuedRun('x','objective',true,true))).toEqual({taskId:'x',text:'objective',historyIsolated:true,reviewedHistoryRequired:true});
    expect(()=>encodeQueuedRun('x','objective',undefined,true)).toThrow();expect(validQueueHistoryChoice(undefined,true)).toBe(false);
    for(const fields of [{reviewedHistoryRequired:true},{reviewedHistoryRequired:false,historyIsolated:true},{reviewedHistoryRequired:null,historyIsolated:true}])expect(()=>decodeQueuedRun('Manus composer payload: queued/v1\n'+JSON.stringify({taskId:'x',text:'objective',...fields}))).toThrow();
    expect(()=>store.getState().enqueueTask({...input,historyIsolated:undefined})).toThrow();const id=store.getState().enqueueTask(input),row=store.getState().tasks[0];
    expect(matchingQueuedTask([row],{...row,reviewedHistoryRequired:undefined})).toBeUndefined();store.getState().startTask(id);const running=store.getState().tasks[0];
    expect(matchingRunningTask([running],running)).toBe(running);expect(matchingRunningTask([running],{...running,reviewedHistoryRequired:undefined})).toBeUndefined();
  });
  it('real persisted pending reviewed tasks expire on hydration; no source/grant stored; ordinary pending unchanged',async()=>{
    const state=store.getState();for(const id of ['running','queued','paused'])state.enqueueTask({...input,id});state.startTask('running');state.pauseTask('paused');state.enqueueTask({id:'ordinary',sessionId:'fixture',title:'ordinary',payload:'ordinary objective'});
    const raw=disk.get(key)!;const saved=JSON.parse(raw).state.tasks;expect(saved.find((r:{id:string})=>r.id==='queued')).toMatchObject({historyIsolated:true,reviewedHistoryRequired:true,payload:input.payload});
    expect(raw).not.toMatch(/questionId|answerId|selection|grant|receipt/);store.setState({tasks:[]});disk.set(key,raw);await store.persist.rehydrate();
    expect(store.getState().tasks.filter(t=>t.reviewedHistoryRequired).map(t=>t.status)).toEqual(['failed','failed','failed']);expect(store.getState().tasks.find(t=>t.id==='ordinary')?.status).toBe('queued');
  });
  it('legacy resume/retry and visible retry refuse reviewed receipt; ordinary retry retained',()=>{
    const s=store.getState(),id=s.enqueueTask(input);s.startTask(id);s.pauseTask(id);s.resumeTask(id);expect(store.getState().tasks[0].status).toBe('failed');s.requeueTask(id);expect(store.getState().tasks[0].status).toBe('failed');expect(captureQueueRetry(store.getState(),store.getState().tasks[0])).toBeUndefined();
    const normal=s.enqueueTask({sessionId:'fixture',title:'ordinary',payload:'ordinary'});s.failTask(normal,'synthetic');expect(captureQueueRetry(store.getState(),store.getState().tasks.find(t=>t.id===normal)!)).toBeTruthy();s.requeueTask(normal);expect(store.getState().tasks.find(t=>t.id===normal)?.status).toBe('queued');
  });
});
