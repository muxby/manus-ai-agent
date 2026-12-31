import { writeWhileEnrolled } from './retainedLocalWrite';
import type { AuditLog } from '../../db/schema';

const ENABLED='manus-local-audit/enrollment-v1', LEGACY='manus-local-audit/events-v1', LEAVES='manus-local-audit/events-v2/';
const MAX_EVENTS=200, MAX_AGE=7*86400000, MAX_ENCODED=64000, MAX_ROW=512;
const uuid=(v:unknown):v is string=>typeof v==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const kind=['tool_execution_start','tool_execution_end','network:blocked','fs:blocked'] as const;
const actors=['agent','manual-workflow','user','system','other'] as const;
type Kind=typeof kind[number]; type Actor=typeof actors[number];
export type DurableAuditRow={id:string;at:number;event:Kind;actor:Actor;result?:'ok'|'failed';reason?:'permission_not_granted'|'cancelled'};
export type DurableAuditView={enabled:boolean;available:boolean;partial?:true;rows:DurableAuditRow[]};
// Volatile health belongs to this enrollment. It is not a durable guarantee
// of completeness or a tamper-proof record of unavailable storage.
let gapEnrollment:string|undefined;
const listeners=new EventTarget();
export function subscribeDurableAudit(handler:()=>void):()=>void {
  listeners.addEventListener('change',handler);
  if(typeof window!=='undefined')window.addEventListener('storage',handler);
  return ()=>{listeners.removeEventListener('change',handler);if(typeof window!=='undefined')window.removeEventListener('storage',handler);};
}
const notify=()=>listeners.dispatchEvent(new Event('change'));
const keys=(s:Storage,prefix:string)=>{
  const out:string[]=[];
  for(let i=0;i<s.length;i++){const key=s.key(i);if(key?.startsWith(prefix))out.push(key);}
  return out;
};
function checked(row:DurableAuditRow,now:number):DurableAuditRow|undefined{
  if(!row||!uuid(row.id)||!Number.isSafeInteger(row.at)||row.at<=0||row.at>now||row.at<=now-MAX_AGE
    ||!kind.includes(row.event)||!actors.includes(row.actor))return;
  const r:DurableAuditRow={id:row.id,at:row.at,event:row.event,actor:row.actor};
  if(row.event==='tool_execution_end'&&(row.result==='ok'||row.result==='failed'))r.result=row.result;
  if(r.result==='failed'&&(row.reason==='permission_not_granted'||row.reason==='cancelled'))r.reason=row.reason;
  return r;
}
const prefix=(enrollment:string)=>LEAVES+enrollment+'/';
const leaf=(enrollment:string,r:DurableAuditRow)=>prefix(enrollment)+r.at+'/'+r.id;
function gap(enrollment:string){if(gapEnrollment!==enrollment)gapEnrollment=enrollment;}
function eraseObsolete(s:Storage){
  // Enrollment UUID is never reused. A delayed disable or startup sweep
  // must not remove independently written leaves of a newer enrollment.
  for(const key of keys(s,LEAVES)){
    const generation=key.slice(LEAVES.length).split('/')[0];
    if(generation!==s.getItem(ENABLED))s.removeItem(key);
  }
  if(!uuid(s.getItem(ENABLED)))s.removeItem(LEGACY);
}
function saveLeaf(s:Storage,enrollment:string,row:DurableAuditRow):boolean {
  const key=leaf(enrollment,row),encoded=JSON.stringify(row),prior=s.getItem(key);
  if(prior!==null){
    // A retried identical event is idempotent. Never deliberately replace a
    // different event or an altered record under an existing identity.
    if(prior!==encoded)gap(enrollment);
    return prior===encoded&&s.getItem(ENABLED)===enrollment;
  }
  return writeWhileEnrolled(s,ENABLED,key,enrollment,encoded);
}
/** Upgrade a previous bounded array without rewriting a shared event list.
 * Leave the legacy snapshot untouched if a write cannot be completed. */
