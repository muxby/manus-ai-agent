// Single execution path for the manual editor and selected chat tasks. The
// saved grammar is inert data. Only bounded compiler-selected local tools can
// run, and every actual operation retains its original approval boundary.
import { globalRegistry } from '../../tools/registry';
import { getWorkflowTextTool, MAX_WORKFLOW_INPUT } from '../../tools/workflowTextTools';
import type { WorkflowGraph } from '../../components/workflows/workflowDraft';
import { keepWorkflowMatchingLines, MAX_WORKFLOW_LITERAL, validWorkflowLiteral } from '../../lib/workflowLiteral';
import { MIN_WORKFLOW_COPIES, MAX_WORKFLOW_COPIES, validWorkflowCopies, repeatedTextLength } from '../../lib/workflowRepeat';
import { validateWorkflowSplitOutput, type WorkflowSplitPort, type WorkflowSplitParts } from '../../lib/workflowSplit';
import type { ToolResult } from '../../tools/types';
import { readSubworkflow, MAX_SUBWORKFLOW_OPERATIONS } from '../../components/workflows/workflowSubworkflow';
import { compileParallelPair, hasParallelPair, previewParallelPair, validParallelInput, PARALLEL_INPUT_PROBLEM } from '../../components/workflows/workflowParallelPair';
import { executeParallelTextPair, type ParallelRunOwner } from '../../components/workflows/parallelTextPairRunner';
import { compileLineIteration,hasLineIteration,planLineIterationInput,previewLineIteration,LINE_ITERATION_INPUT_PROBLEM } from '../../components/workflows/workflowLineIteration';
import { executeLineIteration } from '../../components/workflows/lineIterationRunner';
import {findTextDiamonds,type TextDiamond} from './selectedTextTopology';
import type {DiamondOutcome} from '../../components/workflows/selectedDiamondRunner';

export { MAX_WORKFLOW_INPUT };
export const MAX_WORKFLOW_STEPS = MAX_SUBWORKFLOW_OPERATIONS;

const toolNames = {
  NormalizeWhitespace: 'Workflow.normalizeWhitespace',
  TrimNonblankLines: 'Workflow.trimNonblankLines',
  DeduplicateLines: 'Workflow.deduplicateLines',
  ReviewText: 'Workflow.reviewText',
  SplitFirstLine: 'Workflow.splitFirstLine',
  FilterLines: 'Workflow.filterLines',
  Condition: 'Workflow.containsLiteral',
  CreateSlug: 'Utility.slugify',
  ToolCall: 'Utility.wordCount',
  JoinText: 'Workflow.joinText',
  Loop: 'Workflow.appendRepeatCopy',
} as const;

type TransformKind = keyof typeof toolNames;
type ConditionPath = 'match' | 'otherwise';
type ParentRef = Readonly<{ nodeId: string; output: 'text' | WorkflowSplitPort }>;
type Step = { id: string; parents: readonly ParentRef[]; name: (typeof toolNames)[TransformKind]; label: string; literal?: string; repeatCount?: number; when?: ConditionPath };
type Plan = { root: string; steps: readonly Step[]; leaves: readonly string[]; conditional: boolean; operationCount: number; hasRepeat: boolean; expanded?: boolean; problem?: never }
  | { steps?: never; problem: string };

function isTransform(kind: unknown): kind is TransformKind {
  return typeof kind === 'string' && Object.hasOwn(toolNames, kind);
}

const wiringProblem = 'Connect every step from Text input: exactly one parent per ordinary step, one arrow per input, and no cycles. Join text needs distinct First and Second parents.';
const conditionWiringProblem = 'If text contains needs one Match output and one Otherwise output, connected to distinct steps.';
const splitWiringProblem = 'Split first line needs one First line output and one Rest output, connected to distinct steps. Use a separate visible step before joining them.';

