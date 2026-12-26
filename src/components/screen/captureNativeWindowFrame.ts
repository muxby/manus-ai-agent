import { nativePreviewPngSize } from './nativePreviewPng';
import { claimWindowPreviewSlot, PreviewError, previewSize, type takeWindowPreview } from './captureWindowFrame';

export function isWindowsNativePreviewHost() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
    && /\bWindows\b/i.test(navigator.userAgent);
}

export type NativePreviewState = 'checking' | 'ready' | 'active' | 'restart-required' | 'unavailable';
export const CAPTURE_RESTART_MESSAGE =
  'Windows did not confirm capture stopped. Close and reopen Manus before taking another snapshot.';

export async function readNativeWindowPreviewState(): Promise<NativePreviewState> {
  if (!isWindowsNativePreviewHost()) return 'unavailable';
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const state = await invoke<unknown>('native_window_preview_state');
    return state === 'ready' || state === 'active' || state === 'restart-required' ? state : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export function nativePreviewNotice(state: NativePreviewState) {
  switch (state) {
    case 'checking': return 'Checking the native capture state…';
    case 'active': return 'The previous native picker or capture is still active. Dismiss the system picker or wait for capture to finish, then check capture status again.';
    case 'restart-required': return CAPTURE_RESTART_MESSAGE;
    case 'unavailable': return 'Manus could not verify that native capture stopped. Close and reopen Manus before taking another snapshot.';
    case 'ready': return '';
  }
}

export async function takeNativeWindowPreview(signal: AbortSignal): ReturnType<typeof takeWindowPreview> {
  if (!isWindowsNativePreviewHost()) throw new PreviewError('Native window capture is unavailable on this host.');
  signal.throwIfAborted();
  const release = claimWindowPreviewSlot();
  let bytes: ArrayBuffer | undefined;
  // Best effort disposal of the mutable IPC buffer only. This is not a
  // claim to erase copies held by the host OS, decoder or JS allocator.
  function discardBytes() {
    if (bytes instanceof ArrayBuffer) {
      try { new Uint8Array(bytes).fill(0); } catch { /* already detached */ }
    }
    bytes = undefined;
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    signal.throwIfAborted();
    try {
      // The native picker has no caller-controlled coordinates, titles or HWNDs.
      bytes = await invoke<ArrayBuffer>('capture_native_window_preview');
    } catch (error) {
      throw new PreviewError(typeof error === 'string' ? error : 'The native window picker could not open.');
    }
    signal.throwIfAborted();
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 3_000_000) {
      throw new PreviewError('The host returned an invalid snapshot.');
    }
    if (!bytes.byteLength) throw new PreviewError('Window selection cancelled. Nothing was captured.');
    const declared = nativePreviewPngSize(bytes);
    if (!declared) throw new PreviewError('The host returned an invalid snapshot.');
    // Blob construction copies the bytes. Release the mutable IPC buffer
    // immediately, including while asynchronous decoding is still pending.
    const imageBlob = new Blob([bytes], { type: 'image/png' });
    discardBytes();
    const image = await createImageBitmap(imageBlob);
    let canvas: HTMLCanvasElement | null = null;
    try {
      signal.throwIfAborted();
      const { width, height } = image;
      const size = previewSize(width, height);
      if (width !== declared.width || height !== declared.height || !size || size.width !== width || size.height !== height) throw new PreviewError('The host returned an invalid snapshot size.');
      canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new PreviewError('This host cannot display a preview.');
      ctx.drawImage(image, 0, 0);
      signal.throwIfAborted();
      return { canvas, width, height };
    } catch (error) {
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      throw error;
    } finally {
      image.close();
    }
  } finally {
    discardBytes();
    release();
  }
}
