import {expect,it,vi} from 'vitest';
import {prepareSelectedPairReview,assignedPanelSnapshot,assignedReviewSnapshot,emptyAssignedPanel,subscribeAssignedPanel} from '../../src/agent-core/genuineTeamPanel';
import {createHeldPairReviewLedger} from '../../src/agent-core/genuineTeamPairReviewLedger';
import {claimTeamPhaseEffect,type TeamWorkerLease} from '../../src/agent-core/genuineTeamRuntime';
it('a guessed selected root cannot open a dialog, supply its own workers or create roster data',async()=>{
  const reentered=vi.fn(),off=subscribeAssignedPanel(reentered),scope={sessionId:'preview-refused',runId:'r'};
  try{
    expect(await prepareSelectedPairReview({get data(){throw Error('fake source read');}} as never,scope,new AbortController().signal,{} as never,{} as never)).toBeNull();
    expect(assignedReviewSnapshot(scope.sessionId)).toBeNull();expect(assignedPanelSnapshot(scope.sessionId)).toBe(emptyAssignedPanel);
    expect(reentered).not.toHaveBeenCalled();
  }finally{off();}
});
it.each([true,false])('actual preview ledger stops before dispatch or report even on consent, approved=%s',async allowed=>{
  const sessionId='pair-preview',runId='test',endpoint='http://127.0.0.1:23591',pins={owner:{},queue:{},recipient:{},storage:{}};
  const claim=(l:TeamWorkerLease,e:'review'|'decision')=>claimTeamPhaseEffect(l,sessionId,runId,l.kind,null,pins,endpoint,e);
  const join=vi.fn(),a=vi.fn(),x=vi.fn();
  const scope={sessionId,runId,endpoint,pins,signal:new AbortController().signal,current:()=>true,subscribeRetire:()=>()=>{},
    reviewPlan:vi.fn(async (_p:unknown,l:TeamWorkerLease)=>{
      expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return {kind:'ok' as const,receipt:l.receipt,value:allowed};
    }),reviewJoin:join,get ask(){a();throw Error('irrelevant adapter getter');},get executeUtility(){x();throw Error('irrelevant adapter getter');}};
  const ledger=createHeldPairReviewLedger(scope,['red fox','blue heron']);
  try{
    expect(await ledger.run.run()).toEqual({status:allowed?'stopped':'denied'});expect(ledger.previewAccepted()).toBe(allowed);
    expect(scope.reviewPlan).toHaveBeenCalledTimes(1);expect(join).not.toHaveBeenCalled();expect(a).not.toHaveBeenCalled();expect(x).not.toHaveBeenCalled();
    expect(ledger.run.views()).toEqual([]);
  }finally{ledger.run.dispose();}
});