function compileOrdinaryTextWorkflow(graph: WorkflowGraph): Plan {
  if (graph.nodes.length > MAX_WORKFLOW_STEPS + 1) {
    return { problem: 'Use at most ' + MAX_WORKFLOW_STEPS + ' steps after Text input.' };
  }
  if (graph.nodes.some(node => node.type !== 'UserMessage' && !isTransform(node.type))) {
    return { problem: 'Remove unsupported steps. Only Text input, Normalize whitespace, Trim nonblank lines, Remove duplicate lines, Review text, Split first line, Keep matching lines, If text contains, Repeat text (fixed count), Create slug, Join text, and Word count can run.' };
  }
  if (graph.nodes.some(node => node.type !== 'FilterLines' && node.data && Object.hasOwn(node.data, 'filterLiteral'))) {
    return { problem: 'A matching literal belongs only to a Keep matching lines step.' };
  }
  if (graph.nodes.some(node => node.type === 'FilterLines' && !validWorkflowLiteral(node.data?.filterLiteral))) {
    return { problem: `Configure each Keep matching lines step with a nonempty single-line literal of at most ${MAX_WORKFLOW_LITERAL} characters.` };
  }
  if (graph.nodes.some(node => node.type !== 'Condition' && node.data && Object.hasOwn(node.data, 'conditionLiteral'))) {
    return { problem: 'A condition literal belongs only to an If text contains step.' };
  }
  const conditions = graph.nodes.filter(node => node.type === 'Condition');
  if (conditions.length > 1) return { problem: 'Use at most one If text contains step in a workflow.' };
  if (conditions.length && !validWorkflowLiteral(conditions[0].data?.conditionLiteral)) {
    return { problem: `Configure If text contains with a nonempty single-line literal of at most ${MAX_WORKFLOW_LITERAL} characters.` };
  }
  const conditionId = conditions[0]?.id;
  const splits = graph.nodes.filter(node => node.type === 'SplitFirstLine');
  if (splits.length > 1) return { problem: 'Use at most one Split first line step in a workflow.' };
  const splitId = splits[0]?.id;
  if (splits.length && conditions.length) return { problem: 'Split first line cannot be combined with If text contains. Use separate workflows.' };
  if (graph.nodes.some(node => node.type !== 'Loop' && node.data && Object.hasOwn(node.data, 'repeatCount'))) {
    return { problem: 'A copy count belongs only to a Repeat text (fixed count) step.' };
  }
  const repeats = graph.nodes.filter(node => node.type === 'Loop');
  if (repeats.some(node => !validWorkflowCopies(node.data?.repeatCount))) {
    return { problem: `Configure each Repeat text (fixed count) step with ${MIN_WORKFLOW_COPIES}–${MAX_WORKFLOW_COPIES} total copies.` };
  }
  // Count each real append separately, including all conditional alternatives.
  // This conservative bound does not depend on evaluating a predicate first.
  const operationCount = graph.nodes.reduce((total, node) => total + (node.type === 'UserMessage' ? 0 :
    node.type === 'Loop' ? node.data.repeatCount! - 1 : 1), 0);
  if (operationCount > MAX_WORKFLOW_STEPS) {
    return { problem: `Use at most ${MAX_WORKFLOW_STEPS} planned local operations, including every repeat append and both conditional alternatives.` };
  }
  const starts = graph.nodes.filter(node => node.type === 'UserMessage');
  if (starts.length !== 1 || graph.nodes.length < 2) return { problem: 'Use exactly one Text input and at least one text step.' };
  const start = starts[0];
  if (graph.nodes.some(node => typeof node.id !== 'string' || !node.id || node.id.length > 128)) {
    return { problem: 'Every step needs a valid ID.' };
  }
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const joinCount = graph.nodes.filter(node => node.type === 'JoinText').length;
  if (conditionId && joinCount) return { problem: 'Conditional workflows cannot include Join text. Use exclusive branches or a separate Join-only workflow.' };
  if (byId.size !== graph.nodes.length || graph.edges.length !== graph.nodes.length - 1 + joinCount)
    return { problem: splitId ? wiringProblem + ' ' + splitWiringProblem : wiringProblem };
  const parents = new Map<string, Map<string, ParentRef>>();
  const children = new Map<string, string[]>();
  const edgeIds = new Set<string>();
  const conditionOutputs = new Map<ConditionPath, string>();
  const splitOutputs = new Map<WorkflowSplitPort, string>();
  for (const edge of graph.edges) {
    if (typeof edge.id !== 'string' || !edge.id || edge.id.length > 128 || edgeIds.has(edge.id) ||
        !byId.has(edge.source) || !byId.has(edge.target) || edge.target === start.id ||
        edge.source === edge.target) return { problem: wiringProblem };
    let parentOutput: ParentRef['output'] = 'text';
    if (byId.get(edge.source)?.type === 'Condition') {
      const branch = edge.sourceHandle;
      if ((branch !== 'match' && branch !== 'otherwise') || conditionOutputs.has(branch) ||
          [...conditionOutputs.values()].includes(edge.target)) return { problem: conditionWiringProblem };
      conditionOutputs.set(branch, edge.target);
    } else if (byId.get(edge.source)?.type === 'SplitFirstLine') {
      const port = edge.sourceHandle;
      if ((port !== 'first-line' && port !== 'rest') || splitOutputs.has(port) ||
          [...splitOutputs.values()].includes(edge.target)) return { problem: splitWiringProblem };
      splitOutputs.set(port, edge.target);
      parentOutput = port;
    } else if (edge.sourceHandle != null) return { problem: wiringProblem };
    if (byId.get(edge.source)?.type === 'ToolCall') return { problem: 'Word count must be the last step of its branch.' };
    const joining = byId.get(edge.target)?.type === 'JoinText';
    if (joining ? edge.targetHandle !== 'first' && edge.targetHandle !== 'second' : edge.targetHandle != null) {
      return { problem: wiringProblem };
    }
    const port = joining ? edge.targetHandle! : 'input';
    const inputPorts = parents.get(edge.target) ?? new Map<string, ParentRef>();
    if (inputPorts.has(port) || [...inputPorts.values()].some(parent => parent.nodeId === edge.source)) return { problem: wiringProblem };
    edgeIds.add(edge.id);
    inputPorts.set(port, Object.freeze({ nodeId: edge.source, output: parentOutput }));
    parents.set(edge.target, inputPorts);
    const list = children.get(edge.source) ?? [];
    list.push(edge.target);
    children.set(edge.source, list);
  }

  if (conditionId && (!conditionOutputs.has('match') || !conditionOutputs.has('otherwise'))) return { problem: conditionWiringProblem };
  if (splitId && (!splitOutputs.has('first-line') || !splitOutputs.has('rest'))) return { problem: splitWiringProblem };

  // Each port is required before any operation is offered for approval.
  // Explicit port order is data order, not drawing or execution order.
  const orderedParents = new Map<string, readonly ParentRef[]>();
  for (const node of graph.nodes) {
    if (node.id === start.id) continue;
    const inputs = parents.get(node.id);
    const wanted = node.type === 'JoinText' ? ['first', 'second'] : ['input'];
    if (!inputs || inputs.size !== wanted.length || wanted.some(port => !inputs.has(port))) return { problem: wiringProblem };
    orderedParents.set(node.id, Object.freeze(wanted.map(port => inputs.get(port)!)));
  }

  // Sequential Kahn traversal; ready steps sort by stable ID. Joining
  // becomes ready only after *both* distinct upstream steps complete.
  const pending = new Map([...orderedParents].map(([id, list]) => [id, list.length]));
  const visited = new Set<string>();
  const ready = [start.id];
  const steps: Step[] = [];
  const leaves: string[] = [];
  const guards = new Map<string, ConditionPath>();
  // Display provenance by visible port, never by run content. A merge of
  // split paths or a separate ordinary fork is explicitly mixed, not mislabeled.
  const provenance = new Map<string, number>([[start.id, 4]]);
  while (ready.length) {
    const id = ready.shift()!;
    if (visited.has(id) || (id !== start.id && pending.get(id) !== 0)) return { problem: wiringProblem };
    visited.add(id);
    const next = children.get(id) ?? [];
    const when = guards.get(id);
    if (id !== start.id) {
      const inputs = orderedParents.get(id)!;
      if (inputs.some(parent => !visited.has(parent.nodeId))) return { problem: wiringProblem };
      const kind = byId.get(id)?.type;
      if (!isTransform(kind)) return { problem: wiringProblem };
      const name = toolNames[kind];
      const tool = getWorkflowTextTool(name);
      if (!tool) return { problem: 'This build does not include one of the workflow tools.' };
      const literal = kind === 'FilterLines' ? byId.get(id)!.data.filterLiteral
        : kind === 'Condition' ? byId.get(id)!.data.conditionLiteral : undefined;
      const repeatCount = kind === 'Loop' ? byId.get(id)!.data.repeatCount : undefined;
      const origin = inputs.reduce((mask, parent) => mask | (parent.output === 'first-line' ? 1
        : parent.output === 'rest' ? 2 : provenance.get(parent.nodeId) ?? 4), 0);
      provenance.set(id, origin);
      const prefix = !splitId || origin === 4 ? '' : origin === 1 ? 'First line · '
        : origin === 2 ? 'Rest · ' : 'Mixed inputs · ';
      steps.push({ id, parents: inputs, name, label: prefix + tool.label, ...(literal !== undefined ? { literal } : {}),
        ...(repeatCount !== undefined ? { repeatCount } : {}), ...(when !== undefined ? { when } : {}) });
      if (!next.length) leaves.push(id);
    }
    for (const child of next) {
      // Each descendant of the exclusive condition inherits exactly one guard.
      // Conditional plans prohibit joins, so no skipped value can feed a merge.
      const childGuard = conditionId === id
        ? conditionOutputs.get('match') === child ? 'match' : 'otherwise'
        : when;
      if (childGuard !== undefined) {
        if (guards.has(child) && guards.get(child) !== childGuard) return { problem: conditionWiringProblem };
        guards.set(child, childGuard);
      }
      const remaining = pending.get(child);
      if (!remaining || visited.has(child)) return { problem: wiringProblem };
      pending.set(child, remaining - 1);
      if (remaining === 1) ready.push(child);
    }
    ready.sort();
  }
  return visited.size === graph.nodes.length
    ? { root: start.id, steps, leaves, conditional: conditionId !== undefined, operationCount, hasRepeat: repeats.length > 0 }
    : { problem: wiringProblem };
}
/** Compile the named one-input/one-output local snapshot once before Run.
 * The visible diagram remains one composite node. Child operations pass
 * through the same ordinary validator and fresh consent path. */
