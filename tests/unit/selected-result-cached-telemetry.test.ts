import {describe,expect,it} from 'vitest';
import {parseSelectedResultEnvelope} from '../../src/agent-core/mcp/selectedResultInterpretation';
const model='qwen2.5:1.5b';
// Actual isolated synthetic Ollama 0.40.26 response on 8400cd9.
// No changed expected answer or fabricated provider response claim.
const actual='{"model":"qwen2.5:1.5b","created_at":"2026-12-30T20:39:47.227464473Z","message":{"role":"assistant","content":"{\\"answer\\": \\"4\\"}"},"done":true,"done_reason":"stop","total_duration":9166578271,"load_duration":7768334019,"prompt_eval_count":82,"prompt_eval_cached_count":0,"prompt_eval_duration":1139093000,"eval_count":7,"eval_duration":246788000}';
const value=JSON.parse(actual);
describe('selected interpretation cached-token telemetry',()=>{
  it('accepts actual correct answer while retaining the strict normal envelope; no telemetry reflected in output',()=>{
    expect(parseSelectedResultEnvelope(actual,model)).toBe('4');
    const {prompt_eval_cached_count,...without}=value;expect(parseSelectedResultEnvelope(JSON.stringify(without),model)).toBe('4');
    for(const n of [1,82])expect(parseSelectedResultEnvelope(JSON.stringify({...value,prompt_eval_cached_count:n}),model)).toBe('4');
  });
  it.each([-1,.5,'0',null,true,83,Number.MAX_SAFE_INTEGER+1])('rejects invalid cached count %s',cached=>{
    expect(()=>parseSelectedResultEnvelope(JSON.stringify({...value,prompt_eval_cached_count:cached}),model)).toThrow();
  });
  it.each([undefined,-1,.5,'82',null,true,Number.MAX_SAFE_INTEGER+1])('rejects missing or invalid corresponding prompt count %s',total=>{
    expect(()=>parseSelectedResultEnvelope(JSON.stringify({...value,prompt_eval_count:total}),model)).toThrow();
  });
  it('retains closed metadata/envelope/message and valid text-only schema gates',()=>{
    for(const bad of [{...value,extra:0},{...value,remote_host:''},{...value,model:'other:latest'},{...value,done:false},
      {...value,done_reason:'length'},{...value,message:{...value.message,thinking:''}},{...value,message:{role:'assistant',content:'{"answer":4}'}},
      {...value,message:{role:'assistant',content:'{"answer":"4","other":"x"}'}},{...value,message:{role:'assistant',content:'{"answer":"4","answer":"5"}'}},
      {...value,message:{role:'assistant',content:'{"answer":"bad\\u202e"}'}}]){
      expect(()=>parseSelectedResultEnvelope(JSON.stringify(bad),model)).toThrow();
    }
    expect(()=>parseSelectedResultEnvelope(actual.replace('"prompt_eval_cached_count":0','"prompt_eval_cached_count":0,"prompt_eval_cached_count":1'),model)).toThrow();
  });
});
