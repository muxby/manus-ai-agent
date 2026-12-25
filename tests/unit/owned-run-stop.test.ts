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
