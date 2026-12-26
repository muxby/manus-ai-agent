import {describe,expect,it,vi} from 'vitest';
import {beginOwnedRunStop,captureOwnedRunStop,finishOwnedRunStop,requestOwnedRunStop} from '../../src/agent-core/ownedRunStop';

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
