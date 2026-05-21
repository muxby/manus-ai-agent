/**
 * Provider Registry
 * Task 2: Dynamic Model Provider & Configuration Registry
 */

import { configManager } from '../config/ConfigManager';
import type { ProviderEntry } from '../config/types';

// Re-export ModelConfig for backward compatibility
export interface ModelConfig {
  provider: string;
  model: string;
  maxTokens: number;
  temperature: number;
  baseUrl?: string;
  apiKey?: string;
}

export interface ResolvedModelConfig {
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  maxTokens: number;
  temperature: number;
}

export class ProviderRegistry {
  private static instance: ProviderRegistry;

  static getInstance(): ProviderRegistry {
    if (!ProviderRegistry.instance) {
      ProviderRegistry.instance = new ProviderRegistry();
    }
    return ProviderRegistry.instance;
  }

  getAllProviders(): ProviderEntry[] {
    return configManager.getSection('providers').registry;
  }

  getProvider(providerId: string): ProviderEntry | undefined {
    return this.getAllProviders().find((p) => p.id === providerId);
  }

  getDefaultProvider(): ProviderEntry {
    const config = configManager.getSection('providers');
    return this.getProvider(config.defaultProviderId) || this.getAllProviders()[0];
  }

  getDefaultModelConfig(): ResolvedModelConfig {
    const provider = this.getDefaultProvider();
    return {
      provider: provider.id,
      model: provider.defaultModel,
      maxTokens: 4096,
      temperature: 0.7,
    };
  }

  resolveModelConfig(overrides?: Partial<ResolvedModelConfig>): ResolvedModelConfig {
    const defaultConfig = this.getDefaultModelConfig();
    const providerId = overrides?.provider || defaultConfig.provider;
    const provider = this.getProvider(providerId);

    return {
      provider: providerId,
      model: overrides?.model || provider?.defaultModel || defaultConfig.model,
      apiKey: overrides?.apiKey,
      baseUrl: overrides?.baseUrl || provider?.baseUrl,
      maxTokens: overrides?.maxTokens || defaultConfig.maxTokens,
      temperature: overrides?.temperature ?? defaultConfig.temperature,
    };
  }

  getModelsForProvider(providerId: string): ProviderEntry['availableModels'] {
    return this.getProvider(providerId)?.availableModels || [];
  }

  getApiKeyEnvVar(providerId: string): string {
    return this.getProvider(providerId)?.apiKeyEnvVar || `${providerId.toUpperCase()}_API_KEY`;
  }

  getCapabilities(providerId: string): ProviderEntry['capabilities'] | undefined {
    return this.getProvider(providerId)?.capabilities;
  }

  validateProvider(providerId: string): boolean {
    return this.getAllProviders().some((p) => p.id === providerId);
  }
}

export const providerRegistry = ProviderRegistry.getInstance();
