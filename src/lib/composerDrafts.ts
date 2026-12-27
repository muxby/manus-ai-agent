/** Local text drafts are deliberately independent from transcripts, tasks,
 * model memory and file capabilities. The legacy global key has no owner; it is
 * never read or copied into an active session. */
export const COMPOSER_DRAFT_PREFIX='manus-composer-draft-v2:';
export const MAX_SAVED_COMPOSER_DRAFT_BYTES=256*1024;
export type DraftOwner=string|null|undefined; // undefined means no unique live session
export interface ComposerDraftScope {readonly owner:DraftOwner;readonly generation:number;}
export interface ComposerDraftSnapshot {readonly text:string;readonly issue:string;}
type DraftChange=string|((previous:string)=>string);
interface DraftStorage {getItem(key:string):string|null;setItem(key:string,value:string):void;removeItem(key:string):void;}
export const EMPTY_COMPOSER_DRAFT:ComposerDraftSnapshot=Object.freeze({text:'',issue:''});
const invalidSnapshot=Object.freeze({text:'',issue:'Select a live session before editing its draft.'});
const unavailable='Could not save this draft locally. It will stay in this app run only. A previous saved copy may remain.';
const oversized='This draft exceeds the 256 KiB local save limit. It is kept in this app run only.';
export interface ComposerFocusRequest {readonly id:number;readonly scope:ComposerDraftScope;}
export type ReviewedDraftAppendOutcome='applied'|'stale'|'storage-warning'|'storage-changed'|'storage-failed'|'limit';

export function composerDraftKey(owner:DraftOwner):string|undefined{
  if(owner===undefined)return;
  if(owner===null)return COMPOSER_DRAFT_PREFIX+'new';
  if(typeof owner!=='string'||!owner||owner.length>160||/[\p{Cc}\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\uD800-\uDFFF]/u.test(owner))return;
  return COMPOSER_DRAFT_PREFIX+'session:'+encodeURIComponent(owner);
}
export function uniqueDraftOwner(current:string|null,sessions:readonly {id:string}[]):DraftOwner{
  if(current===null)return null;
  return composerDraftKey(current)&&sessions.filter(session=>session?.id===current).length===1?current:undefined;
}
const withinLimit=(text:string)=>text.length<=MAX_SAVED_COMPOSER_DRAFT_BYTES&&new TextEncoder().encode(text).byteLength<=MAX_SAVED_COMPOSER_DRAFT_BYTES;
export const appendDraftText=(previous:string,text:string)=>previous.trim()?`${previous.trimEnd()}\n\n${text}`:text;

