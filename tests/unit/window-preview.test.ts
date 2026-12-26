import { describe, expect, it } from 'vitest';
import { browserWindowPreviewOffer, framePoint, isWindowOnly, previewSize } from '../../src/components/screen/captureWindowFrame';

function fakeStream(surface?: string, count = 1, live = true, video = true): MediaStream {
  const track = { readyState: live ? 'live' : 'ended', getSettings: () => ({ displaySurface: surface }) };
  return { getTracks: () => Array(count).fill(track), getVideoTracks: () => video ? [track] : [] } as unknown as MediaStream;
}

describe('local read-only preview', () => {
  // Synthetic platform hints and function presence only; never invoke an
  // actual OS chooser or capture permission from this policy suite.
  it('labels browser or WebView sharing as an unverified window-picker attempt', () => {
    const picker = () => { throw new Error('UI notice must not invoke the picker'); };
    for (const nativeShell of [false, true]) {
      const offer = browserWindowPreviewOffer(nativeShell, false, true, picker);
      expect(offer.offered).toBe(true);
      expect(offer.label).toBe('Choose a window');
      expect(offer.notice).toContain('before reading pixels');
      expect(offer.notice).toContain(nativeShell ? 'Native window capture is not available' : 'if it supports application windows');
    }
  });
  it('offers no browser picker without a secure context and actual callable API', () => {
    for (const nativeShell of [false, true]) {
      for (const [secure, api] of [[false, () => {}], [true, undefined], [true, {}], [true, false]]) {
        const offer = browserWindowPreviewOffer(nativeShell, false, secure === true, api);
        expect(offer.offered).toBe(false);
        expect(offer.label).toBe('Choose a window');
        expect(offer.notice).toContain('capture is unavailable in this host');
      }
    }
  });
  it('distinguishes the optional Windows WebView picker without granting it or bypassing the native latch', () => {
    const picker = () => { throw new Error('UI notice must not invoke the picker'); };
    const available = browserWindowPreviewOffer(true, true, true, picker);
    expect(available.offered).toBe(true);
    expect(available.label).toBe('Choose via WebView picker');
    expect(available.notice).toContain('separate attempt');
    expect(available.notice).toContain('checks the chosen source before reading pixels');
    expect(available.notice).toContain('Both picker buttons wait until native capture status reports ready');
    expect(available.notice).toContain('no automatic fallback');
    for (const [secure, api] of [[false, picker], [true, undefined], [true, {}]]) {
      const unavailable = browserWindowPreviewOffer(true, true, secure === true, api);
      expect(unavailable.offered).toBe(false);
      expect(unavailable.label).toBe('Choose via WebView picker');
      expect(unavailable.notice).toContain('WebView picker is unavailable in this host');
      expect(unavailable.notice).toContain('Windows 11 24H2 or later and a supported graphics session');
      expect(unavailable.notice).toContain('native capture status reports ready');
    }
  });

  it('accepts only exactly one live window video track', () => {
    expect(isWindowOnly(fakeStream('window'))).toBe(true);
    for (const s of [fakeStream('monitor'), fakeStream('browser'), fakeStream(undefined), fakeStream(''), fakeStream('window', 2),
      fakeStream('window', 1, false), fakeStream('window', 1, true, false)]) expect(isWindowOnly(s)).toBe(false);
  });
  it('bounds portrait and landscape pixel allocations, rejects an empty or invalid frame', () => {
    expect(previewSize(3840, 2160)).toEqual({ width: 960, height: 540 });
    expect(previewSize(1080, 1920)).toEqual({ width: 360, height: 640 });
    expect(previewSize(20, 10)).toEqual({ width: 20, height: 10 });
    for (const bad of [0, -1, Infinity, NaN, 0.5]) expect(previewSize(bad, 100)).toBe(null);
  });
  it('maps a scaled preview to frame-local pixels, including display offsets; refuses outside points', () => {
    const r = { left: 20, top: 50, width: 200, height: 100 };
    expect(framePoint(20, 50, r, 400, 200)).toEqual({ x: 0, y: 0 });
    expect(framePoint(120, 100, r, 400, 200)).toEqual({ x: 200, y: 100 });
    expect(framePoint(219.9, 149.9, r, 400, 200)).toEqual({ x: 399, y: 199 });
    for (const [x, y] of [[19.9, 50], [220, 70], [20, 150], [NaN, 60]]) expect(framePoint(x, y, r, 400, 200)).toBe(null);
  });
});
