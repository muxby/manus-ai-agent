import { isParallelTextKind, validParallelWorkerText, MAX_PARALLEL_INPUT, type ParallelTextKind } from '../../lib/workflowPureText';
import type { WorkflowGraph } from './workflowDraft';

export const PARALLEL_PAIR_FORMAT = 'bounded-parallel-text-pair';
export type ParallelPair = Readonly<{first:ParallelTextKind;second:ParallelTextKind;join:'ordered-lf'}>;
export type ParallelPairPlan = Readonly<{pair:ParallelPair;problem?:never}> | {problem:string};
const labels:Record<ParallelTextKind,string>={
  NormalizeWhitespace:'Normalize whitespace',TrimNonblankLines:'Trim nonblank lines',DeduplicateLines:'Remove duplicate lines',
};
const toolNames:Record<ParallelTextKind,string>={
  NormalizeWhitespace:'Workflow.normalizeWhitespace',TrimNonblankLines:'Workflow.trimNonblankLines',DeduplicateLines:'Workflow.deduplicateLines',
};
export const parallelOperationLabel=(kind:ParallelTextKind)=>labels[kind];
export const parallelOperationTool=(kind:ParallelTextKind)=>toolNames[kind];
export const PARALLEL_INPUT_PROBLEM = 'The parallel text pair needs non-blank input of at most '+MAX_PARALLEL_INPUT.toLocaleString('en-US')+' characters.';
export function validParallelInput(text:unknown):text is string {
  return validParallelWorkerText(text);
}
/** JSON's common control escapes alone leave invisible format characters and
 * line/paragraph separators raw. Escape those UTF-16 units in the preview
 * only, without modifying the actual worker or ordered-join text. */
export function parallelConsentPreview(value:string|Readonly<{first:string;second:string}>):string {
  return JSON.stringify(value,null,2).replace(/[\u007f-\u009f\u2028\u2029\p{Cf}]/gu,character=>
    character.split('').map(unit=>'\\u'+unit.charCodeAt(0).toString(16).padStart(4,'0')).join(''));
}

/** Strict data-only configuration; old diagram-only Parallel nodes have none. */
export function readParallelPair(value:unknown):ParallelPair|null {
  if(!value||typeof value!=='object')return null;
  try{
    const prototype=Object.getPrototypeOf(value);
    if(prototype!==Object.prototype&&prototype!==null)return null;
    const keys=Reflect.ownKeys(value);
    if(keys.length!==3||!['first','second','join'].every(key=>keys.includes(key)))return null;
    const fields=Object.getOwnPropertyDescriptors(value);
    if(!['first','second','join'].every(key=>fields[key]?.enumerable&&Object.hasOwn(fields[key],'value')))return null;
    const first=fields.first.value,second=fields.second.value,join=fields.join.value;
    if(!isParallelTextKind(first)||!isParallelTextKind(second)||first===second||join!=='ordered-lf')return null;
    return Object.freeze({first,second,join});
  }catch{return null;}
}
export function hasParallelPair(graph:WorkflowGraph):boolean {
  return graph.nodes.some(node=>node.data&&Object.hasOwn(node.data,'parallelPair'));
}

const graphProblem='The configured parallel text pair supports exactly Text input → one Parallel Form, with no other steps or connections.';
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(id);
export function compileParallelPair(graph:WorkflowGraph):ParallelPairPlan {
  if(graph.nodes.length!==2||graph.edges.length!==1)return {problem:graphProblem};
  const input=graph.nodes.find(node=>node.type==='UserMessage');
  const parallel=graph.nodes.find(node=>node.type==='Parallel');
  if(!input||!parallel||!validId(input.id)||!validId(parallel.id)||input.id===parallel.id||
      !input.data||Reflect.ownKeys(input.data).some(key=>key!=='label')||
      !parallel.data||Reflect.ownKeys(parallel.data).some(key=>key!=='label'&&key!=='parallelPair'))return {problem:graphProblem};
  const edge=graph.edges[0];
  if(!validId(edge.id)||edge.source!==input.id||edge.target!==parallel.id||edge.sourceHandle!=null||edge.targetHandle!=null)
    return {problem:graphProblem};
  const rootLabel=Object.getOwnPropertyDescriptor(input.data,'label');
  const pairLabel=Object.getOwnPropertyDescriptor(parallel.data,'label');
  const field=Object.getOwnPropertyDescriptor(parallel.data,'parallelPair');
  if(!rootLabel?.enumerable||!Object.hasOwn(rootLabel,'value')||typeof rootLabel.value!=='string'||
    !pairLabel?.enumerable||!Object.hasOwn(pairLabel,'value')||typeof pairLabel.value!=='string'||
    !field?.enumerable||!Object.hasOwn(field,'value'))return {problem:graphProblem};
  const pair=readParallelPair(field.value);
  return pair?Object.freeze({pair}):{problem:'Configure two distinct local operations for the parallel text pair.'};
}
export function previewParallelPair(pair:ParallelPair):readonly string[] {
  return [
    'First branch · '+parallelOperationLabel(pair.first)+' (approval before either worker starts)',
    'Second branch · '+parallelOperationLabel(pair.second)+' (both approvals before joint start)',
    'Join text · First, one LF, Second (separate approval after both results)',
  ];
}
