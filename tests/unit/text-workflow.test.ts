import { afterEach, describe, expect, it, vi } from 'vitest';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import { globalRegistry } from '../../src/tools/registry';
import { MAX_WORKFLOW_STEPS, MAX_WORKFLOW_INPUT, startTextWorkflow, validateTextWorkflow } from '../../src/components/workflows/textWorkflow';
import { type WorkflowGraph, type WorkflowNodeKind, parseDraft, sampleGraph, serializeDraft } from '../../src/components/workflows/workflowDraft';

function chain(...types: WorkflowNodeKind[]): WorkflowGraph {
  const nodes = (['UserMessage', ...types] as WorkflowNodeKind[]).map((type, index) => ({
    id: String(index), type, position: { x: 100, y: 80 * index }, data: { label: type },
  }));
  return { nodes, edges: nodes.slice(1).map((node, index) => ({
    id: `chain-${index}`, source: nodes[index].id, target: node.id,
  })) };
}


function forkedTextGraph(): WorkflowGraph {
  const graph = chain('NormalizeWhitespace', 'CreateSlug', 'ToolCall', 'ToolCall', 'NormalizeWhitespace');
  graph.edges = [['0','1'], ['1','2'], ['1','3'], ['2','4'], ['0','5']]
    .map(([source, target]) => ({ id: source + target, source, target }));
  return graph;
}

describe('manual local workflow preflight', () => {
  it('accepts the exact text-to-word-count graph', () => {
    expect(validateTextWorkflow(sampleGraph)).toBeNull();
  });

  it('rejects reversed, unconnected or cyclic graphs', () => {
    const back = { id: 'back', source: '2', target: '1' };
    for (const edges of [[], [back], [...sampleGraph.edges, back]]) {
      expect(validateTextWorkflow({ ...sampleGraph, edges })).toMatch(/one arrow/);
    }
  });

  it('rejects unsupported nodes, even when an otherwise valid chain is connected', () => {
    const extra = { ...sampleGraph.nodes[0], id: 'unrelated', type: 'SubWorkflow' } as const;
    expect(validateTextWorkflow({ ...sampleGraph, nodes: [...sampleGraph.nodes, extra] })).toMatch(/unsupported/);
  });

  it('allows the step cap and preserves new kinds in old version-1 diagram data', () => {
    const maxChain = chain(...Array(MAX_WORKFLOW_STEPS - 1).fill('NormalizeWhitespace'), 'ToolCall');
    expect(validateTextWorkflow(maxChain)).toBeNull();
    expect(parseDraft(serializeDraft(chain('NormalizeWhitespace', 'CreateSlug')))?.nodes.map(node => node.type))
      .toEqual(['UserMessage', 'NormalizeWhitespace', 'CreateSlug']);
    expect(validateTextWorkflow(chain(...Array(MAX_WORKFLOW_STEPS + 1).fill('NormalizeWhitespace'))))
      .toMatch(/at most 6/);
  });

  it('allows forks but rejects joins, unreachable cycles, missing endpoints, duplicates and non-leaf counts', () => {
    const valid = chain('NormalizeWhitespace', 'CreateSlug', 'NormalizeWhitespace');
    const edge = (source: string, target: string) => ({ id: source + target, source, target });
    for (const edges of [
      [edge('0','1'), edge('0','2'), edge('1','2')], // two parents and unreachable node
      [edge('0', '1'), edge('2', '3'), edge('3', '2')], // disconnected cycle
      [edge('0', '1'), edge('1', '2'), edge('2', 'not-a-step')], // dangling
    ]) expect(validateTextWorkflow({ ...valid, edges })).toMatch(/one parent/);

    expect(validateTextWorkflow(forkedTextGraph())).toBeNull();
    const bogusHandle = valid.edges.map(edge => ({ ...edge, targetHandle: 'nonexistent' }));
    expect(validateTextWorkflow({ ...valid, edges: bogusHandle })).toMatch(/one parent/);
    const duplicateEdges = valid.edges.map(edge => ({ ...edge, id: 'duplicate' }));
    expect(validateTextWorkflow({ ...valid, edges: duplicateEdges })).toMatch(/one parent/);
    const duplicate = [valid.nodes[0], valid.nodes[1], valid.nodes[1], valid.nodes[3]];
    expect(validateTextWorkflow({ ...valid, nodes: duplicate })).toMatch(/one parent/);
    expect(validateTextWorkflow(chain('NormalizeWhitespace', 'ToolCall', 'CreateSlug'))).toMatch(/last step/);
  });

  it('rejects empty and oversized text before executing anything', async () => {
    for (const text of ['', '  ', 'a'.repeat(MAX_WORKFLOW_INPUT + 1)]) {
      const outcome = await startTextWorkflow(sampleGraph, text).outcome;
      expect(outcome.status).toBe('failed');
    }
  });
});

