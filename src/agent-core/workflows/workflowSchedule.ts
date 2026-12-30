/** Durable *review reminders*, never execution grants. Time is evaluated from
 * the persisted instant on each read: an inactive/restarted app sees a missed
 * reminder as due. No background thread, payload, auth or automatic run. */
export const WORKFLOW_SCHEDULE_KEY='manus-workflow-review-schedules-v1';
export const WORKFLOW_SCHEDULE_LOCK='manus-workflow-review-schedules-v1:commit';
const MAX_MUTATION_AGE_MS=2000;
const stale='Reminder controls changed. Nothing was saved. Review the current reminders again.';
const conflict='Review schedules changed in another window. Refresh and review again.';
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
function reminderLocks():LockManager|undefined {
  try{const locks=globalThis.navigator?.locks;return typeof locks?.request==='function'?locks:undefined;}
  catch{return undefined;}
}
export function reminderMutationAvailable():boolean {return !!reminderLocks();}
type ReviewMutation=Readonly<{current:()=>boolean;now:()=>number}>;
/** localStorage compare + write is not an atomic cross-tab operation by
 * itself. All current-version editors take the same exclusive origin lock.
 * If busy, reject immediately (never queue a delayed invisible write).
 * The reviewed v1 storage format and existing reminders need no migration.
 */
async function mutate(storage:StoragePort,observed:ScheduleSnapshot,context:ReviewMutation,
 change:(prior:ScheduleSnapshot)=>readonly ReviewSchedule[]):Promise<ScheduleSnapshot>{
  const expected=observed.raw,locks=reminderLocks(),began=performance.now();
  const live=()=>{const age=performance.now()-began;
    return Number.isFinite(age)&&age>=0&&age<MAX_MUTATION_AGE_MS&&context.current();};
  if(!locks)throw Error('This runtime cannot safely edit reminders across windows. Existing reminders were not changed. Reopen the same storage profile in a supported runtime.');
  if(!live())throw Error(stale);
  return await locks.request(WORKFLOW_SCHEDULE_LOCK,{mode:'exclusive',ifAvailable:true},lock=>{
    if(!lock)throw Error('Another window is editing review reminders. Nothing was saved. Try again.');
    // Nothing awaited between current-control/storage checks and setItem.
    // Re-read AFTER acquiring the real cross-window lock, not before.
    if(!live())throw Error(stale);
    const prior=loadReviewSchedules(storage);
    if(prior.raw!==expected)throw Error(conflict);
    const raw=JSON.stringify({version:1,entries:change(prior)}),next=validated(raw);
    if(!live())throw Error(stale);
    if(storage.getItem(WORKFLOW_SCHEDULE_KEY)!==prior.raw)throw Error(conflict);
    storage.setItem(WORKFLOW_SCHEDULE_KEY,raw);
    return next;
  });
}
export async function enableReviewSchedule(storage:StoragePort,observed:ScheduleSnapshot,schedule:ReviewSchedule,
 context:ReviewMutation):Promise<ScheduleSnapshot>{
  // Pin the actual reviewed schedule, not an array/object later modified by a
  // caller during the asynchronous lock grant.
  const wanted=validated(JSON.stringify({version:1,entries:[schedule]})).entries[0];
  return mutate(storage,observed,context,prior=>{
    const now=context.now();
    if(!instant(now)||wanted.createdAt>now||wanted.due<=now)throw Error('Choose a future review time within 31 days.');
    if(prior.entries.length>=MAX_REVIEW_SCHEDULES)throw Error('Remove an existing reminder before adding another.');
    return [...prior.entries,wanted];
  });
}
export async function revokeReviewSchedule(storage:StoragePort,observed:ScheduleSnapshot,scheduleId:string,
 context:ReviewMutation):Promise<ScheduleSnapshot>{
  return mutate(storage,observed,context,prior=>{
    if(!prior.entries.some(row=>row.id===scheduleId))throw Error('That reminder is no longer available.');
    return prior.entries.filter(row=>row.id!==scheduleId);
  });
}
export async function digestPresetDiagram(diagram:string):Promise<string>{
  if(typeof diagram!=='string'||diagram.length>256*1024)throw Error('Preset diagram is too large.');
  const result=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(diagram));
  return Array.from(new Uint8Array(result),n=>n.toString(16).padStart(2,'0')).join('');
}
