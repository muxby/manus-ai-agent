import { describe, expect, it, vi } from 'vitest';
import { checkModelSetup } from '../../src/components/settings/checkModelSetup';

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
