import type { Point } from '@/model/types';

/** Distance (inches) under which two points / a point and a line are "the same". */
export const GEOM_TOL = 1e-6;
/** Looser tolerance for "lies on a chord" tests in user-supplied geometry. */
export const ON_CHORD_TOL = 1e-3;

export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
export const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
export const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const samePoint = (a: Point, b: Point, tol = GEOM_TOL): boolean => dist(a, b) <= tol;

export function polylineLength(poly: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < poly.length; i++) total += dist(poly[i - 1] as Point, poly[i] as Point);
  return total;
}

/** Point at arc-length `s` along the polyline (clamped to its ends). */
export function pointAtDistance(poly: readonly Point[], s: number): Point {
  if (poly.length === 0) throw new Error('Empty polyline');
  if (s <= 0) return { ...(poly[0] as Point) };
  let remaining = s;
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1] as Point;
    const b = poly[i] as Point;
    const len = dist(a, b);
    if (remaining <= len || i === poly.length - 1) {
      return len === 0 ? { ...a } : lerp(a, b, Math.min(1, remaining / len));
    }
    remaining -= len;
  }
  return { ...(poly[poly.length - 1] as Point) };
}

export interface Projection {
  /** Arc-length along the polyline of the closest point. */
  s: number;
  point: Point;
  /** Distance from the query point to the polyline. */
  distance: number;
}

/** Closest point on a polyline to `p`. */
export function projectOnPolyline(poly: readonly Point[], p: Point): Projection {
  let best: Projection | null = null;
  let acc = 0;
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1] as Point;
    const b = poly[i] as Point;
    const ab = sub(b, a);
    const len2 = dot(ab, ab);
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / len2));
    const q = lerp(a, b, t);
    const d = dist(p, q);
    if (best === null || d < best.distance) best = { s: acc + t * Math.sqrt(len2), point: q, distance: d };
    acc += Math.sqrt(len2);
  }
  if (best === null) {
    const only = poly[0] as Point;
    return { s: 0, point: { ...only }, distance: dist(p, only) };
  }
  return best;
}

export function distanceToPolyline(poly: readonly Point[], p: Point): number {
  return projectOnPolyline(poly, p).distance;
}

/** Parametric position of `p` projected onto segment a-b: 0 at a, 1 at b. */
export function segmentParam(a: Point, b: Point, p: Point): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  return len2 === 0 ? 0 : dot(sub(p, a), ab) / len2;
}

/** Distance from p to the segment a-b. */
export function distanceToSegment(a: Point, b: Point, p: Point): number {
  const t = Math.max(0, Math.min(1, segmentParam(a, b, p)));
  return dist(p, lerp(a, b, t));
}

export interface LineHit {
  /** Parameter along the first line: point = a + t * da. */
  t: number;
  /** Parameter along the second line: point = b + u * db. */
  u: number;
  point: Point;
}

/** Intersection of two infinite lines a + t*da and b + u*db, or null if parallel. */
export function intersectLines(a: Point, da: Point, b: Point, db: Point): LineHit | null {
  const denom = cross(da, db);
  const scaleRef = Math.hypot(da.x, da.y) * Math.hypot(db.x, db.y);
  if (scaleRef === 0 || Math.abs(denom) <= 1e-12 * scaleRef) return null;
  const ab = sub(b, a);
  const t = cross(ab, db) / denom;
  const u = cross(ab, da) / denom;
  return { t, u, point: { x: a.x + da.x * t, y: a.y + da.y * t } };
}

/** Point-in-polygon (even-odd). Points within `tol` of the boundary count as inside. */
export function pointInPolygon(poly: readonly Point[], p: Point, tol = ON_CHORD_TOL): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = poly[i] as Point;
    const b = poly[j] as Point;
    if (distanceToSegment(a, b, p) <= tol) return true;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Offset a polyline (inches) to one side, joining adjacent offset segments at their intersection
 * (a mitred corner). `side` 'left' is the left-hand side when walking from the first point to the
 * last (up, for a left-to-right chord); 'right' the other. Ends are shifted along the end
 * segments' normals.
 */
export function offsetPolyline(poly: readonly Point[], distance: number, side: 'left' | 'right'): Point[] {
  const sign = side === 'left' ? 1 : -1;
  const n = poly.length;
  if (n < 2) return poly.map((p) => ({ ...p }));
  const dirs: Point[] = [];
  const shifts: Point[] = [];
  for (let i = 1; i < n; i++) {
    const a = poly[i - 1] as Point;
    const b = poly[i] as Point;
    const len = dist(a, b);
    const t = len === 0 ? { x: 1, y: 0 } : { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    dirs.push(t);
    shifts.push({ x: -t.y * distance * sign, y: t.x * distance * sign });
  }
  const out: Point[] = [add(poly[0] as Point, shifts[0] as Point)];
  for (let i = 1; i < n - 1; i++) {
    const d0 = dirs[i - 1] as Point;
    const d1 = dirs[i] as Point;
    const p0 = add(poly[i - 1] as Point, shifts[i - 1] as Point);
    const p1 = add(poly[i] as Point, shifts[i] as Point);
    const hit = intersectLines(p0, d0, p1, d1);
    out.push(hit ? hit.point : p1);
  }
  out.push(add(poly[n - 1] as Point, shifts[n - 2] as Point));
  return out;
}
