import React from 'react';
import { AlertTriangle, CheckCircle2, CircleDot, GitBranch } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { currentExecutionOwner, executionRecordsFor, recordedExecution } from './recordedExecution';

// This panel has no action/replay controls, selected record drawer, or retained
// graph state. It reads only the existing per-session activity metadata.
export const ExecutionGraphView: React.FC<{sessionId: string | null}> = ({sessionId}) => {
  const owner = useAgentStore(currentExecutionOwner);
  const records = useTranscriptStore(state => executionRecordsFor(state, owner));
  const projection = recordedExecution(owner, records);
  // Independent stores can change between observations. Do not render a
  // captured previous owner's rows when the live owner or source changed.
  const ownerState = useAgentStore.getState();
  const recordState = useTranscriptStore.getState();
  if ((owner !== null && owner !== sessionId) || currentExecutionOwner(ownerState) !== owner || executionRecordsFor(recordState, owner) !== records ||
      useAgentStore.getState() !== ownerState || useTranscriptStore.getState() !== recordState) return null;

  return (
    <section role="region" aria-label="Recorded execution" className="h-full min-w-0 flex flex-col bg-bg-primary text-text-secondary">
      <header className="shrink-0 border-b border-border-subtle bg-bg-secondary px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-bold text-text-primary"><GitBranch size={15} className="text-accent-purple" />Recorded execution</h2>
        <p className="mt-1 text-xs text-text-tertiary">
          Recent accepted events in saved order. Connectors indicate sequence within a recorded run, not dependencies or a task plan.
        </p>
        <p className="mt-1 text-xs text-text-tertiary">
          This view does not show inputs, outputs, reasoning, answer text or executable actions. Use the conversation and Run Timeline for recorded details.
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!owner ? <p role="status" className="text-xs">{sessionId ? 'Recorded execution is unavailable for this session.' : 'Select a current session to view its recorded execution.'}</p>
          : !projection.available ? <p role="status" className="text-xs">Recorded execution is unavailable for this session.</p>
          : <>
            {projection.rows.length===0 && <p role="status" className="text-xs">
              {projection.omitted ? 'No supported recorded execution events for this session.' : 'No recorded execution events for this session.'}
            </p>}
            {projection.omitted > 0 && <p className="mb-3 text-xs text-text-tertiary">
              {projection.omitted} retained {projection.omitted===1?'record':'records'} not shown (older rows, stream or usage events, or unsupported or ambiguous records).
            </p>}
            {projection.rows.length>0 && <ol aria-label="Recorded execution events" className="min-w-0 space-y-2">
              {projection.rows.map(row => {
                const Icon = row.tone==='success'?CheckCircle2:row.tone==='failure'?AlertTriangle:CircleDot;
                const color = row.tone==='success'?'text-accent-teal':row.tone==='failure'?'text-red-500':'text-accent-purple';
                return <li key={row.id} data-execution-event-type={row.type} data-execution-run-start={row.startsSegment?'true':'false'} className="relative min-w-0 pl-6">
                  {row.startsSegment ? <p className="mb-2 mt-3 text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Recorded run segment</p>
                    : <span aria-hidden="true" className="absolute left-[7px] top-[-8px] h-5 w-px bg-border-subtle" />}
                  <Icon size={16} aria-hidden="true" className={'absolute left-0 '+(row.startsSegment?'top-7':'top-3')+' '+color} />
                  <div className="min-w-0 rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2">
                    <p className="break-words text-xs font-semibold text-text-primary">{row.title}</p>
                    <p className={'mt-1 text-[11px] '+color}>{row.status}</p>
                  </div>
                </li>;
              })}
            </ol>}
          </>}
      </div>
    </section>
  );
};
