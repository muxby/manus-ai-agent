import { parseDraft, serializeDraft, type WorkflowGraph } from './workflowDraft';

export const MAX_TRANSFER_BYTES = 256 * 1024;
const MAX_NODES = 64;
const MAX_EDGES = 128;
const MAX_LABEL_LENGTH = 256;
const MAX_POSITION = 1_000_000;
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validHandle = (value: unknown) => value == null || validId(value);
const validCoordinate = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_POSITION;
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const only = (value: Record<string, unknown>, fields: readonly string[]) => Object.keys(value).every(key => fields.includes(key));
const schemaError = 'Invalid workflow diagram. Use version 1 JSON with supported node types, valid IDs, positions, and connections only.';
const sizeError = 'Workflow JSON must be at most 256 KiB.';
const shapeError = 'Workflow transfer supports up to 64 nodes and 128 connections, with labels of at most 256 characters.';

type ReadTransfer = { ok: true; graph: WorkflowGraph } | { ok: false; message: string };
type WriteTransfer = { ok: true; json: string } | { ok: false; message: string };

/**
 * Portable files are inert, bounded diagram data, not saved runs or tool
 * configurations. Restrict the external schema before handing it to the shared
 * draft parser. That parser checks node kinds, unique IDs and edge endpoints.
 * The runnable graph is validated separately on every manual Run Now.
 */
export function readWorkflowTransfer(raw: string): ReadTransfer {
  if (typeof raw !== 'string' || raw.length > MAX_TRANSFER_BYTES ||
      new TextEncoder().encode(raw).byteLength > MAX_TRANSFER_BYTES) return { ok: false, message: sizeError };
  let saved: unknown;
  try { saved = JSON.parse(raw); } catch { return { ok: false, message: schemaError }; }
  if (!record(saved) || !only(saved, ['version', 'nodes', 'edges']) || saved.version !== 1 ||
      !Array.isArray(saved.nodes) || !Array.isArray(saved.edges)) return { ok: false, message: schemaError };
  if (saved.nodes.length > MAX_NODES || saved.edges.length > MAX_EDGES) return { ok: false, message: shapeError };

  for (const node of saved.nodes) {
    if (!record(node) || !only(node, ['id', 'type', 'position', 'data']) || !validId(node.id) ||
        !record(node.position) || !only(node.position, ['x', 'y']) ||
        !validCoordinate(node.position.x) || !validCoordinate(node.position.y) ||
        !record(node.data) || !only(node.data, ['label']) || typeof node.data.label !== 'string' ||
        /[\u0000-\u001f\u007f]/.test(node.data.label)) return { ok: false, message: schemaError };
    if (node.data.label.length > MAX_LABEL_LENGTH) return { ok: false, message: shapeError };
  }
  for (const edge of saved.edges) {
    if (!record(edge) || !only(edge, ['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'animated']) ||
        !validId(edge.id) || !validId(edge.source) || !validId(edge.target) ||
        !validHandle(edge.sourceHandle) || !validHandle(edge.targetHandle) ||
        (Object.hasOwn(edge, 'animated') && typeof edge.animated !== 'boolean')) return { ok: false, message: schemaError };
  }

  const graph = parseDraft(raw);
  return graph ? { ok: true, graph } : { ok: false, message: schemaError };
}

/** Round-trip validation ensures every exported diagram is also importable. */
export function writeWorkflowTransfer(graph: WorkflowGraph): WriteTransfer {
  if (graph.nodes.length > MAX_NODES || graph.edges.length > MAX_EDGES) return { ok: false, message: shapeError };
  const json = JSON.stringify(JSON.parse(serializeDraft(graph)), null, 2);
  const result = readWorkflowTransfer(json);
  return 'message' in result ? { ok: false, message: result.message } : { ok: true, json };
}
