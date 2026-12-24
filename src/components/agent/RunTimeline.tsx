import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleDot, Hammer, Lightbulb, Pause, Play, Radio, RotateCcw, SkipForward } from 'lucide-react';
import type { TranscriptEvent } from '../../store/useTranscriptStore';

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
  const [isReplaying, setIsReplaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const replayEvents = useMemo(
    () => isReplaying ? events.slice(0, replayIndex + 1) : events,
    [events, isReplaying, replayIndex]
  );
  const visibleEvents = replayEvents.slice(-8).reverse();
  const currentReplayEvent = isReplaying ? events[replayIndex] : undefined;

  useEffect(() => {
    if (events.length === 0) {
      setIsReplaying(false);
      setReplayIndex(0);
      return;
    }

    setReplayIndex((index) => Math.min(index, events.length - 1));
  }, [events.length]);

  useEffect(() => {
    if (!isReplaying || events.length === 0) return;

    const timer = window.setInterval(() => {
      setReplayIndex((index) => {
        if (index >= events.length - 1) {
          setIsReplaying(false);
          return index;
        }
        return index + 1;
      });
    }, 950);

    return () => window.clearInterval(timer);
  }, [events.length, isReplaying]);

  const startReplay = () => {
    if (events.length === 0) return;
    setReplayIndex(0);
    setIsReplaying(true);
  };

  const stepReplay = () => {
    if (events.length === 0) return;
    setIsReplaying(true);
    setReplayIndex((index) => Math.min(events.length - 1, index + 1));
  };

  const resetReplay = () => {
    setIsReplaying(false);
    setReplayIndex(0);
  };

  return (
    <section className="border-b border-border-subtle bg-bg-secondary/30 px-6 py-3">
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
              {isReplaying ? `${replayIndex + 1}/${events.length}` : `${events.length} events`}
            </span>
            <button
              onClick={isReplaying ? () => setIsReplaying(false) : startReplay}
              disabled={events.length === 0}
              className="rounded-lg border border-border-subtle bg-bg-secondary px-2 py-1 text-text-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title={isReplaying ? 'Pause replay' : 'Replay run'}
              type="button"
            >
              {isReplaying ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button
              onClick={stepReplay}
              disabled={events.length === 0}
              className="rounded-lg border border-border-subtle bg-bg-secondary px-2 py-1 text-text-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title="Step replay"
              type="button"
            >
              <SkipForward size={13} />
            </button>
            <button
              onClick={resetReplay}
              disabled={events.length === 0}
              className="rounded-lg border border-border-subtle bg-bg-secondary px-2 py-1 text-text-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
              title="Reset replay"
              type="button"
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>

        {currentReplayEvent && (
          <div className="mb-3 rounded-lg border border-accent-purple/20 bg-accent-purple/10 p-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-accent-purple">Replay Frame</div>
            <div className="mt-1 text-xs font-semibold text-text-secondary">{currentReplayEvent.label}</div>
            <p className="mt-1 line-clamp-3 text-[11px] leading-4 text-text-tertiary">{currentReplayEvent.detail}</p>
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
                    <p role={event.label==='History context'?'status':undefined}
                      className={`mt-1 text-[11px] leading-4 text-text-tertiary ${event.label==='History context'?'':'line-clamp-2'}`}>{event.detail}</p>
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
