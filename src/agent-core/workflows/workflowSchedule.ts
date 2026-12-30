/** Durable *review reminders*, never execution grants. Time is evaluated from
 * the persisted instant on each read: an inactive/restarted app sees a missed
 * reminder as due. No background thread, payload, auth or automatic run. */
export const WORKFLOW_SCHEDULE_KEY='manus-workflow-review-schedules-v1';
export const MAX_REVIEW_SCHEDULES=8;
export const MAX_REVIEW_DELAY_MS=31*24*60*60*1000;
const cap=8192;
const id=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest=/^[0-9a-f]{64}$/;
const validName=(v:unknown):v is string=>typeof v==='string'&&!!v&&v===v.trim()&&v.length<=60&&!/[\p{Cc}\p{Cf}\u2028\u2029\uD800-\uDFFF]/u.test(v);
const record=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const instant=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=8.64e15;
export type ReviewSchedule=Readonly<{id:string;preset:string;diagramDigest:string;createdAt:number;due:number}>;
export type ScheduleSnapshot=Readonly<{raw:string|null;entries:readonly ReviewSchedule[]}>;
type StoragePort=Pick<Storage,'getItem'|'setItem'>;
function validated(raw:string|null):ScheduleSnapshot{
  if(raw===null)return Object.freeze({raw:null,entries:Object.freeze([])});
  let value:unknown;
  try{if(raw.length>cap)throw Error();value=JSON.parse(raw);}catch{throw Error('Unreadable review schedules. Nothing was changed.');}
  const invalid=()=>{throw Error('Unrecognized review schedules. Existing storage was not changed.');};
  if(!record(value,['version','entries'])||value.version!==1||!Array.isArray(value.entries)||value.entries.length>MAX_REVIEW_SCHEDULES)return invalid();
  const ids=new Set<string>(),entries:ReviewSchedule[]=[];
  for(const row of value.entries){
    if(!record(row,['id','preset','diagramDigest','createdAt','due'])||typeof row.id!=='string'||!id.test(row.id)||ids.has(row.id)||
       !validName(row.preset)||typeof row.diagramDigest!=='string'||!digest.test(row.diagramDigest)||
       !instant(row.createdAt)||!instant(row.due)||row.due<=row.createdAt||row.due-row.createdAt>MAX_REVIEW_DELAY_MS)return invalid();
    ids.add(row.id);entries.push(Object.freeze({id:row.id,preset:row.preset,diagramDigest:row.diagramDigest,createdAt:row.createdAt,due:row.due}));
  }
  return Object.freeze({raw,entries:Object.freeze(entries)});
}
export function loadReviewSchedules(storage:Pick<Storage,'getItem'>):ScheduleSnapshot{return validated(storage.getItem(WORKFLOW_SCHEDULE_KEY));}
export function reviewScheduleState(schedule:ReviewSchedule,now:number):'upcoming'|'due'{
  if(!instant(now))throw Error('A valid local clock is required.');
  return now>=schedule.due?'due':'upcoming';
}
function update(storage:StoragePort,observed:ScheduleSnapshot,entries:readonly ReviewSchedule[]):ScheduleSnapshot{
  // Only use previously decoded state, not potentially modified caller arrays.
  const raw=JSON.stringify({version:1,entries}),next=validated(raw);
  if(storage.getItem(WORKFLOW_SCHEDULE_KEY)!==observed.raw)throw Error('Review schedules changed. Refresh and review again.');
  storage.setItem(WORKFLOW_SCHEDULE_KEY,raw);
  return next;
}
export function enableReviewSchedule(storage:StoragePort,observed:ScheduleSnapshot,schedule:ReviewSchedule,now:number):ScheduleSnapshot{
  const prior=validated(observed.raw);
  if(!instant(now)||schedule.createdAt>now||schedule.due<=now)throw Error('Choose a future review time within 31 days.');
  if(prior.entries.length>=MAX_REVIEW_SCHEDULES)throw Error('Remove an existing reminder before adding another.');
  return update(storage,prior,[...prior.entries,schedule]);
}
export function revokeReviewSchedule(storage:StoragePort,observed:ScheduleSnapshot,scheduleId:string):ScheduleSnapshot{
  const prior=validated(observed.raw);
  if(!prior.entries.some(row=>row.id===scheduleId))throw Error('That reminder is no longer available.');
  return update(storage,prior,prior.entries.filter(row=>row.id!==scheduleId));
}
export async function digestPresetDiagram(diagram:string):Promise<string>{
  if(typeof diagram!=='string'||diagram.length>256*1024)throw Error('Preset diagram is too large.');
  const result=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(diagram));
  return Array.from(new Uint8Array(result),n=>n.toString(16).padStart(2,'0')).join('');
}
