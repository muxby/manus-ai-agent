import {describe,expect,it,vi} from 'vitest';
import {beginOwnedRunStop,captureOwnedRunStop,finishOwnedRunStop,requestOwnedRunStop,captureOwnedRunLifetime,ownedRunLifetimeCurrent,subscribeOwnedRunRetirement,bindOwnedRunnerController,ownedRunnerControllerCurrent} from '../../src/agent-core/ownedRunStop';

describe('renderer exact owned run stop intent',()=>{
  it('cancels only the captured run and never retargets an old observer or completion',()=>{
    const a={runId:'run-a',sessionId:'session-a'},b={runId:'run-b',sessionId:'session-b'};
    beginOwnedRunStop(a);
    const old=captureOwnedRunStop(a),wrong=captureOwnedRunStop({...a,sessionId:'other'}),signal=vi.fn();
    const unsubscribe=old.subscribe(signal),unmatched=vi.fn();wrong.subscribe(unmatched);
    requestOwnedRunStop({...a,sessionId:'other'});
    expect(old.requested()).toBe(false);expect(signal).not.toHaveBeenCalled();
    requestOwnedRunStop({...a});requestOwnedRunStop({...a});
    expect(old.requested()).toBe(true);expect(signal).toHaveBeenCalledOnce();
    expect(wrong.requested()).toBe(false);expect(unmatched).not.toHaveBeenCalled();
    const late=vi.fn();old.subscribe(late);expect(late).toHaveBeenCalledOnce();
    finishOwnedRunStop(a);
    beginOwnedRunStop(b);
    const fresh=captureOwnedRunStop(b),freshSignal=vi.fn();fresh.subscribe(freshSignal);
    finishOwnedRunStop(a);requestOwnedRunStop(a);unsubscribe();
    expect(old.requested()).toBe(true);expect(fresh.requested()).toBe(false);expect(freshSignal).not.toHaveBeenCalled();
    requestOwnedRunStop(b);
    expect(fresh.requested()).toBe(true);expect(freshSignal).toHaveBeenCalledOnce();
    finishOwnedRunStop(b);
  });
  it('reports a modal abort rejection only once for the captured current renderer record',()=>{
    const scope={runId:'modal-stop',sessionId:'session-a'};
    let activeCheck!:()=>boolean;
    const first=vi.fn(),prepare=vi.fn((current:()=>boolean)=>{activeCheck=current;return first;});
    beginOwnedRunStop(scope,prepare);
    const old=captureOwnedRunStop(scope),wrong=captureOwnedRunStop({...scope,sessionId:'other'});
    expect(wrong.preparePermissionAbortFailure()).toBeUndefined();
    expect(prepare).not.toHaveBeenCalled();
    const notify=old.preparePermissionAbortFailure()!;
    expect(activeCheck()).toBe(true);
    notify();notify();expect(first).toHaveBeenCalledOnce();expect(old.requested()).toBe(false);
    const stale=old.preparePermissionAbortFailure()!;
    const second=vi.fn();
    // Even another renderer record with matching IDs is not the captured record.
    beginOwnedRunStop({...scope},()=>second);
    expect(activeCheck()).toBe(false);expect(old.preparePermissionAbortFailure()).toBeUndefined();
    stale();expect(first).toHaveBeenCalledOnce();expect(second).not.toHaveBeenCalled();
    const fresh=captureOwnedRunStop(scope),finished=fresh.preparePermissionAbortFailure()!;
    finishOwnedRunStop(scope);
    finished();expect(second).not.toHaveBeenCalled();expect(fresh.preparePermissionAbortFailure()).toBeUndefined();
    expect(fresh.requested()).toBe(false);
  });
  it('removes exact subscribers without resetting another scope or making terminal work stoppable',()=>{
    const scope={runId:'done-run',sessionId:'session-a'};
    beginOwnedRunStop(scope);
    const entry=captureOwnedRunStop(scope),removed=vi.fn(),live=vi.fn();
    entry.subscribe(removed)();entry.subscribe(live);
    finishOwnedRunStop(scope);
    requestOwnedRunStop(scope);
    expect(entry.requested()).toBe(false);expect(removed).not.toHaveBeenCalled();expect(live).not.toHaveBeenCalled();
  });
});

