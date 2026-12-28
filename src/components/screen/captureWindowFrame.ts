// Local UI only. This module is not an agent tool or a Tauri command.
export class PreviewError extends Error {}

// API presence offers only a picker attempt. It never proves that the host
// can share a window, that it will present a picker, or that permission exists.
// Keep the native Windows status/latch separate and unchanged.
export function browserWindowPreviewOffer(
  nativeShell: boolean, nativeWindows: boolean, secureContext: boolean, displayMedia: unknown,
) {
  const offered = secureContext === true && typeof displayMedia === 'function';
  if (nativeWindows) return {
    offered,
    label: 'Choose via WebView picker',
    notice: offered
      ? 'The WebView picker is a separate attempt, if this host supports application windows. Manus checks the chosen source before reading pixels. Both picker buttons wait until native capture status reports ready; there is no automatic fallback.'
      : 'The WebView picker is unavailable in this host. The native picker requires Windows 11 24H2 or later and a supported graphics session; it waits until native capture status reports ready.',
  };
  if (nativeShell) {
    return {
      offered,
      label: 'Choose a window',
      notice: offered
        ? 'Native window capture is not available in this installed app. Its WebView sharing picker may support application windows; Manus checks the chosen source before reading pixels.'
        : 'Native window capture is not available on this platform, and single-window capture is unavailable in this host. Try a supported desktop browser on localhost or HTTPS.',
    };
  }
  return {
    offered,
    label: 'Choose a window',
    notice: offered
      ? 'Use the browser sharing picker, if it supports application windows. Manus checks the chosen source before reading pixels.'
      : 'Single-window capture is unavailable in this host. Try a supported desktop browser on localhost or HTTPS.',
  };
}

// getDisplayMedia has no AbortSignal. The OS picker can outlive our panel.
// An unconfirmed browser/WebView stop blocks both attempts in this document
// instead of allowing another picker while the old returned track may live.
export const WINDOW_SHARING_STOP_UNVERIFIED =
  'Window sharing did not confirm it stopped. Close the sharing indicator and reopen Manus before trying again.';
export function createWindowPreviewSlot() {
  let active: symbol | null = null;
  let stopUnverified = false;
  return () => {
    if (stopUnverified) throw new PreviewError(WINDOW_SHARING_STOP_UNVERIFIED);
    if (active) throw new PreviewError('Dismiss the previous system picker before trying again.');
    const lease = Symbol();
    active = lease;
    // Exact one-shot release: a repeated release from an old request
    // cannot clear the current picker or its stop-unverified latch.
    return (stopped = true) => {
      if (active !== lease) return;
      if (!stopped) stopUnverified = true;
      active = null;
    };
  };
}
export const claimWindowPreviewSlot = createWindowPreviewSlot();

