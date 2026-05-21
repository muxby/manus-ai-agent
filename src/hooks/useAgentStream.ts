

import { useState, useCallback, useEffect } from 'react';
import { AgentEvent } from '../agent-core/types';
import { listen, agentIPC } from '../lib/tauri';

export function useAgentStream() {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [tokensUsed, setTokensUsed] = useState({ prompt: 0, completion: 0 });
  const [isRunning, setIsRunning] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;

    // Listen to agent:event channel — events stream from useAgentRunner
    listen('agent:event', (e: { payload: any }) => {
      const event = e.payload as AgentEvent;
      setEvents((prev) => [...prev, event]);

      if (event.type === 'status_change') {
        setIsRunning(event.status === 'thinking' || event.status === 'acting');
      }
      if (event.type === 'final_answer' || event.type === 'error') {
        setIsRunning(false);
      }

      if (event.type === 'token_usage') {
        setTokensUsed((prev) => ({
          prompt: prev.prompt + (event.prompt || 0),
          completion: prev.completion + (event.completion || 0),
        }));
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const currentThought = [...events]
    .reverse()
    .find((e) => e.type === 'thought')?.content as string | undefined;

  const currentToolCall = [...events]
    .reverse()
    .find((e) => e.type === 'tool_call');

  const status =
    ([...events].reverse().find((e) => e.type === 'status_change')
      ?.status as string) || 'idle';

  const lastAnswer = [...events]
    .reverse()
    .find((e) => e.type === 'final_answer')?.content as string | undefined;

  const abort = useCallback(() => {
    setIsRunning(false);
    agentIPC.abort();
  }, []);

  const executeTask = useCallback(
    async (message: string, sessionId?: string) => {
      setEvents([]);
      setTokensUsed({ prompt: 0, completion: 0 });
      setIsRunning(true);
      try {
        // Rust emits 'agent:start' → useAgentRunner picks it up
        await agentIPC.start(message, sessionId);
      } catch (error) {
        console.error('Agent execution error:', error);
        setIsRunning(false);
      }
    },
    []
  );

  const clear = useCallback(() => {
    setEvents([]);
    setTokensUsed({ prompt: 0, completion: 0 });
    setIsRunning(false);
  }, []);

  return {
    events,
    tokensUsed,
    currentThought,
    currentToolCall,
    status,
    lastAnswer,
    isRunning,
    executeTask,
    abort,
    clear,
  };
}
