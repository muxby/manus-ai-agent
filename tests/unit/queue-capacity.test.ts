import {afterAll,afterEach,beforeEach,expect,it,vi} from 'vitest';

const storage=vi.hoisted(()=>{
  const data=new Map<string,string>();
  const setItem=vi.fn((key:string,value:string)=>{data.set(key,value);});
  vi.stubGlobal('localStorage',{getItem:(key:string)=>data.get(key)??null,setItem,
    removeItem:(key:string)=>{data.delete(key);}});
  return {data,setItem};
});
import {useTaskQueueStore,type TaskQueueItem} from '../../src/store/useTaskQueueStore';
import {MAX_QUEUE_RECORDS,queueCapacityMessage,queueHasSubmissionRoom,insertQueuedTask,
  QueueSubmissionRefusal,nextReadyQueuedTask,matchingQueuedTask} from '../../src/agent-core/queueDispatch';
import {attachmentFiles,revokeAttachmentFiles,stageAttachmentFiles} from '../../src/tools/attachments';
import {revokeTaskMemoryNote,stageMemoryNote,taskMemoryNote} from '../../src/tools/memoryNotes';
import {useWorkspaceIndexStore} from '../../src/store/useWorkspaceIndexStore';

const session='queue-capacity-fixture';
const snapshot=()=>useTaskQueueStore.getState().tasks;
const persisted=()=>storage.data.get('manus-task-queue-store');
const enqueue=(id:string,attachmentCount?:number)=>useTaskQueueStore.getState().enqueueTask({
  id,sessionId:session,title:id,payload:'Synthetic objective '+id,attachmentCount,
});
const ready={runnerEnabled:true,runnerReady:true,streamReady:true,isRunning:false,hasActiveTask:false};
const rawRow=(id:string,status:TaskQueueItem['status']='queued'):TaskQueueItem=>({
  id,sessionId:session,title:id,payload:'Synthetic objective '+id,status,
  createdAt:1,updatedAt:1,attempts:0,
});

beforeEach(()=>{
  storage.data.clear();
  storage.setItem.mockClear();
  useTaskQueueStore.setState({tasks:[],runnerEnabled:false});
});
afterEach(()=>{
  revokeAttachmentFiles(session,'oldest');
  useTaskQueueStore.setState({tasks:[]});
});
afterAll(()=>vi.unstubAllGlobals());

it.each(['queued','running','paused'] as const)('refuses a 101st submission without losing the oldest %s accepted task',status=>{
  enqueue('oldest',status==='paused'?undefined:1);
  const file=new File(['SYNTHETIC_CONTENT_NEVER_SENT'],'retained.txt',{type:'text/plain'});
  if(status!=='paused')expect(stageAttachmentFiles(session,'oldest',[file])).toBe(true);
  if(status==='running')useTaskQueueStore.getState().startTask('oldest');
  if(status==='paused')useTaskQueueStore.getState().pauseTask('oldest');
  for(let index=1;index<MAX_QUEUE_RECORDS-1;index++)enqueue('pending-'+index);
  // The caller's earlier observation of one remaining slot is not a
  // reservation; a different accepted task can consume that slot.
  expect(queueHasSubmissionRoom(snapshot())).toBe(true);
  enqueue('last-accepted');
  const before=snapshot(),bytes=persisted(),writes=storage.setItem.mock.calls.length;
  expect(before).toHaveLength(MAX_QUEUE_RECORDS);
  expect(queueHasSubmissionRoom(before)).toBe(false);
  expect(()=>enqueue('refused')).toThrow(queueCapacityMessage);
  expect(snapshot()).toBe(before);
  expect(persisted()).toBe(bytes);
  expect(storage.setItem).toHaveBeenCalledTimes(writes);
  expect(snapshot().at(-1)).toMatchObject({id:'oldest',status});
  expect(snapshot().find(row=>row.id==='refused')).toBeUndefined();
  if(status!=='paused')expect(attachmentFiles(session,'oldest')).toEqual([file]);
  expect(persisted()).not.toContain('SYNTHETIC_CONTENT_NEVER_SENT');
});

