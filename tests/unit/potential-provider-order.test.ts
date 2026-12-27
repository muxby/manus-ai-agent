import { describe, expect, it } from 'vitest';
import { potentialProviderOrder } from '../../src/components/settings/potentialProviderOrder';

describe('read-only potential provider order from the displayed preferences', () => {
  it('shows the actual primary once and keeps only the first supported occurrence of each saved fallback', () => {
    const saved = Object.freeze(['google', 'openai', 'anthropic', 'google', 'fixture-unsupported', 'ollama']);
    expect(potentialProviderOrder('openai', saved)).toEqual(['openai', 'google', 'anthropic', 'ollama']);
    expect(potentialProviderOrder('google', saved)).toEqual(['google', 'openai', 'anthropic', 'ollama']);
    expect(potentialProviderOrder('anthropic', saved)).toEqual(['anthropic', 'google', 'openai', 'ollama']);
    expect(saved).toEqual(['google', 'openai', 'anthropic', 'google', 'fixture-unsupported', 'ollama']);
  });

  it('never presents a second potential provider for a local Ollama primary', () => {
    const saved = Object.freeze(['openai', 'google', 'ollama', 'anthropic']);
    expect(potentialProviderOrder('ollama', saved)).toEqual(['ollama']);
    expect(saved).toEqual(['openai', 'google', 'ollama', 'anthropic']);
  });

  it('does not silently replace an unknown primary or display an unsupported saved value', () => {
    expect(potentialProviderOrder('fixture-unsupported', ['openai'])).toBeNull();
    expect(potentialProviderOrder(undefined, ['google'])).toBeNull();
    expect(potentialProviderOrder('openai', ['OPENAI', '', null, {}, 'google'])).toEqual(['openai', 'google']);
  });

  it('uses primary alone for an empty or non-array preference, matching the current runner default', () => {
    for (const saved of [[], null, undefined, 'google', {value:'google'}]) {
      expect(potentialProviderOrder('anthropic', saved)).toEqual(['anthropic']);
      expect(potentialProviderOrder('ollama', saved)).toEqual(['ollama']);
    }
  });
});
