import type { AgentEvent } from './types';

export type RunScope = { runId: string; sessionId: string };
export type ScopedAgentEvent = AgentEvent & RunScope;

export function isRunScope(value: unknown): value is RunScope {
  if (!value || typeof value !== 'object') return false;
  const scope = value as Partial<RunScope>;
  return typeof scope.runId === 'string' && scope.runId.length > 0 &&
    typeof scope.sessionId === 'string' && scope.sessionId.length > 0;
}

export function matchesRun(current: RunScope | null | undefined, event: unknown): boolean {
  return Boolean(current && isRunScope(event) &&
    current.runId === event.runId && current.sessionId === event.sessionId);
}

export function isTerminal(event: AgentEvent): boolean {
  return event.type === 'final_answer' || event.type === 'error';
}
