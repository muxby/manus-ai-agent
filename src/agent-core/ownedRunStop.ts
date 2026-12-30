import { matchesRun, type RunScope } from './runScope';

// Renderer-only, one current owned execution. Native RunGate remains the
// authority for accepted runs and terminal acknowledgement. A stop request
// contains no task text or tool data and never grants any native authority.
type OwnedStop = {
  scope: Readonly<RunScope>;
  requested: boolean;
  finished: boolean;
  listeners: Set<() => void>;
  retirementListeners: Set<() => void>;
  runner?: RunnerBinding;
  preparePermissionAbortFailure?: (stillCurrent:()=>boolean) => () => void;
};
let current: OwnedStop | undefined;
declare const lifetimeBrand:unique symbol;
// This is exact renderer-owned root lifetime only, not native RunGate,
// model/transport termination, a child grant or permission.
export type OwnedRunLifetime=Readonly<{[lifetimeBrand]:true}>;
const lifetimes=new WeakMap<object,OwnedStop>();
declare const runnerBrand:unique symbol;
// Proof of the one exact renderer AbortController bound by useAgentRunner
// after its native-start check. Not a native RunGate or child grant.
export type OwnedRunnerController=Readonly<{[runnerBrand]:true}>;
type RunnerBinding=Readonly<{entry:OwnedStop;lifetime:OwnedRunLifetime;controller:AbortController;signal:AbortSignal;receipt:OwnedRunnerController}>;
const runnerBindings=new WeakMap<object,RunnerBinding>();
function live(entry:OwnedStop|undefined):entry is OwnedStop {
  return !!entry&&current===entry&&!entry.requested&&!entry.finished;
}
function retireLifetime(entry:OwnedStop){
  const callbacks=[...entry.retirementListeners];entry.retirementListeners.clear();
  for(const listener of callbacks)try{listener();}catch{/* Do not obstruct real Stop/start/finish. */}
}
export function captureOwnedRunLifetime(scope:RunScope):OwnedRunLifetime|undefined{
  const entry=current;
  if(!live(entry)||!matchesRun(entry.scope,scope)||!live(entry))return;
  const lifetime=Object.freeze({}) as OwnedRunLifetime;
  lifetimes.set(lifetime,entry);return lifetime;
}
export function ownedRunLifetimeCurrent(lifetime:OwnedRunLifetime,scope:RunScope):boolean{
  const entry=lifetimes.get(lifetime);
  return live(entry)&&matchesRun(entry.scope,scope)&&live(entry);
}
export function bindOwnedRunnerController(lifetime:OwnedRunLifetime,scope:RunScope,
  controller:AbortController):OwnedRunnerController|undefined{
  try{
    const entry=lifetimes.get(lifetime);
    if(!live(entry)||entry.runner||!(controller instanceof AbortController)||!matchesRun(entry.scope,scope))return;
    const signal=controller.signal;
    if(!(signal instanceof AbortSignal)||signal.aborted||controller.signal!==signal||!live(entry)||entry.runner)return;
    const receipt=Object.freeze({}) as OwnedRunnerController;
    const binding:RunnerBinding=Object.freeze({entry,lifetime,controller,signal,receipt});
    entry.runner=binding;runnerBindings.set(receipt,binding);return receipt;
  }catch{return;}
}
export function ownedRunnerControllerCurrent(receipt:OwnedRunnerController,lifetime:OwnedRunLifetime,
  scope:RunScope,signal:AbortSignal):boolean{
  try{
    const b=runnerBindings.get(receipt);
    return !!b&&b.receipt===receipt&&b.lifetime===lifetime&&lifetimes.get(lifetime)===b.entry&&
      b.entry.runner===b&&b.signal===signal&&b.controller.signal===signal&&!signal.aborted&&live(b.entry)&&
      matchesRun(b.entry.scope,scope)&&live(b.entry)&&b.entry.runner===b&&b.controller.signal===signal&&!signal.aborted;
  }catch{return false;}
}
export function subscribeOwnedRunRetirement(lifetime:OwnedRunLifetime,listener:()=>void):()=>void{
  const entry=lifetimes.get(lifetime);
  if(!live(entry)){try{listener();}catch{}return ()=>{};}
  entry.retirementListeners.add(listener);
  return ()=>{entry.retirementListeners.delete(listener);};
}

export function beginOwnedRunStop(scope: RunScope, preparePermissionAbortFailure?: (stillCurrent:()=>boolean) => () => void): void {
  const previous=current;
  current = { scope: Object.freeze({ ...scope }), requested: false, finished: false,
    listeners: new Set(), retirementListeners:new Set(), preparePermissionAbortFailure };
  // Replacement, including reuse of identical visible IDs, invalidates the
  // original lifetime before notifying any exact subscribed review.
  if(previous)retireLifetime(previous);
}

export function requestOwnedRunStop(scope: RunScope): void {
  const entry=current;
  if(!entry||!matchesRun(entry.scope,scope)||entry.finished||entry.requested)return;
  entry.requested=true;
  retireLifetime(entry);
  for(const listener of [...entry.listeners]){
    try{listener();}catch{/* native cancellation must still be requested */}
  }
}

export function finishOwnedRunStop(scope: RunScope): void {
  const entry=current;
  if(!entry||!matchesRun(entry.scope,scope))return;
  entry.finished=true;
  retireLifetime(entry);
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
