import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativePreviewNotice, readNativeWindowPreviewState, takeNativeWindowPreview, reviewNativeWindowControl, retireNativeWindowControl, isNativeControlToken } from '../../src/components/screen/captureNativeWindowFrame';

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

const controlToken = '0102030405064708890a0b0c0d0e0f10';
function controlEnvelope() {
  const png = new Uint8Array(sample());
  const bytes = new Uint8Array(32 + png.length);
  bytes.set([77,78,83,67,85,73,65,49]);
  for (let i=0;i<16;i++) bytes[8+i] = Number.parseInt(controlToken.slice(2*i,2*i+2),16);
  new DataView(bytes.buffer).setUint32(24,png.length,true);
  bytes.set(png,32);
  return bytes.buffer;
}

describe('one optional native control-review lease (isolated IPC fixture)', () => {
  it('accepts only the exact opt-in envelope and keeps raw token out of the PNG', async () => {
    const bytes = controlEnvelope();
    invoke.mockResolvedValueOnce(bytes);
    decode.mockImplementationOnce(async (blob: Blob) => {
      expect(cleared(bytes)).toBe(true);
      expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(Array.from(new Uint8Array(sample())));
      return bitmap;
    });
    const frame = await takeNativeWindowPreview(signal(), true);
    expect(frame.controlLease).toBe(controlToken);
    expect(invoke.mock.calls).toEqual([['capture_native_window_preview', {controlReview:true}]]);
    expect(cleared(bytes)).toBe(true);
  });

  it('revokes a recognizable token on malformed envelope or invalid PNG before decode', async () => {
    for (const mutate of [
      (b: ArrayBuffer) => new DataView(b).setUint32(24,1,true),
      (b: ArrayBuffer) => new DataView(b).setUint32(28,1,true),
      (b: ArrayBuffer) => { new Uint8Array(b)[32+15]=0; },
    ]) {
      invoke.mockReset();
      const bytes = controlEnvelope(); mutate(bytes);
      invoke.mockResolvedValueOnce(bytes);
      await expect(takeNativeWindowPreview(signal(),true)).rejects.toThrow('invalid');
      await vi.waitFor(() => expect(invoke.mock.calls).toEqual([
        ['capture_native_window_preview',{controlReview:true}],
        ['retire_native_window_control',{token:controlToken}],
      ]));
      expect(cleared(bytes)).toBe(true);
    }
    expect(decode).not.toHaveBeenCalled();
  });

  it('does not treat a noncanonical token or ordinary PNG as a control lease', async () => {
    const bytes=controlEnvelope();new Uint8Array(bytes)[14]=0;
    invoke.mockResolvedValueOnce(bytes);
    await expect(takeNativeWindowPreview(signal(),true)).rejects.toThrow('invalid');
    expect(cleared(bytes)).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockResolvedValueOnce(sample());
    await expect(takeNativeWindowPreview(signal(),true)).rejects.toThrow('invalid');
    expect(decode).not.toHaveBeenCalled();
    expect(isNativeControlToken(controlToken)).toBe(true);
    expect(isNativeControlToken(controlToken.toUpperCase())).toBe(false);
    expect(isNativeControlToken('00000000000000000000000000000000')).toBe(false);
  });

  it('revokes a late opt-in reply without decoding or keeping its pixels', async () => {
    const pending=deferred<ArrayBuffer>(), abort=new AbortController(), bytes=controlEnvelope();
    invoke.mockReturnValueOnce(pending.promise);
    const capture=takeNativeWindowPreview(abort.signal,true);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledExactlyOnceWith('capture_native_window_preview',{controlReview:true}));
    abort.abort();pending.resolve(bytes);
    await expect(capture).rejects.toMatchObject({name:'AbortError'});
    await vi.waitFor(() => expect(invoke.mock.calls).toEqual([
      ['capture_native_window_preview',{controlReview:true}],
      ['retire_native_window_control',{token:controlToken}],
    ]));
    expect(cleared(bytes)).toBe(true);
    expect(decode).not.toHaveBeenCalled();
  });

  it('revokes even after successful envelope decoding fails its size/bitmap check', async () => {
    const bytes=controlEnvelope();
    invoke.mockResolvedValueOnce(bytes);
    bitmap.width=99;
    await expect(takeNativeWindowPreview(signal(),true)).rejects.toThrow('invalid snapshot size');
    await vi.waitFor(() => expect(invoke.mock.calls).toEqual([
      ['capture_native_window_preview',{controlReview:true}],
      ['retire_native_window_control',{token:controlToken}],
    ]));
    expect(cleared(bytes)).toBe(true);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('only requests a native review with an opaque token and returns closed outcomes', async () => {
    for (const [reply, expected] of [
      ['cancelled','cancelled'], ['refused','refused'], ['request-returned','request-returned'],
      ['request-uncertain','request-uncertain'], [{success:true},'request-uncertain'],
    ] as const) {
      invoke.mockReset();invoke.mockResolvedValueOnce(reply);
      await expect(reviewNativeWindowControl(controlToken,signal())).resolves.toBe(expected);
      await vi.waitFor(() => expect(invoke.mock.calls).toEqual([
        ['review_native_window_control',{token:controlToken}],
        ['retire_native_window_control',{token:controlToken}],
      ]));
    }
  });

  it('revokes once on cancellation before a pending response resolves and discards late result', async () => {
    const pending=deferred<unknown>(), abort=new AbortController();
    invoke.mockReturnValueOnce(pending.promise);
    const review=reviewNativeWindowControl(controlToken,abort.signal);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledExactlyOnceWith('review_native_window_control',{token:controlToken}));
    abort.abort();
    await vi.waitFor(() => expect(invoke.mock.calls).toEqual([
      ['review_native_window_control',{token:controlToken}],
      ['retire_native_window_control',{token:controlToken}],
    ]));
    pending.resolve('request-returned');
    await expect(review).rejects.toMatchObject({name:'AbortError'});
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('refuses invalid token or non-Windows host without a native control command', async () => {
    await expect(reviewNativeWindowControl('bad',signal())).resolves.toBe('refused');
    await retireNativeWindowControl('bad');
    vi.stubGlobal('navigator',{ userAgent:'Linux synthetic' });
    await expect(reviewNativeWindowControl(controlToken,signal())).resolves.toBe('refused');
    await retireNativeWindowControl(controlToken);
    expect(invoke).not.toHaveBeenCalled();
  });
});
