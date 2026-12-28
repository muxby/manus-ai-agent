import {readEligibleManualMcpText,type MCPManualResult} from '../agent-core/mcp/MCPClient';
import type {ManualManifest} from '../agent-core/mcp/ManualToolContract';
import {composerDrafts,type ComposerDraftScope,type ComposerDraftSnapshot,type SessionComposerDrafts} from './composerDrafts';

// Only actual, currently eligible manual result receipts. Never parse the
// display JSON or accept caller-supplied text as an MCP result.
export type ManualMcpResultDraftSource=Readonly<{manifest:ManualManifest;result:MCPManualResult;selectionSignal:AbortSignal;resultSignal:AbortSignal}>;
export type ManualMcpResultDraftReview=Readonly<{text:string;scope:ComposerDraftScope;hadDraft:boolean}>;
type Refusal={ok:false;message:string};
type Prepared={ok:true;review:ManualMcpResultDraftReview}|Refusal;
type Committed={ok:true}|Refusal;
type Staged=Readonly<{source:ManualMcpResultDraftSource;signal:AbortSignal;owns:()=>boolean;expected:ComposerDraftSnapshot;drafts:SessionComposerDrafts}>;
const stagedReviews=new WeakMap<ManualMcpResultDraftReview,Staged>();
export const staleMcpResultDraft='The reviewed MCP result, selected session or composer draft changed. Prepare a new review.';
const warning='Resolve the current composer draft storage warning before adding MCP result text.';
const changed='The saved composer draft changed. Reopen its session to review it first. Nothing was overwritten.';
const eligible=(source:ManualMcpResultDraftSource)=>readEligibleManualMcpText(source.manifest,source.result);
function exact(source:ManualMcpResultDraftSource,scope:ComposerDraftScope,signal:AbortSignal,text:string,drafts:SessionComposerDrafts){
  return !signal.aborted&&!source.selectionSignal.aborted&&!source.resultSignal.aborted&&
    drafts.isCurrent(scope)&&eligible(source)===text;
}
function current(source:ManualMcpResultDraftSource,scope:ComposerDraftScope,signal:AbortSignal,text:string,owns:()=>boolean,drafts:SessionComposerDrafts){
  try{return exact(source,scope,signal,text,drafts)&&owns()===true&&exact(source,scope,signal,text,drafts);}
  catch{return false;}
}

export function prepareManualMcpResultDraft(source:ManualMcpResultDraftSource,signal:AbortSignal,owns:()=>boolean,
  drafts:SessionComposerDrafts=composerDrafts):Prepared{
  try{
    const scope=drafts.getScope(),text=eligible(source);
    if(text===undefined||!current(source,scope,signal,text,owns,drafts))return {ok:false,message:staleMcpResultDraft};
    const expected=drafts.snapshot(scope);
    if(!current(source,scope,signal,text,owns,drafts))return {ok:false,message:staleMcpResultDraft};
    if(expected.issue)return {ok:false,message:warning};
    const review=Object.freeze({text,scope,hadDraft:expected.text.length>0});
    stagedReviews.set(review,Object.freeze({source,signal,owns,expected,drafts}));
    return {ok:true,review};
  }catch{return {ok:false,message:'Could not prepare the actual MCP text for review. No text was added.'};}
}
export function discardManualMcpResultDraft(review:ManualMcpResultDraftReview){stagedReviews.delete(review);}

export function commitManualMcpResultDraft(review:ManualMcpResultDraftReview,source:ManualMcpResultDraftSource,signal:AbortSignal,
  exactConfirmation:()=>boolean,drafts:SessionComposerDrafts=composerDrafts):Committed{
  const staged=stagedReviews.get(review);stagedReviews.delete(review);
  try{
    if(!staged||staged.source!==source||staged.signal!==signal||staged.drafts!==drafts)return {ok:false,message:staleMcpResultDraft};
    // The final UI predicate reads the still-visible exact preview after the
    // parent selection's potentially reentrant raw storage check. There is
    // no later source callback before the CAS's final local scope check.
    const live=()=>current(source,review.scope,signal,review.text,staged.owns,drafts)&&
      exactConfirmation()===true&&exact(source,review.scope,signal,review.text,drafts);
    if(!live())return {ok:false,message:staleMcpResultDraft};
    const outcome=drafts.appendReviewed(review.scope,staged.expected,review.text,signal,live);
    if(outcome==='applied')return {ok:true};
    if(outcome==='storage-warning')return {ok:false,message:warning};
    if(outcome==='storage-changed')return {ok:false,message:changed};
    if(outcome==='limit')return {ok:false,message:'Adding the result would exceed the local draft limit. Nothing was overwritten.'};
    if(outcome==='storage-failed')return {ok:false,message:'Could not save the reviewed result locally. Your existing draft was not changed.'};
    return {ok:false,message:staleMcpResultDraft};
  }catch{return {ok:false,message:'Could not confirm the local draft update. Inspect the draft before trying again.'};}
}
