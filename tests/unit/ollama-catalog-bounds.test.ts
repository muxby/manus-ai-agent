import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverOllamaModels, checkOllamaAvailability } from '../../src/providers/localOllama';

const local = 'http://127.0.0.1:11434';
const enc = new TextEncoder(), limit = 1_048_576;
const sample = 'fictional-private-fixture';
const list = (models:unknown[]) => JSON.stringify({models});
const sampleDoc=list([{name:'qwen2.5:1.5b'}]);
const stub = (create:() => Response) => {
  const fetch=vi.fn(create); vi.stubGlobal('fetch',fetch);return fetch;
};
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('bounded local model discovery',()=>{
  it('accepts exact byte, entry and name boundaries without fetching another page',async()=>{
    const names=Array.from({length:512},(_,i)=>'q'.repeat(252)+String(i).padStart(4,'0'));
    const raw=list(names.map(name=>({name}))).padEnd(limit,' ');
    const fetch=stub(()=>new Response(raw)); expect(await discoverOllamaModels(local)).toEqual(names);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(local+'/api/tags',expect.objectContaining({cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'}));
  });
  it.each([undefined,'12',String(limit+1)])('rejects over-budget content and cancels, even with content-length %s',async(length)=>{
    const cancel=vi.fn(),chunk=new Uint8Array(16384);
    const body=new ReadableStream<Uint8Array>({pull(c){c.enqueue(chunk);},cancel});
    stub(()=>new Response(body,{headers:length?{'content-length':length}:undefined}));
    await expect(discoverOllamaModels(local)).rejects.toThrow('exceeds the discovery limit');
    expect(cancel).toHaveBeenCalledOnce();expect(body.locked).toBe(false);
  });
  it('budgets decoded bytes, not UTF-16 character count',async()=>{
    const raw=list([{name:'local',detail:'é'.repeat(limit/2)}]); expect(raw.length).toBeLessThan(limit);
    stub(()=>new Response(raw));
    await expect(discoverOllamaModels(local)).rejects.toThrow('exceeds the discovery limit');
  });
  it.each([
    [list(Array.from({length:513},()=>({name:'same'}))),'exceeds the discovery limit'],
    [list([{name:'a'.repeat(257)}]),'invalid model list'],
    [list([{name:'qwen\u202ehidden'}]),'invalid model list'],
    [list([{name:'qwen\n'+sample}]),'invalid model list'],
    [list([{},null]),'invalid model list'],
    ['{"models": ['+sample,'invalid model list'],
  ])('reports invalid catalog without classifying a model as missing (%#)',async(raw,error)=>{
    const fetch=stub(()=>new Response(raw));const result=await checkOllamaAvailability(local,'qwen');
    expect(result.kind).toBe('invalid-response');expect(result.message).toContain(error);
    expect(result.message).not.toContain(sample);expect(fetch).toHaveBeenCalledOnce();
  });
  it('preserves a valid split UTF-8 name and ignores duplicate names',async()=>{
    const raw=enc.encode(list([{name:' mü/alpha:latest '},{name:'',model:'mü/alpha:latest'}]));
    const stream=new ReadableStream({start(c){for(const b of raw)c.enqueue(Uint8Array.of(b));c.close();}});
    stub(()=>new Response(stream));await expect(discoverOllamaModels(local)).resolves.toEqual(['mü/alpha:latest']);
  });
  it('rejects invalid UTF-8 without echoing bytes or displaying a partial inventory',async()=>{
    stub(()=>new Response(Uint8Array.of(255)));
    await expect(discoverOllamaModels(local)).rejects.toThrow('invalid model list');
  });
  it('a caller abort interrupts pending body reads; a pre-aborted call never fetches',async()=>{
    const ac=new AbortController(); const cancel=vi.fn(); const started=Promise.withResolvers<void>();
    const body=new ReadableStream({pull(){started.resolve();},cancel});
    const fetch=stub(()=>new Response(body));const work=discoverOllamaModels(local,ac.signal);
    await started.promise; await Promise.resolve();ac.abort();
    await expect(work).rejects.toMatchObject({name:'AbortError'});expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);await expect(discoverOllamaModels(local,ac.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('the six second deadline also applies after headers when the server stops sending bytes',async()=>{
    const ac=new AbortController();const timer=vi.spyOn(AbortSignal,'timeout').mockReturnValue(ac.signal);
    const c=vi.fn();const body=new ReadableStream({start(ctrl){ctrl.enqueue(enc.encode(sampleDoc.slice(0,6)));},cancel:c});
    stub(()=>new Response(body));const work=discoverOllamaModels(local);await Promise.resolve();await Promise.resolve();
    ac.abort(new DOMException('Timed out','TimeoutError'));await expect(work).rejects.toMatchObject({name:'TimeoutError'});
    expect(timer).toHaveBeenCalledWith(6000);expect(c).toHaveBeenCalledOnce();expect(body.locked).toBe(false);
  });
});
