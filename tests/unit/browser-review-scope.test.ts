import { describe,expect,it } from 'vitest';
import { BrowserReviewScope } from '../../src/components/Browser/reviewScope';
const original={currentSessionId:'fixture-one',view:'workspace'};
describe('browser reference review ownership (synthetic locations only)',()=>{
  it('requires the original session and visible workspace before any picker, decoder or open result may publish',()=>{
    const owner=new BrowserReviewScope(original.currentSessionId),epoch=owner.generation;
    expect(owner.owns(epoch,original)).toBe(true);
    for(const view of ['settings','plugins','history','workflows','onboarding'])expect(owner.owns(epoch,{...original,view})).toBe(false);
    expect(owner.owns(epoch,{...original,currentSessionId:'fixture-two'})).toBe(false);
    expect(owner.owns(epoch,{...original,currentSessionId:null})).toBe(false);
  });
  it('invalidates a prior epoch synchronously and rejects late results even after return to the same session',()=>{
    const owner=new BrowserReviewScope(original.currentSessionId),old=owner.generation;
    const hidden=owner.invalidate();
    expect(owner.owns(old,original)).toBe(false);expect(owner.owns(hidden,{...original,view:'settings'})).toBe(false);
    const returned=owner.invalidate();expect(returned).toBeGreaterThan(hidden);
    expect(owner.owns(old,original)).toBe(false);expect(owner.owns(hidden,original)).toBe(false);expect(owner.owns(returned,original)).toBe(true);
  });
  it('a new session needs its own scope and cannot inherit another review ticket',()=>{
    const owner=new BrowserReviewScope('fixture-one');owner.invalidate();
    const other={currentSessionId:'fixture-two',view:'workspace'};
    expect(owner.owns(owner.generation,other)).toBe(false);
    const fresh=new BrowserReviewScope('fixture-two');expect(fresh.owns(fresh.generation,other)).toBe(true);expect(fresh.owns(fresh.generation,original)).toBe(false);
  });
});
