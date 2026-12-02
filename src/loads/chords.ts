/**
 * Internal helpers over AnalysisContext for locating chord elements and converting a horizontal
 * x coordinate into a distance along an element. Deliberately independent of src/analysis.
 */
import type { ElementId, NodeId } from '@/model/types';
import type { AnalysisContext } from '@/analysis/types';

export type ChordSide = 'top' | 'bottom';

export interface ChordElement {
  element: ElementId;
  i: NodeId;
  j: NodeId;
  /** x of end i / end j, inches. */
  xi: number;
  xj: number;
  /** Horizontal extent [lo, hi] of the element. */
  lo: number;
  hi: number;
  /** Element length, inches. */
  length: number;
}

/** Tolerance on x and on distances along an element, inches. */
export const EPS = 1e-6;

/** Chord elements of one side, sorted by left x. Near-vertical elements are ignored. */
export function chordElements(ctx: AnalysisContext, side: ChordSide): ChordElement[] {
  const role = side === 'top' ? 'topChord' : 'bottomChord';
  const nodes = new Map(ctx.analysis.nodes.map((n) => [n.id, n]));
  const out: ChordElement[] = [];
  for (const info of Object.values(ctx.elements)) {
    if (info.role !== role) continue;
    const ni = nodes.get(info.i);
    const nj = nodes.get(info.j);
    if (!ni || !nj) continue;
    if (Math.abs(nj.x - ni.x) < EPS) continue;
    out.push({
      element: info.element,
      i: info.i,
      j: info.j,
      xi: ni.x,
      xj: nj.x,
      lo: Math.min(ni.x, nj.x),
      hi: Math.max(ni.x, nj.x),
      length: Math.hypot(nj.x - ni.x, nj.y - ni.y),
    });
  }
  return out.sort((a, b) => a.lo - b.lo || a.hi - b.hi);
}

/** Distance from end i along the element to horizontal position x (not clamped). */
export function distanceAlong(el: ChordElement, x: number): number {
  return ((x - el.xi) / (el.xj - el.xi)) * el.length;
}

/**
 * Clip the horizontal range [x0, x1] to the element. Returns null when the overlap is empty
 * (or a single point). `a`/`b` are distances from end i with a < b; `full` is true when the whole
 * element is covered (so a/b can be omitted).
 */
export function clipToElement(
  el: ChordElement,
  x0: number,
  x1: number,
): { a: number; b: number; full: boolean } | null {
  const c0 = Math.max(Math.min(x0, x1), el.lo);
  const c1 = Math.min(Math.max(x0, x1), el.hi);
  if (c1 - c0 <= EPS) return null;
  const s0 = distanceAlong(el, c0);
  const s1 = distanceAlong(el, c1);
  return {
    a: Math.min(s0, s1),
    b: Math.max(s0, s1),
    full: c0 <= el.lo + EPS && c1 >= el.hi - EPS,
  };
}

/**
 * Element carrying horizontal position x and the distance from its end i. Positions outside the
 * chord are clamped to the nearest chord end. At a shared node the left element wins.
 */
export function locateOnElements(
  els: ChordElement[],
  x: number,
): { el: ChordElement; at: number } | null {
  if (els.length === 0) return null;
  const min = els[0]!.lo;
  const max = Math.max(...els.map((e) => e.hi));
  const xc = Math.min(Math.max(x, min), max);
  const el = els.find((e) => xc >= e.lo - EPS && xc <= e.hi + EPS) ?? els[els.length - 1]!;
  const at = Math.min(Math.max(distanceAlong(el, Math.min(Math.max(xc, el.lo), el.hi)), 0), el.length);
  return { el, at };
}
