import type { ChatOptions, ModelProvider } from './index';
import type { Message, StreamChunk } from '../types';

export interface ProviderCandidate {
  label: string;
  create: () => ModelProvider;
  prepare?: () => Promise<void>;
}

// One instance per agent run. Never restart an agent loop or share its
// observations with another provider after a response has started.
export function createRunProvider(
  candidates: ProviderCandidate[],
  runSignal: AbortSignal,
  onAttempt: (index: number) => Promise<void>,
  onFailure: (index: number) => Promise<void>,
  assertRequestScope: () => void = () => {},
): ModelProvider {
  let selected: ModelProvider | undefined;
  let selectedLabel: string | undefined;

  async function* read(provider: ModelProvider, messages: Message[], signal: AbortSignal, options?: ChatOptions) {
    // Preparation and status delivery can await native IPC. Check the live
    // data grant at dispatch, not only before those asynchronous operations.
    signal.throwIfAborted();
    assertRequestScope();
    let hasText = false;
    for await (const chunk of provider.chat(messages, { ...options, signal })) {
      signal.throwIfAborted();
      assertRequestScope();
      if (chunk.type === 'error') throw new Error('Provider returned an error');
      if (chunk.type === 'text' && chunk.text) hasText = true;
      yield chunk;
    }
    signal.throwIfAborted();
    assertRequestScope();
    if (!hasText) throw new Error('Provider returned no text');
  }

  return {
    async *chat(messages, options): AsyncGenerator<StreamChunk> {
      const signal = options?.signal && options.signal !== runSignal
        ? AbortSignal.any([runSignal, options.signal]) : runSignal;
      signal.throwIfAborted();
      assertRequestScope();
      if (selected) {
        try {
          yield* read(selected, messages, signal, options);
        } catch {
          signal.throwIfAborted();
          assertRequestScope();
          throw new Error(`${selectedLabel} stopped responding. The task was not restarted.`);
        }
        return;
      }
      for (const [index, candidate] of candidates.entries()) {
        signal.throwIfAborted();
        await onAttempt(index);
        signal.throwIfAborted();
        try {
          await candidate.prepare?.();
          signal.throwIfAborted();
          const provider = candidate.create();
          for await (const chunk of read(provider, messages, signal, options)) {
            if (chunk.type === 'text' && chunk.text) {
              selected = provider;
              selectedLabel = candidate.label;
            }
            yield chunk;
          }
          return;
        } catch {
          signal.throwIfAborted();
          // A revoked grant is terminal, not a provider outage eligible for
          // a different recipient or a misleading fallback diagnostic.
          assertRequestScope();
          await onFailure(index);
          if (selected) throw new Error(`${candidate.label} stopped responding. The task was not restarted.`);
        }
      }
      throw new Error(`No configured provider returned a response: ${candidates.map(c => c.label).join(', ')}. Check model access and connectivity.`);
    },
  };
}