describe('manual workflow and attachment permission boundaries', () => {
  const scope = 'interactive-text-workflow';
  const approvals = new Set<(request: PermissionRequest, respond: (response: PermissionResponse) => void) => void>();

  function onRequest(listener: (request: PermissionRequest, respond: (response: PermissionResponse) => void) => void) {
    approvals.add(listener);
    permissionManager.on('request', listener);
  }

  afterEach(() => {
    for (const listener of approvals) permissionManager.off('request', listener);
    approvals.clear();
    permissionManager.revokePermission('test-workflow-remembered-permission');
    permissionManager.revokePermission('test-workflow-remembered-system');
  });

  it('checks permission afresh even with a broad System or workflow grant and runs the real tool', async () => {
    for (const [id, category] of [['test-workflow-remembered-permission', 'workflow:word-count'], ['test-workflow-remembered-system', 'system:access']]) {
      permissionManager.addPermission({ id, tool_category: category, granted: true, granted_at: 0, scope: 'always' });
    }
    const listener = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      expect(request.category).toBe('workflow:word-count');
      expect(request.onceOnly).toBe(true);
      expect(request.actionDescription).not.toContain('synthetic');
      respond({ granted: true, scope: 'once' });
    });
    onRequest(listener);
    await expect(startTextWorkflow(sampleGraph, 'synthetic words\nkeep counting').outcome).resolves.toEqual({ status: 'done', words: 4 });
    expect(listener).toHaveBeenCalledOnce();
  });

  it('denial and cancellation stop without returning a word count', async () => {
    const deny = vi.fn((_request: PermissionRequest, respond: (response: PermissionResponse) => void) =>
      respond({ granted: false, scope: 'once' }));
    onRequest(deny);
    await expect(startTextWorkflow(sampleGraph, 'halt here').outcome).resolves.toMatchObject({ status: 'failed' });
    expect(deny).toHaveBeenCalledOnce();
    permissionManager.off('request', deny);

    const pending = vi.fn();
    onRequest(pending);
    const run = startTextWorkflow(sampleGraph, 'stop here');
    await vi.waitFor(() => expect(pending).toHaveBeenCalledOnce());
    run.stop();
    await expect(run.outcome).resolves.toEqual({ status: 'cancelled' });
  });

  it('runs actual approved text transforms in edge order, and a rerun asks again', async () => {
    const requests: string[] = [];
    onRequest((request, respond) => {
      requests.push(request.toolName);
      expect(request.onceOnly).toBe(true);
      expect(request.actionDescription).not.toContain('Bright Day');
      respond({ granted: true, scope: 'always' }); // Even this response cannot remember a grant.
    });
    const graph = chain('NormalizeWhitespace', 'CreateSlug');
    graph.nodes.reverse();
    graph.edges.reverse();
    for (let run = 0; run < 2; run++) {
      await expect(startTextWorkflow(graph, ' \n Bright Day    Ahead  \t ').outcome)
        .resolves.toEqual({ status: 'text', output: 'bright-day-ahead' });
    }
    expect(requests).toEqual(['Workflow.normalizeWhitespace', 'Utility.slugify', 'Workflow.normalizeWhitespace', 'Utility.slugify']);
    await expect(startTextWorkflow(chain('NormalizeWhitespace'), '  Bright  Day 	 Ahead ').outcome)
      .resolves.toEqual({ status: 'text', output: 'Bright Day Ahead' });
    await expect(startTextWorkflow(chain('CreateSlug', 'ToolCall'), '---').outcome)
      .resolves.toEqual({ status: 'done', words: 0 });
    expect(globalRegistry.getByName('Workflow.normalizeWhitespace')).toBeUndefined();
    const logs = (await auditService.getLogs()).filter(log => log.session_id === 'local-text-workflow');
    expect(logs.some(log => log.actor === 'manual-workflow' && log.tool_name === 'Workflow.normalizeWhitespace' && log.success)).toBe(true);
    expect(logs.every(log => log.actor === 'manual-workflow')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('Bright Day');
  });

  it('denial or stop midway leaves no final result and never asks for later steps', async () => {
    const graph = chain('NormalizeWhitespace', 'CreateSlug', 'ToolCall');
    const blocked = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) =>
      respond({ granted: request.toolName === 'Workflow.normalizeWhitespace', scope: 'once' }));
    onRequest(blocked);
    await expect(startTextWorkflow(graph, 'No partial output').outcome).resolves.toMatchObject({
      status: 'failed', message: expect.stringContaining('Step 2 (Create slug) was denied'),
    });
    expect(blocked.mock.calls.map(([request]) => request.toolName)).toEqual(['Workflow.normalizeWhitespace','Utility.slugify']);
    permissionManager.off('request', blocked);
    const pending = vi.fn((request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      if (request.toolName === 'Workflow.normalizeWhitespace') respond({ granted: true, scope: 'once' });
    });
    onRequest(pending);
    const run = startTextWorkflow(graph, 'Stop after approved cleanup');
    await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(2));
    run.stop();
    await expect(run.outcome).resolves.toEqual({ status: 'cancelled' });
    expect(pending.mock.calls.map(([request]) => request.toolName)).toEqual(['Workflow.normalizeWhitespace','Utility.slugify']);
  });

  it('forks inputs by parent, uses stable dependency order, and returns only fully approved leaves', async () => {
    const requests: string[] = [];
    onRequest((request, respond) => {
      expect(request.onceOnly).toBe(true);
      requests.push(request.toolName);
      respond({ granted: true, scope: 'once' });
    });
    const graph = forkedTextGraph();
    graph.nodes.reverse();
    graph.edges.reverse();
    const expected = { status: 'branches', outputs: [
      { step: 3, label: 'Word count', status: 'done', words: 3 },
      { step: 4, label: 'Word count', status: 'done', words: 1 },
      { step: 5, label: 'Normalize whitespace', status: 'text', output: 'Bright Day Ahead' },
    ] };
    const task = startTextWorkflow(graph, ' \n Bright Day    Ahead \t ', ({step}) => {
      if (step === 1) graph.edges = []; // The started plan owns an immutable snapshot.
    });
    await expect(task.outcome).resolves.toEqual(expected);
    await expect(startTextWorkflow(forkedTextGraph(), 'Bright Day Ahead').outcome).resolves.toEqual(expected);
    const order = ['Workflow.normalizeWhitespace', 'Utility.slugify', 'Utility.wordCount',
      'Utility.wordCount', 'Workflow.normalizeWhitespace'];
    expect(requests).toEqual([...order, ...order]);
  });

  it('discards every branch result if a later sibling is denied or stopped', async () => {
    const graph = forkedTextGraph();
    let seen = 0;
    const deny = vi.fn((_request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      respond({ granted: ++seen < 4, scope: 'once' }); // One leaf already computed in memory.
    });
    onRequest(deny);
    const outcome = await startTextWorkflow(graph, 'Bright Day Ahead').outcome;
    expect(outcome).toEqual({ status: 'failed', message: expect.stringContaining('Step 4 (Word count) was denied') });
    expect(deny).toHaveBeenCalledTimes(4);
    permissionManager.off('request', deny);
    seen = 0;
    const pending = vi.fn((_request: PermissionRequest, respond: (response: PermissionResponse) => void) => {
      if (++seen < 4) respond({ granted: true, scope: 'once' });
    });
    onRequest(pending);
    const run = startTextWorkflow(graph, 'Bright Day Ahead');
    await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(4));
    run.stop();
    await expect(run.outcome).resolves.toEqual({ status: 'cancelled' });
    expect(pending).toHaveBeenCalledTimes(4);
  });

  it('stops if a step reports oversized output before a later step can run', async () => {
    const execute = vi.spyOn(globalRegistry, 'execute').mockResolvedValueOnce({
      success: true, output: 'x'.repeat(MAX_WORKFLOW_INPUT + 1), duration_ms: 0,
    });
    try {
      await expect(startTextWorkflow(chain('NormalizeWhitespace', 'ToolCall'), 'Short text').outcome)
        .resolves.toMatchObject({ status: 'failed', message: expect.stringContaining('oversized') });
      expect(execute).toHaveBeenCalledOnce();
    } finally { execute.mockRestore(); }
  });

  it('never lets an attachment read or other tool enter via the workflow scope', async () => {
    const prompt = vi.fn();
    onRequest(prompt);
    for (const tool of ['Attachments.readText', 'Workspace.createText', 'Utility.prettyJson']) {
      const result = await globalRegistry.execute(tool, { name: 'private.txt', text: 'never run' }, {
        sessionId: 'scope-regression',
        workingDirectory: '',
        onProgress: () => {},
        signal: new AbortController().signal,
      }, scope);
      expect(result).toMatchObject({ success: false, output: null, error: 'Unsupported workflow tool.' });
    }
    expect(prompt).not.toHaveBeenCalled();
  });
});
