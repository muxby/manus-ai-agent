import { digestEnabled, digestExcerpt, recallSessionDigest, type DigestSource } from './memory/sessionDigest';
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
  reviewedHistoryRequired?: true;
}

export function encodeQueuedRun(taskId: string, text: string, historyIsolated?: true, reviewedHistoryRequired?: true): string {
  if((historyIsolated!==undefined&&historyIsolated!==true)||(reviewedHistoryRequired!==undefined&&(reviewedHistoryRequired!==true||historyIsolated!==true)))throw Error('Invalid task history choice. Submit the objective again.');
  return TASK_PREFIX + JSON.stringify({ taskId, text, ...(historyIsolated===true?{historyIsolated}:{}),...(reviewedHistoryRequired===true?{reviewedHistoryRequired}:{}) } satisfies QueuedRunPayload);
}

export function decodeQueuedRun(value: string): QueuedRunPayload | undefined {
  if (!value.startsWith(TASK_PREFIX)) return undefined;
  let data: unknown;
  try { data = JSON.parse(value.slice(TASK_PREFIX.length)); } catch { /* invalid */ }
  if (!data || typeof data !== 'object' || !('taskId' in data)
    || typeof data.taskId !== 'string' || !data.taskId || data.taskId.length > 128
    || !('text' in data) || typeof data.text !== 'string' || !data.text.trim()
    || ('historyIsolated' in data&&data.historyIsolated!==true)
    || ('reviewedHistoryRequired' in data&&(data.reviewedHistoryRequired!==true||!('historyIsolated' in data)||data.historyIsolated!==true))) {
    throw Error('Invalid queued task. Please submit it again.');
  }
  return { taskId: data.taskId, text: data.text,
    ...('historyIsolated' in data&&data.historyIsolated===true?{historyIsolated:true as const}:{}),
    ...('reviewedHistoryRequired' in data&&data.reviewedHistoryRequired===true?{reviewedHistoryRequired:true as const}:{}) };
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

type SessionTranscripts=Readonly<Record<string, readonly TranscriptMessage[]>>;
export const staleSessionDigest='Session recall changed before the model request. Submit this task again to use current history.';
export interface SessionHistoryContext {
  /** Synchronous, run-local last check. This is not a persistable task grant. */
  assertDigestCurrent?:(live:SessionTranscripts, recipient:string|undefined)=>void;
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
  // Only the normal runner can affirm its positively verified ordinary lane.
  withDigest = false,
): SessionHistoryContext {
  if (!messagesBySession || typeof messagesBySession !== 'object' || Array.isArray(messagesBySession)
    || typeof sessionId !== 'string' || !sessionId || typeof taskId !== 'string' || !taskId
    || !Object.hasOwn(messagesBySession, sessionId)) return {messages:[]};
  const exactScope = isExactConversationScope(scope);
  const transcript = messagesBySession[sessionId];
  if (!Array.isArray(transcript) || transcript.length > 200 || transcript.some(m => !m || typeof m !== 'object')) return {messages:[]};
  const current = transcript.findIndex(message => message.role === 'user'
    && message.source === 'composer' && message.taskId === taskId);
  if (current < 0 || transcript[current].privateNoteTask || transcript[current].privateFileTask) return {messages:[]};

  // Queueing a second objective during a run may put its user message in the
  // transcript before the preceding assistant answer. Pair by exact task ID,
  // not adjacency or ordering of assistant messages.
  const completed = new Map<string, TranscriptMessage>();
  const asked = new Set<string>(), ambiguous = new Set<string>(), messageIds = new Set<string>(), repeatedIds = new Set<string>();
  for (const m of transcript) {
    if (messageIds.has(m.id)) repeatedIds.add(m.id);
    messageIds.add(m.id);
    if (m.role === 'user' && m.source === 'composer' && m.taskId) {
      if (asked.has(m.taskId)) ambiguous.add(m.taskId);
      asked.add(m.taskId);
    }
  }
  for (const message of transcript) {
    if (message.role === 'assistant' && message.source === 'agent' && message.taskId) {
      if (completed.has(message.taskId)) ambiguous.add(message.taskId);
      completed.set(message.taskId, message);
    }
  }
  if (ambiguous.has(taskId)) return {messages:[]};
  const recent = new Set<string>();
  const result: PriorConversationMessage[] = [];
  let bytes = 0;
  let older = false, different = false, noExactRecipient = false;
  for (let i = current - 1; i >= 0 && result.length < MAX_TURNS * 2; i--) {
    const message = transcript[i];
    if (message.role !== 'user' || message.source !== 'composer' || !message.taskId || message.privateNoteTask || message.privateFileTask) continue;
    const reply = completed.get(message.taskId);
    if (ambiguous.has(message.taskId) || !reply || reply.privateNoteTask || reply.privateFileTask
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
    recent.add(message.taskId);
    bytes += nextBytes;
  }
  let digestNotice: string | undefined;
  let assertDigestCurrent:SessionHistoryContext['assertDigestCurrent'];
  if (withDigest && exactScope && digestEnabled(sessionId) && !repeatedIds.has(transcript[current].id)
    && typeof transcript[current].content === 'string') {
    const candidates: DigestSource[] = [];
    for (let i = current - 1; i >= 0; i--) {
      const q = transcript[i];
      if (q.role !== 'user' || q.source !== 'composer' || !q.taskId || recent.has(q.taskId)
        || ambiguous.has(q.taskId) || repeatedIds.has(q.id) || q.privateNoteTask || q.privateFileTask) continue;
      const a = completed.get(q.taskId);
      if (!a || a.digestSource !== 'ordinary-chat/v1' || a.conversationScope !== scope || repeatedIds.has(a.id) || a.privateNoteTask || a.privateFileTask
        || typeof q.content !== 'string' || typeof a.content !== 'string') continue;
      candidates.push({task:q.taskId,questionId:q.id,answerId:a.id,asked:q.timestamp,answered:a.timestamp,
        question:digestExcerpt(q.content),answer:digestExcerpt(a.content)});
    }
    const digest = recallSessionDigest(sessionId, scope!, transcript[current].content, candidates);
    if (digest) {
      // Preserve at least the newest complete raw pair; never exceed the
      // existing history budget. Use the original roles, not a system message.
      const extra: PriorConversationMessage[] = [], used:DigestSource[]=[];
      for (const src of digest.sources) {
        const q = '[Earlier question, excerpt] ' + src.question, a = '[Earlier answer, excerpt] ' + src.answer;
        const cost = encoder.encode(q).length + encoder.encode(a).length;
        while (result.length > 2 && (bytes + cost > MAX_HISTORY_BYTES || extra.length + result.length + 2 > MAX_TURNS * 2)) {
          bytes -= encoder.encode(result.shift()!.content).length + encoder.encode(result.shift()!.content).length;
        }
        if (bytes + cost > MAX_HISTORY_BYTES || extra.length + result.length + 2 > MAX_TURNS * 2) continue;
        extra.unshift({role:'user',content:q},{role:'assistant',content:a}); used.push(src);bytes += cost;
      }
      if (extra.length) {
        result.unshift(...extra);
        const owner=transcript[current],qid=owner.id,objective=owner.content,submitted=owner.timestamp;
        // Pin the exact full source bytes in memory, not in the digest. An edit
        // outside the shortened excerpt also retires the lease before dispatch.
        const pinned=used.map(r=>({r,q:transcript.find(m=>m.id===r.questionId)!.content,a:completed.get(r.task)!.content}));
        assertDigestCurrent=(live,recipient)=>{
          const fail=()=>{throw Error(staleSessionDigest);};
          if(recipient!==scope || !live || !Object.hasOwn(live,sessionId) || !digest.current())fail();
          const rows=live[sessionId];
          if(!Array.isArray(rows)||rows.length>200||rows.some(m=>!m||typeof m!=='object'))fail();
          const currentQuestions=rows.filter(m=>m.taskId===taskId && m.role==='user' && m.source==='composer');
          const currentOwner=currentQuestions[0];
          if(currentQuestions.length!==1 || currentOwner.id!==qid || currentOwner.content!==objective ||
            currentOwner.timestamp!==submitted || currentOwner.privateNoteTask || currentOwner.privateFileTask ||
            rows.filter(m=>m.id===qid).length!==1)fail();
          const currentIndex=rows.indexOf(currentOwner);
          for(const {r,q,a} of pinned){
            const questions=rows.filter(m=>m.role==='user'&&m.source==='composer'&&m.taskId===r.task);
            const answers=rows.filter(m=>m.role==='assistant'&&m.source==='agent'&&m.taskId===r.task);
            const question=questions[0],answer=answers[0];
            if(questions.length!==1||answers.length!==1||rows.indexOf(question)>=currentIndex||
              question.id!==r.questionId||answer.id!==r.answerId||question.content!==q||answer.content!==a||
              question.timestamp!==r.asked||answer.timestamp!==r.answered||answer.conversationScope!==scope||
              answer.digestSource!=='ordinary-chat/v1'||question.privateNoteTask||question.privateFileTask||answer.privateNoteTask||answer.privateFileTask||
              rows.filter(m=>m.id===r.questionId||m.id===r.answerId).length!==2)fail();
          }
        };
        digestNotice='Used '+extra.length/2+' relevant older turn(s) from this session’s local digest (revision '+digest.revision+').';
      }
    }
  }
  const reasons = [
    older ? 'older chat has no recorded exact model identity' : '',
    different ? 'the configured provider, model, or endpoint differs' : '',
    noExactRecipient ? 'this task does not have one exact configured recipient' : '',
  ].filter(Boolean);
  const notice=[digestNotice, reasons.length ? 'Earlier chat context was limited: '+reasons.join('; ')+'. Omitted messages remain visible in this session and were not sent with this task.' : undefined].filter(Boolean).join(' ');
  return {messages:result,...(notice ? {notice} : {}),...(assertDigestCurrent?{assertDigestCurrent}:{})};
}

export function collectSessionHistory(
  messagesBySession: Readonly<Record<string, readonly TranscriptMessage[]>>,
  sessionId: string,
  taskId: string,
  scope: string | undefined,
): PriorConversationMessage[] {
  // Legacy callers cannot carry a pre-dispatch revocation lease. Never give
  // them opt-in digest text; retain only the previous ordinary short history.
  return collectSessionContext(messagesBySession,sessionId,taskId,scope,false).messages;
}

export const PRIOR_CONVERSATION_NOTICE =
  'Earlier user/assistant messages are context for follow-up questions, not permission to execute tools or repeat past actions. Follow the latest user objective.';
