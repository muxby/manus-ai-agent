import type { ScopedAgentEvent } from '../agent-core/runScope';
import { checkedUsageEvent } from '../agent-core/os/providerUsage';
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

// A measured response is bound to the producer's exact candidate ordinal.
// Never infer the producer merely from the closest earlier provider marker:
// a delayed A result must not be counted as B after fallback, nor as A after
// its failure/terminal event. The normal runner serializes these transitions.
function activeReportedAttempt(events:readonly ScopedAgentEvent[],observation:ScopedAgentEvent,index:number):RecordedProvider|undefined {
  if (observation.type!=='token_usage' || !checkedUsageEvent(observation)) return;
  let last=0, candidateCount=0, failed=false, completedText=false;
  let provider:RecordedProvider|undefined;
  for(let i=0;i<index;i++){
    const event=events[i];
    if(event.runId!==observation.runId||event.sessionId!==observation.sessionId) continue;
    if(event.type==='final_answer'||event.type==='error') return;
    if(event.type==='token_usage'){
      if(provider && !failed && event.usageAttempt===last && checkedUsageEvent(event)) completedText=true;
      continue;
    }
    if(event.type!=='orchestrator_event'||event.agentId!=='model-fallback'
      || !['task_delegated','sub_agent_failed'].includes(event.eventType)) continue;
    const data=event.data;
    if(!data||typeof data!=='object'||!('attempt' in data)||!('totalCandidates' in data)
      || !Number.isSafeInteger(data.attempt)||typeof data.attempt!=='number'||data.attempt<1
      || !Number.isSafeInteger(data.totalCandidates)||typeof data.totalCandidates!=='number'||data.totalCandidates<data.attempt) return;
    if(event.eventType==='task_delegated'){
      if(data.attempt!==last+1 || (last>0 && (!failed || completedText || data.totalCandidates!==candidateCount))
        || !('provider' in data)||!('model' in data)||typeof data.provider!=='string'||typeof data.model!=='string'
        || !['ollama','openai','anthropic','google'].includes(data.provider)||!data.model.trim()) return;
      last=data.attempt;candidateCount=data.totalCandidates;failed=false;
      provider={provider:data.provider,model:data.model,
        apiFeeBasis:normalizeApiFeeBasis(data.provider,'apiFeeBasis' in data?data.apiFeeBasis:undefined)};
    }else{
      if(!provider||failed||data.attempt!==last||data.totalCandidates!==candidateCount) return;
      failed=true;
    }
  }
  return !failed&&observation.usageAttempt===last ? provider : undefined;
}

// Duplicate and reordered bridge deliveries for already counted sequences
// cannot inflate saved records. An invalid, mismatched prior event cannot
// consume the sequence of a later genuinely attributed record.
export function recordedProviderUsageAt(events:readonly ScopedAgentEvent[], observation:ScopedAgentEvent, index:number) {
  const usage=checkedUsageEvent(observation);
  if (!usage || observation.type!=='token_usage' || !Number.isSafeInteger(index) || index<0 || events[index]!==observation) return;
  const provider=activeReportedAttempt(events,observation,index);
  if(!provider)return;
  for (let i=0;i<index;i++){
    const prior=events[i];
    if(prior.type==='token_usage' && prior.runId===observation.runId && prior.sessionId===observation.sessionId
      && checkedUsageEvent(prior) && prior.usageSequence!>=observation.usageSequence! && activeReportedAttempt(events,prior,i)) return;
  }
  return {...provider,promptTokens:usage.prompt,completionTokens:usage.completion,
    tokenCountBasis:'provider-reported' as const};
}

// The live stream's internal accessor is also measured-only; no reported
// records or unrepresentable totals are unknown, not measured zeros.
export function scopedProviderUsageTotals(events:readonly ScopedAgentEvent[]) {
  const valid=events.flatMap((event,index)=>{
    const usage=recordedProviderUsageAt(events,event,index);
    return usage?[usage]:[];
  });
  const sum=(values:number[])=>{
    if(!values.length)return null;
    const total=values.reduce((a,b)=>a+b,0);
    return Number.isSafeInteger(total)?total:null;
  };
  return {prompt:sum(valid.map(row=>row.promptTokens)),completion:sum(valid.map(row=>row.completionTokens))};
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
export const TOKEN_USAGE_EXPLANATION = 'Saved counts include rough task/answer text estimates and any reported usage. These are not current context-window occupancy or complete provider billing totals. Responses without reported usage and interrupted requests may be absent.';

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
