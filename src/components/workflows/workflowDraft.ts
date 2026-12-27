import { addEdge, applyEdgeChanges, applyNodeChanges } from '@xyflow/react';
import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';
import { validWorkflowLiteral } from '../../lib/workflowLiteral';
import { validWorkflowCopies } from '../../lib/workflowRepeat';
import { readSubworkflow, SUBWORKFLOW_FORMAT, type SubworkflowSnapshot } from './workflowSubworkflow';
import { readParallelPair, PARALLEL_PAIR_FORMAT, hasParallelPair, type ParallelPair } from './workflowParallelPair';
import { readLineIteration, LINE_ITERATION_FORMAT, hasLineIteration, FIXED_LINE_ITERATION, type LineIterationConfig } from './workflowLineIteration';

export const WORKFLOW_DRAFT_KEY = 'manus-workflow-draft';
export const MAX_DRAFT_BYTES = 256 * 1024;
export const MAX_DRAFT_NODES = 64;
export const MAX_DRAFT_EDGES = 128;
const MAX_LABEL_LENGTH = 256;
export const MAX_DRAFT_POSITION = 1_000_000;
const schemaError = 'Invalid workflow diagram. Use supported version 1, named Sub-Workflow version 2, configured Parallel pair version 3, or fixed line iteration version 4 JSON with supported node types, valid IDs, positions, and connections only.';
const sizeError = 'Workflow JSON must be at most 256 KiB.';
const incompatibleError = 'This saved workflow uses a different diagram version. Use a compatible app version; the stored diagram is unchanged.';
const shapeError = 'Workflow diagrams support up to 64 nodes and 128 connections, with labels of at most 256 characters.';
const kinds = ['UserMessage', 'ToolCall', 'NormalizeWhitespace', 'TrimNonblankLines', 'DeduplicateLines', 'ReviewText', 'SplitFirstLine', 'FilterLines', 'CreateSlug', 'JoinText', 'Condition', 'Loop', 'ForEachLine', 'Parallel', 'SubWorkflow'] as const;
export type WorkflowNodeKind = (typeof kinds)[number];
type WorkflowNodeData = { label: string; filterLiteral?: string; conditionLiteral?: string; repeatCount?: number; subworkflow?: SubworkflowSnapshot; parallelPair?: ParallelPair | null; lineIteration?: LineIterationConfig | null };
type WorkflowNode = Node<WorkflowNodeData, WorkflowNodeKind>;
export type WorkflowGraph = { nodes: WorkflowNode[]; edges: Edge[] };

export const isWorkflowNodeKind = (value: unknown): value is WorkflowNodeKind =>
  kinds.some(kind => kind === value);

function literalKey(kind: unknown): 'filterLiteral' | 'conditionLiteral' | undefined {
  return kind === 'FilterLines' ? 'filterLiteral' : kind === 'Condition' ? 'conditionLiteral' : undefined;
}

export function newWorkflowNodeData(kind: WorkflowNodeKind): WorkflowNodeData {
  if(kind==='ForEachLine')return {label:'For each nonblank line',lineIteration:FIXED_LINE_ITERATION};
  const key = literalKey(kind);
  return key ? { label: `New ${kind}`, [key]: '' } : { label: `New ${kind}` };
}

export const sampleGraph: WorkflowGraph = {
  nodes: [
    { id: '1', type: 'UserMessage', position: { x: 250, y: 50 }, data: { label: 'Text input' } },
    { id: '2', type: 'ToolCall', position: { x: 250, y: 150 }, data: { label: 'Word count' } },
  ],
  edges: [{ id: 'e1-2', source: '1', target: '2', animated: true }],
};

