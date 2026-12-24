import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkOllamaAvailability, discoverOllamaModels, discoverOllamaCatalog, localOllamaEndpoint, providerAccessPoint, resolveOllamaEndpointChoice, selectedOllamaTag, OllamaProbeOwner, ollamaCatalogMessage, availabilityFromCatalog, availabilityFromCatalogFailure, OllamaCatalogError } from '../../src/providers/localOllama';

describe('local Ollama endpoints', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('normalizes loopback addresses without picking a different server', () => {
    expect(localOllamaEndpoint()).toBe('http://localhost:11434');
    expect(localOllamaEndpoint(' http://127.0.0.1:12011/ ')).toBe('http://127.0.0.1:12011');
    expect(localOllamaEndpoint('https://[::1]:11434')).toBe('https://[::1]:11434');
  });

  it('does not probe non-local hosts, send credentials, or follow redirects', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({
      models: [{name: ' qwen2.5:1.5b '}, {model: 'qwen2.5:1.5b'}, null, {name: 2}, {name: 'other:1b'}],
    })));
    vi.stubGlobal('fetch', request);
    await expect(discoverOllamaModels('http://example.invalid:11434')).rejects.toThrow('loopback URL');
    expect(request).not.toHaveBeenCalled();
    await expect(discoverOllamaModels('http://127.0.0.1:12011')).resolves.toEqual(['qwen2.5:1.5b', 'other:1b']);
    expect(request).toHaveBeenCalledWith('http://127.0.0.1:12011/api/tags',
      expect.objectContaining({credentials: 'omit', redirect: 'error'}));
  });

  it('distinguishes installed, missing, unavailable, and bad local settings', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({models:[{name:'qwen2.5:latest'},{name:'qwen2.5:1.5b'}]})));
    vi.stubGlobal('fetch', request);
    expect((await checkOllamaAvailability('http://localhost:11434','qwen2.5')).kind).toBe('available');
    expect((await checkOllamaAvailability('http://localhost:11434','qwen2.5:1.5b')).kind).toBe('available');
    expect((await checkOllamaAvailability('http://localhost:11434','qwen2.5:3b')).kind).toBe('not-installed');
    request.mockRejectedValueOnce(Error('Connection refused'));
    expect((await checkOllamaAvailability('http://localhost:11434','qwen2.5')).kind).toBe('unreachable');
    expect((await checkOllamaAvailability('https://example.invalid','qwen2.5')).kind).toBe('invalid-endpoint');
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('validates provider setting URLs without a network request', () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    expect(providerAccessPoint('https://api.openai.com/v1/', 'openai')).toBe('https://api.openai.com/v1');
    expect(() => providerAccessPoint('http://someone:password@localhost', 'ollama')).toThrow();
    expect(() => providerAccessPoint('http://example.invalid', 'openai')).toThrow('Use HTTPS');
    expect(() => providerAccessPoint('https://localhost?key=private', 'google')).toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it('requires the same provider-scoped access point before any local check',()=>{
    const transport=vi.fn();vi.stubGlobal('fetch',transport);
    expect(resolveOllamaEndpointChoice(undefined,undefined)).toEqual({ok:true,endpoint:'http://localhost:11434'});
    expect(resolveOllamaEndpointChoice(undefined,'http://127.0.0.1:12011').ok).toBe(false);
    expect(resolveOllamaEndpointChoice(undefined,'http://localhost:11434/').ok).toBe(false);
    expect(resolveOllamaEndpointChoice('http://127.0.0.1:12011/','http://localhost:11434')).toEqual({ok:true,endpoint:'http://127.0.0.1:12011'});
    expect(resolveOllamaEndpointChoice('https://another.invalid',undefined).ok).toBe(false);
    expect(resolveOllamaEndpointChoice({unexpected:true},undefined).ok).toBe(false);
    expect(selectedOllamaTag(' local:qwen2.5:1.5b ')).toBe('qwen2.5:1.5b');
    expect(selectedOllamaTag('local:local:other')).toBeUndefined();
    expect(selectedOllamaTag('model\u202E')).toBeUndefined();
    expect(transport).not.toHaveBeenCalled();
  });

  it('filters explicit remote metadata and documented cloud tag suffixes without opening any remote host',async()=>{
    const remoteHost='https://synthetic-remote.invalid';
    const transport=vi.fn(async(_url:RequestInfo|URL)=>new Response(JSON.stringify({models:[
      {name:'fixture:latest',remote_model:'',remote_host:''},
      {name:'proxy:latest',remote_model:'synthetic',remote_host:remoteHost},
      {name:'proxy'}, // duplicate alias cannot erase the proxy marker
      {name:'other:latest',remote_host:{malformed:true}},
      {name:'fixture-cloud:cloud'},{name:'tag:10b-CLOUD'},
      {name:'qwen2.5:1.5b'},
    ]})));
    vi.stubGlobal('fetch',transport);
    const catalog=await discoverOllamaCatalog('http://127.0.0.1:12011');
    expect(catalog.tags).toEqual(['fixture:latest','qwen2.5:1.5b']);
    expect(catalog.remoteTags).toEqual(['proxy:latest','proxy','other:latest','fixture-cloud:cloud','tag:10b-CLOUD']);
    expect(ollamaCatalogMessage(catalog)).toContain('explicitly remote/cloud-backed tag(s) excluded');
    expect(ollamaCatalogMessage(catalog)).toContain('On-device inference was not verified');
    const blocked=await checkOllamaAvailability('http://127.0.0.1:12011','proxy');
    expect(blocked.kind).toBe('remote-tag');
    expect(blocked.message).not.toContain(remoteHost);
    expect((await checkOllamaAvailability('http://127.0.0.1:12011','tag:10b-CLOUD')).kind).toBe('remote-tag');
    const listed=await checkOllamaAvailability('http://127.0.0.1:12011','fixture');
    expect(listed.kind).toBe('available');
    expect(listed.message).toContain('lists model tag fixture');
    expect(listed.message).toContain('on-device execution was not verified');
    expect(listed.message).not.toContain('is installed');
    expect(transport.mock.calls.map(([url])=>url)).toEqual(Array(4).fill('http://127.0.0.1:12011/api/tags'));
  });

  it('does not probe a missing or invalid selected tag; cloud-only catalogs remain distinguishable',async()=>{
    const transport=vi.fn(async()=>new Response(JSON.stringify({models:[{name:'fixture:cloud',remote_model:'synthetic'}]})));
    vi.stubGlobal('fetch',transport);
    expect((await checkOllamaAvailability('http://localhost:11434','  ')).kind).toBe('invalid-model');
    expect((await checkOllamaAvailability('http://localhost:11434','local:local:bad')).kind).toBe('invalid-model');
    expect(transport).not.toHaveBeenCalled();
    expect(await discoverOllamaModels('http://localhost:11434')).toEqual([]);
    expect((await checkOllamaAvailability('http://localhost:11434','fixture:cloud')).kind).toBe('remote-tag');
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('invalidates stale async probes and never finishes another owner',()=>{
    const probes=new OllamaProbeOwner();
    const old=probes.begin();expect(probes.current(old)).toBe(true);expect(probes.busy).toBe(true);
    const next=probes.begin();expect(old.signal.aborted).toBe(true);expect(probes.current(old)).toBe(false);
    probes.finish(old);expect(probes.current(next)).toBe(true);
    probes.cancel();expect(next.signal.aborted).toBe(true);expect(probes.busy).toBe(false);
    const last=probes.begin();probes.finish(last);expect(probes.busy).toBe(false);
  });

  it('lists an ordinary Llama tag but excludes even malformed affirmative proxy markers',async()=>{
    const transport=vi.fn(async()=>new Response(JSON.stringify({models:[
      {name:'llama3.2:latest',remote_model:'',remote_host:''},
      {name:'whitespace:latest',remote_model:'  '},
      {name:'explicit:120b-cloud'},
    ]})));
    vi.stubGlobal('fetch',transport);
    const catalog=await discoverOllamaCatalog('http://localhost:11434');
    expect(catalog.tags).toEqual(['llama3.2:latest']);
    expect(catalog.remoteTags).toEqual(['whitespace:latest','explicit:120b-cloud']);
    expect((await checkOllamaAvailability('http://localhost:11434','llama3.2')).kind).toBe('available');
    expect((await checkOllamaAvailability('http://localhost:11434','whitespace')).kind).toBe('remote-tag');
    expect(transport).toHaveBeenCalledTimes(3);
  });
});


describe('one catalog result can replace a selected model availability check without transport',()=>{
  const selected='fixture';
  it('maps current listed, absent and remote tags consistently',()=>{
    const request=vi.fn(); vi.stubGlobal('fetch',request);
    try{
      expect(availabilityFromCatalog({tags:['fixture:latest'],remoteTags:[]},selected).kind).toBe('available');
      expect(availabilityFromCatalog({tags:[],remoteTags:[]},selected).kind).toBe('not-installed');
      expect(availabilityFromCatalog({tags:['fixture:latest'],remoteTags:['fixture:latest']},selected).kind).toBe('remote-tag');
      expect(availabilityFromCatalog({tags:['fixture:latest'],remoteTags:[]},'local:local:bad').kind).toBe('invalid-model');
      expect(availabilityFromCatalogFailure('http://localhost:11434',new OllamaCatalogError('Synthetic invalid list')).kind).toBe('invalid-response');
      const failure=availabilityFromCatalogFailure('http://localhost:11434',new Error('PRIVATE_CANARY'));
      expect(failure.kind).toBe('unreachable'); expect(failure.message).not.toContain('PRIVATE_CANARY');
      expect(request).not.toHaveBeenCalled();
    }finally{vi.unstubAllGlobals();}
  });
});
