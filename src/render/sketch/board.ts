/**
 * Lumber board geometry: offset a (possibly curved) centreline to both sides by half the depth.
 * Pure geometry, works in any coordinate system. "Left" is the side of the normal (-dy, dx).
 */
import type { Pt } from '@/viz/types';

export interface Board {
  /** Offset curve on the left of the direction of travel; same length as the centreline. */
  left: Pt[];
  /** Offset curve on the right; same length as the centreline. */
  right: Pt[];
  /** Closed outline: left curve forward, then right curve backward. */
  polygon: Pt[];
  /** Cap at the start: right -> left end points. */
  startCap: [Pt, Pt];
  /** Cap at the end: left -> right end points. */
  endCap: [Pt, Pt];
  depth: number;
}

/** Longest miter, as a multiple of half the depth, before the corner is clipped. */
const MITER_LIMIT = 2.2;

/**
 * Board outline around `centerline` (>= 2 points; consecutive duplicates are allowed and keep
 * their index so per-segment data still lines up). Interior vertices use mitered offsets so the
 * board keeps its width around bends. Returns null for a degenerate centreline.
 */
export function boardOutline(centerline: Pt[], depth: number): Board | null {
  const n = centerline.length;
  if (n < 2) return null;
  const h = depth / 2;

  // unit direction of every segment; zero-length segments reuse a neighbour's direction
  const dirs: Array<Pt | null> = [];
  for (let i = 0; i < n - 1; i++) {
    const a = centerline[i]!;
    const b = centerline[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    dirs.push(len < 1e-9 ? null : { x: (b.x - a.x) / len, y: (b.y - a.y) / len });
  }
  let last: Pt | null = null;
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i]) last = dirs[i]!;
    else dirs[i] = last;
  }
  last = null;
  for (let i = dirs.length - 1; i >= 0; i--) {
    if (dirs[i]) last = dirs[i]!;
    else dirs[i] = last;
  }
  if (!dirs[0]) return null;
  const normals = dirs.map((d) => ({ x: -d!.y, y: d!.x }));

  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < n; i++) {
    let ox: number;
    let oy: number;
    if (i === 0) {
      ox = normals[0]!.x;
      oy = normals[0]!.y;
    } else if (i === n - 1) {
      ox = normals[n - 2]!.x;
      oy = normals[n - 2]!.y;
    } else {
      const a = normals[i - 1]!;
      const b = normals[i]!;
      const mx = a.x + b.x;
      const my = a.y + b.y;
      const denom = 1 + a.x * b.x + a.y * b.y;
      if (denom < 1e-6) {
        ox = b.x;
        oy = b.y;
      } else {
        ox = mx / denom;
        oy = my / denom;
        const l = Math.hypot(ox, oy);
        if (l > MITER_LIMIT) {
          ox *= MITER_LIMIT / l;
          oy *= MITER_LIMIT / l;
        }
      }
    }
    const c = centerline[i]!;
    left.push({ x: c.x + ox * h, y: c.y + oy * h });
    right.push({ x: c.x - ox * h, y: c.y - oy * h });
  }

  return {
    left,
    right,
    polygon: [...left, ...right.slice().reverse()],
    startCap: [right[0]!, left[0]!],
    endCap: [left[n - 1]!, right[n - 1]!],
    depth,
  };
}

/** Expand a board to a larger depth around the same centreline (used for marker highlights). */
export function padBoard(centerline: Pt[], depth: number, pad: number): Board | null {
  return boardOutline(centerline, depth + 2 * pad);
}