// Persist only the diagram, not React Flow's transient selection, drag and layout state.
function diagram({ nodes, edges }: WorkflowGraph): WorkflowGraph {
  return {
    nodes: nodes.map(({ id, type, position, data }) => {
      const key = literalKey(type);
      const lineField=Object.getOwnPropertyDescriptor(data,'lineIteration');
      const lineNode=type==='ForEachLine'||lineField!==undefined;
      const lineLabel=lineNode?Object.getOwnPropertyDescriptor(data,'label'):undefined;
      const pairField=Object.getOwnPropertyDescriptor(data,'parallelPair');
      const pairLabel=pairField?Object.getOwnPropertyDescriptor(data,'label'):undefined;
      return { id, type, position: { x: position.x, y: position.y },
        data: lineNode
          ? {label:typeof lineLabel?.value==='string'?lineLabel.value:'',lineIteration:type==='ForEachLine'
            &&Reflect.ownKeys(data).every(field=>field==='label'||field==='lineIteration')
            &&lineLabel?.enumerable&&Object.hasOwn(lineLabel,'value')&&typeof lineLabel.value==='string'
            &&lineField?.enumerable&&Object.hasOwn(lineField,'value')?readLineIteration(lineField.value):null}
          : pairField
          ? {label:typeof pairLabel?.value==='string'?pairLabel.value:'',parallelPair:type==='Parallel'
            &&Reflect.ownKeys(data).every(field=>field==='label'||field==='parallelPair')
            &&pairLabel?.enumerable&&Object.hasOwn(pairLabel,'value')&&typeof pairLabel.value==='string'
            &&pairField.enumerable&&Object.hasOwn(pairField,'value')?readParallelPair(pairField.value):null}
          : key ? { label: data.label, [key]: Object.hasOwn(data, key) ? data[key] : '' }
          : type === 'Loop' && Object.hasOwn(data, 'repeatCount') && data.repeatCount !== undefined
            ? { label: data.label, repeatCount: data.repeatCount }
            : type === 'SubWorkflow' && Object.hasOwn(data,'subworkflow')
              ? {label:data.label,subworkflow:readSubworkflow(data.subworkflow) ?? data.subworkflow}
              : { label: data.label } };
    }),
    edges: edges.map(({ id, source, target, sourceHandle, targetHandle, animated }) => ({
      id, source, target, sourceHandle: sourceHandle ?? null, targetHandle: targetHandle ?? null,
      animated: animated === true,
    })),
  };
}

