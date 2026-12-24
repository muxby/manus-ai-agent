import { afterEach, describe, expect, it, vi } from 'vitest';
import { composerDraftKey, COMPOSER_DRAFT_PREFIX, MAX_SAVED_COMPOSER_DRAFT_BYTES, SessionComposerDrafts, uniqueDraftOwner } from '../../src/lib/composerDrafts';
const fixtureStorage=()=>{
  const values=new Map<string,string>(),reads:string[]=[],writes:string[]=[],removes:string[]=[];
  const storage={getItem:(key:string)=>{reads.push(key);return values.get(key)??null;},setItem:(key:string,value:string)=>{writes.push(key);values.set(key,value);},removeItem:(key:string)=>{removes.push(key);values.delete(key);}};
  return {values,reads,writes,removes,storage};
};
afterEach(()=>{vi.unstubAllGlobals();vi.resetModules();});

describe('local session-scoped unsent text drafts',()=>{
  it('restores only the exact selected owner and never loads the unowned legacy text',()=>{
    const f=fixtureStorage(),a=composerDraftKey('session_a')!,b=composerDraftKey('session_b')!,unselected=composerDraftKey(null)!;
    f.values.set('manus-composer-draft','unowned legacy synthetic text');f.values.set(a,'A previous draft');f.values.set(b,'B previous draft');f.values.set(unselected,'New session draft');
    const drafts=new SessionComposerDrafts(()=>f.storage);
    drafts.selectOwner('session_a');const first=drafts.getScope();
    expect(drafts.snapshot(first).text).toBe('A previous draft');expect(f.reads).toEqual([a]);
    expect(drafts.update(first,'A updated draft')).toBe(true);
    drafts.selectOwner('session_b');const second=drafts.getScope();
    expect(drafts.snapshot(second).text).toBe('B previous draft');expect(f.reads).toEqual([a,b]);
    let staleInvoked=false;
    expect(drafts.update(first,()=>{staleInvoked=true;return 'wrong owner';})).toBe(false);expect(staleInvoked).toBe(false);
    expect(drafts.snapshot(first).text).toBe('');
    expect(drafts.update(second,'B updated draft')).toBe(true);
    drafts.selectOwner('session_a');const returned=drafts.getScope();
    expect(returned).not.toBe(first);expect(drafts.snapshot(returned).text).toBe('A updated draft');
    expect(drafts.update(first,'late same-ID callback')).toBe(false);
    expect(drafts.append(returned,'explicit chosen text')).toBe(true);
    expect(f.values.get(a)).toBe('A updated draft\n\nexplicit chosen text');
    expect(f.values.get(b)).toBe('B updated draft');
    expect(f.values.get('manus-composer-draft')).toBe('unowned legacy synthetic text');
    drafts.selectOwner(null);expect(drafts.snapshot(drafts.getScope()).text).toBe('New session draft');
    expect(f.reads).not.toContain('manus-composer-draft');
    const reload=new SessionComposerDrafts(()=>f.storage);
    reload.selectOwner('session_a');expect(reload.snapshot(reload.getScope()).text).toBe('A updated draft\n\nexplicit chosen text');
    reload.selectOwner('session_b');expect(reload.snapshot(reload.getScope()).text).toBe('B updated draft');
  });

  it('rejects unknown, duplicate, stale and switched-during-update owners',()=>{
    expect(uniqueDraftOwner(null,[])).toBeNull();
    expect(uniqueDraftOwner('a',[{id:'a'},{id:'a'}])).toBeUndefined();
    expect(uniqueDraftOwner('a',[{id:'b'}])).toBeUndefined();
    expect(uniqueDraftOwner('a',[{id:'a'}])).toBe('a');
    expect(composerDraftKey(undefined)).toBeUndefined();
    expect(composerDraftKey('')).toBeUndefined();
    expect(composerDraftKey('a\u202Eb')).toBeUndefined();
    expect(composerDraftKey('a\uD800')).toBeUndefined();
    expect(composerDraftKey('new')).not.toBe(composerDraftKey(null));
    expect(composerDraftKey('A')).not.toBe(composerDraftKey('a'));
    const f=fixtureStorage(),drafts=new SessionComposerDrafts(()=>f.storage);
    drafts.selectOwner('a');const first=drafts.getScope();drafts.update(first,'a original');
    expect(drafts.update(first,previous=>{drafts.selectOwner('b');return previous+' stale';})).toBe(false);
    expect(drafts.snapshot(drafts.getScope()).text).toBe('');
    expect(f.values.get(composerDraftKey('a')!)).toBe('a original');
    expect(f.values.has(composerDraftKey('b')!)).toBe(false);
    drafts.selectOwner(undefined);expect(drafts.update(drafts.getScope(),'hidden')).toBe(false);
    expect(drafts.snapshot(drafts.getScope()).text).toBe('');
  });

  it('clears only the source of an accepted send or exact session delete',()=>{
    const f=fixtureStorage(),drafts=new SessionComposerDrafts(()=>f.storage);
    const a=composerDraftKey('a')!,b=composerDraftKey('b')!,blank=composerDraftKey(null)!;
    f.values.set(a,'A');f.values.set(b,'B');f.values.set(blank,'unsent new');
    drafts.selectOwner(null);const origin=drafts.getScope();
    // Failed staging leaves this value; accepted staging clears the original
    // scope before the new session is selected.
    expect(drafts.snapshot(origin).text).toBe('unsent new');
    expect(drafts.update(origin,'')).toBe(true);
    drafts.selectOwner('new-session');
    expect(drafts.snapshot(drafts.getScope()).text).toBe('');
    expect(f.values.has(blank)).toBe(false);
    expect(f.values.get(a)).toBe('A');expect(f.values.get(b)).toBe('B');
    const reads=[...f.reads];
    drafts.removeSession('a');
    expect(f.values.has(a)).toBe(false);
    expect(f.values.get(b)).toBe('B');
    expect(f.reads).toEqual(reads);
    expect(f.removes).toContain(a);
  });

  it('keeps oversized or failed-storage drafts only in their own memory slot with a truthful warning',()=>{
    const f=fixtureStorage(),drafts=new SessionComposerDrafts(()=>f.storage),a=composerDraftKey('a')!;
    drafts.selectOwner('a');const first=drafts.getScope();
    const max='é'.repeat(MAX_SAVED_COMPOSER_DRAFT_BYTES/2);
    expect(drafts.update(first,max)).toBe(true);expect(f.values.get(a)).toBe(max);
    const larger=max+'x';
    expect(drafts.update(first,larger)).toBe(true);
    expect(drafts.snapshot(first).text).toBe(larger);
    expect(drafts.snapshot(first).issue).toContain('256 KiB');
    expect(f.values.has(a)).toBe(false);
    drafts.selectOwner('b');expect(drafts.snapshot(drafts.getScope()).text).toBe('');
    drafts.selectOwner('a');expect(drafts.snapshot(drafts.getScope()).text).toBe(larger);
    const failStore={...f.storage,setItem:()=>{throw Error('fixture quota');},removeItem:()=>{throw Error('fixture remove');}};
    const unavailable=new SessionComposerDrafts(()=>failStore);
    f.values.set(a,'Prior saved copy');
    unavailable.selectOwner('a');const scope=unavailable.getScope();
    expect(unavailable.update(scope,'New unsaved text')).toBe(true);
    expect(unavailable.snapshot(scope).text).toBe('New unsaved text');
    expect(unavailable.snapshot(scope).issue).toContain('A previous saved copy may remain');
    expect(()=>unavailable.removeSession('a')).toThrow();
    expect(f.values.get(a)).toBe('Prior saved copy');
  });

  it('follows real AgentStore session changes synchronously and removes only its exact draft when deletion is allowed',async()=>{
    const f=fixtureStorage();vi.stubGlobal('localStorage',f.storage);
    const {useAgentStore:agents}=await import('../../src/store/useAgentStore');
    const {composerDrafts:drafts}=await import('../../src/lib/composerDrafts');
    const store=()=>agents.getState();
    store().addSession({id:'a',title:'A',status:'idle',timestamp:1});store().addSession({id:'b',title:'B',status:'idle',timestamp:2});
    store().setCurrentSession('a');const old=drafts.getScope();
    expect(old.owner).toBe('a');drafts.update(old,'A unsent');
    store().setCurrentSession('b');const other=drafts.getScope();expect(other.owner).toBe('b');
    expect(drafts.update(old,'late A')).toBe(false);expect(drafts.snapshot(other).text).toBe('');
    drafts.update(other,'B unsent');
    store().setCurrentSession('a');expect(drafts.snapshot(drafts.getScope()).text).toBe('A unsent');
    store().updateSession('a',{status:'running'});
    expect(store().deleteSession('a')).toBe('busy');expect(f.values.get(composerDraftKey('a')!)).toBe('A unsent');
    store().updateSession('a',{status:'idle'});
    expect(store().deleteSession('a')).toBe('deleted');
    expect(f.values.has(composerDraftKey('a')!)).toBe(false);
    expect(f.values.get(composerDraftKey('b')!)).toBe('B unsent');
    expect(drafts.getScope().owner).toBe(null);
    expect(f.reads.filter(key=>key.startsWith(COMPOSER_DRAFT_PREFIX)&&key===composerDraftKey('a'))).toHaveLength(2);
  });
});