function compileTextWorkflow(graph:WorkflowGraph):Plan {
  if(graph.nodes.some(n=>n.type!=='SubWorkflow'&&n.data&&Object.hasOwn(n.data,'subworkflow')))
    return {problem:'A named snapshot belongs only to a Sub-Workflow step.'};
  const subflows=graph.nodes.filter(n=>n.type==='SubWorkflow');
  if(!subflows.length)return compileOrdinaryTextWorkflow(graph);
  if(graph.nodes.some(n=>n.type==='SplitFirstLine'))return {problem:'Split first line must remain in a visible ordinary workflow without a named Sub-Workflow.'};
  if(graph.nodes.length>MAX_WORKFLOW_STEPS+1)return {problem:'Use at most '+MAX_WORKFLOW_STEPS+' steps after Text input.'};
  if(new Set(graph.nodes.map(n=>n.id)).size!==graph.nodes.length||
    graph.nodes.some(n=>typeof n.id!=='string'||!n.id||n.id.length>128))return {problem:wiringProblem};
  const usedNodes=new Set(graph.nodes.map(n=>n.id)),usedEdges=new Set(graph.edges.map(e=>e.id));
  let ordinal=0,edgeOrdinal=0;
  const nextNode=()=>{let id:string;do{id='subflow_expanded_'+(++ordinal);}while(usedNodes.has(id));usedNodes.add(id);return id;};
  const nextEdge=()=>{let id:string;do{id='subflow_edge_'+(++edgeOrdinal);}while(usedEdges.has(id));usedEdges.add(id);return id;};
  const nodes:WorkflowGraph['nodes']=[],internalEdges:WorkflowGraph['edges']=[];
  const entries=new Map<string,{first:string;last:string}>();
  const owners=new Map<string,string>();
  // Stable allocation independent of graph array order or canvas position.
  for(const node of [...graph.nodes].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)){
    if(node.type!=='SubWorkflow'){nodes.push(node);entries.set(node.id,{first:node.id,last:node.id});continue;}
    if(!node.data||typeof node.data!=='object'||Array.isArray(node.data)||Object.keys(node.data).some(key=>key!=='label'&&key!=='subworkflow'))
      return {problem:'Configure Sub-Workflow using only its named local text snapshot.'};
    const snapshot=readSubworkflow(node.data.subworkflow);
    if(!snapshot)return {problem:'Remove unsupported steps or configure each Sub-Workflow from a valid named text preset.'};
    let first='',previous='';
    for(const step of snapshot.steps){
      const id=nextNode();if(!first)first=id;
      nodes.push({id,type:step.kind,position:{...node.position},data:{label:step.kind,
        ...(step.kind==='FilterLines'?{filterLiteral:step.literal}:{}),
        ...(step.kind==='Loop'?{repeatCount:step.copies}:{})}});
      owners.set(id,snapshot.name);
      if(previous)internalEdges.push({id:nextEdge(),source:previous,target:id});
      previous=id;
    }
    entries.set(node.id,{first,last:previous});
  }
  for(const edge of graph.edges){
    if(!entries.has(edge.source)||!entries.has(edge.target)||edge.source===edge.target||
      (subflows.some(n=>n.id===edge.source)&&edge.sourceHandle!=null)||
      (subflows.some(n=>n.id===edge.target)&&edge.targetHandle!=null))return {problem:wiringProblem};
  }
  const edges=graph.edges.map(edge=>({...edge,source:entries.get(edge.source)!.last,target:entries.get(edge.target)!.first}));
  const compiled=compileOrdinaryTextWorkflow({nodes,edges:[...edges,...internalEdges]});
  if(!('root' in compiled))return compiled;
  return {...compiled,steps:compiled.steps.map(step=>owners.has(step.id)
    ?{...step,label:'Sub-Workflow '+JSON.stringify(owners.get(step.id))+' · '+step.label}:step),expanded:true};
}

