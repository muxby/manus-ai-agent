import { describe, expect, it } from 'vitest';
import { composerDraftKey, MAX_SAVED_COMPOSER_DRAFT_BYTES, SessionComposerDrafts } from '../../src/lib/composerDrafts';
import { prepareLocalOcrDraft, commitLocalOcrDraft, discardLocalOcrDraft,
  type LocalOcrDraftReview, type LocalOcrDraftSelection, type LocalOcrDraftSource } from '../../src/components/screen/localOcrDraft';

const a='fixture-ocr-a', b='fixture-ocr-b', keyA=composerDraftKey(a)!,keyB=composerDraftKey(b)!;
const source=(text='prefix  café 😀\nfinish',owner:string|null=a):LocalOcrDraftSource=>
  Object.freeze({owner,result:Object.freeze({text,truncated:false})});
const range=(s:LocalOcrDraftSource,start=0,end=s.result.text.length):LocalOcrDraftSelection=>
  Object.freeze({value:s.result.text,start,end});
function storageFixture(aDraft='A existing  \n'){
  const saved=new Map([[keyA,aDraft],[keyB,'B unchanged']]);
  let writes=0, removes=0,failWrite=false,failRead=false,onRead:(()=>void)|null=null;
  const store=new SessionComposerDrafts(()=>({
    getItem(key){if(failRead)throw Error('fixture read failure');onRead?.();return saved.get(key)??null;},
    setItem(key,value){if(failWrite)throw Error('fixture write failure');writes++;saved.set(key,value);},
    removeItem(key){removes++;saved.delete(key);},
  }));
  store.selectOwner(a);
  return {store,saved,counts:()=>[writes,removes],failWrite:()=>{failWrite=true;},failRead:()=>{failRead=true;},
    onRead:(fn:()=>void)=>{onRead=fn;}};
}
const signal=()=>new AbortController().signal;
function review(f:ReturnType<typeof storageFixture>,s:LocalOcrDraftSource,selection:LocalOcrDraftSelection,
  sgn:AbortSignal,owns=()=>true):LocalOcrDraftReview{
  const r=prepareLocalOcrDraft(s,selection,sgn,owns,f.store);
  if(r.ok===false)throw Error(r.message);
  return r.review;
}

