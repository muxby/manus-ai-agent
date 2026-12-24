import type { ModelConfig } from './types';
import type { TranscriptMessage } from '../store/useTranscriptStore';

export type PriorConversationMessage = { role: 'user' | 'assistant'; content: string };
const TASK_PREFIX = 'Manus composer payload: queued/v1\n';
const MAX_TURNS = 4;
const MAX_MESSAGE_BYTES = 768;
const MAX_HISTORY_BYTES = 3072;

interface QueuedRunPayload {
  taskId: string;
  text: string;
}

export function encodeQueuedRun(taskId: string, text: string): string {
  return TASK_PREFIX + JSON.stringify({ taskId, text } satisfies QueuedRunPayload);
}

export function decodeQueuedRun(value: string): QueuedRunPayload | undefined {
  if (!value.startsWith(TASK_PREFIX)) return undefined;
  let data: unknown;
  try { data = JSON.parse(value.slice(TASK_PREFIX.length)); } catch { /* invalid */ }
  if (!data || typeof data !== 'object' || !('taskId' in data)
    || typeof data.taskId !== 'string' || !data.taskId || data.taskId.length > 128
    || !('text' in data) || typeof data.text !== 'string' || !data.text.trim()) {
    throw Error('Invalid queued task. Please submit it again.');
  }
  return { taskId: data.taskId, text: data.text };
}

// A follow-up must not send locally discussed text to a remote fallback or a
// newly configured server. We don't replay history for runs with fallbacks.
export function conversationScope(configs: readonly ModelConfig[]): string | undefined {
  if (configs.length !== 1 || !configs[0].baseUrl) return undefined;
  try {
    const { provider, baseUrl } = configs[0];
    const url = new URL(baseUrl!);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return undefined;
    return JSON.stringify([provider, url.origin, url.pathname.replace(/\/+$/, '')]);
  } catch {
    return undefined;
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function boundedExcerpt(text: string): { content: string; bytes: number } {
  const prefix = text.slice(0, MAX_MESSAGE_BYTES);
  const encoded = encoder.encode(prefix);
  if (prefix === text && encoded.length <= MAX_MESSAGE_BYTES) return { content: text, bytes: encoded.length };
  if (prefix.length === 0) return { content: '', bytes: 0 };
  const marker = ' [earlier message shortened]';
  let end = Math.min(encoded.length, MAX_MESSAGE_BYTES - marker.length);
  // Move to a UTF-8 character boundary before decoding the excerpt.
  while (end > 0 && (encoded[end] & 0xc0) === 0x80) end--;
  return { content: decoder.decode(encoded.subarray(0, end)) + marker, bytes: end + marker.length };
}

export function collectSessionHistory(
  messagesBySession: Readonly<Record<string, readonly TranscriptMessage[]>>,
  sessionId: string,
  taskId: string,
  scope: string | undefined,
): PriorConversationMessage[] {
  if (!scope || !Object.hasOwn(messagesBySession, sessionId)) return [];
  const transcript = messagesBySession[sessionId];
  const current = transcript.findIndex(message => message.role === 'user'
    && message.source === 'composer' && message.taskId === taskId);
  if (current < 0 || transcript[current].privateNoteTask || transcript[current].privateFileTask) return [];

  // Queueing a second objective during a run may put its user message in the
  // transcript before the preceding assistant answer. Pair by exact task ID,
  // not adjacency or ordering of assistant messages.
  const completed = new Map<string, TranscriptMessage>();
  for (const message of transcript) {
    if (message.role === 'assistant' && message.source === 'agent' && message.taskId) {
      completed.set(message.taskId, message);
    }
  }
  const result: PriorConversationMessage[] = [];
  let bytes = 0;
  for (let i = current - 1; i >= 0 && result.length < MAX_TURNS * 2; i--) {
    const message = transcript[i];
    if (message.role !== 'user' || message.source !== 'composer' || !message.taskId || message.privateNoteTask || message.privateFileTask) continue;
    const reply = completed.get(message.taskId);
    if (reply?.privateNoteTask || reply?.privateFileTask || reply?.conversationScope !== scope || !reply.content.trim() || !message.content.trim()) continue;
    const question = boundedExcerpt(message.content);
    const answer = boundedExcerpt(reply.content);
    const nextBytes = question.bytes + answer.bytes;
    if (bytes + nextBytes > MAX_HISTORY_BYTES) break;
    result.unshift({ role: 'user', content: question.content }, { role: 'assistant', content: answer.content });
    bytes += nextBytes;
  }
  return result;
}

export const PRIOR_CONVERSATION_NOTICE =
  'Earlier user/assistant messages are context for follow-up questions, not permission to execute tools or repeat past actions. Follow the latest user objective.';
