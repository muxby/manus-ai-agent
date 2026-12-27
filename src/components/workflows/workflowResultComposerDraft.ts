import { composerDrafts, type ComposerDraftScope, type ComposerDraftSnapshot, type SessionComposerDrafts } from '../../lib/composerDrafts';
import type { WorkflowResultReuseOwner } from './workflowResultReuse';

// Only explicit reviewed completed text, never partial results, approvals,
// diagram JSON, model requests or workflow runs.
export const WORKFLOW_DRAFT_CHAR_LIMIT=2048;
export const WORKFLOW_DRAFT_BYTE_LIMIT=4096;
export const staleWorkflowDraft='The reviewed workflow result, session or composer draft changed. Prepare a new review.';
const storageWarning='Resolve the current composer draft storage warning before adding workflow text.';
const storageChanged='The saved composer draft changed. Reopen its session to review it first. Nothing was overwritten.';
export function workflowResultDraftProblem(text:unknown):string|null {
  if(typeof text!=='string'||!text.trim())return 'Only non-blank completed workflow text can be added to a draft.';
  if(text.length>WORKFLOW_DRAFT_CHAR_LIMIT||new TextEncoder().encode(text).byteLength>WORKFLOW_DRAFT_BYTE_LIMIT)
    return 'The result exceeds the draft handoff limit (2,048 characters or 4 KiB). No text is truncated.';
  if(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\p{Cf}]/u.test(text))
    return 'The result contains hidden controls or carriage returns the composer cannot preserve safely.';
  for(const char of text)if(char.length===1&&char.charCodeAt(0)>=0xd800&&char.charCodeAt(0)<=0xdfff)
    return 'The result is not well-formed Unicode text.';
  return null;
}
export type WorkflowComposerSource=Readonly<{owner:WorkflowResultReuseOwner;text:string}>;
export type WorkflowComposerReview=Readonly<{text:string;scope:ComposerDraftScope;hadDraft:boolean}>;
type Refusal={ok:false;message:string};
type Prepared={ok:true;review:WorkflowComposerReview}|Refusal;
type Committed={ok:true}|Refusal;
type Staged=Readonly<{source:WorkflowComposerSource;signal:AbortSignal;owns:()=>boolean;expected:ComposerDraftSnapshot;drafts:SessionComposerDrafts}>;
const stagedReviews=new WeakMap<WorkflowComposerReview,Staged>();

function ownsCurrent(source:WorkflowComposerSource,scope:ComposerDraftScope,signal:AbortSignal,owns:()=>boolean,drafts:SessionComposerDrafts){
  try{
    const exact=()=>!signal.aborted&&scope.owner===source.owner.sessionId&&drafts.isCurrent(scope);
    return exact()&&source.owner.current()&&owns()&&source.owner.current()&&exact();
  }catch{return false;}
}
export function prepareWorkflowComposerDraft(source:WorkflowComposerSource,signal:AbortSignal,owns:()=>boolean,
  drafts:SessionComposerDrafts=composerDrafts):Prepared{
  try{
    const scope=drafts.getScope(),text=source.text;
    const current=()=>ownsCurrent(source,scope,signal,owns,drafts)&&source.text===text;
    if(!current())return {ok:false,message:staleWorkflowDraft};
    const problem=workflowResultDraftProblem(text);
    if(problem)return {ok:false,message:problem};
    const expected=drafts.snapshot(scope);
    if(!current())return {ok:false,message:staleWorkflowDraft};
    if(expected.issue)return {ok:false,message:storageWarning};
    const review=Object.freeze({text,scope,hadDraft:expected.text.length>0});
    stagedReviews.set(review,Object.freeze({source,signal,owns,expected,drafts}));
    return {ok:true,review};
  }catch{return {ok:false,message:'Could not prepare the current draft review. No text was added.'};}
}
export function discardWorkflowComposerDraft(review:WorkflowComposerReview){stagedReviews.delete(review);}

export function commitWorkflowComposerDraft(review:WorkflowComposerReview,source:WorkflowComposerSource,signal:AbortSignal,
  exactConfirmation:()=>boolean,drafts:SessionComposerDrafts=composerDrafts):Committed{
  const staged=stagedReviews.get(review);stagedReviews.delete(review);
  try{
    if(!staged||staged.source!==source||staged.signal!==signal||staged.drafts!==drafts)
      return {ok:false,message:staleWorkflowDraft};
    const exactScope=()=>!signal.aborted&&drafts.isCurrent(review.scope)&&source.text===review.text;
    // The exact visible UI predicate is the final potentially reentrant
    // source read. No further owner callback may change that preview
    // before the shared CAS's own final snapshot/scope check.
    const current=()=>exactScope()&&!workflowResultDraftProblem(review.text)&&
      ownsCurrent(source,review.scope,signal,staged.owns,drafts)&&exactConfirmation()&&exactScope();
    if(!current())return {ok:false,message:staleWorkflowDraft};
    // One immutable reviewed append. Read-side changes to the visible
    // confirmation or source are checked again after the storage read and
    // before the setter. A stale/failed write must preserve the old draft.
    const outcome=drafts.appendReviewed(review.scope,staged.expected,review.text,signal,current);
    if(outcome==='applied')return {ok:true};
    if(outcome==='storage-changed')return {ok:false,message:storageChanged};
    if(outcome==='storage-warning')return {ok:false,message:storageWarning};
    if(outcome==='limit')return {ok:false,message:'Adding the result would exceed the local draft limit. Nothing was overwritten.'};
    if(outcome==='storage-failed')return {ok:false,message:'Could not save the reviewed result locally. Your existing draft was not changed.'};
    return {ok:false,message:staleWorkflowDraft};
  }catch{return {ok:false,message:'Could not confirm the local draft update. Inspect the draft before trying again.'};}
}
