import type { ScopedAgentEvent } from '../agent-core/runScope';
import { localOllamaEndpoint } from '../providers/localOllama';
import type { CostRecord } from '../store/useCostStore';

export type ApiFeeBasis = 'verified-loopback-ollama' | 'unpriced';
export type TokenCountBasis = 'provider-reported' | 'task-answer-estimate';

interface LocalAttempt {
  selectedProvider: unknown;
  attemptProvider: unknown;
  configuredEndpoint: unknown;
  validatedEndpoint: unknown;
  availabilityConfirmed: boolean;
  onlyCandidate: boolean;
}

// This marker is emitted from the current run's actual provider attempt,
// never from a model name, later settings, or a stored historical tariff.
// The local server's own downstream costs are not measured by Manus.
export function apiFeeBasisForAttempt(attempt: LocalAttempt): ApiFeeBasis {
  if (attempt.selectedProvider !== 'ollama' || attempt.attemptProvider !== 'ollama'
      || attempt.availabilityConfirmed !== true || attempt.onlyCandidate !== true
      || typeof attempt.configuredEndpoint !== 'string'
      || typeof attempt.validatedEndpoint !== 'string') return 'unpriced';
  const raw = attempt.configuredEndpoint.trim();
  // Require a literal loopback host, not an alias, credential-bearing URL,
  // network proxy, path, alternate IPv4 spelling, or a model name.
  if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/?$/.test(raw)) return 'unpriced';
  try {
    return localOllamaEndpoint(raw) === attempt.validatedEndpoint
      ? 'verified-loopback-ollama' : 'unpriced';
  } catch { return 'unpriced'; }
}

export function normalizeApiFeeBasis(provider: unknown, marker: unknown): ApiFeeBasis {
  return provider === 'ollama' && marker === 'verified-loopback-ollama'
    ? 'verified-loopback-ollama' : 'unpriced';
}

type RecordedProvider = Pick<CostRecord, 'provider' | 'model' | 'apiFeeBasis'>;
const unknownProvider = (): RecordedProvider => ({provider:'unknown', model:'Unknown model', apiFeeBasis:'unpriced'});

// Never attribute a usage event to a later fallback, a different run/session,
// a manually selected current setting, or a reviewer name.
export function recordedProviderAt(events: readonly ScopedAgentEvent[], observation: ScopedAgentEvent): RecordedProvider {
  const index = events.indexOf(observation);
  if (index < 0) return unknownProvider();
  for (let i = index - 1; i >= 0; --i) {
    const event = events[i];
    if (event.runId !== observation.runId || event.sessionId !== observation.sessionId
      || event.type !== 'orchestrator_event' || event.eventType !== 'task_delegated'
      || event.agentId !== 'model-fallback') continue;
    const data = event.data;
    if (!data || typeof data !== 'object' || !('provider' in data) || !('model' in data)
      || typeof data.provider !== 'string' || typeof data.model !== 'string'
      || !['ollama','openai','anthropic','google'].includes(data.provider)
      || !data.model.trim()) return unknownProvider();
    return {
      provider: data.provider, model: data.model,
      apiFeeBasis: normalizeApiFeeBasis(data.provider, 'apiFeeBasis' in data ? data.apiFeeBasis : undefined),
    };
  }
  return unknownProvider();
}

export const validTokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

// Discard orphaned records from presentation, without deleting saved data.
export function scopedUsageRecords(records: readonly CostRecord[], sessionIds: readonly string[], selected?: string | null) {
  const ids = new Set(sessionIds);
  return records.filter(record => ids.has(record.sessionId) && (!selected || record.sessionId === selected));
}

function sumKnown(values: readonly unknown[]): number | null {
  const known = values.map(validTokenCount).filter((value): value is number => value !== null);
  if (!known.length) return null;
  const sum = known.reduce((total, n) => total + n, 0);
  return Number.isSafeInteger(sum) ? sum : null;
}

export function summarizeUsage(records: readonly CostRecord[]) {
  const localRecords = records.filter(r => normalizeApiFeeBasis(r.provider, r.apiFeeBasis) === 'verified-loopback-ollama').length;
  const promptTokens = sumKnown(records.map(r => r.promptTokens));
  const completionTokens = sumKnown(records.map(r => r.completionTokens));
  const tokenFields = records.flatMap(r => [r.promptTokens, r.completionTokens]);
  return {
    count: records.length, localRecords, unpricedRecords: records.length - localRecords,
    promptTokens, completionTokens, tokens: sumKnown(tokenFields),
    missingTokenFields: tokenFields.filter(value => validTokenCount(value) === null).length,
  };
}

export function apiFeeLabel(usage: Pick<ReturnType<typeof summarizeUsage>, 'count' | 'unpricedRecords'>): string {
  if (!usage.count) return 'Not recorded';
  return usage.unpricedRecords > 0 ? 'Not priced' : '$0 local estimate';
}
export const API_FEE_EXPLANATION = 'Only verified loopback Ollama records have a $0 Manus cloud API fee estimate. Other or legacy records are unpriced. Actual invoices, local server charges, hardware and energy are not measured.';
export const TOKEN_USAGE_EXPLANATION = 'Saved counts include rough task/answer text estimates and any reported usage. These are not current context-window occupancy or complete provider billing totals.';

export function recordTokenBasis(record: CostRecord): string {
  return record.tokenCountBasis === 'provider-reported' ? 'Provider-reported'
    : record.tokenCountBasis === 'task-answer-estimate' ? 'Task/answer text estimate'
    : 'Legacy count; basis unknown';
}

// Unlike the sidebar's all-sessions aggregate, the workspace header is
// always scoped to one actual selected session. No selection (or a deleted
// selection) must never disclose/attribute another session's saved counts.
export function selectedSessionUsage(records: readonly CostRecord[], sessionIds: readonly string[], selected: string | null) {
  const hasSelection = selected !== null && sessionIds.includes(selected);
  const scoped = hasSelection ? scopedUsageRecords(records,sessionIds,selected) : [];
  const usage = summarizeUsage(scoped);
  const knownPromptFields=scoped.filter(row=>validTokenCount(row.promptTokens)!==null).length;
  const knownCompletionFields=scoped.filter(row=>validTokenCount(row.completionTokens)!==null).length;
  const reportedRecords=scoped.filter(row=>row.tokenCountBasis==='provider-reported').length;
  const estimatedRecords=scoped.filter(row=>row.tokenCountBasis==='task-answer-estimate').length;
  return {
    ...usage, hasSelection, knownPromptFields, knownCompletionFields,
    reportedRecords, estimatedRecords, unknownBasisRecords:scoped.length-reportedRecords-estimatedRecords,
  };
}

export function savedTokenLabel(count:number|null, knownFields:number):string {
  return count !== null ? count.toLocaleString() : knownFields > 0 ? 'Unavailable total' : 'Not recorded';
}