type TrackSnapshot = { all: readonly MediaStreamTrack[]; video: readonly MediaStreamTrack[] };
function sameTrackShape(snapshot: TrackSnapshot, track: MediaStreamTrack) {
  return snapshot.all.length === 1 && snapshot.video.length === 1
    && snapshot.all[0] === track && snapshot.video[0] === track;
}
function exactWindowTrack(snapshot: TrackSnapshot) {
  const track = snapshot.video[0];
  return track && sameTrackShape(snapshot, track) && track.kind === 'video'
    && track.readyState === 'live' && track.getSettings().displaySurface === 'window' ? track : null;
}
export function isWindowOnly(stream: MediaStream) {
  try { return exactWindowTrack({ all: stream.getTracks(), video: stream.getVideoTracks() }) !== null; }
  catch { return false; }
}
export function previewSize(width: number, height: number) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) return null;
  const scale = Math.min(1, 960 / width, 640 / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Coordinates are relative to the captured frame, NEVER global desktop coordinates.
export function framePoint(x: number, y: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, w: number, h: number) {
  const { left, top, width, height } = rect;
  if (![x, y, left, top, width, height, w, h].every(Number.isFinite)
    || width <= 0 || height <= 0 || w <= 0 || h <= 0
    || x < left || y < top || x >= left + width || y >= top + height) return null;
  return { x: Math.floor((x - left) / width * w), y: Math.floor((y - top) / height * h) };
}

// Native MouseEvent offsets are relative to the event target's padding edge,
// independent of the viewport position of an untransformed, borderless canvas.
// Retain the same bounded frame scaling/flooring as viewport inspection; use
// only the rendered CSS size, not the potentially fractional viewport origin.
// Missing, nonfinite or outside offsets fail closed.
export function framePointFromCanvasOffset(
  offsetX: number, offsetY: number, rect: Pick<DOMRect, 'width' | 'height'>, w: number, h: number,
) {
  return framePoint(offsetX, offsetY, { left: 0, top: 0, width: rect.width, height: rect.height }, w, h);
}

function waitForFrame(video: HTMLVideoElement, stream: MediaStream, track: MediaStreamTrack, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const aborted = () => fail(new DOMException('Capture cancelled.', 'AbortError'));
    const ended = () => fail(new PreviewError('Window is no longer available.'));
    const ready = () => { cleanup(); resolve(); };
    const fail = (reason: unknown) => { cleanup(); reject(reason); };
    const timer = window.setTimeout(ended, 8000);
    function cleanup() {
      clearTimeout(timer);
      signal.removeEventListener('abort', aborted);
      track.removeEventListener('ended', ended);
      video.removeEventListener('loadeddata', ready);
      video.removeEventListener('error', ended);
    }
    signal.addEventListener('abort', aborted, { once: true });
    track.addEventListener('ended', ended, { once: true });
    video.addEventListener('loadeddata', ready, { once: true });
    video.addEventListener('error', ended, { once: true });
    if (signal.aborted) { aborted(); return; }
    video.srcObject = stream;
    void video.play().catch(ended);
  });
}

