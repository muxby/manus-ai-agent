// Explicit review-to-composer handoff. No discovery, tools/call, registration,
// model submission, credential access or transport action belongs here.
import { manualArgumentHelpText, type ManualManifest } from '../agent-core/mcp/ManualToolContract';
import { composerDrafts, type ComposerDraftScope, type SessionComposerDrafts } from './composerDrafts';

export type ManualMcpDraftReview = Readonly<{text:string;scope:ComposerDraftScope}>;
export type ManualMcpDraftResult = {ok:true;scope:ComposerDraftScope}|{ok:false;message:string};
export type CommitManualMcpDraft = (review:ManualMcpDraftReview, manifest:ManualManifest, signal:AbortSignal)=>ManualMcpDraftResult;
const reviews = new WeakMap<ManualMcpDraftReview,Readonly<{
  manifest:ManualManifest;signal:AbortSignal;drafts:SessionComposerDrafts;current?:()=>boolean;
}>>();
const stale = 'The selected MCP contract or composer session changed. Prepare and review a new draft.';

export function prepareManualMcpDraft(
  manifest:ManualManifest, signal:AbortSignal, drafts:SessionComposerDrafts=composerDrafts, stillCurrent?:()=>boolean,
):ManualMcpDraftReview {
  const scope=drafts.getScope();
  const current=()=>!signal.aborted&&drafts.isCurrent(scope)&&(!stillCurrent||stillCurrent()===true)&&!signal.aborted&&drafts.isCurrent(scope);
  if(!current())throw Error(stale);
  const text=manualArgumentHelpText(manifest);
  if(!current())throw Error(stale);
  const review=Object.freeze({text,scope});
  reviews.set(review,Object.freeze({manifest,signal,drafts,current:stillCurrent}));
  return review;
}

export function discardManualMcpDraft(review:ManualMcpDraftReview):void {reviews.delete(review);}

/** One preview can append once to exactly its original selected session epoch.
 * Consume before any attempt, including a stale/failed append. Existing draft
 * characters are preserved; an over-limit or unreadable draft is not replaced.
 * This prepares text only. The caller may focus the composer, never submit it.
 */
export function commitManualMcpDraft(
  review:ManualMcpDraftReview, manifest:ManualManifest, signal:AbortSignal, drafts:SessionComposerDrafts=composerDrafts,
):ManualMcpDraftResult {
  const staged=reviews.get(review);reviews.delete(review);
  if(!staged||staged.manifest!==manifest||staged.signal!==signal||staged.drafts!==drafts||
      signal.aborted||!drafts.isCurrent(review.scope))return {ok:false,message:stale};
  try{
    const current=()=>!signal.aborted&&drafts.isCurrent(review.scope)&&(!staged.current||staged.current()===true)&&!signal.aborted&&drafts.isCurrent(review.scope);
    if(!current()||review.text!==manualArgumentHelpText(manifest)||!current())return {ok:false,message:stale};
    const existing=drafts.snapshot(review.scope);
    if(!current())return {ok:false,message:stale};
    const outcome=drafts.appendReviewed(review.scope,existing,review.text,signal,staged.current?current:undefined);
    switch(outcome){
      case 'applied':return {ok:true,scope:review.scope};
      case 'storage-warning':return {ok:false,message:'Resolve the current composer draft storage warning before adding this summary.'};
      case 'limit':return {ok:false,message:'Adding this summary would exceed the existing composer draft limit. Your draft was not changed.'};
      case 'storage-changed':return {ok:false,message:'The saved composer draft changed. Reopen its session to review the current draft first. Nothing was overwritten.'};
      case 'storage-failed':return {ok:false,message:'Could not save the reviewed summary locally. Your existing draft was not changed.'};
      default:return {ok:false,message:stale};
    }
  }catch{return {ok:false,message:'Could not add the reviewed summary to the current composer. No tool was called.'};}
}
