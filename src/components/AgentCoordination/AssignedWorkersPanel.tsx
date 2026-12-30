import React,{useCallback,useSyncExternalStore} from 'react';
import {useAgentStore} from '../../store/useAgentStore';
import {assignedPanelSnapshot,assignedReviewSnapshot,emptyAssignedPanel,requestAssignedPanelStop,subscribeAssignedPanel} from '../../agent-core/genuineTeamPanel';

import {AssignedReviewDialog} from './AssignedReviewDialog';
const noReview=()=>null;

export function AssignedWorkersPanel(){
  const session=useAgentStore(state=>state.view==='workspace'?state.currentSessionId:null);
  const snapshot=useSyncExternalStore(subscribeAssignedPanel,useCallback(()=>assignedPanelSnapshot(session),[session]),()=>emptyAssignedPanel);
  const review=useSyncExternalStore(subscribeAssignedPanel,useCallback(()=>assignedReviewSnapshot(session),[session]),noReview);
  return <section aria-label="Assigned workers" className="shrink-0 border-b border-border-subtle bg-bg-primary px-3 py-2">
    {review&&<AssignedReviewDialog view={review}/>}
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <h3 className="text-xs font-semibold text-text-primary">Assigned workers</h3>
      {!snapshot.rows.length&&<span className="text-[11px] text-text-secondary">No active assignments</span>}
    </div>
    {snapshot.rows.length>0&&<ul className="mt-1 space-y-1">
      {snapshot.rows.map(row=><li key={row.id} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-text-primary">{row.label}</span>
        <span className="text-text-secondary" role="status">{row.status}</span>
        {row.mayRequestStop&&<button type="button" aria-label={'Request stop for '+row.label}
          className="ml-auto rounded border border-border-subtle px-2 py-1 text-xs text-text-primary focus-visible:outline-accent-purple"
          onClick={()=>requestAssignedPanelStop(row)}>Request stop</button>}
      </li>)}
    </ul>}
  </section>;
}
