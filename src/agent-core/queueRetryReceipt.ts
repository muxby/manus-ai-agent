import type {TaskQueueItem} from '../store/useTaskQueueStore';
import {composerAttachmentCount} from './composerBrief';

export const INTERRUPTED_TASK_ERROR='Task interrupted before this app session started. Rerun manually.';
export type RetryStatus='paused'|'failed'|'cancelled';
type ViewedSession=string|null|undefined;
type QueueState=Readonly<{tasks:readonly TaskQueueItem[];runnerEnabled:boolean}>;

export function queueRetryControlTitle(status:RetryStatus){return status==='paused'?'Resume task':'Mark ready to rerun';}
export function queueRetryControlLabel(status:RetryStatus,autoRun:boolean){
  return status==='paused'?(autoRun?'Resume · Auto':'Queue resume'):(autoRun?'Rerun · Auto':'Queue rerun');
}
export function queueRetryEffect(autoRun:boolean){
  return autoRun
    ? 'Auto-run is on. Queued tasks run oldest-first when ready and idle. A retry may start and switch to its saved session.'
    : 'Auto-run is off. Retrying only queues the saved task. Oldest-first execution waits until Auto-run is enabled and the agent is ready and idle.';
}
export function retryStatus(value:unknown):value is RetryStatus{
  return value==='paused'||value==='failed'||value==='cancelled';
}

// The receipt points to existing ordinary queue metadata, not a new task,
// permission or a restored private selection. No payload is presented by it.
const INVALID=Symbol('non-data field');
const fields=[
  'id','sessionId','title','payload','status','createdAt','updatedAt','startedAt',
  'completedAt','error','profileId','attachmentCount','requiresLocalNote','historyIsolated','reviewedHistoryRequired','attempts',
] as const;
type RetryField=typeof fields[number];
const names:ReadonlySet<string>=new Set(fields);
const MAX_INSPECTION_ROWS=2048; // ordinary queue cap is 100; retain bounded legacy over-cap inspection.
function field(value:unknown,key:PropertyKey):unknown{
  if(!value||typeof value!=='object')return INVALID;
  const d=Object.getOwnPropertyDescriptor(value,key);
  return d?Object.hasOwn(d,'value')?d.value:INVALID:undefined;
}
function dense(value:unknown):unknown[]|undefined{
  if(!Array.isArray(value))return;
  const count=field(value,'length');
  if(typeof count!=='number'||!Number.isSafeInteger(count)||count<0||count>MAX_INSPECTION_ROWS)return;
  const rows:unknown[]=[];
  for(let i=0;i<count;i++){
    const entry=field(value,String(i));
    if(!entry||typeof entry!=='object')return;
    rows.push(entry);
  }
  return field(value,'length')===count?rows:undefined;
}
const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v);
const optionalNumber=(v:unknown)=>v===undefined||finite(v);
const optionalString=(v:unknown)=>v===undefined||typeof v==='string';
const stringId=(v:unknown):v is string=>typeof v==='string'&&!!v&&v.length<=256;
function readOrdinary(record:unknown):Readonly<Record<RetryField,unknown>>|undefined{
  if(!record||typeof record!=='object')return;
  const proto=Object.getPrototypeOf(record);
  if(proto!==null&&proto!==Object.prototype)return;
  for(const key of Reflect.ownKeys(record)){
    const d=Object.getOwnPropertyDescriptor(record,key);
    if(typeof key!=='string'||!names.has(key)||!d?.enumerable||!Object.hasOwn(d,'value'))return;
  }
  const value=Object.fromEntries(fields.map(key=>[key,field(record,key)])) as Record<RetryField,unknown>;
  if(Object.values(value).includes(INVALID)||!stringId(value.id)||!stringId(value.sessionId)||
    typeof value.title!=='string'||typeof value.payload!=='string'||!value.payload.trim()||
    !retryStatus(value.status)||!finite(value.createdAt)||!finite(value.updatedAt)||
    !optionalNumber(value.startedAt)||!optionalNumber(value.completedAt)||!optionalString(value.error)||
    !optionalString(value.profileId)||value.attachmentCount!==undefined||
    !(value.requiresLocalNote===undefined||value.requiresLocalNote===false)||
    !(value.historyIsolated===undefined||value.historyIsolated===true)||value.reviewedHistoryRequired!==undefined||
    typeof value.attempts!=='number'||!Number.isSafeInteger(value.attempts)||value.attempts<0)return;
  return Object.freeze(value);
}
function exactIndex(rows:readonly unknown[],id:string):number|undefined{
  let match=-1;
  for(let i=0;i<rows.length;i++){
    const raw=field(rows[i],'id');
    if(!stringId(raw))return;
    if(raw===id){if(match>=0)return;match=i;}
  }
  return match>=0?match:undefined;
}
/** Actual unique saved destination and the currently viewed workspace.
 * All-session view is an explicit null selection, not a missing prop. */
