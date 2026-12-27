// A fixed sequential renderer-local subflow. Never registers a generic
// agent tool or dispatches arbitrary content, files, model calls or workers.
import { permissionManager } from '../../agent-core/security/permissions';
import { auditService } from '../../agent-core/security/audit';
import { MAX_WORKFLOW_INPUT,normalizeWorkflowWhitespace } from '../../lib/workflowPureText';
import { readLineIteration,planLineIterationInput,lineIterationConsentPreview,LINE_ITERATION_INPUT_PROBLEM,type LineIterationConfig } from './workflowLineIteration';

type Progress={step:number;total:number;label:string;expanded?:boolean};
export type LineIterationOutcome={status:'text';output:string}|{status:'failed';message:string}|{status:'cancelled'};
const localSession='local-text-workflow',actor='manual-workflow';

export async function executeLineIteration(
  configuration:LineIterationConfig,text:string,signal:AbortSignal,isOwnerCurrent:()=>boolean,onStep:(progress:Progress)=>void,
):Promise<LineIterationOutcome>{
  const current=()=>{try{return !signal.aborted&&isOwnerCurrent()&&!signal.aborted;}catch{return false;}};
  const cancelled=():LineIterationOutcome=>({status:'cancelled'});
  const failed=(message:string):LineIterationOutcome=>({status:'failed',message});
  const stopped=():LineIterationOutcome=>current()?failed('The local line iteration did not complete. No final result was returned.'):cancelled();
  if(!current())return cancelled();
  const config=readLineIteration(configuration),lines=planLineIterationInput(text);
  if(!config||!lines)return failed(LINE_ITERATION_INPUT_PROBLEM);
  const count=lines.length,total=count+1,results:string[]=[];
  const begin=(tool:string)=>auditService.writeLog({session_id:localSession,event_type:'tool_execution_start',actor,tool_name:tool});
  const end=(tool:string,success:boolean)=>auditService.writeLog({
    session_id:localSession,event_type:'tool_execution_end',actor,tool_name:tool,success,
    ...(!current()?{details:{reason:'cancelled'}}:{}),
  });
  try{
    for(const [index,line] of lines.entries()){
      if(!current())return cancelled();
      const position=index+1,label='Line '+position+' of '+count+' · Normalize whitespace';
      onStep({step:position,total,label,expanded:true});
      if(!current())return cancelled();
      const approved=await permissionManager.checkPermission('Workflow.normalizeWhitespace','workflow:line-iteration-normalize',
        'normalize whitespace of exact nonblank line '+position+' of '+count+' locally. Each line needs fresh approval. No text is sent to a model or external service.',
        signal,true,{kind:'workflow-line-iteration',phase:'line',content:lineIterationConsentPreview(line)});
      if(!current())return cancelled();
      if(!approved)return failed(position===1?'First line was denied. Nothing was run.':'Line '+position+' was denied. No final result was returned.');
      let output:string|undefined;
      try{
        await begin('Workflow.normalizeWhitespace');
        if(!current())return cancelled();
        output=normalizeWorkflowWhitespace(line);
      }finally{
        await end('Workflow.normalizeWhitespace',output!==undefined&&current());
      }
      if(!current())return cancelled();
      if(output===undefined||!output.trim()||output.includes('\n')||output.includes('\r'))return stopped();
      results.push(output);
    }
    if(!current())return cancelled();
    const exact=Object.freeze([...results]);
    if(exact.length!==count||exact.reduce((length,line)=>length+line.length,exact.length-1)>MAX_WORKFLOW_INPUT)
      return failed('The ordered line iteration result exceeds the workflow limit.');
    onStep({step:total,total,label:'Join normalized lines · review exact ordered results',expanded:true});
    if(!current())return cancelled();
    const approved=await permissionManager.checkPermission('Workflow.joinText','workflow:line-iteration-join',
      'join all '+count+' exact normalized lines in original nonblank line order with one LF between lines. This separate approval is local and does not invoke a model or external service.',
      signal,true,{kind:'workflow-line-iteration',phase:'join',content:lineIterationConsentPreview(exact)});
    if(!current())return cancelled();
    if(!approved)return failed('The ordered line join was denied. No final result was returned.');
    let output:string|undefined;
    try{
      await begin('Workflow.joinText');
      if(!current())return cancelled();
      output=exact.join('\n');
    }finally{
      await end('Workflow.joinText',output!==undefined&&current());
    }
    return current()&&output!==undefined?{status:'text',output}:cancelled();
  }catch{return stopped();}
  finally{results.length=0;}
}
