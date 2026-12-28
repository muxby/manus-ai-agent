import {describe,expect,it} from 'vitest';
import {SessionComposerDrafts,composerDraftKey} from '../../src/lib/composerDrafts';
import type {TranscriptEvent} from '../../src/store/useTranscriptStore';
import {captureRecordedResult} from '../../src/components/agent/recordedUtilityResult';
import {
  commitRecordedResultDraft,discardRecordedResultDraft,ownsRecordedDraftSnapshot,prepareRecordedResultDraft,
  readRecordedDraftText,recordedDraftTextProblem,type RecordedDraftSource,type RecordedDraftReview,
} from '../../src/components/agent/recordedResultComposerDraft';

const owner='recorded-draft-unit',text='{\n\t"color": "blue"\n}\n ';
const row=(changes:Partial<TranscriptEvent>={}):TranscriptEvent=>({
  id:'fixture-result',sessionId:owner,type:'tool_result',label:'Result: Utility.prettyJson',
  detail:text,timestamp:1,success:true,...changes,
});
function fixture(initial='existing draft \n'){
  const saved=new Map<string,string>(),hooks:{read?:()=>void;write?:()=>void}={};
  let writes=0;
  const drafts=new SessionComposerDrafts(()=>({
    getItem(key){hooks.read?.();return saved.get(key)??null;},
    setItem(key,value){hooks.write?.();writes++;saved.set(key,value);},
    removeItem(key){saved.delete(key);},
  }));
  drafts.selectOwner(owner);
  const scope=drafts.getScope(),key=composerDraftKey(owner)!;
  drafts.update(scope,initial);
  writes=0;
  const event=row();let events:readonly TranscriptEvent[]=[event],owned=true;
  const selection=captureRecordedResult(owner,events,event,'live')!;
  const source:RecordedDraftSource=Object.freeze({selection,currentEvents:()=>events});
  const controller=new AbortController();
  const prepare=()=>{
    const result=prepareRecordedResultDraft(source,controller.signal,()=>owned,drafts);
    if(!result.ok)throw Error('Expected review');
    return result.review;
  };
  const commit=(review:RecordedDraftReview,visible=()=>true)=>commitRecordedResultDraft(review,source,controller.signal,visible,drafts);
  return {drafts,scope,saved,key,hooks,event,selection,source,controller,prepare,commit,
    writes:()=>writes,replace:(value:readonly TranscriptEvent[])=>{events=value;},lose:()=>{owned=false;}};
}

