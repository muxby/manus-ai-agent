import React, { useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleDot, Hammer, Lightbulb, Pause, Play, Radio, RotateCcw, SkipForward } from 'lucide-react';
import { useTranscriptStore, type TranscriptEvent } from '../../store/useTranscriptStore';
import { useAgentStore } from '../../store/useAgentStore';
import { captureRecordedResult, ownsRecordedResult, visibleRecordedResult,
  type RecordedResultDisclosure, type RecordedResultPlacement } from './recordedUtilityResult';
import {liveReplay,reconcileReplay,replayAction,replayIndex,replayTick,type ReplayAction,type TimelineReplay} from './timelineReplay';
import {RecordedUtilityResultDraft} from './RecordedUtilityResultDraft';

interface RunTimelineProps {
  events: TranscriptEvent[];
  summary?: string;
}

function getEventIcon(event: TranscriptEvent) {
  if (event.type === 'error') return AlertTriangle;
  if (event.type === 'final_answer') return CheckCircle2;
  if (event.type === 'tool_call' || event.type === 'tool_result') return Hammer;
  if (event.type === 'thought') return Lightbulb;
  if (event.type === 'status_change') return Radio;
  return CircleDot;
}

export const RunTimeline: React.FC<RunTimelineProps> = ({ events, summary }) => {
  const [replay,setReplay]=useState<TimelineReplay>(liveReplay);
  const current=reconcileReplay(replay,events);
  const index=replayIndex(current,events);
  const playing=current.mode==='playing';
  const replaying=index>=0;
  const atEnd=replaying&&index===events.length-1;
  const visibleEvents=(replaying?events.slice(0,index+1):events).slice(-8).reverse();
  const currentReplayEvent=replaying?events[index]:undefined;
  const latestEvents=useRef(events);
  const resultOwner=useAgentStore(state=>state.view==='workspace'?state.currentSessionId:null);
  const [disclosure,setDisclosure]=useState<RecordedResultDisclosure>();
  const disclosureRef=useRef<RecordedResultDisclosure|undefined>(undefined);
  const placement:RecordedResultPlacement=replaying?'replay':'live';
  const resultRows=replaying?(currentReplayEvent?[currentReplayEvent]:[]):visibleEvents;
  const openResult=visibleRecordedResult(disclosure,resultOwner,events,placement,resultRows);
  const setResult=(next:RecordedResultDisclosure|undefined)=>{
    disclosureRef.current=next;
    setDisclosure(next);
  };

  // An already-open disclosure must not survive a synchronous owner loss,
  // removal or same-ID object replacement, even if a later update restores
  // the same visible owner/array before React commits a render.
  useLayoutEffect(()=>{
    const retire=()=>{
      const selected=disclosureRef.current;
      if(!selected)return;
      const state=useAgentStore.getState();
      const owner=state.view==='workspace'?state.currentSessionId:null;
      const records=owner?useTranscriptStore.getState().eventsBySession[owner]||[]:[];
      if(!ownsRecordedResult(selected,owner,records)){
        disclosureRef.current=undefined;
        setDisclosure(undefined);
      }
    };
    const stopOwner=useAgentStore.subscribe(retire);
    const stopRecords=useTranscriptStore.subscribe(retire);
    retire();
    return ()=>{stopOwner();stopRecords();disclosureRef.current=undefined;};
  },[]);
  useLayoutEffect(()=>{
    if(disclosure&&!openResult&&disclosureRef.current===disclosure){
      disclosureRef.current=undefined;
      setDisclosure(undefined);
    }
  },[disclosure,openResult]);

  const toggleResult=(proposal:RecordedResultDisclosure)=>{
    const {record,placement:where}=proposal;
    const state=useAgentStore.getState();
    const owner=state.view==='workspace'?state.currentSessionId:null;
    if(!owner||owner!==resultOwner||where!==placement||!resultRows.includes(record))return;
    const records=useTranscriptStore.getState().eventsBySession[owner]||[];
    // Recheck the exact fields that were drawn, not a later value or tool
    // identity that happens to reuse the same event object or ID.
    if(!ownsRecordedResult(proposal,owner,records))return;
    const selected=disclosureRef.current;
    if(selected?.record===record&&selected.placement===where&&selected.owner===owner)setResult(undefined);
    else setResult(proposal);
  };
  const resultDetail=(event:TranscriptEvent,where:RecordedResultPlacement,previewClass:string)=>{
    const proposal=where===placement?captureRecordedResult(resultOwner,events,event,where):undefined;
    const open=!!proposal&&openResult?.record===event&&openResult?.placement===where;
    return <>
      {open
        ? where==='live'&&openResult
          ? <RecordedUtilityResultDraft selection={openResult}
              parentCurrent={()=>disclosureRef.current===openResult&&placement==='live'&&resultRows.includes(event)}/>
          : <pre aria-label="Recorded utility result" tabIndex={0}
              className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-bg-primary/50 p-2 select-text text-xs leading-5 text-text-secondary">{event.detail}</pre>
        : <p role={where==='live'&&event.label==='History context'?'status':undefined} className={previewClass}>{event.detail}</p>}
      {proposal&&<button type="button" aria-expanded={!!open}
        aria-label={(open?'Hide':'Show')+' recorded result for '+event.label.slice('Result: '.length)}
        onClick={()=>toggleResult(proposal)}
        className="mt-1 rounded border border-border-subtle px-2 py-1 text-[11px] text-text-tertiary hover:text-text-secondary">
        {open?'Hide recorded result':'Show recorded result'}
      </button>}
    </>;
  };

  useLayoutEffect(()=>{
    latestEvents.current=events;
    // Retire a removed/replaced/ambiguous frame rather than interpreting the old
    // array index as a different event. No stored transcript is changed.
    if(current!==replay)setReplay(previous=>previous===replay?current:previous);
  },[events,replay,current]);

  useLayoutEffect(()=>{
    if(current!==replay||replay.mode!=='playing')return;
    let owned=true;
    const timer=window.setTimeout(()=>{
      if(owned)setReplay(previous=>replayTick(previous,replay,latestEvents.current));
    },950);
    return ()=>{
      owned=false;
      window.clearTimeout(timer);
    };
  },[replay,current]);

  const act=(action:ReplayAction)=>{
    // Entering replay retires any live draft source synchronously, before
    // React commits the new frame. A replay disclosure never offers a draft.
    if(action!=='reset'&&disclosureRef.current?.placement==='live')setResult(undefined);
    setReplay(previous=>replayAction(previous,latestEvents.current,action));
  };
  const toggleLabel=playing?'Pause replay':replaying&&!atEnd?'Resume replay':'Replay run';

  return (
    <section role="region" aria-label="Run timeline" className="border-b border-border-subtle bg-bg-secondary/30 px-6 py-3">
      <div className="mx-auto max-w-4xl rounded-lg border border-border-subtle bg-bg-primary/50 p-3">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-primary">Run Timeline</h3>
            <p className="text-[11px] text-text-tertiary">
              {summary || 'Live thoughts, tool calls, errors, and final answers are captured here.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="rounded-full border border-border-subtle bg-bg-tertiary px-2 py-1 text-[10px] font-mono text-text-tertiary">
              {replaying ? `${index + 1}/${events.length}` : `${events.length} events`}
            </span>
            <button
              onClick={()=>act('toggle')}
              disabled={events.length === 0}
              className="rounded-lg border border-border-subtle bg-bg-secondary px-2 py-1 text-text-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title={toggleLabel}
              aria-label={toggleLabel}
              type="button"
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button
              onClick={()=>act('step')}
              disabled={events.length === 0||atEnd}
              className="rounded-lg border border-border-subtle bg-bg-secondary px-2 py-1 text-text-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title="Step replay"
              aria-label="Step replay"
              type="button"
            >
              <SkipForward size={13} />
            </button>
            <button
              onClick={()=>act('reset')}
              disabled={events.length === 0}
              className="rounded-lg border border-border-subtle bg-bg-secondary px-2 py-1 text-text-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title="Reset replay"
              aria-label="Reset replay"
              type="button"
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>

        {currentReplayEvent && (
          <div role="region" aria-label="Replay frame" className="mb-3 rounded-lg border border-accent-purple/20 bg-accent-purple/10 p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-accent-purple">Replay Frame</div>
            <div className="mt-1 text-xs font-semibold text-text-secondary">{currentReplayEvent.label}</div>
            {resultDetail(currentReplayEvent,'replay','mt-1 line-clamp-3 text-[11px] leading-4 text-text-tertiary')}
          </div>
        )}

        {visibleEvents.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border-subtle bg-bg-secondary/40 p-3 text-xs text-text-tertiary">
            No timeline events yet. Send a task to start recording the run.
          </div>
        ) : (
          <div className="grid gap-2">
            {visibleEvents.map((event) => {
              const Icon = getEventIcon(event);
              return (
                <div key={event.id} className="flex items-start gap-3 rounded-lg bg-bg-secondary/50 p-2">
                  <Icon
                    size={14}
                    className={
                      event.type === 'error'
                        ? 'mt-0.5 shrink-0 text-red-400'
                        : event.success === false
                          ? 'mt-0.5 shrink-0 text-amber-300'
                          : 'mt-0.5 shrink-0 text-accent-teal'
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-text-secondary">{event.label}</span>
                      <span className="shrink-0 text-[10px] text-text-tertiary">
                        {new Date(event.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    {resultDetail(event,'live',`mt-1 text-[11px] leading-4 text-text-tertiary ${event.label==='History context'?'':'line-clamp-2'}`)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
