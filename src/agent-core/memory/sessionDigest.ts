import type {TranscriptMessage} from '../../store/useTranscriptStore';
import { blockedTurn, DIGEST_MAX_AGE, pruneSuppressions, suppressions, suppressTurn } from './digestSuppressions';
import { writeWhileEnrolled } from './retainedLocalWrite';
import { localLatentRanks, MAX_LATENT_DOCUMENTS } from './localLatentIndex';
import { localOllamaEndpoint } from '../../providers/localOllama';

import { PREFIX, id, token, pref, data, notify, keys, storage } from './digestEnrollment';
export { digestEnabled, enableSessionDigest, forgetAllSessionDigests, forgetSessionDigest, subscribeDigestSettings } from './digestEnrollment';
const DAYS = DIGEST_MAX_AGE;
const failedWrites=new Map<string,string>();
const MAX_STORED_CHARS = 32000;
const time = (s: unknown): s is number => typeof s === 'number' && Number.isSafeInteger(s) && s >= 0;
/** Excerpts contain no tool permissions. IDs/epochs are retained locally only;
 * the recipient receives just role-preserving text, never provenance IDs. */
export type DigestSource = {
  task:string; questionId:string; answerId:string; asked:number; answered:number;
  question:string; answer:string;
};
type Digest = {format:1; enrollment:string; incarnation:string; scope:string; revision:number; sources:DigestSource[]};
function localScope(scope:unknown):scope is string {
  if(typeof scope!=='string'||scope.length>8192)return false;
  try{
    const a=JSON.parse(scope);
    return Array.isArray(a)&&a.length===5&&a[0]==='manus-recipient-v2'&&a[1]==='ollama'
      &&typeof a[2]==='string'&&a[2].length>0&&a[2].length<=256&&a[2].trim()===a[2]
      &&!/[\p{Cc}\p{Cf}\uD800-\uDFFF]/u.test(a[2])&&!/(?::cloud|-cloud)$/i.test(a[2])
      &&a[4]===''&&typeof a[3]==='string'&&localOllamaEndpoint(a[3])===a[3]&&JSON.stringify(a)===scope;
  }catch{return false;}
}
export function digestExcerpt(text:string):string {
  // Extract the first sentence, or an honest bounded prefix. Never synthesize
  // a fact, duplicate a partial surrogate, or elevate a quote to system text.
  const normalized=text.slice(0,2048).replace(/\s+/gu,' ').trim();
  const sentence=normalized.match(/^.{1,240}?[.!?。！？](?=\s|$)/u)?.[0] ?? normalized;
  if(sentence.length<=220)return sentence;
  return sentence.slice(0,219).replace(/[\uD800-\uDBFF]$/,'')+'…';
}
function validSource(row:DigestSource, now:number):boolean {
  return !!row && id(row.task) && id(row.questionId) && id(row.answerId) && row.questionId!==row.answerId
    && time(row.asked) && time(row.answered) && row.asked<=row.answered && row.answered<=now
    && row.asked>now-DAYS && typeof row.question==='string' && !!row.question && row.question.length<=220
    && typeof row.answer==='string' && !!row.answer && row.answer.length<=220;
}
function read(s:Storage, session:string, enrollment:string, now:number):Digest|undefined {
  const key=data(session),raw=s.getItem(key);
  if(raw===null)return;
  let d:Digest;
  try {
    if(raw.length>MAX_STORED_CHARS)throw Error();
    d=JSON.parse(raw);
    if(d?.format!==1 || d.enrollment!==enrollment || !token(d.incarnation) || !localScope(d.scope) || !time(d.revision) || d.revision<1
      || d.revision>=Number.MAX_SAFE_INTEGER || !Array.isArray(d.sources)||d.sources.length>MAX_LATENT_DOCUMENTS)throw Error();
    const keep=d.sources.filter(row=>validSource(row,now));
    if(keep.length!==d.sources.length){
      if(!keep.length)throw Error();
      // Reissue the exact schema, without arbitrary persisted properties.
      d={format:1,enrollment,incarnation:d.incarnation,scope:d.scope,revision:d.revision+1,sources:keep.map(clean)};
      if(!writeWhileEnrolled(s,pref(session),key,enrollment,JSON.stringify(d)))return;
    }
    return d;
  }catch{s.removeItem(key); return;}
}
function clean(r:DigestSource):DigestSource {
  return {task:r.task,questionId:r.questionId,answerId:r.answerId,asked:r.asked,answered:r.answered,question:r.question,answer:r.answer};
}
export function pruneSessionDigests(now=Date.now()) {
  try {
    const s=storage(); if(!s)return;
    pruneSuppressions(s,now);
    for(const key of keys(s,PREFIX+'cache/')){
      const session=key.slice((PREFIX+'cache/').length), enrollment=s.getItem(pref(session));
      if(!id(session)||!token(enrollment)){s.removeItem(key);continue;}
      const cached=read(s,session,enrollment,now),deny=suppressions(s,session,enrollment,now);
      // A crash during a competing recollection can leave a stale cache.
      // Retire it if its exclusion state or any source cannot be verified.
      if(cached&&(!deny||!deny.current(cached.sources))&&s.getItem(key)===JSON.stringify(cached))s.removeItem(key);
    }
  }catch{/* Unavailable browser storage must not block ordinary tasks. */}
}
export function digestSettingsLabel(session:string|null):string {
  if(!session || !id(session))return 'off';
  try {
    const s=storage(); if(!s)return 'unavailable';
    const enrollment=s.getItem(pref(session));if(!token(enrollment))return 'off';
    if(failedWrites.get(session)===enrollment)return 'on · last digest could not be saved; ordinary recent chat is unaffected';
    const deny=suppressions(s,session,enrollment,Date.now());
    if(!deny)return 'on · recall paused: exclusions unavailable';
    const d=read(s,session,enrollment,Date.now());
    if(d&&!deny.current(d.sources))return 'on · digest needs rebuilding';
    return d?'on · revision '+d.revision+' · '+d.sources.length+' saved turn(s)':'on · no eligible older turns saved yet';
  }catch{return 'unavailable';}
}
export interface DigestRecall {revision:number;sources:DigestSource[];current:()=>boolean}
export function recallSessionDigest(session:string, scope:string, query:string, candidates: readonly DigestSource[], now=Date.now()):DigestRecall|undefined {
  // Rebuild membership and excerpts from *live*, eligible transcript pairs.
  // Never replay a cached row that has aged out, changed, or lost provenance.
  if(!id(session)||!localScope(scope)||!time(now))return;
  try{
    const s=storage(),enrollment=s?.getItem(pref(session));
    if(!s||!token(enrollment))return;
    const exclusions=suppressions(s,session,enrollment,now);if(!exclusions)return;
    const cached=read(s,session,enrollment,now);
    const duplicate=new Set<string>(),sources:DigestSource[]=[];
    for(const row of candidates.slice(0,200)){
      if(!validSource(row,now)||blockedTurn(exclusions.rows,row))continue;
      const key=JSON.stringify([row.question,row.answer]);
      if(duplicate.has(key))continue;
      duplicate.add(key);sources.push(clean(row));
      if(sources.length===MAX_LATENT_DOCUMENTS)break;
    }
    if(!sources.length){if(cached?.scope===scope)s.removeItem(data(session));return;}
    let verified:Digest;
    if(cached?.scope===scope && JSON.stringify(cached.sources)===JSON.stringify(sources))verified=cached;
    else{
      // A cache that disappeared and was reconstructed must not revalidate
      // an old lease merely because its sources and numbered revision match.
      const incarnation=cached?.scope===scope?cached.incarnation:crypto.randomUUID();
      verified={format:1,enrollment,incarnation,scope,revision:(cached?.revision??0)+1,sources};
      const encoded=JSON.stringify(verified);
      if(encoded.length>MAX_STORED_CHARS)return;
      try{if(!writeWhileEnrolled(s,pref(session),data(session),enrollment,encoded))return;}
      catch{
        if(failedWrites.get(session)!==enrollment){
          if(failedWrites.size>=16)failedWrites.delete(failedWrites.keys().next().value!);
          failedWrites.set(session,enrollment);notify();
        }
        return;
      }
      notify();
    }
    const pinned=JSON.stringify(verified);
    if(!exclusions.current(verified.sources)){
      // A concurrent suppression invalidates even a still-in-progress cache
      // write. Remove only this exact stale cache; a newer cache owns itself.
      if(s.getItem(data(session))===pinned)s.removeItem(data(session));
      return;
    }
    if(failedWrites.delete(session))notify();
    const ranks=localLatentRanks(verified.sources.map(r=>r.question+' '+r.answer),query);
    if(s.getItem(pref(session))!==enrollment || !ranks.length)return;
    const selected=ranks.slice(0,2).map(({index})=>verified.sources[index]);
    return {revision:verified.revision,sources:selected,current:()=>{
      try{return s.getItem(pref(session))===enrollment && s.getItem(data(session))===pinned && exclusions.current(selected) && selected.every(row=>validSource(row,Date.now())) && s.getItem(data(session))===pinned && s.getItem(pref(session))===enrollment;}
      catch{return false;}
    }};
  } catch{return;}
}
// Browsers cannot delete while closed. Sweep the profile when the app starts;
// later uses also enforce the source-age limit before reading any excerpt.
pruneSessionDigests();

