import React, { useMemo } from 'react';
import { Activity, ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { useAgentStore } from '../../store/useAgentStore';
import { useCostStore } from '../../store/useCostStore';
import { apiFeeLabel, API_FEE_EXPLANATION, savedTokenLabel, selectedSessionUsage, TOKEN_USAGE_EXPLANATION } from '../../lib/recordedUsage';

interface TokenUsageDashboardProps {
  sessionId: string | null;
}

/** Saved usage is cumulative per selected session, not current context
 * occupancy, an invoice, or an arbitrary tariff for the selected model. */
export function TokenUsageDashboard({ sessionId }: TokenUsageDashboardProps) {
  const sessions=useAgentStore(state=>state.sessions);
  const records=useCostStore(state=>state.records);
  const usage=useMemo(()=>selectedSessionUsage(records,sessions.map(session=>session.id),sessionId),
    [records,sessions,sessionId]);
  const knownFields=usage.knownPromptFields+usage.knownCompletionFields;
  const total=savedTokenLabel(usage.tokens,knownFields);
  const fee=apiFeeLabel(usage);
  const partial=knownFields>0 && usage.missingTokenFields>0;

  return (
    <div role="region" aria-label="Workspace saved usage" className="border border-border-subtle rounded-lg bg-bg-secondary/80 backdrop-blur shadow-sm">
      <Popover modal={false}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Saved session usage details"
            className="w-full flex items-center gap-2 px-2.5 py-2 text-left rounded-lg hover:bg-bg-tertiary/50 transition-colors focus-visible:ring-1 focus-visible:ring-accent-purple">
            <Activity size={14} className="text-accent-teal shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] text-text-tertiary">Saved tokens{partial?' (partial)':''}</span>
              <span className="block text-xs font-mono text-text-primary truncate" title={total}>{total}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-[10px] text-text-tertiary">API fee estimate</span>
              <span className="block text-[10px] font-mono text-text-secondary">{fee}</span>
            </span>
            <ChevronDown size={13} className="text-text-tertiary shrink-0" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} collisionPadding={8} aria-label="Saved session usage details"
          className="z-40 w-80 max-w-[calc(100vw-16px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border-border-subtle bg-bg-secondary p-3 text-text-primary shadow-2xl">
          <h3 className="font-semibold text-sm">Saved session usage</h3>
          <p className="text-xs text-text-tertiary mt-1">
            {!usage.hasSelection ? 'No session selected.' : usage.count===0
              ? 'No saved usage records for this session.'
              : usage.count+' saved usage record'+(usage.count===1?'':'s')+' for the selected session.'}
          </p>

          <dl className="mt-3 grid grid-cols-2 gap-2">
            {([
              ['Prompt tokens',savedTokenLabel(usage.promptTokens,usage.knownPromptFields)],
              ['Completion tokens',savedTokenLabel(usage.completionTokens,usage.knownCompletionFields)],
              ['Total saved tokens',total],
              ['API fee estimate',fee],
            ] as const).map(([label,value])=>(
              <div key={label} className="bg-bg-tertiary p-2.5 rounded-lg border border-border-subtle">
                <dt className="text-[10px] text-text-tertiary uppercase tracking-wider font-medium">{label}</dt>
                <dd className="mt-1 text-xs font-mono text-text-primary break-words">{value}</dd>
              </div>
            ))}
          </dl>

          {!!usage.count && <>
            <p className="mt-3 text-xs text-text-secondary">
              Count basis (records): {usage.reportedRecords} provider-reported · {usage.estimatedRecords} task/answer text estimate · {usage.unknownBasisRecords} legacy/unknown.
            </p>
            <p className="mt-1 text-xs text-text-secondary">
              {usage.localRecords} verified loopback local record{usage.localRecords===1?'':'s'} · {usage.unpricedRecords} unpriced.
            </p>
            {usage.missingTokenFields>0 && <p className="mt-1 text-xs text-amber-400">
              {partial ? 'Partial saved counts: '+usage.missingTokenFields+' token field'+(usage.missingTokenFields===1?'':'s')+' not recorded.'
                : 'No valid token fields recorded in these records.'}
            </p>}
          </>}
          <p className="mt-3 text-xs leading-relaxed text-text-tertiary">{TOKEN_USAGE_EXPLANATION}</p>
          <p className="mt-2 text-xs leading-relaxed text-text-tertiary">{API_FEE_EXPLANATION}</p>
        </PopoverContent>
      </Popover>
    </div>
  );
}
