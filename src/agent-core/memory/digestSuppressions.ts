import { id,keys,PREFIX,pref,token } from './digestEnrollment';
import { writeWhileEnrolled } from './retainedLocalWrite';

export const DIGEST_MAX_AGE=7*86400000;
const MAX_TURNS=200;
const legacyKey=(session:string)=>PREFIX+'suppressed/'+session;
const markerPrefix=(session:string,enrollment:string)=>legacyKey(session)+'/'+enrollment+'/';
export type TurnIdentity={task:string;questionId:string;answerId:string;asked:number};
type Saved={task:string;q:string;a:string;until:number};
type SuppressionSnapshot={rows:Saved[];current:(eligible?:readonly TurnIdentity[])=>boolean};
type Scanned={rows:Saved[];pin:string};
function valid(x:Saved):boolean{return !!x&&id(x.task)&&id(x.q)&&id(x.a)&&x.q!==x.a&&Number.isSafeInteger(x.until)&&x.until>0;}
const leaf=(x:Saved)=>[x.task,x.q,x.a,String(x.until)].join('/');
function fromLeaf(path:string):Saved|undefined{
  const parts=path.split('/');
  if(parts.length!==4)return;
  const [task,q,a,expiry]=parts,row={task,q,a,until:Number(expiry)};
  if(valid(row)&&leaf(row)===path)return row;
}
function fromTurn(turn:TurnIdentity):Saved{
  return {task:turn.task,q:turn.questionId,a:turn.answerId,until:turn.asked+DIGEST_MAX_AGE};
}
function same(x:Saved,r:TurnIdentity):boolean{return x.task===r.task&&x.q===r.questionId&&x.a===r.answerId;}
function legacyRows(raw:string|null,enrollment:string):Saved[]|undefined{
  if(raw===null)return [];
  try{
    if(raw.length>90000)return;
    const store=JSON.parse(raw);
    if(store?.format!==1||store.enrollment!==enrollment||!Array.isArray(store.rows)||store.rows.length>MAX_TURNS||!store.rows.every(valid))return;
    return store.rows.map((x:Saved)=>({task:x.task,q:x.q,a:x.a,until:x.until}));
  }catch{return;}
}
function scan(s:Storage,session:string,enrollment:string,now:number,pruneExpired:boolean):Scanned|undefined{
  if(!id(session)||!token(enrollment)||s.getItem(pref(session))!==enrollment)return;
  const legacy=s.getItem(legacyKey(session)),initial=legacyRows(legacy,enrollment);
  if(!initial)return;
  const prefix=markerPrefix(session,enrollment),all=keys(s,prefix).sort();
  // A changing enumeration or excessive exclusions pauses recall instead
  // of silently dropping an exclusion. Expired immutable leaves can be swept.
  if(all.length>MAX_TURNS*2||new Set(all).size!==all.length)return;
  const rows=new Map(initial.filter(x=>x.until>now).map(x=>[leaf(x),x]));
  for(const key of all){
    const row=fromLeaf(key.slice(prefix.length)),value=s.getItem(key);
    if(!row||value!=='1')return;
    if(row.until<=now){if(pruneExpired)s.removeItem(key);continue;}
    rows.set(leaf(row),row);
  }
  if(rows.size>MAX_TURNS||s.getItem(pref(session))!==enrollment||s.getItem(legacyKey(session))!==legacy)return;
  return {rows:[...rows.values()],pin:JSON.stringify([legacy,[...rows.keys()].sort()])};
}
function stable(s:Storage,session:string,enrollment:string,now:number,pruneExpired:boolean):Scanned|undefined{
  const first=scan(s,session,enrollment,now,pruneExpired),second=scan(s,session,enrollment,now,pruneExpired);
  return first&&second&&first.pin===second.pin?second:undefined;
}
function snapshot(s:Storage,session:string,enrollment:string,now:number,pruneExpired:boolean):SuppressionSnapshot|undefined{
  try{
    const recorded=stable(s,session,enrollment,now,pruneExpired);
    if(!recorded)return;
    return {rows:recorded.rows,current:(eligible=[])=>{
      try{
        const fresh=stable(s,session,enrollment,Date.now(),pruneExpired);
        if(!fresh||fresh.pin!==recorded.pin)return false;
        // Independent direct lookup is important if an unrelated concurrent
        // key mutation changes localStorage's key enumeration. Do not dispatch
        // a selected exact turn merely because an enumeration missed its leaf.
        return s.getItem(pref(session))===enrollment&&eligible.every(turn=>
          !blockedTurn(fresh.rows,turn)&&s.getItem(markerPrefix(session,enrollment)+leaf(fromTurn(turn)))===null)&&s.getItem(pref(session))===enrollment;
      }catch{return false;}
    }};
  }catch{return;}
}
export function suppressions(s:Storage,session:string,enrollment:string,now:number){return snapshot(s,session,enrollment,now,true);}
/** Reviewed preview and revalidation cannot sweep/write storage. */
export function readOnlySuppressions(s:Storage,session:string,enrollment:string,now:number){return snapshot(s,session,enrollment,now,false);}
export function blockedTurn(rows:Saved[],r:TurnIdentity):boolean{return rows.some(x=>same(x,r));}
export function suppressTurn(s:Storage,session:string,enrollment:string,turn:TurnIdentity,now:number):boolean{
  try{
    const prior=suppressions(s,session,enrollment,now);if(!prior)return false;
    const row=fromTurn(turn);
    if(!valid(row)||row.until<=now)return false;
    if(blockedTurn(prior.rows,turn))return s.getItem(pref(session))===enrollment;
    if(prior.rows.length>=MAX_TURNS)return false;
    // One immutable leaf per exact generation, source pair and expiry. Two
    // tabs writing different leaves cannot overwrite the other's exclusion.
    // A same-leaf concurrent write is idempotent; expiry removes that exact
    // leaf only, never a new turn or generation. No shared array is rewritten.
    const key=markerPrefix(session,enrollment)+leaf(row);
    return writeWhileEnrolled(s,pref(session),key,enrollment,'1')&&s.getItem(key)==='1'&&s.getItem(pref(session))===enrollment;
  }catch{return false;}
}
export function pruneSuppressions(s:Storage,now:number){
  const prefix=PREFIX+'suppressed/';
  for(const key of keys(s,prefix)){
    const parts=key.slice(prefix.length).split('/'),session=parts[0],generation=s.getItem(pref(session));
    if(!id(session)||!token(generation)){s.removeItem(key);continue;}
    if(parts.length===1){
      // Previous single-array format is read-only compatibility. Never
      // rewrite a shared exclusions array (including on expiry cleanup).
      const raw=s.getItem(key),rows=legacyRows(raw,generation);
      if(rows&&!rows.some(x=>x.until>now)&&s.getItem(key)===raw)s.removeItem(key);
      continue;
    }
    if(parts[1]!==generation){
      if(s.getItem(pref(session))!==parts[1])s.removeItem(key);
      continue;
    }
    const row=fromLeaf(parts.slice(2).join('/'));
    if(row&&row.until<=now&&s.getItem(key)==='1')s.removeItem(key);
    // A corrupt current-generation marker remains invalid until explicit
    // user disable/reset; do not turn corrupt exclusion state into consent.
  }
}
