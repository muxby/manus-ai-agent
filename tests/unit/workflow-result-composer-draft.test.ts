import {describe,it,expect} from 'vitest';
import {SessionComposerDrafts,composerDraftKey} from '../../src/lib/composerDrafts';
import {
  prepareWorkflowComposerDraft,commitWorkflowComposerDraft,discardWorkflowComposerDraft,workflowResultDraftProblem,
} from '../../src/components/workflows/workflowResultComposerDraft';

function fixture(){
  const key=composerDraftKey('a')!,values=new Map<string,string>([[key,'existing  \n']]);
  let readHook=()=>{},live=true,visible=true,writes=0;
  const drafts=new SessionComposerDrafts(()=>({
    getItem:k=>{const value=values.get(k)??null;readHook();return value;},
    setItem:(k,v)=>{writes++;values.set(k,v);},removeItem:k=>values.delete(k),
  }));
  drafts.selectOwner('a');
  const owner={sessionId:'a',current:()=>live,dispose:()=>{live=false;}};
  const source=Object.freeze({owner,text:'  α\tβ 😊\n'});
  const controller=new AbortController();
  const prepare=()=>prepareWorkflowComposerDraft(source,controller.signal,()=>visible,drafts);
  const begin=()=>{const attempt=prepare();if('message' in attempt)throw Error(attempt.message);return attempt.review;};
  const commit=(receipt:ReturnType<typeof begin>,confirmation=()=>true)=>
    commitWorkflowComposerDraft(receipt,source,controller.signal,confirmation,drafts);
  return {drafts,values,key,owner,source,controller,prepare,begin,commit,
    changed:()=>{visible=false;},hook:(callback:()=>void)=>{readHook=callback;},writes:()=>writes};
}
describe('manual reviewed workflow result draft handoff',()=>{
  it('preserves old bytes and exact Unicode text; one receipt permits one write',()=>{
    const f=fixture(),review=f.begin();
    expect(review.text).toBe(f.source.text);expect(review.hadDraft).toBe(true);
    expect(f.values.get(f.key)).toBe('existing  \n');expect(f.writes()).toBe(0);
    expect(f.commit(review)).toEqual({ok:true});
    expect(f.values.get(f.key)).toBe('existing  \n\n\n'+f.source.text);
    expect(f.commit(review).ok).toBe(false);expect(f.writes()).toBe(1);
  });
  it('rejects cancellation, forged source or receipt, stale visible result or owner',()=>{
    for(const invalidate of [
      (f:ReturnType<typeof fixture>,r:ReturnType<ReturnType<typeof fixture>['begin']>)=>discardWorkflowComposerDraft(r),
      (f:ReturnType<typeof fixture>)=>f.controller.abort(),
      (f:ReturnType<typeof fixture>)=>f.changed(),
      (f:ReturnType<typeof fixture>)=>f.owner.dispose(),
    ]){
      const f=fixture(),r=f.begin();invalidate(f,r);
      expect(f.commit(r).ok).toBe(false);expect(f.writes()).toBe(0);
    }
    const f=fixture(),r=f.begin();
    expect(f.commit({...r}).ok).toBe(false);
    expect(commitWorkflowComposerDraft(r,{...f.source},f.controller.signal,()=>true,f.drafts).ok).toBe(false);
    expect(f.commit(r).ok).toBe(false);expect(f.writes()).toBe(0);
  });
  it('refuses a session ABA and draft edits even if text returns to its old value',()=>{
    const f=fixture(),r=f.begin();f.drafts.selectOwner('b');f.drafts.selectOwner('a');
    expect(f.commit(r).ok).toBe(false);expect(f.writes()).toBe(0);
    const g=fixture(),s=g.begin(),scope=g.drafts.getScope();
    g.drafts.update(scope,'new');g.drafts.update(scope,'existing  \n');
    expect(g.commit(s).ok).toBe(false);expect(g.writes()).toBe(2);
  });
  it('rechecks exact current confirmation after storage read, and preserves changed external storage',()=>{
    const f=fixture(),r=f.begin();let ready=true;f.hook(()=>{ready=false;});
    expect(f.commit(r,()=>ready).ok).toBe(false);expect(f.writes()).toBe(0);
    const g=fixture(),s=g.begin();g.values.set(g.key,'external change');
    expect(g.commit(s).ok).toBe(false);expect(g.values.get(g.key)).toBe('external change');expect(g.writes()).toBe(0);
  });
  it('rejects blank text, hidden controls, malformed Unicode and size violations without truncation',()=>{
    for(const bad of ['', ' \n\t', 'x\r\n','x\u200b','x\u2028','x\u0000','x\ud800','x'.repeat(2049),'界'.repeat(2048)])
      expect(workflowResultDraftProblem(bad)).not.toBeNull();
    expect(workflowResultDraftProblem(' α😊\t\n ')).toBeNull();
  });
});
