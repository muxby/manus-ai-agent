import { useLayoutEffect, useRef } from 'react';
import { useAgentStore } from '../../store/useAgentStore';
import { useTranscriptStore, type TranscriptMessage } from '../../store/useTranscriptStore';
import { LocalReadAloud, readAloudTextProblem } from './localReadAloud';

// The mapped presentation role may also represent a system/tool message.
// Only an ordinary raw, recorded agent task answer can offer read aloud.
export function ordinaryReadAloudAnswer(record: TranscriptMessage): boolean {
  return record.role === 'assistant' && record.source === 'agent' &&
    typeof record.taskId === 'string' && record.taskId.length > 0 &&
    record.privateNoteTask === undefined && record.privateFileTask === undefined &&
    record.htmlVerbatimReport === undefined && record.textVerbatimReport === undefined;
}
export function exactReadAloudAnswer(
  records: readonly TranscriptMessage[], id: string, renderedText: string, timestamp: number,
): TranscriptMessage | undefined {
  if (!Array.isArray(records)) return;
  const matches = records.filter(record => record && record.id === id);
  const record = matches.length === 1 ? matches[0] : undefined;
  return record && ordinaryReadAloudAnswer(record) && record.content === renderedText
    && record.timestamp === timestamp && !readAloudTextProblem(record.content) ? record : undefined;
}

export function captureReadAloudAnswer(
  sessionId: string, id: string, renderedText: string, timestamp: number, rowConnected: () => boolean,
): { readonly text: string; readonly current: () => boolean } | undefined {
  const resolve = () => {
    const state = useAgentStore.getState();
    if (state.currentSessionId !== sessionId || state.view !== 'workspace' ||
        state.sessions.filter(session => session.id === sessionId).length !== 1 ||
        document.hidden || document.visibilityState !== 'visible' || !rowConnected()) return;
    const transcript = useTranscriptStore.getState();
    const answer = exactReadAloudAnswer(transcript.messagesBySession[sessionId] ?? [], id, renderedText, timestamp);
    return state === useAgentStore.getState() && transcript === useTranscriptStore.getState() ? answer : undefined;
  };
  let record: TranscriptMessage | undefined;
  try { record = resolve(); } catch { return; }
  if (!record) return;
  // Identity, role, recipient (the visible workspace), text and timestamp
  // all belong to this exact transcript item; an equal replacement is stale.
  return Object.freeze({ text: record.content, current: () => resolve() === record });
}

export function useWorkspaceReadAloud(): LocalReadAloud {
  // Keep the controller across keyed feed/session remounts. The app has no
  // other speech synthesis consumer; each visible row is an exact lease.
  const ref = useRef<LocalReadAloud | null>(null);
  if (!ref.current) ref.current = new LocalReadAloud();
  const controller = ref.current;
  useLayoutEffect(() => {
    const sessionOff = useAgentStore.subscribe((next, previous) => {
      // Retire on every transition, even if React observes an ABA as equal.
      if (next.currentSessionId !== previous.currentSessionId || next.view !== previous.view) controller.close();
      else controller.checkOwner();
    });
    const transcriptOff = useTranscriptStore.subscribe(controller.checkOwner);
    const onHidden = () => { if (document.hidden || document.visibilityState !== 'visible') controller.close(); };
    const onPageHide = () => controller.close();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      sessionOff(); transcriptOff();
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
      controller.close();
    };
  }, [controller]);
  return controller;
}