describe('local OCR selected-text review and owner-safe append',()=>{
  it('keeps exact visible whitespace and multilingual text; no save until one successful reviewed append',()=>{
    const f=storageFixture(),s=source(),selection=range(s,6,16);
    const expected=s.result.text.slice(6,16),sgn=signal();
    const r=review(f,s,selection,sgn);
    expect(r.text).toBe(expected);
    expect(f.counts()).toEqual([0,0]);
    expect(f.saved.get(keyA)).toBe('A existing  \n');
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store)).toEqual({ok:true});
    expect(f.saved.get(keyA)).toBe('A existing  \n\n\n'+expected);
    expect(f.saved.get(keyB)).toBe('B unchanged');
    expect(f.counts()).toEqual([1,0]);
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store).ok).toBe(false);
    expect(f.counts()).toEqual([1,0]);
  });
  it('refuses empty, out-of-range, normalized/mismatched, invisible or oversized selections without writes',()=>{
    const f=storageFixture(),s=source(),sgn=signal();
    for(const selection of [range(s,0,0),range(s,-1,2),range(s,3,2),range(s,0,999),range(s,1.5,3),
      {...range(s),value:s.result.text+' '}]){
      expect(prepareLocalOcrDraft(s,selection,sgn,()=>true,f.store).ok).toBe(false);
    }
    for(const text of ['  \n\t','x'.repeat(2049),'€'.repeat(1400),'a\u202eb','x\u200by','a\u0000b','a\rb','\ud800','x\u200dy','x\u200cy','x\u00ady']){
      const bad=source(text);
      expect(prepareLocalOcrDraft(bad,range(bad),sgn,()=>true,f.store).ok).toBe(false);
    }
    const emoji=source('😀');
    expect(prepareLocalOcrDraft(emoji,range(emoji,0,1),sgn,()=>true,f.store).ok).toBe(false);
    expect(prepareLocalOcrDraft(emoji,range(emoji),sgn,()=>true,f.store).ok).toBe(true);
    expect(f.counts()).toEqual([0,0]);
  });
  it('consumes forged/stale/cancelled review attempts and requires the exact receipt, range and one-shot signal',()=>{
    const f=storageFixture(),s=source('VISIBLE TEXT'),selection=range(s,0,7),sgn=signal();
    let current=true;
    const r=review(f,s,selection,sgn,()=>current);
    expect(commitLocalOcrDraft({...r},s,selection,sgn,f.store).ok).toBe(false);
    current=false;
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store).ok).toBe(false);
    current=true;
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store).ok).toBe(false);
    for(const bad of [
      (r:LocalOcrDraftReview)=>commitLocalOcrDraft(r,source('VISIBLE TEXT'),selection,sgn,f.store),
      (r:LocalOcrDraftReview)=>commitLocalOcrDraft(r,s,range(s,1,8),sgn,f.store),
      (r:LocalOcrDraftReview)=>commitLocalOcrDraft(r,s,{...selection,value:'CHANGED'},sgn,f.store),
      (r:LocalOcrDraftReview)=>commitLocalOcrDraft(r,s,selection,signal(),f.store),
      (r:LocalOcrDraftReview)=>commitLocalOcrDraft(r,s,selection,sgn,storageFixture().store),
    ]){
      const prepared=review(f,s,selection,sgn);
      expect(bad(prepared).ok).toBe(false);
      expect(commitLocalOcrDraft(prepared,s,selection,sgn,f.store).ok).toBe(false);
    }
    const c=new AbortController(),retired=review(f,s,selection,c.signal);
    discardLocalOcrDraft(retired);c.abort();
    expect(commitLocalOcrDraft(retired,s,selection,c.signal,f.store).ok).toBe(false);
    expect(f.counts()).toEqual([0,0]);
  });
  it('refuses A-B-A owner changes, wrong/ambiguous owner, and permits the exact new-session draft owner',()=>{
    const f=storageFixture(),s=source('VISIBLE TEXT'),sgn=signal(),selection=range(s);
    const r=review(f,s,selection,sgn);
    f.store.selectOwner(b);f.store.selectOwner(a);
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store).ok).toBe(false);
    f.store.selectOwner(b);
    expect(prepareLocalOcrDraft(s,selection,sgn,()=>true,f.store).ok).toBe(false);
    f.store.selectOwner(undefined);
    expect(prepareLocalOcrDraft(s,selection,sgn,()=>true,f.store).ok).toBe(false);
    f.store.selectOwner(null);
    const fresh=source('New visible text',null),freshRange=range(fresh),r2=review(f,fresh,freshRange,sgn);
    expect(commitLocalOcrDraft(r2,fresh,freshRange,sgn,f.store)).toEqual({ok:true});
    expect(f.saved.get(composerDraftKey(null)!)).toBe(fresh.result.text);
    expect(f.saved.get(keyA)).toBe('A existing  \n');
    expect(f.saved.get(keyB)).toBe('B unchanged');
  });
  it('refuses later in-memory and saved-draft changes instead of appending to newer words',()=>{
    const f=storageFixture(),s=source('VISIBLE'),selection=range(s),sgn=signal();
    const r=review(f,s,selection,sgn);
    f.store.update(f.store.getScope(),'A edited');
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store).ok).toBe(false);
    expect(f.saved.get(keyA)).toBe('A edited');
    expect(f.counts()).toEqual([1,0]);
    const r2=review(f,s,selection,sgn);
    f.saved.set(keyA,'A saved externally');
    expect(commitLocalOcrDraft(r2,s,selection,sgn,f.store)).toMatchObject({ok:false,message:expect.stringContaining('saved composer draft changed')});
    expect(f.saved.get(keyA)).toBe('A saved externally');
    expect(f.counts()).toEqual([1,0]);
  });
  it('refuses unavailable, failed and over-limit saved drafts without removing or overwriting prior text',()=>{
    const s=source('VISIBLE'),selection=range(s),sgn=signal();
    const warning=storageFixture();warning.failRead();
    expect(prepareLocalOcrDraft(s,selection,sgn,()=>true,warning.store)).toMatchObject({ok:false,message:expect.stringContaining('storage warning')});
    expect(warning.saved.get(keyA)).toBe('A existing  \n');
    expect(warning.counts()).toEqual([0,0]);
    const f=storageFixture(),r=review(f,s,selection,sgn);f.failWrite();
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store)).toMatchObject({ok:false,message:expect.stringContaining('existing draft was not changed')});
    expect(f.saved.get(keyA)).toBe('A existing  \n');
    expect(f.store.snapshot(f.store.getScope()).text).toBe('A existing  \n');
    expect(f.counts()).toEqual([0,0]);
    const full=storageFixture('x'.repeat(MAX_SAVED_COMPOSER_DRAFT_BYTES)),r2=review(full,s,selection,sgn);
    expect(commitLocalOcrDraft(r2,s,selection,sgn,full.store)).toMatchObject({ok:false,message:expect.stringContaining('draft limit')});
    expect(full.saved.get(keyA)?.length).toBe(MAX_SAVED_COMPOSER_DRAFT_BYTES);
    expect(full.counts()).toEqual([0,0]);
  });
  it('refuses exact scope retirement during the observed storage read before commit',()=>{
    const f=storageFixture(),s=source('VISIBLE'),selection=range(s),sgn=signal(),r=review(f,s,selection,sgn);
    f.onRead(()=>{f.store.selectOwner(b);f.store.selectOwner(a);});
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store).ok).toBe(false);
    expect(f.saved.get(keyA)).toBe('A existing  \n');
    expect(f.saved.get(keyB)).toBe('B unchanged');
    expect(f.counts()).toEqual([0,0]);
  });

  it('reports an unexpected post-write notification exception as unconfirmed, never retries it',()=>{
    const f=storageFixture(),s=source('VISIBLE'),selection=range(s),sgn=signal(),r=review(f,s,selection,sgn);
    // A shared draft listener could throw after its own synchronous save.
    // This is not a definite storage-failed outcome or permission to retry.
    f.store.subscribe(()=>{throw Error('fixture notification failure');});
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store)).toMatchObject({ok:false,message:expect.stringContaining('Could not confirm')});
    expect(f.saved.get(keyA)).toBe('A existing  \n\n\nVISIBLE');
    expect(commitLocalOcrDraft(r,s,selection,sgn,f.store).ok).toBe(false);
    expect(f.counts()).toEqual([1,0]);
  });

  it('same-session local receipt retirement aborts the observed storage read before any write',()=>{
    const f=storageFixture(),s=source('VISIBLE'),selection=range(s),controller=new AbortController();
    let current=true;
    const r=review(f,s,selection,controller.signal,()=>current);
    const oldScope=f.store.getScope();
    // The composer scope stays the same (e.g. workspace view ABA). The
    // renderer must keep its consuming controller reachable until settlement.
    f.onRead(()=>{current=false;controller.abort();});
    expect(commitLocalOcrDraft(r,s,selection,controller.signal,f.store).ok).toBe(false);
    expect(f.store.getScope()).toBe(oldScope);
    expect(f.saved.get(keyA)).toBe('A existing  \n');
    expect(f.saved.get(keyB)).toBe('B unchanged');
    expect(f.counts()).toEqual([0,0]);
  });
});

