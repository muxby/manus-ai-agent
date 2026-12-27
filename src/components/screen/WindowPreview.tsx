import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppWindow } from 'lucide-react';
import { FreeApiVisionPanel } from './FreeApiVisionPanel';
import { browserWindowPreviewOffer, framePointFromCanvasOffset, PreviewError, takeWindowPreview } from './captureWindowFrame';
import { recognizeWindowText, recognizeWindowTextWithRegions, WindowOcrError } from './recognizeWindowText';
import { cancelWindowTextExtraction, discardWindowSnapshot, finishWindowTextExtraction, isCurrentWindowWork } from './discardWindowSnapshot';
import type { WindowOcrText } from './windowOcrText';
import { localRegionOverlayBounds, type LocalRegionOverlayBounds, type WindowOcrRegions } from './windowOcrRegions';
import { describeWindowSnapshot, type WindowSnapshotSource } from './windowSnapshotDetails';
import { claimNativePreviewStatus, finishNativePreviewStatus, type NativePreviewStatusLease } from './nativePreviewStatusLease';
import { useAgentStore } from '../../store/useAgentStore';
import {
  CAPTURE_RESTART_MESSAGE, isWindowsNativePreviewHost, nativePreviewNotice,
  readNativeWindowPreviewState, takeNativeWindowPreview, type NativePreviewState,
} from './captureNativeWindowFrame';

