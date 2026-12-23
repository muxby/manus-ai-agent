import { useState, useCallback, useEffect, useRef } from 'react';
import type { AgentEvent } from '../agent-core/types';
import { isRunScope, isTerminal, matchesRun, type RunScope, type ScopedAgentEvent } from '../agent-core/runScope';
import { listen, agentIPC } from '../lib/tauri';

type StreamStatus = 'idle' | 'thinking' | 'acting' | 'waiting';

function deriveStatus(events: AgentEvent[]): StreamStatus {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (isTerminal(event)) return 'idle';
    if (event.type === 'breakpoint_hit') return 'waiting';
    if (event.type === 'status_change') {
      if (event.status === 'thinking' || event.status === 'acting' || event.status === 'waiting') return event.status;
      return 'idle';
    }
  }
  return 'idle';
}

// Omitting an observer session makes the stream own the work it starts. A
// read-only panel can explicitly opt into events for a single displayed session.
export function useAgentStream(observerSessionId?: string | null) {
  const scope = useRef<RunScope | null>(null);
  const observer = observerSessionId !== undefined;
  const [events, setEvents] = useState<ScopedAgentEvent[]>([]);
  const [isRunning, setIsRunning] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    if (observer) setEvents([]);

    listen('agent:event', ({ payload }: { payload: unknown }) => {
      if (disposed) return;
      if (observer ? !isRunScope(payload) || payload.sessionId !== observerSessionId : !matchesRun(scope.current, payload)) return;
      const event = payload as ScopedAgentEvent;
      setEvents(prev => prev.at(-1)?.runId === event.runId ? [...prev, event] : [event]);
      if (isTerminal(event)) {
        if (!observer) scope.current = null;
        setIsRunning(false);
      } else setIsRunning(true);
    }).then(fn => {
      if (disposed) fn(); else unlisten = fn;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [observer, observerSessionId]);

  const observed = observer ? events.filter(event => event.sessionId === observerSessionId) : events;
  const tokensUsed = observed.reduce((tokens, event) => event.type === 'token_usage'
    ? { prompt: tokens.prompt + (event.prompt || 0), completion: tokens.completion + (event.completion || 0) }
    : tokens, { prompt: 0, completion: 0 });
  const currentThought = observed.findLast(event => event.type === 'thought')?.content;
  const currentToolCall = observed.findLast(event => event.type === 'tool_call');
  const lastAnswer = observed.findLast(event => event.type === 'final_answer')?.content;

  const abort = useCallback(async () => {
    const owned = scope.current;
    if (!owned || observer) return;
    try {
      await agentIPC.abort(owned.runId);
    } catch {
      if (!matchesRun(scope.current, owned)) return;
      setEvents(prev => [...prev, { type: 'status_change', status: 'acting',
        message: 'Could not confirm cancellation. Try Stop again.', timestamp: Date.now(), ...owned }]);
    }
  }, [observer]);

  const executeTask = useCallback(async (message: string, sessionId: string) => {
    if (scope.current || observer) return;
    const owned = { runId: crypto.randomUUID(), sessionId };
    scope.current = owned;
    setEvents([]);
    setIsRunning(true);
    try {
      await agentIPC.start(message, owned);
    } catch (error) {
      if (!matchesRun(scope.current, owned)) return;
      scope.current = null;
      setEvents([{
        type: 'error',
        message: error instanceof Error ? error.message : 'Agent execution failed to start.',
        recoverable: true,
        timestamp: Date.now(),
        ...owned,
      }]);
      setIsRunning(false);
    }
  }, [observer]);

  return {
    events: observed, tokensUsed, currentThought, currentToolCall,
    status: deriveStatus(observed), lastAnswer, isRunning, executeTask, abort,
  };
}
