import { useEffect, useRef, useCallback } from 'react';
import { listen, agentIPC } from '../lib/tauri';
import { getApiKey } from '../store/useSettingsStore';
import { Agent } from '../agent-core/agent';
import { ProviderFactory } from '../agent-core/os';
import { globalRegistry } from '../tools/registry';
import { AgentEvent, ModelConfig } from '../agent-core/types';
import { providerRegistry } from '../providers/ProviderRegistry';

type ProviderId = ModelConfig['provider'];

interface PersistedSettingsState {
  modelConfig?: Partial<ModelConfig> & { provider?: string };
  providerAccessPoints?: Record<string, string>;
  fallbackProviderIds?: string[];
}

const FALLBACK_PROVIDERS: ProviderId[] = ['openai', 'google', 'ollama'];
const VALID_PROVIDERS: ProviderId[] = ['openai', 'anthropic', 'google', 'ollama'];

function readSettingsState(): PersistedSettingsState {
  try {
    const stored = localStorage.getItem('ai-agent-settings');
    const parsed = stored ? JSON.parse(stored) : null;
    return parsed?.state || {};
  } catch {
    return {};
  }
}

function normalizeProvider(provider?: string): ProviderId {
  return VALID_PROVIDERS.includes(provider as ProviderId)
    ? provider as ProviderId
    : 'anthropic';
}

function loadModelConfig(): ModelConfig {
  const settingsState = readSettingsState();

  if (settingsState.modelConfig) {
    const registryDefault = providerRegistry.getDefaultModelConfig();
    return {
      provider: normalizeProvider(settingsState.modelConfig.provider || registryDefault.provider),
      model: settingsState.modelConfig.model || registryDefault.model,
      baseUrl: settingsState.modelConfig.baseUrl,
      maxTokens: settingsState.modelConfig.maxTokens || registryDefault.maxTokens,
      temperature: settingsState.modelConfig.temperature ?? registryDefault.temperature,
    };
  }

  const stored = localStorage.getItem('manus-model-config');
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as Partial<ModelConfig> & { provider?: string };
      return {
        provider: normalizeProvider(parsed.provider),
        model: parsed.model || 'claude-3-5-sonnet-20241022',
        apiKey: parsed.apiKey,
        baseUrl: parsed.baseUrl,
        maxTokens: parsed.maxTokens || 4096,
        temperature: parsed.temperature ?? 0.7,
      };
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

function loadFallbackProviderIds(primaryProvider: ProviderId): ProviderId[] {
  const settingsFallbacks = readSettingsState().fallbackProviderIds;
  const providerIds = Array.isArray(settingsFallbacks)
    ? settingsFallbacks
    : FALLBACK_PROVIDERS;

  return Array.from(new Set([primaryProvider, ...providerIds.map(normalizeProvider)]));
}

async function resolveCandidateConfig(providerId: ProviderId, primaryConfig: ModelConfig): Promise<ModelConfig | null> {
  const registryProvider = providerRegistry.getProvider(providerId);
  if (!registryProvider) return null;

  const isPrimary = providerId === primaryConfig.provider;
  const apiKey = providerId === 'ollama' ? '' : await getApiKey(providerId);
  const accessPoint = readSettingsState().providerAccessPoints?.[providerId]?.trim();

  if (providerId !== 'ollama' && !apiKey) {
    return null;
  }

  const model = isPrimary ? primaryConfig.model : registryProvider.defaultModel;

  return {
    provider: providerId,
    model: providerId === 'ollama' ? model.replace(/^local:/, '') : model,
    apiKey,
    baseUrl: isPrimary ? primaryConfig.baseUrl || accessPoint || registryProvider.baseUrl : accessPoint || registryProvider.baseUrl,
    maxTokens: primaryConfig.maxTokens || 4096,
    temperature: primaryConfig.temperature ?? 0.7,
  };
}

export function useAgentRunner() {
  const agentRef = useRef<Agent | null>(null);
  const acRef = useRef<AbortController | null>(null);

  const cleanupRun = useCallback(() => {
    agentRef.current?.abort();
    agentRef.current = null;
    acRef.current = null;
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;

    listen('agent:start', async (event: {
      payload: { text: string; sessionId: string };
    }) => {
      const { text, sessionId } = event.payload;
      const primaryConfig = loadModelConfig();
      const providerOrder = loadFallbackProviderIds(primaryConfig.provider);
      const candidateConfigs = (
        await Promise.all(providerOrder.map((providerId) => resolveCandidateConfig(providerId, primaryConfig)))
      ).filter((config): config is ModelConfig => Boolean(config));

      if (candidateConfigs.length === 0) {
        await agentIPC.emitEvent({
          type: 'error',
          message: `No runnable model provider found. Add an API key for ${providerOrder.filter((provider) => provider !== 'ollama').join(', ')} or run Ollama locally.`,
          recoverable: true,
          timestamp: Date.now(),
        });
        return;
      }

      let rustAbortUnlisten: (() => void) | undefined;
      const attemptedProviders: string[] = [];

      try {
        const ac = new AbortController();
        acRef.current = ac;

        rustAbortUnlisten = await listen('agent:event', (evt) => {
          if (
            evt.payload?.type === 'error' &&
            evt.payload?.message?.includes('aborted')
          ) {
            ac.abort();
          }
        });

        await agentIPC.emitEvent({
          type: 'status_change',
          status: 'thinking',
          message: 'Selecting model provider',
          timestamp: Date.now(),
        });

        for (const config of candidateConfigs) {
          attemptedProviders.push(`${config.provider}/${config.model}`);

          await agentIPC.emitEvent({
            type: 'orchestrator_event',
            eventType: 'task_delegated',
            agentId: 'model-fallback',
            task: `Using ${config.provider}/${config.model}`,
            data: {
              provider: config.provider,
              model: config.model,
              attempt: attemptedProviders.length,
              totalCandidates: candidateConfigs.length,
            },
            timestamp: Date.now(),
          });

          try {
            const provider = ProviderFactory.create(config);
            const agent = new Agent(
              provider,
              globalRegistry,
              null,
              async (agentEvent: AgentEvent) => {
                await agentIPC.emitEvent(agentEvent);
              }
            );

            agentRef.current = agent;
            await agent.run(text, {
              sessionId,
              signal: ac.signal,
            });

            rustAbortUnlisten?.();
            cleanupRun();
            return;
          } catch (err: any) {
            const message = err?.message || String(err);

            await agentIPC.emitEvent({
              type: 'orchestrator_event',
              eventType: 'sub_agent_failed',
              agentId: 'model-fallback',
              task: `${config.provider}/${config.model}`,
              data: { message },
              timestamp: Date.now(),
            });

            if (ac.signal.aborted || message.toLowerCase().includes('aborted')) {
              throw new Error('Run aborted');
            }
          }
        }

        await agentIPC.emitEvent({
          type: 'error',
          message: `All model providers failed: ${attemptedProviders.join(', ')}`,
          recoverable: true,
          timestamp: Date.now(),
        });
      } catch (err: any) {
        await agentIPC.emitEvent({
          type: 'error',
          message: `Agent crashed: ${err?.message || String(err)}`,
          timestamp: Date.now(),
        });
      } finally {
        rustAbortUnlisten?.();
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

  const abort = useCallback(() => {
    cleanupRun();
    agentIPC.abort();
  }, [cleanupRun]);

  return { abort };
}
