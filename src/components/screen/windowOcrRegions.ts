import { readWindowOcrText, WINDOW_OCR_TEXT_LIMIT, type WindowOcrText } from './windowOcrText';

// Local OCR-input pixels only. Never a desktop location or an action target.
export const WINDOW_OCR_REGION_LIMIT = 128;
const MAX_BLOCKS = 128, MAX_PARAGRAPHS = 256, MAX_LINES = 512;
export type WindowOcrDimensions = Readonly<{ width: number; height: number }>;
export type WindowOcrLineRect = Readonly<{ x0: number; y0: number; x1: number; y1: number }>;
export type WindowOcrRegions = Readonly<WindowOcrDimensions & {
  status: 'available' | 'limited' | 'unavailable';
  rectangles: readonly WindowOcrLineRect[];
}>;
export type WindowOcrRegionRead = WindowOcrText & Readonly<{ regions: WindowOcrRegions }>;

function plain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}
function own(value: unknown, key: string): unknown {
  if (!plain(value)) return undefined;
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d?.enumerable && 'value' in d ? d.value : undefined;
}
function exactKeys(value: unknown, keys: readonly string[]): boolean {
  if (!plain(value)) return false;
  const actual = Reflect.ownKeys(value);
  return actual.length === keys.length && keys.every(key => actual.includes(key));
}
function positiveInt(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;
}
function coordinate(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

export function readWindowOcrDimensions(value: unknown): WindowOcrDimensions | null {
  try {
    if (!exactKeys(value, ['width', 'height'])) return null;
    const width = own(value, 'width'), height = own(value, 'height');
    return positiveInt(width, 960) && positiveInt(height, 640) ? { width, height } : null;
  } catch { return null; }
}

// The worker sees only the already-captured PNG. Check its local intrinsic
// dimensions and conservatively refuse a possible EXIF orientation marker
// before requesting geometry. This is not a general PNG decoder.
export function windowRegionInputMatches(bytes: Uint8Array, dimensions: WindowOcrDimensions): boolean {
  if (!(bytes instanceof Uint8Array) || bytes.length < 33 || bytes.length > 500) return false;
  if (![137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) return false;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      header.getUint32(16) !== dimensions.width || header.getUint32(20) !== dimensions.height) return false;
  // The pinned Tesseract setImage scans the first 500 byte values for this
  // marker when inferring orientation. Even an ambiguous match hides boxes.
  return !bytes.join(' ').includes('1 18 0 3 0 0 0 1 0 ');
}

function exactArray(value: unknown, bound: number): unknown[] | null {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > bound || Reflect.ownKeys(value).length !== value.length + 1) return null;
  const items: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    const d = Object.getOwnPropertyDescriptor(value, String(index));
    if (!d?.enumerable || !('value' in d)) return null;
    items.push(d.value);
  }
  return items;
}

function readRect(value: unknown, dimensions: WindowOcrDimensions): WindowOcrLineRect | null {
  if (!exactKeys(value, ['x0','y0','x1','y1'])) return null;
  const x0 = own(value, 'x0'), y0 = own(value, 'y0'), x1 = own(value, 'x1'), y1 = own(value, 'y1');
  return coordinate(x0, dimensions.width) && coordinate(x1, dimensions.width) &&
    coordinate(y0, dimensions.height) && coordinate(y1, dimensions.height) &&
    x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : null;
}
export function unavailableWindowOcrRegions(dimensions: WindowOcrDimensions): WindowOcrRegions {
  return { width: dimensions.width, height: dimensions.height, status: 'unavailable', rectangles: [] };
}

