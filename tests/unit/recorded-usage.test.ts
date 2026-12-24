import { describe, expect, it, vi } from 'vitest';
import type { ScopedAgentEvent } from '../../src/agent-core/runScope';
import type { CostRecord } from '../../src/store/useCostStore';
import { apiFeeBasisForAttempt, apiFeeLabel, normalizeApiFeeBasis, recordedProviderAt, recordTokenBasis, scopedUsageRecords, summarizeUsage, selectedSessionUsage, savedTokenLabel, validTokenCount } from '../../src/lib/recordedUsage';

const verified = {
  selectedProvider:'ollama', attemptProvider:'ollama',
  configuredEndpoint:'http://127.0.0.1:11434',validatedEndpoint:'http://127.0.0.1:11434',
  availabilityConfirmed:true,onlyCandidate:true,
} as const;

describe('fee provenance comes only from verified literal-loopback local runs',()=>{
  it.each([
    ['http://localhost:11434','http://localhost:11434'],
    ['http://127.0.0.1:11981/','http://127.0.0.1:11981'],
    ['https://[::1]:11434','https://[::1]:11434'],
    ['http://localhost:80','http://localhost'],
  ])('recognizes exact validated local origin %s', (configuredEndpoint,validatedEndpoint)=>{
    expect(apiFeeBasisForAttempt({...verified,configuredEndpoint,validatedEndpoint})).toBe('verified-loopback-ollama');
  });
  it.each([
    {selectedProvider:'openai'}, {attemptProvider:'openai'}, {availabilityConfirmed:false}, {onlyCandidate:false},
    {configuredEndpoint:'http://localhost.evil.invalid:11434'},
    {configuredEndpoint:'http://remote.invalid:11434',validatedEndpoint:'http://remote.invalid:11434'},
    {configuredEndpoint:'http://127.1:11434'},
    {configuredEndpoint:'http://127.0.0.1:11434/path'},
    {configuredEndpoint:'http://localhost:11434?secret=fixture'},
    {configuredEndpoint:'http://name:password@localhost:11434'},
    {configuredEndpoint:'http://localhost:99999'},
    {configuredEndpoint:undefined}, {configuredEndpoint:''}, {validatedEndpoint:undefined},
    {validatedEndpoint:'http://127.0.0.1:11435'},
  ])('fails closed for unverified attempt %j', override=>{
    expect(apiFeeBasisForAttempt({...verified,...override})).toBe('unpriced');
  });
  it('a marker on another provider or an arbitrary lookalike never conveys a local fee',()=>{
    expect(normalizeApiFeeBasis('openai','verified-loopback-ollama')).toBe('unpriced');
    expect(normalizeApiFeeBasis('ollama','localhost')).toBe('unpriced');
    expect(normalizeApiFeeBasis('ollama',undefined)).toBe('unpriced');
  });
});

const scope = {runId:'r',sessionId:'s'};
function attempt(provider:string, model:string, apiFeeBasis?:unknown, otherScope?:{runId:string;sessionId:string}):ScopedAgentEvent {
  return {...(otherScope??scope),type:'orchestrator_event',eventType:'task_delegated',agentId:'model-fallback',data:{provider,model,apiFeeBasis}};
}
const use:ScopedAgentEvent={...scope,type:'token_usage',prompt:3};
const final:ScopedAgentEvent={...scope,type:'final_answer',content:'ok'};

describe('provider record is exact to the observed run and event order',()=>{
  it('uses preceding provider attempt, never a future fallback or current config',()=>{
    const events=[attempt('ollama','qwen','verified-loopback-ollama'),use,attempt('openai','gpt-four'),final];
    expect(recordedProviderAt(events,use)).toEqual({provider:'ollama',model:'qwen',apiFeeBasis:'verified-loopback-ollama'});
    expect(recordedProviderAt(events,final)).toEqual({provider:'openai',model:'gpt-four',apiFeeBasis:'unpriced'});
  });
  it('ignores another run/session, reviewer event and unknown model',()=>{
    const reviewer:ScopedAgentEvent={...scope,type:'orchestrator_event',eventType:'task_delegated',agentId:'reviewer',data:{provider:'ollama',model:'wrong',apiFeeBasis:'verified-loopback-ollama'}};
    const events=[attempt('ollama','wrong','verified-loopback-ollama',{sessionId:'s',runId:'wrong'}),
      attempt('ollama','wrong','verified-loopback-ollama',{sessionId:'wrong',runId:'r'}),reviewer,use];
    expect(recordedProviderAt(events,use)).toEqual({provider:'unknown',model:'Unknown model',apiFeeBasis:'unpriced'});
    expect(recordedProviderAt([],use)).toMatchObject({provider:'unknown',apiFeeBasis:'unpriced'});
    expect(recordedProviderAt([attempt('ollama','good','verified-loopback-ollama'),attempt('custom','ollama'),use],use)).toMatchObject({provider:'unknown',apiFeeBasis:'unpriced'});
  });
});

