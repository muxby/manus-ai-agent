import {ordinaryAttachmentInspectionLiteral} from '../../tools/attachments';
import {MAX_PARALLEL_INPUT,MAX_WORKFLOW_INPUT} from '../../lib/workflowPureText';

/** The reviewed decoded text must round-trip through the ordinary temporary
 * workflow input. No implicit line-ending conversion, hidden formatting,
 * partial import, or larger input limit. */
export function workflowFileInputProblem(text:unknown,parallel:boolean):string|null{
  if(typeof text!=='string'||!text.trim())return 'Choose a nonblank UTF-8 text file.';
  if(text.includes('\r'))return 'This file contains CR or CRLF line endings. The workflow text field cannot preserve them exactly. Choose an LF text file.';
  if(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uD800-\uDFFF]/u.test(text.replace(/[\n\t]/g,'')))
    return 'This file contains nonprinting formatting or control characters that cannot be imported safely.';
  const max=parallel?MAX_PARALLEL_INPUT:MAX_WORKFLOW_INPUT;
  if(text.length>max)return 'The decoded text exceeds this workflow input limit of '+max.toLocaleString('en-US')+' characters.';
  return null;
}

export type ReviewedWorkflowFileText=Readonly<{text:string;literal:string}>;
export type WorkflowFileInputResult=Readonly<{ok:true;review:ReviewedWorkflowFileText}|{ok:false;message:string}>;

// This helper never reads a File. The caller must own the selected File and
// explicit local review; the existing ordinary literal decoder stays shared.
export function inspectWorkflowFileInput(bytes:ArrayBuffer,expectedSize:number,parallel:boolean):WorkflowFileInputResult{
  if(!(bytes instanceof ArrayBuffer)||!Number.isSafeInteger(expectedSize)||expectedSize<0||bytes.byteLength!==expectedSize)
    return {ok:false,message:'The selected file contents no longer match its size. Select it again.'};
  try{
    const literal=ordinaryAttachmentInspectionLiteral(bytes),text:unknown=JSON.parse(literal);
    const problem=workflowFileInputProblem(text,parallel);
    if(problem||typeof text!=='string')return {ok:false,message:problem??'The decoded file is unavailable.'};
    return {ok:true,review:Object.freeze({text,literal})};
  }catch{return {ok:false,message:'This file is not supported plain UTF-8 text within the 4 KiB limit.'};}
}

export type WorkflowFileInputLease=Readonly<{
  parallel:boolean;
  identity:()=>boolean;
  current:()=>boolean;
  problem:(text:string)=>string|null;
  apply:(text:string,ownsReview:()=>boolean,exactReview:()=>boolean)=>boolean;
}>;