// The browser chooser must be invoked directly in a trusted UI gesture. Hints do
// not restrict all pickers: always validate what actually came back.
export async function takeWindowPreview(signal: AbortSignal) {
  const devices = navigator.mediaDevices;
  if (!globalThis.isSecureContext || !devices?.getDisplayMedia) throw new PreviewError('Window sharing is unavailable in this browser or desktop WebView.');
  signal.throwIfAborted();
  const options = {
    video: { displaySurface: 'window' }, audio: false,
    monitorTypeSurfaces: 'exclude', selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude', systemAudio: 'exclude', windowAudio: 'exclude',
  } as const;
  const release = claimWindowPreviewSlot();
  let stopConfirmed = true;
  try {
    const stream = await devices.getDisplayMedia(options);
    let video: HTMLVideoElement | undefined;
    let canvas: HTMLCanvasElement | undefined;
    let selected: MediaStreamTrack | null = null;
    let invalidated = false, inspectFailed = false, stopFailed = false;
    let completed = false;
    let width = 0, height = 0;
    // Keep exact returned-stream track objects, including an initially
    // selected track removed before cleanup. Never enumerate other media
    // or stop any track received from an untrusted event payload.
    const seen = new Set<MediaStreamTrack>();
    const attempted = new Set<MediaStreamTrack>();
    function observe(): TrackSnapshot | null {
      try {
        const all = stream.getTracks();
        for (const track of all) seen.add(track);
        const videos = stream.getVideoTracks();
        for (const track of videos) seen.add(track);
        const current = { all, video: videos };
        if (selected && !sameTrackShape(current, selected)) invalidated = true;
        return current;
      } catch {
        inspectFailed = true;
        return null;
      }
    }
    function onTrackChange(event: Event) {
      // Any observed add/remove retires this capture, including an ABA.
      // Only the actual platform event on this exact stream can identify
      // a departed returned-stream track beyond the stream's own getters.
      invalidated = true;
      if (event.isTrusted && event.target === stream && typeof MediaStreamTrackEvent !== 'undefined'
          && event instanceof MediaStreamTrackEvent) seen.add(event.track);
      observe();
    }
    function stopSeen() {
      for (const track of [...seen]) {
        if (attempted.has(track)) continue;
        attempted.add(track);
        try { track.stop(); } catch { stopFailed = true; }
      }
    }
    const stop = () => { observe(); stopSeen(); };
    function stoppedTracksAndStream() {
      try {
        // Ended track objects alone are not a confirmed stop when the
        // returned stream still reports active (or cannot report inactivity).
        return !inspectFailed && !stopFailed
          && [...seen].every(track => track.readyState === 'ended')
          && stream.active === false;
      } catch { return false; }
    }
    function finishStop() {
      // Observe before and after stopping, including a track added during
      // disposal. No unbounded retries or repeated stop on the same object.
      stop();
      observe();
      stopSeen();
      observe();
      const unseenAtEnd = [...seen].some(track => !attempted.has(track));
      if (unseenAtEnd) stopSeen(); // best effort; proof is already lost
      return !unseenAtEnd && stoppedTracksAndStream();
    }
    function exactSelected(requireFrame: boolean) {
      try {
        const first = observe();
        if (!selected || !first || exactWindowTrack(first) !== selected) return false;
        // Recheck object membership after reading the selection's metadata.
        const after = observe();
        return !invalidated && !inspectFailed && !!after && sameTrackShape(after, selected)
          && selected.kind === 'video' && selected.readyState === 'live'
          && (!requireFrame || !!video && video.srcObject === stream
              && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
              && stream.active === true && selected.muted === false);
      } catch { return false; }
    }
    try {
      // The actual returned source is the only local grant. Browser APIs
      // do not disclose its OS window identity; this binds stream/track
      // object identity, not the source behind a same-object switch.
      stream.addEventListener('addtrack', onTrackChange);
      stream.addEventListener('removetrack', onTrackChange);
      const initial = observe();
      signal.throwIfAborted(); // The panel may have closed during the OS picker.
      selected = initial ? exactWindowTrack(initial) : null;
      if (!selected || !exactSelected(false)) throw new PreviewError(
        'No preview: select one application window, not a tab or screen. This host must report the window type.');
      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      signal.addEventListener('abort', stop, { once: true });
      await waitForFrame(video, stream, selected, signal);
      signal.throwIfAborted();
      if (!exactSelected(true)) throw new PreviewError('The selected window stream changed or is no longer available.');
      width = video.videoWidth; height = video.videoHeight;
      const size = previewSize(width, height);
      if (!size) throw new PreviewError('No window frame was available.');
      canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new PreviewError('This host cannot display a preview.');
      signal.throwIfAborted();
      if (!exactSelected(true) || video.videoWidth !== width || video.videoHeight !== height)
        throw new PreviewError('The selected window stream changed or is no longer available.');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      signal.throwIfAborted();
      if (!exactSelected(true) || video.videoWidth !== width || video.videoHeight !== height)
        throw new PreviewError('The selected window stream changed or is no longer available.');
      completed = true;
    } finally {
      // Pixel publication comes only after this cleanup, not before.
      signal.removeEventListener('abort', stop);
      stop(); // best effort immediate stop, also on aborted/invalid picker
      let detached = true;
      if (video) {
        try { video.pause(); } catch { detached = false; }
        try { video.srcObject = null; } catch { detached = false; }
      }
      // Verify after detaching while our stream mutation observer is still
      // installed. A newly seen track is stopped once too; if membership
      // changed, no still is published even when all stops are confirmed.
      stopConfirmed = finishStop();
      try { stream.removeEventListener('addtrack', onTrackChange); } catch { detached = false; }
      try { stream.removeEventListener('removetrack', onTrackChange); } catch { detached = false; }
      // Read the same returned stream again after removing listeners.
      // A track added without a delivered event during removal is still
      // owned by this attempt; stop it once, but do not certify this stop.
      const finalTracks = observe();
      if ([...seen].some(track => !attempted.has(track))) {
        stopSeen(); stopConfirmed = false;
      }
      // A prior failed observation or stop cannot be made true later.
      if (!finalTracks || !stoppedTracksAndStream()) stopConfirmed = false;
      if (canvas && (!completed || !stopConfirmed || !detached || invalidated || signal.aborted)) {
        canvas.width = 0; canvas.height = 0;
      }
      if (!stopConfirmed) throw new PreviewError(WINDOW_SHARING_STOP_UNVERIFIED);
      if (completed) {
        signal.throwIfAborted();
        if (!detached || invalidated) throw new PreviewError('The selected window stream changed or is no longer available.');
      }
    }
    if (!canvas || !completed) throw new PreviewError('No window frame was available.');
    return { canvas, width, height };
  } finally {
    release(stopConfirmed);
  }
}