const record = (overrides:Partial<CostRecord>={}):CostRecord => ({
  id:'id',sessionId:'s',provider:'ollama',model:'qwen',promptTokens:3,completionTokens:5,
  estimatedCostUsd:89,createdAt:1,...overrides,
});
describe('saved usage is not a bill or a current context fraction',()=>{
  it('legacy local and cloud prices are kept but not treated as verified, even zero',()=>{
    const legacyZero=record({estimatedCostUsd:0});
    const legacyCloud=record({provider:'openai',model:'gpt-4o',estimatedCostUsd:30});
    for (const old of [legacyZero,legacyCloud,record()]) {
      expect(apiFeeLabel(summarizeUsage([old]))).toBe('Not priced');
      expect(recordTokenBasis(old)).toBe('Legacy count; basis unknown');
    }
    expect(apiFeeLabel(summarizeUsage([]))).toBe('Not recorded');
  });
  it('only all-verified loopback records have local zero estimate; any unpriced makes total unpriced',()=>{
    const local=record({apiFeeBasis:'verified-loopback-ollama',estimatedCostUsd:0,tokenCountBasis:'task-answer-estimate'});
    expect(apiFeeLabel(summarizeUsage([local]))).toBe('$0 local estimate');
    expect(recordTokenBasis(local)).toBe('Task/answer text estimate');
    expect(summarizeUsage([local,record({provider:'google'})])).toEqual({
      count:2,localRecords:1,unpricedRecords:1,promptTokens:6,completionTokens:10,tokens:16,missingTokenFields:0,
    });
    expect(apiFeeLabel(summarizeUsage([local,record()]))).toBe('Not priced');
  });
  it('does not treat missing or invalid token counts as measured zeros',()=>{
    for(const n of [null,undefined,-1,1.5,NaN,Infinity,'5',Number.MAX_SAFE_INTEGER+1]) expect(validTokenCount(n)).toBeNull();
    expect(validTokenCount(0)).toBe(0);
    expect(summarizeUsage([]).tokens).toBeNull();
    expect(summarizeUsage([record({promptTokens:null,completionTokens:null})]).tokens).toBeNull();
    expect(summarizeUsage([record({promptTokens:null,completionTokens:5})])).toMatchObject({promptTokens:null,completionTokens:5,tokens:5,missingTokenFields:1});
    expect(summarizeUsage([record({promptTokens:0,completionTokens:0})]).tokens).toBe(0);
    expect(summarizeUsage([record({promptTokens:Number.MAX_SAFE_INTEGER,completionTokens:10})]).tokens).toBeNull();
  });
  it('scopes any display to known current sessions without rewriting historical records',()=>{
    const records=[record(),record({sessionId:'second'}),record({sessionId:'removed',estimatedCostUsd:999})];
    expect(scopedUsageRecords(records,['s','second'],'s')).toEqual([records[0]]);
    expect(scopedUsageRecords(records,['s','second'])).toEqual(records.slice(0,2));
    expect(scopedUsageRecords(records,['s'],'removed')).toEqual([]);
    expect(records[2].estimatedCostUsd).toBe(999);
  });
  it('new records persist an explicit local basis or null fee, preserving untouched legacy entries',async()=>{
    // A disposable in-memory storage only, no real browser profile or network.
    const memory=new Map<string,string>();
    vi.stubGlobal('localStorage',{getItem:(key:string)=>memory.get(key)??null,setItem:(key:string,value:string)=>memory.set(key,value),removeItem:(key:string)=>memory.delete(key)});
    try {
      const {useCostStore}=await import('../../src/store/useCostStore');
      const legacy=record();
      useCostStore.setState({records:[legacy]});
      const { addRecord }=useCostStore.getState();
      addRecord({sessionId:'s',provider:'ollama',model:'qwen',promptTokens:9,completionTokens:3,apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'task-answer-estimate'});
      addRecord({sessionId:'s',provider:'openai',model:'gpt-4o',promptTokens:10,completionTokens:null,apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'provider-reported'});
      addRecord({sessionId:'s',provider:'ollama',model:'qwen',promptTokens:0,completionTokens:2});
      const records=useCostStore.getState().records;
      expect(records[0]).toMatchObject({estimatedCostUsd:null,apiFeeBasis:'unpriced',promptTokens:0});
      expect(records[1]).toMatchObject({estimatedCostUsd:null,apiFeeBasis:'unpriced',completionTokens:null});
      expect(records[2]).toMatchObject({estimatedCostUsd:0,apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'task-answer-estimate'});
      expect(records[3]).toEqual(legacy);
      expect(JSON.parse(memory.get('manus-cost-store')!).state.records[3]).toEqual(legacy);
    } finally {vi.unstubAllGlobals();}
  });
});