describe('reviewed live recorded utility draft policy',()=>{
  it('keeps exact nonblank plain text and applies the explicit limits without truncation',()=>{
    const event=row(),selection=captureRecordedResult(owner,[event],event,'live')!;
    expect(readRecordedDraftText(selection,owner,[event])).toBe(text);
    for(const invalid of ['', ' \t\n','one\r\ntwo','a\u0000b','a\u0085b','a\u2028b','a\u202eb','a\ud800b','x'.repeat(2049),'界'.repeat(1366)]){
      expect(recordedDraftTextProblem(invalid)).not.toBeNull();
      const bad=row({detail:invalid}),captured=captureRecordedResult(owner,[bad],bad,'live')!;
      expect(readRecordedDraftText(captured,owner,[bad])).toBeUndefined();
    }
    expect(recordedDraftTextProblem('x'.repeat(2048))).toBeNull();
    expect(recordedDraftTextProblem('é'.repeat(2048))).toBeNull();
  });
  it('refuses failure, replay, private and withheld, unsupported, duplicate, replaced, old or ambiguous records',()=>{
    const event=row(),selected=captureRecordedResult(owner,[event],event,'live')!;
    expect(readRecordedDraftText(captureRecordedResult(owner,[event],event,'replay')!,owner,[event])).toBeUndefined();
    const failed=row({success:false});
    expect(readRecordedDraftText(captureRecordedResult(owner,[failed],failed,'live')!,owner,[failed])).toBeUndefined();
    for(const unsafe of [
      row({privateNoteTask:true}),row({privateFileTask:true}),
      row({label:'Result: Workspace.readText'}),
      row({detail:'Selected-file task result withheld from activity log.'}),
      row({detail:'Private note-task result withheld from activity log.'}),
    ]) expect(captureRecordedResult(owner,[unsafe],unsafe,'live')).toBeUndefined();
    expect(readRecordedDraftText(selected,'other',[event])).toBeUndefined();
    expect(readRecordedDraftText(selected,owner,[{...event}])).toBeUndefined();
    expect(readRecordedDraftText(selected,owner,[event,{...event}])).toBeUndefined();
    const later=Array.from({length:8},(_,index)=>row({id:'later-'+index}));
    expect(readRecordedDraftText(selected,owner,[event,...later])).toBeUndefined();
    expect(readRecordedDraftText(selected,owner,Array.from({length:301},(_,index)=>row({id:'many-'+index})))).toBeUndefined();
    const sparse=[event];sparse.length=2;
    expect(readRecordedDraftText(selected,owner,sparse)).toBeUndefined();
    let accessorReads=0;
    const malformed=[event];Object.defineProperty(malformed,'1',{get(){++accessorReads;return row({id:'getter'});}});
    expect(readRecordedDraftText(selected,owner,malformed)).toBeUndefined();expect(accessorReads).toBe(0);
    Object.defineProperty(event,'detail',{get(){++accessorReads;return text;}});
    expect(readRecordedDraftText(selected,owner,[event])).toBeUndefined();expect(accessorReads).toBe(0);
  });
  it('appends once to the exact cached and saved draft, preserving every earlier character',()=>{
    const f=fixture(),review=f.prepare();
    expect(review).toEqual({text,scope:f.scope,hadDraft:true});
    expect(ownsRecordedDraftSnapshot(review,f.drafts)).toBe(true);
    expect(f.writes()).toBe(0);
    expect(f.commit(review)).toEqual({ok:true});
    expect(f.saved.get(f.key)).toBe('existing draft \n\n\n'+text);
    expect(f.drafts.snapshot(f.scope).text).toBe('existing draft \n\n\n'+text);
    expect(f.writes()).toBe(1);
    expect(f.commit(review).ok).toBe(false);expect(f.writes()).toBe(1);
    expect(ownsRecordedDraftSnapshot(review,f.drafts)).toBe(false);
    const empty=fixture(''),emptyReview=empty.prepare();
    expect(emptyReview.hadDraft).toBe(false);
    expect(empty.commit(emptyReview).ok).toBe(true);expect(empty.saved.get(empty.key)).toBe(text);
  });
  it('refuses every stale record, scope, abort, discarded or changed draft without copying or writing',()=>{
    for(const act of [
      (f:ReturnType<typeof fixture>)=>f.replace([{...f.event}]),
      (f:ReturnType<typeof fixture>)=>f.replace([f.event,{...f.event}]),
      (f:ReturnType<typeof fixture>)=>f.lose(),
      (f:ReturnType<typeof fixture>)=>f.controller.abort(),
      (f:ReturnType<typeof fixture>)=>{f.drafts.selectOwner('other');f.drafts.selectOwner(owner);},
      (f:ReturnType<typeof fixture>)=>{f.drafts.update(f.scope,'temporary edit');f.drafts.update(f.scope,'existing draft \n');},
      (f:ReturnType<typeof fixture>)=>{f.saved.set(f.key,'other saved draft');},
    ]){
      const f=fixture(),review=f.prepare();act(f);
      const before=f.saved.get(f.key),writes=f.writes();
      expect(f.commit(review).ok).toBe(false);
      expect(f.saved.get(f.key)).toBe(before);expect(f.writes()).toBe(writes);
    }
    const f=fixture(),review=f.prepare();discardRecordedResultDraft(review);
    expect(f.commit(review).ok).toBe(false);expect(f.writes()).toBe(0);
  });
  it('checks the exact source and final preview again after raw draft storage is read',()=>{
    const f=fixture(),review=f.prepare();let visible=true;
    f.hooks.read=()=>{visible=false;};
    expect(f.commit(review,()=>visible).ok).toBe(false);
    expect(f.saved.get(f.key)).toBe('existing draft \n');expect(f.writes()).toBe(0);
    const g=fixture(),second=g.prepare();
    g.hooks.read=()=>g.replace([{...g.event}]);
    expect(g.commit(second).ok).toBe(false);expect(g.writes()).toBe(0);
  });
  it('preserves the old saved and in-memory draft when the write fails',()=>{
    const f=fixture(),review=f.prepare();f.hooks.write=()=>{throw Error('fixture write refused');};
    expect(f.commit(review).ok).toBe(false);expect(f.saved.get(f.key)).toBe('existing draft \n');
    expect(f.drafts.snapshot(f.scope).text).toBe('existing draft \n');expect(f.writes()).toBe(0);
  });
});
