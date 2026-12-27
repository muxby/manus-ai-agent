// Separate fixed manual pair boundary. No registry execution or generic
// preapproved-tool capability is involved.
import { permissionManager } from '../../agent-core/security/permissions';
import { auditService } from '../../agent-core/security/audit';
import { MAX_WORKFLOW_INPUT } from '../../lib/workflowPureText';
import { parallelOperationLabel,parallelOperationTool,validParallelInput,readParallelPair,parallelConsentPreview,type ParallelPair } from './workflowParallelPair';
import { runParallelWorkers,parallelWorkerAvailabilityProblem,type ParallelWorkerOutcome } from './parallelTextWorkers';

export type ParallelRunOwner = Readonly<{
  current:()=>boolean;
  subscribeRetirement:(retire:()=>void)=>()=>void;
}>;
export type ParallelProgress = {step:number;total:number;label:string};
export type ParallelPairOutcome = {status:'text';output:string}|{status:'failed';message:string;stopUnconfirmed?:true}|{status:'cancelled'};
const localSession='local-text-workflow';
const actor='manual-workflow';

export async function executeParallelTextPair(
  inputPair:ParallelPair,text:string,signal:AbortSignal,isOwnerCurrent:()=>boolean,onStep:(progress:ParallelProgress)=>void,
):Promise<ParallelPairOutcome> {
  const pair=readParallelPair(inputPair);
  const current=()=>{try{return !signal.aborted&&isOwnerCurrent();}catch{return false;}};
  const cancelled=():ParallelPairOutcome=>({status:'cancelled'});
  const failed=(message:string):ParallelPairOutcome=>({status:'failed',message});
  const stopped=():ParallelPairOutcome=>current()?failed('The local parallel text pair could not be completed. No final result was returned.'):cancelled();
  if(!current())return cancelled();
  if(!pair||!validParallelInput(text))return failed('Invalid configured parallel pair or input.');
  const availability=parallelWorkerAvailabilityProblem();
  if(availability)return failed(availability);
  const textPreview=parallelConsentPreview(text);
  const toolNames=[parallelOperationTool(pair.first),parallelOperationTool(pair.second)];
  const startLog=(tool:string)=>auditService.writeLog({session_id:localSession,event_type:'tool_execution_start',actor,tool_name:tool});
  const endLog=(tool:string,success:boolean)=>auditService.writeLog({
    session_id:localSession,event_type:'tool_execution_end',actor,tool_name:tool,success,
    ...(!current()?{details:{reason:'cancelled'}}:{}),
  });
  let pairResult:ParallelWorkerOutcome|undefined;
  try{
    // The actual same immutable local input is approved for each operation.
    // No worker instance, asset or payload is created/sent before both yeses.
    for(const [index,branch] of (['first','second'] as const).entries()){
      if(!current())return cancelled();
      const label=branch==='first'?'First branch':'Second branch';
      const operation=parallelOperationLabel(pair[branch]);
      onStep({step:index+1,total:3,label:label+' · '+operation+' · approve before either worker starts'});
      if(!current())return cancelled();
      const approved=await permissionManager.checkPermission(toolNames[index],'workflow:parallel-'+branch,
        'approve the '+label+' ('+operation+') on this exact local text. Both separate branch approvals are required before either worker starts. No text is sent to a model or external service.',
        signal,true,{kind:'workflow-parallel',phase:branch,content:textPreview});
      if(!current())return cancelled();
      if(!approved)return failed(label+' was denied. Neither parallel worker was started.');
    }

    const attempted:string[]=[];
    try{
      // The existing audit records local attempted execution, not inputs,
      // grants or proof of a successful result. Close every started record.
      for(const tool of toolNames){
        if(!current())return cancelled();
        attempted.push(tool);
        await startLog(tool);
      }
      if(!current())return cancelled();
      pairResult=await runParallelWorkers(pair,text,signal,current,()=>{
        onStep({step:2,total:3,label:'Both separate local workers ready · starting First and Second'});
      });
    }finally{
      // Even a failed audit callback must not prevent cleanup of another
      // record or publish a result. No text is included in audit metadata.
      let auditFailed=false;
      for(const tool of attempted){
        try{await endLog(tool,pairResult?.status==='ok'&&current());}
        catch{auditFailed=true;}
      }
      if(auditFailed)throw Error('Parallel audit unavailable.');
    }
    if(pairResult?.status==='failed'&&pairResult.stopUnconfirmed)return pairResult;
    if(!current())return cancelled();
    if(!pairResult)return stopped();
    if(pairResult.status!=='ok')return pairResult;
    const {first,second}=pairResult;
    if(first.length+1+second.length>MAX_WORKFLOW_INPUT)return failed('The ordered parallel join exceeds the workflow text limit.');
    onStep({step:3,total:3,label:'Join text · review exact First and Second results'});
    if(!current())return cancelled();
    const joinedApproval=await permissionManager.checkPermission('Workflow.joinText','workflow:parallel-join',
      'join these two exact local results in First then Second order with one LF. This separate approval does not start another worker or send text to a model.',
      signal,true,{kind:'workflow-parallel',phase:'join',content:parallelConsentPreview({first,second})});
    if(!current())return cancelled();
    if(!joinedApproval)return failed('The ordered join was denied. No final result was returned.');
    let joined:string|undefined;
    try{
      await startLog('Workflow.joinText');
      if(!current())return cancelled();
      joined=first+'\n'+second;
    }finally{
      await endLog('Workflow.joinText',joined!==undefined&&current());
    }
    if(!current())return cancelled();
    return joined!==undefined?{status:'text',output:joined}:stopped();
  }catch{return pairResult?.status==='failed'&&pairResult.stopUnconfirmed?pairResult:stopped();}
}
