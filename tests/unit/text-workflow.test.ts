import { afterEach, describe, expect, it, vi } from 'vitest';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { globalRegistry } from '../../src/tools/registry';
import { MAX_WORKFLOW_INPUT, startTextWorkflow, validateTextWorkflow } from '../../src/components/workflows/textWorkflow';
import { sampleGraph } from '../../src/components/workflows/workflowDraft';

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

  it('rejects empty and oversized text before executing anything', async () => {
    for (const text of ['', '  ', 'a'.repeat(MAX_WORKFLOW_INPUT + 1)]) {
      const outcome = await startTextWorkflow(sampleGraph, text).outcome;
      expect(outcome.status).toBe('failed');
    }
  });
});

describe('manual workflow and attachment permission boundaries', () => {
  const scope = 'interactive-word-count-workflow';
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

  it('never lets an attachment read or other tool enter via the workflow scope', async () => {
    const prompt = vi.fn();
    onRequest(prompt);
    for (const tool of ['Attachments.readText', 'Utility.slugify']) {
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
