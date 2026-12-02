/**
 * Small convex-polygon helpers for drawing steel plates and bolt hardware (world coordinates).
 */
import type { Pt } from '@/viz/types';

/** Regular hexagon with circumradius r (corner to centre), rotated by `rot` radians. */
export function hexagon(c: Pt, r: number, rot = 0): Pt[] {
  return Array.from({ length: 6 }, (_, i) => {
    const a = rot + (i * Math.PI) / 3;
    return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
  });
}

/** Across-flats size of a hexagon -> circumradius. */
export function hexRadius(acrossFlats: number): number {
  return acrossFlats / Math.sqrt(3);
}

export function centroid(poly: Pt[]): Pt {
  const n = poly.length || 1;
  return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
}

/** Keep the part of a convex polygon where (p - through) . normal >= 0. */
export function clipHalfPlane(poly: Pt[], through: Pt, normal: Pt): Pt[] {
  const side = (p: Pt): number => (p.x - through.x) * normal.x + (p.y - through.y) * normal.y;
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) out.push(a);
    if (sa >= 0 !== sb >= 0) {
      const u = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
    }
  }
  return out;
}

/** Outward unit normal of edge i of a convex polygon (either winding). */
export function edgeNormal(poly: Pt[], i: number): Pt {
  const a = poly[i]!;
  const b = poly[(i + 1) % poly.length]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  let n = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
  const c = centroid(poly);
  const m = { x: (a.x + b.x) / 2 - c.x, y: (a.y + b.y) / 2 - c.y };
  if (n.x * m.x + n.y * m.y < 0) n = { x: -n.x, y: -n.y };
  return n;
}

/** Part of `subject` inside the convex polygon `clip`. */
export function clipConvex(subject: Pt[], clip: Pt[]): Pt[] {
  let out = subject;
  for (let i = 0; i < clip.length && out.length >= 3; i++) {
    const n = edgeNormal(clip, i);
    out = clipHalfPlane(out, clip[i]!, { x: -n.x, y: -n.y });
  }
  return out.length >= 3 ? out : [];
}

/** A convex polygon grown (d > 0) or shrunk (d < 0) by d, with mitred corners. */
export function offsetConvex(poly: Pt[], d: number): Pt[] {
  return poly.map((p, i) => {
    const n1 = edgeNormal(poly, (i + poly.length - 1) % poly.length);
    const n2 = edgeNormal(poly, i);
    const k = d / Math.max(0.3, 1 + n1.x * n2.x + n1.y * n2.y);
    return { x: p.x + (n1.x + n2.x) * k, y: p.y + (n1.y + n2.y) * k };
  });
}

/** Support extent of a polygon along a unit direction (max of p . u). */
export function extentAlong(poly: Pt[], u: Pt): number {
  let m = -Infinity;
  for (const p of poly) m = Math.max(m, p.x * u.x + p.y * u.y);
  return m;
}
