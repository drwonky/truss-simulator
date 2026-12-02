/**
 * Chord geometry helpers for placing loads by horizontal position (used by src/loads).
 */
import type { ElementId } from '@/model/types';
import type { AnalysisContext, ElementInfo } from './types';

export type ChordSide = 'top' | 'bottom';

/** An element of a chord with its horizontal extent. */
export interface ChordElement {
  info: ElementInfo;
  /** Horizontal range of the element, x0 <= x1, inches. */
  x0: number;
  x1: number;
  /** End coordinates (end i / end j). */
  xi: number;
  yi: number;
  xj: number;
  yj: number;
  /** Element length along its axis, inches. */
  length: number;
}

export interface ChordLocation {
  element: ElementInfo;
  /** Distance from end i along the element, inches (the `at` / `a` / `b` of element loads). */
  at: number;
  /** The (possibly clamped) x actually used, and the chord height there, inches. */
  x: number;
  y: number;
}

const X_TOL = 1e-9;
const cache = new WeakMap<AnalysisContext, Map<ElementId, ChordElement>>();

function allElements(ctx: AnalysisContext): Map<ElementId, ChordElement> {
  let map = cache.get(ctx);
  if (map) return map;
  const pos = new Map(ctx.analysis.nodes.map((n) => [n.id, n]));
  map = new Map();
  for (const info of Object.values(ctx.elements)) {
    if (info.role === 'web') continue;
    const a = pos.get(info.i)!;
    const b = pos.get(info.j)!;
    map.set(info.element, {
      info,
      x0: Math.min(a.x, b.x),
      x1: Math.max(a.x, b.x),
      xi: a.x,
      yi: a.y,
      xj: b.x,
      yj: b.y,
      length: Math.hypot(b.x - a.x, b.y - a.y),
    });
  }
  cache.set(ctx, map);
  return map;
}

/** Elements of the top or bottom chord (overhang tails included), sorted by x0 then x1. */
export function elementsOnChord(ctx: AnalysisContext, chord: ChordSide): ChordElement[] {
  const role = chord === 'top' ? 'topChord' : 'bottomChord';
  return [...allElements(ctx).values()]
    .filter((e) => e.info.role === role)
    .sort((p, q) => p.x0 - q.x0 || p.x1 - q.x1);
}

/** Distance from end i along `el` of the point at horizontal position x (clamped to the element). */
export function distanceAlong(el: ChordElement, x: number): number {
  const dx = el.xj - el.xi;
  if (Math.abs(dx) < X_TOL) return 0;
  const t = Math.min(1, Math.max(0, (x - el.xi) / dx));
  return t * el.length;
}

/**
 * Element of the chord at horizontal position x and the distance along it from end i. On the top
 * chord the upper-most element wins where several overlap (e.g. an overhang tail beyond the
 * heel never overlaps, but a raised chord above a lower one does); on the bottom chord, the
 * lower-most. Vertical elements are ignored. An x outside the chord's extent is clamped to it.
 */
export function locateOnChord(ctx: AnalysisContext, chord: ChordSide, x: number): ChordLocation {
  const cands = elementsOnChord(ctx, chord).filter((e) => e.x1 - e.x0 > X_TOL);
  if (cands.length === 0) throw new Error(`No sloped or horizontal ${chord} chord elements to locate x = ${x}`);
  const lo = Math.min(...cands.map((e) => e.x0));
  const hi = Math.max(...cands.map((e) => e.x1));
  const xc = Math.min(hi, Math.max(lo, x));
  const yAt = (e: ChordElement): number => e.yi + ((xc - e.xi) / (e.xj - e.xi)) * (e.yj - e.yi);
  let best: ChordElement | undefined;
  let bestY = 0;
  for (const e of cands) {
    if (xc < e.x0 - X_TOL || xc > e.x1 + X_TOL) continue;
    const y = yAt(e);
    if (!best || (chord === 'top' ? y > bestY + 1e-9 : y < bestY - 1e-9)) {
      best = e;
      bestY = y;
    }
  }
  // Gaps between elements (disconnected chord): fall back to the nearest element.
  if (!best) {
    best = cands.reduce((p, q) => {
      const dp = Math.min(Math.abs(xc - p.x0), Math.abs(xc - p.x1));
      const dq = Math.min(Math.abs(xc - q.x0), Math.abs(xc - q.x1));
      return dq < dp ? q : p;
    });
  }
  const at = distanceAlong(best, xc);
  const t = at / best.length;
  return { element: best.info, at, x: best.xi + t * (best.xj - best.xi), y: best.yi + t * (best.yj - best.yi) };
}
