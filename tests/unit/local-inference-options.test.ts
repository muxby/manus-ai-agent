import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaProvider, type ChatOptions } from '../../src/agent-core/os';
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

  it('uses an app-owned shape only for utility input reviewers, never a known answer or user schema',async()=>{
    const stub=vi.fn(async(_url:string,_init:RequestInit)=>
      new Response('{"message":{"content":"wire reply"},"done":true}\n'));
    vi.stubGlobal('fetch',stub);
    const provider=new OllamaProvider({provider:'ollama',model:'local:qwen2.5:1.5b',temperature:0.45,maxTokens:777});
    const signal=new AbortController().signal;
    const messages=[{role:'user' as const,content:'Synthetic objective with PRIVATE-VALUE-CANARY and arbitrary schema prose'}];
    const shape={type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false};
    const modes:Array<{hint:ChatOptions;format?:unknown;verbatim?:true}>=[
      {hint:{utilityInputReview:true},format:shape},
      {hint:{},format:undefined},
      {hint:{scalar:'integer'},format:{anyOf:[{type:'integer'},{type:'null'}]}},
      {hint:{scalar:'number',strictScalar:true},format:{type:'number'}},
      {hint:{noteDigits:true},format:{type:'string',pattern:'^[0-9]{1,32}$'}},
      {hint:{htmlVerbatim:true},format:{type:'string'},verbatim:true},
      {hint:{textVerbatim:true},format:{type:'string'},verbatim:true},
    ];
    for(const {hint,format,verbatim} of modes){
      const chunks=[];
      for await(const chunk of provider.chat(messages,{...hint,signal}))chunks.push(chunk);
      expect(chunks).toEqual([{type:'text',text:'wire reply'}]);
      const [url,init]=stub.mock.calls.at(-1)!;
      expect(url).toBe('http://localhost:11434/api/chat');
      expect(init.signal).toBe(signal);expect(init.credentials).toBe('omit');expect(init.redirect).toBe('error');
      const body=JSON.parse(String(init.body));
      expect(body).toEqual({model:'qwen2.5:1.5b',messages,stream:true,
        ...(format===undefined?{}:{format}),
        options:verbatim?{temperature:0,num_predict:777,repeat_penalty:1}:{temperature:0.45,num_predict:777}});
      if(format===undefined)expect(body).not.toHaveProperty('format');
      if(hint.utilityInputReview)expect(JSON.stringify(body.format)).not.toContain('PRIVATE-VALUE-CANARY');
    }
    expect(stub).toHaveBeenCalledTimes(modes.length);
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
