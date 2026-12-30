import {describe,expect,it,vi} from 'vitest';
import {bindHeldSelectedAssignedRoot} from '../../src/agent-core/heldAssignedRoot';
import {beginOwnedRunStop,captureOwnedRunLifetime,bindOwnedRunnerController,finishOwnedRunStop} from '../../src/agent-core/ownedRunStop';

describe('assigned root admission does not equate a renderer token to native permission',()=>{
  it('one attempted root stays refused after preflight failure, regardless of matching visible IDs',()=>{
    const root={runId:'held-admission',sessionId:'one-attempt'},ac=new AbortController();
    beginOwnedRunStop(root);
    try{
      const lifetime=captureOwnedRunLifetime(root)!,runner=bindOwnedRunnerController(lifetime,root,ac)!;
      const check=vi.fn(()=>false);
      const input={root,rootSignal:ac.signal,lifetime,runner,queueItem:null,checkedLocal:null,candidateConfigs:[],stillCurrent:check};
      expect(bindHeldSelectedAssignedRoot(input)).toBeNull();expect(check).toHaveBeenCalledTimes(1);
      check.mockReturnValue(true);
      expect(bindHeldSelectedAssignedRoot({...input,root:{...root}})).toBeNull();
      expect(check).toHaveBeenCalledTimes(1);
    }finally{finishOwnedRunStop(root);}
  });
  it('an unavailable runner input does not throw into ordinary chat or re-open its consumed renderer receipt',()=>{
    const root={runId:'held-malformed',sessionId:'stale'},ac=new AbortController();beginOwnedRunStop(root);
    try{
      const lifetime=captureOwnedRunLifetime(root)!,runner=bindOwnedRunnerController(lifetime,root,ac)!;
      const current=vi.fn(()=>true);
      const incomplete={runner,get root():never{throw Error('retired');},rootSignal:ac.signal,lifetime,queueItem:null,
        checkedLocal:null,candidateConfigs:[],stillCurrent:current};
      expect(bindHeldSelectedAssignedRoot(incomplete)).toBeNull();
      expect(bindHeldSelectedAssignedRoot({runner,root,rootSignal:ac.signal,lifetime,queueItem:null,
        checkedLocal:null,candidateConfigs:[],stillCurrent:current})).toBeNull();
      expect(current).not.toHaveBeenCalled();
    }finally{finishOwnedRunStop(root);}
  });
});