describe('reviewed local draft bound setter',()=>{
  it.each(['receipt','scope'] as const)('stops before the raw saved draft read/write when the setter getter retires the %s',mode=>{
    const saved=new Map([[keyA,'A existing  \n'],[keyB,'B unchanged']]);
    let reads=0,writes=0,removes=0,armed=false;
    const controller=new AbortController();
    const store:SessionComposerDrafts=new SessionComposerDrafts(()=>({
      getItem(key){reads++;return saved.get(key)??null;},
      get setItem(){
        if(armed){
          if(mode==='receipt')controller.abort();
          else {store.selectOwner(b);store.selectOwner(a);}
        }
        return (key:string,value:string)=>{writes++;saved.set(key,value);};
      },
      removeItem(key){removes++;saved.delete(key);},
    }));
    store.selectOwner(a);
    const s=source('VISIBLE PNG TEXT'),selection=range(s,0,7);
    const prepared=prepareLocalOcrDraft(s,selection,controller.signal,()=>true,store);
    if(prepared.ok===false)throw Error(prepared.message);
    const priorReads=reads;armed=true;
    expect(commitLocalOcrDraft(prepared.review,s,selection,controller.signal,store).ok).toBe(false);
    expect(reads).toBe(priorReads);
    expect([writes,removes]).toEqual([0,0]);
    expect(saved.get(keyA)).toBe('A existing  \n');
    expect(saved.get(keyB)).toBe('B unchanged');
    expect(commitLocalOcrDraft(prepared.review,s,selection,controller.signal,store).ok).toBe(false);
  });

  it('refuses a same-owner visible selection change in the raw saved draft accessor without a scope change or abort',()=>{
    const f=storageFixture(),s=source('VISIBLE PNG TEXT'),controller=new AbortController();
    const original=range(s,0,7),changed=range(s,0,3);
    let visible=original;
    const scope=f.store.getScope();
    const prepared=review(f,s,original,controller.signal,()=>visible===original);
    f.onRead(()=>{visible=changed;});
    expect(commitLocalOcrDraft(prepared,s,original,controller.signal,f.store).ok).toBe(false);
    expect(controller.signal.aborted).toBe(false);expect(f.store.getScope()).toBe(scope);
    expect(f.counts()).toEqual([0,0]);expect(f.saved.get(keyA)).toBe('A existing  \n');
    expect(f.saved.get(keyB)).toBe('B unchanged');
    // The consumed old review never authorizes a retry; a fresh explicitly
    // reviewed current excerpt is the only permitted new append.
    expect(commitLocalOcrDraft(prepared,s,original,controller.signal,f.store).ok).toBe(false);
    f.onRead(()=>{});
    const fresh=review(f,s,changed,controller.signal,()=>visible===changed);
    expect(commitLocalOcrDraft(fresh,s,changed,controller.signal,f.store)).toEqual({ok:true});
    expect(f.saved.get(keyA)).toBe('A existing  \n\n\nVIS');
    expect(f.saved.get(keyB)).toBe('B unchanged');expect(f.counts()).toEqual([1,0]);
  });
});
