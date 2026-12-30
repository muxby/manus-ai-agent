import {expect,it,vi} from 'vitest';
import {assignedPanelSnapshot,assignedReviewSnapshot,confirmAssignedReview,createReviewedVisibleHeldTeamRun,createVisibleHeldTeamRun,emptyAssignedPanel,requestAssignedPanelStop,subscribeAssignedPanel} from '../../src/agent-core/genuineTeamPanel';

it('an idle chat or a guessed row has no live tasks or stop capability',()=>{
  const observer=vi.fn();const remove=subscribeAssignedPanel(observer);
  expect(assignedPanelSnapshot(null)).toBe(emptyAssignedPanel);
  expect(assignedPanelSnapshot('idle-chat')).toBe(emptyAssignedPanel);
  expect(assignedReviewSnapshot('idle-chat')).toBeNull();
  expect(confirmAssignedReview({title:'Review worker assignment',action:'',details:'',recipient:'',allow:'Allow assignment once'},{} as never,{} as never)).toBe(false);
  expect(Object.isFrozen(emptyAssignedPanel.rows)).toBe(true);
  expect(requestAssignedPanelStop({id:'some-id',label:'Word count',status:'Preparing proposal',mayRequestStop:true})).toBe(false);
  expect(observer).not.toHaveBeenCalled();remove();
});
it('fake renderer IDs, model reports, or a forged route cannot expose a task or open an adapter',async()=>{
  const handler=vi.fn(),observer=vi.fn(),release=subscribeAssignedPanel(observer);
  try{
    const input=Object.freeze({candidate:{toolName:'Utility.wordCount'},pins:{},current:()=>true});
    const result=await createVisibleHeldTeamRun(input as never,{sessionId:'s-fake',runId:'r-fake'},new AbortController().signal,
      {} as never,{} as never,{ask:handler,executeUtility:handler,reviewPlan:handler,reviewJoin:handler});
    expect(result).toBeNull();
    const reviewed=await createReviewedVisibleHeldTeamRun(input as never,{sessionId:'s-fake',runId:'r-fake'},new AbortController().signal,
      {} as never,{} as never,{ask:handler,executeUtility:handler});
    expect(reviewed).toBeNull();expect(assignedReviewSnapshot('s-fake')).toBeNull();expect(assignedPanelSnapshot('s-fake')).toBe(emptyAssignedPanel);
    expect(handler).not.toHaveBeenCalled();expect(observer).not.toHaveBeenCalled();
  }finally{release();}
});
