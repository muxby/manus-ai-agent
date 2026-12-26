import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativePreviewNotice, readNativeWindowPreviewState, takeNativeWindowPreview } from '../../src/components/screen/captureNativeWindowFrame';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

// Valid synthetic 100 × 50 transparent RGBA8 PNG, no user pixels.
const sample = () => Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAGQAAAAyCAYAAACqNX6+AAAAKklEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAD4NE5SAAEah7rXAAAAAElFTkSuQmCC'), c => c.charCodeAt(0)).buffer;
const cleared = (bytes: ArrayBuffer) => new Uint8Array(bytes).every(byte => byte === 0);
const signal = () => new AbortController().signal;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

let canvas: { width: number; height: number; getContext: ReturnType<typeof vi.fn> };
let draw: ReturnType<typeof vi.fn>;
let createCanvas: ReturnType<typeof vi.fn>;
let bitmap: { width: number; height: number; close: ReturnType<typeof vi.fn> };
let decode: ReturnType<typeof vi.fn>;

beforeEach(() => {
  invoke.mockReset();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  vi.stubGlobal('navigator', { userAgent: 'Windows fixture' });
  draw = vi.fn();
  canvas = { width: 0, height: 0, getContext: vi.fn(() => ({ drawImage: draw })) };
  createCanvas = vi.fn(() => canvas);
  vi.stubGlobal('document', { createElement: createCanvas });
  bitmap = { width: 100, height: 50, close: vi.fn() };
  decode = vi.fn(async () => bitmap);
  vi.stubGlobal('createImageBitmap', decode);
});
afterEach(() => vi.unstubAllGlobals());

describe('native status-only recheck adapter (isolated IPC fixture)', () => {
  it('only queries the known native status command and refuses unknown or failed responses', async () => {
    for (const state of ['ready', 'active', 'restart-required'] as const) {
      invoke.mockResolvedValueOnce(state);
      await expect(readNativeWindowPreviewState()).resolves.toBe(state);
    }
    for (const state of ['checking', 'unavailable', 'READY', null, { state: 'ready' }]) {
      invoke.mockResolvedValueOnce(state);
      await expect(readNativeWindowPreviewState()).resolves.toBe('unavailable');
    }
    invoke.mockRejectedValueOnce(new Error('unknown IPC'));
    await expect(readNativeWindowPreviewState()).resolves.toBe('unavailable');
    expect(invoke.mock.calls).toEqual(Array.from({ length: 9 }, () => ['native_window_preview_state']));
    expect(nativePreviewNotice('active')).toContain('check capture status again');
    expect(nativePreviewNotice('restart-required')).toContain('Close and reopen Manus');
    expect(decode).not.toHaveBeenCalled();
    expect(createCanvas).not.toHaveBeenCalled();
  });
  it('does not query a non-Windows host', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Linux synthetic fixture' });
    await expect(readNativeWindowPreviewState()).resolves.toBe('unavailable');
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('native preview renderer retention (isolated IPC/canvas fixture)', () => {
  it('does not invoke capture after a prior abort', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(takeNativeWindowPreview(abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(invoke).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
  });

  it('holds the picker slot until a late native reply is discarded, with no image decoding', async () => {
    const pending = deferred<ArrayBuffer>();
    const bytes = sample();
    invoke.mockReturnValueOnce(pending.promise);
    const abort = new AbortController();
    const capture = takeNativeWindowPreview(abort.signal);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledExactlyOnceWith('capture_native_window_preview'));
    abort.abort();
    await expect(takeNativeWindowPreview(signal())).rejects.toThrow('Dismiss the previous system picker');
    pending.resolve(bytes);
    await expect(capture).rejects.toMatchObject({ name: 'AbortError' });
    expect(cleared(bytes)).toBe(true);
    expect(decode).not.toHaveBeenCalled();
    expect(createCanvas).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce(new ArrayBuffer(0));
    await expect(takeNativeWindowPreview(signal())).rejects.toThrow('Window selection cancelled');
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('clears oversized mutable reply bytes without decoding an invalid frame', async () => {
    const bytes = new Uint8Array(3_000_001).fill(7).buffer;
    invoke.mockResolvedValueOnce(bytes);
    await expect(takeNativeWindowPreview(signal())).rejects.toThrow('invalid snapshot');
    expect(cleared(bytes)).toBe(true);
    expect(decode).not.toHaveBeenCalled();
  });

  it('rejects a malformed native image before decoding and disposes its bytes', async () => {
    const bytes = sample();
    new Uint8Array(bytes)[15] = 0;
    invoke.mockResolvedValueOnce(bytes);
    await expect(takeNativeWindowPreview(signal())).rejects.toThrow('invalid snapshot');
    expect(decode).not.toHaveBeenCalled();
    expect(cleared(bytes)).toBe(true);
  });

  it('rejects a valid-sized decoder output if it disagrees with its wire header', async () => {
    invoke.mockResolvedValueOnce(sample());
    bitmap.width = 99;
    await expect(takeNativeWindowPreview(signal())).rejects.toThrow('invalid snapshot size');
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('copies the valid local PNG Blob then immediately clears the mutable IPC bytes', async () => {
    const bytes = sample();
    invoke.mockResolvedValueOnce(bytes);
    decode.mockImplementationOnce(async (blob: Blob) => {
      expect(blob.type).toBe('image/png');
      expect(cleared(bytes)).toBe(true);
      expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(Array.from(new Uint8Array(sample())));
      return bitmap;
    });
    const frame = await takeNativeWindowPreview(signal());
    expect(frame.width).toBe(100);
    expect(frame.height).toBe(50);
    expect(frame.canvas).toBe(canvas);
    expect(cleared(bytes)).toBe(true);
    expect(draw).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('aborting during decoding closes the late bitmap and never constructs a canvas', async () => {
    const pending = deferred<typeof bitmap>();
    const bytes = sample();
    invoke.mockResolvedValueOnce(bytes);
    decode.mockReturnValueOnce(pending.promise);
    const abort = new AbortController();
    const capture = takeNativeWindowPreview(abort.signal);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    expect(cleared(bytes)).toBe(true);
    abort.abort();
    pending.resolve(bitmap);
    await expect(capture).rejects.toMatchObject({ name: 'AbortError' });
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('clears a partial canvas if drawing fails or the request is revoked before return', async () => {
    for (const revoked of [false, true]) {
      const bytes = sample();
      const abort = new AbortController();
      invoke.mockResolvedValueOnce(bytes);
      draw.mockImplementationOnce(() => {
        if (revoked) abort.abort();
        else throw new Error('draw failed');
      });
      await expect(takeNativeWindowPreview(abort.signal)).rejects.toThrow();
      expect(cleared(bytes)).toBe(true);
      expect(canvas.width).toBe(0);
      expect(canvas.height).toBe(0);
    }
    expect(bitmap.close).toHaveBeenCalledTimes(2);
  });
});