describe('workspace saved usage follows the exact selected session, never the active stream',()=>{
  it('attributes only known selected records and reports actual/estimate/legacy basis counts',()=>{
    const records=[
      record({id:'a',tokenCountBasis:'provider-reported',promptTokens:2,completionTokens:3}),
      record({id:'b',tokenCountBasis:'task-answer-estimate',apiFeeBasis:'verified-loopback-ollama',promptTokens:5,completionTokens:7}),
      record({id:'c',provider:'openai',promptTokens:11,completionTokens:13,estimatedCostUsd:999}),
      record({sessionId:'other',promptTokens:9999}),record({sessionId:'orphan',promptTokens:9999}),
    ];
    const usage=selectedSessionUsage(records,['s','other'],'s');
    expect(usage).toEqual({
      hasSelection:true,count:3,localRecords:1,unpricedRecords:2,promptTokens:18,completionTokens:23,tokens:41,
      missingTokenFields:0,knownPromptFields:3,knownCompletionFields:3,reportedRecords:1,estimatedRecords:1,unknownBasisRecords:1,
    });
    expect(apiFeeLabel(usage)).toBe('Not priced');
    expect(records[2].estimatedCostUsd).toBe(999);
  });
  it.each([null,'deleted'])('never falls back to all-session totals for selection %j',selected=>{
    const usage=selectedSessionUsage([record(),record({sessionId:'deleted'})],['s'],selected);
    expect(usage).toMatchObject({hasSelection:false,count:0,tokens:null,knownPromptFields:0,knownCompletionFields:0});
    expect(apiFeeLabel(usage)).toBe('Not recorded');
  });
  it('keeps known partial tokens and unrecorded fields separate; verified local fee remains an estimate',()=>{
    const usage=selectedSessionUsage([record({promptTokens:13,completionTokens:null,apiFeeBasis:'verified-loopback-ollama',tokenCountBasis:'provider-reported'})],['s'],'s');
    expect(usage).toMatchObject({tokens:13,promptTokens:13,completionTokens:null,knownPromptFields:1,knownCompletionFields:0,missingTokenFields:1,reportedRecords:1});
    expect(savedTokenLabel(usage.completionTokens,usage.knownCompletionFields)).toBe('Not recorded');
    expect(apiFeeLabel(usage)).toBe('$0 local estimate');
  });
  it('does not display missing or unrepresentable totals as an observed zero',()=>{
    expect(savedTokenLabel(null,0)).toBe('Not recorded');
    expect(savedTokenLabel(0,1)).toBe('0');
    const overflow=selectedSessionUsage([record({promptTokens:Number.MAX_SAFE_INTEGER,completionTokens:1})],['s'],'s');
    expect(overflow.tokens).toBeNull();
    expect(savedTokenLabel(overflow.tokens,overflow.knownPromptFields+overflow.knownCompletionFields)).toBe('Unavailable total');
    const empty=selectedSessionUsage([],['s'],'s');
    expect(empty).toMatchObject({hasSelection:true,count:0,tokens:null});
  });
});
