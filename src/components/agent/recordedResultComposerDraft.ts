import {composerDrafts,type ComposerDraftScope,type ComposerDraftSnapshot,type SessionComposerDrafts} from '../../lib/composerDrafts';
import type {TranscriptEvent} from '../../store/useTranscriptStore';
import {ownsRecordedResult,type RecordedResultDisclosure} from './recordedUtilityResult';

export const RECORDED_DRAFT_CHAR_LIMIT=2048;
export const RECORDED_DRAFT_BYTE_LIMIT=4096;
export const staleRecordedDraft='The recorded result, session or composer draft changed. Prepare a new review.';
const warning='Resolve the current composer draft storage warning before adding recorded text.';
const changed='The saved composer draft changed. Reopen its session to review it first. Nothing was overwritten.';

export function recordedDraftTextProblem(text:unknown):string|null {
  if(typeof text!=='string'||!text.trim())return 'Only non-blank recorded text is eligible.';
  if(text.length>RECORDED_DRAFT_CHAR_LIMIT||new TextEncoder().encode(text).byteLength>RECORDED_DRAFT_BYTE_LIMIT)
    return 'The recorded text exceeds the draft handoff limit (2,048 characters or 4 KiB). Nothing is truncated.';
  if(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\p{Cf}]/u.test(text))
    return 'The recorded text contains hidden controls or carriage returns.';
  for(const char of text)if(char.length===1&&char.charCodeAt(0)>=0xd800&&char.charCodeAt(0)<=0xdfff)
    return 'The recorded text is not well-formed Unicode.';
  return null;
}

/** Only already retained text, not proof of an authenticated computation.
 * Replay, failed/private/withheld/unsupported or ambiguous records stay
 * read-only. Limit the ordinary store's retained array, not just the text. */
export function readRecordedDraftText(selection:RecordedResultDisclosure,owner:string,
  events:readonly TranscriptEvent[]|undefined):string|undefined{
  try{
    if(!owner||selection.owner!==owner||selection.placement!=='live'||selection.success!==true||
      !Array.isArray(events))return;
    const length=Object.getOwnPropertyDescriptor(events,'length')?.value;
    if(!Number.isSafeInteger(length)||length<0||length>300)return;
    // The store normally supplies dense JSON records. Refuse ambiguous
    // array slots and accessor IDs before the existing disclosure check.
    const rows:TranscriptEvent[]=[];
    for(let i=0;i<length;i++){
      const slot=Object.getOwnPropertyDescriptor(events,String(i));
      if(!slot||!Object.hasOwn(slot,'value')||!slot.value||typeof slot.value!=='object')return;
      const id=Object.getOwnPropertyDescriptor(slot.value,'id');
      if(!id||!Object.hasOwn(id,'value')||typeof id.value!=='string'||!id.value)return;
      rows.push(slot.value);
    }
    if(Object.getOwnPropertyDescriptor(events,'length')?.value!==length)return;
    const record=selection.record;
    for(const field of ['sessionId','type','label','detail','success','privateFileTask','privateNoteTask']){
      const value=Object.getOwnPropertyDescriptor(record,field);
      if(value?!Object.hasOwn(value,'value'):field in record)return;
    }
    if(!rows.slice(-8).includes(record)||!ownsRecordedResult(selection,owner,rows)||recordedDraftTextProblem(selection.detail))return;
    return selection.detail;
  }catch{return;}
}

export type RecordedDraftSource=Readonly<{
  selection:RecordedResultDisclosure;
  currentEvents:()=>readonly TranscriptEvent[]|undefined;
}>;
export type RecordedDraftReview=Readonly<{text:string;scope:ComposerDraftScope;hadDraft:boolean}>;
type Refusal={ok:false;message:string};
type Prepared={ok:true;review:RecordedDraftReview}|Refusal;
type Committed={ok:true}|Refusal;
type Staged=Readonly<{source:RecordedDraftSource;signal:AbortSignal;owns:()=>boolean;expected:ComposerDraftSnapshot;drafts:SessionComposerDrafts}>;
const stagedReviews=new WeakMap<RecordedDraftReview,Staged>();

