import { forgetAllSessionDigests, forgetSessionDigest } from '../agent-core/memory/digestEnrollment';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { AgentEvent } from '../agent-core/types';
import type { ScopedAgentEvent } from '../agent-core/runScope';
import { checkedUsageEvent } from '../agent-core/os/providerUsage';
import { hasVerifiedLocalNoteLookupSource } from '../agent-core/noteDigitsReport';
import { fileActivityAnswer } from '../agent-core/privateFileActivity';

export type TranscriptRole = 'user' | 'assistant' | 'system';

export interface TranscriptMessage {
  id: string;
  role: TranscriptRole;
  content: string;
  timestamp: number;
  source?: 'composer' | 'agent' | 'diagnostic' | 'verified-note-lookup';
  taskId?: string;
  conversationScope?: string;
  /** Positive ordinary-chat provenance. Never infer or migrate an old record. */
  digestSource?: 'ordinary-chat/v1';
  privateNoteTask?: true;
  privateFileTask?: true;
  htmlVerbatimReport?: true;
  textVerbatimReport?: true;
}

export interface TranscriptEvent {
  id: string;
  sessionId: string;
  type: AgentEvent['type'];
  label: string;
  detail: string;
  timestamp: number;
  status?: string;
  success?: boolean;
  privateNoteTask?: true;
  privateFileTask?: true;
}

export function isPrivateTranscriptRecord(record: { privateNoteTask?: true; privateFileTask?: true }): boolean {
  return record.privateNoteTask === true || record.privateFileTask === true;
}

interface TranscriptState {
  messagesBySession: Record<string, TranscriptMessage[]>;
  eventsBySession: Record<string, TranscriptEvent[]>;
  summariesBySession: Record<string, string>;
  addMessage: (sessionId: string, message: TranscriptMessage) => void;
  addEvent: (sessionId: string, event: TranscriptEvent) => void;
  setSummary: (sessionId: string, summary: string) => void;
  clearSessionTranscript: (sessionId: string) => void;
  clearAllTranscripts: () => void;
}

const MAX_MESSAGES_PER_SESSION = 200;
const MAX_EVENTS_PER_SESSION = 300;

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  return Array.from(new Map(items.map((item) => [item.id, item])).values());
}

export function createTranscriptMessage(
  role: TranscriptRole,
  content: string,
  source: TranscriptMessage['source'] = 'agent'
): TranscriptMessage {
  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    role,
    content,
    source,
    timestamp: Date.now(),
  };
}

export function normalizeAgentEvent(event: AgentEvent, sessionId: string): TranscriptEvent {
  const timestamp = event.timestamp || Date.now();

  switch (event.type) {
    case 'status_change':
      return {
        id: `event_${timestamp}_${event.type}_${event.status}${event.historyContextNotice ? '_history_context' : ''}`,
        sessionId,
        type: event.type,
        label: event.historyContextNotice ? 'History context' : 'Status',
        detail: event.message || `Agent is ${event.status}`,
        status: event.status,
        timestamp,
      };
    case 'thought':
      return {
        id: `event_${timestamp}_${event.type}_${event.iteration || 0}`,
        sessionId,
        type: event.type,
        label: 'Thought',
        detail: event.content,
        timestamp,
      };
    case 'tool_call':
      return {
        id: `event_${timestamp}_${event.type}_${event.toolName}`,
        sessionId,
        type: event.type,
        label: `Tool: ${event.toolName}`,
        detail: JSON.stringify(event.input, null, 2),
        timestamp,
      };
    case 'tool_result':
      return {
        id: `event_${timestamp}_${event.type}_${event.toolName}`,
        sessionId,
        type: event.type,
        label: `Result: ${event.toolName}`,
        detail: event.output,
        success: event.success,
        timestamp,
      };
    case 'final_answer':
      return {
        id: `event_${timestamp}_${event.type}`,
        sessionId,
        type: event.type,
        label: hasVerifiedLocalNoteLookupSource('assistant',event.answerSource,event.privateNoteTask,event.content)
          ? 'Verified local note lookup' : 'Final Answer',
        detail: event.privateNoteTask ? 'Private note-task answer kept in the conversation.'
          : event.privateFileTask ? fileActivityAnswer : event.content,
        privateNoteTask: event.privateNoteTask,
        privateFileTask: event.privateFileTask,
        timestamp,
      };
    case 'error':
      return {
        id: `event_${timestamp}_${event.type}`,
        sessionId,
        type: event.type,
        label: event.recoverable ? 'Recoverable Error' : 'Error',
        detail: event.message,
        timestamp,
      };
    case 'stream_text':
      return {
        id: `event_${timestamp}_${event.type}_${event.iteration || 0}`,
        sessionId,
        type: event.type,
        label: 'Stream',
        detail: event.text,
        timestamp,
      };
    case 'self_correction':
      return {
        id: `event_${timestamp}_${event.type}`,
        sessionId,
        type: event.type,
        label: 'Self Correction',
        detail: event.originalError,
        timestamp,
      };
    case 'token_usage': {
      const usage=checkedUsageEvent(event);
      return {
        id: `event_${timestamp}_${event.type}_${usage?event.usageSequence:'unknown'}`,
        sessionId,
        type: event.type,
        label: 'Token Usage',
        detail: usage ? `Provider-reported: ${usage.total} tokens` : 'No verified token counts recorded.',
        timestamp,
      };
    }
    case 'breakpoint_hit':
      return {
        id: `event_${timestamp}_${event.type}_${event.id || event.breakpointType || 'approval'}`,
        sessionId,
        type: event.type,
        label: 'Approval Needed',
        detail: event.actionDescription || 'Agent paused for approval.',
        timestamp,
      };
    case 'orchestrator_event':
      return {
        id: `event_${timestamp}_${event.type}_${event.eventType}`,
        sessionId,
        type: event.type,
        label: `Orchestrator: ${event.eventType}`,
        detail: event.task || JSON.stringify(event.data || {}, null, 2),
        timestamp,
      };
    case 'task_decomposed':
      return {
        id: `event_${timestamp}_${event.type}`,
        sessionId,
        type: event.type,
        label: 'Task Plan',
        detail: event.mermaid,
        timestamp,
      };
  }
}

