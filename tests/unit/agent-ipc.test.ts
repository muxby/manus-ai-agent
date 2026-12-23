import { afterEach, expect, it, vi } from 'vitest';
import type { AgentEvent } from '../../src/agent-core/types';
import type { ScopedAgentEvent } from '../../src/agent-core/runScope';
const { invoke } = vi.hoisted(() => ({invoke: vi.fn().mockResolvedValue(undefined)}));
vi.mock('../../src/lib/ipc', () => ({invoke}));
vi.mock('../../src/ipclib/BackendAdapter', () => ({backendAdapter: {}}));
vi.mock('../../src/secrets/SecretManager', () => ({secretManager: {}}));
import { agentIPC, listen } from '../../src/lib/tauri';
afterEach(() => {vi.unstubAllGlobals(); vi.clearAllMocks();});

it('passes a run identity to every native lifecycle command', async () => {
  vi.stubGlobal('window', {__TAURI_INTERNALS__: {}});
  const scope = { runId: 'run-id', sessionId: 'specific-session' };
  await agentIPC.start('hello', scope);
  const event = {type: 'final_answer', content: 'done'} as const;
  await agentIPC.emitEvent(scope.runId, event);
  await agentIPC.abort(scope.runId);
  await agentIPC.isRunning(scope.runId);
  expect(invoke.mock.calls).toEqual([
    ['agent_start', {text: 'hello', ...scope}],
    ['emit_agent_event', {runId: scope.runId, event}],
    ['agent_abort', {runId: scope.runId}],
    ['is_agent_running', {runId: scope.runId}],
  ]);
});

it('rejects a concurrent start without letting stale events or stops affect the next browser run', async () => {
  const first = { runId: 'one', sessionId: 'first' };
  const second = { runId: 'two', sessionId: 'second' };
  const starts: ScopedAgentEvent[] = [];
  const events: ScopedAgentEvent[] = [];
  const unstart = await listen('agent:start', ({payload}) => starts.push(payload));
  const unevent = await listen('agent:event', ({payload}) => events.push(payload));
  try {
    await agentIPC.start('first task', first);
    await expect(agentIPC.start('second task', second)).rejects.toThrow(/already running/);
    expect(await agentIPC.isRunning(first.runId)).toBe(true);
    expect(await agentIPC.isRunning(second.runId)).toBe(false);
    await agentIPC.abort(first.runId);
    await agentIPC.start('second task', second);
    await agentIPC.emitEvent(first.runId, { type: 'final_answer', content: 'stale' });
    await agentIPC.abort(first.runId);
    expect(await agentIPC.isRunning(second.runId)).toBe(true);

    // The transport assigns the real session, rather than trusting an event
    // supplied by an asynchronous producer.
    const mislabelled: AgentEvent & typeof first = { type: 'final_answer', content: 'second', ...first };
    await agentIPC.emitEvent(second.runId, mislabelled);
    expect(await agentIPC.isRunning()).toBe(false);
    expect(starts).toMatchObject([first, second]);
    expect(events).toMatchObject([
      { ...first, type: 'error', message: 'Agent was aborted by user.' },
      { ...second, type: 'final_answer', content: 'second' },
    ]);
  } finally {
    await agentIPC.abort(first.runId);
    await agentIPC.abort(second.runId);
    unstart();
    unevent();
  }
});
