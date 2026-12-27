// Flatten a trusted, explicitly selected local diagram copy into visible
// existing text-workflow nodes. This is NOT the separate named composite Sub-Workflow runtime or a link.
import {
  decodeDraft, prepareDraft, serializeDraft, nextWorkflowNodePosition,
  type WorkflowGraph,
} from './workflowDraft';
import { validateTextWorkflow } from './textWorkflow';
import { hasParallelPair } from './workflowParallelPair';
import { hasLineIteration } from './workflowLineIteration';

type Step = WorkflowGraph['nodes'][number];
type Problem = { ok:false; message:string };
type Chain = { ok:true; steps:readonly Step[]; operations:number } | Problem;
export type PresetInsertion = { ok:true; graph:WorkflowGraph; insertedSteps:number; insertedOperations:number } | Problem;

const linearKinds:ReadonlySet<string> = new Set([
  'NormalizeWhitespace','TrimNonblankLines','DeduplicateLines','ReviewText','FilterLines','CreateSlug','Loop','ToolCall',
]);
const anchors: Readonly<Partial<Record<string,string>>> = {
  UserMessage:'Text input', NormalizeWhitespace:'Normalize whitespace', TrimNonblankLines:'Trim nonblank lines',
  DeduplicateLines:'Remove duplicate lines', ReviewText:'Review text (checkpoint)', FilterLines:'Keep matching lines', CreateSlug:'Create slug',
  Loop:'Repeat text (fixed count)', JoinText:'Join text',
};
const problem=(message:string):Problem=>({ok:false,message});
const unsupported='Insert steps requires a single linear text preset. Conditional, joined, split, forked and diagram-only presets can only be loaded as diagrams.';

function copyDiagram(graph:WorkflowGraph):WorkflowGraph|null {
  const prepared=prepareDraft(graph);
  if(!('json' in prepared))return null;
  const decoded=decodeDraft(prepared.json);
  return 'graph' in decoded?decoded.graph:null;
}

/** Use the actual existing runnable validator, then additionally require an
 * explicitly linear text-producing chain (terminal Word count is allowed).
 * No hidden graph or recursive preset invocation can cross this boundary.
 */
export function inspectPresetChain(source:WorkflowGraph):Chain {
  try{
    const issue=validateTextWorkflow(source);
    if(issue)return problem('The preset is not ready to run. '+issue);
    const graph=copyDiagram(source);
    if(!graph)return problem('The preset diagram could not be validated.');
    const root=graph.nodes.find(node=>node.type==='UserMessage');
    if(!root||graph.nodes.some(node=>node.type!=='UserMessage'&&!linearKinds.has(node.type)))return problem(unsupported);
    const outgoing=new Map<string,string>();
    for(const edge of graph.edges){
      if(outgoing.has(edge.source)||edge.sourceHandle!=null||edge.targetHandle!=null)return problem(unsupported);
      outgoing.set(edge.source,edge.target);
    }
    const byId=new Map(graph.nodes.map(node=>[node.id,node]));
    const visited=new Set<string>([root.id]),steps:Step[]=[];
    for(let id=outgoing.get(root.id);id!==undefined;id=outgoing.get(id)){
      const step=byId.get(id);
      if(!step||visited.has(id)||!linearKinds.has(step.type))return problem(unsupported);
      visited.add(id);steps.push(step);
    }
    if(!steps.length||visited.size!==graph.nodes.length)return problem(unsupported);
    const operations=steps.reduce((total,step)=>total+(step.type==='Loop'?step.data.repeatCount!-1:1),0);
    return {ok:true,steps,operations};
  }catch{return problem('The preset diagram could not be validated.');}
}

export function presetInsertionAnchors(graph:WorkflowGraph):readonly {id:string;label:string}[]{
  if(hasLineIteration(graph))return [];
  return graph.nodes.flatMap((node,index)=>{
    const label=Object.hasOwn(anchors,node.type)?anchors[node.type]:undefined;
    return label?[{id:node.id,label:`${index+1}. ${label} (x ${Math.round(node.position.x)}, y ${Math.round(node.position.y)})`}]:[];
  });
}

function isRootOnly(graph:WorkflowGraph):boolean {
  const root=graph.nodes[0];
  return graph.nodes.length===1&&graph.edges.length===0&&root?.type==='UserMessage'&&
    !['filterLiteral','conditionLiteral','repeatCount'].some(key=>Object.hasOwn(root.data,key));
}

function newId(prefix:string,used:Set<string>):string{
  let index=1;
  while(used.has(prefix+index))index++;
  const id=prefix+index;used.add(id);return id;
}

/** Prepare one explicit, reversible diagram edit. Destination observation
 * belongs to the selected anchor, so a stale selection cannot attach steps
 * to a different graph which merely reused its ID. The resulting graph is
 * the visible snapshot alone; no preset reference, runtime data or grants.
 */
export function preparePresetInsertion(
  destination:WorkflowGraph, source:WorkflowGraph, anchorId:string, observedDestination:string,
):PresetInsertion {
  try{
    if(serializeDraft(destination)!==observedDestination)return problem('The open diagram changed. Choose the insertion step again.');
    if(hasParallelPair(destination))return problem('The configured parallel text pair is terminal. Load or edit another diagram to insert steps.');
    if(hasLineIteration(destination))return problem('For each nonblank line is terminal. Load or edit another diagram to insert steps.');
    if(!isRootOnly(destination)){
      const issue=validateTextWorkflow(destination);
      if(issue)return problem('Finish the open diagram before inserting steps. '+issue);
    }
    const graph=copyDiagram(destination);
    if(!graph)return problem('The open diagram could not be validated.');
    const anchor=graph.nodes.find(node=>node.id===anchorId);
    if(!anchor||!Object.hasOwn(anchors,anchor.type))return problem('Choose an existing ordinary text output (not Word count or a condition output).');
    const chain=inspectPresetChain(source);
    if('message' in chain)return chain;
    const usedNodes=new Set(graph.nodes.map(node=>node.id)),usedEdges=new Set(graph.edges.map(edge=>edge.id));
    let previous=anchor.id;
    for(const step of chain.steps){
      const position=nextWorkflowNodePosition(graph);
      if(!position)return problem('There is no room for another diagram step.');
      const id=newId('preset_step_',usedNodes);
      graph.nodes.push({id,type:step.type,position,data:{...step.data}});
      graph.edges.push({id:newId('preset_edge_',usedEdges),source:previous,target:id,
        sourceHandle:null,targetHandle:null,animated:true});
      previous=id;
    }
    // Preserve the exact same global DAG, repeat and output limits. This is
    // checked before the edit is ever offered to the editor.
    const issue=validateTextWorkflow(graph);
    if(issue)return problem('The combined workflow cannot run. '+issue);
    if(!copyDiagram(graph))return problem('The combined diagram exceeds its storage bounds.');
    return {ok:true,graph,insertedSteps:chain.steps.length,insertedOperations:chain.operations};
  }catch{return problem('Could not prepare this diagram insertion. No changes were made.');}
}
