import { addEdge, applyEdgeChanges, applyNodeChanges } from '@xyflow/react';
import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';

export const WORKFLOW_DRAFT_KEY = 'manus-workflow-draft';
const kinds = ['UserMessage', 'ToolCall', 'NormalizeWhitespace', 'CreateSlug', 'JoinText', 'Condition', 'Loop', 'Parallel', 'SubWorkflow'] as const;
export type WorkflowNodeKind = (typeof kinds)[number];
type WorkflowNode = Node<{ label: string }, WorkflowNodeKind>;
export type WorkflowGraph = { nodes: WorkflowNode[]; edges: Edge[] };

export const isWorkflowNodeKind = (value: unknown): value is WorkflowNodeKind =>
  kinds.some(kind => kind === value);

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
    nodes: nodes.map(({ id, type, position, data }) => ({
      id, type, position: { x: position.x, y: position.y }, data: { label: data.label },
    })),
    edges: edges.map(({ id, source, target, sourceHandle, targetHandle, animated }) => ({
      id, source, target, sourceHandle: sourceHandle ?? null, targetHandle: targetHandle ?? null,
      animated: animated === true,
    })),
  };
}

export function serializeDraft(graph: WorkflowGraph) {
  return JSON.stringify({ version: 1, ...diagram(graph) });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function handle(value: unknown): value is string | null | undefined {
  return value == null || typeof value === 'string';
}

export function parseDraft(raw: string): WorkflowGraph | null {
  let saved: unknown;
  try { saved = JSON.parse(raw); } catch { return null; }
  if (!record(saved) || saved.version !== 1 || !Array.isArray(saved.nodes) || !Array.isArray(saved.edges)) {
    return null;
  }
  const nodes: WorkflowNode[] = [];
  const edges: Edge[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  for (const n of saved.nodes as unknown[]) {
    if (!record(n) || !id(n.id) || nodeIds.has(n.id) || !isWorkflowNodeKind(n.type) ||
        !record(n.position) || typeof n.position.x !== 'number' || !Number.isFinite(n.position.x) ||
        typeof n.position.y !== 'number' || !Number.isFinite(n.position.y) ||
        !record(n.data) || typeof n.data.label !== 'string') return null;
    nodeIds.add(n.id);
    nodes.push({ id: n.id, type: n.type, position: { x: n.position.x, y: n.position.y }, data: { label: n.data.label } });
  }
  for (const e of saved.edges as unknown[]) {
    if (!record(e) || !id(e.id) || edgeIds.has(e.id) || !id(e.source) || !id(e.target) ||
        !nodeIds.has(e.source) || !nodeIds.has(e.target) ||
        !handle(e.sourceHandle) || !handle(e.targetHandle)) return null;
    edgeIds.add(e.id);
    edges.push({ id: e.id, source: e.source, target: e.target,
      sourceHandle: e.sourceHandle ?? null, targetHandle: e.targetHandle ?? null, animated: e.animated === true });
  }
  return { nodes, edges };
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
  | { type: 'delete'; nodeIds: string[]; edgeIds: string[] }
  | { type: 'undo' }
  | { type: 'redo' };

export function createHistory(graph: WorkflowGraph): WorkflowHistory {
  return { present: diagram(graph), past: [], future: [], dragging: false };
}

function edit(state: WorkflowHistory, present: WorkflowGraph, positionChange = false, dragging = false): WorkflowHistory {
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
    case 'connect': return edit(state, { ...present, edges: addEdge(action.connection, present.edges) });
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
