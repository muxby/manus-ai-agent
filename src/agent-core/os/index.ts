


import { ModelConfig, Message, StreamChunk } from '../types';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';

export interface ModelProvider {
  chat(messages: Message[], options?: { stop?: string[] }): AsyncGenerator<StreamChunk>;
}

export class OpenAIProvider implements ModelProvider {
  private client: OpenAI;
  private model: string;

  constructor(config: ModelConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey || 'sk-none',
      baseURL: config.baseUrl,
      dangerouslyAllowBrowser: true // allow for this preview UI
    });
    this.model = config.model || 'gpt-4o';
  }

  async *chat(messages: Message[], options?: { stop?: string[] }): AsyncGenerator<StreamChunk> {
    const stream = await this.client.chat.completions.create({
      model: this.model,
      messages: messages as any,
      stream: true,
      stop: options?.stop,
    });

    for await (const chunk of stream) {
      if (chunk.choices[0]?.delta?.content) {
        yield { type: 'text', text: chunk.choices[0].delta.content };
      }
    }
  }
}

export class AnthropicProvider implements ModelProvider {
  private client: Anthropic;
  private model: string;

  constructor(config: ModelConfig) {
    this.client = new Anthropic({
      apiKey: config.apiKey || 'sk-none',
      baseURL: config.baseUrl,
      dangerouslyAllowBrowser: true // allow for this preview UI
    });
    this.model = config.model || 'claude-3-5-sonnet-20241022';
  }

  async *chat(messages: Message[], options?: { stop?: string[] }): AsyncGenerator<StreamChunk> {
    const formattedMessages = messages.filter(m => m.role !== 'system').map(m => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.content
    })) as any;

    const systemMsg = messages.find(m => m.role === 'system')?.content;

    const stream = await this.client.messages.create({
      model: this.model,
      messages: formattedMessages,
      system: systemMsg,
      stream: true,
      stop_sequences: options?.stop,
      max_tokens: 4096,
    });

    for await (const chunk of stream) {
      if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
        yield { type: 'text', text: chunk.delta.text };
      }
    }
  }
}

export class OllamaProvider implements ModelProvider {
  private baseUrl: string;
  private model: string;

  constructor(config: ModelConfig) {
    this.baseUrl = config.baseUrl || 'http://localhost:11434';
    this.model = (config.model || 'llama3.2').replace(/^local:/, '');
  }

  async *chat(messages: Message[], options?: { stop?: string[] }): AsyncGenerator<StreamChunk> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages: messages.map(m => ({ role: m.role, content: m.content })),
        stream: true,
        options: { stop: options?.stop }
      })
    });

    if (!response.body) throw new Error('No body in response');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunkStr = decoder.decode(value, { stream: true });
      const lines = chunkStr.split('\
');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.message?.content) {
            yield { type: 'text', text: parsed.message.content };
          }
        } catch (e) {
           // ignore parse errors for partial chunks
        }
      }
    }
  }
}

export class GoogleProvider implements ModelProvider {
  private client: GoogleGenAI;
  private model: string;

  constructor(config: ModelConfig) {
    this.client = new GoogleGenAI({
      apiKey: config.apiKey || '',
      httpOptions: config.baseUrl ? { baseUrl: config.baseUrl } : undefined,
    } as any);
    this.model = config.model || 'gemini-2.0-flash-exp';
  }

  async *chat(messages: Message[]): AsyncGenerator<StreamChunk> {
    const systemInstruction = messages.find((message) => message.role === 'system')?.content;
    const contents = messages
      .filter((message) => message.role !== 'system')
      .map((message) => `${message.role}: ${message.content}`)
      .join('\n\n');

    const stream = await this.client.models.generateContentStream({
      model: this.model,
      contents,
      config: systemInstruction ? { systemInstruction } : undefined,
    } as any);

    for await (const chunk of stream as any) {
      if (chunk.text) {
        yield { type: 'text', text: chunk.text };
      }
    }
  }
}

export class ProviderFactory {
  static create(config: ModelConfig): ModelProvider {
    switch (config.provider) {
      case 'openai': return new OpenAIProvider(config);
      case 'anthropic': return new AnthropicProvider(config);
      case 'google': return new GoogleProvider(config);
      case 'ollama': return new OllamaProvider(config);
      default: throw new Error(`Unknown provider: ${config.provider}`);
    }
  }
}
