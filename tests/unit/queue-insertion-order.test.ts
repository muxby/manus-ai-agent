import {afterEach,expect,it,vi} from 'vitest';
const fixture=vi.hoisted(()=>{
  const values=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}});
  return values;
});
import {useTaskQueueStore} from '../../src/store/useTaskQueueStore';
import {nextReadyQueuedTask,matchingQueuedTask} from '../../src/agent-core/queueDispatch';
const ready={runnerEnabled:true,runnerReady:true,streamReady:true,isRunning:false,hasActiveTask:false};
afterEach(()=>{
  useTaskQueueStore.setState({tasks:[],runnerEnabled:true});
  fixture.clear();vi.restoreAllMocks();vi.unstubAllGlobals();
});

it('actual newest-first queue insertion order resolves equal Date.now timestamps oldest-first, including the persisted order',async()=>{
  vi.spyOn(Date,'now').mockReturnValue(1000);
  const {enqueueTask}=useTaskQueueStore.getState();
  for(const id of ['first','second','third'])enqueueTask({id,sessionId:'fixture',title:id,payload:'synthetic '+id});
  const rows=useTaskQueueStore.getState().tasks;
  expect(rows.map(t=>[t.id,t.createdAt])).toEqual([['third',1000],['second',1000],['first',1000]]);
  expect(nextReadyQueuedTask(rows,ready)?.id).toBe('first');
  expect(matchingQueuedTask(rows,rows[0])).toBeUndefined();
  expect(matchingQueuedTask(rows,rows[2])?.id).toBe('first');
  // The persist envelope retains the newest-first insertion order even
  // when all timestamps are identical. Selection is not by task ID.
  const persisted=JSON.parse(fixture.get('manus-task-queue-store')!).state.tasks;
  expect(nextReadyQueuedTask(persisted,ready)?.id).toBe('first');
  useTaskQueueStore.getState().cancelTask('first');
  expect(nextReadyQueuedTask(useTaskQueueStore.getState().tasks,ready)?.id).toBe('second');
  useTaskQueueStore.getState().startTask('second');
  useTaskQueueStore.getState().completeTask('second');
  expect(nextReadyQueuedTask(useTaskQueueStore.getState().tasks,ready)?.id).toBe('third');
});


it('real queue insertion order is FIFO through wall-clock rollback, persisted hydration and later resume',async()=>{
  const clock=vi.spyOn(Date,'now').mockReturnValue(1000);
  const {enqueueTask}=useTaskQueueStore.getState();
  enqueueTask({id:'first',sessionId:'fixture',title:'Older accepted task',payload:'synthetic first'});
  clock.mockReturnValue(500);
  enqueueTask({id:'second',sessionId:'fixture',title:'Later accepted task',payload:'synthetic second'});
  clock.mockReturnValue(750);
  enqueueTask({id:'third',sessionId:'fixture',title:'Latest accepted task',payload:'synthetic third'});
  const persisted=fixture.get('manus-task-queue-store')!;
  const order=[['third',750],['second',500],['first',1000]];
  expect(JSON.parse(persisted).state.tasks.map((t:{id:string;createdAt:number})=>[t.id,t.createdAt])).toEqual(order);
  // Emulate actual reload of the persisted queue, not a reordered synthetic array.
  useTaskQueueStore.setState({tasks:[]});
  fixture.set('manus-task-queue-store',persisted);
  await useTaskQueueStore.persist.rehydrate();
  let rows=useTaskQueueStore.getState().tasks;
  expect(rows.map(t=>[t.id,t.createdAt])).toEqual(order);
  expect(nextReadyQueuedTask(rows,ready)?.id).toBe('first');
  expect(matchingQueuedTask(rows,rows[0])).toBeUndefined();
  expect(matchingQueuedTask(rows,rows[1])).toBeUndefined();
  expect(matchingQueuedTask(rows,rows[2])?.id).toBe('first');
  // Queue state changes map records in place, preserving insertion order.
  useTaskQueueStore.getState().pauseTask('first');
  expect(nextReadyQueuedTask(useTaskQueueStore.getState().tasks,ready)?.id).toBe('second');
  useTaskQueueStore.getState().resumeTask('first');
  expect(nextReadyQueuedTask(useTaskQueueStore.getState().tasks,ready)?.id).toBe('first');
  useTaskQueueStore.getState().cancelTask('first');
  expect(nextReadyQueuedTask(useTaskQueueStore.getState().tasks,ready)?.id).toBe('second');
  useTaskQueueStore.getState().startTask('second');
  expect(nextReadyQueuedTask(useTaskQueueStore.getState().tasks,{...ready,isRunning:true})).toBeUndefined();
  useTaskQueueStore.getState().completeTask('second');
  rows=useTaskQueueStore.getState().tasks;
  expect(nextReadyQueuedTask(rows,ready)?.id).toBe('third');
  expect(matchingQueuedTask(rows,rows[0])?.id).toBe('third');
});