export function queueRetryOwnerRecord(state:unknown,viewedSession:ViewedSession,targetSession:string):object|undefined{
  try{
    if(viewedSession===undefined||!stringId(targetSession)||field(state,'view')!=='workspace'||
      field(state,'currentSessionId')!==viewedSession||(viewedSession!==null&&viewedSession!==targetSession))return;
    const sessions=dense(field(state,'sessions'));
    if(!sessions)return;
    const index=exactIndex(sessions,targetSession);
    const record=index===undefined?undefined:sessions[index];
    return record&&typeof record==='object'?record:undefined;
  }catch{return;}
}
export function queueRetryOwnerMatches(state:unknown,viewedSession:ViewedSession,targetSession:string):boolean{
  return !!queueRetryOwnerRecord(state,viewedSession,targetSession);
}

export type QueueRetryReceipt=Readonly<{
  tasks:readonly TaskQueueItem[];ordered:readonly unknown[];record:TaskQueueItem;index:number;
  taskId:string;sessionId:string;title:string;status:RetryStatus;runnerEnabled:boolean;
  values:Readonly<Record<RetryField,unknown>>;
}>;
const minted=new WeakSet<QueueRetryReceipt>();

export function captureQueueRetry(state:QueueState,record:TaskQueueItem):QueueRetryReceipt|undefined{
  try{
    const tasks=field(state,'tasks'),runnerEnabled=field(state,'runnerEnabled'),rows=dense(tasks);
    const values=readOrdinary(record);
    if(!Array.isArray(tasks)||!rows||!values||typeof runnerEnabled!=='boolean')return;
    const {id,sessionId,title,status,payload}=values;
    if(!stringId(id)||!stringId(sessionId)||typeof title!=='string'||!retryStatus(status)||typeof payload!=='string')return;
    const index=exactIndex(rows,id);
    if(index===undefined||rows[index]!==record||field(state,'tasks')!==tasks||field(state,'runnerEnabled')!==runnerEnabled)return;
    // Malformed/legacy private envelopes refuse rather than relying on the
    // older presentation count's catch-and-return-false behavior.
    if(composerAttachmentCount(payload)!==0)return;
    const receipt:QueueRetryReceipt=Object.freeze({tasks,ordered:Object.freeze(rows),record,index,taskId:id,sessionId,title,status,runnerEnabled,values});
    minted.add(receipt);
    return matchesQueueRetry(state,receipt)?receipt:undefined;
  }catch{return;}
}
export function consumeQueueRetry(receipt:QueueRetryReceipt){return minted.delete(receipt);}
export function matchesQueueRetry(state:QueueState,receipt:QueueRetryReceipt):boolean{
  try{
    if(!minted.has(receipt)||field(state,'tasks')!==receipt.tasks||field(state,'runnerEnabled')!==receipt.runnerEnabled)return false;
    const rows=dense(receipt.tasks),values=readOrdinary(receipt.record);
    return !!rows&&!!values&&rows.length===receipt.ordered.length&&rows.every((row,index)=>row===receipt.ordered[index])&&
      exactIndex(rows,receipt.taskId)===receipt.index&&rows[receipt.index]===receipt.record&&
      fields.every(key=>values[key]===receipt.values[key])&&field(state,'tasks')===receipt.tasks&&
      field(state,'runnerEnabled')===receipt.runnerEnabled;
  }catch{return false;}
}

/** Pure next list; retain insertion position, attempts, objective, and the
 * older resume/rerun timestamp semantics. No store write or capability use. */
export function reviewedQueueRetryTasks(state:QueueState,receipt:QueueRetryReceipt,now:number):TaskQueueItem[]|undefined{
  try{
    if(!Number.isFinite(now)||!matchesQueueRetry(state,receipt))return;
    const rows=dense(receipt.tasks);
    if(!rows||!matchesQueueRetry(state,receipt))return;
    const next:TaskQueueItem[]=[];
    for(const row of rows)next.push(row as TaskQueueItem);
    next[receipt.index]=receipt.status==='paused'
      ? {...receipt.record,status:'queued',updatedAt:now,error:undefined}
      : {...receipt.record,status:'queued',updatedAt:now,error:undefined,completedAt:undefined};
    if(!matchesQueueRetry(state,receipt))return;
    return next;
  }catch{return;}
}
