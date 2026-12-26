import { describe, expect, it, vi } from 'vitest';
import { checkModelSetup, modelChoiceNotice } from '../../src/components/settings/checkModelSetup';
import { resolveCloudCredentialEndpoint } from '../../src/providers/cloudCredentialEndpoint';

describe('model selection disclosure', () => {
  it.each(['anthropic','openai','google','saved-unsupported-provider'])('does not infer capability from a cloud or saved provider (%s)', provider => {
    expect(modelChoiceNotice(provider)).toBe('Model choice only. The default agent uses text chat and its own approved tool flow, not provider-native vision or function calling. Context limits, provider availability, and account/model access have not been verified.');
  });
  it('leaves the existing Ollama catalog and selected-tag status separate', () => {
    expect(modelChoiceNotice('ollama')).toBeUndefined();
  });
});

describe('offline primary model configuration checks', () => {
  it('distinguishes a stored key from access to a model or a working connection', async () => {
    const hasKey = vi.fn().mockResolvedValue(true);
    const result = await checkModelSetup('anthropic', 'example-model', hasKey);
    expect(hasKey).toHaveBeenCalledExactlyOnceWith('anthropic');
    expect(result.ready).toBe(true);
    expect(result.message).toContain('have not been tested');
  });

  it('reports a missing readable credential', async () => {
    const result = await checkModelSetup('openai', 'example-model', async () => false);
    expect(result.ready).toBe(false);
    expect(result.message).toContain('No readable API key');
  });

  it('does not expose exception text from a failed vault', async () => {
    const result = await checkModelSetup('google', 'example-model', async () => {
      throw Error('synthetic-private-key-marker');
    });
    expect(result.ready).toBe(false);
    expect(result.message).toContain('not contacted');
    expect(result.message).not.toContain('synthetic-private-key-marker');
  });

  it('does not check a key or claim model installation for Ollama', async () => {
    const hasKey = vi.fn();
    const result = await checkModelSetup('ollama', 'local-test', hasKey);
    expect(result.ready).toBe(true);
    expect(result.message).toContain('installation were not checked');
    expect(hasKey).not.toHaveBeenCalled();
  });

  it.each([['unknown', 'model'], ['openai', ' ']])('rejects incomplete settings before touching storage (%s)', async (provider, model) => {
    const hasKey = vi.fn();
    expect((await checkModelSetup(provider, model, hasKey)).ready).toBe(false);
    expect(hasKey).not.toHaveBeenCalled();
  });
});

describe('model setup shares the runtime cloud endpoint guard',()=>{
  const canonical='https://api.openai.com/v1';
  it.each([
    {bound:'https://old.invalid',legacy:'https://old.invalid',defaultEndpoint:canonical},
    {bound:undefined,legacy:'https://old.invalid',defaultEndpoint:canonical},
    {bound:'https://synthetic:PRIVATE_CANARY@api.openai.com/v1',defaultEndpoint:canonical},
    {bound:{value:'PRIVATE_CANARY'},defaultEndpoint:canonical},
    {defaultEndpoint:'https://old.invalid'},
  ])('rejects an invalid or unconfirmed destination before even checking synthetic key presence',async endpoint=>{
    const hasKey=vi.fn().mockResolvedValue(true);
    expect(()=>resolveCloudCredentialEndpoint('openai',endpoint.bound,endpoint.legacy,endpoint.defaultEndpoint)).toThrow();
    const answer=await checkModelSetup('openai','fixture-model',hasKey,endpoint);
    expect(answer.ready).toBe(false); expect(hasKey).not.toHaveBeenCalled();
    expect(answer.message).toContain('No provider or keychain was contacted.');
    expect(answer.message).not.toContain('PRIVATE_CANARY');
    expect(answer.message).not.toContain('old.invalid');
  });
  it('allows official scoped configuration, without implying working inference',async()=>{
    const hasKey=vi.fn().mockResolvedValue(true);
    const endpoint={bound:canonical+'/',legacy:'https://old.invalid',defaultEndpoint:canonical};
    expect(resolveCloudCredentialEndpoint('openai',endpoint.bound,endpoint.legacy,endpoint.defaultEndpoint)).toBe(canonical);
    expect(await checkModelSetup('openai','fixture-model',hasKey,endpoint)).toMatchObject({ready:true,message:expect.stringContaining('have not been tested')});
    expect(hasKey).toHaveBeenCalledExactlyOnceWith('openai');
  });
});
