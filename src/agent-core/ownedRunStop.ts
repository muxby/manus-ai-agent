import { matchesRun, type RunScope } from './runScope';

// Renderer-only, one current owned execution. Native RunGate remains the
// authority for accepted runs and terminal acknowledgement. A stop request
// contains no task text or tool data and never grants any native authority.
type OwnedStop = {
  scope: Readonly<RunScope>;
  requested: boolean;
  finished: boolean;
  listeners: Set<() => void>;
  preparePermissionAbortFailure?: (stillCurrent:()=>boolean) => () => void;
};
let current: OwnedStop | undefined;

export function beginOwnedRunStop(scope: RunScope, preparePermissionAbortFailure?: (stillCurrent:()=>boolean) => () => void): void {
  current = { scope: Object.freeze({ ...scope }), requested: false, finished: false,
    listeners: new Set(), preparePermissionAbortFailure };
}

export function requestOwnedRunStop(scope: RunScope): void {
  const entry=current;
  if(!entry||!matchesRun(entry.scope,scope)||entry.finished||entry.requested)return;
  entry.requested=true;
  for(const listener of [...entry.listeners]){
    try{listener();}catch{/* native cancellation must still be requested */}
  }
}

export function finishOwnedRunStop(scope: RunScope): void {
  const entry=current;
  if(!entry||!matchesRun(entry.scope,scope))return;
  entry.finished=true;
  entry.listeners.clear();
  entry.preparePermissionAbortFailure=undefined;
  // Retain the last stop bit until another owned run begins. Captured old
  // records remain exact to their original run, never to a newer owner.
}

export function captureOwnedRunStop(scope: RunScope) {
  const entry=current&&matchesRun(current.scope,scope)?current:undefined;
  return {
    requested:()=>entry?.requested===true,
    // Permission-dialog Stop already cancels the runner and invokes native
    // abort. This one-shot reporter only gives its exact renderer owner a
    // chance to show unconfirmed cancellation if that invocation rejects.
    // It cannot request another abort or acknowledge a terminal outcome.
    preparePermissionAbortFailure(): (()=>void)|undefined {
      if(!entry||current!==entry||entry.finished)return;
      const stillCurrent=()=>current===entry&&!entry.finished;
      const report=entry.preparePermissionAbortFailure?.(stillCurrent);
      if(!report)return;
      let used=false;
      return ()=>{
        if(used)return;
        used=true;
        if(stillCurrent())report();
      };
    },
    subscribe(listener:()=>void):()=>void {
      if(!entry)return ()=>{};
      if(entry.requested){listener();return ()=>{};}
      if(entry.finished)return ()=>{};
      entry.listeners.add(listener);
      return ()=>{entry.listeners.delete(listener);};
    },
  };
}
