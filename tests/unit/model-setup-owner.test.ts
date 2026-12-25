import { describe, expect, it, vi } from 'vitest';
import { checkModelSetup, ModelSetupCheckOwner, sameModelSetupScope, type ModelSetupScope } from '../../src/components/settings/checkModelSetup';

const absent=():ModelSetupScope=>({presence:undefined,activity:undefined});
const memory=():ModelSetupScope=>({presence:{saved:true},activity:{pending:0}});
const deferred=<T>()=>{
  let resolve!:(value:T)=>void;
  return {promise:new Promise<T>(r=>{resolve=r;}),resolve};
};
describe('exact local configuration receipt ownership',()=>{
  it('hides a green receipt as soon as a same-provider mutation starts, through success, failure and new observation',()=>{
    const before=memory(), started={...before,activity:{pending:1}};
    const failed={...before,activity:{pending:0}};
    const removed={presence:{saved:false},activity:{pending:0}};
    const refreshed={...before,presence:{saved:true}};
    for(const next of [started,failed,removed,refreshed])expect(sameModelSetupScope(before,next)).toBe(false);
    expect(sameModelSetupScope(before,{...before})).toBe(true);
  });
  it('refuses duplicate, stale-render and mutation-in-flight checks; superseding and cancellation invalidate old tickets',()=>{
    const owner=new ModelSetupCheckOwner(), baseline=memory();
    const first=owner.begin(baseline,baseline)!;
    expect(first).toBeDefined();
    expect(owner.begin(baseline,baseline)).toBeUndefined();
    expect(owner.begin(baseline,{...baseline,activity:{pending:1}})).toBeUndefined();
    const pending={...baseline,activity:{pending:1}};
    expect(owner.begin(pending,pending)).toBeUndefined();
    expect(owner.owns(first,pending)).toBe(false);
    const after={...baseline,activity:{pending:0}};
    const second=owner.begin(after,after)!;
    owner.finish(first);
    expect(owner.owns(first,after)).toBe(false);
    expect(owner.owns(second,after)).toBe(true);
    owner.cancel();
    expect(owner.owns(second,after)).toBe(false);
    expect(owner.begin(after,after)).toBeDefined();
  });
  it('actual configuration check with a deferred old presence result cannot overwrite a fresh negative receipt after delete',async()=>{
    const owner=new ModelSetupCheckOwner();
    let live=memory();
    const oldProbe=deferred<boolean>(), has=vi.fn(()=>oldProbe.promise);
    const old=owner.begin(live,live)!;
    const result=checkModelSetup('openai','fixture-model',has,{});
    const pending={...live,activity:{pending:1}};
    live=pending;
    expect(owner.owns(old,live)).toBe(false);
    live={presence:{saved:false},activity:{pending:0}};
    const fresh=owner.begin(live,live)!;
    expect(await checkModelSetup('openai','fixture-model',async()=>false,{})).toMatchObject({ready:false});
    expect(owner.owns(fresh,live)).toBe(true);
    oldProbe.resolve(true);
    expect(await result).toMatchObject({ready:true});
    expect(owner.owns(old,live)).toBe(false);
    owner.finish(old);
    expect(owner.owns(fresh,live)).toBe(true);
    expect(has).toHaveBeenCalledExactlyOnceWith('openai');
  });
  it('unchanged empty scope remains checkable and unrelated provider state does not invalidate same-slot references',()=>{
    const owner=new ModelSetupCheckOwner(), empty=absent();
    const first=owner.begin(empty,absent())!;
    expect(owner.owns(first,absent())).toBe(true);
    owner.finish(first);
    const current=memory(), other=memory();
    const second=owner.begin(current,current)!;
    const changedProvider=new Map([['google',other],['openai',current]]);
    changedProvider.set('google',absent());
    expect(owner.owns(second,changedProvider.get('openai')!)).toBe(true);
  });
});
