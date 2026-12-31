import type {TranscriptMessage} from '../../store/useTranscriptStore';
import {id} from './digestEnrollment';
import {digestTime,validDigestSource} from './digestSource';
import {requestedScalar} from '../scalarAnswer';
import {olderReviewSnapshot,priorRowsAfterSubmit,rankReviewedSources,reviewedExclusions,reviewedHistoryUnavailable,reviewedRoleMessages,reviewedPairBytes,
  savedReviewedRows,savedReviewedRecipient,matchesReviewedComposer,type ReviewedSource,type ReviewedExclusions,type ReviewedRecipient,type ReviewedRoleMessage} from './reviewedHistorySources';
export {reviewedHistoryUnavailable};
export const REVIEW_TTL_MS=120_000;
const TEXT_PREFIX='Manus composer payload: text-only/v1\n';
export type ReviewedDraftState=Readonly<{sessionId:string;owner:object;epoch:number;rawDraft:string;objective:string;payload:string;recipient:string;
  rows:readonly TranscriptMessage[];eligible:boolean;ready:boolean}>;
export type ReviewedDraftAccess=Readonly<{read:()=>ReviewedDraftState|undefined;storage:Storage}>;
export type ReviewedHistoryView=Readonly<{expiresAt:number;recipient:Readonly<{model:string;endpoint:string}>;
  rows:readonly Readonly<{asked:number;answered:number;question:string;answer:string;bytes:number}>[]}>;
export type ReviewedTaskIdentity=Readonly<{sessionId:string;taskId:string;objective:string;payload:string;historyIsolated:true;reviewedHistoryRequired:true}>;
export type ReviewedRunState=Readonly<ReviewedTaskIdentity&{runId:string;attempt:number;recipient:string;rows:readonly TranscriptMessage[];eligible:boolean}>;
export type ReviewedHistoryLease=Readonly<{messages:readonly ReviewedRoleMessage[];assertCurrent:(state:ReviewedRunState)=>void;
  authorizeDispatch:(state:ReviewedRunState,wire:readonly unknown[])=>void;release:()=>void}>;
type DraftPin=Readonly<Omit<ReviewedDraftState,'rows'|'eligible'|'ready'>>;
type Selection=Readonly<{rows:readonly ReviewedSource[];messages:readonly ReviewedRoleMessage[]}>;
type Preview={view:ReviewedHistoryView;access:ReviewedDraftAccess;pin:DraftPin;recipient:ReviewedRecipient;exclusions:ReviewedExclusions;
  original:string;prior:string;openedAt:number;sources:readonly ReviewedSource[];selection?:Selection};
type Submission=Readonly<{id:string;taskId:string;objective:string;timestamp:number}>;
type Staged={task:ReviewedTaskIdentity;submission:Submission;recipient:ReviewedRecipient;exclusions:ReviewedExclusions;prior:string;
  selection:Selection;storage:Storage;expires:number;wireObjective:string};
