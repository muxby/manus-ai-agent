import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkOllamaAvailability, discoverOllamaModels, localOllamaEndpoint, providerAccessPoint } from '../../src/providers/localOllama';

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
});
