import type { ModelConfig } from '../agent-core/types';

export const runtimeProviders = ['anthropic', 'openai', 'google', 'ollama'] as const satisfies readonly ModelConfig['provider'][];
export function isRuntimeProvider(provider: unknown): provider is ModelConfig['provider'] {
  return runtimeProviders.some(supported => supported === provider);
}

// A stored provider selects a destination for prompt contents, not a UI preference
// that we can safely replace with a different cloud service.
export function requireRuntimeProvider(provider: unknown): ModelConfig['provider'] {
  if (!isRuntimeProvider(provider)) {
    throw Error('The saved model provider is not supported or is missing. Choose a supported provider in Settings → AI Models. No provider was contacted.');
  }
  return provider;
}