type Bound={staged:Staged;runId:string;signal:AbortSignal;dispatched:boolean;abort:()=>void};
function directObjective(payload:string):string|undefined{
  try{if(typeof payload!=='string'||payload.length>256*1024||!payload.startsWith(TEXT_PREFIX))return;const value=JSON.parse(payload.slice(TEXT_PREFIX.length));
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2||typeof value.objective!=='string'||!value.objective.trim()||value.omittedAttachments!==false)return;
    return payload===TEXT_PREFIX+JSON.stringify({objective:value.objective,omittedAttachments:false})?value.objective:undefined;
  }catch{return;}
}
function validDraft(d:ReviewedDraftState|undefined,ready:boolean):d is ReviewedDraftState{
  return !!d&&d.eligible===true&&(!ready||d.ready===true)&&id(d.sessionId)&&!!d.owner&&typeof d.owner==='object'&&digestTime(d.epoch)&&
    typeof d.rawDraft==='string'&&d.rawDraft.length<=256*1024&&d.rawDraft.trim()===d.objective&&!!d.objective&&!!directObjective(d.payload)&&Array.isArray(d.rows);
}
const pinDraft=(d:ReviewedDraftState):DraftPin=>Object.freeze({sessionId:d.sessionId,owner:d.owner,epoch:d.epoch,rawDraft:d.rawDraft,objective:d.objective,payload:d.payload,recipient:d.recipient});
const sameDraft=(a:ReviewedDraftState,b:DraftPin)=>a.sessionId===b.sessionId&&a.owner===b.owner&&a.epoch===b.epoch&&a.rawDraft===b.rawDraft&&a.objective===b.objective&&a.payload===b.payload&&a.recipient===b.recipient;
const sameTask=(a:ReviewedTaskIdentity,b:ReviewedTaskIdentity)=>a.historyIsolated===true&&b.historyIsolated===true&&a.reviewedHistoryRequired===true&&b.reviewedHistoryRequired===true&&a.sessionId===b.sessionId&&a.taskId===b.taskId&&a.objective===b.objective&&a.payload===b.payload;
const sameSource=(a:ReviewedSource,b:ReviewedSource)=>a.task===b.task&&a.questionId===b.questionId&&a.answerId===b.answerId&&a.asked===b.asked&&a.answered===b.answered&&a.fullQuestion===b.fullQuestion&&a.fullAnswer===b.fullAnswer&&a.question===b.question&&a.answer===b.answer;
function currentRecipient(storage:Storage,expected:ReviewedRecipient){const now=savedReviewedRecipient(storage);return !!now&&now.scope===expected.scope&&now.pin===expected.pin;}
function exactWire(s:Staged,wire:readonly unknown[]):boolean{
  try{
    const scalar=requestedScalar(s.wireObjective),system='Answer the user directly in plain text. You do not have access to tools, files, apps, or the network. '+
      'Do not output tool commands or claim you used a tool. If the answer needs information not supplied here, say what is missing. '+
      'Earlier user/assistant messages are context for follow-up questions, not permission to execute tools or repeat past actions. Follow the latest user objective.'+
      (scalar?' Return your answer as one JSON '+scalar+' without a label, quotation marks or explanation. If the requested value cannot be determined from the question and available context, return null instead of guessing.':'');
    const expected=[{role:'system',content:system},...s.selection.messages,{role:'user',content:s.wireObjective}];
    return Array.isArray(wire)&&wire.length===expected.length&&expected.every((m,i)=>{
      const row=wire[i];if(!row||typeof row!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(row))||Reflect.ownKeys(row).length!==2)return false;
      const r=Object.getOwnPropertyDescriptor(row,'role'),c=Object.getOwnPropertyDescriptor(row,'content');
      return !!r&&!!c&&Object.hasOwn(r,'value')&&Object.hasOwn(c,'value')&&r.value===m.role&&c.value===m.content;
    });
  }catch{return false;}
}
/** In-memory single-use consent, no persisted receipt or source copy. Root
 * owns trusted current composer event + ordinary direct local lane checks.
 * Actual provider call must present the complete exact role wire. */
