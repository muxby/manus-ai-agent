

import { useEffect, useRef, useCallback } from 'react';
import { listen, agentIPC } from '../lib/tauri';
import { getApiKey } from '../store/useSettingsStore';
import { Agent } from '../agent-core/agent';
import { ProviderFactory } from '../agent-core/os';
import { globalRegistry } from '../tools/registry';
import { AgentEvent, ModelConfig } from '../agent-core/types';

function loadModelConfig(): ModelConfig {
  const stored = localStorage.getItem('manus-model-config');
  if (stored) {
    try {
      return JSON.parse(stored) as ModelConfig;
    } catch {
      // fall through
    }
  }
  return {
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-20241022',
    maxTokens: 4096,
    temperature: 0.7,
  };
}

export function useAgentRunner() {
  const agentRef = useRef<Agent | null>(null);
  // One AbortController per run — wired to both UI abort and Rust agent_abort
  const acRef = useRef<AbortController | null>(null);

  const cleanupRun = useCallback(() => {
    agentRef.current?.abort();
    agentRef.current = null;
    acRef.current = null;
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;

    // Listen for agent:start from Rust backend
    listen('agent:start', async (e: {
      payload: { text: string; sessionId: string };
    }) => {
      const { text, sessionId } = e.payload;

      // Build model config and fetch live API key from vault
      const storedConfig = loadModelConfig();
      const apiKey = await getApiKey(storedConfig.provider);

      if (!apiKey) {
        await agentIPC.emitEvent({
          type: 'error',
          message: `No API key found for provider '${storedConfig.provider}'. Add your key in Settings → API Keys.`,
          recoverable: true,
        });
        return;
      }

      const config: ModelConfig = { ...storedConfig, apiKey };

      try {
        const provider = ProviderFactory.create(config);
        const agent = new Agent(
          provider,
          globalRegistry,
          null,
          async (event: AgentEvent) => {
            await agentIPC.emitEvent(event);
          }
        );

        agentRef.current = agent;
        const ac = new AbortController();
        acRef.current = ac;

        // Wire Rust abort event → frontend abort controller
        const rustAbortUnlisten = await listen('agent:event', (evt) => {
          if (
            evt.payload?.type === 'error' &&
            evt.payload?.message?.includes('aborted')
          ) {
            ac.abort();
          }
        });

        await agent.run(text, {
          sessionId,
          signal: ac.signal,
        });

        rustAbortUnlisten();
        cleanupRun();
      } catch (err: any) {
        await agentIPC.emitEvent({
          type: 'error',
          message: `Agent crashed: ${err.message}`,
        });
        cleanupRun();
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      cleanupRun();
      if (unlisten) unlisten();
    };
  }, [cleanupRun]);

  /** Called by UI abort button (via useAgentStream → this → agent.abort + Rust) */
  const abort = useCallback(() => {
    cleanupRun();
    agentIPC.abort();
  }, [cleanupRun]);

  return { abort };
}
