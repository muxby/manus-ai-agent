import type {TaskQueueItem} from '../store/useTaskQueueStore';

// The normal queue changes the exact accepted record once, from queued to
// running in startTask. A later equal-field object copy is not that record.
const immutable=['id','sessionId','title','payload','createdAt','profileId','attachmentCount','requiresLocalNote','historyIsolated'] as const;
const live=['status','attempts','updatedAt','startedAt','completedAt','error'] as const;
const allowed:ReadonlySet<string>=new Set([...immutable,...live]);
type Data=Readonly<Record<string,string|number|boolean|undefined>>;
type Snapshot=Readonly<{record:TaskQueueItem;data:Data;present:readonly string[]}>;
function snapshot(record:TaskQueueItem|undefined):Snapshot|undefined{
  try{
    if(!record||![Object.prototype,null].includes(Object.getPrototypeOf(record)))return;
    const keys=Reflect.ownKeys(record),values:Record<string,string|number|boolean|undefined>=Object.create(null),present:string[]=[];
    for(const key of keys){
      if(typeof key!=='string'||!allowed.has(key))return;
      const d=Object.getOwnPropertyDescriptor(record,key);
      if(!d?.enumerable||!Object.hasOwn(d,'value'))return;
      const value=d.value;
      if(!(value===undefined||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)))return;
      values[key]=value;present.push(key);
    }
    if(typeof values.id!=='string'||!values.id||typeof values.sessionId!=='string'||!values.sessionId||
      typeof values.title!=='string'||typeof values.payload!=='string'||!values.payload||typeof values.createdAt!=='number'||
      typeof values.updatedAt!=='number'||values.profileId!==undefined&&typeof values.profileId!=='string'||
      values.attachmentCount!==undefined||values.requiresLocalNote!==undefined||
      values.historyIsolated!==undefined&&values.historyIsolated!==true||
      values.completedAt!==undefined||values.error!==undefined)return;
    return Object.freeze({record,data:Object.freeze(values),present:Object.freeze(present.sort())});
  }catch{return;}
}
const has=(s:Snapshot,key:string)=>s.present.includes(key);
function same(a:Snapshot,b:Snapshot,keys:readonly string[]){
  return keys.every(key=>has(a,key)===has(b,key)&&Object.is(a.data[key],b.data[key]));
}
const matches=(exact:Snapshot,value:TaskQueueItem|undefined)=>{
  const read=snapshot(value);
  return !!read&&read.record===exact.record&&same(exact,read,[...immutable,...live]);
};
function find(tasks:readonly TaskQueueItem[],id:string):TaskQueueItem|undefined{
  try{
    if(!Array.isArray(tasks)||tasks.length>2048)return;
    const rows=tasks.filter(item=>Object.getOwnPropertyDescriptor(item,'id')?.value===id);
    return rows.length===1?rows[0]:undefined;
  }catch{return;}
}
export type SelectedIntegrationQueueLease=Readonly<{
  current:(tasks:readonly TaskQueueItem[])=>boolean;
  observe:(next:readonly TaskQueueItem[],prev:readonly TaskQueueItem[])=>boolean;
  runningRecord:()=>TaskQueueItem|undefined;
}>;
export function acceptSelectedIntegrationQueueRecord(initial:TaskQueueItem):SelectedIntegrationQueueLease|undefined{
  const queued=snapshot(initial);
  if(!queued||queued.data.status!=='queued'||queued.data.attempts!==0||queued.data.startedAt!==undefined)return;
  const id=queued.data.id as string;
  let exact=queued,running=false,retired=false;
  const refuse=()=>{retired=true;return false;};
  const current=(tasks:readonly TaskQueueItem[])=>!retired&&(matches(exact,find(tasks,id))||refuse());
  return Object.freeze({
    current,
    observe(next,prev){
      if(retired||!matches(exact,find(prev,id)))return refuse();
      const nextRecord=find(next,id);
      if(nextRecord===exact.record)return current(next);
      if(running||exact!==queued)return refuse();
      // Exactly one observed start of this accepted queued record. All
      // immutable accepted fields and own-field presence survive, including
      // the submitted history choice, profile and no attachment/note flags.
      const started=snapshot(nextRecord);
      if(!started||started.data.status!=='running'||started.data.attempts!==1||typeof started.data.startedAt!=='number'||
        !same(queued,started,immutable))return refuse();
      exact=started;running=true;return current(next);
    },
    runningRecord:()=>!retired&&running?exact.record:undefined,
  });
}
