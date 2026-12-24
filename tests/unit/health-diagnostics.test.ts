import { describe, expect, it } from 'vitest';
import { credentialPresenceSummary, probeDisposableStorage, recordedCredentialPresence } from '../../src/lib/healthDiagnostics';

describe('health credential metadata, not a credential test',()=>{
  it('distinguishes unopened settings from confirmed absence',()=>{
    expect(recordedCredentialPresence({})).toEqual({saved:0,missing:0,unavailable:0,unchecked:3});
    expect(recordedCredentialPresence({openai:{saved:false},anthropic:{saved:false},google:{saved:false}})).toEqual({saved:0,missing:3,unavailable:0,unchecked:0});
    expect(credentialPresenceSummary({})).toContain('3 not checked');
    expect(credentialPresenceSummary({})).not.toContain('No cloud keys configured');
  });
  it('counts supported slots only and distinguishes a failed vault check',()=>{
    const mixed={openai:{saved:true},anthropic:{saved:false},google:{saved:false,unavailable:true},ollama:{saved:false},mistral:{saved:true,key:'SYNTHETIC_NEVER_DISPLAY'}};
    expect(recordedCredentialPresence(mixed)).toEqual({saved:1,missing:1,unavailable:1,unchecked:0});
    expect(credentialPresenceSummary(mixed)).toContain('1 reported saved, 1 reported missing, 1 unavailable, 0 not checked');
    expect(credentialPresenceSummary(mixed)).not.toContain('SYNTHETIC_NEVER_DISPLAY');
    expect(recordedCredentialPresence({openai:{saved:true,unavailable:true},google:{saved:'yes'}})).toEqual({saved:0,missing:0,unavailable:1,unchecked:2});
  });
  it('does not use inherited or malformed metadata',()=>{
    expect(recordedCredentialPresence(Object.create({openai:{saved:true}}))).toEqual({saved:0,missing:0,unavailable:0,unchecked:3});
    expect(recordedCredentialPresence(null)).toEqual({saved:0,missing:0,unavailable:0,unchecked:3});
  });
});

describe('health local storage marker only (synthetic in-memory storage)',()=>{
  const marker='manus-health-check-fixture';
  const transcript='synthetic-transcript-key';
  const fixture=()=>{
    const data=new Map([[transcript,'PRIVATE_SYNTHETIC_NOT_READ']]);
    const reads:string[]=[]; const writes:string[]=[]; const removals:string[]=[];
    const storage={getItem:(key:string)=>{reads.push(key);return data.get(key)??null;},setItem:(key:string,value:string)=>{writes.push(key);data.set(key,value);},removeItem:(key:string)=>{removals.push(key);data.delete(key);}};
    return {data,reads,writes,removals,storage};
  };
  it('reads/writes/removes only its unique marker and verifies cleanup',()=>{
    const {data,reads,writes,removals,storage}=fixture();
    expect(probeDisposableStorage(storage,()=> 'fixture')).toBe(true);
    expect(reads).toEqual([marker,marker,marker]); expect(writes).toEqual([marker]); expect(removals).toEqual([marker]);
    expect(data).toEqual(new Map([[transcript,'PRIVATE_SYNTHETIC_NOT_READ']]));
  });
  it('never overwrites a pre-existing probe key',()=>{
    const {data,reads,writes,removals,storage}=fixture(); data.set(marker,'old value');
    expect(probeDisposableStorage(storage,()=> 'fixture')).toBe(false);
    expect(reads).toEqual([marker]); expect(writes).toEqual([]); expect(removals).toEqual([]); expect(data.get(marker)).toBe('old value');
  });
  it('reports failed write, readback or cleanup, not a successful diagnostic',()=>{
    const a=fixture(); a.storage.setItem=()=>{throw Error('synthetic denial');};
    expect(probeDisposableStorage(a.storage,()=> 'fixture')).toBe(false);
    expect(a.data.has(marker)).toBe(false);
    const b=fixture(); const originalRead=b.storage.getItem; let reads=0;
    b.storage.getItem=key=>++reads===2?null:originalRead(key);
    expect(probeDisposableStorage(b.storage,()=> 'fixture')).toBe(false); expect(b.data.has(marker)).toBe(false);
    const c=fixture(); c.storage.removeItem=()=>{};
    expect(probeDisposableStorage(c.storage,()=> 'fixture')).toBe(false);
    const d=fixture(); d.storage.removeItem=()=>{throw Error('synthetic refusal');};
    expect(probeDisposableStorage(d.storage,()=> 'fixture')).toBe(false);
  });
});
