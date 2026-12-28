import { WINDOW_OCR_REGION_LIMIT, type WindowOcrRegions, type WindowOcrLineRect } from './windowOcrRegions';
import type { Pixel } from './freefallGuideGeometry';

// The only coordinates here belong to the already reviewed local bitmap.
// Refuse incomplete regions, invalid geometry and ambiguous overlapping lines.
export type OcrGuidePoint = Readonly<{ index: number; rect: WindowOcrLineRect; point: Pixel }>;
export type OcrGuideOffer = Readonly<{ proposal: OcrGuidePoint; current: () => boolean; bind: () => boolean }>;

export function pickOcrGuidePoint(
  regions: WindowOcrRegions, picked: Pixel, width: number, height: number,
): OcrGuidePoint | null {
  if (!regions || !picked || !Number.isSafeInteger(width) || width < 1 || width > 960 ||
      !Number.isSafeInteger(height) || height < 1 || height > 640 ||
      regions.status !== 'available' || regions.width !== width || regions.height !== height ||
      !Number.isSafeInteger(picked.x) || !Number.isSafeInteger(picked.y) ||
      picked.x < 0 || picked.x >= width || picked.y < 0 || picked.y >= height ||
      !Array.isArray(regions.rectangles) || regions.rectangles.length < 1 ||
      regions.rectangles.length > WINDOW_OCR_REGION_LIMIT) return null;
  // Require a dense array of plain data-only boxes. Array callbacks and
  // custom iterators must not let a sparse or substituted entry through.
  const raw = regions.rectangles;
  const boxes: WindowOcrLineRect[] = [];
  try {
    if (Object.getPrototypeOf(raw) !== Array.prototype || Reflect.ownKeys(raw).length !== raw.length + 1) return null;
    for (let i = 0; i < raw.length; i++) {
      const slot = Object.getOwnPropertyDescriptor(raw, String(i));
      if (!slot?.enumerable || !('value' in slot)) return null;
      const r = slot.value;
      if (!r || Object.getPrototypeOf(r) !== Object.prototype || Reflect.ownKeys(r).length !== 4) return null;
      const coordinates = ['x0','y0','x1','y1'].map(key => {
        const d = Object.getOwnPropertyDescriptor(r,key);
        return d?.enumerable && 'value' in d ? d.value : undefined;
      });
      if (!coordinates.every(Number.isSafeInteger)) return null;
      const [x0,y0,x1,y1] = coordinates as number[];
      if (x0 < 0 || y0 < 0 || x0 >= x1 || y0 >= y1 || x1 > width || y1 > height) return null;
      boxes.push({x0,y0,x1,y1});
    }
  } catch { return null; }
  const inside = (r: WindowOcrLineRect) => picked.x >= r.x0 && picked.x < r.x1 && picked.y >= r.y0 && picked.y < r.y1;
  const index = boxes.findIndex(inside);
  if (index < 0) return null;
  const r = boxes[index];
  if (boxes.some((b,i) => i !== index && r.x0 < b.x1 && b.x0 < r.x1 && r.y0 < b.y1 && b.y0 < r.y1)) return null;
  // Lower central pixel for an even span; Freefall renders that pixel's
  // center (+0.5). No window/desktop transform or OCR text is used.
  return Object.freeze({index, rect:Object.freeze({...r}), point:Object.freeze({
    x:Math.floor((r.x0+r.x1-1)/2), y:Math.floor((r.y0+r.y1-1)/2),
  })});
}