export function serializeDraft(graph: WorkflowGraph) {
  const canonical=diagram(graph);
  const configured=canonical.nodes.some(n=>n.type==='SubWorkflow'&&Object.hasOwn(n.data,'subworkflow'));
  return JSON.stringify(hasLineIteration(canonical)?{version:4,format:LINE_ITERATION_FORMAT,...canonical}
    :hasParallelPair(canonical)?{version:3,format:PARALLEL_PAIR_FORMAT,...canonical}
    :configured?{version:2,format:SUBWORKFLOW_FORMAT,...canonical}:{version:1,...canonical});
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const only = (value: Record<string, unknown>, fields: readonly string[]) => Object.keys(value).every(key => fields.includes(key));
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validHandle = (value: unknown): value is string | null | undefined => value == null || validId(value);
const validCoordinate = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_DRAFT_POSITION;
export function validDraftPosition(value: unknown): value is { x: number; y: number } {
  return record(value) && only(value, ['x', 'y']) && validCoordinate(value.x) && validCoordinate(value.y);
}
type DraftError = { ok: false; message: string; conflict?: true; incompatibleVersion?: true };
export type DraftRead = { ok: true; graph: WorkflowGraph } | DraftError;
export type DraftWrite = { ok: true; json: string } | DraftError;
const failure = (message: string): DraftError => ({ ok: false, message });

/** Treat saved localStorage and external JSON equally as inert, untrusted data. */
export function decodeDraft(raw: string): DraftRead {
  if (typeof raw !== 'string' || raw.length > MAX_DRAFT_BYTES ||
      new TextEncoder().encode(raw).byteLength > MAX_DRAFT_BYTES) return failure(sizeError);
  let saved: unknown;
  try { saved = JSON.parse(raw); } catch { return failure(schemaError); }
  // Preserve a bounded, recognizable versioned payload from a different
  // app version without guessing its schema. It is not a corrupt v1 draft
  // that this older app is authorized to erase or replace.
  if (record(saved) && typeof saved.version === 'number' && Number.isSafeInteger(saved.version) &&
      saved.version >= 0 && saved.version !== 1 && !(saved.version===2&&saved.format===SUBWORKFLOW_FORMAT)
      && !(saved.version===3&&saved.format===PARALLEL_PAIR_FORMAT)&&!(saved.version===4&&saved.format===LINE_ITERATION_FORMAT)) {
    return { ok: false, message: 'Unsupported workflow diagram version. This app reads version 1, named Sub-Workflow version 2, configured Parallel pair version 3, and fixed line iteration version 4 only.', incompatibleVersion: true };
  }
  const subflowVersion=record(saved)&&saved.version===2&&saved.format===SUBWORKFLOW_FORMAT;
  const parallelVersion=record(saved)&&saved.version===3&&saved.format===PARALLEL_PAIR_FORMAT;
  const lineVersion=record(saved)&&saved.version===4&&saved.format===LINE_ITERATION_FORMAT;
  if (!record(saved) || !only(saved, subflowVersion||parallelVersion||lineVersion?['version','format','nodes','edges']:['version', 'nodes', 'edges']) || (saved.version !== 1&&!subflowVersion&&!parallelVersion&&!lineVersion) ||
      !Array.isArray(saved.nodes) || !Array.isArray(saved.edges)) return failure(schemaError);
  if (saved.nodes.length > MAX_DRAFT_NODES || saved.edges.length > MAX_DRAFT_EDGES) return failure(shapeError);

  const nodes: WorkflowNode[] = [];
  const edges: Edge[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  for (const n of saved.nodes as unknown[]) {
    if (!record(n) || !only(n, ['id', 'type', 'position', 'data']) ||
        !validId(n.id) || nodeIds.has(n.id) || !isWorkflowNodeKind(n.type) || (n.type==='ForEachLine'&&!lineVersion) ||
        !validDraftPosition(n.position) || !record(n.data) ||
        !only(n.data, literalKey(n.type) ? ['label', literalKey(n.type)!]
          : n.type === 'Loop' ? ['label', 'repeatCount'] : n.type==='SubWorkflow'&&subflowVersion?['label','subworkflow']
          : n.type==='Parallel'&&parallelVersion?['label','parallelPair']
          : n.type==='ForEachLine'&&lineVersion?['label','lineIteration']:['label']) ||
        typeof n.data.label !== 'string' || /[\u0000-\u001f\u007f]/.test(n.data.label)) return failure(schemaError);
    if (n.data.label.length > MAX_LABEL_LENGTH) return failure(shapeError);
    const key = literalKey(n.type);
    const literal = key && Object.hasOwn(n.data, key) ? n.data[key] : '';
    if (!validWorkflowLiteral(literal, true)) return failure(schemaError);
    const hasRepeat = n.type === 'Loop' && Object.hasOwn(n.data, 'repeatCount');
    const repeatCount = n.data.repeatCount;
    if (hasRepeat && !validWorkflowCopies(repeatCount)) return failure(schemaError);
    const hasSubflow=n.type==='SubWorkflow'&&Object.hasOwn(n.data,'subworkflow');
    const subflow=hasSubflow?readSubworkflow(n.data.subworkflow):null;
    if(hasSubflow&&!subflow)return failure(schemaError);
    const iteration=n.type==='ForEachLine'?readLineIteration(n.data.lineIteration):null;
    if(n.type==='ForEachLine'&&!iteration)return failure(schemaError);
    const hasPair=n.type==='Parallel'&&Object.hasOwn(n.data,'parallelPair');
    const pair=hasPair?readParallelPair(n.data.parallelPair):null;
    if(hasPair&&!pair)return failure(schemaError);
    nodeIds.add(n.id);
    nodes.push({ id: n.id, type: n.type, position: { x: n.position.x, y: n.position.y },
      data: key ? { label: n.data.label, [key]: literal }
        : hasRepeat && validWorkflowCopies(repeatCount) ? { label: n.data.label, repeatCount }
        : subflow?{label:n.data.label,subworkflow:subflow}:pair?{label:n.data.label,parallelPair:pair}
        :iteration?{label:n.data.label,lineIteration:iteration}:{ label: n.data.label } });
  }
  for (const e of saved.edges as unknown[]) {
    if (!record(e) || !only(e, ['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'animated']) ||
        !validId(e.id) || edgeIds.has(e.id) || !validId(e.source) || !validId(e.target) ||
        !nodeIds.has(e.source) || !nodeIds.has(e.target) ||
        !validHandle(e.sourceHandle) || !validHandle(e.targetHandle) ||
        (Object.hasOwn(e, 'animated') && typeof e.animated !== 'boolean')) return failure(schemaError);
    edgeIds.add(e.id);
    edges.push({ id: e.id, source: e.source, target: e.target,
      sourceHandle: e.sourceHandle ?? null, targetHandle: e.targetHandle ?? null, animated: e.animated === true });
  }
  if(subflowVersion&&!nodes.some(n=>n.type==='SubWorkflow'&&n.data.subworkflow))return failure(schemaError);
  if(parallelVersion&&nodes.filter(n=>n.type==='Parallel'&&n.data.parallelPair).length!==1)return failure(schemaError);
  if(lineVersion&&nodes.filter(n=>n.type==='ForEachLine'&&n.data.lineIteration).length!==1)return failure(schemaError);
  return { ok: true, graph: { nodes, edges } };
}

export function parseDraft(raw: string): WorkflowGraph | null {
  const result = decodeDraft(raw);
  return 'graph' in result ? result.graph : null;
}

/** Validate the same canonical fields before either persisting or exporting. */
export function prepareDraft(graph: WorkflowGraph, pretty = false): DraftWrite {
  if (graph.nodes.length > MAX_DRAFT_NODES || graph.edges.length > MAX_DRAFT_EDGES) return failure(shapeError);
  try {
    const compact = serializeDraft(graph);
    const json = pretty ? JSON.stringify(JSON.parse(compact), null, 2) : compact;
    const result = decodeDraft(json);
    return 'message' in result ? result : { ok: true, json };
  } catch { return failure(schemaError); }
}

/** Canonical observation of the bounded stored diagram, without retaining raw
 * unreadable data. Comparing values catches substantive changes, not merely
 * different JSON whitespace or omitted legacy optional fields.
 */
export type DraftObservation =
  | { kind: 'valid'; canonical: string }
  | { kind: 'empty' | 'unreadable' | 'unavailable' | 'incompatible' };

export function sameDraftObservation(a: DraftObservation, b: DraftObservation): boolean {
  if (a.kind === 'valid') return b.kind === 'valid' && a.canonical === b.canonical;
  return a.kind === b.kind;
}

export type LoadedWorkflowDraft = {
  graph: WorkflowGraph;
  saved: string | null;
  error: string;
  rejected: boolean;
  observation: DraftObservation;
};

export function loadStoredDraft(storage: Pick<Storage, 'getItem'>): LoadedWorkflowDraft {
  try {
    const raw = storage.getItem(WORKFLOW_DRAFT_KEY);
    if (raw === null) return { graph: sampleGraph, saved: null, error: '', rejected: false, observation: { kind: 'empty' } };
    const decoded = decodeDraft(raw);
    if ('graph' in decoded) {
      const saved = serializeDraft(decoded.graph);
      return { graph: decoded.graph, saved, error: '', rejected: false, observation: { kind: 'valid', canonical: saved } };
    }
    if (decoded.incompatibleVersion) {
      return { graph: sampleGraph, saved: null, error: incompatibleError,
        rejected: false, observation: { kind: 'incompatible' } };
    }
    // Never put raw contents into a UI error or rewrite storage on restore.
    return { graph: sampleGraph, saved: null, error: 'Could not read the saved draft. Showing the sample diagram.',
      rejected: true, observation: { kind: 'unreadable' } };
  } catch {
    return { graph: sampleGraph, saved: null, error: 'Local storage is unavailable. Showing the sample diagram.',
      rejected: false, observation: { kind: 'unavailable' } };
  }
}

const replacementError = 'The saved draft has changed on this device. Review or reload it; nothing was changed.';
const conflict = (): DraftError => ({ ok: false, message: replacementError, conflict: true });

export function saveStoredDraft(storage: Pick<Storage, 'getItem' | 'setItem'>, graph: WorkflowGraph, observed: DraftObservation): DraftWrite {
  const prepared = prepareDraft(graph);
  if ('message' in prepared) return prepared;
  try {
    // Recheck immediately before the synchronous write, even if no storage
    // event was received. localStorage has no cross-window atomic CAS;
    // this is conservative optimistic protection for observed changes.
    const current = loadStoredDraft(storage).observation;
    if (current.kind === 'unavailable') return failure('Could not save on this device. Your diagram is still open.');
    if (current.kind === 'incompatible') return { ok: false, message: incompatibleError, conflict: true, incompatibleVersion: true };
    // Recovery from a different version requires an explicit reload of a
    // now-compatible or empty slot. Saving stale fallback edits cannot do it.
    if (observed.kind === 'incompatible') return conflict();
    const safeReplacement = observed.kind === 'unreadable'
      ? current.kind === 'unreadable' || current.kind === 'empty'
      : observed.kind === 'unavailable' ? current.kind === 'empty'
      : sameDraftObservation(observed, current);
    if (!safeReplacement) return conflict();
    storage.setItem(WORKFLOW_DRAFT_KEY, prepared.json);
    return prepared;
  } catch { return failure('Could not save on this device. Your diagram is still open.'); }
}

/** Only remove an unreadable stored value; never clear a valid or incompatible version. */
export function clearUnreadableDraft(storage: Pick<Storage, 'getItem' | 'removeItem'>): { ok: true } | DraftError {
  try {
    const current = storage.getItem(WORKFLOW_DRAFT_KEY);
    if (current !== null) {
      const decoded = decodeDraft(current);
      if ('graph' in decoded) return conflict();
      if (decoded.incompatibleVersion) return { ok: false, message: incompatibleError, conflict: true, incompatibleVersion: true };
      storage.removeItem(WORKFLOW_DRAFT_KEY);
    }
    return { ok: true };
  } catch { return failure('Could not clear the saved draft. Your open diagram is unchanged.'); }
}

/** Find a bounded deterministic slot for keyboard/button insertion.
 * Pointer drops keep their exact canvas positions. The grid merely avoids
 * placing another ordinary node directly on existing nodes.
 */
export function nextWorkflowNodePosition(graph: WorkflowGraph): { x: number; y: number } | null {
  if (graph.nodes.length >= MAX_DRAFT_NODES || graph.nodes.some(node => !validDraftPosition(node.position))) return null;
  const anchor = graph.nodes[0]?.position ?? { x: 100, y: 50 };
  if (!validDraftPosition(anchor)) return null;
  const size = 17, stepX = 260, stepY = 140, margin = 300;
  const clamp = (value: number, step: number) => Math.max(-MAX_DRAFT_POSITION + margin,
    Math.min(MAX_DRAFT_POSITION - margin - step * (size - 1), value));
  const startX = clamp(anchor.x, stepX), startY = clamp(anchor.y, stepY);
  // At most 64 ordinary nodes can block at most four slots each.
  // Vertical slots are tried first so a simple chain grows downward.
  for (let col = 0; col < size; col++) {
    for (let row = 0; row < size; row++) {
      const position = { x: startX + col * stepX, y: startY + row * stepY };
      if (!graph.nodes.some(node => Math.abs(node.position.x - position.x) < 220 &&
          Math.abs(node.position.y - position.y) < 110)) return position;
    }
  }
  return null;
}

type ManualConnection = { connection: Connection; message?: never } | { message: string; connection?: never };

/** The form edits the same bounded diagram as pointer connections.
 * It never authorizes or starts a workflow. Reject impossible handle pairs,
 * occupied inputs, duplicated parents and cycles up front.
 */
export function prepareManualConnection(graph: WorkflowGraph, source: string, target: string, port: string | null, sourcePort: string | null = null): ManualConnection {
  if (graph.edges.length >= MAX_DRAFT_EDGES || graph.nodes.length > MAX_DRAFT_NODES) return { message: 'Diagram limit: remove a step or connection before adding another.' };
  if (!validId(source) || !validId(target)) return { message: 'Choose an existing source and destination step.' };
  const from = graph.nodes.find(node => node.id === source);
  const to = graph.nodes.find(node => node.id === target);
  if (!from || !to) return { message: 'Choose an existing source and destination step.' };
  if (source === target) return { message: 'A step cannot connect to itself.' };
  if (from.type === 'ToolCall' || to.type === 'UserMessage') return { message: 'Choose a source with an output and a destination with an input.' };
  if (from.type==='Parallel'&&Object.hasOwn(from.data,'parallelPair'))return {message:'The configured parallel text pair is a terminal step.'};
  if (from.type==='ForEachLine')return {message:'For each nonblank line is a terminal step.'};
  if (from.type === 'Condition') {
    if (sourcePort !== 'match' && sourcePort !== 'otherwise') return { message: 'Choose the Match or Otherwise condition output.' };
    if (graph.edges.some(edge => edge.source === source && edge.sourceHandle === sourcePort)) {
      return { message: 'That condition output already has a connection. Remove it before adding another.' };
    }
  } else if (from.type === 'SplitFirstLine') {
    if (sourcePort !== 'first-line' && sourcePort !== 'rest') return { message: 'Choose the First line or Rest split output.' };
    if (graph.edges.some(edge => edge.source === source && (edge.sourceHandle === sourcePort || edge.target === target))) {
      return { message: 'Each split output needs its own distinct step. Remove the existing connection first.' };
    }
  } else if (sourcePort !== null) return { message: 'Only If text contains and Split first line have named outputs.' };
  if (to.type === 'JoinText') {
    if (port !== 'first' && port !== 'second') return { message: 'Choose the First or Second Join text input.' };
  } else if (port !== null) return { message: 'Only Join text has named inputs.' };

  const incoming = graph.edges.filter(edge => edge.target === target);
  if (incoming.some(edge => edge.source === source)) return { message: 'This source is already connected to that step.' };
  if (incoming.some(edge => (edge.targetHandle ?? null) === port) || (to.type !== 'JoinText' && incoming.length)) {
    return { message: 'That input already has a connection. Remove it before adding another.' };
  }
  const visited = new Set<string>();
  const pending = [target];
  while (pending.length) {
    const id = pending.pop()!;
    if (id === source) return { message: 'That connection would create a cycle.' };
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of graph.edges) if (edge.source === id && !visited.has(edge.target)) pending.push(edge.target);
  }
  return { connection: { source, target, sourceHandle: sourcePort, targetHandle: port } };
}

export type ManualRemovalItem = Readonly<{ kind: 'node' | 'edge'; id: string }>;
type DeleteEdit = { type: 'delete'; nodeIds: string[]; edgeIds: string[] };
type ManualRemoval = { action: DeleteEdit; incidentEdges: number; message?: never }
  | { message: string; action?: never; incidentEdges?: never };

/** Explicit keyboard/button removal uses the same atomic, undoable delete
 * action as the canvas. IDs in node and connection namespaces may coincide;
 * require an exact typed choice, never a stale or ambiguous selection.
 */
export function prepareManualRemoval(graph: WorkflowGraph, item: ManualRemovalItem): ManualRemoval {
  if (!validId(item.id)) return { message: 'Choose an existing step or connection.' };
  if (item.kind === 'node' && graph.nodes.filter(node => node.id === item.id).length === 1) {
    return {
      action: { type: 'delete', nodeIds: [item.id], edgeIds: [] },
      incidentEdges: graph.edges.filter(edge => edge.source === item.id || edge.target === item.id).length,
    };
  }
  if (item.kind === 'edge' && graph.edges.filter(edge => edge.id === item.id).length === 1) {
    return { action: { type: 'delete', nodeIds: [], edgeIds: [item.id] }, incidentEdges: 1 };
  }
  return { message: 'Choose an existing step or connection.' };
}

export type WorkflowHistory = {
  present: WorkflowGraph;
  past: WorkflowGraph[];
  future: WorkflowGraph[];
  dragging: boolean;
};

type Edit =
  | { type: 'nodes'; changes: NodeChange<WorkflowNode>[] }
  | { type: 'edges'; changes: EdgeChange<Edge>[] }
  | { type: 'connect'; connection: Connection }
  | { type: 'add'; node: WorkflowNode }
  | { type: 'replace'; graph: WorkflowGraph }
  | { type: 'reset'; graph: WorkflowGraph }
  | { type: 'filter-literal'; nodeId: string; literal: string }
  | { type: 'condition-literal'; nodeId: string; literal: string }
  | { type: 'repeat-count'; nodeId: string; count: number | undefined }
  | { type: 'parallel-pair'; nodeId:string; pair:ParallelPair|undefined }
  | DeleteEdit
  | { type: 'undo' }
  | { type: 'redo' };

export function createHistory(graph: WorkflowGraph): WorkflowHistory {
  return { present: diagram(graph), past: [], future: [], dragging: false };
}

function edit(state: WorkflowHistory, present: WorkflowGraph, positionChange = false, dragging = false): WorkflowHistory {
  if (present.nodes.length > MAX_DRAFT_NODES || present.edges.length > MAX_DRAFT_EDGES) return state;
  if (serializeDraft(present) === serializeDraft(state.present)) {
    // A pointer-down may set dragging without actually moving the node. Do not
    // treat that as having recorded a history entry yet.
    return { ...state, present, dragging: dragging && state.dragging };
  }
  // Keep each pointer drag as a single history entry rather than one entry per pixel.
  const past = positionChange && state.dragging
    ? state.past
    : [...state.past, diagram(state.present)].slice(-50);
  return { present, past, future: [], dragging };
}

export function workflowReducer(state: WorkflowHistory, action: Edit): WorkflowHistory {
  const { present } = state;
  switch (action.type) {
    case 'add': return edit(state, { ...present, nodes: [...present.nodes, action.node] });
    case 'replace': return edit(state, diagram(action.graph));
    case 'reset': return createHistory(action.graph);
    case 'parallel-pair': {
      const configured=action.pair===undefined?undefined:readParallelPair(action.pair);
      if(action.pair!==undefined&&!configured)return state;
      if(present.nodes.filter(node=>node.id===action.nodeId&&node.type==='Parallel').length!==1)return state;
      return edit(state,{...present,nodes:present.nodes.map(node=>{
        if(node.id!==action.nodeId||node.type!=='Parallel')return node;
        const {parallelPair:_previous,...rest}=node.data;
        return {...node,data:configured?{...rest,parallelPair:configured}:rest};
      })});
    }
    case 'repeat-count': {
      if (action.count !== undefined && !validWorkflowCopies(action.count)) return state;
      if (!present.nodes.some(node => node.id === action.nodeId && node.type === 'Loop')) return state;
      return edit(state, { ...present, nodes: present.nodes.map(node => {
        if (node.id !== action.nodeId || node.type !== 'Loop') return node;
        const { repeatCount: _previous, ...rest } = node.data;
        return { ...node, data: action.count === undefined ? rest : { ...rest, repeatCount: action.count } };
      }) });
    }
    case 'filter-literal':
    case 'condition-literal': {
      if (!validWorkflowLiteral(action.literal, true)) return state;
      const kind = action.type === 'filter-literal' ? 'FilterLines' : 'Condition';
      const key = literalKey(kind)!;
      if (!present.nodes.some(node => node.id === action.nodeId && node.type === kind)) return state;
      return edit(state, { ...present, nodes: present.nodes.map(node => node.id === action.nodeId && node.type === kind
        ? { ...node, data: { ...node.data, [key]: action.literal } } : node) });
    }
    case 'connect': {
      // React Flow's default ID concatenates the source, target and handle
      // IDs. Two legal imported IDs can exceed the persisted ID limit.
      if (present.edges.length >= MAX_DRAFT_EDGES) return state;
      const used = new Set(present.edges.map(edge => edge.id));
      let index = 1;
      while (used.has('edge_' + index)) index++;
      return edit(state, { ...present, edges: addEdge({ ...action.connection, id: 'edge_' + index }, present.edges) });
    }
    // React Flow emits removal changes for edges and nodes separately. onDelete sends
    // one edit below so Undo always restores an entire deletion and its connections.
    case 'nodes': {
      const changes = action.changes.filter(change => change.type !== 'remove');
      if (!changes.length) return state;
      const nodes = applyNodeChanges(changes, present.nodes);
      const positionChanges = changes.filter(change => change.type === 'position');
      if (changes.every(change => change.type === 'select' || change.type === 'dimensions')) {
        return { ...state, present: { ...present, nodes } };
      }
      const dragging = positionChanges.some(change => change.dragging === true);
      return edit(state, { ...present, nodes }, positionChanges.length > 0, dragging);
    }
    case 'edges': {
      const changes = action.changes.filter(change => change.type !== 'remove');
      if (!changes.length) return state;
      const edges = applyEdgeChanges(changes, present.edges);
      return changes.every(change => change.type === 'select')
        ? { ...state, present: { ...present, edges } }
        : edit(state, { ...present, edges });
    }
    case 'delete': {
      const nodes = new Set(action.nodeIds);
      const edges = new Set(action.edgeIds);
      return edit(state, {
        nodes: present.nodes.filter(node => !nodes.has(node.id)),
        edges: present.edges.filter(edge => !edges.has(edge.id) && !nodes.has(edge.source) && !nodes.has(edge.target)),
      });
    }
    case 'undo': {
      const previous = state.past.at(-1);
      return previous ? { present: previous, past: state.past.slice(0, -1),
        future: [diagram(present), ...state.future], dragging: false } : state;
    }
    case 'redo': {
      const [next, ...future] = state.future;
      return next ? { present: next, past: [...state.past, diagram(present)],
        future, dragging: false } : state;
    }
  }
}
