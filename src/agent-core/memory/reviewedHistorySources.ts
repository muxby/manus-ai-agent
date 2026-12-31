import type {TranscriptMessage} from '../../store/useTranscriptStore';
import {id,token,pref,data,keys,PREFIX} from './digestEnrollment';
import {blockedTurn,readOnlySuppressions} from './digestSuppressions';
import {digestExcerpt,digestTime,localDigestScope,validDigestSource,type DigestSource} from './digestSource';
import {localLatentRanks,MAX_LATENT_DOCUMENTS} from './localLatentIndex';
import {resolveOllamaEndpointChoice,selectedOllamaTag} from '../../providers/localOllama';

export const REVIEW_HISTORY_BYTES=3072;
export const reviewedHistoryUnavailable='Reviewed older turns are no longer available. Review the current draft again, or send only this message.';
const MAX_TEXT=256*1024,MAX_SNAPSHOT=1024*1024,MAX_ROWS=200;
const unsafeText=/[\p{Cc}\p{Cf}\uD800-\uDFFF]/u;
const encoder=new TextEncoder();
export type ReviewedSource=Readonly<DigestSource&{fullQuestion:string;fullAnswer:string}>;
export type ReviewedRoleMessage=Readonly<{role:'user'|'assistant';content:string}>;
type Row=Readonly<{id:string;taskId?:string;role:TranscriptMessage['role'];source:TranscriptMessage['source'];time:number;private:boolean;special:boolean;scope?:string;marker?:string;record:object}>;
function own(o:unknown,k:string):unknown{
  if(!o||typeof o!=='object'||Array.isArray(o))throw Error();
  const d=Object.getOwnPropertyDescriptor(o,k);if(d&&!Object.hasOwn(d,'value'))throw Error();return d?.value;
}
function flag(o:unknown,k:string){const v=own(o,k);if(v!==undefined&&v!==true)throw Error();return v===true;}
function metadata(o:unknown):Row{
  if(!o||typeof o!=='object'||Array.isArray(o)||![null,Object.prototype].includes(Object.getPrototypeOf(o)))throw Error();
  const mid=own(o,'id'),taskId=own(o,'taskId'),role=own(o,'role'),source=own(o,'source'),time=own(o,'timestamp');
  if(!id(mid)||(taskId!==undefined&&!id(taskId))||!digestTime(time)||!['user','assistant','system'].includes(role as string)||
    (source!==undefined&&!['composer','agent','diagnostic','verified-note-lookup'].includes(source as string)))throw Error();
  const note=flag(o,'privateNoteTask'),file=flag(o,'privateFileTask'),html=flag(o,'htmlVerbatimReport'),verbatim=flag(o,'textVerbatimReport');
  const priv=note||file,special=html||verbatim,scope=priv?undefined:own(o,'conversationScope'),marker=priv?undefined:own(o,'digestSource');
  if(scope!==undefined&&(typeof scope!=='string'||scope.length>8192)||marker!==undefined&&marker!=='ordinary-chat/v1')throw Error();
  return {id:mid,taskId:taskId as string|undefined,role:role as Row['role'],source:source as Row['source'],time,private:priv,special,
    scope:scope as string|undefined,marker:marker as string|undefined,record:o};
}
function text(record:object):string{const v=own(record,'content');if(typeof v!=='string'||!v.trim()||v.length>MAX_TEXT)throw Error();return v;}
function recentBytes(value:string):number{
  const encoded=encoder.encode(value.slice(0,768));if(value.length<=768&&encoded.length<=768)return encoded.length;
  const notice=' [earlier message shortened]';let end=Math.min(encoded.length,768-notice.length);while(end>0&&(encoded[end]&0xc0)===0x80)--end;return end+notice.length;
}
export type ReviewedSnapshot=Readonly<{pin:string;older:readonly ReviewedSource[]}>;
/** Same session and exact scope only. Duplicate IDs deny the review. Private
 * content is never read; old unmarked ordinary-scope text only accounts for
 * recent history and snapshot changes, not suggested/ranked. */