it('evicts only the oldest terminal history and preserves the relative position and references of all protected rows',()=>{
  for(let index=0;index<MAX_QUEUE_RECORDS;index++)enqueue('task-'+index);
  const store=useTaskQueueStore.getState();
  store.startTask('task-0');
  store.pauseTask('task-1');
  store.completeTask('task-2');
  store.failTask('task-4','Synthetic failure');
  store.cancelTask('task-7');
  const old=snapshot();
  expect(queueHasSubmissionRoom(old)).toBe(true);
  enqueue('newly-accepted');
  const rows=snapshot();
  expect(rows).toHaveLength(MAX_QUEUE_RECORDS);
  expect(rows[0].id).toBe('newly-accepted');
  expect(rows.slice(1)).toEqual(old.filter(row=>row.id!=='task-2'));
  expect(rows.slice(1).every(row=>row===old.find(original=>original.id===row.id))).toBe(true);
  expect(rows.at(-1)).toMatchObject({id:'task-0',status:'running'});
  expect(rows.at(-2)).toMatchObject({id:'task-1',status:'paused'});
  expect(nextReadyQueuedTask(rows,ready)?.id).toBe('task-3');
  expect(matchingQueuedTask(rows,rows[0])).toBeUndefined();
  expect(JSON.parse(persisted()!).state.tasks).toEqual(JSON.parse(JSON.stringify(rows)));
  // Further accepted tasks evict the next oldest terminal history only,
  // never the three older protected/running/paused/queued records.
  enqueue('newer-accepted');
  expect(snapshot().slice(1)).toEqual(rows.filter(row=>row.id!=='task-4'));
});

it('does not replace a pending or terminal task when the exact task ID already exists',()=>{
  enqueue('oldest',1);
  const original=new File(['SYNTHETIC'],'original.txt',{type:'text/plain'});
  expect(stageAttachmentFiles(session,'oldest',[original])).toBe(true);
  enqueue('terminal');
  useTaskQueueStore.getState().cancelTask('terminal');
  const before=snapshot(),bytes=persisted(),writes=storage.setItem.mock.calls.length;
  for(const id of ['oldest','terminal']){
    expect(()=>enqueue(id)).toThrow(QueueSubmissionRefusal);
    expect(snapshot()).toBe(before);
    expect(persisted()).toBe(bytes);
  }
  expect(storage.setItem).toHaveBeenCalledTimes(writes);
  expect(attachmentFiles(session,'oldest')).toEqual([original]);
});

it('preserves an already over-limit pending persisted queue until real terminal records make room',async()=>{
  // Explicit synthetic older persistence, deliberately above the normal cap.
  const original=Array.from({length:101},(_,i)=>rawRow('persisted-'+(100-i),i===100?'paused':'queued'));
  storage.data.set('manus-task-queue-store',JSON.stringify({version:0,state:{tasks:original,runnerEnabled:false}}));
  await useTaskQueueStore.persist.rehydrate();
  const restored=snapshot();
  expect(restored).toEqual(original);
  const bytes=persisted();
  expect(()=>enqueue('blocked-101')).toThrow(queueCapacityMessage);
  expect(snapshot()).toBe(restored);
  expect(persisted()).toBe(bytes);
  const store=useTaskQueueStore.getState();
  store.cancelTask('persisted-10');
  expect(()=>enqueue('blocked-100')).toThrow(queueCapacityMessage);
  store.cancelTask('persisted-20');
  const before=snapshot();
  enqueue('accepted-with-space');
  expect(snapshot()).toHaveLength(MAX_QUEUE_RECORDS);
  expect(snapshot()[0].id).toBe('accepted-with-space');
  expect(snapshot().slice(1)).toEqual(before.filter(row=>!['persisted-10','persisted-20'].includes(row.id)));
  expect(snapshot().at(-1)?.id).toBe('persisted-0');
  expect(nextReadyQueuedTask(snapshot(),ready)?.id).toBe('persisted-1');
  // Resume remains ordinary FIFO, with the paused oldest accepted task
  // restored in its original position rather than moved or dropped.
  store.resumeTask('persisted-0');
  expect(nextReadyQueuedTask(snapshot(),ready)?.id).toBe('persisted-0');
});

