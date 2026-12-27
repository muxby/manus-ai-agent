import { decodeDraft, prepareDraft, serializeDraft, type WorkflowGraph } from './workflowDraft';
import { inspectPresetChain } from './workflowPresetInsertion';
import { readSubworkflow, subworkflowOperations, type SubworkflowSnapshot } from './workflowSubworkflow';
import { hasLineIteration } from './workflowLineIteration';

type Problem={ok:false;message:string};
const fail=(message:string):Problem=>({ok:false,message});
export function inspectNamedSubworkflow(source:WorkflowGraph,name:string):{ok:true;snapshot:SubworkflowSnapshot;operations:number}|Problem {
  const chain=inspectPresetChain(source);
  if('message' in chain)return chain;
  // Terminal counts return a number, not the one text output a composite
  // must expose to its parent. No nested/branching preset is eligible.
  if(chain.steps.some(step=>step.type==='ToolCall'))return fail('A Sub-Workflow needs one text output; Word count cannot be inside it.');
  if(chain.steps.some(step=>step.type==='ReviewText'))return fail('Review checkpoints must remain visible in the parent diagram. Load or insert this preset as ordinary steps instead.');
  const snapshot=readSubworkflow({name,steps:chain.steps.map(step=>step.type==='FilterLines'
    ?{kind:step.type,literal:step.data.filterLiteral}
    :step.type==='Loop'?{kind:step.type,copies:step.data.repeatCount}:{kind:step.type})});
  return snapshot?{ok:true,snapshot,operations:subworkflowOperations(snapshot.steps)}
    :fail('Choose a valid named linear text preset.');
}

/** Explicit non-running editor edit; a stale target/diagram cannot receive a
 * different snapshot. Snapshot contains no run input, results, grants or link.
 * An incomplete parent may be configured; Run still requires full preflight. */
export function prepareNamedSubworkflow(destination:WorkflowGraph,source:WorkflowGraph,name:string,target:string,observed:string)
  :{ok:true;graph:WorkflowGraph;snapshot:SubworkflowSnapshot;operations:number}|Problem {
  try{
    if(serializeDraft(destination)!==observed)return fail('The open diagram changed. Choose the Sub-Workflow step again.');
    if(hasLineIteration(destination))return fail('For each nonblank line is terminal and cannot be combined with a named Sub-Workflow.');
    const prepared=prepareDraft(destination);if(!('json' in prepared))return fail(prepared.message);
    const copy=decodeDraft(prepared.json);if(!('graph' in copy))return fail(copy.message);
    const node=copy.graph.nodes.find(n=>n.id===target&&n.type==='SubWorkflow');
    if(!node)return fail('Choose an existing Sub-Workflow step.');
    const checked=inspectNamedSubworkflow(source,name);if('message' in checked)return checked;
    node.data={label:node.data.label,subworkflow:checked.snapshot};
    const final=prepareDraft(copy.graph);if(!('json' in final))return fail(final.message);
    const validated=decodeDraft(final.json);if(!('graph' in validated))return fail(validated.message);
    return {ok:true,graph:validated.graph,snapshot:checked.snapshot,operations:checked.operations};
  }catch{return fail('Could not configure this Sub-Workflow. Nothing was changed.');}
}