function migrateLegacy(s:Storage,enrollment:string,now:number):boolean{
  const raw=s.getItem(LEGACY);if(raw===null)return true;
  let old:unknown[];
  try{
    if(raw.length>MAX_ENCODED)throw Error();
    const box=JSON.parse(raw);
    if(box?.schema!==1||box.enrollment!==enrollment||!Array.isArray(box.rows)||box.rows.length>MAX_EVENTS)throw Error();
    old=box.rows;
  }catch{
    gap(enrollment);
    if(s.getItem(ENABLED)===enrollment&&s.getItem(LEGACY)===raw)s.removeItem(LEGACY);
    return s.getItem(ENABLED)===enrollment;
  }
  const ids=new Set<string>();
  for(const value of old){
    const input=value as DurableAuditRow,row=checked(input,now);
    if(!row){
      // Distinguish valid expired metadata from malformed or future records.
      if(!input||!Number.isSafeInteger(input.at)||input.at>now-MAX_AGE||!checked(input,input.at))gap(enrollment);
      continue;
    }
    if(JSON.stringify(input)!==JSON.stringify(row))gap(enrollment); // strip any legacy extra fields
    if(ids.has(row.id))continue;ids.add(row.id);
    if(!saveLeaf(s,enrollment,row))return false;
  }
  if(s.getItem(ENABLED)!==enrollment)return false;
  const current=s.getItem(LEGACY);
  if(current===null)return true; // another migration completed first
  if(current!==raw)return false;
  s.removeItem(LEGACY);return s.getItem(ENABLED)===enrollment;
}
type Retained={key:string;row:DurableAuditRow};
function rows(s:Storage,enrollment:string,now:number):DurableAuditRow[]|undefined {
  if(s.getItem(ENABLED)!==enrollment)return;
  const found:Retained[]=[],uniqueKeys=new Set<string>();
  for(const key of keys(s,prefix(enrollment))){
    if(uniqueKeys.has(key))continue;uniqueKeys.add(key);
    const raw=s.getItem(key);
    if(raw===null)continue; // Removed by a concurrent expiry/bound sweep.
    let item:DurableAuditRow|undefined;
    try{
      if(raw.length>MAX_ROW)throw Error();
      const object=JSON.parse(raw),row=checked(object,now);
      if(!row){
        // The only silent deletion is expiry of a canonical metadata leaf.
        if(Number.isSafeInteger(object?.at)&&object.at<=now-MAX_AGE&&uuid(object?.id)&&
          key===leaf(enrollment,object)&&JSON.stringify(checked(object,object.at)??null)===raw){
          s.removeItem(key);continue;
        }
        throw Error();
      }
      if(key!==leaf(enrollment,row)||JSON.stringify(row)!==raw)throw Error();
      item=row;
    }catch{
      // Never render arbitrary stored fields or raw parser errors.
      gap(enrollment);
      if(s.getItem(key)===raw)s.removeItem(key);
      continue;
    }
    found.push({key,row:item!});
  }
  // LocalStorage enumeration has no cross-tab transactions. Append-only
  // leaves keep distinct event writes independent; overlapping bound sweeps
  // may temporarily leave more than 200 until the next read. Keep a bounded
  // view, prune expired/oldest exact leaves, never delete a newer generation.
  const ordered=found.sort((a,b)=>a.row.at-b.row.at);
  const seen=new Set<string>(),dedup:Retained[]=[];
  for(const event of ordered){
    if(seen.has(event.row.id)){s.removeItem(event.key);continue;}
    seen.add(event.row.id);dedup.push(event);
  }
  for(const old of dedup.slice(0,-MAX_EVENTS))s.removeItem(old.key);
  if(s.getItem(ENABLED)!==enrollment)return;
  return dedup.slice(-MAX_EVENTS).map(x=>x.row).reverse();
}
export function readDurableAudit():DurableAuditView {
  try{
    const s=globalThis.localStorage,enrollment=s.getItem(ENABLED);
    eraseObsolete(s);
    if(!uuid(enrollment)){gapEnrollment=undefined;return {enabled:false,available:true,rows:[]};}
    if(!migrateLegacy(s,enrollment,Date.now()))gap(enrollment);
    const result=rows(s,enrollment,Date.now());
    const live=s.getItem(ENABLED);
    if(live!==enrollment)return {enabled:uuid(live),available:true,rows:[]};
    return {enabled:true,available:true,...(gapEnrollment===enrollment?{partial:true as const}:{}),rows:result??[]};
  }catch{return {enabled:false,available:false,rows:[]};}
}
export function setDurableAudit(enabled:boolean):boolean {
  try{
    const s=globalThis.localStorage;
    if(enabled){
      if(!uuid(s.getItem(ENABLED))){
        eraseObsolete(s);
        if(!uuid(s.getItem(ENABLED))){s.setItem(ENABLED,crypto.randomUUID());gapEnrollment=undefined;}
      }
    }else{
      s.removeItem(ENABLED);eraseObsolete(s);gapEnrollment=undefined;
    }
    notify();return readDurableAudit().enabled===enabled;
  }catch{return false;}
}
/** Call only for actual AuditService singleton writes, after its allow-list.
 * Project again before persistence. A storage failure cannot fail a tool call. */
export function recordDurableAudit(log:Readonly<AuditLog>):void{
  let enrollment:string|undefined;
  try{
    const s=globalThis.localStorage,generation=s.getItem(ENABLED);
    if(!uuid(generation))return;
    enrollment=generation;
    const now=Date.now(),row=checked({
      id:log.id,at:log.timestamp,actor:log.actor as Actor,event:log.event_type as Kind,
      ...(log.details?.reason==='permission_not_granted'||log.details?.reason==='cancelled'?{reason:log.details.reason}:{}),
      ...(log.event_type==='tool_execution_end'&&typeof log.success==='boolean'?{result:log.success?'ok':'failed'}:{})
    },now);
    if(!row)return;
    if(!migrateLegacy(s,enrollment,now)){gap(enrollment);notify();return;}
    if(!saveLeaf(s,enrollment,row)){
      if(s.getItem(ENABLED)===enrollment){gap(enrollment);notify();}
      return;
    }
    rows(s,enrollment,now);notify();
  }catch{
    if(enrollment){gap(enrollment);notify();}
    // A local storage failure never changes the tool outcome or queues content.
  }
}
// Enforce age/revocation at app startup after a closed-browser interval.
readDurableAudit();