it('does not silently discard a malformed unknown persisted status under pressure',()=>{
  const protectedRows=Array.from({length:99},(_,i)=>rawRow('protected-'+i));
  const malformed={...rawRow('unknown'),status:'future-state'} as unknown as TaskQueueItem;
  const old=[...protectedRows,malformed];
  expect(queueHasSubmissionRoom(old)).toBe(false);
  expect(()=>insertQueuedTask(old,rawRow('refused'))).toThrow(queueCapacityMessage);
  const terminal=rawRow('terminal','completed');
  const admissible=[...protectedRows.slice(1),terminal,malformed];
  const inserted=insertQueuedTask(admissible,rawRow('new'));
  expect(inserted).toHaveLength(MAX_QUEUE_RECORDS);
  expect(inserted.slice(1)).toEqual([...protectedRows.slice(1),malformed]);
  expect(inserted.at(-1)).toBe(malformed);
});

it('clears only explicitly scoped terminal history, retaining order, unknown states and pending file/note grants',()=>{
  const other='queue-clear-other';
  const row=(owner:string,id:string,status:TaskQueueItem['status']='queued'):TaskQueueItem=>({...rawRow(id,status),sessionId:owner});
  const rows=[
    row(session,'a-done','completed'),row(other,'b-failed','failed'),
    {...row(session,'a-file','running'),attachmentCount:1},
    {...row(other,'b-note','queued'),requiresLocalNote:true},
    row(session,'a-failed','failed'),row(other,'b-done','completed'),
    {...row(session,'a-unknown'),status:'future-state'} as unknown as TaskQueueItem,
    {...row(other,'b-unknown'),status:'COMPLETED'} as unknown as TaskQueueItem,
    row(session,'a-stopped','cancelled'),row(other,'b-stopped','cancelled'),
    {...row(other,'b-file','queued'),attachmentCount:1},
    row(session,'a-paused','paused'),row(other,'b-paused','paused'),
    row(session,'a-queued'),
  ];
  useTaskQueueStore.setState({tasks:rows,runnerEnabled:false});
  const fileA=new File(['SYNTHETIC FILE A NEVER SENT'],'a.txt',{type:'text/plain'});
  const fileB=new File(['SYNTHETIC FILE B NEVER SENT'],'b.txt',{type:'text/plain'});
  const index=useWorkspaceIndexStore.getState();
  const priorDocuments=index.documents;
  try {
    expect(stageAttachmentFiles(session,'a-file',[fileA])).toBe(true);
    expect(stageAttachmentFiles(other,'b-file',[fileB])).toBe(true);
    const noteId=index.saveMemoryNote('Queue fixture note','SYNTHETIC NOTE NEVER SENT');
    const note=useWorkspaceIndexStore.getState().documents.find(item=>item.id===noteId)!;
    expect(stageMemoryNote(other,'b-note',note)).toBe(true);
    const lease=taskMemoryNote(other,'b-note');
    expect(lease).toBeDefined();
    const assertPreserved=(expected:TaskQueueItem[])=>{
      expect(snapshot()).toEqual(expected);
      expect(snapshot().every((task,i)=>task===expected[i])).toBe(true);
      expect(useTaskQueueStore.getState().runnerEnabled).toBe(false);
      expect(JSON.parse(persisted()!).state).toMatchObject({tasks:expected,runnerEnabled:false});
      expect(attachmentFiles(session,'a-file')).toEqual([fileA]);
      expect(attachmentFiles(other,'b-file')).toEqual([fileB]);
      expect(taskMemoryNote(other,'b-note')).toEqual(lease);
      expect(persisted()).not.toContain('NEVER SENT');
    };
    const store=useTaskQueueStore.getState();
    store.clearFinished({kind:'session',sessionId:session});
    const scoped=rows.filter(task=>!['a-done','a-failed','a-stopped'].includes(task.id));
    assertPreserved(scoped);
    // A no-op session scope must never become an implicit global clear.
    store.clearFinished({kind:'session',sessionId:''});
    assertPreserved(scoped);
    store.clearFinished({kind:'session',sessionId:session});
    assertPreserved(scoped);
    store.clearFinished({kind:'all-sessions'});
    assertPreserved(scoped.filter(task=>!['b-done','b-failed','b-stopped'].includes(task.id)));
  } finally {
    revokeAttachmentFiles(session,'a-file');
    revokeAttachmentFiles(other,'b-file');
    revokeTaskMemoryNote(other,'b-note');
    useWorkspaceIndexStore.setState({documents:priorDocuments});
  }
});