// Called only inside the existing isolated OCR worker. Project actual
// Tesseract line bboxes, not its words, symbols, confidence or raw text.
// No raw nested engine structure crosses this worker boundary.
export function projectWindowOcrRegions(
  blocks: unknown, dimensions: WindowOcrDimensions, text: WindowOcrText, rotation: unknown,
): WindowOcrRegions {
  const unavailable = unavailableWindowOcrRegions(dimensions);
  if (!text.text || rotation !== 0) return unavailable;
  try {
    const blockList = exactArray(blocks, MAX_BLOCKS);
    if (!blockList) return unavailable;
    const rectangles: WindowOcrLineRect[] = [];
    let paragraphCount = 0, lineCount = 0;
    for (const block of blockList) {
      const paragraphs = exactArray(own(block, 'paragraphs'), MAX_PARAGRAPHS - paragraphCount);
      if (!paragraphs) return unavailable;
      paragraphCount += paragraphs.length;
      for (const paragraph of paragraphs) {
        const lines = exactArray(own(paragraph, 'lines'), MAX_LINES - lineCount);
        if (!lines) return unavailable;
        lineCount += lines.length;
        for (const line of lines) {
          const recognized = own(line, 'text');
          if (typeof recognized !== 'string' || recognized.length > WINDOW_OCR_TEXT_LIMIT) return unavailable;
          if (!recognized.trim()) continue;
          const rect = readRect(own(line, 'bbox'), dimensions);
          if (!rect) return unavailable;
          if (rectangles.length === WINDOW_OCR_REGION_LIMIT) {
            return { width: dimensions.width, height: dimensions.height, status: 'limited', rectangles };
          }
          rectangles.push(rect);
        }
      }
    }
    return rectangles.length
      ? { width: dimensions.width, height: dimensions.height, status: 'available', rectangles }
      : unavailable;
  } catch {
    // Invalid optional geometry must not discard a valid bounded text read.
    return unavailable;
  }
}

// Exact opt-in reply only; leave the legacy text-only parser untouched.
// Never accept geometry from a different input size or any surplus metadata.
export function readWindowOcrRegionReply(
  value: unknown, expected: WindowOcrDimensions,
): WindowOcrRegionRead | null {
  try { return readExactRegionReply(value, expected); }
  catch { return null; }
}
function readExactRegionReply(
  value: unknown, expected: WindowOcrDimensions,
): WindowOcrRegionRead | null {
  const dimensions = readWindowOcrDimensions(expected);
  if (!dimensions || !exactKeys(value, ['text','truncated','regions'])) return null;
  const text = readWindowOcrText({ text: own(value, 'text'), truncated: own(value, 'truncated') });
  const regions = own(value, 'regions');
  if (!text || !exactKeys(regions, ['width','height','status','rectangles']) ||
      own(regions, 'width') !== dimensions.width || own(regions, 'height') !== dimensions.height) return null;
  const status = own(regions, 'status');
  if (status !== 'available' && status !== 'limited' && status !== 'unavailable') return null;
  const items = exactArray(own(regions, 'rectangles'), WINDOW_OCR_REGION_LIMIT);
  if (!items || (status === 'unavailable' ? items.length !== 0 : !text.text || items.length === 0) ||
      (status === 'limited' && items.length !== WINDOW_OCR_REGION_LIMIT)) return null;
  const rectangles: WindowOcrLineRect[] = [];
  for (const item of items) {
    const rect = readRect(item, dimensions);
    if (!rect) return null;
    rectangles.push(rect);
  }
  return { ...text, regions: { width: dimensions.width, height: dimensions.height, status, rectangles } };
}

export type LocalRegionOverlayBounds = Readonly<{ left: number; top: number; width: number; height: number }>;

// CSS positions relative to the local image wrapper only. Do not draw if
// actual rendered geometry cannot be aligned to the exact canvas.
export function localRegionOverlayBounds(
  outer: LocalRegionOverlayBounds, canvas: LocalRegionOverlayBounds, clientWidth: number, clientHeight: number,
): LocalRegionOverlayBounds | null {
  const { width, height } = canvas;
  const left = canvas.left - outer.left, top = canvas.top - outer.top;
  if (![outer.left,outer.top,outer.width,outer.height,width,height,left,top,clientWidth,clientHeight].every(Number.isFinite) ||
      width <= 0 || height <= 0 || clientWidth <= 0 || clientHeight <= 0 ||
      Math.abs(outer.width - clientWidth) > 1 || Math.abs(outer.height - clientHeight) > 1 ||
      left < -0.5 || top < -0.5 || left + width > outer.width + 0.5 || top + height > outer.height + 0.5) return null;
  return { left, top, width, height };
}
