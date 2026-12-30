import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';
import { AppWindow } from 'lucide-react';
import { FreefallGuide } from './FreefallGuide';
import { FreeApiVisionPanel } from './FreeApiVisionPanel';
import { browserWindowPreviewOffer, framePointFromCanvasOffset, PreviewError, takeWindowPreview } from './captureWindowFrame';
import { recognizeWindowText, recognizeWindowTextWithRegions, WindowOcrError } from './recognizeWindowText';
import { cancelWindowTextExtraction, discardWindowSnapshot, finishWindowTextExtraction, isCurrentWindowWork } from './discardWindowSnapshot';
import type { WindowOcrText } from './windowOcrText';
import { prepareLocalOcrDraft, commitLocalOcrDraft, discardLocalOcrDraft,
  type LocalOcrDraftSource, type LocalOcrDraftSelection, type LocalOcrDraftReview } from './localOcrDraft';
import { composerDrafts, uniqueDraftOwner, type ComposerDraftScope } from '../../lib/composerDrafts';
import { localRegionOverlayBounds, type LocalRegionOverlayBounds, type WindowOcrRegions } from './windowOcrRegions';
import { availableOcrGuidePoints, pickOcrGuidePoint, type OcrGuideCatalogue, type OcrGuideOffer, type OcrGuidePoint } from './windowOcrGuidePoint';
import { describeWindowSnapshot, type WindowSnapshotSource } from './windowSnapshotDetails';
import { claimNativePreviewStatus, finishNativePreviewStatus, type NativePreviewStatusLease } from './nativePreviewStatusLease';
import { useAgentStore } from '../../store/useAgentStore';
import {
  CAPTURE_RESTART_MESSAGE, isWindowsNativePreviewHost, nativePreviewNotice,
  readNativeWindowPreviewState, takeNativeWindowPreview, reviewNativeWindowControl, retireNativeWindowControl,
  type NativePreviewState, type NativeWindowFrame, type NativeControlResult,
} from './captureNativeWindowFrame';