/** For a sealed worker island only, present the actual pending approvals in
 * First / Second / Join order at its first ready branch. All other steps
 * retain their existing stable topological order. No side-effects are moved:
 * these isolated branches have only the join as a downstream consumer. */
function selectedStepOrder(steps:readonly Step[],islands:readonly TextDiamond[]):readonly Step[]{
  if(!islands.length)return steps;
  const byId=new Map(steps.map(step=>[step.id,step])),seen=new Set<string>(),out:Step[]=[];
  for(const step of steps){
    if(seen.has(step.id))continue;
    const pair=islands.find(p=>p.first===step.id||p.second===step.id);
    for(const id of pair?[pair.first,pair.second,pair.join]:[step.id]){
      const item=byId.get(id);
      if(item&&!seen.has(id)){seen.add(id);out.push(item);}
    }
  }
  return out;
}

/** Exact bounded list from the same compiler used by Run. Each actual
 * repeat append and both conditional alternatives are visible beforehand. */
export function previewTextWorkflow(graph:WorkflowGraph,text?:string,selected=false):readonly string[] {
  if(hasLineIteration(graph)){
    const iteration=compileLineIteration(graph),lines=planLineIterationInput(text);
    return 'config' in iteration&&lines?previewLineIteration(lines.length):[];
  }
  if(hasParallelPair(graph)){
    const parallel=compileParallelPair(graph);
    return 'pair' in parallel?previewParallelPair(parallel.pair):[];
  }
  const plan=compileTextWorkflow(graph);if(!('root' in plan))return [];
  const islands=selected?findTextDiamonds(graph):[];
  return selectedStepOrder(plan.steps,islands).flatMap(step=>{
    const pair=islands.find(p=>p.first===step.id||p.second===step.id||p.join===step.id);
    const workerPrefix=!pair?'':pair.join===step.id?'Ordered worker join · ':pair.first===step.id?'First worker (requires both reviews) · ':'Second worker (requires both reviews) · ';
    const prefix=workerPrefix+(step.when==='match'?'Match only · ':step.when==='otherwise'?'Otherwise only · ':'');
    if(step.repeatCount!==undefined)return Array.from({length:step.repeatCount-1},(_,i)=>prefix+step.label+': copy '+(i+2)+' of '+step.repeatCount);
    return [prefix+step.label+(step.literal!==undefined?' · literal '+JSON.stringify(step.literal):'')];
  });
}