describe('exact renderer-owned root lifetime (not native completion)',()=>{
  it('only the original actual root receipt is current, copied or wrong scope is refused',()=>{
    const scope={sessionId:'session',runId:'root'};
    beginOwnedRunStop(scope);
    const lifetime=captureOwnedRunLifetime(scope)!;
    expect(lifetime).toBeTruthy();expect(ownedRunLifetimeCurrent(lifetime,scope)).toBe(true);
    expect(captureOwnedRunLifetime({...scope,sessionId:'other'})).toBeUndefined();
    expect(ownedRunLifetimeCurrent({...lifetime},scope)).toBe(false);
    expect(ownedRunLifetimeCurrent(lifetime,{...scope,runId:'other'})).toBe(false);
    finishOwnedRunStop(scope);
  });
  it('Stop latches exact lifetime retirement before invoking ordinary Stop listeners',()=>{
    const scope={sessionId:'session',runId:'root'};
    beginOwnedRunStop(scope);
    const lifetime=captureOwnedRunLifetime(scope)!,order:string[]=[];
    subscribeOwnedRunRetirement(lifetime,()=>{
      expect(ownedRunLifetimeCurrent(lifetime,scope)).toBe(false);
      order.push('retired');
    });
    captureOwnedRunStop(scope).subscribe(()=>order.push('stop'));
    requestOwnedRunStop(scope);requestOwnedRunStop(scope);
    expect(order).toEqual(['retired','stop']);
    expect(captureOwnedRunLifetime(scope)).toBeUndefined();finishOwnedRunStop(scope);
  });
  it('same visible IDs replaced by a fresh actual root retire old receipt, never resurrect it',()=>{
    const scope={sessionId:'session',runId:'root'};
    beginOwnedRunStop(scope);
    const old=captureOwnedRunLifetime(scope)!,retired=vi.fn();
    subscribeOwnedRunRetirement(old,retired);
    beginOwnedRunStop({...scope});
    const fresh=captureOwnedRunLifetime(scope)!;
    expect(retired).toHaveBeenCalledTimes(1);
    expect(ownedRunLifetimeCurrent(old,scope)).toBe(false);
    expect(ownedRunLifetimeCurrent(fresh,scope)).toBe(true);
    const newRetired=vi.fn();subscribeOwnedRunRetirement(fresh,newRetired);
    finishOwnedRunStop(scope);
    expect(newRetired).toHaveBeenCalledTimes(1);expect(ownedRunLifetimeCurrent(fresh,scope)).toBe(false);
  });
  it('late retirement subscription on a stale receipt fires once without touching replacement',()=>{
    const a={sessionId:'session',runId:'a'},b={sessionId:'session',runId:'b'};
    beginOwnedRunStop(a);const old=captureOwnedRunLifetime(a)!;
    beginOwnedRunStop(b);const fresh=captureOwnedRunLifetime(b)!;
    const callback=vi.fn();subscribeOwnedRunRetirement(old,callback)();
    expect(callback).toHaveBeenCalledTimes(1);expect(ownedRunLifetimeCurrent(fresh,b)).toBe(true);
    requestOwnedRunStop(a);expect(ownedRunLifetimeCurrent(fresh,b)).toBe(true);
    finishOwnedRunStop(b);
  });
});

describe('exact renderer runner controller binding (not native child authority)',()=>{
  it('accepts one exact controller and refuses copies, unrelated signals or rebind',()=>{
    const root={sessionId:'session',runId:'bound-run'};beginOwnedRunStop(root);
    const lifetime=captureOwnedRunLifetime(root)!,controller=new AbortController(),other=new AbortController();
    const runner=bindOwnedRunnerController(lifetime,root,controller)!;
    expect(runner).toBeTruthy();
    expect(ownedRunnerControllerCurrent(runner,lifetime,root,controller.signal)).toBe(true);
    expect(ownedRunnerControllerCurrent({...runner},lifetime,root,controller.signal)).toBe(false);
    expect(ownedRunnerControllerCurrent(runner,{...lifetime},root,controller.signal)).toBe(false);
    expect(ownedRunnerControllerCurrent(runner,lifetime,root,other.signal)).toBe(false);
    expect(bindOwnedRunnerController(lifetime,root,other)).toBeUndefined();
    expect(bindOwnedRunnerController(lifetime,root,controller)).toBeUndefined();
    controller.abort();expect(ownedRunnerControllerCurrent(runner,lifetime,root,controller.signal)).toBe(false);
    finishOwnedRunStop(root);
  });
  it('new lifetime captures of the same actual root cannot mint another controller receipt',()=>{
    const root={sessionId:'session',runId:'single-root-entry'};beginOwnedRunStop(root);
    const first=captureOwnedRunLifetime(root)!,controller=new AbortController();
    const receipt=bindOwnedRunnerController(first,root,controller)!;
    const again=captureOwnedRunLifetime(root)!,other=new AbortController();
    expect(again).not.toBe(first);
    expect(ownedRunLifetimeCurrent(again,root)).toBe(true);
    expect(bindOwnedRunnerController(again,root,other)).toBeUndefined();
    expect(bindOwnedRunnerController(again,root,controller)).toBeUndefined();
    expect(ownedRunnerControllerCurrent(receipt,again,root,controller.signal)).toBe(false);
    expect(ownedRunnerControllerCurrent(receipt,first,root,controller.signal)).toBe(true);
    finishOwnedRunStop(root);
  });
  it('same visible root replacement and actual Stop retire the original controller receipt',()=>{
    const root={sessionId:'session',runId:'same-bound-run'};beginOwnedRunStop(root);
    const first=captureOwnedRunLifetime(root)!,a=new AbortController(),old=bindOwnedRunnerController(first,root,a)!;
    beginOwnedRunStop({...root});const fresh=captureOwnedRunLifetime(root)!,b=new AbortController();
    expect(bindOwnedRunnerController(first,root,b)).toBeUndefined();
    const current=bindOwnedRunnerController(fresh,root,b)!;
    expect(ownedRunnerControllerCurrent(old,first,root,a.signal)).toBe(false);
    expect(ownedRunnerControllerCurrent(current,fresh,root,b.signal)).toBe(true);
    const release=captureOwnedRunStop(root).subscribe(()=>b.abort());
    requestOwnedRunStop(root);expect(b.signal.aborted).toBe(true);
    expect(ownedRunnerControllerCurrent(current,fresh,root,b.signal)).toBe(false);
    release();finishOwnedRunStop(root);
  });
});
