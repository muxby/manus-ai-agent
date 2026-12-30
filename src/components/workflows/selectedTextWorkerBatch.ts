// No generic tool/provider execution. Only the two fixed, reviewed local pure
// transforms can enter the worker protocol. Join is a separately reviewed step.
import {runParallelPureText,validParallelWorkerText} from '../../lib/workflowPureText';
import type {TextWorkerBatch} from '../../agent-core/workflows/readyTextFrontier';
import {parallelOperationTool} from './workflowParallelPair';
import {parallelWorkerAvailabilityProblem,runParallelWorkerInputs} from './parallelTextWorkers';

export type WorkerStep=Readonly<{name:string;position:number;input:Readonly<Record<string,string>>}>;
export type WorkerPositions=Readonly<{first:number;second:number}>;
export type WorkerInputs=Readonly<{first:string;second:string}>;
export type WorkerCheckpoint=Readonly<{batch:TextWorkerBatch;inputs:WorkerInputs;positions:WorkerPositions}>;
export type SelectedBatchContext=Readonly<{
  signal:AbortSignal;current:()=>boolean;
  review:(step:WorkerStep)=>Promise<boolean>;
  record:(name:string,event:'start'|'end',success?:boolean)=>Promise<void>;
  reviewRetry?:(checkpoint:WorkerCheckpoint)=>Promise<boolean>;
}>;
export type BatchOutcome={status:'texts';first:string;second:string}|{status:'failed';message:string;stopUnconfirmed?:true}|{status:'cancelled'};

type AttemptOutcome=BatchOutcome|{status:'failed';message:string;retryReason:'worker-timeout';stopUnconfirmed?:never};
const owned=(ctx:SelectedBatchContext)=>{try{return !ctx.signal.aborted&&ctx.current();}catch{return false;}};
async function attempt(d:TextWorkerBatch,inputs:WorkerInputs,positions:WorkerPositions,ctx:SelectedBatchContext):Promise<AttemptOutcome>{
  const live=()=>owned(ctx);
  const cancelled=():BatchOutcome=>({status:'cancelled'});
  const failed=(message:string):BatchOutcome=>({status:'failed',message});
  const started:string[]=[];
  let outputsOk=false;
  try{
    if(!live())return cancelled();
    if(!validParallelWorkerText(inputs.first)||!validParallelWorkerText(inputs.second))return failed('Worker branch input is blank or too large.');
    const availability=parallelWorkerAvailabilityProblem();
    if(availability)return failed(availability);
    const pair=Object.freeze({first:d.firstKind,second:d.secondKind,join:'ordered-lf' as const});
    const make=(name:string,position:number,input:Record<string,string>):WorkerStep=>
      Object.freeze({name,position,input:Object.freeze(input)});
    const first=make(parallelOperationTool(pair.first),positions.first,{text:inputs.first});
    const second=make(parallelOperationTool(pair.second),positions.second,{text:inputs.second});
    for(const operation of [first,second]){
      if(!live())return cancelled();
      if(!await ctx.review(operation))return live()?failed('A branch was denied. Neither worker started.'):cancelled();
    }
    if(!live())return cancelled();
    let result:Awaited<ReturnType<typeof runParallelWorkerInputs>>;
    try{
      for(const {name} of [first,second]){
        if(!live())return cancelled();
        await ctx.record(name,'start');started.push(name);
      }
      if(!live())return cancelled();
      result=await runParallelWorkerInputs(pair,inputs,ctx.signal,live,()=>{});
      outputsOk=live()&&result.status==='ok'&&result.first===runParallelPureText(pair.first,inputs.first)&&
        result.second===runParallelPureText(pair.second,inputs.second);
    }finally{
      let error=false;
      for(const name of started){try{await ctx.record(name,'end',outputsOk&&live());}catch{error=true;}}
      if(error)throw Error('Audit unavailable');
    }
    if(result.status==='failed'&&result.stopUnconfirmed)return result;
    if(!live())return cancelled();
    if(result.status!=='ok'){
      if(result.status==='failed'&&result.retryReason==='worker-timeout')
        return {status:'failed',message:result.message,retryReason:'worker-timeout'};
      return result;
    }
    if(!outputsOk)return failed('The approved workers returned invalid results.');
    // Return typed outputs by slot. Only the ordinary graph executor may
    // feed other nodes or request a later, separately reviewed ordered join.
    return Object.freeze({status:'texts',first:result.first,second:result.second});
  }catch{return live()?failed('The approved parallel workflow could not finish.'):cancelled();}
}


/** A checkpoint contains the last approved incoming text, not a reusable
 * approval. It lives only on this run's stack; no checkpoint or grant is
 * restored by reload. Only a confirmed clean worker deadline may offer ONE
 * retry. Both branches and their join still require fresh individual reviews.
 */
export async function executeSelectedWorkerBatch(d:TextWorkerBatch,inputs:WorkerInputs,positions:WorkerPositions,ctx:SelectedBatchContext):Promise<BatchOutcome>{
  const checkpoint:WorkerCheckpoint=Object.freeze({batch:Object.freeze({...d}),inputs:Object.freeze({...inputs}),positions:Object.freeze({...positions})});
  const run=()=>attempt(checkpoint.batch,checkpoint.inputs,checkpoint.positions,ctx);
  let result=await run();
  if(result.status==='failed'&&!result.stopUnconfirmed&&'retryReason' in result&&ctx.reviewRetry&&owned(ctx)){
    try{
      if(await ctx.reviewRetry(checkpoint)&&owned(ctx))result=await run();
    }catch{return {status:'failed',message:'The checkpoint could not be reviewed.'};}
  }
  if(result.status==='failed'&&result.stopUnconfirmed)return result;
  if(!owned(ctx))return {status:'cancelled'};
  return result.status==='failed'?{status:'failed',message:result.message}:result;
}