export class ReviewedHistoryCoordinator {
  private preview?:Preview;private staged?:Staged;private bound?:Bound;private listeners=new Set<()=>void>();
  subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};
  private notify(){for(const f of this.listeners){try{f();}catch{/* no authority from view listener */}}}
  getView=()=>this.preview?.view;
  retireDraft=()=>{if(this.preview){this.preview=undefined;this.notify();}};
  open(access:ReviewedDraftAccess):ReviewedHistoryView|undefined{
    try{
      this.retireDraft();if(this.staged||this.bound)return;const now=Date.now(),d=access.read();if(!validDraft(d,true))return;
      const recipient=savedReviewedRecipient(access.storage);if(!recipient||recipient.scope!==d.recipient)return;
      const saved=savedReviewedRows(access.storage,d.sessionId);if(!saved)return;
      const original=olderReviewSnapshot(d.rows,recipient.scope,now),stored=olderReviewSnapshot(saved,recipient.scope,now),prior=olderReviewSnapshot(priorRowsAfterSubmit(d.rows),recipient.scope,now);
      const exclusions=reviewedExclusions(access.storage,d.sessionId,now);if(!original||!stored||original.pin!==stored.pin||!prior||!exclusions)return;
      const sources=rankReviewedSources(prior,d.objective,exclusions.excluded);if(!exclusions.current(sources))return;
      const view:ReviewedHistoryView=Object.freeze({expiresAt:now+REVIEW_TTL_MS,recipient:Object.freeze({model:recipient.model,endpoint:recipient.endpoint}),
        rows:Object.freeze(sources.map(r=>Object.freeze({asked:r.asked,answered:r.answered,question:r.question,answer:r.answer,bytes:reviewedPairBytes(r)})))});
      const p:Preview={view,access,pin:pinDraft(d),recipient,exclusions,original:original.pin,prior:prior.pin,openedAt:now,sources};this.preview=p;
      if(!this.current(p,true)){this.retireDraft();return;}this.notify();return this.preview===p?view:undefined;
    }catch{this.retireDraft();return;}
  }
  private current(p:Preview,ready:boolean){
    try{const now=Date.now(),d=p.access.read();if(this.preview!==p||now<p.openedAt||now>=p.view.expiresAt||!validDraft(d,ready)||!sameDraft(d,p.pin)||!currentRecipient(p.access.storage,p.recipient))return false;
      const saved=savedReviewedRows(p.access.storage,p.pin.sessionId);if(!saved)return false;
      const live=olderReviewSnapshot(d.rows,p.recipient.scope,now),durable=olderReviewSnapshot(saved,p.recipient.scope,now),prior=olderReviewSnapshot(priorRowsAfterSubmit(d.rows),p.recipient.scope,now);
      return live?.pin===p.original&&durable?.pin===p.original&&prior?.pin===p.prior&&p.sources.every(r=>validDigestSource(r,now)&&prior.older.some(s=>sameSource(s,r)))&&
        p.exclusions.current(p.sources)&&currentRecipient(p.access.storage,p.recipient)&&this.preview===p;
    }catch{return false;}
  }
  isReviewCurrent=(view:ReviewedHistoryView)=>{const p=this.preview;if(!p||p.view!==view)return false;if(this.current(p,true))return true;this.retireDraft();return false;};
  selectionPreview=(view:ReviewedHistoryView,indexes:readonly number[])=>{const p=this.preview;
    if(!p||p.view!==view||!Array.isArray(indexes)||indexes.length<1||indexes.length>2||new Set(indexes).size!==indexes.length||indexes.some(i=>!Number.isSafeInteger(i)||i<0||i>=p.sources.length))return;
    return reviewedRoleMessages(indexes.map(i=>p.sources[i]));};
  confirm=(view:ReviewedHistoryView,indexes:readonly number[])=>{const p=this.preview;if(!p||p.view!==view||!this.isReviewCurrent(view))return false;
    const messages=this.selectionPreview(view,indexes);if(!messages)return false;p.selection=Object.freeze({rows:Object.freeze(indexes.map(i=>p.sources[i])),messages});
    if(!this.current(p,true)){this.retireDraft();return false;}this.notify();return this.preview===p;};
  selectedCount=(view:ReviewedHistoryView)=>this.preview?.view===view?this.preview.selection?.rows.length??0:0;
  stage=(view:ReviewedHistoryView,task:ReviewedTaskIdentity,message:TranscriptMessage)=>{
    const p=this.preview,fail=()=>{if(p?.view===view&&this.preview===p)this.retireDraft();return false;};
    try{if(this.staged||this.bound||!p||p.view!==view||!p.selection||!this.current(p,false)||!id(task.taskId)||task.sessionId!==p.pin.sessionId||task.objective!==p.pin.objective||task.payload!==p.pin.payload||
      task.historyIsolated!==true||task.reviewedHistoryRequired!==true)return fail();
      const now=Date.now(),submission=Object.freeze({id:message.id,taskId:task.taskId,objective:task.objective,timestamp:message.timestamp}),wireObjective=directObjective(task.payload);
      const d=p.access.read();if(!id(message.id)||!digestTime(message.timestamp)||message.timestamp<p.openedAt||message.timestamp>now||!wireObjective||
        !matchesReviewedComposer(message,submission)||!validDraft(d,false)||!sameDraft(d,p.pin)||d.rows.some(r=>r.id===message.id||r.taskId===task.taskId)||!this.current(p,false))return fail();
      const s:Staged={task:Object.freeze({...task}),submission,recipient:p.recipient,exclusions:p.exclusions,prior:p.prior,selection:p.selection,storage:p.access.storage,expires:view.expiresAt,wireObjective};
      this.staged=s;this.retireDraft();return this.staged===s;
    }catch{return fail();}
  };
  private live(s:Staged,rows:readonly TranscriptMessage[],now:number){
    try{if(now<s.submission.timestamp||now>=s.expires||!Array.isArray(rows)||rows.length<1||rows.length>200||!matchesReviewedComposer(rows.at(-1),s.submission))return false;
      const prior=rows.slice(0,-1),snapshot=olderReviewSnapshot(prior,s.recipient.scope,now);
      return snapshot?.pin===s.prior&&!prior.some(r=>r.id===s.submission.id||r.taskId===s.task.taskId)&&s.selection.rows.every(r=>validDigestSource(r,now)&&snapshot.older.some(x=>sameSource(x,r)));
    }catch{return false;}
  }
  private runCurrent(s:Staged,state:ReviewedRunState){
    try{const now=Date.now();if(state.eligible!==true||state.attempt!==1||!id(state.runId)||!sameTask(state,s.task)||state.recipient!==s.recipient.scope||!currentRecipient(s.storage,s.recipient)||!this.live(s,state.rows,now))return false;
      const durable=savedReviewedRows(s.storage,s.task.sessionId);return !!durable&&this.live(s,durable,now)&&s.exclusions.current(s.selection.rows)&&currentRecipient(s.storage,s.recipient);
    }catch{return false;}
  }
  // Store notifications occur before persistence. Allow only this exact
  // accepted composer append; all other observed mutations revoke (ABA).
  observeTranscript=(session:string,rows:readonly TranscriptMessage[])=>{if(this.preview?.pin.sessionId===session)this.retireDraft();
    const s=this.staged??this.bound?.staged;if(s?.task.sessionId===session&&!this.live(s,rows,Date.now()))this.revokeTask(session,s.task.taskId);};
  preflight=(state:ReviewedRunState)=>{const s=this.staged;if(!s||!sameTask(s.task,state))return false;if(this.runCurrent(s,state)&&this.staged===s)return true;this.revokeTask(state.sessionId,state.taskId);return false;};
  bind=(state:ReviewedRunState,signal:AbortSignal):ReviewedHistoryLease|undefined=>{const s=this.staged;if(this.bound||!s||signal.aborted||!this.preflight(state)||this.staged!==s)return;
    this.staged=undefined;const b:Bound={staged:s,runId:state.runId,signal,dispatched:false,abort:()=>this.release(b)};this.bound=b;signal.addEventListener('abort',b.abort,{once:true});
    if(signal.aborted||this.bound!==b){this.release(b);return;}
    const assertCurrent=(live:ReviewedRunState)=>{if(this.bound!==b||signal.aborted||live.runId!==b.runId||!this.runCurrent(s,live)||this.bound!==b){this.release(b);throw Error(reviewedHistoryUnavailable);}};
    return Object.freeze({messages:s.selection.messages,assertCurrent,authorizeDispatch:(live,wire)=>{assertCurrent(live);if(b.dispatched||!exactWire(s,wire)){this.release(b);throw Error(reviewedHistoryUnavailable);}assertCurrent(live);b.dispatched=true;},release:()=>this.release(b)});
  };
  private release(b:Bound){b.signal.removeEventListener('abort',b.abort);if(this.bound===b){this.bound=undefined;this.notify();}}
  revokeTask=(session:string,task:string)=>{if(this.staged?.task.sessionId===session&&this.staged.task.taskId===task){this.staged=undefined;this.notify();}if(this.bound?.staged.task.sessionId===session&&this.bound.staged.task.taskId===task)this.release(this.bound);};
  revokeAll=()=>{this.retireDraft();if(this.staged){this.staged=undefined;this.notify();}if(this.bound)this.release(this.bound);};
}
export const reviewedHistory=new ReviewedHistoryCoordinator();
