import { useState, useCallback, useEffect, useRef } from 'react';
import type { AgentEvent } from '../agent-core/types';
import { isRunScope, isTerminal, matchesRun, type RunScope, type ScopedAgentEvent } from '../agent-core/runScope';
import { listen, agentIPC } from '../lib/tauri';
import { beginOwnedRunStop, captureOwnedRunStop, finishOwnedRunStop, requestOwnedRunStop } from '../agent-core/ownedRunStop';
import { scopedProviderUsageTotals } from '../lib/recordedUsage';

type StreamStatus = 'idle' | 'thinking' | 'acting' | 'waiting';

type OwnedLifecycle = { scope: RunScope; startAcknowledged:boolean; stopAttempt:number };
const cancellationUnconfirmed = 'Could not confirm cancellation. Try Stop again.';
const terminalUnavailable = 'This run is no longer active, but its terminal result was not received. Its outcome is unknown; review any prior actions before retrying.';

function deriveStatus(events: AgentEvent[]): StreamStatus {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (isTerminal(event)) return 'idle';
    if (event.type === 'breakpoint_hit') return 'waiting';
    if (event.type === 'status_change') {
      if (event.status === 'thinking' || event.status === 'acting' || event.status === 'waiting') return event.status;
      return 'idle';
    }
  }
  return 'idle';
}