type Frame = Awaited<ReturnType<typeof takeWindowPreview>> & { source: WindowSnapshotSource };
type ReadFocusRestore = { review: symbol; frame: Frame; dialog: HTMLDialogElement; button: HTMLButtonElement };
type NativeStatusFocusRestore = { lease: NativePreviewStatusLease; dialog: HTMLDialogElement; button: HTMLButtonElement };
function statusScope(review: symbol | null) {
  const state = useAgentStore.getState();
  return { review, sessionId: state.currentSessionId, workspace: state.view === 'workspace' };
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
  const [status, setStatus] = useState('');
  const [reading, setReading] = useState(false);
  const [windowText, setWindowText] = useState<WindowOcrText | null>(null);
  const [lineRegionFrame, setLineRegionFrame] = useState<Frame | null>(null);
  const lineRegionChoice = useRef<Frame | null>(null);
  // Geometry is only from the exact opted-in local recognition of this still.
  const [windowRegions, setWindowRegions] = useState<{ frame: Frame; result: WindowOcrRegions } | null>(null);
  const [regionLayout, setRegionLayout] = useState<{
    frame: Frame; result: WindowOcrRegions; bounds: LocalRegionOverlayBounds;
  } | null>(null);
  const regionHost = useRef<HTMLDivElement>(null);
  const extraction = useRef<AbortController | null>(null);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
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

  const clear = useCallback(() => {
    restoreReadFocus.current = null;
    lineRegionChoice.current = null;
    try { retireVision.current?.(); }
    finally { discardWindowSnapshot({ request, extraction, frame, host }); }
  }, []);
  const close = useCallback(() => {
    previewActive.current = null;
    nativeStatusAttempt.current = null;
    restoreNativeStatusFocus.current = null;
    setRetryingNativeStatus(false);
    clear();
    dialog.current?.close();
    setPoint(null); setStatus(''); setBusy(false); setOpened(null);
    setReading(false); setWindowText(null); setWindowRegions(null); setLineRegionFrame(null);
  }, [clear]);
  const discard = useCallback(() => {
    clear();
    setPoint(null); setReading(false); setWindowText(null); setWindowRegions(null); setLineRegionFrame(null);
    setStatus('Snapshot and recognized text discarded. No new window was requested.');
    // The discard button disappears with the snapshot. Move focus to a
    // stable control inside the same dialog, never to an OS picker.
    closeButton.current?.focus();
  }, [clear]);
  useLayoutEffect(() => {
    // App keeps the workspace mounted while its view is hidden. The store
    // notification, not a later render or document visibility event, owns
    // local preview lifetime. Retire only this already-open/opening review.
    const off = useAgentStore.subscribe((next, previous) => {
      if (previewActive.current && (next.view !== previous.view || next.currentSessionId !== previous.currentSessionId)) close();
    });
    return () => {
      off(); previewActive.current = null; nativeStatusAttempt.current = null;
      restoreNativeStatusFocus.current = null; clear();
    };
  }, [close, clear]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) close(); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', close);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', close);
    };
  }, [close]);
  useEffect(() => { if (opened && previewActive.current === opened) dialog.current?.showModal(); }, [opened]);
  // Only the existing read-only latch query. A manual recheck never opens
  // either picker, and it cannot clear a restart-required/unavailable latch.
  const checkNativeStatus = useCallback(async (review: symbol, sessionId: string | null, retry: boolean) => {
    if (liveNativeState.current !== (retry ? 'active' : 'checking')) return;
    const lease = claimNativePreviewStatus(nativeStatusAttempt, review, sessionId, retry, statusScope(previewActive.current));
    if (!lease) return;
    if (retry) setRetryingNativeStatus(true);
    const state = await readNativeWindowPreviewState();
    if (!finishNativePreviewStatus(nativeStatusAttempt, lease, statusScope(previewActive.current))) return;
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
  }, []);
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

  function openPreview() {
    const current = useAgentStore.getState();
    if (current.view !== 'workspace' || current.currentSessionId !== ownerSessionId || previewActive.current) return;
    const review = Symbol();
    previewActive.current = review;
    liveNativeState.current = 'checking';
    setNativeState('checking'); setRetryingNativeStatus(false); setOpened(review);
  }

  async function capture(native = false) {
    if (!opened || previewActive.current !== opened || busy || request.current || blocked || (native ? !nativeWindows : !supported)) return;
    clear(); setReading(false); setWindowText(null); setWindowRegions(null); setLineRegionFrame(null); setPoint(null); setBusy(true); setStatus('Choose one application window in the system picker. To stop before choosing, cancel the picker itself.');
    const controller = new AbortController();
    request.current = controller;
    try {
      const result = await (native ? takeNativeWindowPreview : takeWindowPreview)(controller.signal);
      if (!isCurrentWindowWork(request, controller) || !dialog.current?.open || !host.current) {
        result.canvas.width = 0; result.canvas.height = 0; return;
      }
      frame.current = { canvas: result.canvas, width: result.width, height: result.height,
        source: native ? 'windows-native' : 'browser-webview' };
      result.canvas.className = 'block max-h-[46vh] max-w-full';
      result.canvas.setAttribute('role', 'img');
      result.canvas.setAttribute('aria-label', 'Local snapshot of the chosen window');
      host.current.replaceChildren(result.canvas);
      setStatus('Snapshot ready. Sharing stopped. Click the image to inspect a frame coordinate.');
    } catch (err) {
      if (isCurrentWindowWork(request, controller)) {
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
      if (isCurrentWindowWork(request, controller)) { setBusy(false); request.current = null; }
    }
  }

  function cancelRead() {
    if (!cancelWindowTextExtraction(extraction)) return;
    setWindowText(null);
    setWindowRegions(null);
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
    if (!currentFrame || reading || extraction.current) return;
    const controller = new AbortController();
    extraction.current = controller;
    setReading(true);
    setWindowText(null);
    setWindowRegions(null);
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
        setWindowText(result);
        if (regions) setWindowRegions({ frame: currentFrame, result: regions });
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
          setWindowRegions(null);
          setStatus('Text reading cancelled. Snapshot kept. No new window was requested.');
        }
        setReading(false);
      }
    }
  }

  const snapshot = frame.current;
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
  const button = 'inline-flex items-center gap-1 rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
  return <>
    <button type="button" className={button} onClick={openPreview}><AppWindow size={14} />Window preview</button>
    {opened && <dialog ref={dialog} aria-labelledby="window-preview-heading" onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto w-[min(92vw,42rem)] max-h-[90vh] overflow-y-auto rounded-xl border border-border-subtle bg-bg-secondary p-5 text-text-primary shadow-xl backdrop:bg-black/50">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-base font-semibold" id="window-preview-heading">Window preview</h2>
        <button type="button" ref={closeButton} className={button} onClick={close}>Close preview</button></div>
      <p className="mb-3 text-sm text-text-secondary">Take one still image of a window you choose. It stays local by default, is never sent to the agent, and cannot control your mouse. The optional FreeAPI analysis sends a still only after a separate review and confirmation. Discarding the snapshot or closing this preview clears local data.</p>
      <div className="flex flex-wrap gap-2">
        {nativeWindows && <button type="button" className={button} onClick={() => void capture(true)} disabled={busy || blocked}
          aria-describedby={browserOffer.notice ? 'window-preview-picker-note' : undefined}>
          Choose a Windows window (11 24H2+)
        </button>}
        {supported && <button type="button" className={button} onClick={() => void capture()} disabled={busy || blocked}
          aria-describedby={browserOffer.notice ? 'window-preview-picker-note' : undefined}>{browserOffer.label}</button>}
      </div>
      {browserOffer.notice && <p id="window-preview-picker-note" className="mt-2 text-sm text-text-secondary">{browserOffer.notice}</p>}
      <p role="status" id="window-preview-status" className="my-2 text-sm text-text-secondary">{blocked ? nativePreviewNotice(retryingNativeStatus ? 'checking' : nativeState) : status}</p>
      {nativeWindows && nativeState === 'active' && <button type="button" ref={retryNativeStatusButton}
        className={button + ' aria-disabled:opacity-50'} aria-disabled={retryingNativeStatus || undefined}
        aria-describedby="window-preview-status" onClick={() => {
          if (opened && dialog.current?.open) void checkNativeStatus(opened, ownerSessionId, true);
        }}>{retryingNativeStatus ? 'Checking capture status…' : 'Check capture status again'}</button>}
      <div className="relative w-fit max-w-full overflow-hidden" ref={regionHost}>
        <div className="w-fit max-w-full" ref={host} onClick={event => {
          const f = frame.current;
          // The captured canvas has no border, padding or transform. An exact
          // canvas-target native offset is already in the local rendered image;
          // it avoids subtracting a fractional viewport position from clientX/Y.
          if (!f || event.target !== f.canvas || event.nativeEvent.target !== f.canvas ||
              !opened || previewActive.current !== opened || !dialog.current?.open || !host.current?.contains(f.canvas)) return;
          setPoint(framePointFromCanvasOffset(event.nativeEvent.offsetX, event.nativeEvent.offsetY,
            f.canvas.getBoundingClientRect(), f.width, f.height));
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
      {snapshotDetails && <p className="mt-2 text-sm text-text-secondary">{snapshotDetails}</p>}
      {snapshot && <label className="mt-2 flex items-start gap-2 text-sm text-text-secondary">
        <input type="checkbox" checked={lineRegionFrame === snapshot} disabled={reading}
          onChange={event => {
            if (frame.current !== snapshot || previewActive.current !== opened || extraction.current) return;
            lineRegionChoice.current = event.currentTarget.checked ? snapshot : null;
            setLineRegionFrame(lineRegionChoice.current);
            if (!event.currentTarget.checked) setWindowRegions(null);
          }} />
        Highlight recognized lines during the next local read
      </label>}
      {frame.current && <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" ref={readButton} className={button} onClick={readText} disabled={reading}>
          {reading ? 'Reading text…' : 'Read English text locally'}
        </button>
        {reading && <button type="button" ref={cancelReadButton} className={button + ' aria-disabled:opacity-50'}
          onClick={cancelRead} aria-disabled={extraction.current?.signal.aborted || undefined}>
          {extraction.current?.signal.aborted ? 'Cancelling reading…' : 'Cancel reading (keep snapshot)'}
        </button>}
        <button type="button" className={button} onClick={discard}>Discard snapshot</button>
      </div>}
      {windowText !== null && <textarea readOnly spellCheck={false} rows={4} value={windowText.text} aria-label="Recognized window text"
        aria-describedby={windowText.truncated ? "window-ocr-truncation-notice" : undefined}
        className="mt-2 block max-h-40 w-full resize-y rounded border border-border-subtle bg-transparent p-2 font-mono text-sm text-text-secondary" />}
      {windowText?.truncated && <p id="window-ocr-truncation-notice" role="note" className="mt-1 text-sm text-text-secondary">Only the beginning is shown because the local OCR output limit was reached.</p>}
      {localRegions && <p role="note" className="mt-1 text-sm text-text-secondary">{localRegions.status === 'unavailable' || !regionBounds
        ? 'Text read locally; recognized line positions are unavailable for this snapshot.'
        : (localRegions.status === 'limited' ? 'Showing only the first ' : 'Showing ') + localRegions.rectangles.length
          + ' approximate recognized line ' + (localRegions.rectangles.length === 1 ? 'region' : 'regions') + ' in the local snapshot. No desktop input.'}</p>}
      {point && <p className="mt-2 text-sm text-text-secondary">Frame position: {point.x}, {point.y} · not a desktop click</p>}
      {snapshot && <FreeApiVisionPanel canvas={snapshot.canvas} retireRef={retireVision} isCurrent={() => {
        const scope = statusScope(previewActive.current);
        return Boolean(opened && scope.review === opened && scope.workspace && scope.sessionId === ownerSessionId &&
          frame.current === snapshot && dialog.current?.open && !document.hidden);
      }} />}
    </dialog>}
  </>;
}