export function validateTextWorkflow(graph: WorkflowGraph): string | null {
  return (hasLineIteration(graph)?compileLineIteration(graph):hasParallelPair(graph)?compileParallelPair(graph):compileTextWorkflow(graph)).problem ?? null;
}

type Value = { status: 'done'; words: number } | { status: 'text'; output: string };
type BranchOutput = { step: number; label: string } & Value;
type ConditionSummary = { selected: ConditionPath; skippedSteps: number };
type Completed = (Value | { status: 'branches'; outputs: readonly BranchOutput[] }) & { condition?: ConditionSummary };
export type TextWorkflowOutcome =
  | Completed
  | { status: 'failed'; message: string; stopUnconfirmed?:true }
  | { status: 'cancelled' };
export type StepProgress = { step: number; total: number; label: string; conditional?: boolean; expanded?: boolean };
type Outcome=TextWorkflowOutcome;
type OperationFailure = Extract<Outcome, { status: 'failed' | 'cancelled' }>;

const activeRuns = new Map<AbortSignal, AbortController>();

export function canStopTextWorkflow(signal?: AbortSignal): boolean {
  return Boolean(signal && !signal.aborted && activeRuns.has(signal));
}

export function stopTextWorkflow(signal?: AbortSignal): boolean {
  const active = signal && activeRuns.get(signal);
  if (!active) return false;
  active.abort();
  return true;
}

