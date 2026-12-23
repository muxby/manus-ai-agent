import { describe, expect, it } from 'vitest';
import { createHistory, sampleGraph, serializeDraft, workflowReducer, type WorkflowGraph } from '../../src/components/workflows/workflowDraft';
import { MAX_TRANSFER_BYTES, readWorkflowTransfer, writeWorkflowTransfer } from '../../src/components/workflows/workflowTransfer';
import { validateTextWorkflow } from '../../src/components/workflows/textWorkflow';

const valid = () => JSON.parse(serializeDraft(sampleGraph));
const read = (value: unknown) => readWorkflowTransfer(JSON.stringify(value));
describe('bounded inert workflow transfer', () => {
  it('round-trips normalized diagram data and deliberately excludes unrelated fields', () => {
    const graph = structuredClone(sampleGraph) as WorkflowGraph & { runText: string; result: string };
    graph.runText = 'sensitive run input';
    graph.result = 'sensitive run output';
    Object.assign(graph.nodes[0], { selected: true, dragging: true, data: { label: 'Text input', apiKey: 'secret-canary' } });
    Object.assign(graph.edges[0], { sourceHandle: null, targetHandle: null, data: { secret: 'edge-canary' } });
    const result = writeWorkflowTransfer(graph);
    if (!('json' in result)) throw new Error(result.message);
    expect(result.json).not.toMatch(/sensitive run|canary|selected|dragging/);
    expect(readWorkflowTransfer(result.json)).toEqual({ ok: true, graph: validGraph() });
  });

  function validGraph() {
    const result = valid(); delete result.version; return result;
  }

  it('preserves named handles for saved diagrams without treating them as execution instructions', () => {
    const graph = valid(); graph.edges[0].targetHandle = 'first';
    const result = read(graph);
    if (!('graph' in result)) throw new Error(result.message);
    expect(result.graph.edges[0].targetHandle).toBe('first');
    expect(validateTextWorkflow(result.graph)).not.toBeNull();
    expect(writeWorkflowTransfer(result.graph).ok).toBe(true);
  });

  it('allows inert diagram-only drafts that remain blocked from execution', () => {
    const graph = valid();
    graph.nodes[1].type = 'Loop';
    const result = read(graph);
    if (!('graph' in result)) throw new Error(result.message);
    expect(validateTextWorkflow(result.graph)).toMatch(/Remove unsupported steps/);
    expect(read({ version: 1, nodes: [], edges: [] }).ok).toBe(true);
  });

  it('preserves distinct unicode labels and valid negative or fractional layout positions', () => {
    const graph = valid(); graph.nodes[0].data.label = 'نقشہ 😃';
    graph.nodes[0].position = { x: -42.5, y: 0.3 };
    expect(read(graph).ok).toBe(true);
  });

  it.each([
    '{bad JSON', 'null', '[1,2]', '{"version":2,"nodes":[],"edges":[]}', '{"version":1,"nodes":[],"edges":[],"schedule":"always"}',
    '{"version":1,"nodes":[],"edges":[],"__proto__":{"x":1}}',
    ' '.repeat(MAX_TRANSFER_BYTES + 1), 'é'.repeat(MAX_TRANSFER_BYTES / 2 + 1),
  ])('rejects invalid or oversized raw data', raw => {
    expect(readWorkflowTransfer(raw).ok).toBe(false);
  });

  const malformed: Array<[string, (g: any) => void]> = [
    ['duplicate node ID', g => { g.nodes.push(g.nodes[0]); }],
    ['duplicate edge ID', g => { g.edges.push(g.edges[0]); }],
    ['dangling endpoint', g => { g.edges[0].source = 'missing'; }],
    ['unsupported kind', g => { g.nodes[1].type = 'Shell'; }],
    ['node field', g => { g.nodes[0].onClick = 'execute'; }],
    ['node data field', g => { g.nodes[0].data.command = 'untrusted'; }],
    ['edge field', g => { g.edges[0].data = { run: true }; }],
    ['selector metacharacter in ID', g => { g.nodes[1].id = '\"]#x'; g.edges[0].target = g.nodes[1].id; }],
    ['invalid edge ID', g => { g.edges[0].id = 'x'.repeat(129); }],
    ['invalid port', g => { g.edges[0].targetHandle = '"];junk'; }],
    ['invalid coordinate', g => { g.nodes[0].position.x = 1.2e100; }],
    ['extra position field', g => { g.nodes[0].position.z = 0; }],
    ['oversized label', g => { g.nodes[0].data.label = 'x'.repeat(257); }],
    ['control char label', g => { g.nodes[0].data.label = '\u0000'; }],
    ['nonboolean animation', g => { g.edges[0].animated = 'false'; }],
    ['oversized node array', g => { g.nodes = Array.from({ length: 65 }, (_, i) => ({ ...g.nodes[0], id: String(i) })); }],
    ['oversized edge array', g => { g.edges = Array.from({ length: 129 }, (_, i) => ({ ...g.edges[0], id: String(i) })); }],
  ];
  it.each(malformed)('rejects %s', (_name, mutate) => {
    const graph = valid(); mutate(graph);
    expect(read(graph).ok).toBe(false);
  });

  it('does not prepare an unimportable export', () => {
    const graph = structuredClone(sampleGraph); graph.nodes[0].id = 'invalid"';
    expect(writeWorkflowTransfer(graph).ok).toBe(false);
  });

  it('replaces a diagram in a single history edit and supports undo/redo', () => {
    const original = createHistory(sampleGraph);
    const replacement = structuredClone(sampleGraph);
    replacement.nodes[0].data.label = 'Imported';
    replacement.nodes[1].type = 'CreateSlug';
    const state = workflowReducer(original, { type: 'replace', graph: replacement });
    expect(state.past).toHaveLength(1);
    expect(state.present.nodes[1].type).toBe('CreateSlug');
    replacement.nodes[1].type = 'Loop';
    expect(state.present.nodes[1].type).toBe('CreateSlug');
    const reverted = workflowReducer(state, { type: 'undo' });
    expect(serializeDraft(reverted.present)).toBe(serializeDraft(sampleGraph));
    const redone = workflowReducer(reverted, { type: 'redo' });
    expect(redone.present.nodes[1].type).toBe('CreateSlug');
    expect(workflowReducer(redone, { type: 'replace', graph: redone.present }).past).toHaveLength(1);
  });
});
