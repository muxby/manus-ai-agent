import type { ParallelPair } from './workflowParallelPair';
import { validParallelWorkerText } from '../../lib/workflowPureText';
import {
  readParallelWorkerMessage, sameParallelIdentity,
  type ParallelBranch, type ParallelIdentity,
} from './parallelTextProtocol';

export const PARALLEL_WORKER_TIMEOUT_MS = 10_000;
type WorkerFailure = {status:'failed';message:string;stopUnconfirmed?:true;retryReason?:'worker-timeout'} | {status:'cancelled'};
export type ParallelWorkerOutcome = WorkerFailure | {status:'ok';first:string;second:string};
type Slot = {
  worker:Worker;
  identity:ParallelIdentity;
  prepared:boolean;
  ready:boolean;
  started:boolean;
  output?:string;
};
let cleanupUnconfirmed=false;
const cleanupProblem='Could not confirm both local parallel workers stopped. Reopen the app before trying this pair again. No final result was returned.';
const unavailable='Local parallel workers did not complete. No final result was returned.';
export function parallelWorkerAvailabilityProblem():string|null {
  return cleanupUnconfirmed?cleanupProblem:typeof Worker!=='function'?'This app runtime does not offer local dedicated workers. Parallel is unavailable.':null;
}

// Fixed, separately instantiated dedicated worker contexts. No arbitrary URL,
// worker pool, native bridge, or sequential renderer fallback.
function newParallelWorker(branch:ParallelBranch):Worker {
  return branch==='first'
    ? new Worker(new URL('./parallelTextWorker.ts',import.meta.url),{type:'module',name:'manus-parallel-first'})
    : new Worker(new URL('./parallelTextWorker.ts',import.meta.url),{type:'module',name:'manus-parallel-second'});
}

/** Used by the fixed manual pair or selected text diamond after both exact consents.
 * Both workers prepare independently; neither starts until both are ready.
 */
export function runParallelWorkers(
  pair:ParallelPair,text:string,signal:AbortSignal,isCurrent:()=>boolean,onJointStart:()=>void,
):Promise<ParallelWorkerOutcome> {
  return runParallelWorkerInputs(pair,{first:text,second:text},signal,isCurrent,onJointStart);
}
export function runParallelWorkerInputs(
  pair:ParallelPair,input:Readonly<{first:string;second:string}>,signal:AbortSignal,isCurrent:()=>boolean,onJointStart:()=>void,
):Promise<ParallelWorkerOutcome>{
  // Immutable per-port strings. Preparing one worker never transfers its
  // sibling's input. Each delivery is validated against its own port/nonce.
  const texts=Object.freeze({first:input.first,second:input.second});
  return new Promise(resolve=>{
    const slots:Slot[]=[];
    let phase:'preparing'|'running'='preparing';
    let settled=false;
    let timeout:ReturnType<typeof setTimeout>|undefined;
    let deadline:number|undefined;
    let lastClock:number|undefined;
    const current=()=>{try{return !signal.aborted&&isCurrent();}catch{return false;}};
    const finish=(outcome:ParallelWorkerOutcome)=>{
      if(settled)return;
      settled=true;
      if(timeout!==undefined)clearTimeout(timeout);
      signal.removeEventListener('abort',cancel);
      for(const slot of slots){
        try{
          slot.worker.onmessage=null;
          slot.worker.onerror=null;
          slot.worker.onmessageerror=null;
        }catch{/* Still attempt actual termination. */}
        try{slot.worker.terminate();}catch{cleanupUnconfirmed=true;}
        slot.output=undefined;
      }
      slots.length=0;
      resolve(cleanupUnconfirmed?{status:'failed',message:cleanupProblem,stopUnconfirmed:true}
        : current()?outcome:{status:'cancelled'});
    };
    const cancel=()=>finish({status:'cancelled'});
    const fail=()=>finish({status:'failed',message:unavailable});
    const timedOut=()=>finish({status:'failed',message:'Local parallel workers timed out. No final result was returned.',retryReason:'worker-timeout'});
    const owned=()=>!settled&&current();
    const withinDeadline=()=>{
      if(!owned()){cancel();return false;}
      // A delayed renderer timer cannot extend the worker lease: a queued
      // READY or result might be delivered before an overdue timer callback.
      try{
        const now=performance.now();
        if(deadline===undefined||lastClock===undefined||!Number.isFinite(now)||now<lastClock||now>=deadline){
          timedOut();return false;
        }
        lastClock=now;
        return true;
      }catch{timedOut();return false;}
    };
    const startBoth=()=>{
      if(!withinDeadline())return;
      phase='running';
      try{
        onJointStart();
        // No await between posts: real browser worker deliveries are
        // asynchronous. A reentrant/early result is not a valid joint run.
        for(const slot of slots){
          if(!withinDeadline())return;
          slot.started=true;
          slot.worker.postMessage({...slot.identity,kind:'start'});
        }
      }catch{fail();}
    };
    const receive=(slot:Slot,data:unknown)=>{
      if(settled||!withinDeadline())return;
      const result=readParallelWorkerMessage(data);
      if(!result||!sameParallelIdentity(result,slot.identity)){fail();return;}
      if(!withinDeadline())return;
      if(result.kind==='ready'){
        if(phase!=='preparing'||!slot.prepared||slot.ready){fail();return;}
        slot.ready=true;
        if(slots.length===2&&slots.every(entry=>entry.ready))startBoth();
        return;
      }
      if(phase!=='running'||!slots.every(entry=>entry.started)||slot.output!==undefined||
        result.output.length>texts[slot.identity.branch].length){fail();return;}
      slot.output=result.output;
      if(slots.length===2&&slots.every(entry=>entry.output!==undefined)){
        if(!withinDeadline())return;
        const [first,second]=slots;
        // Slot order is the configured First/Second identity, not whichever
        // worker replies first. The strings are captured before cleanup.
        finish({status:'ok',first:first.output!,second:second.output!});
      }
    };
    if(!current()){cancel();return;}
    if(cleanupUnconfirmed){finish({status:'failed',message:cleanupProblem,stopUnconfirmed:true});return;}
    if(!validParallelWorkerText(texts.first)||!validParallelWorkerText(texts.second)||typeof Worker!=='function'){fail();return;}
    signal.addEventListener('abort',cancel,{once:true});
    try{
      const now=performance.now();
      if(!Number.isFinite(now)){timedOut();return;}
      lastClock=now;
      deadline=now+PARALLEL_WORKER_TIMEOUT_MS;
      timeout=setTimeout(timedOut,PARALLEL_WORKER_TIMEOUT_MS);
      const token=crypto.randomUUID();
      for(const branch of ['first','second'] as const){
        if(!withinDeadline())return;
        const worker=newParallelWorker(branch);
        if(settled){
          try{worker.terminate();}catch{cleanupUnconfirmed=true;}
          return;
        }
        if(slots.some(prior=>prior.worker===worker)){fail();return;}
        const slot:Slot={worker,identity:Object.freeze({token,branch,operation:pair[branch]}),prepared:false,ready:false,started:false};
        slots.push(slot);
        if(!withinDeadline())return;
        worker.onmessage=event=>receive(slot,event.data);
        worker.onerror=()=>fail();
        worker.onmessageerror=()=>fail();
      }
      // Both contexts must exist before any text is handed to either.
      for(const slot of slots){
        if(!withinDeadline())return;
        slot.prepared=true;
        slot.worker.postMessage({...slot.identity,kind:'prepare',text:texts[slot.identity.branch]});
      }
    }catch{fail();}
  });
}
