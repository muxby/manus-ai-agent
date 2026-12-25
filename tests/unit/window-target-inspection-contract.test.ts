/**
 * Read-only target inspection contract. Uses the existing renderer-side native
 * adapter and framePoint, with a fake Tauri response/decoder/canvas containing
 * only generated fixture pixels. No WGC, OS input, desktop, OCR, model or action
 * API runs. The proposed inspection state is test-only, not production code.
 */
import { createHash } from 'node:crypto'; // generated fixture pixels only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeNativeWindowPreview } from '../../src/components/screen/captureNativeWindowFrame';
import { framePoint } from '../../src/components/screen/captureWindowFrame';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

type Frame = Awaited<ReturnType<typeof takeNativeWindowPreview>>;
type LocalRect = Readonly<{ left: number; top: number; right: number; bottom: number }>;
type Layout = Readonly<{ left: number; top: number; width: number; height: number }>;
const TARGET = [30, 190, 90, 255] as const;
const DECOY = [224, 68, 35, 255] as const;
const KNOWN_FIXTURE_RECT = Object.freeze({ left: 24, top: 20, right: 36, bottom: 28 });
const W = 96, H = 64;

type Bitmap = { width: number; height: number; pixels: Uint8ClampedArray; close: ReturnType<typeof vi.fn> };
type SyntheticCanvas = { width: number; height: number; pixels: Uint8ClampedArray; getContext: () => { drawImage: (bitmap: Bitmap) => void } };
function makeBitmap(kind: 'target' | 'decoy' | 'duplicate' | 'mixed' | 'hole' | 'shifted' = 'target'): Bitmap {
  const pixels = new Uint8ClampedArray(W * H * 4).fill(255);
  const paint = (r: LocalRect, color: readonly number[]) => {
    for (let y = r.top; y < r.bottom; y++) for (let x = r.left; x < r.right; x++) pixels.set(color, (y * W + x) * 4);
  };
  paint(kind === 'shifted' ? { left: 25, top: 20, right: 37, bottom: 28 } : KNOWN_FIXTURE_RECT, kind === 'decoy' ? DECOY : TARGET);
  if (kind === 'duplicate') paint({ left: 54, top: 40, right: 66, bottom: 48 }, TARGET);
  if (kind === 'mixed') paint({ left: 54, top: 40, right: 66, bottom: 48 }, DECOY);
  if (kind === 'hole') paint({ left: 28, top: 23, right: 29, bottom: 24 }, [255, 255, 255, 255]);
  return { width: W, height: H, pixels, close: vi.fn() };
}

let decoded: Bitmap;
let decode: ReturnType<typeof vi.fn>;
beforeEach(() => {
  invoke.mockReset();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  vi.stubGlobal('navigator', { userAgent: 'Windows synthetic fixture' });
  vi.stubGlobal('document', { createElement: (tag: string) => {
    if (tag !== 'canvas') throw new Error('Fixture accepts only a canvas');
    const canvas: SyntheticCanvas = { width: 0, height: 0, pixels: new Uint8ClampedArray(), getContext: () => ({
      drawImage: (bitmap: Bitmap) => { canvas.pixels = bitmap.pixels.slice(); },
    }) };
    return canvas;
  } });
  decoded = makeBitmap();
  decode = vi.fn(async () => decoded);
  vi.stubGlobal('createImageBitmap', decode);
  // Valid generated transparent RGBA8 PNG at the exact fixture dimensions.
  // The decoder is still synthetic and supplies only the marker pixels below;
  // this is not a real image decoder, native capture, or desktop proof.
  invoke.mockImplementation(async (command: string) => {
    if (command !== 'capture_native_window_preview') throw new Error('Unexpected native command in read-only test');
    return Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAYAAADlNHIOAAAAL0lEQVR4nO3BMQEAAADCoPVPbQwfoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgLcBYEAAAU0dPpIAAAAASUVORK5CYII='), c => c.charCodeAt(0)).buffer;
  });
});
afterEach(() => vi.unstubAllGlobals());

function syntheticCanvas(frame: Frame): SyntheticCanvas {
  return frame.canvas as unknown as SyntheticCanvas;
}

