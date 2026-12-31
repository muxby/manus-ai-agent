import {beforeEach,describe,expect,it,vi} from 'vitest';
import {beginReviewedDraftRestriction,readReviewedDraftRestriction,restrictionCurrent,consumeReviewedDraftRestriction,REVIEW_DRAFT_DENY_PREFIX} from '../../src/agent-core/memory/reviewedDraftRestriction';
let disk:Map<string,string>,storage:Storage;
beforeEach(()=>{disk=new Map();storage={get length(){return disk.size},key:i=>[...disk.keys()][i]??null,getItem:k=>disk.get(k)??null,setItem:(k,v)=>{disk.set(k,v)},removeItem:k=>{disk.delete(k)},clear:()=>disk.clear()};});
describe('durable restrictive-only reviewed draft markers',()=>{
  it('survives reload as deny-only session/owner generation metadata, no source or grant',()=>{const pin=beginReviewedDraftRestriction(storage,'session_a',3)!;expect(pin.pending).toBe(true);expect(pin.available).toBe(true);expect(disk.size).toBe(1);
    const saved=[...disk.values()][0];expect(Object.keys(JSON.parse(saved)).sort()).toEqual(['draftGeneration','format','marker','owner']);expect(saved).not.toMatch(/excerpt|source|permission|receipt|question|answer|payload/);
    const restored=readReviewedDraftRestriction(storage,'session_a');expect(restored).toMatchObject({pending:true,available:true,session:'session_a'});expect(restrictionCurrent(storage,pin)).toBe(true);
    expect(readReviewedDraftRestriction(storage,'session_b').pending).toBe(false);
  });
  it('immutable independent leaves cannot lose newer marker on accepted old draft consumption',()=>{const first=beginReviewedDraftRestriction(storage,'session_a',1)!,second=beginReviewedDraftRestriction(storage,'session_a',2)!;
    expect(second.leaves).toHaveLength(2);expect(restrictionCurrent(storage,first)).toBe(false);expect(consumeReviewedDraftRestriction(storage,first,()=>true)).toBe(false);
    const left=readReviewedDraftRestriction(storage,'session_a');expect(left.leaves).toHaveLength(1);expect(left.pending).toBe(true);
    expect(consumeReviewedDraftRestriction(storage,left,()=>true)).toBe(true);expect(readReviewedDraftRestriction(storage,'session_a').pending).toBe(false);
  });
  it('not durably empty, observed new leaf during erase, and other sessions remain restricted',()=>{const one=beginReviewedDraftRestriction(storage,'session_a',1)!,other=beginReviewedDraftRestriction(storage,'session_b',1)!;
    expect(consumeReviewedDraftRestriction(storage,one,()=>false)).toBe(false);expect(restrictionCurrent(storage,one)).toBe(true);
    let checks=0;expect(consumeReviewedDraftRestriction(storage,one,()=>{if(++checks===2)expect(beginReviewedDraftRestriction(storage,'session_a',2)).toBeTruthy();return true;})).toBe(false);
    expect(readReviewedDraftRestriction(storage,'session_a').leaves).toHaveLength(1);expect(restrictionCurrent(storage,other)).toBe(true);
  });
  it('malformed/unreadable/forged metadata cannot unlock or mint an approval',()=>{const pin=beginReviewedDraftRestriction(storage,'session_a',1)!;
    expect(consumeReviewedDraftRestriction(storage,{...pin},()=>true)).toBe(false);const key=pin.leaves[0].key;disk.set(key,'malformed');expect(readReviewedDraftRestriction(storage,'session_a')).toMatchObject({pending:true,available:false});
    expect(beginReviewedDraftRestriction(storage,'session_a',2)).toBeUndefined();expect(consumeReviewedDraftRestriction(storage,pin,()=>true)).toBe(false);expect(disk.get(key)).toBe('malformed');
    expect(readReviewedDraftRestriction(undefined,'session_a')).toMatchObject({pending:true,available:false});expect(beginReviewedDraftRestriction(undefined,'session_a',2)).toBeUndefined();
  });
  it('actual thrown getItem, key enumeration and length getter restore fail-closed without erasing exact marker',()=>{
    const pin=beginReviewedDraftRestriction(storage,'session_a',7)!;const before=[...disk];
    const exceptions=[()=>vi.spyOn(storage,'getItem').mockImplementation(()=>{throw Error('synthetic read denial');}),
      ()=>vi.spyOn(storage,'key').mockImplementation(()=>{throw Error('synthetic key denial');}),
      ()=>vi.spyOn(storage,'length','get').mockImplementation(()=>{throw Error('synthetic length denial');})];
    for(const fail of exceptions){const spy=fail();expect(readReviewedDraftRestriction(storage,'session_a')).toMatchObject({available:false,pending:true});
      expect(restrictionCurrent(storage,pin)).toBe(false);expect(beginReviewedDraftRestriction(storage,'session_a',8)).toBeUndefined();
      expect(consumeReviewedDraftRestriction(storage,pin,()=>true)).toBe(false);expect([...disk]).toEqual(before);spy.mockRestore();expect(restrictionCurrent(storage,pin)).toBe(true);}
  });
  it('failed write never produces usable review marker, capacity refuses without evicting',()=>{const fail=vi.spyOn(storage,'setItem').mockImplementation(()=>{throw Error('synthetic denial');});expect(beginReviewedDraftRestriction(storage,'session_a',1)).toBeUndefined();fail.mockRestore();
    for(let i=0;i<16;i++)expect(beginReviewedDraftRestriction(storage,'session_a',i)).toBeTruthy();expect(beginReviewedDraftRestriction(storage,'session_a',17)).toBeUndefined();expect([...disk.keys()].filter(k=>k.startsWith(REVIEW_DRAFT_DENY_PREFIX)).length).toBe(16);
  });
});