/** Available only to a deliberate Settings reveal. An altered cache may never
 * provide text not matched to a live, marked, uniquely identified turn. */
export function reviewSessionDigest(session:string,transcript:readonly TranscriptMessage[]){
  try{
    const s=storage(),generation=s?.getItem(pref(session)),now=Date.now();
    if(!s||!id(session)||!token(generation))return;
    const d=read(s,session,generation,now),deny=suppressions(s,session,generation,now);
    if(!d||!deny)return;
    const pinned=s.getItem(data(session));
    const fresh=(rows:readonly TranscriptMessage[],source:DigestSource)=>{
      if(!Array.isArray(rows)||rows.length>200||rows.some(m=>!m||typeof m!=='object'))return false;
      const q=rows.filter(m=>m.taskId===source.task&&m.source==='composer'&&m.role==='user');
      const a=rows.filter(m=>m.taskId===source.task&&m.source==='agent'&&m.role==='assistant');
      if(q.length!==1||a.length!==1||q[0].id!==source.questionId||a[0].id!==source.answerId||
        rows.filter(m=>m.id===source.questionId||m.id===source.answerId).length!==2)return false;
      return a[0].digestSource==='ordinary-chat/v1'&&a[0].conversationScope===d.scope&&validSource(source,Date.now())
        &&!q[0].privateFileTask&&!q[0].privateNoteTask&&!a[0].privateFileTask&&!a[0].privateNoteTask
        &&q[0].timestamp===source.asked&&a[0].timestamp===source.answered
        &&typeof q[0].content==='string'&&typeof a[0].content==='string'
        &&digestExcerpt(q[0].content)===source.question&&digestExcerpt(a[0].content)===source.answer;
    };
    const current=(rows:readonly TranscriptMessage[])=>{
      try{return s.getItem(pref(session))===generation && s.getItem(data(session))===pinned && deny.current(d.sources)
        &&d.sources.every(source=>!blockedTurn(deny.rows,source)&&fresh(rows,source));}catch{return false;}
    };
    if(!current(transcript))return;
    const [,provider,model,endpoint]=JSON.parse(d.scope);
    return Object.freeze({session,revision:d.revision,recipient:provider+'/'+model+' ('+endpoint+')',current,
      rows:Object.freeze(d.sources.map(r=>Object.freeze({asked:r.asked,question:r.question,answer:r.answer}))),
      suppress:(index:number,rows:readonly TranscriptMessage[])=>{
        if(!Number.isSafeInteger(index)||index<0||index>=d.sources.length||!current(rows))return false;
        if(!suppressTurn(s,session,generation,d.sources[index],Date.now()))return false;
        // The suppression leaf is independent of the cache version. Discard
        // the disposable cache instead of rewriting an older shared snapshot.
        // The next eligible recollection rebuilds from every live exclusion.
        try{
          if(s.getItem(pref(session))!==generation)return false;
          s.removeItem(data(session));notify();
          return s.getItem(pref(session))===generation;
        }catch{notify();return false;}
      }
    });
  }catch{return;}
}
