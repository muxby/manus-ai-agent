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
let captureInProgress = false;

export function claimWindowPreviewSlot() {
  if (captureInProgress) throw new PreviewError('Dismiss the previous system picker before trying again.');
  captureInProgress = true;
  return () => { captureInProgress = false; };
}
export function isWindowOnly(stream: MediaStream) {
  const [track] = stream.getVideoTracks();
  return stream.getTracks().length === 1 && track?.readyState === 'live'
    && track.getSettings().displaySurface === 'window';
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

function waitForFrame(video: HTMLVideoElement, stream: MediaStream, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const [track] = stream.getVideoTracks();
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
  try {
    const stream = await devices.getDisplayMedia(options);
    let video: HTMLVideoElement | undefined;
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      stream.getTracks().forEach(track => track.stop());
    };
    try {
      signal.throwIfAborted(); // The user may close the panel while the OS picker is open.
      if (!isWindowOnly(stream)) throw new PreviewError('No preview: select one application window, not a tab or screen. This host must report the window type.');
      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      signal.addEventListener('abort', stop, { once: true });
      await waitForFrame(video, stream, signal);
      signal.throwIfAborted();
      if (!isWindowOnly(stream) || !stream.active || stream.getVideoTracks()[0].muted) throw new PreviewError('The selected window is no longer available.');
      const width = video.videoWidth, height = video.videoHeight;
      const size = previewSize(width, height);
      if (!size) throw new PreviewError('No window frame was available.');
      const canvas = document.createElement('canvas');
      canvas.width = size.width; canvas.height = size.height;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new PreviewError('This host cannot display a preview.');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      return { canvas, width, height };
    } finally {
      signal.removeEventListener('abort', stop);
      stop();
      if (video) {
        video.pause();
        video.srcObject = null;
      }
    }
  } finally {
    release();
  }
}
