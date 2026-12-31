import type { ChatOptions, ModelProvider } from './index';
import type { Message, ProviderTokenUsage, StreamChunk } from '../types';
import { checkedProviderUsage } from './providerUsage';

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
  onCompletedUsage?: (usage: ProviderTokenUsage, candidateIndex: number) => void | Promise<void>,
  beforeSend?: (candidateIndex: number, messages: readonly Message[]) => void,
): ModelProvider {
  let selected: ModelProvider | undefined;
  let selectedLabel: string | undefined;
  let selectedIndex: number | undefined;
  let dispatchRefusal: Error | undefined;

  async function* read(provider: ModelProvider, candidateIndex: number, messages: Message[], signal: AbortSignal, options?: ChatOptions): AsyncGenerator<StreamChunk> {
    // Preparation and status delivery can await native IPC. Check the live
    // data grant at dispatch, not only before those asynchronous operations.
    signal.throwIfAborted();
    assertRequestScope();
    // A revoked selected history/data scope is terminal, not provider outage.
    if (dispatchRefusal) throw dispatchRefusal;
    try { beforeSend?.(candidateIndex,messages); } catch {
      dispatchRefusal = new Error('Session recall or request scope changed before model dispatch. Submit the task again.');
      throw dispatchRefusal;
    }
    let hasText = false, usageSeen=false, duplicateUsage=false;
    let usage:ProviderTokenUsage|undefined;
    for await (const chunk of provider.chat(messages, { ...options, signal })) {
      signal.throwIfAborted();
      assertRequestScope();
      if (chunk.type === 'error') throw new Error('Provider returned an error');
      if (chunk.type === 'usage') {
        // The adapters publish one terminal metadata record. Hold it until
        // clean exhaustion and a usable text response; never attribute a
        // failed or revoked partial stream to a subsequent provider.
        if (usageSeen || !hasText) duplicateUsage=true;
        usageSeen=true;
        usage=checkedProviderUsage(chunk.usage);
        continue;
      }
      if (usageSeen) duplicateUsage=true;
      if (chunk.type === 'text' && chunk.text) hasText = true;
      yield chunk;
    }
    signal.throwIfAborted();
    assertRequestScope();
    if (!hasText) throw new Error('Provider returned no text');
    if (usage && !duplicateUsage) {
      // Reporting is not inference, and failure to save a metric may not
      // restart or change a successful provider response. Revocation still
      // fails closed and prevents any later tool/observation dispatch.
      try { await onCompletedUsage?.(usage,candidateIndex); } catch { /* no retry */ }
      signal.throwIfAborted();
      assertRequestScope();
      yield {type:'usage',usage};
    }
  }

  return {
    async *chat(messages, options): AsyncGenerator<StreamChunk> {
      const signal = options?.signal && options.signal !== runSignal
        ? AbortSignal.any([runSignal, options.signal]) : runSignal;
      signal.throwIfAborted();
      if (dispatchRefusal) throw dispatchRefusal;
      assertRequestScope();
      if (selected && selectedIndex!==undefined) {
        try {
          yield* read(selected, selectedIndex, messages, signal, options);
        } catch {
          signal.throwIfAborted();
          if (dispatchRefusal) throw dispatchRefusal;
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
          for await (const chunk of read(provider, index, messages, signal, options)) {
            if (chunk.type === 'text' && chunk.text) {
              selected = provider;
              selectedLabel = candidate.label;
              selectedIndex = index;
            }
            yield chunk;
          }
          return;
        } catch {
          signal.throwIfAborted();
          if (dispatchRefusal) throw dispatchRefusal;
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
