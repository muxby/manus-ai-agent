// Explicit single-use local OCR review-to-draft bridge. It never submits,
// queues, registers tools, reads a screen or calls a provider.
import { composerDrafts, type ComposerDraftScope, type ComposerDraftSnapshot, type SessionComposerDrafts } from '../../lib/composerDrafts';
import { readWindowOcrText, type WindowOcrText } from './windowOcrText';

export const LOCAL_OCR_DRAFT_CHAR_LIMIT = 2048;
export const LOCAL_OCR_DRAFT_BYTE_LIMIT = 4096;
export type LocalOcrDraftSource = Readonly<{ owner: string | null; result: WindowOcrText }>;
export type LocalOcrDraftSelection = Readonly<{ value: string; start: number; end: number }>;
export type LocalOcrDraftReview = Readonly<{
  text: string; scope: ComposerDraftScope; start: number; end: number;
}>;
type Refusal = {ok:false;message:string};
type Prepared = {ok:true;review:LocalOcrDraftReview} | Refusal;
type Committed = {ok:true} | Refusal;

const stale = 'The selected text, snapshot, session or draft changed. Select text and review it again.';
const badSelection = 'Select some visible text in the local OCR result (up to 2,048 characters and 4 KiB, without hidden control characters).';
const storageWarning = 'Resolve the current composer draft storage warning before adding selected text.';
const unavailable = 'Could not save the reviewed text locally. Your existing draft was not changed.';

type Staged = Readonly<{
  source:LocalOcrDraftSource; expected:ComposerDraftSnapshot; signal:AbortSignal;
  drafts:SessionComposerDrafts; owns:()=>boolean;
}>;
const stagedReviews = new WeakMap<LocalOcrDraftReview, Staged>();

function exactVisibleExcerpt(source:LocalOcrDraftSource, selection:LocalOcrDraftSelection):string|null {
  try {
    const result=readWindowOcrText(source.result);
    const {value,start,end}=selection;
    // The original read-only textarea must show the same exact UTF-16 string
    // as this local worker receipt. Do not normalize, trim or transform the
    // selected text (including leading/trailing whitespace).
    if(!result||value!==result.text||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||
        start<0||end<=start||end>value.length||end-start>LOCAL_OCR_DRAFT_CHAR_LIMIT)return null;
    const text=value.slice(start,end);
    if(!text.trim()||new TextEncoder().encode(text).byteLength>LOCAL_OCR_DRAFT_BYTE_LIMIT||
        /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\p{Cf}]/u.test(text))return null;
    // Reject malformed UTF-16, including half of a surrogate pair selected at
    // either endpoint. Genuine multilingual text and complete emoji stay exact.
    for(const char of text){
      if(char.length===1&&char.charCodeAt(0)>=0xd800&&char.charCodeAt(0)<=0xdfff)return null;
    }
    return text;
  } catch { return null; }
}
function ownsCurrent(source:LocalOcrDraftSource,scope:ComposerDraftScope,signal:AbortSignal,
  owns:()=>boolean,drafts:SessionComposerDrafts):boolean {
  try{return !signal.aborted&&scope.owner===source.owner&&drafts.isCurrent(scope)&&owns();}
  catch{return false;}
}

export function prepareLocalOcrDraft(
  source:LocalOcrDraftSource, selection:LocalOcrDraftSelection, signal:AbortSignal, owns:()=>boolean,
  drafts:SessionComposerDrafts=composerDrafts,
):Prepared {
  const scope=drafts.getScope();
  if(!ownsCurrent(source,scope,signal,owns,drafts))return {ok:false,message:stale};
  const text=exactVisibleExcerpt(source,selection);
  if(text===null)return {ok:false,message:badSelection};
  try {
    const expected=drafts.snapshot(scope);
    if(!ownsCurrent(source,scope,signal,owns,drafts))return {ok:false,message:stale};
    if(expected.issue)return {ok:false,message:storageWarning};
    // Freeze both the exact shown excerpt and the draft snapshot observed
    // BEFORE confirmation. A later edit is not a new implicit permission.
    const review=Object.freeze({text,scope,start:selection.start,end:selection.end});
    stagedReviews.set(review,Object.freeze({source,expected,signal,drafts,owns}));
    return {ok:true,review};
  } catch {return {ok:false,message:'Could not prepare the current draft review. No text was added.'};}
}

export function discardLocalOcrDraft(review:LocalOcrDraftReview):void {stagedReviews.delete(review);}

export function commitLocalOcrDraft(
  review:LocalOcrDraftReview, source:LocalOcrDraftSource, selection:LocalOcrDraftSelection,
  signal:AbortSignal,drafts:SessionComposerDrafts=composerDrafts,
):Committed {
  // Consume before any attempt, including stale, storage-failed and over-limit
  // cases. Retry requires a new exact user-visible review.
  const staged=stagedReviews.get(review);
  stagedReviews.delete(review);
  try {
    if(!staged||staged.source!==source||staged.signal!==signal||staged.drafts!==drafts||
        selection.start!==review.start||selection.end!==review.end||
        !ownsCurrent(source,review.scope,signal,staged.owns,drafts)||
        exactVisibleExcerpt(source,selection)!==review.text)return {ok:false,message:stale};
    if(!ownsCurrent(source,review.scope,signal,staged.owns,drafts))return {ok:false,message:stale};
    // The shared reviewed append is the only write: it checks the same owner
    // scope, expected snapshot and observed saved value. It never overwrites
    // a changed draft or removes an old draft on a failed reviewed write.
    const outcome=drafts.appendReviewed(review.scope,staged.expected,review.text,signal,
      ()=>ownsCurrent(source,review.scope,signal,staged.owns,drafts));
    switch(outcome) {
      case 'applied':return {ok:true};
      case 'storage-warning':return {ok:false,message:storageWarning};
      case 'storage-changed':return {ok:false,message:'The saved composer draft changed. Reopen its session to review it first. Nothing was overwritten.'};
      case 'storage-failed':return {ok:false,message:unavailable};
      case 'limit':return {ok:false,message:'Adding the text would exceed the local draft limit. Your existing draft was not changed.'};
      default:return {ok:false,message:stale};
    }
  } catch{return {ok:false,message:'Could not confirm the local draft update. Inspect the draft before trying again.'};}
}
