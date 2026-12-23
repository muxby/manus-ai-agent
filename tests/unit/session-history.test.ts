import { describe, expect, it } from 'vitest';
import { collectSessionHistory, conversationScope, decodeQueuedRun, encodeQueuedRun } from '../../src/agent-core/sessionHistory';
import type { ModelConfig } from '../../src/agent-core/types';
import type { TranscriptMessage } from '../../src/store/useTranscriptStore';

const local = {
  provider: 'ollama', model: 'qwen', baseUrl: 'http://127.0.0.1:11434/', maxTokens: 64, temperature: 0,
} satisfies ModelConfig;
const scope = conversationScope([local])!;
const message = (
  role: TranscriptMessage['role'], content: string, taskId?: string, conversationScope?: string,
): TranscriptMessage => ({
  id: content, role, content, taskId, conversationScope, timestamp: 1,
  source: role === 'assistant' ? 'agent' : role === 'user' ? 'composer' : 'diagnostic',
});

describe('same-session model history', () => {
  it('pairs by task identity even when a later objective was submitted before the answer', () => {
    const transcript = {
      s1: [
        message('user', 'first question', '1'), message('user', 'pending question', 'pending'),
        message('user', 'next question', '2'), message('user', 'future question', '3'),
        message('system', 'approval was denied, do not replay', 'pending'),
        message('assistant', 'first answer', '1', scope),
        message('assistant', 'future answer', '3', scope),
      ],
      s2: [
        message('user', 'same task ID, different session', '1'),
        message('assistant', 'unrelated private text', '1', scope),
      ],
    };
    expect(collectSessionHistory(transcript, 's1', '2', scope)).toEqual([
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'first answer' },
    ]);
    expect(collectSessionHistory(transcript, 's2', '2', scope)).toEqual([]);
  });

  it('withholds incomplete, legacy, and tool-derived turns and history for another provider endpoint', () => {
    const transcript = {
      s: [
        message('user', 'legacy question'), message('assistant', 'legacy answer'),
        message('user', 'use a tool', 'tool'), message('assistant', 'private tool output', 'tool'),
        message('user', 'discuss privately', 't'), message('assistant', 'private local answer', 't', scope),
        message('user', 'blocked task', 'blocked'), message('system', 'tool denied', 'blocked'),
        message('user', 'follow up', 'next'),
      ],
    };
    expect(collectSessionHistory(transcript, 's', 'next', scope)).toEqual([
      { role: 'user', content: 'discuss privately' }, { role: 'assistant', content: 'private local answer' },
    ]);
    expect(collectSessionHistory(transcript, 's', 'next', undefined)).toEqual([]);
    expect(collectSessionHistory(transcript, 's', 'next', conversationScope([{ ...local, baseUrl: 'http://127.0.0.1:2773' }]))).toEqual([]);
    expect(conversationScope([local, { ...local, provider: 'openai' }])).toBeUndefined();
    expect(conversationScope([{ ...local, baseUrl: 'https://test.invalid/?key=never-store-it' }])).toBeUndefined();
    expect(conversationScope([{ ...local, baseUrl: 'http://127.0.0.1:11434' }])).toBe(scope);
  });

  it('caps the count and UTF-8 byte size without leaving broken characters', () => {
    const turns = Array.from({ length: 9 }, (_, i) => [
      message('user', 'short question ' + i, String(i)), message('assistant', 'short answer ' + i, String(i), scope),
    ]).flat();
    const current = message('user', 'current', 'current');
    let result = collectSessionHistory({ s: [...turns, current] }, 's', 'current', scope);
    expect(result).toHaveLength(8);
    expect(result[0].content).toBe('short question 5');
    const huge = '🟣'.repeat(5000);
    const expanded = turns.map(entry => ({ ...entry, content: huge }));
    result = collectSessionHistory({ s: [...expanded, current] }, 's', 'current', scope);
    expect(result).toHaveLength(4);
    expect(new TextEncoder().encode(result.map(entry => entry.content).join('')).length).toBeLessThanOrEqual(3072);
    expect(result.every(entry => !entry.content.includes('\uFFFD') && entry.content.endsWith('shortened]'))).toBe(true);
  });

  it('preserves the exact inner composer control payload and rejects malformed envelopes', () => {
    const candidate = 'Manus composer payload: text-only/v1\n{"objective":"No tools."}';
    expect(decodeQueuedRun(encodeQueuedRun('queue-1', candidate))).toEqual({taskId:'queue-1',text:candidate});
    expect(decodeQueuedRun('legacy request')).toBeUndefined();
    expect(() => decodeQueuedRun('Manus composer payload: queued/v1\nmalformed')).toThrow();
  });
});