function scopeCurrent(source:RecordedDraftSource,scope:ComposerDraftScope,signal:AbortSignal,drafts:SessionComposerDrafts){
  return !signal.aborted&&scope.owner===source.selection.owner&&drafts.isCurrent(scope);
}
function exactSource(source:RecordedDraftSource,scope:ComposerDraftScope,signal:AbortSignal,drafts:SessionComposerDrafts,text:string){
  return scopeCurrent(source,scope,signal,drafts)&&readRecordedDraftText(source.selection,source.selection.owner,source.currentEvents())===text&&
    scopeCurrent(source,scope,signal,drafts);
}
export function prepareRecordedResultDraft(source:RecordedDraftSource,signal:AbortSignal,owns:()=>boolean,
  drafts:SessionComposerDrafts=composerDrafts):Prepared{
  try{
    const scope=drafts.getScope(),text=source.selection.detail;
    const current=()=>exactSource(source,scope,signal,drafts,text)&&owns()===true&&exactSource(source,scope,signal,drafts,text);
    if(!current())return {ok:false,message:staleRecordedDraft};
    const expected=drafts.snapshot(scope);
    if(!current())return {ok:false,message:staleRecordedDraft};
    if(expected.issue)return {ok:false,message:warning};
    const review=Object.freeze({text,scope,hadDraft:expected.text.length>0});
    stagedReviews.set(review,Object.freeze({source,signal,owns,expected,drafts}));
    return {ok:true,review};
  }catch{return {ok:false,message:'Could not prepare this recorded text for review. Nothing was added.'};}
}
export function discardRecordedResultDraft(review:RecordedDraftReview){stagedReviews.delete(review);}
export function ownsRecordedDraftSnapshot(review:RecordedDraftReview,drafts:SessionComposerDrafts=composerDrafts){
  try{
    const staged=stagedReviews.get(review);
    return !!staged&&staged.drafts===drafts&&!staged.signal.aborted&&drafts.isCurrent(review.scope)&&
      drafts.snapshot(review.scope)===staged.expected&&drafts.isCurrent(review.scope)&&!staged.signal.aborted;
  }catch{return false;}
}

export function commitRecordedResultDraft(review:RecordedDraftReview,source:RecordedDraftSource,signal:AbortSignal,
  exactConfirmation:()=>boolean,drafts:SessionComposerDrafts=composerDrafts):Committed{
  const staged=stagedReviews.get(review);stagedReviews.delete(review);
  try{
    if(!staged||staged.source!==source||staged.signal!==signal||staged.drafts!==drafts)
      return {ok:false,message:staleRecordedDraft};
    // Recheck the actual source and owner before the last exact visible
    // confirmation. No later source read between that check and the
    // shared observed-value CAS's final local scope/snapshot check.
    const current=()=>exactSource(source,review.scope,signal,drafts,review.text)&&
      staged.owns()===true&&exactSource(source,review.scope,signal,drafts,review.text)&&
      exactConfirmation()===true&&scopeCurrent(source,review.scope,signal,drafts);
    if(!current())return {ok:false,message:staleRecordedDraft};
    const outcome=drafts.appendReviewed(review.scope,staged.expected,review.text,signal,current);
    if(outcome==='applied')return {ok:true};
    if(outcome==='storage-warning')return {ok:false,message:warning};
    if(outcome==='storage-changed')return {ok:false,message:changed};
    if(outcome==='limit')return {ok:false,message:'Adding the recorded text would exceed the local draft limit. Nothing was overwritten.'};
    if(outcome==='storage-failed')return {ok:false,message:'Could not save the reviewed text locally. Your existing draft was not changed.'};
    return {ok:false,message:staleRecordedDraft};
  }catch{return {ok:false,message:'Could not confirm the local draft update. Inspect the draft before trying again.'};}
}
