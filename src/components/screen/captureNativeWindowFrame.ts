import { claimWindowPreviewSlot, PreviewError, previewSize, type takeWindowPreview } from './captureWindowFrame';

export function isWindowsNativePreviewHost() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
    && /\bWindows\b/i.test(navigator.userAgent);
}

export async function takeNativeWindowPreview(signal: AbortSignal): ReturnType<typeof takeWindowPreview> {
  if (!isWindowsNativePreviewHost()) throw new PreviewError('Native window capture is unavailable on this host.');
  signal.throwIfAborted();
  const release = claimWindowPreviewSlot();
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    signal.throwIfAborted();
    let bytes: ArrayBuffer;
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
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    try {
      signal.throwIfAborted();
      const { width, height } = image;
      const size = previewSize(width, height);
      if (!size || size.width !== width || size.height !== height) throw new PreviewError('The host returned an invalid snapshot size.');
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new PreviewError('This host cannot display a preview.');
      ctx.drawImage(image, 0, 0);
      return { canvas, width, height };
    } finally {
      image.close();
    }
  } finally {
    release();
  }
}
