import { useLayoutEffect, useState } from 'react';
import { useAgentStore } from '../../store/useAgentStore';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { useFeatureFlags } from '../../store/useFeatureFlags';
import { SessionMessagePins, pinOwnerFromState, pinFeatureEnabled, pinRecordsFromState, type LivePinOwner } from './sessionMessagePins';

function visibleDocument(): boolean {
  try { return !document.hidden && document.visibilityState === 'visible'; }
  catch { return false; }
}
function livePinOwner(): LivePinOwner | undefined {
  try {
    const agents = useAgentStore.getState(), transcript = useTranscriptStore.getState(), flags = useFeatureFlags.getState();
    const owner = pinOwnerFromState(agents);
    if (!owner || !pinFeatureEnabled(flags) || !visibleDocument()) return;
    const records = pinRecordsFromState(transcript, owner);
    // Validate live identity again after reading all potentially stale
    // objects and visibility. Caller's snapshot receipt also remains exact.
    return records && visibleDocument() && agents === useAgentStore.getState() &&
      transcript === useTranscriptStore.getState() && flags === useFeatureFlags.getState() ? { owner, records } : undefined;
  } catch { return; }
}

export function useWorkspaceMessagePins(): SessionMessagePins {
  const [{ controller, lifetime }] = useState(() => {
    const lifetime = { active: false, pageHidden: false };
    return { lifetime, controller: new SessionMessagePins(() => {
      if (!lifetime.active || lifetime.pageHidden) return;
      const live = livePinOwner();
      return lifetime.active && !lifetime.pageHidden ? live : undefined;
    }) };
  });
  useLayoutEffect(() => {
    lifetime.active = true;
    const ownerOff = useAgentStore.subscribe((next, previous) => {
      // Store transitions, not just a committed React render, witness ABA.
      const nextOwner = pinOwnerFromState(next), beforeOwner = pinOwnerFromState(previous);
      if (nextOwner !== beforeOwner || !nextOwner) controller.retire();
      controller.refresh();
    });
    const transcriptOff = useTranscriptStore.subscribe((next, previous) => {
      const owner = controller.snapshot().owner;
      if (owner) {
        const previousRecords = pinRecordsFromState(previous, owner), nextRecords = pinRecordsFromState(next, owner);
        controller.observeRecords(owner, previousRecords ?? []);
        // Even an unpinned, previously rendered control cannot survive an
        // observed transcript-array ABA. Unrelated valid pins remain.
        controller.observeRecords(owner, nextRecords ?? [], !previousRecords || !nextRecords || previousRecords !== nextRecords);
      }
      controller.refresh();
    });
    const flagsOff = useFeatureFlags.subscribe((next, previous) => {
      const enabled = pinFeatureEnabled(next), wasEnabled = pinFeatureEnabled(previous);
      if (enabled !== wasEnabled || !enabled) controller.retire();
      controller.refresh();
    });
    const visibility = () => {
      if (!visibleDocument()) controller.retire();
      else controller.refresh();
    };
    // Retirement does not re-open during pagehide; a real pageshow/visible
    // transition permits a fresh empty owner, never restoration of pins.
    const pageHidden = () => { lifetime.pageHidden = true; controller.retire(); };
    const pageShown = () => { lifetime.pageHidden = false; controller.refresh(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pageHidden);
    window.addEventListener('pageshow', pageShown);
    controller.refresh();
    return () => {
      lifetime.active = false; ownerOff(); transcriptOff(); flagsOff();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', pageHidden);
      window.removeEventListener('pageshow', pageShown);
      controller.retire();
    };
  }, [controller, lifetime]);
  return controller;
}
