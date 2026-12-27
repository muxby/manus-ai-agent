import { describe, expect, it, vi } from 'vitest';
import { boundWindowOcrText, readWindowOcrText } from '../../src/components/screen/windowOcrText';
import { projectWindowOcrRegions, readWindowOcrDimensions, readWindowOcrRegionReply,
  localRegionOverlayBounds, unavailableWindowOcrRegions, WINDOW_OCR_REGION_LIMIT, windowRegionInputMatches } from '../../src/components/screen/windowOcrRegions';

const dimensions = { width: 320, height: 180 };
const text = boundWindowOcrText('MANUS LOCAL TEXT');
const rect = { x0: 24, y0: 76, x1: 295, y1: 104 };
const line = (bbox: unknown = rect, value = 'PRIVATE_REGION_CANARY') => ({
  text: value, bbox, confidence: 97, words: [{ text: 'DO_NOT_TRANSFER_WORD', symbols: [{text: 'X'}] }],
});
const blocks = (lines: unknown[]) => [{ paragraphs: [{ lines, text: 'DO_NOT_TRANSFER_PARAGRAPH' }] }];

describe('bounded optional local OCR line geometry', () => {
  it('uses actual line boxes only, not a nested or per-line text copy', () => {
    const result = projectWindowOcrRegions(blocks([line(), line({ x0: 0, y0: 0, x1: 1, y1: 1 })]), dimensions, text, 0);
    expect(result).toEqual({ ...dimensions, status: 'available', rectangles: [rect, { x0: 0, y0: 0, x1: 1, y1: 1 }] });
    const serialized = JSON.stringify(result);
    for (const value of ['PRIVATE_REGION_CANARY', 'DO_NOT_TRANSFER_WORD', 'DO_NOT_TRANSFER_PARAGRAPH', 'confidence', 'symbols', 'words']) {
      expect(serialized).not.toContain(value);
    }
  });

  it('retains valid text but refuses unverified geometry, rotation or malformed boxes', () => {
    const unavailable = unavailableWindowOcrRegions(dimensions);
    for (const invalid of [
      { x0: -1, y0: 0, x1: 5, y1: 5 }, { x0: 24, y0: 75.5, x1: 50, y1: 100 },
      { x0: 24, y0: 76, x1: 321, y1: 104 }, { x0: 24, y0: 76, x1: 295, y1: 181 },
      { x0: 24, y0: 76, x1: 24, y1: 104 }, { x0: 24, y0: 104, x1: 295, y1: 76 },
      { x0: NaN, y0: 76, x1: 295, y1: 104 }, { x0: Infinity, y0: 76, x1: 295, y1: 104 },
      { ...rect, text: 'unallowed geometry field' }, null,
    ]) expect(projectWindowOcrRegions(blocks([line(invalid)]), dimensions, text, 0)).toEqual(unavailable);
    for (const rotation of [undefined, null, 0.1, -0.1, NaN, '0']) {
      expect(projectWindowOcrRegions(blocks([line()]), dimensions, text, rotation)).toEqual(unavailable);
    }
    expect(projectWindowOcrRegions(blocks([line()]), dimensions, boundWindowOcrText(''), 0)).toEqual(unavailable);
    expect(projectWindowOcrRegions(blocks([line(rect, '  ')]), dimensions, text, 0)).toEqual(unavailable);
    for (const malformed of [null, {}, [{ paragraphs: null }], [{ paragraphs: [{ lines: [undefined] }] }],
      [{ paragraphs: [{ lines: Array(2) }] }]]) {
      expect(projectWindowOcrRegions(malformed, dimensions, text, 0)).toEqual(unavailable);
    }
    const badRead = vi.fn(() => rect);
    const getter = Object.defineProperty({}, 'bbox', { enumerable: true, get: badRead });
    Object.assign(getter, { text: 'NOT_READ' });
    expect(projectWindowOcrRegions(blocks([getter]), dimensions, text, 0)).toEqual(unavailable);
    expect(badRead).not.toHaveBeenCalled();
  });

  it('bounds the line count and records a real additional line before limiting', () => {
    const atLimit = projectWindowOcrRegions(blocks(Array.from({ length: WINDOW_OCR_REGION_LIMIT }, () => line())), dimensions, text, 0);
    expect(atLimit.status).toBe('available');
    expect(atLimit.rectangles).toHaveLength(WINDOW_OCR_REGION_LIMIT);
    const beyond = projectWindowOcrRegions(blocks(Array.from({ length: WINDOW_OCR_REGION_LIMIT + 1 }, () => line())), dimensions, text, 0);
    expect(beyond.status).toBe('limited');
    expect(beyond.rectangles).toHaveLength(WINDOW_OCR_REGION_LIMIT);
    expect(projectWindowOcrRegions(blocks(Array.from({ length: 513 }, () => line())), dimensions, text, 0)).toEqual(unavailableWindowOcrRegions(dimensions));
  });

  it('keeps exact default two-key and distinct opt-in receipts', () => {
    const valid = { ...text, regions: projectWindowOcrRegions(blocks([line()]), dimensions, text, 0) };
    expect(readWindowOcrRegionReply(valid, dimensions)).toEqual(valid);
    expect(readWindowOcrText(valid)).toBeNull();
    expect(readWindowOcrText(text)).toEqual(text);
    expect(readWindowOcrRegionReply(text, dimensions)).toBeNull();
    const unavailable = { ...text, regions: unavailableWindowOcrRegions(dimensions) };
    expect(readWindowOcrRegionReply(unavailable, dimensions)).toEqual(unavailable);
    for (const invalid of [
      { ...valid, raw: [] }, { ...valid, regions: { ...valid.regions, windowId: 'NO' } },
      { ...valid, regions: { ...valid.regions, width: 321 } },
      { ...valid, regions: { ...valid.regions, status: 'unknown' } },
      { ...valid, regions: { ...valid.regions, status: 'unavailable' } },
      { ...valid, regions: { ...valid.regions, status: 'limited' } },
      { ...valid, regions: { ...valid.regions, rectangles: [{ ...rect, y1: 181 }] } },
      { ...valid, regions: { ...valid.regions, rectangles: [{ ...rect, text: 'NO' }] } },
      { ...valid, regions: { ...valid.regions, rectangles: Array(1) } },
      { ...valid, regions: { ...valid.regions, rectangles: Array(WINDOW_OCR_REGION_LIMIT + 1).fill(rect) } },
      { ...valid, text: '' }, { ...valid, truncated: true },
    ]) expect(readWindowOcrRegionReply(invalid, dimensions)).toBeNull();
    expect(readWindowOcrRegionReply(valid, { width: 960, height: 640 })).toBeNull();
    expect(readWindowOcrRegionReply(valid, { width: 0, height: 180 })).toBeNull();
  });

  it('aligns local CSS geometry to the actual image, refusing unproved wrapper bounds', () => {
    const outer = { left: 20, top: 15, width: 300, height: 200 };
    const image = { left: 30, top: 25, width: 260, height: 150 };
    expect(localRegionOverlayBounds(outer, image, 300, 200)).toEqual({ left: 10, top: 10, width: 260, height: 150 });
    for (const bad of [{ ...image, width: 0 }, { ...image, left: 0 }, { ...image, top: -15 },
      { ...image, width: 301 }, { ...image, top: NaN }, { ...image, height: Infinity }]) {
      expect(localRegionOverlayBounds(outer, bad, 300, 200)).toBeNull();
    }
    expect(localRegionOverlayBounds(outer, image, 150, 100)).toBeNull(); // transformed/unproved wrapper
  });

  it('accepts only bounded exact local dimensions and a matching unrotated PNG header candidate', () => {
    expect(readWindowOcrDimensions(dimensions)).toEqual(dimensions);
    for (const bad of [null, { width: 0, height: 180 }, { width: 961, height: 180 },
      { width: 320, height: 641 }, { width: 320.5, height: 180 }, { ...dimensions, owner: 'NO' }]) {
      expect(readWindowOcrDimensions(bad)).toBeNull();
    }
    const header = new Uint8Array(33);
    header.set([137,80,78,71,13,10,26,10]);
    const view = new DataView(header.buffer);
    view.setUint32(8, 13); view.setUint32(12, 0x49484452); view.setUint32(16, dimensions.width); view.setUint32(20, dimensions.height);
    expect(windowRegionInputMatches(header, dimensions)).toBe(true);
    expect(windowRegionInputMatches(header, { width: 321, height: 180 })).toBe(false);
    expect(windowRegionInputMatches(header.slice(0,24), dimensions)).toBe(false);
    const possibleExif = new Uint8Array(43); possibleExif.set(header);
    possibleExif.set([1,18,0,3,0,0,0,1,0,6], 33);
    expect(windowRegionInputMatches(possibleExif, dimensions)).toBe(false);
  });
});
