import {afterAll,afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const fixture=vi.hoisted(()=>{
  const data=new Map<string,string>();
  const counts={writes:0};
  vi.stubGlobal('localStorage',{getItem:(key:string)=>data.get(key)??null,
    setItem:(key:string,value:string)=>{counts.writes++;data.set(key,value);},removeItem:(key:string)=>data.delete(key)});
  return {data,counts};
});
import {useTaskQueueStore,type TaskQueueItem,type TaskQueueStatus} from '../../src/store/useTaskQueueStore';
import {encodeComposerBrief} from '../../src/agent-core/composerBrief';
import {
  captureQueueRetry,matchesQueueRetry,queueRetryOwnerMatches,queueRetryOwnerRecord,reviewedQueueRetryTasks,
  INTERRUPTED_TASK_ERROR,queueRetryEffect,
} from '../../src/agent-core/queueRetryReceipt';

const owner='retry-owner',key='manus-task-queue-store';
const row=(status:TaskQueueStatus='failed',extra:Partial<TaskQueueItem>={}):TaskQueueItem=>({
  id:'retry-task',sessionId:owner,title:'Synthetic recovery task',
  payload:'Synthetic garden objective.',status,createdAt:100,updatedAt:200,
  startedAt:150,completedAt:200,error:INTERRUPTED_TASK_ERROR,attempts:2,...extra,
});
const current=()=>useTaskQueueStore.getState();
function seed(task:TaskQueueItem){
  const other=row('completed',{id:'older-other-task',sessionId:'other'});
  useTaskQueueStore.setState({tasks:[task,other],runnerEnabled:false});
  const before=current(),receipt=captureQueueRetry(before,task);
  if(!receipt)throw Error('Expected ordinary retry receipt');
  return {before,receipt,other};
}
beforeEach(()=>{
  useTaskQueueStore.setState({tasks:[],runnerEnabled:false});fixture.counts.writes=0;
});
afterEach(()=>{
  useTaskQueueStore.setState({tasks:[],runnerEnabled:false});
  fixture.data.clear();vi.restoreAllMocks();
});

afterAll(()=>{vi.unstubAllGlobals();});

describe('current ordinary task retry receipt and local store CAS',()=>{
  it.each(['paused','failed','cancelled'] as const)('preserves the accepted %s row, position, attempts and original objective',status=>{
    vi.spyOn(Date,'now').mockReturnValue(345);
    const task=row(status),{before,receipt,other}=seed(task);
    expect(matchesQueueRetry(before,receipt)).toBe(true);
    const projected=reviewedQueueRetryTasks(before,receipt,345)!;
    expect(projected[0]).toEqual({...task,status:'queued',updatedAt:345,error:undefined,
      ...(status==='paused'?{}:{completedAt:undefined})});
    expect(projected[1]).toBe(other);expect(current()).toBe(before);
    const writes=fixture.counts.writes;
    expect(current().retryFromUi(receipt,()=>true)).toBe(true);
    expect(current().tasks).toEqual(projected);expect(current().tasks[1]).toBe(other);
    expect(current().runnerEnabled).toBe(false);expect(fixture.counts.writes).toBe(writes+1);
    const persisted=JSON.parse(fixture.data.get(key)!).state;
    expect(persisted.runnerEnabled).toBe(false);
    expect(persisted.tasks[0]).toMatchObject({id:task.id,sessionId:task.sessionId,payload:task.payload,attempts:2,status:'queued'});
    // Even an exact synthetic restore after the write cannot reuse this
    // consumed one-shot store receipt; a new UI gesture needs a new one.
    useTaskQueueStore.setState({tasks:before.tasks,runnerEnabled:false});
    const restored=current(),afterRestore=fixture.counts.writes;
    expect(restored.retryFromUi(receipt,()=>true)).toBe(false);
    expect(current()).toBe(restored);expect(fixture.counts.writes).toBe(afterRestore);
  });
  it('never mints a UI receipt for private, malformed, duplicate or changed/nonterminal records',()=>{
    const invalid=[
      row('failed',{requiresLocalNote:true}),row('paused',{attachmentCount:1}),
      row('cancelled',{payload:encodeComposerBrief({objective:'Synthetic garden task',context:'Fixture',attachmentCount:1})}),
      row('failed',{payload:'Manus composer payload: agent-brief/v1\n{invalid'}),
      row('queued'),row('running'),row('completed'),row('failed',{attempts:-1}),
      row('failed',{payload:''}),{...row(),unreviewedLegacyField:'fixture'},
    ];
    for(const task of invalid){
      expect(captureQueueRetry({tasks:[task],runnerEnabled:false},task)).toBeUndefined();
    }
    const task=row();
    expect(captureQueueRetry({tasks:[task,{...task}],runnerEnabled:false},task)).toBeUndefined();
    expect(captureQueueRetry({tasks:[{...task}],runnerEnabled:false},task)).toBeUndefined();
    const sparse=[task];sparse.length=2;
    expect(captureQueueRetry({tasks:sparse,runnerEnabled:false},task)).toBeUndefined();
    let reads=0;
    const bad=row('failed',{id:'other-id'});
    Object.defineProperty(bad,'id',{get(){reads++;return 'other-id';}});
    expect(captureQueueRetry({tasks:[task,bad],runnerEnabled:false},task)).toBeUndefined();
    expect(reads).toBe(0);
    Object.defineProperty(task,'payload',{get(){reads++;return 'Synthetic changed payload.';}});
    expect(captureQueueRetry({tasks:[task],runnerEnabled:false},task)).toBeUndefined();
    expect(reads).toBe(0);
  });
  it('refuses exact source replacements, runner changes, duplicate IDs and in-place field changes before any write',()=>{
    const changes:Array<(task:TaskQueueItem)=>void>=[
      task=>useTaskQueueStore.setState({tasks:[{...task}]}),
      (task:TaskQueueItem)=>useTaskQueueStore.setState({tasks:[task,{...task}]}),
      ()=>useTaskQueueStore.setState({runnerEnabled:true}),
      (task:TaskQueueItem)=>{task.status='running';},
      (task:TaskQueueItem)=>{task.payload='A changed synthetic objective.';},
    ];
    for(const replace of changes){
      const task=row(),{receipt}=seed(task);replace(task);
      const before=current(),bytes=fixture.data.get(key),writes=fixture.counts.writes;
      expect(before.retryFromUi(receipt,()=>true)).toBe(false);
      expect(current()).toBe(before);expect(fixture.data.get(key)).toBe(bytes);expect(fixture.counts.writes).toBe(writes);
    }
    const task=row(),{receipt,before}=seed(task),writes=fixture.counts.writes;
    expect(before.retryFromUi(receipt,()=>false)).toBe(false);
    expect(current()).toBe(before);expect(fixture.counts.writes).toBe(writes);
  });
  it('refuses a reentrant UI ownership check after the proposed next row was computed',()=>{
    const task=row(),{receipt,before}=seed(task);
    let calls=0;
    expect(before.retryFromUi(receipt,()=>{
      if(++calls===2){
        useTaskQueueStore.setState({runnerEnabled:true});
        useTaskQueueStore.setState({runnerEnabled:false});
      }
      return true;
    })).toBe(false);
    expect(calls).toBe(2);expect(current().tasks).toBe(before.tasks);
    expect(current().runnerEnabled).toBe(false);expect(task.status).toBe('failed');
    const another=row(),again=seed(another);
    let checked=0;const writes=fixture.counts.writes;
    expect(again.before.retryFromUi(again.receipt,()=>{
      if(++checked===2)another.payload='Changed during the last synthetic owner check.';
      return true;
    })).toBe(false);
    expect(current().tasks[0]).toBe(another);expect(another.status).toBe('failed');expect(fixture.counts.writes).toBe(writes);

    // Preserve an unrelated same-array row replacement too. A precomputed
    // next list cannot overwrite intervening changes elsewhere in the queue.
    const third=row(),sibling=seed(third),replacement={...sibling.other,title:'Different synthetic row'};
    let seen=0;const finalWrites=fixture.counts.writes;
    expect(sibling.before.retryFromUi(sibling.receipt,()=>{
      if(++seen===2)sibling.before.tasks[1]=replacement;
      return true;
    })).toBe(false);
    expect(current().tasks[0]).toBe(third);expect(current().tasks[1]).toBe(replacement);
    expect(third.status).toBe('failed');expect(fixture.counts.writes).toBe(finalWrites);
  });
  it('requires an explicit current workspace view and a unique saved destination, including all-sessions scope',()=>{
    const sessions=[{id:owner},{id:'other'}];
    const state={view:'workspace',currentSessionId:owner,sessions};
    expect(queueRetryOwnerMatches(state,owner,owner)).toBe(true);
    expect(queueRetryOwnerRecord(state,owner,owner)).toBe(sessions[0]);
    const replacement={...sessions[0]};
    expect(queueRetryOwnerRecord({...state,sessions:[replacement,sessions[1]]},owner,owner)).toBe(replacement);
    expect(queueRetryOwnerMatches(state,undefined,owner)).toBe(false);
    expect(queueRetryOwnerMatches(state,null,owner)).toBe(false);
    expect(queueRetryOwnerMatches(state,owner,'other')).toBe(false);
    expect(queueRetryOwnerMatches({...state,view:'settings'},owner,owner)).toBe(false);
    expect(queueRetryOwnerMatches({...state,sessions:[...sessions,{id:owner}]},owner,owner)).toBe(false);
    expect(queueRetryOwnerMatches({...state,sessions:[{id:'other'}]},owner,owner)).toBe(false);
    const all={...state,currentSessionId:null};
    expect(queueRetryOwnerMatches(all,null,'other')).toBe(true);
    expect(queueRetryOwnerMatches(all,null,'missing')).toBe(false);
    expect(queueRetryEffect(true)).toContain('may start and switch to its saved session');
    expect(queueRetryEffect(false)).toContain('Retrying only queues');
  });
});

it('the ordinary visible retry keeps the accepted inbound-history choice and refuses a changed or malformed one',async()=>{
  const isolated=row('cancelled',{historyIsolated:true}),first=seed(isolated);
  expect(first.before.retryFromUi(first.receipt,()=>true)).toBe(true);
  expect(current().tasks[0]).toMatchObject({id:isolated.id,payload:isolated.payload,historyIsolated:true,status:'queued'});
  const persisted=fixture.data.get(key)!;
  useTaskQueueStore.setState({tasks:[]});
  fixture.data.set(key,persisted);
  await useTaskQueueStore.persist.rehydrate();
  expect(current().tasks[0]).toMatchObject({id:isolated.id,historyIsolated:true,status:'queued'});
  const changed=row('failed',{historyIsolated:true}),receipt=seed(changed).receipt;
  delete changed.historyIsolated;
  const before=current(),writes=fixture.counts.writes;
  expect(before.retryFromUi(receipt,()=>true)).toBe(false);
  expect(current()).toBe(before);expect(fixture.counts.writes).toBe(writes);
  for(const marker of [false,null,'true',1]){
    const bad=row('failed',{historyIsolated:marker as unknown as true});
    expect(captureQueueRetry({tasks:[bad],runnerEnabled:false},bad)).toBeUndefined();
  }
});
