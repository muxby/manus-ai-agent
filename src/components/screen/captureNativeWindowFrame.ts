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

export type NativeControlResult = 'cancelled' | 'refused' | 'request-returned' | 'request-uncertain';
export type NativeWindowFrame = Awaited<ReturnType<typeof takeWindowPreview>> & { controlLease?: string };
const CONTROL_HEADER = 32;
const controlMagic = [77, 78, 83, 67, 85, 73, 65, 49]; // MNSCUIA1

export function isNativeControlToken(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) &&
    value[12] === '4' && /^[89ab]$/.test(value[16]);
}

// Read only the fixed opaque token from a recognized envelope. Even an
// invalid PNG/late reply can then retire its exact native lease. No token
// in a normal raw PNG can be interpreted as an action capability.
function controlToken(bytes: ArrayBuffer): string | null {
  if (bytes.byteLength < CONTROL_HEADER) return null;
  const header = new Uint8Array(bytes, 0, CONTROL_HEADER);
  if (!controlMagic.every((value, i) => header[i] === value)) return null;
  const token = Array.from(header.subarray(8, 24), value => value.toString(16).padStart(2, '0')).join('');
  return isNativeControlToken(token) ? token : null;
}

function controlPayload(bytes: ArrayBuffer): ArrayBuffer | null {
  if (!controlToken(bytes) || bytes.byteLength > 3_000_000 + CONTROL_HEADER) return null;
  const header = new DataView(bytes, 0, CONTROL_HEADER);
  const length = header.getUint32(24, true);
  if (!length || length > 3_000_000 || header.getUint32(28, true) !== 0 ||
      bytes.byteLength !== CONTROL_HEADER + length) return null;
  return bytes.slice(CONTROL_HEADER);
}

export async function retireNativeWindowControl(token: string): Promise<void> {
  if (!isWindowsNativePreviewHost() || !isNativeControlToken(token)) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    // Revocation reduces authority only and is exact/idempotent.
    await invoke('retire_native_window_control', { token });
  } catch { /* native expiry/current owner and another native consent still gate */ }
}

export async function reviewNativeWindowControl(token: string, signal: AbortSignal): Promise<NativeControlResult> {
  if (!isWindowsNativePreviewHost() || !isNativeControlToken(token)) return 'refused';
  let retired = false;
  const retire = () => {
    if (retired) return;
    retired = true;
    void retireNativeWindowControl(token);
  };
  if (signal.aborted) { retire(); signal.throwIfAborted(); }
  signal.addEventListener('abort', retire, { once: true });
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    signal.throwIfAborted();
    // This is only a request to open the native confirmation path. The
    // renderer provides no point, element label, index, or action.
    const result = await invoke<unknown>('review_native_window_control', { token });
    signal.throwIfAborted();
    return result === 'cancelled' || result === 'refused' ||
      result === 'request-returned' || result === 'request-uncertain'
      ? result : 'request-uncertain';
  } catch {
    signal.throwIfAborted();
    // An interrupted IPC reply cannot prove that a provider did not act.
    return 'request-uncertain';
  } finally {
    signal.removeEventListener('abort', retire);
    retire(); // One opportunity only, including refusal/cancellation.
  }
}

export async function takeNativeWindowPreview(signal: AbortSignal, controlReview = false): Promise<NativeWindowFrame> {
  if (!isWindowsNativePreviewHost()) throw new PreviewError('Native window capture is unavailable on this host.');
  signal.throwIfAborted();
  const release = claimWindowPreviewSlot();
  let bytes: ArrayBuffer | undefined;
  let payload: ArrayBuffer | undefined;
  let lease: string | null = null;
  let published = false;
  // Best effort disposal of mutable IPC/copied payload bytes only. This
  // does not claim to erase OS, decoder or allocator copies.
  function discardBytes() {
    for (const buffer of new Set([bytes, payload])) {
      if (buffer instanceof ArrayBuffer) {
        try { new Uint8Array(buffer).fill(0); } catch { /* already detached */ }
      }
    }
    bytes = payload = undefined;
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    signal.throwIfAborted();
    try {
      // Default snapshot remains the original raw PNG/no-parameter wire.
      // Explicit control review only asks for a single local lease, not action.
      bytes = controlReview
        ? await invoke<ArrayBuffer>('capture_native_window_preview', { controlReview: true })
        : await invoke<ArrayBuffer>('capture_native_window_preview');
    } catch (error) {
      throw new PreviewError(typeof error === 'string' ? error : 'The native window picker could not open.');
    }
    if (controlReview && bytes instanceof ArrayBuffer) lease = controlToken(bytes);
    signal.throwIfAborted();
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 3_000_000 + (controlReview ? CONTROL_HEADER : 0)) {
      throw new PreviewError('The host returned an invalid snapshot.');
    }
    if (!bytes.byteLength) throw new PreviewError('Window selection cancelled. Nothing was captured.');
    payload = controlReview ? controlPayload(bytes) ?? undefined : bytes;
    if (!payload || controlReview && !lease) throw new PreviewError('The host returned an invalid control snapshot.');
    const declared = nativePreviewPngSize(payload);
    if (!declared) throw new PreviewError('The host returned an invalid snapshot.');
    signal.throwIfAborted();
    const imageBlob = new Blob([payload], { type: 'image/png' });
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
    } catch (error) {
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      throw error;
    } finally {
      try { image.close(); }
      catch (error) {
        if (canvas) { canvas.width = 0; canvas.height = 0; }
        throw error;
      }
    }
    if (!canvas || signal.aborted || canvas.width !== declared.width || canvas.height !== declared.height) {
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      signal.throwIfAborted();
      throw new PreviewError('The host returned an invalid snapshot size.');
    }
    published = true;
    return lease ? { canvas, width: declared.width, height: declared.height, controlLease: lease }
      : { canvas, width: declared.width, height: declared.height };
  } finally {
    discardBytes();
    if (lease && !published) void retireNativeWindowControl(lease);
    release();
  }
}
