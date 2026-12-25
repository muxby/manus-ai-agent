// Named inert text-only Sub-Workflow snapshot: one input and output, one
// diagram node, no recursive/linked/scheduled execution or arbitrary tools.
import { validWorkflowLiteral } from '../../lib/workflowLiteral';
import { validWorkflowCopies } from '../../lib/workflowRepeat';

export const SUBWORKFLOW_FORMAT = 'named-text-subworkflow-snapshot';
export const MAX_SUBWORKFLOW_OPERATIONS = 6;
export const MAX_SUBWORKFLOW_NAME = 60;
type BasicKind = 'NormalizeWhitespace'|'TrimNonblankLines'|'DeduplicateLines'|'CreateSlug';
export type SubworkflowStep = Readonly<{kind:BasicKind}>
  | Readonly<{kind:'FilterLines';literal:string}> | Readonly<{kind:'Loop';copies:number}>;
export type SubworkflowSnapshot = Readonly<{name:string;steps:readonly SubworkflowStep[]}>;
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const only=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const basic=new Set(['NormalizeWhitespace','TrimNonblankLines','DeduplicateLines','CreateSlug']);

export function validSubworkflowName(value:unknown):value is string {
  return typeof value==='string'&&value.length>0&&value.length<=MAX_SUBWORKFLOW_NAME&&value===value.trim()
    && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u2028-\u202e\u2066-\u2069]/u.test(value);
}
export function subworkflowOperations(steps:readonly SubworkflowStep[]):number {
  return steps.reduce((total,step)=>total+(step.kind==='Loop'?step.copies-1:1),0);
}
/** Strict allowed fields, bounded operation count and fresh data-only copy. */
export function readSubworkflow(value:unknown):SubworkflowSnapshot|null {
  if(!plain(value)||!only(value,['name','steps'])||!validSubworkflowName(value.name)||
    !Array.isArray(value.steps)||value.steps.length<1||value.steps.length>MAX_SUBWORKFLOW_OPERATIONS)return null;
  const steps:SubworkflowStep[]=[];
  for(const row of value.steps){
    if(!plain(row)||typeof row.kind!=='string')return null;
    if(basic.has(row.kind)&&only(row,['kind']))steps.push({kind:row.kind as BasicKind});
    else if(row.kind==='FilterLines'&&only(row,['kind','literal'])&&validWorkflowLiteral(row.literal))steps.push({kind:'FilterLines',literal:row.literal});
    else if(row.kind==='Loop'&&only(row,['kind','copies'])&&validWorkflowCopies(row.copies))steps.push({kind:'Loop',copies:row.copies});
    else return null;
  }
  return subworkflowOperations(steps)<=MAX_SUBWORKFLOW_OPERATIONS?{name:value.name,steps}:null;
}
export function subworkflowStepLabel(step:SubworkflowStep):string {
  switch(step.kind){
    case 'NormalizeWhitespace':return 'Normalize whitespace';
    case 'TrimNonblankLines':return 'Trim nonblank lines';
    case 'DeduplicateLines':return 'Remove duplicate lines';
    case 'CreateSlug':return 'Create slug';
    case 'FilterLines':return 'Keep matching lines: '+JSON.stringify(step.literal);
    case 'Loop':return 'Repeat text: '+step.copies+' copies ('+(step.copies-1)+' fresh approvals)';
  }
}
