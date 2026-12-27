// Fixed, terminal manual line iteration. This is not a programmable loop,
// worker pool, registry lookup, schedule, webhook or model instruction.
import { MAX_WORKFLOW_INPUT } from '../../lib/workflowPureText';
import type { WorkflowGraph } from './workflowDraft';

export const LINE_ITERATION_FORMAT='bounded-manual-line-iteration';
export const MIN_LINE_ITERATION_LINES=2;
export const MAX_LINE_ITERATION_LINES=5; // five normalize approvals + one ordered-join approval
export const LINE_ITERATION_INPUT_PROBLEM='Enter 2–5 nonblank LF-separated lines, at most 8,192 characters. Blank lines are skipped; no carriage returns are accepted.';
export type LineIterationConfig=Readonly<{operation:'NormalizeWhitespace';join:'ordered-lf';maxLines:5}>;
export const FIXED_LINE_ITERATION:LineIterationConfig=Object.freeze({operation:'NormalizeWhitespace',join:'ordered-lf',maxLines:5});

export function readLineIteration(value:unknown):LineIterationConfig|null{
  if(!value||typeof value!=='object')return null;
  try{
    const prototype=Object.getPrototypeOf(value);
    if(prototype!==Object.prototype&&prototype!==null)return null;
    const names=Reflect.ownKeys(value),fields=Object.getOwnPropertyDescriptors(value);
    if(names.length!==3||!['operation','join','maxLines'].every(key=>names.includes(key)&&fields[key]?.enumerable&&Object.hasOwn(fields[key],'value')))return null;
    return fields.operation.value==='NormalizeWhitespace'&&fields.join.value==='ordered-lf'&&fields.maxLines.value===5?FIXED_LINE_ITERATION:null;
  }catch{return null;}
}

export function hasLineIteration(graph:WorkflowGraph):boolean{
  return graph.nodes.some(node=>node.type==='ForEachLine'||(node.data&&Object.hasOwn(node.data,'lineIteration')));
}

const id=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
const graphProblem='For each nonblank line supports exactly Text input → one terminal For each nonblank line step, with no other steps or connections.';
export type LineIterationPlan=Readonly<{config:LineIterationConfig;problem?:never}>|{problem:string};
const exactFields=(value:unknown,keys:readonly string[])=>{
  if(!value||typeof value!=='object')return null;
  const proto=Object.getPrototypeOf(value);
  if(proto!==Object.prototype&&proto!==null)return null;
  const names=Reflect.ownKeys(value),fields=Object.getOwnPropertyDescriptors(value);
  return names.length===keys.length&&keys.every(key=>names.includes(key)&&fields[key]?.enumerable&&Object.hasOwn(fields[key],'value'))?fields:null;
};

export function compileLineIteration(graph:WorkflowGraph):LineIterationPlan{
  try{
    if(graph.nodes.length!==2||graph.edges.length!==1)return {problem:graphProblem};
    const input=graph.nodes.find(node=>node.type==='UserMessage'),iteration=graph.nodes.find(node=>node.type==='ForEachLine');
    if(!input||!iteration||!id(input.id)||!id(iteration.id)||input.id===iteration.id)return {problem:graphProblem};
    const root=exactFields(input.data,['label']),target=exactFields(iteration.data,['label','lineIteration']);
    if(!root||!target||typeof root.label.value!=='string'||typeof target.label.value!=='string')return {problem:graphProblem};
    const edge=graph.edges[0];
    if(!id(edge.id)||edge.source!==input.id||edge.target!==iteration.id||edge.sourceHandle!=null||edge.targetHandle!=null)return {problem:graphProblem};
    const config=readLineIteration(target.lineIteration.value);
    return config?Object.freeze({config}):{problem:'Use the exact fixed Normalize whitespace line iteration configuration.'};
  }catch{return {problem:graphProblem};}
}

/** The immutable array includes only nonblank exact input lines in original
 * order. No transformation happens during validation or preflight. */
export function planLineIterationInput(text:unknown):readonly string[]|null{
  if(typeof text!=='string'||text.length>MAX_WORKFLOW_INPUT||text.includes('\r'))return null;
  const lines=text.split('\n').filter(line=>!!line.trim());
  return lines.length>=MIN_LINE_ITERATION_LINES&&lines.length<=MAX_LINE_ITERATION_LINES?Object.freeze(lines):null;
}

export function previewLineIteration(count:number):readonly string[]{
  if(!Number.isSafeInteger(count)||count<MIN_LINE_ITERATION_LINES||count>MAX_LINE_ITERATION_LINES)return [];
  return [...Array.from({length:count},(_,index)=>'Line '+(index+1)+' of '+count+' · Normalize whitespace (separate approval)'),
    'Join normalized lines in input order with one LF (separate approval)'];
}

/** Reversible exact review; escapes invisibles without changing execution. */
export function lineIterationConsentPreview(value:string|readonly string[]):string{
  return JSON.stringify(value,null,2).replace(/[\u007f-\u009f\u2028\u2029\p{Cf}]/gu,character=>
    character.split('').map(unit=>'\\u'+unit.charCodeAt(0).toString(16).padStart(4,'0')).join(''));
}