// Fixture-specific visual oracle, NOT a general detector or coordinate mapper.
// The source of truth is a known solid rectangle in the synthetic decoded
// image. Unknown pixels, duplicate/moved target marker or any decoy refuse.
function fixtureMarker(frame: Frame): LocalRect | null {
  const { width: w, height: h } = frame;
  const c = syntheticCanvas(frame);
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || w > 960 || h > 640
    || c.width !== w || c.height !== h || c.pixels.byteLength !== w * h * 4) return null;
  let left = w, right = 0, top = h, bottom = 0, targetPixels = 0;
  const match = (i: number, color: readonly number[]) => color.every((v, j) => c.pixels[i + j] === v);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (match(i, DECOY)) return null;
    if (match(i, TARGET)) {
      targetPixels++;
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    }
  }
  if (!targetPixels || targetPixels !== (right - left) * (bottom - top)
    || left !== KNOWN_FIXTURE_RECT.left || right !== KNOWN_FIXTURE_RECT.right
    || top !== KNOWN_FIXTURE_RECT.top || bottom !== KNOWN_FIXTURE_RECT.bottom) return null;
  return Object.freeze({ left, top, right, bottom });
}

// Proposed **local-only** preview binding, not wired into production.
// Selection and layout refs represent the trusted current canvas/mount. A
// new frame or layout invalidates old plans even if dimensions match. No
// native action recipient, HWND, global position or input method exists here.
type Binding = Readonly<{
  frame: Frame; layout: Layout; frameEpoch: symbol; layoutEpoch: symbol;
  pixelObject: Uint8ClampedArray; fixtureDigest: string;
}>;
const digest = (pixels: Uint8ClampedArray) => createHash('sha256').update(pixels).digest('hex');
class LocalInspectionFixture {
  private current: Binding | undefined;
  open(frame: Frame, layout: Layout): Binding {
    const pixelObject = syntheticCanvas(frame).pixels;
    return this.current = Object.freeze({
      frame, layout: Object.freeze({ ...layout }), frameEpoch: Symbol(), layoutEpoch: Symbol(),
      pixelObject, fixtureDigest: digest(pixelObject),
    });
  }
  resize(binding: Binding, layout: Layout): Binding | undefined {
    if (this.current !== binding) return;
    return this.current = Object.freeze({ ...binding, layout: Object.freeze({ ...layout }), layoutEpoch: Symbol() });
  }
  close() { this.current = undefined; }
  inspect(binding: Binding | undefined, x: number, y: number) {
    if (!binding || binding !== this.current) return null;
    const { frame, layout } = binding;
    const marker = fixtureMarker(frame);
    // Any mutation or replacement of the synthetic pixels revokes the local
    // proof, even if the same marker remains. This is not a native attestation.
    const pixels = syntheticCanvas(frame).pixels;
    if (!marker || pixels !== binding.pixelObject || digest(pixels) !== binding.fixtureDigest) return null;
    const point = framePoint(x, y, layout, frame.width, frame.height);
    if (!point || !Number.isSafeInteger(point.x) || !Number.isSafeInteger(point.y) || point.x < marker.left || point.x >= marker.right || point.y < marker.top || point.y >= marker.bottom) return null;
    return Object.freeze({ kind: 'frame-inspection-only', point, marker });
  }
}
const capture = () => takeNativeWindowPreview(new AbortController().signal);
const layout = Object.freeze({ left: -42.5, top: 150.25, width: 192, height: 128 });
function displayPoint(frameX: number, frameY: number, box: Layout = layout) {
  return { x: box.left + frameX / W * box.width, y: box.top + frameY / H * box.height };
}

