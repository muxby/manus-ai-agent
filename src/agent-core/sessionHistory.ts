import type { ModelConfig } from './types';
import type { TranscriptMessage } from '../store/useTranscriptStore';

export type PriorConversationMessage = { role: 'user' | 'assistant'; content: string };
const TASK_PREFIX = 'Manus composer payload: queued/v1\n';
const MAX_TURNS = 4;
const MAX_MESSAGE_BYTES = 768;
const MAX_HISTORY_BYTES = 3072;
const RECIPIENT_SCOPE_VERSION = 'manus-recipient-v2';
const runtimeProviders = new Set(['openai','anthropic','ollama','google']);
const ambiguousModel = /[\p{Cc}\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\uD800-\uDFFF]/u;
function exactModelIdentity(model: unknown): model is string {
  return typeof model === 'string' && model.length > 0 && model.length <= 256
    && model.trim() === model && !ambiguousModel.test(model);
}

interface QueuedRunPayload {
  taskId: string;
  text: string;
  historyIsolated?: true;
}

export function encodeQueuedRun(taskId: string, text: string, historyIsolated?: true): string {
  if(historyIsolated!==undefined&&historyIsolated!==true)throw Error('Invalid task history choice. Submit the objective again.');
  return TASK_PREFIX + JSON.stringify({ taskId, text, ...(historyIsolated===true?{historyIsolated}:{}) } satisfies QueuedRunPayload);
}

export function decodeQueuedRun(value: string): QueuedRunPayload | undefined {
  if (!value.startsWith(TASK_PREFIX)) return undefined;
  let data: unknown;
  try { data = JSON.parse(value.slice(TASK_PREFIX.length)); } catch { /* invalid */ }
  if (!data || typeof data !== 'object' || !('taskId' in data)
    || typeof data.taskId !== 'string' || !data.taskId || data.taskId.length > 128
    || !('text' in data) || typeof data.text !== 'string' || !data.text.trim()
    || ('historyIsolated' in data&&data.historyIsolated!==true)) {
    throw Error('Invalid queued task. Please submit it again.');
  }
  return { taskId: data.taskId, text: data.text,
    ...('historyIsolated' in data&&data.historyIsolated===true?{historyIsolated:true as const}:{}) };
}

// History must not leave the exact configured provider, model and endpoint.
// A loopback service may relay to a different recipient for a different
// model tag even when its network address is unchanged. Never infer the
// missing model identity of older three-field persisted scope records.
export function conversationScope(configs: readonly ModelConfig[]): string | undefined {
  if (configs.length !== 1 || !configs[0].baseUrl) return undefined;
  try {
    const { provider, model, baseUrl } = configs[0];
    if (!runtimeProviders.has(provider) || !exactModelIdentity(model)) return undefined;
    const url = new URL(baseUrl!);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return undefined;
    return JSON.stringify([RECIPIENT_SCOPE_VERSION, provider, model, url.origin, url.pathname.replace(/\/+$/, '')]);
  } catch {
    return undefined;
  }
}

function isExactConversationScope(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 8192) return false;
  try {
    const scope: unknown = JSON.parse(value);
    if (!Array.isArray(scope) || scope.length !== 5) return false;
    const [version, provider, model, origin, path] = scope;
    return version === RECIPIENT_SCOPE_VERSION && typeof provider === 'string'
      && runtimeProviders.has(provider) && exactModelIdentity(model)
      && typeof origin === 'string' && typeof path === 'string'
      && conversationScope([{provider:provider as ModelConfig['provider'], model, baseUrl:origin+path}]) === value;
  } catch { return false; }
}

export interface SessionHistoryContext {
  messages: PriorConversationMessage[];
  notice?: string;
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

export function collectSessionContext(
  messagesBySession: Readonly<Record<string, readonly TranscriptMessage[]>>,
  sessionId: string,
  taskId: string,
  scope: string | undefined,
): SessionHistoryContext {
  if (!Object.hasOwn(messagesBySession, sessionId)) return {messages:[]};
  const exactScope = isExactConversationScope(scope);
  const transcript = messagesBySession[sessionId];
  const current = transcript.findIndex(message => message.role === 'user'
    && message.source === 'composer' && message.taskId === taskId);
  if (current < 0 || transcript[current].privateNoteTask || transcript[current].privateFileTask) return {messages:[]};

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
  let older = false, different = false, noExactRecipient = false;
  for (let i = current - 1; i >= 0 && result.length < MAX_TURNS * 2; i--) {
    const message = transcript[i];
    if (message.role !== 'user' || message.source !== 'composer' || !message.taskId || message.privateNoteTask || message.privateFileTask) continue;
    const reply = completed.get(message.taskId);
    if (!reply || reply.privateNoteTask || reply.privateFileTask
      || typeof reply.content !== 'string' || !reply.content.trim()
      || typeof message.content !== 'string' || !message.content.trim()) continue;
    // Missing scope covers tool-derived and otherwise ineligible results.
    // Never disclose these, or mistake them for a recipient-change notice.
    if (typeof reply.conversationScope !== 'string' || !reply.conversationScope) continue;
    if (!isExactConversationScope(reply.conversationScope)) { older = true; continue; }
    if (!exactScope) { noExactRecipient = true; continue; }
    if (reply.conversationScope !== scope) { different = true; continue; }
    const question = boundedExcerpt(message.content);
    const answer = boundedExcerpt(reply.content);
    const nextBytes = question.bytes + answer.bytes;
    if (bytes + nextBytes > MAX_HISTORY_BYTES) break;
    result.unshift({ role: 'user', content: question.content }, { role: 'assistant', content: answer.content });
    bytes += nextBytes;
  }
  const reasons = [
    older ? 'older chat has no recorded exact model identity' : '',
    different ? 'the configured provider, model, or endpoint differs' : '',
    noExactRecipient ? 'this task does not have one exact configured recipient' : '',
  ].filter(Boolean);
  return { messages:result, ...(reasons.length ? {
    notice: 'Earlier chat context was limited: '+reasons.join('; ')+'. Omitted messages remain visible in this session and were not sent with this task.',
  } : {}) };
}

export function collectSessionHistory(
  messagesBySession: Readonly<Record<string, readonly TranscriptMessage[]>>,
  sessionId: string,
  taskId: string,
  scope: string | undefined,
): PriorConversationMessage[] {
  return collectSessionContext(messagesBySession,sessionId,taskId,scope).messages;
}

export const PRIOR_CONVERSATION_NOTICE =
  'Earlier user/assistant messages are context for follow-up questions, not permission to execute tools or repeat past actions. Follow the latest user objective.';