// Omitting an observer session makes the stream own the work it starts. A
// read-only panel can explicitly opt into events for a single displayed session.
export function useAgentStream(observerSessionId?: string | null) {
  const scope = useRef<RunScope | null>(null);
  const lifecycle = useRef<OwnedLifecycle | null>(null);
  const observer = observerSessionId !== undefined;
  const [events, setEvents] = useState<ScopedAgentEvent[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const listenerAvailable = useRef(false);
  const [streamReady, setStreamReady] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listenerAvailable.current = false;
    setStreamReady(false);
    if (observer) setEvents([]);

    listen('agent:event', ({ payload }: { payload: unknown }) => {
      if (disposed) return;
      if (observer ? !isRunScope(payload) || payload.sessionId !== observerSessionId : !matchesRun(scope.current, payload)) return;
      const event = payload as ScopedAgentEvent;
      setEvents(prev => prev.at(-1)?.runId === event.runId ? [...prev, event] : [event]);
      if (isTerminal(event)) {
        if (!observer) {
          finishOwnedRunStop(event);
          scope.current = null;
          lifecycle.current = null;
        }
        setIsRunning(false);
      } else setIsRunning(true);
    }).then(fn => {
      if (disposed) fn();
      else { unlisten = fn; listenerAvailable.current = true; setStreamReady(true); }
    }).catch(() => {
      // A missing native event subscription must not look like a ready
      // stream; do not start an execution whose terminal cannot be received.
      if (!disposed) { listenerAvailable.current = false; setStreamReady(false); }
    });

    return () => {
      disposed = true;
      listenerAvailable.current = false;
      if (!observer) lifecycle.current = null;
      unlisten?.();
    };
  }, [observer, observerSessionId]);

  const observed = observer ? events.filter(event => event.sessionId === observerSessionId) : events;
  const tokensUsed = scopedProviderUsageTotals(observed);
  const currentThought = observed.findLast(event => event.type === 'thought')?.content;
  const currentToolCall = observed.findLast(event => event.type === 'tool_call');
  const lastAnswer = observed.findLast(event => event.type === 'final_answer')?.content;

  const reportCancellationUnconfirmed = useCallback((owned:RunScope,stillOwned:()=>boolean) => {
    if (!stillOwned()) return;
    const event:ScopedAgentEvent={ type:'status_change',status:'acting',
      message:cancellationUnconfirmed,timestamp:Date.now(),...owned };
    setEvents(prev=>stillOwned()?[...prev,event]:prev);
  }, []);

  const abortOwned = useCallback(async (owned: RunScope) => {
    const entry=lifecycle.current;
    if (!entry || !matchesRun(scope.current,owned) || !matchesRun(entry.scope,owned)) return;
    const attempt=++entry.stopAttempt;
    // Only a Stop issued *after* the native start ACK can distinguish an
    // inactive accepted run from an abort that happened before native start.
    const acceptedAtRequest=entry.startAcknowledged;
    const stillOwned=()=>lifecycle.current===entry && matchesRun(scope.current,owned)
      && entry.stopAttempt===attempt;
    const unconfirmed=()=>reportCancellationUnconfirmed(owned,stillOwned);
    try {
      await agentIPC.abort(owned.runId);
    } catch {
      // Native may have cleared the RunGate but lost its terminal emission.
      // A rejected IPC does not authorize frontend completion or a probe.
      unconfirmed();
      return;
    }
    if (!acceptedAtRequest || !stillOwned()) return;
    // A successful exact abort may itself be a no-op on an already finished
    // run. Check the native gate, without guessing what the outcome was.
    let active: boolean;
    try { active=await agentIPC.isRunning(owned.runId); }
    catch { unconfirmed(); return; }
    if (!stillOwned()) return;
    if (active !== false) { unconfirmed(); return; }
    // This is an app-local unknown-result error, NOT an abort receipt or a
    // successful completion. An actual matching terminal wins if received
    // before the probe settles; obsolete attempts cannot release a queue.
    finishOwnedRunStop(owned);
    lifecycle.current=null;
    scope.current=null;
    setEvents(prev => [...prev, { type:'error',message:terminalUnavailable,recoverable:true,
      timestamp:Date.now(),...owned }]);
    setIsRunning(false);
  }, [reportCancellationUnconfirmed]);

  const abort = useCallback(async () => {
    const owned = scope.current;
    if (!owned || observer) return;
    // Stop intent is recorded before the asynchronous native bridge.
    requestOwnedRunStop(owned);
    await abortOwned(owned);
  }, [observer,abortOwned]);

  const canStart = useCallback(() => !observer && listenerAvailable.current && !scope.current, [observer]);

  const executeTask = useCallback(async (message: string, sessionId: string, onReserved?: () => void) => {
    if (!canStart()) return false;
    const owned = { runId: crypto.randomUUID(), sessionId };
    scope.current = owned;
    const entry:OwnedLifecycle={scope:owned,startAcknowledged:false,stopAttempt:0};
    lifecycle.current=entry;
    beginOwnedRunStop(owned,stillCurrent=>{
      // A modal Stop uses the runner's existing abort invocation; do not
      // issue an extra native command, modify the stop bit, or release FIFO.
      // A later explicit Stop, matching terminal, or owner replacement
      // invalidates a delayed failure from this modal attempt.
      const attempt=entry.stopAttempt;
      return ()=>reportCancellationUnconfirmed(owned,()=>stillCurrent()&&lifecycle.current===entry
        && matchesRun(scope.current,owned) && entry.stopAttempt===attempt);
    });
    const stop = captureOwnedRunStop(owned);
    setEvents([]);
    setIsRunning(true);
    try {
      // Reserve the exact stream synchronously before marking the queue
      // running; the runner must observe its queue record before native start.
      onReserved?.();
      await agentIPC.start(message, owned);
      if (lifecycle.current!==entry || !matchesRun(scope.current,owned)) return;
      entry.startAcknowledged=true;
      // An earlier abort may have been a successful no-op. Reissue it
      // only after native acceptance of this exact, still-owned run.
      if (stop.requested() && matchesRun(scope.current,owned)) await abortOwned(owned);
    } catch (error) {
      if (lifecycle.current!==entry || !matchesRun(scope.current, owned)) return;
      finishOwnedRunStop(owned);
      lifecycle.current = null;
      scope.current = null;
      setEvents([{
        type: 'error',
        message: error instanceof Error ? error.message : 'Agent execution failed to start.',
        recoverable: true,
        timestamp: Date.now(),
        ...owned,
      }]);
      setIsRunning(false);
    }
    return true;
  }, [canStart,abortOwned,reportCancellationUnconfirmed]);

  return {
    events: observed, tokensUsed, currentThought, currentToolCall,
    status: deriveStatus(observed), lastAnswer, isRunning, streamReady, canStart, executeTask, abort,
  };
}