type Frame = Awaited<ReturnType<typeof takeWindowPreview>> & { source: WindowSnapshotSource; guideSerial: number; guideScope: ComposerDraftScope; controlReview: boolean };
type ControlLease = Readonly<{ token: string; frame: Frame; review: symbol }>;
type ControlAttempt = { readonly lease: ControlLease; readonly controller: AbortController; started: boolean };
type LocalReadReceipt = LocalOcrDraftSource & Readonly<{ frame: Frame; review: symbol; scope: ComposerDraftScope }>;
type LocalDraftAttempt = Readonly<{
  receipt: LocalReadReceipt; input: HTMLTextAreaElement; selection: LocalOcrDraftSelection;
  review: LocalOcrDraftReview; controller: AbortController;
}>;
type RegionReceipt = Readonly<{ frame: Frame; result: WindowOcrRegions }>;
type GuidePick = Readonly<{ frame: Frame; x: number; y: number; ocrReceipt?: RegionReceipt }>;
type ReadFocusRestore = { review: symbol; frame: Frame; dialog: HTMLDialogElement; button: HTMLButtonElement };
type NativeStatusFocusRestore = { lease: NativePreviewStatusLease; dialog: HTMLDialogElement; button: HTMLButtonElement };
function statusScope(review: symbol | null) {
  const state = useAgentStore.getState();
  return { review, sessionId: state.currentSessionId, workspace: state.view === 'workspace' };
}
function ownerAt(state: ReturnType<typeof useAgentStore.getState>, owner: string | null) {
  try {
    return state.view === 'workspace' && state.currentSessionId === owner &&
      uniqueDraftOwner(state.currentSessionId, state.sessions) === owner;
  } catch { return false; }
}
function ownerCurrent(owner: string | null) {
  try {
    const state = useAgentStore.getState();
    return ownerAt(state, owner) && useAgentStore.getState() === state;
  } catch { return false; }
}
function openModal(root: HTMLDialogElement) {
  try {
    if (!root.isConnected || !root.open) return false;
    // An open non-modal dialog is not the user-approved modal. On older
    // hosts without this selector, keep the existing showModal/open check.
    const supportsModal = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' &&
      CSS.supports('selector(:modal)');
    return (!supportsModal || root.matches(':modal')) && root.isConnected && root.open;
  } catch { return false; }
}
export function WindowPreview({ ownerSessionId }: { ownerSessionId: string | null }) {
  const [opened, setOpened] = useState<symbol | null>(null);
  // The ref covers opening as well as the committed dialog. An ABA store
  // transition must retire the local review even before React renders it.
  const previewActive = useRef<symbol | null>(null);
  const [nativeState, setNativeState] = useState<NativePreviewState>('checking');
  const liveNativeState = useRef<NativePreviewState>('checking');
  const [retryingNativeStatus, setRetryingNativeStatus] = useState(false);
  const nativeStatusAttempt = useRef<NativePreviewStatusLease | null>(null);
  const retryNativeStatusButton = useRef<HTMLButtonElement>(null);
  const restoreNativeStatusFocus = useRef<NativeStatusFocusRestore | null>(null);
  const [busy, setBusy] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlNotice, setControlNotice] = useState('');
  const controlLease = useRef<ControlLease | null>(null);
  const activeControl = useRef<ControlAttempt | null>(null);
  const [status, setStatus] = useState('');
  const [reading, setReading] = useState(false);
  const [windowText, setWindowText] = useState<WindowOcrText | null>(null);
  const recognizedTextInput = useRef<HTMLTextAreaElement>(null);
  const reviewedDraftExcerpt = useRef<HTMLPreElement>(null);
  const localReadReceipt = useRef<LocalReadReceipt | null>(null);
  const localDraftAttempt = useRef<LocalDraftAttempt | null>(null);
  const committingDraftAttempt = useRef<LocalDraftAttempt | null>(null);
  const [draftReview, setDraftReview] = useState<LocalDraftAttempt | null>(null);
  const [draftNotice, setDraftNotice] = useState('');
  const [lineRegionFrame, setLineRegionFrame] = useState<Frame | null>(null);
  const lineRegionChoice = useRef<Frame | null>(null);
  // Geometry is only from the exact opted-in local recognition of this still.
  const [windowRegions, setWindowRegions] = useState<RegionReceipt | null>(null);
  const liveRegions = useRef<RegionReceipt | null>(null);
  const guideRegionBinding = useRef<RegionReceipt | null>(null);
  const guideEpoch = useRef(0);
  const [guideVersion, setGuideVersion] = useState(0);
  const retireGuideAssist = useRef<(() => void) | null>(null);
  const [regionLayout, setRegionLayout] = useState<{
    frame: Frame; result: WindowOcrRegions; bounds: LocalRegionOverlayBounds;
  } | null>(null);
  const regionHost = useRef<HTMLDivElement>(null);
  const extraction = useRef<AbortController | null>(null);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const guideSerial = useRef(0);
  const [guideRevoked, setGuideRevoked] = useState(false);
  const [guidePick, setGuidePick] = useState<GuidePick | null>(null);
  const liveGuidePick = useRef<GuidePick | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const launchButton = useRef<HTMLButtonElement>(null);
  const browserPickerButton = useRef<HTMLButtonElement>(null);
  const nativePickerButton = useRef<HTMLButtonElement>(null);
  const controlPickerButton = useRef<HTMLButtonElement>(null);
  const reviewControlButton = useRef<HTMLButtonElement>(null);
  const cancelControlButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const readButton = useRef<HTMLButtonElement>(null);
  const cancelReadButton = useRef<HTMLButtonElement>(null);
  const restoreReadFocus = useRef<ReadFocusRestore | null>(null);
  const request = useRef<AbortController | null>(null);
  const frame = useRef<Frame | null>(null);
  const retireVision = useRef<(() => void) | null>(null);
  const nativeWindows = isWindowsNativePreviewHost();
  const blocked = nativeWindows && nativeState !== 'ready';
  const nativeShell = '__TAURI_INTERNALS__' in window;
  const browserOffer = browserWindowPreviewOffer(
    nativeShell, nativeWindows, globalThis.isSecureContext, navigator.mediaDevices?.getDisplayMedia,
  );
  const supported = browserOffer.offered;

  const retireDraftAttempt = useCallback(() => {
    const old = localDraftAttempt.current;
    localDraftAttempt.current = null;
    if (committingDraftAttempt.current === old) committingDraftAttempt.current = null;
    if (old) { discardLocalOcrDraft(old.review); old.controller.abort(); }
  }, []);
  const retireLocalRead = useCallback(() => {
    // No old worker result or selection can authorize a later draft review.
    localReadReceipt.current = null;
    retireDraftAttempt();
  }, [retireDraftAttempt]);
  const clearGuidePick = useCallback(() => {
    liveGuidePick.current = null; setGuidePick(null);
  }, []);
  const retireRegions = useCallback(() => {
    liveRegions.current = null;
    if (guideRegionBinding.current) {
      // If a confirmed named point depended on this read, retire the entire
      // derived guide before aborting any pending suggestion or rerendering.
      guideRegionBinding.current = null;
      const next = ++guideEpoch.current;
      clearGuidePick(); setGuideVersion(next); retireGuideAssist.current?.();
    }
    setWindowRegions(null);
  }, [clearGuidePick]);
  const retireControl = useCallback(() => {
    // Break renderer authority first: no reentrant/late callback may own
    // this exact lease or action after a retirement.
    const old = controlLease.current, active = activeControl.current;
    controlLease.current = null; activeControl.current = null;
    setControlBusy(false);
    if (active) active.controller.abort(); // adapter also revokes its exact token
    if (old) void retireNativeWindowControl(old.token);
    if (active && !active.started) void retireNativeWindowControl(active.lease.token);
  }, []);
  const clear = useCallback(() => {
    retireControl();
    restoreReadFocus.current = null;
    clearGuidePick(); retireRegions();
    retireLocalRead();
    lineRegionChoice.current = null;
    try { retireVision.current?.(); }
    finally { discardWindowSnapshot({ request, extraction, frame, host }); }
  }, [retireLocalRead, clearGuidePick, retireRegions, retireControl]);
  const close = useCallback(() => {
    previewActive.current = null;
    nativeStatusAttempt.current = null;
    restoreNativeStatusFocus.current = null;
    setRetryingNativeStatus(false);
    clear();
    dialog.current?.close();
    setPoint(null); setStatus(''); setBusy(false); setOpened(null); setControlNotice('');
    setReading(false); setWindowText(null); setWindowRegions(null); setLineRegionFrame(null);
    setDraftReview(null); setDraftNotice('');
  }, [clear]);
  const discard = useCallback(() => {
    clear();
    setPoint(null); setReading(false); setWindowText(null); setWindowRegions(null); setLineRegionFrame(null);
    setDraftReview(null); setDraftNotice('');
    setStatus('Snapshot and recognized text discarded. No new window was requested.');
    setControlNotice('');
    // The discard button disappears with the snapshot. Move focus to a
    // stable control inside the same dialog, never to an OS picker.
    closeButton.current?.focus();
  }, [clear]);
  useLayoutEffect(() => {
    // App keeps the workspace mounted while its view is hidden. The store
    // notification, not a later render or document visibility event, owns
    // local preview lifetime. Retire only this already-open/opening review.
    const off = useAgentStore.subscribe((next, previous) => {
      // Compare this notification's snapshot as well as live ownership:
      // an earlier listener can restore the same ID during notification.
      const review = previewActive.current;
      if (review && (!ownerAt(previous, ownerSessionId) || !ownerAt(next, ownerSessionId) || !ownerCurrent(ownerSessionId)) &&
          previewActive.current === review) close();
    });
    const offDraft = composerDrafts.subscribe(() => {
      if (frame.current && !composerDrafts.isCurrent(frame.current.guideScope)) {
        if (frame.current.controlReview) {
          const wasReviewing = activeControl.current !== null;
          retireControl();
          setControlNotice(wasReviewing
            ? 'The composer changed. Control review cancelled; an already issued request cannot be undone.'
            : 'The control review expired when the composer changed. Choose a new window.');
        }
        if (dialog.current?.contains(document.activeElement) && document.activeElement?.closest('[data-freefall-guide]')) {
          closeButton.current?.focus({preventScroll:true});
        }
        setGuideRevoked(true); clearGuidePick(); retireGuideAssist.current?.();
      }
      if (localReadReceipt.current && !composerDrafts.isCurrent(localReadReceipt.current.scope)) {
        // A composer-only generation change retires the draft bridge,
        // even if ordinary local OCR stays visible. An invalid underlying
        // session is separately retired by the store observer above.
        // Same-scope draft edits and successful append notifications are not
        // owner transitions: the reviewed append's snapshot check handles edits.
        retireLocalRead(); setDraftReview(null);
        setDraftNotice('The composer session changed. Read this still locally again to prepare a new draft excerpt.');
      }
    });
    return () => {
      off(); offDraft(); previewActive.current = null; nativeStatusAttempt.current = null;
      restoreNativeStatusFocus.current = null; clear();
    };
  }, [close, clear, retireLocalRead, clearGuidePick, retireControl, ownerSessionId]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) close(); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', close);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', close);
    };
  }, [close]);
  useEffect(() => {
    if (!opened || previewActive.current !== opened) return;
    const root = dialog.current;
    const exact = () => !!root && previewActive.current === opened && dialog.current === root &&
      root.isConnected && !document.hidden &&
      !Array.from(document.querySelectorAll('dialog[open]')).some(other => other !== root) &&
      previewActive.current === opened && dialog.current === root;
    try {
      if (!root || !exact() || !ownerCurrent(ownerSessionId) || !exact()) {
        if (previewActive.current === opened) close(); return;
      }
      if (!root.open) root.showModal();
      if ((!exact() || !openModal(root) || !ownerCurrent(ownerSessionId) || !exact() || !openModal(root)) &&
          previewActive.current === opened) close();
    } catch { if (previewActive.current === opened) close(); }
  }, [opened, ownerSessionId, close]);
  // Only the existing read-only latch query. A manual recheck never opens
  // either picker, and it cannot clear a restart-required/unavailable latch.
  const checkNativeStatus = useCallback(async (review: symbol, sessionId: string | null, retry: boolean) => {
    const root = dialog.current;
    const exact = () => !!root && previewActive.current === review && dialog.current === root &&
      openModal(root) && !document.hidden && previewActive.current === review && dialog.current === root;
    const ownsStatus = () => exact() && ownerCurrent(sessionId) && exact();
    if (!ownsStatus() || liveNativeState.current !== (retry ? 'active' : 'checking')) return;
    const lease = claimNativePreviewStatus(nativeStatusAttempt, review, sessionId, retry, statusScope(previewActive.current));
    if (!lease) return;
    if (retry) setRetryingNativeStatus(true);
    const state = await readNativeWindowPreviewState();
    if (!finishNativePreviewStatus(nativeStatusAttempt, lease, statusScope(previewActive.current))) return;
    if (!ownsStatus()) { if (previewActive.current === review) close(); return; }
    const button = retryNativeStatusButton.current;
    const currentDialog = dialog.current;
    restoreNativeStatusFocus.current = retry && state !== 'active' && currentDialog?.open && button &&
      currentDialog.contains(button) && document.activeElement === button
      ? { lease, dialog: currentDialog, button } : null;
    // Update the live gate before React commits, so a stale active button
    // cannot start another check after the ready/blocked response.
    liveNativeState.current = state;
    setNativeState(state);
    setRetryingNativeStatus(false);
  }, [close]);
  useEffect(() => {
    if (opened && nativeWindows) void checkNativeStatus(opened, ownerSessionId, false);
  }, [opened, nativeWindows, ownerSessionId, checkNativeStatus]);
  useLayoutEffect(() => {
    if (retryingNativeStatus) return;
    const pending = restoreNativeStatusFocus.current;
    restoreNativeStatusFocus.current = null;
    const scope = statusScope(previewActive.current);
    if (!pending || !scope.workspace || scope.review !== pending.lease.review || scope.sessionId !== pending.lease.sessionId ||
      dialog.current !== pending.dialog || !pending.dialog.open) return;
    const focused = document.activeElement;
    if (focused !== pending.button && focused !== pending.dialog &&
      focused !== document.body && focused !== document.documentElement) return;
    // The retry button has disappeared. Return to a stable local control,
    // not a capture button or the OS picker, without stealing other focus.
    const target = closeButton.current;
    if (target && pending.dialog.contains(target)) target.focus({ preventScroll: true });
  }, [nativeState, retryingNativeStatus]);

  function openPreview(event: MouseEvent<HTMLButtonElement>) {
    const control = event.currentTarget;
    const exact = () => control === launchButton.current && control.isConnected && !control.disabled &&
      !previewActive.current && !document.hidden && !document.querySelector('dialog[open]') &&
      control === launchButton.current && !previewActive.current;
    try {
      if (!event.nativeEvent.isTrusted || !exact() || !ownerCurrent(ownerSessionId) || !exact()) return;
    } catch { return; }
    const review = Symbol();
    previewActive.current = review;
    liveNativeState.current = 'checking';
    setNativeState('checking'); setRetryingNativeStatus(false); setOpened(review);
  }

  async function capture(event: MouseEvent<HTMLButtonElement>, native = false, controlReview = false) {
    const review = opened, root = dialog.current, target = host.current, control = event.currentTarget;
    if (!event.nativeEvent.isTrusted || !review || !root || !target || controlReview && !native) return;
    const reviewRefs = () => previewActive.current === review && dialog.current === root && host.current === target;
    const controlRef = () => control === (controlReview ? controlPickerButton.current : native ? nativePickerButton.current : browserPickerButton.current);
    const exactReview = () => reviewRefs() && openModal(root) && target.isConnected &&
      root.contains(target) && !document.hidden && reviewRefs();
    const exactChoice = () => controlRef() && control.isConnected && root.contains(control) &&
      ('__TAURI_INTERNALS__' in window) === nativeShell && isWindowsNativePreviewHost() === nativeWindows &&
      (native ? nativeWindows : supported && globalThis.isSecureContext &&
        typeof navigator.mediaDevices?.getDisplayMedia === 'function') && controlRef();
    const ownsReview = () => {
      try { return exactReview() && ownerCurrent(ownerSessionId) && exactReview(); }
      catch { return false; }
    };
    let revoked = false;
    const ownsChoice = () => {
      if (revoked) return false;
      try {
        if (ownsReview() && exactChoice() && ownerCurrent(ownerSessionId) &&
            exactReview() && exactChoice() && reviewRefs() && controlRef()) return true;
      } catch { /* malformed local state or host is a refusal */ }
      // An observed retirement is permanent for this one gesture, even if
      // the equal-looking owner/host is restored before cleanup finishes.
      revoked = true;
      return false;
    };
    const nativeReady = () => !nativeWindows || !blocked && liveNativeState.current === 'ready';
    const canPick = () => ownsChoice() && nativeReady() && reviewRefs() && controlRef();
    if (!canPick() || control.disabled || busy || request.current || activeControl.current) return;
    // Retiring previous local data can notify other owners synchronously.
    // Recheck the exact review/button before using the original gesture.
    try { clear(); }
    catch {
      if (ownsReview()) setStatus('Could not retire the previous local review. Close and reopen the preview before trying again.');
      return;
    }
    if (!canPick() || control.disabled || busy || request.current || activeControl.current) return;
    const controller = new AbortController();
    request.current = controller;
    const ownsAttempt = () => isCurrentWindowWork(request, controller) && canPick() &&
      isCurrentWindowWork(request, controller);
    // Bind the guide to the owner at the actual picker request, not a later
    // same-ID generation that might exist when the picker returns.
    const guideScope = composerDrafts.getScope();
    let result: NativeWindowFrame | undefined;
    let published = false;
    try {
      setGuideRevoked(false); clearGuidePick(); setReading(false); setWindowText(null);
      setWindowRegions(null); setLineRegionFrame(null); setDraftReview(null); setDraftNotice('');
      setPoint(null); setControlNotice('');
      if (!ownsAttempt() || control.disabled) return;
      setBusy(true); // the exact accepted button may now be disabled by our busy state
      setStatus(controlReview
        ? 'Choose one Windows window for a local snapshot and control review. A later native confirmation is still required.'
        : 'Choose one application window in the system picker. To stop before choosing, cancel the picker itself.');
      // Stay in the trusted event's synchronous stack until handing off to
      // the existing adapter. The native OS picker still asks for its own
      // selection and confirmation; this local gesture is not that consent.
      if (!ownsAttempt()) return;
      result = native ? await takeNativeWindowPreview(controller.signal, controlReview)
        : await takeWindowPreview(controller.signal);
      if (Boolean(result.controlLease) !== controlReview) throw new PreviewError('The native control snapshot was unavailable.');
      if (!ownsAttempt()) return;
      if (controlReview && !composerDrafts.isCurrent(guideScope)) throw new PreviewError('The composer changed. No control review was kept.');
      result.canvas.className = 'block max-h-[46vh] max-w-full';
      result.canvas.setAttribute('role', 'img');
      result.canvas.setAttribute('aria-label', 'Local snapshot of the chosen window');
      if (!ownsAttempt()) return;
      target.replaceChildren(result.canvas);
      if (!target.contains(result.canvas)) throw new PreviewError('No preview: the local review changed before the still could be displayed.');
      if (!ownsAttempt()) return;
      const currentFrame: Frame = { canvas: result.canvas, width: result.width, height: result.height,
        guideSerial: ++guideSerial.current, guideScope, controlReview,
        source: native ? 'windows-native' : 'browser-webview' };
      frame.current = currentFrame;
      if (result.controlLease) controlLease.current = Object.freeze({ token: result.controlLease, frame: currentFrame, review });
      published = true;
      setStatus(controlReview
        ? 'Snapshot ready. Sharing stopped. Review one supported control in the same window, or discard the snapshot.'
        : 'Snapshot ready. Sharing stopped. Click the image to inspect a frame coordinate.');
    } catch (err) {
      if (ownsAttempt()) {
        if (native && err instanceof PreviewError && err.message === CAPTURE_RESTART_MESSAGE) {
          liveNativeState.current = 'restart-required';
          setNativeState('restart-required');
        }
        const denied = err instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(err.name);
        setStatus(denied ? 'Window selection cancelled or denied. Nothing was captured.'
          : err instanceof PreviewError ? err.message
          : 'No preview: the host could not share a single window.');
      }
    } finally {
      try {
        // Remove and zero only this unpublished result, never a newer frame.
        if (result && !published) {
          if (result.controlLease) void retireNativeWindowControl(result.controlLease);
          result.canvas.width = 0; result.canvas.height = 0; result.canvas.remove();
        }
      } finally {
        if (request.current === controller) {
          // A deliberate native restart-required error leaves its existing
          // blocked notice visible; choice identity is separate from ready.
          const current = ownsChoice();
          if (request.current === controller) {
            if (!current && previewActive.current === review) close();
            else {
              request.current = null;
              if (current) setBusy(false);
            }
          }
        }
      }
    }
  }

  // One trusted gesture opens a second native consent path. No picture
  // coordinate, model command or control selector crosses IPC.
  async function reviewControl(event: MouseEvent<HTMLButtonElement>) {
    const lease = controlLease.current, root = dialog.current, wrapper = host.current;
    const control = event.currentTarget;
    if (!lease || !root || !wrapper || !event.nativeEvent.isTrusted || !nativeWindows) return;
    const sameFrame = () => previewActive.current === lease.review && dialog.current === root &&
      host.current === wrapper && frame.current === lease.frame && lease.frame.controlReview &&
      lease.frame.source === 'windows-native' && lease.frame.canvas.isConnected &&
      wrapper.isConnected && wrapper.contains(lease.frame.canvas) && root.contains(wrapper) && !document.hidden;
    const exact = () => {
      try { return sameFrame() && openModal(root) && ownerCurrent(ownerSessionId) &&
        composerDrafts.isCurrent(lease.frame.guideScope) && sameFrame(); }
      catch { return false; }
    };
    if (!exact() || controlLease.current !== lease || control !== reviewControlButton.current ||
        control.disabled || !control.isConnected || !root.contains(control) || busy || request.current ||
        reading || extraction.current || activeControl.current || liveNativeState.current !== 'ready') return;
    const controller = new AbortController();
    const attempt: ControlAttempt = { lease, controller, started: false };
    controlLease.current = null; // one opportunity, even cancel/failure
    activeControl.current = attempt;
    const owns = () => activeControl.current === attempt && !controller.signal.aborted && exact() &&
      activeControl.current === attempt;
    const finish = (outcome: NativeControlResult) => {
      activeControl.current = null;
      discard(); // never leave the old potentially stale frame actionable
      setControlNotice(outcome === 'request-returned'
        ? 'One approved control request returned. The app change is not verified. Choose a fresh snapshot to inspect it.'
        : outcome === 'cancelled' ? 'Control review cancelled. No control action was confirmed.'
        : outcome === 'refused' ? 'No control action was confirmed. Choose a new window to review again.'
        : 'The control request result is uncertain. An issued request cannot be undone. Do not retry automatically.');
      // One read-only state check, not another capture or provider retry.
      liveNativeState.current = 'checking'; setNativeState('checking');
      void checkNativeStatus(lease.review, ownerSessionId, false);
    };
    setControlBusy(true); setControlNotice('');
    setStatus('Choose the control and confirm Invoke once in the native Windows dialog. No pointer movement.');
    try {
      if (!owns()) return;
      attempt.started = true;
      const outcome = await reviewNativeWindowControl(lease.token, controller.signal);
      if (owns()) finish(outcome);
    } catch {
      if (owns()) finish('request-uncertain');
    } finally {
      if (activeControl.current === attempt) {
        // A retired chooser/owner may have returned late. Revoke exact
        // token before dropping this generation, never a newer attempt.
        activeControl.current = null; controller.abort();
        if (!attempt.started) void retireNativeWindowControl(lease.token);
        setControlBusy(false);
      }
    }
  }

  function cancelControlReview(event: MouseEvent<HTMLButtonElement>) {
    const attempt = activeControl.current, root = dialog.current, control = event.currentTarget;
    if (!attempt || !root || control !== cancelControlButton.current || !control.isConnected ||
        !root.contains(control) || !event.nativeEvent.isTrusted || previewActive.current !== attempt.lease.review ||
        frame.current !== attempt.lease.frame || !openModal(root) || !ownerCurrent(ownerSessionId) ||
        activeControl.current !== attempt) return;
    const review = attempt.lease.review;
    discard(); // cancels the exact token before releasing renderer references
    setControlNotice('Cancellation requested. Dismiss the native dialog if it is open. An already issued request cannot be undone.');
    liveNativeState.current = 'checking'; setNativeState('checking');
    void checkNativeStatus(review, ownerSessionId, false);
  }

  function cancelRead() {
    if (!cancelWindowTextExtraction(extraction)) return;
    retireLocalRead(); setDraftReview(null); setDraftNotice('');
    setWindowText(null);
    retireRegions();
    setStatus('Cancelling local text reading…');
  }
  useLayoutEffect(() => {
    if (reading) return;
    const pending = restoreReadFocus.current;
    restoreReadFocus.current = null;
    if (!pending || previewActive.current !== pending.review || frame.current !== pending.frame ||
      dialog.current !== pending.dialog || !pending.dialog.open) return;
    // The transient Cancel control has gone away. Do not take focus back
    // from another control the user chose before the React commit.
    const focused = document.activeElement;
    if (focused !== pending.button && focused !== pending.dialog &&
      focused !== document.body && focused !== document.documentElement) return;
    const target = readButton.current;
    if (target && !target.disabled && pending.dialog.contains(target)) target.focus({ preventScroll: true });
  }, [reading]);

  async function readText() {
    const currentFrame = frame.current;
    if (!currentFrame || currentFrame.controlReview || reading || extraction.current) return;
    const readReview = previewActive.current;
    retireLocalRead(); setDraftReview(null); setDraftNotice('');
    const controller = new AbortController();
    extraction.current = controller;
    setReading(true);
    setWindowText(null);
    retireRegions();
    setStatus('Reading visible English text locally…');
    try {
      // Same explicit local read; the default legacy path is unchanged.
      let result: WindowOcrText, regions: WindowOcrRegions | undefined;
      if (lineRegionChoice.current === currentFrame) {
        const enriched = await recognizeWindowTextWithRegions(currentFrame.canvas, controller.signal);
        result = { text: enriched.text, truncated: enriched.truncated };
        regions = enriched.regions;
      } else {
        result = await recognizeWindowText(currentFrame.canvas, controller.signal);
      }
      if (!isCurrentWindowWork(extraction, controller) || frame.current !== currentFrame) return;
      if (result.text) {
        const exactResult = Object.freeze({ text: result.text, truncated: result.truncated });
        const scope = statusScope(previewActive.current), draftScope = composerDrafts.getScope();
        if (readReview && scope.review === readReview && scope.workspace && scope.sessionId === ownerSessionId &&
            frame.current === currentFrame && dialog.current?.open && !document.hidden &&
            draftScope.owner === ownerSessionId && composerDrafts.isCurrent(draftScope)) {
          localReadReceipt.current = Object.freeze({
            owner: ownerSessionId, frame: currentFrame, review: readReview, result: exactResult, scope: draftScope,
          });
        }
        setWindowText(exactResult);
        if (regions) {
          const receipt = Object.freeze({frame: currentFrame, result: Object.freeze({
            ...regions, rectangles: Object.freeze(regions.rectangles.map(rect => Object.freeze({...rect}))),
          })});
          liveRegions.current = receipt;
          setWindowRegions(receipt);
        }
        setStatus('Text read locally. Nothing was sent to your chat or model.');
      } else {
        setStatus('No readable English text was found in this snapshot.');
      }
    } catch (error) {
      if (isCurrentWindowWork(extraction, controller) && frame.current === currentFrame) {
        setStatus(error instanceof WindowOcrError ? error.message : 'Local text extraction could not run in this host.');
      }
    } finally {
      if (finishWindowTextExtraction(extraction, controller)) {
        // Success, no readable text, failure and explicit Cancel all remove
        // the same transient control. Restore only its exact current focus.
        const button = cancelReadButton.current;
        const currentDialog = dialog.current;
        restoreReadFocus.current = opened && previewActive.current === opened && frame.current === currentFrame &&
          currentDialog?.open && button && currentDialog.contains(button) && document.activeElement === button
          ? { review: opened, frame: currentFrame, dialog: currentDialog, button } : null;
        if (controller.signal.aborted) {
          // Close/Discard invalidate the slot before abort, so only the
          // explicit Cancel reading action can take this keep-snapshot path.
          setWindowText(null);
          retireRegions();
          setStatus('Text reading cancelled. Snapshot kept. No new window was requested.');
        }
        setReading(false);
      }
    }
  }

  function ownsLocalRead(receipt: LocalReadReceipt) {
    const state = useAgentStore.getState();
    return localReadReceipt.current === receipt && frame.current === receipt.frame &&
      previewActive.current === receipt.review && dialog.current?.open === true && !document.hidden &&
      state.view === 'workspace' && state.currentSessionId === receipt.owner &&
      uniqueDraftOwner(state.currentSessionId, state.sessions) === receipt.owner &&
      receipt.scope.owner === receipt.owner && composerDrafts.isCurrent(receipt.scope);
  }
  function currentLocalSelection(receipt: LocalReadReceipt) {
    const input = recognizedTextInput.current;
    if (!ownsLocalRead(receipt) || !input?.isConnected || !dialog.current?.contains(input) ||
        !input.readOnly || input.value !== receipt.result.text) return null;
    return { input, selection: Object.freeze({ value: input.value, start: input.selectionStart, end: input.selectionEnd }) };
  }
  function sameLocalSelection(receipt: LocalReadReceipt, input: HTMLTextAreaElement, selection: LocalOcrDraftSelection) {
    const current = currentLocalSelection(receipt);
    return Boolean(current && current.input === input && current.selection.value === selection.value &&
      current.selection.start === selection.start && current.selection.end === selection.end);
  }
  function prepareSelectedDraft(event: MouseEvent<HTMLButtonElement>) {
    if (!event.nativeEvent.isTrusted || !event.currentTarget.isConnected || !dialog.current?.contains(event.currentTarget) || localDraftAttempt.current || committingDraftAttempt.current) return;
    const receipt = localReadReceipt.current;
    const selected = receipt && currentLocalSelection(receipt);
    if (!receipt || !selected) { setDraftNotice('Select visible local OCR text to review for your draft.'); return; }
    const controller = new AbortController();
    const owns = () => sameLocalSelection(receipt, selected.input, selected.selection);
    const prepared = prepareLocalOcrDraft(receipt, selected.selection, controller.signal, owns);
    if (prepared.ok === false) { controller.abort(); if (ownsLocalRead(receipt)) setDraftNotice(prepared.message); return; }
    if (!owns()) { discardLocalOcrDraft(prepared.review); controller.abort(); return; }
    const attempt = Object.freeze({ receipt, input: selected.input, selection: selected.selection,
      review: prepared.review, controller });
    localDraftAttempt.current = attempt;
    setDraftReview(attempt); setDraftNotice('');
  }
  function localSelectionChanged(event: SyntheticEvent<HTMLTextAreaElement>) {
    const attempt = localDraftAttempt.current;
    if (!attempt || event.currentTarget !== attempt.input) return;
    if (sameLocalSelection(attempt.receipt, attempt.input, attempt.selection)) return;
    retireDraftAttempt(); setDraftReview(null);
    if (ownsLocalRead(attempt.receipt)) setDraftNotice('The selected text changed. Review the new selection before adding it.');
  }
  function cancelDraftReview() {
    if (!draftReview || localDraftAttempt.current !== draftReview || committingDraftAttempt.current) return;
    retireDraftAttempt(); setDraftReview(null); setDraftNotice('Review cancelled. Your draft was not changed.');
  }
  function confirmSelectedDraft(event: MouseEvent<HTMLButtonElement>) {
    const attempt = draftReview;
    if (!event.nativeEvent.isTrusted || !event.currentTarget.isConnected || !dialog.current?.contains(event.currentTarget) ||
        !attempt || localDraftAttempt.current !== attempt || committingDraftAttempt.current) return;
    // The rendered review is consumed before any attempt. Keep the exact
    // controller reachable through a synchronous commit: retiring the local
    // receipt (including a same-session view ABA inside a storage read) must
    // still abort the shared reviewed-append guard before it can write.
    committingDraftAttempt.current = attempt; setDraftReview(null);
    let notice = 'Could not confirm the local draft update. Inspect the draft before trying again.';
    try {
      const selected = currentLocalSelection(attempt.receipt), excerpt = reviewedDraftExcerpt.current;
      if (!selected || selected.input !== attempt.input || !excerpt?.isConnected ||
          !dialog.current?.contains(excerpt) || excerpt.textContent !== attempt.review.text) {
        notice = 'The selected or reviewed text changed. Review it again.';
      } else {
        const result = commitLocalOcrDraft(attempt.review, attempt.receipt, selected.selection, attempt.controller.signal);
        notice = result.ok === true
          ? 'Selected text added to your locally saved draft. Nothing was sent. Close the preview to edit your draft.'
          : result.message;
      }
    } catch { /* keep the truthful unconfirmed outcome */ }
    finally {
      // A reentrant retirement has already consumed and aborted this exact
      // attempt. It must not release or cancel a different, newer review.
      if (localDraftAttempt.current === attempt) localDraftAttempt.current = null;
      if (committingDraftAttempt.current === attempt) committingDraftAttempt.current = null;
      discardLocalOcrDraft(attempt.review); attempt.controller.abort();
    }
    if (ownsLocalRead(attempt.receipt)) setDraftNotice(notice);
  }

  const snapshot = frame.current;
  const guideIsCurrent = useCallback(() => {
    const scope = statusScope(previewActive.current);
    return Boolean(!guideRevoked && guideEpoch.current === guideVersion && snapshot && opened && scope.review === opened && scope.workspace &&
      scope.sessionId === ownerSessionId && snapshot.guideScope.owner === ownerSessionId &&
      composerDrafts.isCurrent(snapshot.guideScope) && frame.current === snapshot &&
      dialog.current?.open && !document.hidden && host.current?.contains(snapshot.canvas));
  }, [guideRevoked, guideVersion, snapshot, opened, ownerSessionId]);
  const visibleLocalRead = localReadReceipt.current;
  const snapshotDetails = snapshot ? describeWindowSnapshot(snapshot.source, snapshot.width, snapshot.height,
    snapshot.canvas.width, snapshot.canvas.height) : null;
  const localRegions = snapshot && lineRegionFrame === snapshot && lineRegionChoice.current === snapshot && windowRegions && windowRegions.frame === snapshot
    && windowRegions.result.width === snapshot.canvas.width && windowRegions.result.height === snapshot.canvas.height
    ? windowRegions.result : null;
  useLayoutEffect(() => {
    // The canvas is not drawn on. Align a passive sibling only to its exact
    // local rendered CSS box, and fail closed if the layout cannot be measured.
    const wrapper = regionHost.current;
    if (!snapshot || !localRegions?.rectangles.length || !wrapper || typeof ResizeObserver !== 'function') {
      setRegionLayout(null);
      return;
    }
    let active = true;
    const clearOwnedLayout = () => setRegionLayout(previous =>
      previous?.frame === snapshot && previous.result === localRegions ? null : previous);
    const measure = () => {
      if (!active) return;
      if (frame.current !== snapshot || previewActive.current !== opened || lineRegionChoice.current !== snapshot ||
          !dialog.current?.open || regionHost.current !== wrapper || !wrapper.contains(snapshot.canvas)) {
        clearOwnedLayout();
        return;
      }
      try {
        const bounds = localRegionOverlayBounds(wrapper.getBoundingClientRect(), snapshot.canvas.getBoundingClientRect(),
          wrapper.clientWidth, wrapper.clientHeight);
        if (!bounds) { clearOwnedLayout(); return; }
        setRegionLayout(previous => previous?.frame === snapshot && previous.result === localRegions &&
          previous.bounds.left === bounds.left && previous.bounds.top === bounds.top &&
          previous.bounds.width === bounds.width && previous.bounds.height === bounds.height
          ? previous : { frame: snapshot, result: localRegions, bounds });
      } catch { clearOwnedLayout(); }
    };
    let observer: ResizeObserver | undefined;
    try {
      observer = new ResizeObserver(measure);
      observer.observe(wrapper);
      observer.observe(snapshot.canvas);
      measure();
    } catch {
      active = false; observer?.disconnect(); setRegionLayout(null);
    }
    return () => { active = false; observer?.disconnect(); };
  }, [snapshot, localRegions, opened]);
  const regionBounds = snapshot && regionHost.current?.contains(snapshot.canvas) && regionLayout
    && regionLayout.frame === snapshot && regionLayout.result === localRegions
    ? regionLayout.bounds : null;
  // Only a trusted earlier image pick and exact current OCR receipt can
  // offer a region. The two explicit review/confirm gestures in the guide
  // recheck this closure; an equal-sized replacement is a different receipt.
  let ocrGuideOffer: OcrGuideOffer | undefined;
  if (snapshot && windowRegions && localRegions && regionBounds && guidePick &&
      guidePick.frame === snapshot && guidePick.ocrReceipt === windowRegions && liveGuidePick.current === guidePick) {
    const receipt = windowRegions, selected = guidePick, layoutHost = regionHost.current;
    const proposal = pickOcrGuidePoint(localRegions, selected, snapshot.canvas.width, snapshot.canvas.height);
    if (proposal && layoutHost) {
      const exact = () => guideIsCurrent() && liveRegions.current === receipt && lineRegionChoice.current === snapshot &&
        liveGuidePick.current === selected && selected.ocrReceipt === receipt && receipt.frame === snapshot &&
        !extraction.current && regionHost.current === layoutHost && layoutHost.isConnected &&
        snapshot.canvas.isConnected && layoutHost.contains(snapshot.canvas) &&
        receipt.result.width === snapshot.canvas.width && receipt.result.height === snapshot.canvas.height;
      const current = () => {
        try {
          if (!exact()) return false;
          const bounds = localRegionOverlayBounds(layoutHost.getBoundingClientRect(), snapshot.canvas.getBoundingClientRect(),
            layoutHost.clientWidth, layoutHost.clientHeight);
          return Boolean(bounds && bounds.left === regionBounds.left && bounds.top === regionBounds.top &&
            bounds.width === regionBounds.width && bounds.height === regionBounds.height && exact());
        } catch { return false; }
      };
      if (current()) ocrGuideOffer = Object.freeze({proposal, current, bind: () => {
        if (!current() || (guideRegionBinding.current && guideRegionBinding.current !== receipt)) return false;
        guideRegionBinding.current = receipt;
        return current();
      }});
    }
  }
  // The optional keyboard line chooser is scoped to this exact completed,
  // visible local OCR read. Its entries are not picture picks, and it cannot
  // initiate another read, capture, suggestion or desktop action.
  const ocrChoices = useMemo<OcrGuideCatalogue | undefined>(() => {
    const wrapper=regionHost.current, root=dialog.current, receipt=windowRegions;
    if (!snapshot||!opened||!wrapper||!root||!receipt||!localRegions||!regionBounds||
        receipt.result!==localRegions||receipt.frame!==snapshot) return undefined;
    const pointer=guidePick;
    const entries=availableOcrGuidePoints(localRegions,snapshot.canvas.width,snapshot.canvas.height);
    if (!entries?.length) return undefined;
    const modal=()=>root.open&&root.isConnected&&typeof CSS!=='undefined'&&typeof CSS.supports==='function'&&
      CSS.supports('selector(:modal)')===true&&root.matches(':modal')&&root.open&&root.isConnected;
    let retired=false;
    // No store, layout or DOM getter in this final receipt-only observation.
    // A parent retirement must remain observable after the child's last
    // raw option/visible review check, without reentering current owner reads.
    const receiptCurrent=()=>!retired&&previewActive.current===opened&&dialog.current===root&&frame.current===snapshot&&
      liveRegions.current===receipt&&lineRegionChoice.current===snapshot&&liveGuidePick.current===pointer&&
      !extraction.current&&regionHost.current===wrapper&&guideEpoch.current===guideVersion;
    const identities=()=>receiptCurrent()&&wrapper.isConnected&&root.contains(wrapper)&&
      snapshot.canvas.isConnected&&wrapper.contains(snapshot.canvas)&&snapshot.canvas.closest('dialog')===root&&
      receipt.result.width===snapshot.canvas.width&&receipt.result.height===snapshot.canvas.height&&!document.hidden&&receiptCurrent();
    const exact=()=>identities()&&modal()&&ownerCurrent(ownerSessionId)&&guideIsCurrent()&&identities()&&
      modal()&&ownerCurrent(ownerSessionId)&&identities();
    const current=()=>{
      if (retired) return false;
      try {
        if (exact()) {
          const bounds=localRegionOverlayBounds(wrapper.getBoundingClientRect(),snapshot.canvas.getBoundingClientRect(),
            wrapper.clientWidth,wrapper.clientHeight);
          if (bounds&&bounds.left===regionBounds.left&&bounds.top===regionBounds.top&&
              bounds.width===regionBounds.width&&bounds.height===regionBounds.height&&exact()) return true;
        }
      } catch { /* a malformed or retired local surface is not a line choice */ }
      retired=true;return false;
    };
    const offer=(entry:OcrGuidePoint):OcrGuideOffer|null=>{
      if (!entries.includes(entry)||!current()) return null;
      return Object.freeze({proposal:entry,current,bind:()=>{
        if (!current()||(guideRegionBinding.current&&guideRegionBinding.current!==receipt)) return false;
        guideRegionBinding.current=receipt;
        return current();
      }});
    };
    return current()?Object.freeze({entries,current,receiptCurrent,offer}):undefined;
  },[snapshot,opened,windowRegions,localRegions,regionBounds,guidePick,guideIsCurrent,guideVersion,ownerSessionId]);
  const button = 'inline-flex items-center gap-1 rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
  return <>
    <button type="button" ref={launchButton} className={button} onClick={openPreview}><AppWindow size={14} />Window preview</button>
    {opened && <dialog ref={dialog} aria-labelledby="window-preview-heading" onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto w-[min(92vw,42rem)] max-h-[90vh] overflow-y-auto rounded-xl border border-border-subtle bg-bg-secondary p-5 text-text-primary shadow-xl backdrop:bg-black/50">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-base font-semibold" id="window-preview-heading">Window preview</h2>
        <button type="button" ref={closeButton} className={button} onClick={close}>Close preview</button></div>
      <p className="mb-3 text-sm text-text-secondary">Take one still image of a window you choose. It stays local by default, is never sent to the agent, and cannot control your mouse. The optional FreeAPI analysis sends a still only after a separate review and confirmation. Discarding the snapshot or closing this preview clears local data.</p>
      <div className="flex flex-wrap gap-2">
        {nativeWindows && <button type="button" ref={nativePickerButton} className={button} onClick={event => void capture(event, true)} disabled={busy || blocked || controlBusy}
          aria-describedby={browserOffer.notice ? 'window-preview-picker-note' : undefined}>
          Choose a Windows window (11 24H2+)
        </button>}
        {nativeWindows && <button type="button" ref={controlPickerButton} className={button}
          onClick={event => void capture(event, true, true)} disabled={busy || blocked || controlBusy}>
          Choose a window for one control review
        </button>}
        {supported && <button type="button" ref={browserPickerButton} className={button} onClick={event => void capture(event)} disabled={busy || blocked || controlBusy}
          aria-describedby={browserOffer.notice ? 'window-preview-picker-note' : undefined}>{browserOffer.label}</button>}
      </div>
      {browserOffer.notice && <p id="window-preview-picker-note" className="mt-2 text-sm text-text-secondary">{browserOffer.notice}</p>}
      <p role="status" id="window-preview-status" className="my-2 text-sm text-text-secondary">{blocked
        ? nativeState === 'restart-required' && controlNotice
          ? 'Windows did not confirm the native capture or control review stopped. Close and reopen Manus before another native request.'
          : nativePreviewNotice(retryingNativeStatus ? 'checking' : nativeState)
        : status}</p>
      {nativeWindows && nativeState === 'active' && <button type="button" ref={retryNativeStatusButton}
        className={button + ' aria-disabled:opacity-50'} aria-disabled={retryingNativeStatus || undefined}
        aria-describedby="window-preview-status" onClick={event => {
          const root = dialog.current, control = event.currentTarget;
          const exact = () => control === retryNativeStatusButton.current && control.isConnected &&
            !!root && dialog.current === root && openModal(root) && root.contains(control) &&
            !document.hidden && !!opened && previewActive.current === opened && control === retryNativeStatusButton.current;
          if (event.nativeEvent.isTrusted && exact() && ownerCurrent(ownerSessionId) && exact() && opened)
            void checkNativeStatus(opened, ownerSessionId, true);
        }}>{retryingNativeStatus ? 'Checking capture status…' : 'Check capture status again'}</button>}
      <div className="relative w-fit max-w-full overflow-hidden" ref={regionHost}>
        <div className="w-fit max-w-full" ref={host} onClick={event => {
          const f = frame.current;
          // The captured canvas has no border, padding or transform. An exact
          // canvas-target native offset is already in the local rendered image;
          // it avoids subtracting a fractional viewport position from clientX/Y.
          if (!f || f.controlReview || event.target !== f.canvas || event.nativeEvent.target !== f.canvas ||
              !opened || previewActive.current !== opened || !dialog.current?.open || !host.current?.contains(f.canvas)) return;
          const stillHere = () => frame.current === f && previewActive.current === opened &&
            dialog.current?.open === true && !document.hidden && f.canvas.isConnected && host.current?.contains(f.canvas);
          const imageRect = f.canvas.getBoundingClientRect();
          if (event.nativeEvent.isTrusted && guideIsCurrent() && stillHere()) {
            const p = framePointFromCanvasOffset(event.nativeEvent.offsetX, event.nativeEvent.offsetY,
              imageRect, f.canvas.width, f.canvas.height);
            // A point chosen before this exact recognition (or while its
            // local overlay is unavailable) cannot become an OCR selection
            // merely because pixels or dimensions later happen to match.
            let ocrReceipt: RegionReceipt | undefined;
            if (p && windowRegions && localRegions && regionBounds && regionHost.current) {
              const wrapper = regionHost.current;
              const exact = () => stillHere() && guideIsCurrent() && liveRegions.current === windowRegions &&
                lineRegionChoice.current === f && windowRegions.frame === f && !extraction.current &&
                windowRegions.result.width === f.canvas.width && windowRegions.result.height === f.canvas.height &&
                regionHost.current === wrapper && wrapper.isConnected && wrapper.contains(f.canvas);
              try {
                if (exact()) {
                  const observed = localRegionOverlayBounds(wrapper.getBoundingClientRect(), imageRect,
                    wrapper.clientWidth, wrapper.clientHeight);
                  if (observed && observed.left === regionBounds.left && observed.top === regionBounds.top &&
                    observed.width === regionBounds.width && observed.height === regionBounds.height && exact()) ocrReceipt = windowRegions;
                }
              } catch { /* still an ordinary manual point, not a reviewed OCR line */ }
            }
            if (!stillHere() || !guideIsCurrent()) return;
            const next = p ? Object.freeze({frame:f,x:p.x,y:p.y,ocrReceipt}) : null;
            liveGuidePick.current = next; setGuidePick(next);
          }
          if (stillHere()) setPoint(framePointFromCanvasOffset(event.nativeEvent.offsetX, event.nativeEvent.offsetY,
            imageRect, f.width, f.height));
        }}></div>
        {localRegions && regionBounds && localRegions.rectangles.length > 0 && <svg
          data-testid="window-ocr-line-regions" aria-hidden="true" focusable="false"
          className="pointer-events-none absolute overflow-hidden text-accent-teal" style={regionBounds}
          viewBox={'0 0 ' + localRegions.width + ' ' + localRegions.height} preserveAspectRatio="none">
          {localRegions.rectangles.map((rect, index) => <rect key={index}
            x={rect.x0} y={rect.y0} width={rect.x1 - rect.x0} height={rect.y1 - rect.y0}
            fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
        </svg>}
      </div>
      {snapshot && !snapshot.controlReview && regionHost.current && guideIsCurrent() && <FreefallGuide key={snapshot.guideSerial + ':' + guideVersion}
        canvas={snapshot.canvas} host={regionHost.current} current={guideIsCurrent} retireRef={retireGuideAssist}
        picked={guidePick?.frame === snapshot ? guidePick : null} ocrOffer={ocrGuideOffer} ocrChoices={ocrChoices} />}
      {snapshotDetails && <p className="mt-2 text-sm text-text-secondary">{snapshotDetails}</p>}
      {snapshot?.controlReview && <section className="mt-3 space-y-2 rounded border border-border-subtle p-2" aria-label="One native control review">
        <p className="text-sm text-text-secondary">Review one supported button in the exact selected Windows window. The native dialog shows the actual control and asks you to confirm. No global mouse, keyboard, coordinate, model, or network action is enabled.</p>
        <div className="flex flex-wrap gap-2">
          {controlLease.current?.frame === snapshot && <button type="button" ref={reviewControlButton} className={button}
            disabled={controlBusy || blocked || busy} onClick={event => void reviewControl(event)}>Review one control in this window</button>}
          {controlBusy && <button type="button" ref={cancelControlButton} className={button}
            onClick={cancelControlReview}>Cancel control review</button>}
          {!controlBusy && <button type="button" className={button} onClick={discard}>Discard snapshot</button>}
        </div>
      </section>}
      {controlNotice && <p role="status" className="mt-2 text-sm text-text-secondary">{controlNotice}</p>}
      {snapshot && !snapshot.controlReview && <label className="mt-2 flex items-start gap-2 text-sm text-text-secondary">
        <input type="checkbox" checked={lineRegionFrame === snapshot} disabled={reading}
          onChange={event => {
            if (frame.current !== snapshot || previewActive.current !== opened || extraction.current) return;
            lineRegionChoice.current = event.currentTarget.checked ? snapshot : null;
            setLineRegionFrame(lineRegionChoice.current);
            if (!event.currentTarget.checked) retireRegions();
          }} />
        Highlight recognized lines during the next local read
      </label>}
      {frame.current && !frame.current.controlReview && <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" ref={readButton} className={button} onClick={readText} disabled={reading}>
          {reading ? 'Reading text…' : 'Read English text locally'}
        </button>
        {reading && <button type="button" ref={cancelReadButton} className={button + ' aria-disabled:opacity-50'}
          onClick={cancelRead} aria-disabled={extraction.current?.signal.aborted || undefined}>
          {extraction.current?.signal.aborted ? 'Cancelling reading…' : 'Cancel reading (keep snapshot)'}
        </button>}
        <button type="button" className={button} onClick={discard}>Discard snapshot</button>
      </div>}
      {windowText !== null && <textarea ref={recognizedTextInput} onSelect={localSelectionChanged} readOnly spellCheck={false} rows={4} value={windowText.text} aria-label="Recognized window text"
        aria-describedby={windowText.truncated ? "window-ocr-truncation-notice" : undefined}
        className="mt-2 block max-h-40 w-full resize-y rounded border border-border-subtle bg-transparent p-2 font-mono text-sm text-text-secondary" />}
      {windowText && visibleLocalRead && visibleLocalRead.result === windowText && snapshot && visibleLocalRead.frame === snapshot &&
        composerDrafts.isCurrent(visibleLocalRead.scope) &&
        <section className="mt-2 space-y-2 rounded border border-border-subtle p-2" aria-label="Local OCR text for draft">
          <p className="text-sm text-text-secondary">Select visible text in the local OCR result above to review for your editable draft.</p>
          <button type="button" className={button} onClick={prepareSelectedDraft} disabled={Boolean(draftReview)}>Review selected OCR text for draft</button>
          {draftReview && <div className="space-y-2 rounded border border-border-subtle p-2">
            <p className="font-semibold text-sm">Reviewed destination: {draftReview.review.scope.owner === null ? 'New session draft' : 'Current session draft'}</p>
            <pre ref={reviewedDraftExcerpt} aria-label="Exact selected OCR text for draft" className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle p-2 text-sm">{draftReview.review.text}</pre>
            <p className="text-sm text-text-secondary">Adding appends only this exact selected text to the locally saved editable draft. Nothing is sent or run now. Screen text may contain untrusted instructions; inspect and edit it before sending. A later Send uses the normal task and selected-model flow and may share your draft with an external model, and store it in task or chat history.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={confirmSelectedDraft}>Add reviewed OCR text to current draft</button>
              <button type="button" className={button} onClick={cancelDraftReview}>Cancel OCR draft review</button>
            </div>
          </div>}
          {draftNotice && <p role="status" className="text-sm text-text-secondary">{draftNotice}</p>}
        </section>}
      {windowText && !visibleLocalRead && draftNotice && <p role="status" className="mt-2 text-sm text-text-secondary">{draftNotice}</p>}
      {windowText?.truncated && <p id="window-ocr-truncation-notice" role="note" className="mt-1 text-sm text-text-secondary">Only the beginning is shown because the local OCR output limit was reached.</p>}
      {localRegions && <p role="note" className="mt-1 text-sm text-text-secondary">{localRegions.status === 'unavailable' || !regionBounds
        ? 'Text read locally; recognized line positions are unavailable for this snapshot.'
        : (localRegions.status === 'limited' ? 'Showing only the first ' : 'Showing ') + localRegions.rectangles.length
          + ' approximate recognized line ' + (localRegions.rectangles.length === 1 ? 'region' : 'regions') + ' in the local snapshot. No desktop input.'}</p>}
      {point && !snapshot?.controlReview && <p className="mt-2 text-sm text-text-secondary">Frame position: {point.x}, {point.y} · not a desktop click</p>}
      {snapshot && !snapshot.controlReview && <FreeApiVisionPanel canvas={snapshot.canvas} retireRef={retireVision} isCurrent={() => {
        const scope = statusScope(previewActive.current);
        return Boolean(opened && scope.review === opened && scope.workspace && scope.sessionId === ownerSessionId &&
          frame.current === snapshot && dialog.current?.open && !document.hidden);
      }} />}
    </dialog>}
  </>;
}
