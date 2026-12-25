import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIProvider, AnthropicProvider, GoogleProvider, OllamaProvider, type ModelProvider } from '../../src/agent-core/os';
import { createRunProvider } from '../../src/agent-core/os/runProvider';
import { checkedProviderUsage, checkedUsageEvent, completedTokenUsage } from '../../src/agent-core/os/providerUsage';
import type { ProviderTokenUsage, StreamChunk } from '../../src/agent-core/types';
import { recordedProviderUsageAt, scopedProviderUsageTotals } from '../../src/lib/recordedUsage';
import { buildSessionIndexContent, normalizeAgentEvent } from '../../src/store/useTranscriptStore';
import type { ScopedAgentEvent } from '../../src/agent-core/runScope';

const fixtureKey='synthetic-not-a-credential';
const messages=[{role:'user' as const,content:'Synthetic fixture only'}];
const text=(value='answer'):StreamChunk=>({type:'text',text:value});
const counted=(prompt=13,completion=7):StreamChunk=>({type:'usage',usage:completedTokenUsage(prompt,completion)});
const enc=new TextEncoder();
function stream(raw:string, type:string) {
  return new Response(new ReadableStream<Uint8Array>({start(controller){
    // Actual SDK and REST parsers receive fragmented bytes, not pre-parsed answers.
    const bytes=enc.encode(raw);
    for(let i=0;i<bytes.length;i+=7)controller.enqueue(bytes.slice(i,i+7));
    controller.close();
  }}),{headers:{'content-type':type}});
}
const sse=(value:unknown)=>'data: '+JSON.stringify(value)+'\n\n';
const anthropicSse=(value:{type:string})=>'event: '+value.type+'\n'+sse(value);
const openAIChunk=(choices:unknown[],usage?:unknown)=>({id:'synthetic-response',object:'chat.completion.chunk',created:1,model:'fixture',choices,usage});
const openAIText=openAIChunk([{index:0,delta:{content:'answer'},finish_reason:null}],null);
const openAIFinish=openAIChunk([{index:0,delta:{},finish_reason:'stop'}],null);
const openAIEnd=(usage:unknown)=>openAIChunk([],usage);
const anthropicStart=(usage:unknown)=>({type:'message_start',message:{id:'synthetic-response',type:'message',role:'assistant',model:'fixture',content:[],stop_reason:null,stop_sequence:null,usage}});
const anthropicText={type:'content_block_delta',index:0,delta:{type:'text_delta',text:'answer'}};
const anthropicDelta=(usage:unknown)=>({type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage});
const anthropicStop={type:'message_stop'};
const geminiText={candidates:[{content:{parts:[{text:'answer'}]},finishReason:'STOP'}]};
const geminiMeta=(usageMetadata:unknown)=>({usageMetadata});
const ollamaText={message:{content:'answer'},done:false};
async function collect(provider:ModelProvider) {
  const result:StreamChunk[]=[];
  for await(const chunk of provider.chat(messages))result.push(chunk);
  return result;
}
function transport(raw:string,contentType='text/event-stream') {
  const fetch=vi.fn().mockImplementation(async()=>stream(raw,contentType));
  vi.stubGlobal('fetch',fetch);return fetch;
}
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('only exact real-shaped terminal provider metadata (synthetic wire transport, no inference)',()=>{
  it('OpenAI locked SDK requests final usage; consumes the actual usage-only SSE record once',async()=>{
    const raw=[openAIText,openAIFinish,openAIEnd({prompt_tokens:13,completion_tokens:7,total_tokens:20,response_secret:fixtureKey})].map(sse).join('')+'data: [DONE]\n\n';
    const fetch=transport(raw);
    const out=await collect(new OpenAIProvider({provider:'openai',model:'fixture',apiKey:fixtureKey}));
    expect(out).toEqual([text(),counted()]);
    expect(fetch).toHaveBeenCalledOnce();
    const request=fetch.mock.calls[0];
    expect(String(request[0])).toBe('https://api.openai.com/v1/chat/completions');
    // The SDK uses a RequestInit here; prove opt-in for terminal counts.
    expect(JSON.parse(request[1].body).stream_options).toEqual({include_usage:true});
    expect(JSON.stringify(out)).not.toContain(fixtureKey);
  });
  it.each([
    [openAIText,openAIFinish],
    [openAIText,openAIFinish,openAIEnd({prompt_tokens:13,completion_tokens:7,total_tokens:99})],
    [openAIText,openAIFinish,openAIEnd({prompt_tokens:13,completion_tokens:'7',total_tokens:20})],
    [openAIText,openAIEnd({prompt_tokens:13,completion_tokens:7,total_tokens:20}),openAIFinish],
    [openAIText,openAIFinish,openAIEnd({prompt_tokens:13,completion_tokens:7,total_tokens:20}),openAIEnd({prompt_tokens:13,completion_tokens:7,total_tokens:20})],
  ])('OpenAI answer still works but incomplete or ambiguous counts are omitted %#',async(...args)=>{
    const chunks=args as unknown[];
    transport(chunks.map(sse).join('')+'data: [DONE]\n\n');
    expect(await collect(new OpenAIProvider({provider:'openai',model:'fixture',apiKey:fixtureKey}))).toEqual([text()]);
  });
  it('Anthropic locked SDK combines cumulative input/cache and last output at actual message_stop, never adds deltas',async()=>{
    const frames=[anthropicStart({input_tokens:5,cache_creation_input_tokens:3,cache_read_input_tokens:2,output_tokens:1}),
      anthropicText,anthropicDelta({output_tokens:4}),anthropicDelta({input_tokens:6,cache_read_input_tokens:4,output_tokens:9}),anthropicStop];
    const fetch=transport(frames.map(anthropicSse).join(''));
    expect(await collect(new AnthropicProvider({provider:'anthropic',model:'fixture',apiKey:fixtureKey})))
      .toEqual([text(),counted(13,9)]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(String(fetch.mock.calls[0][0])).toBe('https://api.anthropic.com/v1/messages');
  });
  it('Anthropic never reports a start-only, backwards cumulative or missing-stop count',async()=>{
    const variants=[
      [anthropicStart({input_tokens:3,output_tokens:1}),anthropicText,anthropicStop],
      [anthropicStart({input_tokens:3,output_tokens:1}),anthropicText,anthropicDelta({output_tokens:5})],
      [anthropicStart({input_tokens:3,output_tokens:1}),anthropicText,anthropicDelta({output_tokens:5}),anthropicDelta({output_tokens:2}),anthropicStop],
      [anthropicStart({input_tokens:3,cache_read_input_tokens:'9',output_tokens:1}),anthropicText,anthropicDelta({output_tokens:5}),anthropicStop],
    ];
    for(const frames of variants){
      transport(frames.map(anthropicSse).join(''));
      expect(await collect(new AnthropicProvider({provider:'anthropic',model:'fixture',apiKey:fixtureKey}))).toEqual([text()]);
    }
  });
  it('Gemini ignores intermediate metadata; final usage includes actual tool prompt and thoughts, never doubles cached prompt',async()=>{
    const early={candidates:[{content:{parts:[]}}],usageMetadata:{promptTokenCount:1,candidatesTokenCount:1,totalTokenCount:2}};
    const final={promptTokenCount:10,cachedContentTokenCount:5,toolUsePromptTokenCount:3,candidatesTokenCount:4,thoughtsTokenCount:3,totalTokenCount:20};
    transport([early,geminiText,geminiMeta(final),geminiMeta(final)].map(sse).join(''));
    expect(await collect(new GoogleProvider({provider:'google',model:'fixture',apiKey:fixtureKey}))).toEqual([text(),counted()]);
  });
  it('Gemini refuses incomplete fields, inconsistent totals and ambiguous terminal metadata without refusing text',async()=>{
    for(const variant of [
      [geminiText,geminiMeta({promptTokenCount:13,totalTokenCount:20})],
      [geminiText,geminiMeta({promptTokenCount:13,candidatesTokenCount:4,totalTokenCount:20})],
      [geminiText,geminiMeta({promptTokenCount:13,candidatesTokenCount:7,totalTokenCount:20}),geminiMeta({promptTokenCount:12,candidatesTokenCount:8,totalTokenCount:20})],
      [geminiText,geminiMeta({promptTokenCount:13,candidatesTokenCount:7,thoughtsTokenCount:-1,totalTokenCount:20})],
    ]){
      transport(variant.map(sse).join(''));
      expect(await collect(new GoogleProvider({provider:'google',model:'fixture',apiKey:fixtureKey}))).toEqual([text()]);
    }
  });
  it('Ollama only uses final NDJSON prompt/eval count after clean EOF; early values/cache and raw fields ignored',async()=>{
    const records=[{...ollamaText,prompt_eval_count:999,eval_count:999},
      {done:true,prompt_eval_count:13,prompt_eval_cached_count:5,eval_count:7,arbitrary:fixtureKey}];
    const fetch=transport(records.map(x=>JSON.stringify(x)).join('\n'),'application/x-ndjson');
    expect(await collect(new OllamaProvider({provider:'ollama',model:'qwen2.5:1.5b'}))).toEqual([text(),counted()]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(String(fetch.mock.calls[0][0])).toBe('http://localhost:11434/api/chat');
  });
  it('Ollama trailing records and truncated or nonnumeric terminal usage cannot publish a completed count',async()=>{
    transport([ollamaText,{done:true,prompt_eval_count:13,eval_count:7},ollamaText].map(x=>JSON.stringify(x)).join('\n'),'application/x-ndjson');
    const chunks:StreamChunk[]=[];
    const provider=new OllamaProvider({provider:'ollama',model:'qwen2.5:1.5b'});
    await expect((async()=>{for await(const chunk of provider.chat(messages))chunks.push(chunk);})()).rejects.toThrow('Unexpected data after');
    expect(chunks).toEqual([text()]);
    transport([ollamaText,{done:true,prompt_eval_count:13,eval_count:'7'}].map(x=>JSON.stringify(x)).join('\n'),'application/x-ndjson');
    expect(await collect(provider)).toEqual([text()]);
    transport(JSON.stringify({done:true,prompt_eval_count:13,eval_count:0}),'application/x-ndjson');
    expect(await collect(provider)).toEqual([]);
  });
  it('validates exact safe numeric pairs including measured zero; no invented missing, overflow, arbitrary extras or inconsistent fields',()=>{
    for(const bad of [null,undefined,-1,NaN,Infinity,1.5,'7',Number.MAX_SAFE_INTEGER+1]) {
      expect(completedTokenUsage(bad,3)).toBeUndefined();expect(completedTokenUsage(3,bad)).toBeUndefined();
    }
    expect(completedTokenUsage(Number.MAX_SAFE_INTEGER,1)).toBeUndefined();
    expect(completedTokenUsage(0,0)).toEqual({prompt:0,completion:0,total:0,source:'provider-reported'});
    expect(checkedProviderUsage({prompt:13,completion:7,total:20,source:'provider-reported',secret:fixtureKey})).toEqual(completedTokenUsage(13,7));
    expect(checkedProviderUsage({prompt:13,completion:7,total:20,source:'estimate'})).toBeUndefined();
    expect(checkedProviderUsage({prompt:13,completion:7,source:'provider-reported'})).toBeUndefined();
  });
});

describe('scope-bound success-only usage publication and deduplication',()=>{
  const noop=async()=>{};
  const provider=(...parts:StreamChunk[]):ModelProvider=>({async *chat(){yield* parts;}});
  it('publishes once for each completed call without reselecting the provider or forwarding raw metadata',async()=>{
    const onUsage=vi.fn(),choose=vi.fn(),fallback=vi.fn();
    const selected=createRunProvider([{label:'exact',create:()=>provider(text(),counted())},{label:'backup',create:fallback}],new AbortController().signal,choose,noop,()=>{},onUsage);
    expect(await collect(selected)).toEqual([text(),counted()]);
    expect(await collect(selected)).toEqual([text(),counted()]);
    expect(onUsage.mock.calls).toEqual([[completedTokenUsage(13,7),0],[completedTokenUsage(13,7),0]]);
    expect(choose).toHaveBeenCalledOnce();expect(fallback).not.toHaveBeenCalled();
  });
  it('does not count duplicated, early or malformed usage; old valid text remains usable',async()=>{
    for(const chunks of [[text(),counted(),counted()],[counted(),text()],[text(),counted(),text('late')],
      [text(),{type:'usage',usage:{prompt:0,completion:0,total:1,source:'provider-reported'}} as StreamChunk]]){
      const onUsage=vi.fn();
      const p=createRunProvider([{label:'exact',create:()=>provider(...chunks)}],new AbortController().signal,noop,noop,()=>{},onUsage);
      expect((await collect(p)).filter(c=>c.type==='usage')).toEqual([]);
      expect(onUsage).not.toHaveBeenCalled();
    }
  });
  it('no text or first provider failure cannot attribute a count to the fallback',async()=>{
    const onUsage=vi.fn(),onFailure=vi.fn();
    const p=createRunProvider([{label:'failed',create:()=>provider(counted(99,99))},
      {label:'backup',create:()=>provider(text(),counted(2,3))}],new AbortController().signal,noop,onFailure,()=>{},onUsage);
    expect(await collect(p)).toEqual([text(),counted(2,3)]);
    expect(onUsage.mock.calls).toEqual([[completedTokenUsage(2,3),1]]);expect(onFailure).toHaveBeenCalledExactlyOnceWith(0);
  });
  it('trailing stream error, cancellation or revoked request cannot publish partial usage',async()=>{
    for(const failure of ['error','abort','revoke']){
      const ac=new AbortController();let valid=true;
      const onUsage=vi.fn(),backup=vi.fn();
      const p=createRunProvider([{label:'exact',create:()=>({async *chat(){
        yield text();yield counted();
        if(failure==='abort')ac.abort();else if(failure==='revoke')valid=false;else throw Error('bad stream');
      }})},{label:'backup',create:backup}],ac.signal,noop,noop,()=>{if(!valid)throw Error('revoked');},onUsage);
      await expect(collect(p)).rejects.toThrow();
      expect(onUsage).not.toHaveBeenCalled();expect(backup).not.toHaveBeenCalled();
    }
  });
  it('an unavailable metrics sink never restarts the provider or changes completed text',async()=>{
    const backup=vi.fn();
    const p=createRunProvider([{label:'exact',create:()=>provider(text(),counted())},{label:'backup',create:backup}],
      new AbortController().signal,noop,noop,()=>{},()=>{throw Error('metrics sink unavailable');});
    expect(await collect(p)).toEqual([text(),counted()]);expect(backup).not.toHaveBeenCalled();
  });
  it('accepts only the first validated sequence in that run/session, not identical bridge duplicates or unmarked estimates',()=>{
    const scope={runId:'run',sessionId:'session'};
    const attempt:ScopedAgentEvent={...scope,type:'orchestrator_event',eventType:'task_delegated',agentId:'model-fallback',
      data:{provider:'ollama',model:'qwen2.5:1.5b',apiFeeBasis:'verified-loopback-ollama',attempt:1,totalCandidates:1}};
    const one:ScopedAgentEvent={...scope,type:'token_usage',prompt:13,completion:7,total:20,usageSource:'provider-reported',usageAttempt:1,usageSequence:1};
    const invalid:ScopedAgentEvent={...scope,type:'token_usage',prompt:13,completion:7,total:20,usageAttempt:1,usageSequence:2};
    const two:ScopedAgentEvent={...one,usageSequence:2};
    const other:ScopedAgentEvent={...one,runId:'other'};
    const events=[attempt,one,one,{...one},invalid,two,other];
    expect(recordedProviderUsageAt(events,one,1)).toMatchObject({provider:'ollama',model:'qwen2.5:1.5b',promptTokens:13,completionTokens:7,tokenCountBasis:'provider-reported'});
    expect(recordedProviderUsageAt(events,one,2)).toBeUndefined();
    expect(recordedProviderUsageAt(events,events[3],3)).toBeUndefined();
    expect(recordedProviderUsageAt(events,invalid,4)).toBeUndefined();
    expect(recordedProviderUsageAt(events,two,5)).toBeDefined();
    expect(recordedProviderUsageAt(events,other,6)).toBeUndefined();
    expect(checkedUsageEvent({...one,usageSequence:0})).toBeUndefined();
    expect(checkedUsageEvent({...one,usageAttempt:0})).toBeUndefined();
    expect(normalizeAgentEvent(one,'session').detail).toBe('Provider-reported: 20 tokens');
    expect(normalizeAgentEvent(invalid,'session').detail).toBe('No verified token counts recorded.');
    expect(buildSessionIndexContent(undefined,[],[normalizeAgentEvent(one,'session')])).toBe('');
  });
  it('rejects the reproduced failed A and delayed A after fallback B; malformed earlier metadata cannot consume valid B',()=>{
    const scope={runId:'exact-run',sessionId:'exact-session'};
    const attempt=(ordinal:number,provider:string,total=2):ScopedAgentEvent=>({...scope,type:'orchestrator_event',eventType:'task_delegated',
      agentId:'model-fallback',data:{provider,model:'fixture',apiFeeBasis:'unpriced',attempt:ordinal,totalCandidates:total}});
    const failure=(ordinal:number,total=2):ScopedAgentEvent=>({...scope,type:'orchestrator_event',eventType:'sub_agent_failed',
      agentId:'model-fallback',data:{attempt:ordinal,totalCandidates:total}});
    const usage=(ordinal:number,sequence:number,prompt=13,completion=7):ScopedAgentEvent=>({...scope,type:'token_usage',
      prompt,completion,total:prompt+completion,usageSource:'provider-reported',usageAttempt:ordinal,usageSequence:sequence});
    const a=attempt(1,'openai'),failedA=failure(1),b=attempt(2,'google'),lateA=usage(1,1),validB=usage(2,1);
    const failed=[a,failedA,lateA];
    expect(recordedProviderUsageAt(failed,lateA,2)).toBeUndefined();
    const fallback=[a,failedA,b,lateA,validB];
    expect(recordedProviderUsageAt(fallback,lateA,3)).toBeUndefined();
    expect(recordedProviderUsageAt(fallback,validB,4)).toMatchObject({provider:'google',promptTokens:13,completionTokens:7});
    expect(scopedProviderUsageTotals(fallback)).toEqual({prompt:13,completion:7});
    const duplicate=[...fallback,validB,{...validB}];
    expect(recordedProviderUsageAt(duplicate,validB,5)).toBeUndefined();
    expect(recordedProviderUsageAt(duplicate,duplicate[6],6)).toBeUndefined();
    const later=usage(2,3,1,2),reordered=usage(2,2,9,9);
    const reorderedEvents=[...duplicate,later,reordered];
    expect(recordedProviderUsageAt(reorderedEvents,later,7)).toBeDefined();
    expect(recordedProviderUsageAt(reorderedEvents,reordered,8)).toBeUndefined();
    expect(scopedProviderUsageTotals(reorderedEvents)).toEqual({prompt:14,completion:9});
    // The normal run never falls back after any completed text was accepted.
    const forbidden=[a,usage(1,1),failedA,b,validB];
    expect(recordedProviderUsageAt(forbidden,validB,4)).toBeUndefined();
    const badTransitions=[
      [attempt(2,'google'),validB],
      [a,b,validB],
      [a,failure(2),b,validB],
      [a,failedA,attempt(2,'google',3),validB],
      [a,failedA,b,{...scope,type:'error',message:'done'} as ScopedAgentEvent,validB],
      [a,failedA,b,{...scope,type:'final_answer',content:'done'} as ScopedAgentEvent,validB],
      [a,{...failedA,data:undefined},b,validB],
      [a,failedA,b,{...validB,usageAttempt:undefined} as ScopedAgentEvent],
    ];
    for(const list of badTransitions) expect(recordedProviderUsageAt(list,list.at(-1)!,list.length-1)).toBeUndefined();
    const other={...failure(2),runId:'unrelated-run'};
    const goodWithOther=[a,failedA,b,other,validB];
    expect(recordedProviderUsageAt(goodWithOther,validB,4)).toBeDefined();
    const zero=usage(2,2,0,0);
    expect(scopedProviderUsageTotals([a,failedA,b,zero])).toEqual({prompt:0,completion:0});
    expect(scopedProviderUsageTotals(failed)).toEqual({prompt:null,completion:null});
    const huge=usage(2,1,Number.MAX_SAFE_INTEGER,0),extra=usage(2,2,1,2);
    expect(scopedProviderUsageTotals([a,failedA,b,huge,extra])).toEqual({prompt:null,completion:2});
  });

});