describe('selected-window dry run: native renderer adapter + synthetic marker only', () => {
  it('uses only bounded decoded PNG-frame dimensions, never a global desktop coordinate or native recipient', async () => {
    const frame = await capture();
    expect(Object.keys(frame).sort()).toEqual(['canvas', 'height', 'width']);
    expect([frame.width, frame.height]).toEqual([W, H]);
    expect(decoded.close).toHaveBeenCalledOnce();
    const controller = new LocalInspectionFixture();
    const binding = controller.open(frame, layout);
    const p = displayPoint(30, 24);
    const shown = controller.inspect(binding, p.x, p.y);
    expect(shown).toEqual({ kind: 'frame-inspection-only', point: { x: 30, y: 24 }, marker: KNOWN_FIXTURE_RECT });
    expect(Object.keys(shown!).sort()).toEqual(['kind', 'marker', 'point']);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('capture_native_window_preview');
    expect(controller.inspect(binding, p.x, p.y)).toEqual(shown);
    expect(invoke).toHaveBeenCalledTimes(1); // local math does not invoke any input API
  });
  it('maps scaled/offset display rectangles within the exact frame using half-open bounds', async () => {
    const frame = await capture();
    const controller = new LocalInspectionFixture();
    for (const box of [layout, { left: 9.25, top: -55.5, width: 72, height: 48 }, { left: 0, top: 0, width: 96, height: 64 }]) {
      const binding = controller.open(frame, box);
      for (const [fx, fy] of [[24, 20], [35.5, 27.5], [29.1, 21.2]]) {
        const p = displayPoint(fx, fy, box);
        expect(controller.inspect(binding, p.x, p.y)?.point).toEqual({ x: Math.floor(fx), y: Math.floor(fy) });
      }
      for (const [fx, fy] of [[23.5, 20], [36, 20], [24, 28], [0, 0], [96, 64], [NaN, 22], [25, Infinity]]) {
        const p = displayPoint(fx, fy, box);
        expect(controller.inspect(binding, p.x, p.y)).toBeNull();
      }
    }
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it.each(['decoy', 'duplicate', 'mixed', 'hole', 'shifted'] as const)('rejects the unsupported synthetic marker case %s', async kind => {
    decoded = makeBitmap(kind);
    const frame = await capture();
    const controller = new LocalInspectionFixture();
    const b = controller.open(frame, layout);
    const p = displayPoint(30, 24);
    expect(controller.inspect(b, p.x, p.y)).toBeNull();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('capture_native_window_preview');
  });
  it('refuses stale/copy/reselected frame and layout even with equal pixel dimensions and same marker', async () => {
    const original = await capture();
    const c = new LocalInspectionFixture();
    const p = displayPoint(30, 24);
    const b1 = c.open(original, layout);
    expect(c.inspect(b1, p.x, p.y)).not.toBeNull();
    expect(c.inspect({ ...b1 }, p.x, p.y)).toBeNull();
    const b2 = c.resize(b1, { ...layout })!;
    expect(c.inspect(b1, p.x, p.y)).toBeNull();
    expect(c.resize(b1, layout)).toBeUndefined();
    expect(c.inspect(b2, p.x, p.y)).not.toBeNull();
    decoded = makeBitmap();
    const replacement = await capture();
    expect(replacement).not.toBe(original);
    expect([replacement.width, replacement.height]).toEqual([original.width, original.height]);
    const b3 = c.open(replacement, layout);
    expect(c.inspect(b2, p.x, p.y)).toBeNull();
    expect(c.inspect(b3, p.x, p.y)).not.toBeNull();
    c.close();
    expect(c.inspect(b3, p.x, p.y)).toBeNull();
    expect(invoke.mock.calls).toEqual([['capture_native_window_preview'], ['capture_native_window_preview']]);
  });
  it('refuses a cleared or mutated canvas and cannot turn a marker into an action', async () => {
    const frame = await capture();
    const c = new LocalInspectionFixture();
    const b = c.open(frame, layout);
    const p = displayPoint(30, 24);
    expect(c.inspect(b, p.x, p.y)).not.toBeNull();
    frame.canvas.width = 0; frame.canvas.height = 0;
    expect(c.inspect(b, p.x, p.y)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it('refuses exact-frame pixel mutation away from the marker or identical-byte backing replacement', async () => {
    for (const replace of [false, true]) {
      const frame = await capture();
      const c = new LocalInspectionFixture();
      const b = c.open(frame, layout);
      const p = displayPoint(30, 24);
      expect(c.inspect(b, p.x, p.y)).not.toBeNull();
      const canvas = syntheticCanvas(frame);
      if (replace) canvas.pixels = canvas.pixels.slice();
      else canvas.pixels[0] = 40; // unrelated pixel, exact marker unchanged
      expect(fixtureMarker(frame)).toEqual(KNOWN_FIXTURE_RECT);
      expect(c.inspect(b, p.x, p.y)).toBeNull();
    }
    expect(invoke.mock.calls).toEqual([['capture_native_window_preview'], ['capture_native_window_preview']]);
  });
  it('native adapter rejects an impossible decoded frame before creating an inspection', async () => {
    decoded = { ...decoded, width: 961 };
    await expect(capture()).rejects.toThrow('invalid snapshot size');
    expect(decoded.close).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it('native adapter refuses malformed wire bytes before any fixture decoding or inspection', async () => {
    const bytes = new Uint8Array([1, 3, 5, 7]);
    invoke.mockResolvedValueOnce(bytes.buffer);
    await expect(capture()).rejects.toThrow('invalid snapshot');
    expect(decode).not.toHaveBeenCalled();
    expect(Array.from(bytes)).toEqual([0, 0, 0, 0]);
    expect(new LocalInspectionFixture().inspect(undefined, 30, 24)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it('cancellation has no decoded frame or target to inspect', async () => {
    invoke.mockResolvedValueOnce(new ArrayBuffer(0));
    await expect(capture()).rejects.toThrow('Window selection cancelled');
    expect(decode).not.toHaveBeenCalled();
    expect(new LocalInspectionFixture().inspect(undefined, 30, 24)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