export function startTextWorkflow(
  graph: WorkflowGraph, text: string, onStep: (progress: StepProgress) => void = () => {},
  parallelOwner?:ParallelRunOwner,
  agentOwner?:Readonly<{signal:AbortSignal;current:()=>boolean;invoke:(name:string,input:unknown,position:number)=>Promise<ToolResult>;
    invokeDiamond?:(diamond:TextDiamond,input:string,positions:Readonly<{first:number;second:number;join:number}>)=>Promise<DiamondOutcome>}>,
) {
  const controller = new AbortController();
  if(agentOwner&&(hasLineIteration(graph)||hasParallelPair(graph)))return {stop:()=>controller.abort(),
    outcome:Promise.resolve<Outcome>({status:'failed',message:'The configured Parallel Form and For each line use their separate manual editor approvals. Choose an ordinary bounded text graph in chat.'})};
  if(hasLineIteration(graph)){
    const iteration=compileLineIteration(graph);
    if(!('config' in iteration)||!planLineIterationInput(text)||!parallelOwner){
      return {stop:()=>controller.abort(),outcome:Promise.resolve<Outcome>({status:'failed',
        message:iteration.problem||(!planLineIterationInput(text)?LINE_ITERATION_INPUT_PROBLEM:'Open the fixed line iteration in the manual workflow editor.')})};
    }
    const signal=controller.signal;
    activeRuns.set(signal,controller);
    const outcome=(async():Promise<Outcome>=>{
      let release:(()=>void)|undefined;
      let result:Outcome={status:'cancelled'};
      try{
        // Same structural owner contract as the terminal pair, but this
        // separate bounded renderer-local iteration never starts workers.
        release=parallelOwner.subscribeRetirement(()=>controller.abort());
        if(!parallelOwner.current())controller.abort();
        result=await executeLineIteration(iteration.config,text,signal,()=>parallelOwner.current(),onStep);
      }catch{
        controller.abort();
      }finally{
        try{release?.();}catch{controller.abort();result={status:'failed',message:'The local line iteration could not finish cleanly.'};}
        activeRuns.delete(signal);
      }
      let owned=false;
      try{owned=parallelOwner.current();}catch{/* Fail closed. */}
      return signal.aborted||!owned?{status:'cancelled'}:result;
    })();
    return {stop:()=>controller.abort(),outcome};
  }
  if(hasParallelPair(graph)){
    const parallel=compileParallelPair(graph);
    if(!('pair' in parallel)||!validParallelInput(text)||!parallelOwner){
      return {stop:()=>controller.abort(),outcome:Promise.resolve<Outcome>({status:'failed',
        message:parallel.problem||(!validParallelInput(text)?PARALLEL_INPUT_PROBLEM:'Open the configured pair in the manual workflow editor.')})};
    }
    const signal=controller.signal;
    activeRuns.set(signal,controller);
    const outcome=(async():Promise<Outcome>=>{
      let release:(()=>void)|undefined;
      let result:Outcome={status:'cancelled'};
      try{
        // Register exact view/lifetime retirement before asking for consent.
        release=parallelOwner.subscribeRetirement(()=>controller.abort());
        if(!parallelOwner.current())controller.abort();
        result=await executeParallelTextPair(parallel.pair,text,signal,()=>parallelOwner.current(),onStep);
      }catch{
        controller.abort();
      }finally{
        try{release?.();}catch{controller.abort();result={status:'failed',message:'The parallel run could not finish cleanly.'};}
        activeRuns.delete(signal);
      }
      let owned=false;
      try{owned=parallelOwner.current();}catch{/* Fail closed. */}
      return result.status==='text'&&(signal.aborted||!owned)?{status:'cancelled'}:result;
    })();
    return {stop:()=>controller.abort(),outcome};
  }
  // Work from the bounded, compiled copy. Edits or malformed imports can't
  // insert an unexpected operation once the user has started a run.
  const plan = compileTextWorkflow(graph);
  if (!('root' in plan) || typeof text !== 'string' || text.length > MAX_WORKFLOW_INPUT || !text.trim()) {
    return {
      stop: () => controller.abort(),
      outcome: Promise.resolve<Outcome>({
        status: 'failed',
        message: plan.problem || `Enter non-blank text of at most ${MAX_WORKFLOW_INPUT.toLocaleString()} characters.`,
      }),
    };
  }

  const signal=agentOwner?.signal??controller.signal;
  const cancelled=()=>controller.signal.aborted||signal.aborted||!!agentOwner&&!agentOwner.current();
  const { root, leaves, conditional, operationCount, hasRepeat, expanded } = plan;
  const islands=agentOwner?.invokeDiamond?findTextDiamonds(graph):[];
  const steps=selectedStepOrder(plan.steps,islands);
  const ordinal=new Map<string,number>();
  let offset=1;
  for(const step of steps){ordinal.set(step.id,offset);offset+=step.repeatCount===undefined?1:step.repeatCount-1;}

  if(!agentOwner)activeRuns.set(signal, controller);
  async function execute(): Promise<Outcome> {
    const values = new Map<string, Value>([[root, { status: 'text', output: text }]]);
    const splitValues = new Map<string, WorkflowSplitParts>();
    const resolveParent = (parent: ParentRef): Value | undefined => {
      if (parent.output === 'text') return values.get(parent.nodeId);
      const parts = splitValues.get(parent.nodeId);
      if (!parts) return undefined;
      if (parent.output === 'first-line') return { status: 'text', output: parts.firstLine };
      if (parent.output === 'rest') return { status: 'text', output: parts.rest };
      return undefined;
    };
    const outputs: BranchOutput[] = [];
    let leafValue: Value | undefined;
    let decision: boolean | undefined;
    let skippedSteps = 0;
    let operationOffset = 0;
    const unit = hasRepeat || expanded ? 'Operation' : 'Step';
    async function invoke(name: Step['name'], input: unknown, position: number, label: string): Promise<{ result: ToolResult } | { outcome: OperationFailure }> {
      if (cancelled()) return { outcome: { status: 'cancelled' } };
      onStep({ step: position, total: operationCount, label, ...(conditional ? { conditional: true } : {}),
        ...(hasRepeat || expanded ? { expanded: true } : {}) });
      if(cancelled())return {outcome:{status:'cancelled'}};
      const result = agentOwner?await agentOwner.invoke(name,input,position):await globalRegistry.execute(name, input, {
        sessionId: 'local-text-workflow',
        workingDirectory: '',
        onProgress: () => {},
        signal,
      }, 'interactive-text-workflow');
      if (cancelled()) return { outcome: { status: 'cancelled' } };
      if (result.errorCode === 'permission_denied') {
        return { outcome: { status: 'failed', message: position === 1 ? 'Permission denied. Nothing was run.'
          : `${unit} ${position} (${label}) was denied. The workflow stopped without a final result.` } };
      }
      if (!result.success) return { outcome: { status: 'failed', message: `${unit} ${position} (${label}) did not complete.` } };
      return { result };
    }
    try {
      const completedIslands=new Set<string>();
      for (const [index, step] of steps.entries()) {
        if (cancelled()) return { status: 'cancelled' };
        const operationStart = operationOffset + 1;
        operationOffset += step.repeatCount === undefined ? 1 : step.repeatCount - 1;
        if(completedIslands.has(step.id))continue;
        const island=islands.find(pair=>pair.first===step.id||pair.second===step.id);
        if(island && agentOwner?.invokeDiamond){
          const input=values.get(island.source);
          if(!input||input.status!=='text')return {status:'failed',message:'The worker branches have no approved text input.'};
          const positions={first:ordinal.get(island.first)!,second:ordinal.get(island.second)!,join:ordinal.get(island.join)!};
          const joined=await agentOwner.invokeDiamond(island,input.output,positions);
          if(joined.status==='failed'&&joined.stopUnconfirmed)return joined;
          if(cancelled())return {status:'cancelled'};
          if(joined.status!=='text')return joined;
          if(typeof joined.output!=='string'||joined.output.length>MAX_WORKFLOW_INPUT)return {status:'failed',message:'Invalid worker join.'};
          values.set(island.join,joined);
          for(const node of [island.first,island.second,island.join])completedIslands.add(node);
          if(leaves.includes(island.join)){leafValue=joined;outputs.push({step:positions.join,label:'Join text',...joined});}
          continue;
        }
        if (step.when !== undefined) {
          if (decision === undefined) return { status: 'failed', message: 'A branch condition has no approved decision.' };
          if ((decision ? 'match' : 'otherwise') !== step.when) {
            skippedSteps++;
            continue;
          }
        }
        const first = resolveParent(step.parents[0]);
        if (!first || first.status !== 'text') return { status: 'failed', message: 'A branch dependency is missing text.' };
        let value: Value;
        if (step.name === 'Workflow.appendRepeatCopy') {
          const totalCopies = step.repeatCount;
          if (step.parents.length !== 1 || !validWorkflowCopies(totalCopies)) {
            return { status: 'failed', message: 'The configured copy count is invalid.' };
          }
          const original = first.output;
          // Do not request even the first append if the full configured output
          // could exceed the workflow cap. No partial repeat is ever published.
          if (repeatedTextLength(original, totalCopies) > MAX_WORKFLOW_INPUT) {
            return { status: 'failed', message: 'Repeat text would exceed the workflow text limit.' };
          }
          let accumulated = original;
          for (let copy = MIN_WORKFLOW_COPIES; copy <= totalCopies; copy++) {
            const label = `${step.label}: copy ${copy} of ${totalCopies}`;
            const expected = accumulated + '\n' + original;
            const executed = await invoke(step.name, { original, accumulated, copy, totalCopies },
              operationStart + copy - MIN_WORKFLOW_COPIES, label);
            if ('outcome' in executed) return executed.outcome;
            if (executed.result.output !== expected) {
              return { status: 'failed', message: 'Repeat text returned an unexpected copy.' };
            }
            accumulated = expected;
          }
          value = { status: 'text', output: accumulated };
        } else {
          let input: { text: string } | { text: string; literal: string } | { first: string; second: string };
          if (step.name === 'Workflow.joinText') {
            const second = step.parents.length === 2 ? resolveParent(step.parents[1]) : undefined;
            if (step.parents.length !== 2 || !second || second.status !== 'text') {
              return { status: 'failed', message: 'Join text needs both approved text dependencies.' };
            }
            if (first.output.length + 1 + second.output.length > MAX_WORKFLOW_INPUT) {
              return { status: 'failed', message: 'Join text would exceed the workflow text limit.' };
            }
            input = { first: first.output, second: second.output };
          } else {
            if (step.parents.length !== 1) return { status: 'failed', message: 'A text step needs exactly one parent.' };
            if (step.name === 'Workflow.filterLines' || step.name === 'Workflow.containsLiteral') {
              if (!validWorkflowLiteral(step.literal)) return { status: 'failed', message: 'The configured literal is invalid.' };
              input = { text: first.output, literal: step.literal };
            } else input = { text: first.output };
          }
          const executed = await invoke(step.name, input, operationStart, step.label);
          if ('outcome' in executed) return executed.outcome;
          const { result } = executed;
          if (step.name === 'Workflow.splitFirstLine') {
            const parts = validateWorkflowSplitOutput(result.output, first.output);
            if (signal.aborted) return { status: 'cancelled' };
            if (!parts || leaves.includes(step.id)) return { status: 'failed', message: 'Split first line returned unexpected parts. The workflow stopped without a final result.' };
            splitValues.set(step.id, parts);
            continue; // Only exact named ports can receive either approved part.
          } else if (step.name === 'Workflow.containsLiteral') {
            if (!('literal' in input) || decision !== undefined || typeof result.output !== 'boolean' ||
                result.output !== input.text.includes(input.literal)) {
              return { status: 'failed', message: 'The condition returned an invalid decision.' };
            }
            decision = result.output;
            // Only the selected path receives the original text, never the Boolean.
            value = { status: 'text', output: first.output };
          } else if (step.name === 'Utility.wordCount') {
            if (typeof result.output !== 'number' || !Number.isSafeInteger(result.output) ||
                result.output < 0 || result.output > first.output.length) {
              return { status: 'failed', message: 'Word count returned an invalid result.' };
            }
            value = { status: 'done', words: result.output };
          } else {
            if (typeof result.output !== 'string' || result.output.length > MAX_WORKFLOW_INPUT) {
              return { status: 'failed', message: `${unit} ${operationStart} (${step.label}) returned invalid or oversized text.` };
            }
            if (step.name === 'Workflow.reviewText' && result.output !== first.output) {
              return { status:'failed', message:'Review text returned an unexpected change. The workflow stopped without a final result.' };
            }
            if ('first' in input && result.output !== input.first + '\n' + input.second) {
              return { status: 'failed', message: 'Join text returned an unexpected ordered result.' };
            }
            if ('literal' in input && result.output !== keepWorkflowMatchingLines(input.text, input.literal)) {
              return { status: 'failed', message: 'Keep matching lines returned an unexpected result.' };
            }
            value = { status: 'text', output: result.output };
          }
        }
        values.set(step.id, value);
        if (leaves.includes(step.id)) {
          leafValue = value;
          outputs.push({ step: index + 1, label: step.label, ...value });
        }
      }
      if (cancelled()) return { status: 'cancelled' };
      // A skipped branch may own the first graph leaf. Only executed leaf
      // values can become final results, never an unchosen branch's placeholder.
      if (!outputs.length || !leafValue || (conditional && decision === undefined)) {
        return { status: 'failed', message: 'The workflow produced no approved final result.' };
      }
      const completed: Completed = outputs.length === 1 ? leafValue : { status: 'branches', outputs };
      return conditional
        ? { ...completed, condition: { selected: decision ? 'match' : 'otherwise', skippedSteps } }
        : completed;
    } catch {
      return cancelled()
        ? { status: 'cancelled' }
        : { status: 'failed', message: 'The workflow could not be completed.' };
    } finally {
      if(!agentOwner)activeRuns.delete(signal);
    }
  }
  return { stop: () => controller.abort(), outcome: execute() };
}
