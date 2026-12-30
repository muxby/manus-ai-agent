import { writeWhileEnrolled } from './retainedLocalWrite';
import type { AuditLog } from '../../db/schema';

const ENABLED='manus-local-audit/enrollment-v1', CACHE='manus-local-audit/events-v1';
const MAX_EVENTS=200, MAX_AGE=7*86400000, MAX_ENCODED=64000;
const uuid=(v:unknown):v is string=>typeof v==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const kind=['tool_execution_start','tool_execution_end','network:blocked','fs:blocked'] as const;
const actors=['agent','manual-workflow','user','system','other'] as const;
type Kind=typeof kind[number]; type Actor=typeof actors[number];
export type DurableAuditRow={id:string;at:number;event:Kind;actor:Actor;result?:'ok'|'failed';reason?:'permission_not_granted'|'cancelled'};
export type DurableAuditView={enabled:boolean;available:boolean;partial?:true;rows:DurableAuditRow[]};
// Volatile health only. Never block a pending tool or retain the dropped payload.
let writeGap=false;
const listeners=new EventTarget();
export function subscribeDurableAudit(handler:()=>void):()=>void {
  listeners.addEventListener('change',handler);
  if(typeof window!=='undefined')window.addEventListener('storage',handler);
  return ()=>{listeners.removeEventListener('change',handler);if(typeof window!=='undefined')window.removeEventListener('storage',handler);};
}
const notify=()=>listeners.dispatchEvent(new Event('change'));
function checked(row:DurableAuditRow,now:number):DurableAuditRow|undefined{
  if(!row||!uuid(row.id)||!Number.isSafeInteger(row.at)||row.at>now||row.at<=now-MAX_AGE
    ||!kind.includes(row.event)||!actors.includes(row.actor))return;
  const r:DurableAuditRow={id:row.id,at:row.at,event:row.event,actor:row.actor};
  if(row.event==='tool_execution_end'&&(row.result==='ok'||row.result==='failed'))r.result=row.result;
  if(r.result==='failed' && (row.reason==='permission_not_granted'||row.reason==='cancelled'))r.reason=row.reason;
  return r;
}
function rows(store:Storage,enrollment:string,now:number):DurableAuditRow[]{
  const raw=store.getItem(CACHE);
  if(raw===null)return [];
  try{
    if(raw.length>MAX_ENCODED)throw Error();
    const box=JSON.parse(raw);
    if(box?.schema!==1||box.enrollment!==enrollment||!Array.isArray(box.rows)||box.rows.length>MAX_EVENTS)throw Error();
    const records:DurableAuditRow[]=[],ids=new Set<string>();
    for(const value of box.rows){
      const row=checked(value,now);
      if(row&&!ids.has(row.id)){ids.add(row.id);records.push(row);}
    }
    const clean=JSON.stringify({schema:1,enrollment,rows:records});
    if(!records.length)store.removeItem(CACHE);
    else if(raw!==clean && !writeWhileEnrolled(store,ENABLED,CACHE,enrollment,clean))return [];
    return records;
  }catch{store.removeItem(CACHE);return [];}
}
export function readDurableAudit():DurableAuditView {
  try {
    const store=globalThis.localStorage,enrollment=store.getItem(ENABLED);
    if(!uuid(enrollment)){if(store.getItem(CACHE)!==null)store.removeItem(CACHE);return {enabled:false,available:true,rows:[]};}
    return {enabled:true,available:true,...(writeGap?{partial:true as const}:{}),rows:rows(store,enrollment,Date.now()).reverse()};
  }catch{return {enabled:false,available:false,rows:[]};}
}
export function setDurableAudit(enabled:boolean):boolean {
  try{
    const store=globalThis.localStorage;
    if(enabled){
      if(!uuid(store.getItem(ENABLED))){store.removeItem(CACHE);store.setItem(ENABLED,crypto.randomUUID());writeGap=false;}
    }else{
      store.removeItem(ENABLED);store.removeItem(CACHE);writeGap=false;
    }
    notify();return readDurableAudit().enabled===enabled;
  }catch{return false;}
}
/** Call only for actual AuditService singleton writes, after its allow-list.
 * Project again before persistence. A storage failure cannot fail a tool call. */
export function recordDurableAudit(log:Readonly<AuditLog>):void{
  let enrolled=false;
  try{
    const store=globalThis.localStorage;
    const enrollment=store.getItem(ENABLED);
    if(!uuid(enrollment))return;
    enrolled=true;
    const now=Date.now(),row=checked({
      id:log.id,at:log.timestamp,actor:log.actor as Actor,event:log.event_type as Kind,
      ...(log.details?.reason==='permission_not_granted'||log.details?.reason==='cancelled'?{reason:log.details.reason}:{}),
      ...(log.event_type==='tool_execution_end' && typeof log.success==='boolean'?{result:log.success?'ok':'failed'}:{})
    },now);
    if(!row)return;
    const prior=rows(store,enrollment,now);
    if(prior.some(r=>r.id===row.id)||store.getItem(ENABLED)!==enrollment)return;
    const next=prior.concat([row]).sort((a,b)=>a.at-b.at).slice(-MAX_EVENTS);
    if(writeWhileEnrolled(store,ENABLED,CACHE,enrollment,JSON.stringify({schema:1,enrollment,rows:next})))notify();
  }catch{
    if(enrolled&&!writeGap){writeGap=true;notify();}
    // A local storage failure never changes the tool outcome or queues content.
  }
}
// Enforce age/revocation at app startup after a closed-browser interval.
readDurableAudit();