export class SessionComposerDrafts {
  private scope:ComposerDraftScope=Object.freeze({owner:undefined,generation:0});
  private snapshots=new Map<string,ComposerDraftSnapshot>();
  private listeners=new Set<()=>void>();
  constructor(private readonly storage:()=>DraftStorage|undefined){}
  getScope=()=>this.scope;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  private notify(){this.listeners.forEach(listener=>listener());}
  selectOwner(owner:DraftOwner){
    if(owner===this.scope.owner)return;
    const oldKey=composerDraftKey(this.scope.owner);
    // Do not retain previous session text in memory if it is safely stored.
    // Unsaved text stays in its own in-memory slot for recovery in this run.
    if(oldKey&&!this.snapshots.get(oldKey)?.issue)this.snapshots.delete(oldKey);
    this.scope=Object.freeze({owner,generation:this.scope.generation+1});
    this.notify();
  }
  isCurrent(scope:ComposerDraftScope|null|undefined):boolean{
    return scope===this.scope&&composerDraftKey(scope?.owner)!==undefined;
  }
  snapshot=(scope:ComposerDraftScope):ComposerDraftSnapshot=>{
    if(scope!==this.scope)return EMPTY_COMPOSER_DRAFT;
    const key=composerDraftKey(scope.owner);
    if(!key)return invalidSnapshot;
    const cached=this.snapshots.get(key);
    if(cached)return cached;
    let snapshot:ComposerDraftSnapshot=EMPTY_COMPOSER_DRAFT;
    try{
      const storage=this.storage();
      if(!storage)throw Error('local draft store unavailable');
      const saved=storage.getItem(key);
      if(saved!==null) snapshot=withinLimit(saved)?Object.freeze({text:saved,issue:''}):Object.freeze({text:'',issue:'The saved draft exceeds the local save limit and was not opened.'});
    }catch{snapshot=Object.freeze({text:'',issue:unavailable});}
    this.snapshots.set(key,snapshot);
    return snapshot;
  };
  update(scope:ComposerDraftScope,change:DraftChange):boolean{
    if(!this.isCurrent(scope))return false;
    const key=composerDraftKey(scope.owner)!;
    const previous=this.snapshot(scope).text;
    const text=typeof change==='function'?change(previous):change;
    // A callback may itself route to another session. Check again before
    // persisting or notifying. No stale update may act on a later epoch.
    if(!this.isCurrent(scope)||typeof text!=='string')return false;
    let issue='';
    try{
      const storage=this.storage();
      if(!storage)throw Error('local draft store unavailable');
      if(!text)storage.removeItem(key);
      else if(!withinLimit(text)){storage.removeItem(key);issue=oversized;}
      else storage.setItem(key,text);
    }catch{
      issue=unavailable;
      // Avoid restoring old text as if it were the current unsaved draft.
      // Failure to clear is disclosed by the warning, never claimed erased.
      try{this.storage()?.removeItem(key);}catch{/* no stronger claim */}
    }
    this.snapshots.set(key,Object.freeze({text,issue}));
    this.notify();
    return true;
  }
  /** Explicit external-review handoff, unlike ordinary in-progress typing.
   * Append only to the exact clean cached snapshot whose saved text still
   * matches. A failed write must never erase the prior saved draft or replace
   * the in-memory copy. This is a synchronous observed-value guard, not a
   * cross-window atomic storage transaction.
   */
  appendReviewed(scope:ComposerDraftScope,expected:ComposerDraftSnapshot,text:string,signal:AbortSignal,
    stillCurrent?:()=>boolean):ReviewedDraftAppendOutcome {
    const current=()=>!signal.aborted&&this.isCurrent(scope)&&this.snapshot(scope)===expected&&
      !signal.aborted&&this.isCurrent(scope);
    if(!current())return 'stale';
    if(expected.issue)return 'storage-warning';
    const key=composerDraftKey(scope.owner)!;
    const next=expected.text?expected.text+'\n\n'+text:text;
    if(!withinLimit(next))return 'limit';
    try{
      const storage=this.storage();
      if(!storage)return 'storage-failed';
      // Resolve the actual setter before the observed-value read. Any
      // reentrant scope/receipt retirement during that property access must
      // fail before reading or writing the former owner's draft.
      const write=storage.setItem;
      if(!current())return 'stale';
      const saved=storage.getItem(key);
      if(!current())return 'stale';
      if((saved??'')!==expected.text)return 'storage-changed';
      // Local OCR also owns an exact visible selection. A reentrant raw
      // storage accessor can change that selection without changing the
      // composer generation or immediately delivering a selection event.
      if(stillCurrent&&(!stillCurrent()||!current()))return 'stale';
      Reflect.apply(write,storage,[key,next]);
    }catch{return 'storage-failed';}
    this.snapshots.set(key,Object.freeze({text:next,issue:''}));
    this.notify();
    return 'applied';
  }
  append(scope:ComposerDraftScope,text:string){
    return this.update(scope,previous=>appendDraftText(previous,text));
  }
  /** Called only by the explicit, live-session delete action, never by
   * selecting a different session. Does not read another draft. */
  removeSession(owner:string){
    const key=composerDraftKey(owner);
    if(!key)return; // This owner could never have a scoped saved draft.
    const storage=this.storage();
    if(!storage)throw Error('Saved session draft storage unavailable.');
    storage.removeItem(key);
    this.snapshots.delete(key);
    if(this.scope.owner===owner)this.notify();
  }
}
export const composerDrafts=new SessionComposerDrafts(()=>globalThis.localStorage);
