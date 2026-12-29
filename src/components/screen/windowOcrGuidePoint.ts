import { WINDOW_OCR_REGION_LIMIT, type WindowOcrRegions, type WindowOcrLineRect } from './windowOcrRegions';
import type { Pixel } from './freefallGuideGeometry';

// The only coordinates here belong to the already reviewed local bitmap.
// Refuse incomplete regions, invalid geometry and ambiguous overlapping lines.
export type OcrGuidePoint = Readonly<{ index: number; rect: WindowOcrLineRect; point: Pixel }>;
export type OcrGuideOffer = Readonly<{ proposal: OcrGuidePoint; current: () => boolean; bind: () => boolean }>;

export type OcrGuideCatalogue = Readonly<{
  entries: readonly OcrGuidePoint[];
  current: () => boolean;
  // Ref-only tail after live owner/layout and raw selection observations.
  receiptCurrent: () => boolean;
  offer: (entry: OcrGuidePoint) => OcrGuideOffer | null;
}>;

function validatedBoxes(regions: WindowOcrRegions, width: number, height: number): WindowOcrLineRect[] | null {
  if (!regions || !Number.isSafeInteger(width) || width < 1 || width > 960 ||
      !Number.isSafeInteger(height) || height < 1 || height > 640 ||
      regions.status !== 'available' || regions.width !== width || regions.height !== height ||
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
  return boxes;
}
function proposalAt(boxes: WindowOcrLineRect[], index: number): OcrGuidePoint | null {
  if (!Number.isSafeInteger(index)||index<0||index>=boxes.length) return null;
  const r = boxes[index];
  if (!r || boxes.some((b,i) => i !== index && r.x0 < b.x1 && b.x0 < r.x1 && r.y0 < b.y1 && b.y0 < r.y1)) return null;
  // Lower central pixel for an even span; Freefall renders that pixel's
  // center (+0.5). No window/desktop transform or OCR text is used.
  return Object.freeze({index, rect:Object.freeze({...r}), point:Object.freeze({
    x:Math.floor((r.x0+r.x1-1)/2), y:Math.floor((r.y0+r.y1-1)/2),
  })});
}

export function pickOcrGuidePoint(
  regions: WindowOcrRegions, picked: Pixel, width: number, height: number,
): OcrGuidePoint | null {
  if (!picked || !Number.isSafeInteger(picked.x) || !Number.isSafeInteger(picked.y) ||
      picked.x < 0 || picked.x >= width || picked.y < 0 || picked.y >= height) return null;
  const boxes = validatedBoxes(regions,width,height);
  if (!boxes) return null;
  const inside = (r: WindowOcrLineRect) => picked.x >= r.x0 && picked.x < r.x1 && picked.y >= r.y0 && picked.y < r.y1;
  return proposalAt(boxes,boxes.findIndex(inside));
}

// One bounded local choice per unambiguous line. Keep original line IDs;
// omitted overlapping lines do not renumber a later valid line. The chooser
// never receives recognized text, a window handle or desktop coordinates.
export function availableOcrGuidePoints(
  regions: WindowOcrRegions, width: number, height: number,
): readonly OcrGuidePoint[] | null {
  const boxes = validatedBoxes(regions,width,height);
  if (!boxes) return null;
  const choices: OcrGuidePoint[] = [];
  for (let i=0;i<boxes.length;i++) {
    const proposal=proposalAt(boxes,i);
    if (proposal) choices.push(proposal);
  }
  return Object.freeze(choices);
}
