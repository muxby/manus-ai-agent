// No generic tool/provider execution. Only the two fixed, reviewed local pure
// transforms can enter the worker protocol. Join is a separately reviewed step.
import {MAX_WORKFLOW_INPUT,runParallelPureText,validParallelWorkerText} from '../../lib/workflowPureText';
import type {TextDiamond} from '../../agent-core/workflows/selectedTextTopology';
import {parallelOperationTool} from './workflowParallelPair';
import {parallelWorkerAvailabilityProblem,runParallelWorkers} from './parallelTextWorkers';

export type DiamondStep=Readonly<{name:string;position:number;input:Readonly<Record<string,string>>}>;
export type DiamondPositions=Readonly<{first:number;second:number;join:number}>;
export type DiamondCheckpoint=Readonly<{diamond:TextDiamond;text:string;positions:DiamondPositions}>;
export type SelectedDiamondContext=Readonly<{
  signal:AbortSignal;current:()=>boolean;
  review:(step:DiamondStep)=>Promise<boolean>;
  record:(name:string,event:'start'|'end',success?:boolean)=>Promise<void>;
  reviewRetry?:(checkpoint:DiamondCheckpoint)=>Promise<boolean>;
}>;
export type DiamondOutcome={status:'text';output:string}|{status:'failed';message:string;stopUnconfirmed?:true}|{status:'cancelled'};

type AttemptOutcome=DiamondOutcome|{status:'failed';message:string;retryReason:'worker-timeout';stopUnconfirmed?:never};
const owned=(ctx:SelectedDiamondContext)=>{try{return !ctx.signal.aborted&&ctx.current();}catch{return false;}};
async function attempt(d:TextDiamond,text:string,positions:DiamondPositions,ctx:SelectedDiamondContext):Promise<AttemptOutcome>{
  const live=()=>owned(ctx);
  const cancelled=():DiamondOutcome=>({status:'cancelled'});
  const failed=(message:string):DiamondOutcome=>({status:'failed',message});
  const started:string[]=[];
  let outputsOk=false;
  try{
    if(!live())return cancelled();
    if(!validParallelWorkerText(text))return failed('Worker branch input is blank or too large.');
    const availability=parallelWorkerAvailabilityProblem();
    if(availability)return failed(availability);
    const pair=Object.freeze({first:d.firstKind,second:d.secondKind,join:'ordered-lf' as const});
    const make=(name:string,position:number,input:Record<string,string>):DiamondStep=>
      Object.freeze({name,position,input:Object.freeze(input)});
    const first=make(parallelOperationTool(pair.first),positions.first,{text});
    const second=make(parallelOperationTool(pair.second),positions.second,{text});
    for(const operation of [first,second]){
      if(!live())return cancelled();
      if(!await ctx.review(operation))return live()?failed('A branch was denied. Neither worker started.'):cancelled();
    }
    if(!live())return cancelled();
    let result:Awaited<ReturnType<typeof runParallelWorkers>>;
    try{
      for(const {name} of [first,second]){
        if(!live())return cancelled();
        await ctx.record(name,'start');started.push(name);
      }
      if(!live())return cancelled();
      result=await runParallelWorkers(pair,text,ctx.signal,live,()=>{});
      outputsOk=live()&&result.status==='ok'&&result.first===runParallelPureText(pair.first,text)&&
        result.second===runParallelPureText(pair.second,text);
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
    if(!outputsOk||result.first.length+1+result.second.length>MAX_WORKFLOW_INPUT)return failed('The approved workers returned invalid results.');
    const join=make('Workflow.joinText',positions.join,{first:result.first,second:result.second});
    if(!await ctx.review(join))return live()?failed('The ordered join was denied.'):cancelled();
    if(!live())return cancelled();
    await ctx.record(join.name,'start');
    let output:string|undefined;
    try{if(live())output=result.first+'\n'+result.second;}
    finally{await ctx.record(join.name,'end',output!==undefined&&live());}
    return output!==undefined&&live()?{status:'text',output}:cancelled();
  }catch{return live()?failed('The approved parallel workflow could not finish.'):cancelled();}
}


/** A checkpoint contains the last approved incoming text, not a reusable
 * approval. It lives only on this run's stack; no checkpoint or grant is
 * restored by reload. Only a confirmed clean worker deadline may offer ONE
 * retry. Both branches and their join still require fresh individual reviews.
 */
export async function executeSelectedDiamond(d:TextDiamond,text:string,positions:DiamondPositions,ctx:SelectedDiamondContext):Promise<DiamondOutcome>{
  const checkpoint:DiamondCheckpoint=Object.freeze({diamond:Object.freeze({...d}),text,positions:Object.freeze({...positions})});
  const run=()=>attempt(checkpoint.diamond,checkpoint.text,checkpoint.positions,ctx);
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