/** The live stream is already scoped to an exact run. Its accepted array
 * position is a stable identity even when distinct events share the same
 * timestamp/type/tool. Keep the legacy normalizer and persisted IDs intact. */
export function normalizeAcceptedAgentEvent(event: ScopedAgentEvent, ordinal: number): TranscriptEvent {
  if (!Number.isSafeInteger(ordinal) || ordinal < 0) throw new RangeError('Invalid accepted event ordinal.');
  return {
    ...normalizeAgentEvent(event,event.sessionId),
    id: 'run_event:' + JSON.stringify([event.runId,ordinal]),
  };
}

export function summarizeTranscript(events: TranscriptEvent[]): string {
  const finalAnswer = [...events].reverse().find((event) => event.type === 'final_answer');
  const errors = events.filter((event) => event.type === 'error').length;
  const toolCalls = events.filter((event) => event.type === 'tool_call').length;

  if (finalAnswer) {
    const summary = finalAnswer.privateNoteTask ? 'Private note-task answer kept in the conversation.'
      : finalAnswer.privateFileTask ? fileActivityAnswer : finalAnswer.detail.slice(0, 220);
    return `Completed with ${toolCalls} tool call${toolCalls === 1 ? '' : 's'}. ${summary}`;
  }

  if (errors > 0) {
    return `Stopped with ${errors} error${errors === 1 ? '' : 's'} after ${toolCalls} tool call${toolCalls === 1 ? '' : 's'}.`;
  }

  return `Captured ${events.length} event${events.length === 1 ? '' : 's'} with ${toolCalls} tool call${toolCalls === 1 ? '' : 's'}.`;
}

export function buildSessionIndexContent(
  summary: string | undefined, messages: readonly TranscriptMessage[], events: readonly TranscriptEvent[],
): string {
  const latestAnswer = [...events].reverse().find(event => event.type === 'final_answer');
  const safeSummary = latestAnswer && isPrivateTranscriptRecord(latestAnswer) ? summarizeTranscript([...events]) : summary;
  return [
    safeSummary ? `Summary: ${safeSummary}` : '',
    ...messages.filter(message => !isPrivateTranscriptRecord(message)).map(message => `${message.role}: ${message.content}`),
    // Usage counts belong to the local metrics/activity display, not model
    // searchable transcript content (even for a privately selected note).
    ...events.filter(event => event.type!=='token_usage' && !isPrivateTranscriptRecord(event)).map(event => `${event.label}: ${event.detail}`),
  ].filter(Boolean).join('\n');
}

export const useTranscriptStore = create<TranscriptState>()(
  persist(
    (set) => ({
      messagesBySession: {},
      eventsBySession: {},
      summariesBySession: {},
      addMessage: (sessionId, message) =>
        set((state) => ({
          messagesBySession: {
            ...state.messagesBySession,
            [sessionId]: dedupeById([...(state.messagesBySession[sessionId] || []), message])
              .sort((a, b) => a.timestamp - b.timestamp)
              .slice(-MAX_MESSAGES_PER_SESSION),
          },
        })),
      addEvent: (sessionId, event) =>
        set((state) => ({
          eventsBySession: {
            ...state.eventsBySession,
            [sessionId]: dedupeById([...(state.eventsBySession[sessionId] || []), event])
              .sort((a, b) => a.timestamp - b.timestamp)
              .slice(-MAX_EVENTS_PER_SESSION),
          },
        })),
      setSummary: (sessionId, summary) =>
        set((state) => ({
          summariesBySession: {
            ...state.summariesBySession,
            [sessionId]: summary,
          },
        })),
      clearSessionTranscript: (sessionId) =>
        set((state) => {
          forgetSessionDigest(sessionId);
          const { [sessionId]: _messages, ...messagesBySession } = state.messagesBySession;
          const { [sessionId]: _events, ...eventsBySession } = state.eventsBySession;
          const { [sessionId]: _summary, ...summariesBySession } = state.summariesBySession;
          return { messagesBySession, eventsBySession, summariesBySession };
        }),
      clearAllTranscripts: () => {
        forgetAllSessionDigests();
        set({
          messagesBySession: {},
          eventsBySession: {},
          summariesBySession: {},
        });
      },
    }),
    {
      name: 'manus-transcript-store',
      storage: createJSONStorage(() => localStorage),
    }
  )
);
