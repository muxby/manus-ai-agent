import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Tool, ToolContext } from '../../src/tools/types';

const { writeLog, getAllBuiltins } = vi.hoisted(() => ({ writeLog: vi.fn(), getAllBuiltins: vi.fn<() => Tool[]>(() => []) }));
vi.mock('../../src/agent-core/security/audit', () => ({ auditService: { writeLog } }));
vi.mock('../../src/tools/ToolDiscoveryService', () => ({
  toolDiscovery: { registerBuiltin: vi.fn(), scanForTools: vi.fn(), getAllBuiltins },
}));

import { ToolRegistry } from '../../src/tools/registry';

afterEach(() => vi.clearAllMocks());

const context: ToolContext = {
  sessionId: 'audit-test',
  workingDirectory: '',
  onProgress: () => {},
  signal: new AbortController().signal,
};

function setup(allow: boolean) {
  const registry = new ToolRegistry();
  const tool: Tool = {
    name: 'audit_fixture',
    description: 'In-memory fixture',
    category: 'Knowledge',
    schema: {},
    requiresConfirmation: true,
    isDestructive: false,
    execute: vi.fn(),
  };
  registry.register(tool);
  vi.spyOn(registry, 'checkPermissionsSafe').mockResolvedValue(allow);
  return { registry, tool, execute: vi.mocked(tool.execute) };
}

describe('tool audit data minimization', () => {
  it('does not record inputs for a denied call', async () => {
    const { registry, tool, execute } = setup(false);
    const result = await registry.execute(tool.name, { text: 'private-input-example' }, context);
    expect(result).toMatchObject({success: false, errorCode: 'permission_denied'});
    expect(execute).not.toHaveBeenCalled();
    expect(writeLog).toHaveBeenCalledTimes(2);
    expect(writeLog).toHaveBeenLastCalledWith(expect.objectContaining({
      tool_name: tool.name,
      success: false,
      details: { reason: 'permission_not_granted' },
    }));
    expect(JSON.stringify(writeLog.mock.calls)).not.toContain('private-input-example');
  });

  it.each(['returned result', 'thrown error'])('keeps payloads out of audit for a %s', async (mode) => {
    const { registry, tool, execute } = setup(true);
    if (mode === 'returned result') {
      execute.mockResolvedValue({ success: true, output: 'private-output-example', duration_ms: 0 });
    } else {
      execute.mockRejectedValue(new Error('private-error-example'));
    }
    const result = await registry.execute(tool.name, { text: 'private-input-example' }, context);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(mode === 'returned result');
    expect(writeLog).toHaveBeenCalledTimes(2);
    expect(writeLog).toHaveBeenLastCalledWith(expect.objectContaining({
      event_type: 'tool_execution_end',
      success: result.success,
      details: { duration_ms: expect.any(Number) },
    }));
    expect(JSON.stringify(writeLog.mock.calls)).not.toContain('private-');
  });
});

describe('tool cancellation', () => {
  it('blocks an already cancelled request before asking for consent', async () => {
    const { registry, tool, execute } = setup(true);
    const controller = new AbortController();
    controller.abort();
    const result = await registry.execute(tool.name, {}, { ...context, signal: controller.signal });
    expect(result.success).toBe(false);
    expect(registry.checkPermissionsSafe).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('does not invoke a tool if the run is cancelled while awaiting consent', async () => {
    const { registry, tool, execute } = setup(true);
    const controller = new AbortController();
    vi.mocked(registry.checkPermissionsSafe).mockImplementationOnce(async (_tool, _input, signal) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
      return true;
    });

    const result = await registry.execute(tool.name, {}, { ...context, signal: controller.signal });
    expect(result).toMatchObject({ success: false, error: 'Tool execution cancelled.' });
    expect(result.errorCode).toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
    expect(writeLog).toHaveBeenLastCalledWith(expect.objectContaining({ details: { reason: 'cancelled' } }));
  });
});

it('advertises a tool only once and preserves the instance it will execute', () => {
  const { registry, tool } = setup(true);
  const duplicate = { ...tool, description: 'Duplicate catalog entry' };
  vi.mocked(getAllBuiltins).mockReturnValueOnce([duplicate]);
  const matching = registry.getAll().filter(entry => entry.name === tool.name);
  expect(matching).toEqual([tool]);
  expect(registry.getByName(tool.name)).toBe(tool);
});