export function olderReviewSnapshot(input:readonly TranscriptMessage[],scope:string,now:number):ReviewedSnapshot|undefined{
  try{
    if(!localDigestScope(scope)||!digestTime(now)||!Array.isArray(input)||input.length>MAX_ROWS)return;
    const rows:Row[]=[],seen=new Set<string>(),q=new Map<string,Row>(),a=new Map<string,Row>(),ambiguous=new Set<string>();
    for(const entry of input){const r=metadata(entry);if(seen.has(r.id))return;seen.add(r.id);rows.push(r);
      if(!r.taskId)continue;const map=r.role==='user'&&r.source==='composer'?q:r.role==='assistant'&&r.source==='agent'?a:undefined;
      if(map){if(map.has(r.taskId))ambiguous.add(r.taskId);map.set(r.taskId,r);}}
    const pairs=new Map<string,{q:Row;a:Row;question:string;answer:string}>();let total=0;
    for(const [task,user] of q){const answer=a.get(task);if(!answer||ambiguous.has(task)||user.private||answer.private||answer.scope!==scope)continue;
      const question=text(user.record),reply=text(answer.record);total+=question.length+reply.length;if(total>MAX_SNAPSHOT)return;
      pairs.set(task,{q:user,a:answer,question,answer:reply});}
    const recent=new Set<string>();let bytes=0;
    for(let i=rows.length-1;i>=0&&recent.size<4;i--){const row=rows[i],pair=row.taskId?pairs.get(row.taskId):undefined;if(!pair||pair.q!==row)continue;
      const n=recentBytes(pair.question)+recentBytes(pair.answer);if(bytes+n>REVIEW_HISTORY_BYTES)break;recent.add(row.taskId!);bytes+=n;}
    const older:ReviewedSource[]=[];
    for(let i=rows.length-1;i>=0;i--){const row=rows[i],pair=row.taskId?pairs.get(row.taskId):undefined;
      if(!pair||pair.q!==row||recent.has(row.taskId!)||row.special||pair.a.special||pair.a.marker!=='ordinary-chat/v1')continue;
      const source={task:row.taskId!,questionId:row.id,answerId:pair.a.id,asked:row.time,answered:pair.a.time,
        question:digestExcerpt(pair.question),answer:digestExcerpt(pair.answer),fullQuestion:pair.question,fullAnswer:pair.answer};
      if(validDigestSource(source,now)&&!unsafeText.test(source.question)&&!unsafeText.test(source.answer))older.push(Object.freeze(source));}
    return Object.freeze({pin:JSON.stringify([rows.map(r=>[r.id,r.taskId,r.role,r.source,r.time,r.private,r.special,r.scope,r.marker]),
      [...pairs].map(([task,p])=>[task,p.question,p.answer])]),older:Object.freeze(older)});
  }catch{return;}
}
export const priorRowsAfterSubmit=(rows:readonly TranscriptMessage[])=>rows.length===MAX_ROWS?rows.slice(1):rows;
export function rankReviewedSources(snapshot:ReviewedSnapshot,query:string,excluded:(r:ReviewedSource)=>boolean):readonly ReviewedSource[]{
  if(!query.trim()||query.length>MAX_TEXT)return [];
  const rows:ReviewedSource[]=[],seen=new Set<string>();for(const row of snapshot.older){if(excluded(row))continue;const key=JSON.stringify([row.question,row.answer]);
    if(seen.has(key))continue;seen.add(key);rows.push(row);if(rows.length===MAX_LATENT_DOCUMENTS)break;}
  return Object.freeze(localLatentRanks(rows.map(r=>r.question+' '+r.answer),query).slice(0,2).map(r=>rows[r.index]));
}
export function reviewedRoleMessages(rows:readonly ReviewedSource[]):readonly ReviewedRoleMessage[]|undefined{
  if(rows.length<1||rows.length>2||new Set(rows.map(r=>r.task)).size!==rows.length)return;
  const messages:ReviewedRoleMessage[]=[...rows].sort((a,b)=>a.asked-b.asked||a.answered-b.answered||a.questionId.localeCompare(b.questionId)).flatMap(r=>[
    Object.freeze({role:'user' as const,content:'[Earlier question, excerpt] '+r.question}),Object.freeze({role:'assistant' as const,content:'[Earlier answer, excerpt] '+r.answer})]);
  if(messages.reduce((n,m)=>n+encoder.encode(m.content).length,0)>REVIEW_HISTORY_BYTES)return;return Object.freeze(messages);
}
export const reviewedPairBytes=(r:Pick<DigestSource,'question'|'answer'>)=>encoder.encode('[Earlier question, excerpt] '+r.question).length+encoder.encode('[Earlier answer, excerpt] '+r.answer).length;
export type ReviewedExclusions=Readonly<{excluded:(r:ReviewedSource)=>boolean;current:(r?:readonly ReviewedSource[])=>boolean}>;
export function reviewedExclusions(s:Storage,session:string,now:number):ReviewedExclusions|undefined{
  try{
    if(!id(session))return;const enrollment=s.getItem(pref(session)),cache=s.getItem(data(session)),legacy=PREFIX+'suppressed/'+session;
    if(enrollment===null){const empty=()=>s.getItem(pref(session))===null&&s.getItem(data(session))===null&&s.getItem(legacy)===null&&keys(s,legacy+'/').length===0;
      if(!empty())return;return Object.freeze({excluded:()=>false,current:()=>{try{return empty();}catch{return false;}}});}
    if(!token(enrollment))return;
    if(cache!==null){if(cache.length>32000)return;const d=JSON.parse(cache);
      if(d?.format!==1||d.enrollment!==enrollment||!token(d.incarnation)||!localDigestScope(d.scope)||!digestTime(d.revision)||d.revision<1||d.revision>=Number.MAX_SAFE_INTEGER||
        !Array.isArray(d.sources)||d.sources.length>MAX_LATENT_DOCUMENTS||!d.sources.every((r:DigestSource)=>validDigestSource(r,now)))return;}
    const deny=readOnlySuppressions(s,session,enrollment,now);if(!deny)return;
    const current=(r:readonly ReviewedSource[]=[])=>{try{return s.getItem(pref(session))===enrollment&&s.getItem(data(session))===cache&&deny.current(r)&&
      s.getItem(pref(session))===enrollment&&s.getItem(data(session))===cache;}catch{return false;}};
    return current()?Object.freeze({excluded:(r:ReviewedSource)=>blockedTurn(deny.rows,r),current}):undefined;
  }catch{return;}
}
function parsed(s:Storage,key:string,max:number){const raw=s.getItem(key);if(!raw||raw.length>max)return;const value=own(JSON.parse(raw),'state');return value&&typeof value==='object'&&!Array.isArray(value)?value:undefined;}
export type ReviewedRecipient=Readonly<{scope:string;model:string;endpoint:string;pin:string}>;
export function savedReviewedRecipient(s:Storage):ReviewedRecipient|undefined{
  try{const settings=parsed(s,'ai-agent-settings',1024*1024),config=own(settings,'modelConfig'),provider=own(config,'provider'),modelRaw=own(config,'model'),base=own(config,'baseUrl');
    if(provider!=='ollama')return;const model=selectedOllamaTag(modelRaw),access=own(settings,'providerAccessPoints'),bound=access===undefined?undefined:own(access,'ollama');
    const endpoint=resolveOllamaEndpointChoice(bound,base);if(!model||!endpoint.ok)return;const scope=JSON.stringify(['manus-recipient-v2','ollama',model,endpoint.endpoint,'']);
    return localDigestScope(scope)?Object.freeze({scope,model,endpoint:endpoint.endpoint,pin:JSON.stringify([provider,modelRaw,base??null,bound??null])}):undefined;
  }catch{return;}
}
export function savedReviewedRows(s:Storage,session:string):readonly TranscriptMessage[]|undefined{
  try{if(!id(session))return;const agent=parsed(s,'manus-agent-store',1024*1024);if(own(agent,'currentSessionId')!==session)return;
    const sessions=own(agent,'sessions');if(!Array.isArray(sessions)||sessions.length>4096||sessions.filter(r=>own(r,'id')===session).length!==1)return;
    const state=parsed(s,'manus-transcript-store',6*1024*1024),rows=own(own(state,'messagesBySession'),session);
    return Array.isArray(rows)&&rows.length<=MAX_ROWS?rows:undefined;
  }catch{return;}
}
export function matchesReviewedComposer(row:TranscriptMessage|undefined,expected:Readonly<{id:string;taskId:string;objective:string;timestamp:number}>){
  try{const r=metadata(row);return r.id===expected.id&&r.taskId===expected.taskId&&r.role==='user'&&r.source==='composer'&&!r.private&&!r.special&&
    r.time===expected.timestamp&&r.scope===undefined&&r.marker===undefined&&text(r.record)===expected.objective;}catch{return false;}
}
