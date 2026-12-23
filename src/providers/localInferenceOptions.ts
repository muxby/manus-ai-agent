import type { ModelConfig } from '../agent-core/types';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

// Only accept documented numeric fields. In particular never send Ollama's
// negative num_predict sentinels (unlimited) from imported/stale preferences.
export function localInferenceOptions(config: Pick<ModelConfig, 'temperature' | 'maxTokens'>) {
  const temperature = finite(config.temperature) ? Math.min(2, Math.max(0, config.temperature)) : 0.7;
  const num_predict = finite(config.maxTokens) && config.maxTokens >= 1
    ? Math.min(32768, Math.floor(config.maxTokens)) : 4096;
  return { temperature, num_predict };
}
