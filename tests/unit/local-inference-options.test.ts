import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaProvider } from '../../src/agent-core/os';
import { localInferenceOptions } from '../../src/providers/localInferenceOptions';

afterEach(() => vi.unstubAllGlobals());

describe('Ollama generation preferences', () => {
  it.each([
    [{}, { temperature: 0.7, num_predict: 4096 }],
    [{ temperature: 0, maxTokens: 127 }, { temperature: 0, num_predict: 127 }],
    [{ temperature: 1.2, maxTokens: 127.9 }, { temperature: 1.2, num_predict: 127 }],
    [{ temperature: 3, maxTokens: 1e9 }, { temperature: 2, num_predict: 32768 }],
    [{ temperature: -2, maxTokens: 1 }, { temperature: 0, num_predict: 1 }],
    [{ temperature: NaN, maxTokens: -1 }, { temperature: 0.7, num_predict: 4096 }],
    [{ temperature: Infinity, maxTokens: Infinity }, { temperature: 0.7, num_predict: 4096 }],
  ] as const)('bounds persisted values %#', (config, expected) => {
    expect(localInferenceOptions(config)).toEqual(expected);
  });

  it('posts the chosen model, zero temperature, output limit and application stop markers only', async () => {
    const stub = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response('{"message":{"content":"ok"},"done":true}\n'));
    vi.stubGlobal('fetch', stub);
    const config = { provider: 'ollama' as const, model: 'local:qwen2.5:1.5b',
      temperature: 0, maxTokens: 123, seed: 987, options: {num_gpu: 999} };
    const provider = new OllamaProvider(config);
    const signal = new AbortController().signal;
    const chunks = [];
    for await (const chunk of provider.chat([{role:'user',content:'test'}],{stop:['Observation:'],signal})) chunks.push(chunk);
    expect(chunks).toEqual([{type:'text',text:'ok'}]);
    expect(stub).toHaveBeenCalledTimes(1);
    const [url, init] = stub.mock.calls[0];
    expect(url).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):11434\/api\/chat$/);
    expect(init.signal).toBe(signal);
    expect(init.redirect).toBe('error');
    expect(init.credentials).toBe('omit');
    expect(JSON.parse(String(init.body))).toEqual({model:'qwen2.5:1.5b',messages:[{role:'user',content:'test'}],
      stream:true, options:{ temperature:0, num_predict:123, stop:['Observation:'] }});
  });
});
