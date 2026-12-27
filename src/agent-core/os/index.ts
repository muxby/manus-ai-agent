


import { ModelConfig, Message, StreamChunk, type ProviderTokenUsage } from '../types';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { streamGemini } from './geminiStream';
import { readOllamaResponse } from './ollamaStream';
import { AnthropicUsage, openAIUsage } from './providerUsage';
import { cloudCredentialEndpoint } from '../../providers/cloudCredentialEndpoint';
import { localOllamaEndpoint } from '../../providers/localOllama';
import { localInferenceOptions } from '../../providers/localInferenceOptions';
import { scalarSchema, type ScalarType } from '../scalarAnswer';
import { noteDigitsSchema } from '../noteDigitsReport';
import { htmlVerbatimSchema } from '../htmlVerbatimReport';

export interface ChatOptions { stop?: string[]; signal?: AbortSignal; scalar?: ScalarType; strictScalar?: true; noteDigits?: true; htmlVerbatim?: true; textVerbatim?: true; utilityInputReview?: true }

export interface ModelProvider {
  chat(messages: Message[], options?: ChatOptions): AsyncGenerator<StreamChunk>;
}

export class OpenAIProvider implements ModelProvider {
  private client: OpenAI;
  private model: string;

  constructor(config: ModelConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey || 'sk-none',
      baseURL: cloudCredentialEndpoint('openai',config.baseUrl),
      fetchOptions: {redirect:'error',credentials:'omit'},
      dangerouslyAllowBrowser: true // allow for this preview UI
    });
    this.model = config.model || 'gpt-4o';
  }

  async *chat(messages: Message[], options?: ChatOptions): AsyncGenerator<StreamChunk> {
    const stream = await this.client.chat.completions.create({
      model: this.model,
      messages: messages as any,
      stream: true,
      stream_options: { include_usage: true },
      stop: options?.stop,
    }, { signal: options?.signal });

    let finished=false, usageSeen=false, invalidUsage=false, wroteText=false;
    let usage:ProviderTokenUsage|undefined;
    for await (const chunk of stream) {
      // Official streaming contract: one extra usage-only chunk, after the
      // finished text choice. Intermediate/duplicate metadata is not final.
      if (usageSeen || (finished && chunk.choices.length!==0)) invalidUsage=true;
      if (chunk.usage != null) {
        if (!finished || chunk.choices.length!==0 || usageSeen) invalidUsage=true;
        usageSeen=true;
        usage=openAIUsage(chunk.usage);
      }
      if (chunk.choices[0]?.delta?.content) {
        wroteText=true;
        yield { type: 'text', text: chunk.choices[0].delta.content };
      }
      if (chunk.choices[0]?.finish_reason) finished=['stop','length'].includes(chunk.choices[0].finish_reason);
    }
    options?.signal?.throwIfAborted();
    if (finished && wroteText && usage && !invalidUsage) yield {type:'usage',usage};
  }
}

export class AnthropicProvider implements ModelProvider {
  private client: Anthropic;
  private model: string;

  constructor(config: ModelConfig) {
    this.client = new Anthropic({
      apiKey: config.apiKey || 'sk-none',
      baseURL: cloudCredentialEndpoint('anthropic',config.baseUrl),
      fetchOptions: {redirect:'error',credentials:'omit'},
      dangerouslyAllowBrowser: true // allow for this preview UI
    });
    this.model = config.model || 'claude-3-5-sonnet-20241022';
  }

  async *chat(messages: Message[], options?: ChatOptions): AsyncGenerator<StreamChunk> {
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
    }, { signal: options?.signal });

    const counts=new AnthropicUsage();
    let wroteText=false;
    for await (const chunk of stream) {
      counts.observe(chunk);
      if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
        if (chunk.delta.text) wroteText=true;
        yield { type: 'text', text: chunk.delta.text };
      }
    }
    options?.signal?.throwIfAborted();
    const usage=counts.completed();
    if (wroteText && usage) yield {type:'usage',usage};
  }
}

export class OllamaProvider implements ModelProvider {
  private baseUrl: string;
  private model: string;
  private readonly generation: ReturnType<typeof localInferenceOptions>;

  constructor(config: ModelConfig) {
    this.baseUrl = localOllamaEndpoint(config.baseUrl);
    this.model = (config.model || 'llama3.2').replace(/^local:/, '');
    this.generation = localInferenceOptions(config);
  }

  async *chat(messages: Message[], options?: ChatOptions): AsyncGenerator<StreamChunk> {
    const exactAttachment=options?.htmlVerbatim===true||options?.textVerbatim===true;
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      signal: options?.signal,
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages: messages.map(m => ({ role: m.role, content: m.content })),
        stream: true,
        format: exactAttachment ? htmlVerbatimSchema()
          : options?.noteDigits === true ? noteDigitsSchema()
          // Fixed shape only for the independent, text-only utility reviewer.
          // Never constrain its proposed text to the expected user literal.
          : options?.utilityInputReview === true ? {type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false}
          : scalarSchema(options?.scalar,options?.strictScalar===true),
        // Only an explicit verbatim report is a transcription. Repetition
        // penalties discourage copying input tokens; ordinary chats keep the
        // configured style, and this never increases the user's token budget.
        options: exactAttachment
          ? {...this.generation,temperature:0,repeat_penalty:1,stop:options?.stop}
          : {...this.generation,stop:options?.stop}
      })
    });

    yield* readOllamaResponse(response);
  }
}

export class GoogleProvider implements ModelProvider {
  private readonly key: string;
  private readonly base: string;
  private readonly model: string;

  constructor(config: ModelConfig) {
    this.base = cloudCredentialEndpoint('google', config.baseUrl);
    this.key = config.apiKey || '';
    this.model = config.model || 'gemini-2.0-flash-exp';
  }
  chat(messages: Message[], options?: ChatOptions): AsyncGenerator<StreamChunk> {
    return streamGemini(this.key, this.base, this.model, messages, options?.stop, options?.signal);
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
