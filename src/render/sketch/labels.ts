/**
 * Label placement without collisions. Labels are oriented boxes; obstacles are convex polygons
 * (board segments, load bands, arrows, supports) and already placed labels. Each label tries its
 * candidate positions in order and takes the first one that is clear; if none is, it is dropped,
 * which keeps the drawing readable instead of piling text on top of lines.
 */
import type { Pt } from '@/viz/types';

/** Approximate width of the handwritten font, per character, as a fraction of the size. */
export const CHAR_WIDTH = 0.5;

export interface LabelCandidate {
  at: Pt;
  rotation: number;
}

/** Corners of the box a text of `size` occupies at `c` (centre aligned), with padding. */
export function labelBox(text: string, size: number, c: LabelCandidate, pad = 0.15, extra = 0): Pt[] {
  const hw = (text.length * CHAR_WIDTH * size) / 2 + pad * size + extra;
  const hh = size * (0.5 + pad);
  const cos = Math.cos(c.rotation);
  const sin = Math.sin(c.rotation);
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({ x: c.at.x + x! * cos - y! * sin, y: c.at.y + x! * sin + y! * cos }));
}

/** Quad of half-width `hw` around segment a-b (convex). */
export function segmentQuad(a: Pt, b: Pt, hw: number): Pt[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = (-(b.y - a.y) / len) * hw;
  const ny = ((b.x - a.x) / len) * hw;
  return [
    { x: a.x + nx, y: a.y + ny },
    { x: b.x + nx, y: b.y + ny },
    { x: b.x - nx, y: b.y - ny },
    { x: a.x - nx, y: a.y - ny },
  ];
}

/** Separating-axis test for two convex polygons. */
export function convexOverlap(a: Pt[], b: Pt[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const ax = -(q.y - p.y);
      const ay = q.x - p.x;
      if (ax === 0 && ay === 0) continue;
      let aMin = Infinity;
      let aMax = -Infinity;
      for (const v of a) {
        const d = v.x * ax + v.y * ay;
        aMin = Math.min(aMin, d);
        aMax = Math.max(aMax, d);
      }
      let bMin = Infinity;
      let bMax = -Infinity;
      for (const v of b) {
        const d = v.x * ax + v.y * ay;
        bMin = Math.min(bMin, d);
        bMax = Math.max(bMax, d);
      }
      if (aMax <= bMin || bMax <= aMin) return false;
    }
  }
  return true;
}

interface Box {
  poly: Pt[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function toBox(poly: Pt[]): Box {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  return { poly, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

export class LabelPlacer {
  private boxes: Box[] = [];

  /** Register a convex polygon that labels must not cover. */
  addObstacle(poly: Pt[]): void {
    if (poly.length >= 3) this.boxes.push(toBox(poly));
  }

  /** Register a polyline (e.g. an arrow shaft) as obstacles of half-width `hw`. */
  addPolyline(points: Pt[], hw: number): void {
    for (let i = 0; i + 1 < points.length; i++) this.addObstacle(segmentQuad(points[i]!, points[i + 1]!, hw));
  }

  /** True if `poly` (convex) is clear of every obstacle and placed label. */
  isClear(poly: Pt[]): boolean {
    const b = toBox(poly);
    for (const o of this.boxes) {
      if (o.x1 <= b.x0 || b.x1 <= o.x0 || o.y1 <= b.y0 || b.y1 <= o.y0) continue;
      if (convexOverlap(o.poly, poly)) return false;
    }
    return true;
  }

  /** First clear candidate (which then becomes an obstacle), or null when every candidate collides. */
  place(text: string, size: number, candidates: LabelCandidate[], extra = 0): { candidate: LabelCandidate; box: Pt[] } | null {
    for (const c of candidates) {
      const box = labelBox(text, size, c, 0.15, extra);
      if (this.isClear(box)) {
        this.addObstacle(box);
        return { candidate: c, box };
      }
    }
    return null;
  }
}
