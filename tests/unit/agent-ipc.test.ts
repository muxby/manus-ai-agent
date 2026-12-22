import { afterEach, expect, it, vi } from 'vitest';
const { invoke } = vi.hoisted(() => ({invoke: vi.fn().mockResolvedValue(undefined)}));
vi.mock('../../src/lib/ipc', () => ({invoke}));
vi.mock('../../src/ipclib/BackendAdapter', () => ({backendAdapter: {}}));
vi.mock('../../src/secrets/SecretManager', () => ({secretManager: {}}));
import { agentIPC } from '../../src/lib/tauri';
afterEach(() => {vi.unstubAllGlobals(); vi.clearAllMocks();});
it('uses the Tauri agent command argument names and wraps the event', async () => {
  vi.stubGlobal('window', {__TAURI_INTERNALS__: {}});
  await agentIPC.start('hello', 'specific-session');
  const event = {type: 'final_answer', content: 'done'};
  await agentIPC.emitEvent(event);
  expect(invoke.mock.calls).toEqual([
    ['agent_start', {text: 'hello', sessionId: 'specific-session'}],
    ['emit_agent_event', {event}],
  ]);
});
