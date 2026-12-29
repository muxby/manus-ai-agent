// Local dry-run only. Freefall mapping/arrow geometry ported from the MIT sources
// documented in docs/freefall-window-guide.md. No platform input capability.
export type Pixel = Readonly<{ x: number; y: number }>;
export type GuideStep = Pixel & Readonly<{ verb: 'move' | 'click' }>;
export const GUIDE_LIMIT = 6;
export const GUIDE_TEXT_LIMIT = 150;

export function parseGuide(text: string, width: number, height: number): GuideStep[] | null {
  if (typeof text !== 'string' || !text || text.length > GUIDE_TEXT_LIMIT ||
      !Number.isSafeInteger(width) || width < 1 || width > 960 ||
      !Number.isSafeInteger(height) || height < 1 || height > 640) return null;
  const lines = text.split(/\r?\n/);
  if (lines.length > GUIDE_LIMIT) return null;
  const out: GuideStep[] = [];
  for (const line of lines) {
    const m = /^(move|click) (0|[1-9][0-9]{0,2}) (0|[1-9][0-9]{0,2})$/.exec(line);
    if (!m || m[0] !== line) return null;
    const x = Number(m[2]), y = Number(m[3]);
    if (x >= width || y >= height) return null;
    out.push({verb: m[1] === 'move' ? 'move' : 'click', x, y});
  }
  return out;
}

// One explicitly typed local named point, not a second route grammar.
// Keep the same strict whole-pixel and bounded-bitmap rules as manual steps.
export function parseGuidePoint(text: string, width: number, height: number): Pixel | null {
  if (typeof text !== 'string' || !text || text.length > 7) return null;
  const steps = parseGuide('move ' + text, width, height);
  return steps?.length === 1 ? Object.freeze({ x: steps[0].x, y: steps[0].y }) : null;
}

// Pixel centers, just as Freefall Mapping::to_global with a frame-local
// region [0, 0, w, h] and matching SVG viewBox. Never desktop coordinates.
export function center(p: Pixel): Pixel { return {x: p.x + 0.5, y: p.y + 0.5}; }

// TS adaptation of Freefall DrawGeometry.arrowControl/headAngle/headCorners.
// The rendered path is clipped by the snapshot SVG. Coincident endpoints
// get the point marker rather than an invented direction.
export function guideArrow(a: Pixel, b: Pixel): {body: string; head: string} | null {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
  if (!Number.isFinite(d) || d <= 1) return null;
  let nx = -dy / d, ny = dx / d;
  if (ny > 0 || (ny === 0 && nx > 0)) { nx = -nx; ny = -ny; }
  const bend = Math.min(d * 0.2, 80);
  const cx = (a.x + b.x) / 2 + nx * bend, cy = (a.y + b.y) / 2 + ny * bend;
  const angle = Math.atan2(b.y - cy, b.x - cx), spread = Math.PI / 7;
  const size = Math.min(14, d / 3);
  const p = (x: number, y: number) => String(x) + ' ' + String(y);
  const corner = (r: number) => p(b.x - Math.cos(r) * size, b.y - Math.sin(r) * size);
  return {body:'M '+p(a.x,a.y)+' Q '+p(cx,cy)+' '+p(b.x,b.y),
    head:'M '+corner(angle-spread)+' L '+p(b.x,b.y)+' L '+corner(angle+spread)};
}

// Direct adaptation of Freefall DrawGeometry.swift:70–73 and
// DrawItem.progress:298–302 (MIT, pinned source in freefall-window-guide.md).
// A numbered step is centered on the existing local pixel; clipping the
// 26-unit badge at an image edge never moves its actual target.
export const GUIDE_BADGE_SIZE = 26;
export const GUIDE_DRAW_MS = 450;
export function guideStepBadge(p: Pixel): Readonly<{x:number;y:number;width:number;height:number;anchor:Pixel}> {
  const anchor = Object.freeze(center(p));
  const half = GUIDE_BADGE_SIZE / 2;
  return Object.freeze({x:anchor.x-half,y:anchor.y-half,width:GUIDE_BADGE_SIZE,height:GUIDE_BADGE_SIZE,anchor});
}

// Freefall's shape draw-on progress (not ink), with its default 0.45s.
// The caller only uses this for a reviewed still-local drawing.
export function guideDrawProgress(elapsedMs: number, reduceMotion: boolean): number {
  if (reduceMotion || !Number.isFinite(elapsedMs)) return 1;
  const u = Math.min(1,Math.max(0,elapsedMs/GUIDE_DRAW_MS));
  return 1-Math.pow(1-u,3);
}
