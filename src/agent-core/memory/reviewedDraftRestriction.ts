import {id,token} from './digestEnrollment';
// Deny-only durable metadata, never a reviewed receipt or permission. Each
// review writes its own immutable marker so one tab cannot erase a newer
// marker merely by rewriting a shared session array. A restored marker
// always requires a new trusted review or explicit current-only choice.
export const REVIEW_DRAFT_DENY_PREFIX='manus-reviewed-draft-deny/v1/';
const MAX_LEAVES=16;
const minted=new WeakSet<ReviewedDraftRestriction>();
type Leaf=Readonly<{key:string;value:string}>;
export type ReviewedDraftRestriction=Readonly<{session:string;available:boolean;pending:boolean;leaves:readonly Leaf[];pin:string}>;
function unavailable(session:string):ReviewedDraftRestriction{return Object.freeze({session,available:false,pending:true,leaves:Object.freeze([]),pin:''});}
function scan(s:Storage,session:string):readonly Leaf[]|undefined{
  if(!id(session))return;const prefix=REVIEW_DRAFT_DENY_PREFIX+session+'/',names:string[]=[];
  for(let i=0;i<s.length;i++){const k=s.key(i);if(k?.startsWith(prefix))names.push(k);if(names.length>MAX_LEAVES)return;}
  if(new Set(names).size!==names.length)return;names.sort();const rows:Leaf[]=[];
  for(const key of names){const leaf=key.slice(prefix.length),value=s.getItem(key);if(!token(leaf)||value===null||value.length>512)return;
    const record=JSON.parse(value);if(record?.format!==1||record.owner!==session||record.marker!==leaf||!Number.isSafeInteger(record.draftGeneration)||record.draftGeneration<0||
      JSON.stringify({format:1,owner:session,draftGeneration:record.draftGeneration,marker:leaf})!==value)return;
    rows.push(Object.freeze({key,value}));}
  return Object.freeze(rows);
}
export function readReviewedDraftRestriction(s:Storage|undefined,session:string):ReviewedDraftRestriction{
  try{if(!s||!id(session))return unavailable(session);const first=scan(s,session),second=scan(s,session);if(!first||!second)return unavailable(session);
    const pin=JSON.stringify(first);if(pin!==JSON.stringify(second)||second.some(leaf=>s.getItem(leaf.key)!==leaf.value))return unavailable(session);
    const result=Object.freeze({session,available:true,pending:second.length>0,leaves:second,pin});minted.add(result);return result;
  }catch{return unavailable(session);}
}
export function beginReviewedDraftRestriction(s:Storage|undefined,session:string,generation:number):ReviewedDraftRestriction|undefined{
  try{const before=readReviewedDraftRestriction(s,session);if(!s||!before.available||before.leaves.length>=MAX_LEAVES||!Number.isSafeInteger(generation)||generation<0)return;
    const marker=crypto.randomUUID(),key=REVIEW_DRAFT_DENY_PREFIX+session+'/'+marker,value=JSON.stringify({format:1,owner:session,draftGeneration:generation,marker});
    if(s.getItem(key)!==null)return;s.setItem(key,value);if(s.getItem(key)!==value)return;
    const after=readReviewedDraftRestriction(s,session);return after.available&&after.leaves.some(x=>x.key===key&&x.value===value)&&before.leaves.every(x=>after.leaves.some(y=>x.key===y.key&&x.value===y.value))?after:undefined;
  }catch{return;}
}
export function restrictionCurrent(s:Storage|undefined,pin:ReviewedDraftRestriction):boolean{
  if(!minted.has(pin)||!pin.available||!pin.pending)return false;const actual=readReviewedDraftRestriction(s,pin.session);return actual.available&&actual.pending&&pin.pin===actual.pin;
}
/** A user-authorized accepted restrictive task has consumed its exact draft.
 * Caller must verify the draft is durably empty and owner remains live. Only
 * the exact leaves observed at that decision may be removed. New leaves,
 * malformed storage or a newly-written draft remain fail-closed. Not a
 * cross-process transaction with the separate composer store. */
export function consumeReviewedDraftRestriction(s:Storage|undefined,pin:ReviewedDraftRestriction,empty:()=>boolean):boolean{
  try{if(!s||!minted.has(pin)||!pin.available||!id(pin.session)||!empty())return false;
    for(const leaf of pin.leaves){if(!empty())return false;
      // Revalidate key's exact session and value; caller cannot erase an
      // unrelated key or newer leaf even with a forged runtime object.
      const current=readReviewedDraftRestriction(s,pin.session);
      if(!current.available)return false;
      if(!current.leaves.some(x=>x.key===leaf.key&&x.value===leaf.value))continue;
      if(s.getItem(leaf.key)===leaf.value&&empty())s.removeItem(leaf.key);
    }
    const final=readReviewedDraftRestriction(s,pin.session);return empty()&&final.available&&!final.pending;
  }catch{return false;}
}
export function localReviewedStorage():Storage|undefined{try{return globalThis.localStorage;}catch{return;}}
