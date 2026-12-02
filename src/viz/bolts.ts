/**
 * Bolted joint layout for the viz frame: where the through-bolts of each piece go and the outline of
 * the steel side plate that covers them. Pure geometry in model coordinates (inches, y up).
 */
import type { MemberId } from '@/model/types';
import type { Pt } from './types';

/** End distance from the joint centre to the first bolt of a piece, inches. */
export function boltEndDistance(diameter: number): number {
  return Math.max(4 * diameter, 2);
}

/** Spacing between the bolts of a row, inches. */
export function boltSpacing(diameter: number): number {
  return Math.max(4 * diameter, 1.5);
}

/** Plate margin around every bolt, in bolt diameters. */
export const PLATE_MARGIN_DIAMETERS = 2;

/** One member end at a joint: how to walk along its axis from the joint centre. */
export interface BoltMember {
  member: MemberId;
  /** Lumber depth, inches. */
  depth: number;
  /** Chord (top / bottom) or web: chords make the plate come to a point where they meet. */
  chord: boolean;
  /** Point on the member axis at distance s (inches) from the joint centre, along the member. */
  at: (s: number) => Pt;
}

export interface BoltRow {
  member: MemberId;
  depth: number;
  chord: boolean;
  /** Unit vector along the member, pointing away from the joint. */
  dir: Pt;
  /** Distances of the bolts from the joint centre, along the axis. */
  distances: number[];
  bolts: Pt[];
}

function unit(a: Pt, b: Pt): Pt {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return len < 1e-9 ? { x: 1, y: 0 } : { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
}

/**
 * Bolt rows for the pieces of a joint. Each piece fastens `perPiece` bolts in one row on the member
 * axis, the first at the end distance from the joint centre, then every `boltSpacing`. A piece made
 * of two members (a chord passing through the joint) shares its bolts between them, alternating
 * sides, so it still has `perPiece` bolts in all.
 */
export function layoutBoltRows(
  centre: Pt,
  pieces: BoltMember[][],
  diameter: number,
  perPiece: number,
): BoltRow[] {
  const e = boltEndDistance(diameter);
  const sp = boltSpacing(diameter);
  const rows: BoltRow[] = [];
  const n = Math.max(0, Math.floor(perPiece));
  for (const piece of pieces) {
    if (piece.length === 0 || n === 0) continue;
    const counts = piece.map((_, i) => Math.floor(n / piece.length) + (i < n % piece.length ? 1 : 0));
    piece.forEach((m, i) => {
      if (counts[i] === 0) return;
      const distances = Array.from({ length: counts[i]! }, (_, k) => e + k * sp);
      rows.push({
        member: m.member,
        depth: m.depth,
        chord: m.chord,
        dir: unit(centre, m.at(Math.max(e, 1))),
        distances,
        bolts: distances.map((s) => m.at(s)),
      });
    });
  }
  return rows;
}

/** Convex hull (monotone chain), counter-clockwise (y up). */
export function convexHull(points: Pt[]): Pt[] {
  const p = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Steel plate outline: the hull of a pad over every member end (the width of the lumber plus a
 * little, from the joint centre line to a margin past the last bolt) and of a margin around the
 * joint centre. Where two chords meet at an angle their outer edges cross; that point is included,
 * so a ridge plate comes to a point on the roof line.
 */
export function boltedPlate(centre: Pt, rows: BoltRow[], diameter: number): Pt[] {
  const margin = PLATE_MARGIN_DIAMETERS * diameter;
  const pts: Pt[] = [];
  const edges: { p: Pt; d: Pt }[] = [];
  let reach = margin;
  for (const r of rows) {
    const hw = Math.max(r.depth / 2 + 1, margin);
    const n = { x: -r.dir.y, y: r.dir.x };
    const last = r.distances[r.distances.length - 1] ?? 0;
    reach = Math.max(reach, last + margin, hw);
    for (const side of [-1, 1]) {
      const p0 = { x: centre.x + n.x * hw * side, y: centre.y + n.y * hw * side };
      pts.push(p0);
      for (const b of r.bolts) {
        pts.push(
          { x: b.x + n.x * hw * side + r.dir.x * margin, y: b.y + n.y * hw * side + r.dir.y * margin },
          { x: b.x + n.x * hw * side - r.dir.x * margin, y: b.y + n.y * hw * side - r.dir.y * margin },
        );
      }
      if (r.chord) edges.push({ p: p0, d: r.dir });
    }
  }
  for (let i = 0; i < edges.length; i++) {
    for (let k = i + 1; k < edges.length; k++) {
      const a = edges[i]!;
      const b = edges[k]!;
      const den = a.d.x * b.d.y - a.d.y * b.d.x;
      if (Math.abs(den) < 0.05) continue;
      const u = ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / den;
      const x = { x: a.p.x + a.d.x * u, y: a.p.y + a.d.y * u };
      if (Math.hypot(x.x - centre.x, x.y - centre.y) < reach) pts.push(x);
    }
  }
  // A margin around the joint centre itself (also the whole plate when there are no bolts).
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    pts.push({ x: centre.x + dx * margin, y: centre.y + dy * margin });
  }
  return convexHull(pts);
}
