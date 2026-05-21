/**
 * LLM Provider Interfaces and Implementations
 * Self-contained to avoid importing from agent-core/os
 */

import { configManager } from '../../config/ConfigManager';
import { providerRegistry } from '../../providers/ProviderRegistry';

export interface StreamChunk {
  type: 'text' | 'tool_call' | 'error';
  text?: string;
  toolName?: string;
  toolArgs?: any;
  error?: string;
}

export interface ModelProvider {
  chat(messages: Array<{ role: string; content: string }>): AsyncGenerator<StreamChunk>;
  getModelName(): string;
}

abstract class BaseProvider implements ModelProvider {
  protected modelName: string;
  protected apiKey?: string;
  protected baseUrl?: string;

  constructor(config: { model?: string; apiKey?: string; baseUrl?: string }) {
    this.modelName = config.model || 'default';
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl;
  }

  abstract chat(messages: Array<{ role: string; content: string }>): AsyncGenerator<StreamChunk>;

  getModelName(): string {
    return this.modelName;
  }
}

class MockProvider extends BaseProvider {
  async *chat(messages: Array<{ role: string; content: string }>): AsyncGenerator<StreamChunk> {
    const lastMessage = messages[messages.length - 1];
    yield { type: 'text', text: `Mock response for: ${lastMessage?.content?.slice(0, 50)}...` };
  }
}

export class OpenAIProvider extends BaseProvider {
  async *chat(messages: Array<{ role: string; content: string }>): AsyncGenerator<StreamChunk> {
    const lastMessage = messages[messages.length - 1];
    yield { type: 'text', text: `[OpenAI ${this.modelName}] Processing: ${lastMessage?.content?.slice(0, 50)}...` };
  }
}

export class AnthropicProvider extends BaseProvider {
  async *chat(messages: Array<{ role: string; content: string }>): AsyncGenerator<StreamChunk> {
    const lastMessage = messages[messages.length - 1];
    yield { type: 'text', text: `[Anthropic ${this.modelName}] Processing: ${lastMessage?.content?.slice(0, 50)}...` };
  }
}

export class OllamaProvider extends BaseProvider {
  constructor(config: { model?: string; apiKey?: string; baseUrl?: string }) {
    super(config);
    this.baseUrl = config.baseUrl || 'http://localhost:11434';
  }

  async *chat(messages: Array<{ role: string; content: string }>): AsyncGenerator<StreamChunk> {
    const lastMessage = messages[messages.length - 1];
    yield { type: 'text', text: `[Ollama ${this.modelName}] Processing: ${lastMessage?.content?.slice(0, 50)}...` };
  }
}

export class ProviderFactory {
  static create(config: { provider?: string; model?: string; apiKey?: string; baseUrl?: string }): ModelProvider {
    const resolved = providerRegistry.resolveModelConfig({
      provider: config.provider,
      model: config.model,
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
    });

    const providerConfig = providerRegistry.getProvider(resolved.provider);
    const capabilities = providerConfig?.capabilities;

    switch (resolved.provider) {
      case 'anthropic':
        return new AnthropicProvider(resolved);
      case 'ollama':
        return new OllamaProvider(resolved);
      case 'openai':
      default:
        return new OpenAIProvider(resolved);
    }
  }
}
