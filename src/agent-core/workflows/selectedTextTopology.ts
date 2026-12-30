import type { WorkflowGraph } from '../../components/workflows/workflowDraft';
import { isParallelTextKind, type ParallelTextKind } from '../../lib/workflowPureText';
import { readSubworkflow } from '../../components/workflows/workflowSubworkflow';

/**
 * Called after the diagram decoder and the ordinary text compiler. This is a
 * narrower admission boundary for a selected chat task, not a second engine.
 * A task must have one typed final value on every possible control path.
 */
const operations = new Set(['UserMessage', 'NormalizeWhitespace', 'TrimNonblankLines', 'DeduplicateLines',
  'ReviewText', 'FilterLines', 'CreateSlug', 'ToolCall', 'SplitFirstLine', 'Condition', 'Loop', 'SubWorkflow', 'JoinText']);
const hidden = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;

export type SelectedTextTopology = Readonly<{
  mode: 'linear' | 'control-flow';
  // The actual links and named ports are reviewed, not just a flat step list.
  // Display only normalized graph data; arbitrary user node labels are omitted.
  nodes: readonly Readonly<{id:string;operation:string}>[];
  links: readonly Readonly<{from:string;to:string;output?:string;input?:string}>[];
}>;
export function selectedTextTopology(graph: WorkflowGraph): SelectedTextTopology | undefined {
  if (!graph.nodes.length || graph.nodes.length > 7 || graph.edges.length > 12) return;
  if (graph.nodes.some(node => !node.type || !operations.has(node.type) ||
    [node.data.filterLiteral, node.data.conditionLiteral].some(literal=>typeof literal==='string' && hidden.test(literal)))) return;
  for (const node of graph.nodes.filter(n=>n.type==='SubWorkflow')) {
    const child=readSubworkflow(node.data.subworkflow);
    if (!child || hidden.test(child.name) || child.steps.some(step=>step.kind==='FilterLines'&&hidden.test(step.literal))) return;
  }
  const children=new Map<string,string[]>();
  for (const {source,target} of graph.edges) children.set(source,[...(children.get(source)??[]),target]);
  const leaves=graph.nodes.filter(n=>!children.get(n.id)?.length);
  const condition=graph.nodes.find(n=>n.type==='Condition');
  if (condition) {
    // Each of the two mutually exclusive branches must end in one value.
    // Disallow additional unguarded forks even when both branches look usable.
    if (leaves.length!==2 || graph.nodes.some(n=>n.id!==condition.id && (children.get(n.id)?.length??0)>1)) return;
  } else if(leaves.length!==1) return;
  const extended=graph.nodes.some(n=>['JoinText','Condition','Loop','SplitFirstLine','SubWorkflow'].includes(n.type??''));
  return Object.freeze({mode:extended?'control-flow':'linear',
    nodes:Object.freeze(graph.nodes.map(n=>Object.freeze({id:n.id,operation:n.type!}))),
    links:Object.freeze(graph.edges.map(e=>Object.freeze({from:e.source,to:e.target,...(e.sourceHandle?{output:e.sourceHandle}:{}),
      ...(e.targetHandle?{input:e.targetHandle}:{})})))});
}

export type TextDiamond=Readonly<{
  source:string;first:string;second:string;join:string;firstKind:ParallelTextKind;secondKind:ParallelTextKind
}>;
/** Safe worker islands embedded in an ordinary DAG. Both branches must be
 * distinct fixed pure transforms that share exactly one text input and have
 * no other consumers. The explicit join port, not array/finish order, wins. */
export function findTextDiamonds(graph:WorkflowGraph):readonly TextDiamond[]{
  if(graph.nodes.length>7||graph.edges.length>12)return [];
  const result:TextDiamond[]=[],byId=new Map(graph.nodes.map(n=>[n.id,n]));
  for(const join of graph.nodes.filter(n=>n.type==='JoinText')){
    const edges=graph.edges.filter(e=>e.target===join.id);
    if(edges.length!==2)continue;
    const first=byId.get(edges.find(e=>e.targetHandle==='first')?.source??'');
    const second=byId.get(edges.find(e=>e.targetHandle==='second')?.source??'');
    if(!first||!second||first.id===second.id||first.type===second.type||
      !isParallelTextKind(first.type)||!isParallelTextKind(second.type))continue;
    const a=graph.edges.filter(e=>e.target===first.id),b=graph.edges.filter(e=>e.target===second.id);
    if(a.length!==1||b.length!==1||a[0].source!==b[0].source||a[0].sourceHandle!=null||b[0].sourceHandle!=null||
      a[0].targetHandle!=null||b[0].targetHandle!=null||
      graph.edges.filter(e=>e.source===first.id).length!==1||graph.edges.filter(e=>e.source===second.id).length!==1)continue;
    result.push(Object.freeze({source:a[0].source,first:first.id,second:second.id,join:join.id,firstKind:first.type,secondKind:second.type}));
  }
  return Object.freeze(result);
}
