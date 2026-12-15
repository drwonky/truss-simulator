/**
 * Real board outlines and saw settings for the cut list. Pure geometry; no DOM, no PDF.
 *
 * Each lumber piece (a continuous chord run that is one board, or one web) is the rectangle of the
 * member's actual depth along its axis (working point to working point, centerline), trimmed at each
 * end by the cut lines of what it butts against:
 *
 *  - Through chord or web (a collinear partner of the same role at the panel point) wins: members that
 *    meet it are cut along its near face. The through member itself is not cut there.
 *  - Web at a chord: cut along the near face of every chord at the point (at a peak or a pitch break
 *    that is both chords' faces). Webs whose trimmed ends would overlap are also mitered against each
 *    other along the bisector through the working point (a double cut).
 *  - Two chords of one role meeting at an angle: plumb (vertical) cut on the line through the point at
 *    the peak (the highest point), a bisector miter at a pitch break or knee.
 *  - Top chord ending on a bottom chord (heel without an overhang): the top chord is cut to sit on the
 *    bottom chord (seat cut along the bottom chord's top edge); the bottom chord runs out and is cut
 *    plumb, flush with the outer corner of the top chord (at least to the working point).
 *  - Top chord running through the heel to a tail: the bottom chord butts it, cut along its lower face.
 *  - Chord ends with nothing else chord-like (tail tips, end of a bottom chord): plumb cut.
 *
 * Lengths are measured along the board axis between the extreme points of the outline ("long point")
 * and between the innermost corners of the two end cuts ("short point").
 */
import type { TrussMember, TrussModel, TrussNode } from '@/model/types';
import type { Pt } from '@/viz/types';
import type { WoodSplice } from './types';

export const STANDARD_STOCK_FT = [8, 10, 12, 14, 16, 18, 20] as const;
/** Stock lengths of HSS tube the user can choose, ft (20 and 24 ft are the usual mill lengths). */
export const STEEL_STOCK_FT = [20, 24] as const;

export type CutFace = 'upper' | 'lower' | 'left' | 'right';

export interface CutEnd {
  /** Saw miter angles from square, degrees (0 = square cut). One angle per cut line at that end; two for a double cut. */
  angles: number[];
  /** Which edge of the board (as drawn, left to right) holds the long point of this end; null for a square cut. */
  longFace: CutFace | null;
  /** What the end is cut against, for the notes: 'plumb', 'face of C1-2', 'bisector with W2-4' ... */
  against: string[];
}

export interface CutPiece {
  id: string;
  role: TrussMember['role'];
  section: string;
  lumber: string;
  memberIds: string[];
  memberNames: string[];
  /** Panel point numbers at the left (lower) and right (upper) end. */
  startPoint: number | string;
  endPoint: number | string;
  /** Actual depth of the board in the plane of the truss, in. */
  depth: number;
  /** Working point to working point, in. */
  centerline: number;
  /** Board length to cut from, in, rounded up to 1/16 in. */
  longPoint: number;
  /** Unrounded long point length. */
  longPointExact: number;
  /** Short point to short point, in, to the nearest 1/16 in. */
  shortPoint: number;
  start: CutEnd;
  end: CutEnd;
  /** Lumber: smallest standard stock length that holds the long point, ft; null when it is over 20 ft. Steel: stock length of its bar, ft; null for an over-length piece. */
  stockFt: number | null;
  /** Outline in model coordinates (inches, y up). */
  outline: Pt[];
  /** Wood chord piece longer than the largest stock board: cut in two segments joined with plates or scabs. */
  woodSplice?: WoodSplice;
  /** Steel tube: weight per foot and weight of the piece (long point length), lb. Absent for lumber. */
  steel?: { weightPlf: number; weightLb: number; /** Bar of the cutting plan this piece comes from (unspliced pieces). */
    bar?: number;
    /** A piece longer than the stock bar, cut in two segments and joined with a weld splice. */
    splice?: { at: number; segments: { id: string; length: number; bar: number }[]; point: { x: number; y: number }; dir: { x: number; y: number } };
  };
}

export function stockLengthFt(longPointIn: number): number | null {
  for (const ft of STANDARD_STOCK_FT) if (longPointIn <= ft * 12 + 1e-9) return ft;
  return null;
}

/** Round up to the next 1/16 in (a tiny tolerance so 96.00000001 stays 96). */
export function ceil16(v: number): number {
  return Math.ceil(v * 16 - 1e-6) / 16;
}
const round16 = (v: number): number => Math.round(v * 16) / 16;

/* ------------------------------------------------------------------ */
/* Small geometry                                                      */
/* ------------------------------------------------------------------ */

interface V {
  x: number;
  y: number;
}
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: V, b: V): number => a.x * b.x + a.y * b.y;
const norm = (a: V): V => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};

/** Keep the points p with n . (p - p0) >= 0. */
interface Plane {
  p0: V;
  n: V;
  /** Which end of the piece's own list of notes this plane belongs to. */
  label: string;
}

function clip(poly: V[], pl: Plane): V[] {
  const out: V[] = [];
  const m = poly.length;
  for (let i = 0; i < m; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % m]!;
    const da = dot(pl.n, sub(a, pl.p0));
    const db = dot(pl.n, sub(b, pl.p0));
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  // Drop repeated points.
  return out.filter((p, i) => {
    const q = out[(i + 1) % out.length]!;
    return Math.hypot(p.x - q.x, p.y - q.y) > 1e-9;
  });
}

function area(poly: V[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Overlap of two convex polygons, as the polygon (Sutherland-Hodgman against each edge of b). */
function intersect(a: V[], b: V[]): V[] {
  let out = a;
  const orient = (() => {
    let s = 0;
    for (let i = 0; i < b.length; i++) {
      const p = b[i]!;
      const q = b[(i + 1) % b.length]!;
      s += p.x * q.y - q.x * p.y;
    }
    return s >= 0 ? 1 : -1;
  })();
  for (let i = 0; i < b.length && out.length > 0; i++) {
    const p = b[i]!;
    const q = b[(i + 1) % b.length]!;
    const e = sub(q, p);
    const n = { x: -e.y * orient, y: e.x * orient };
    out = clip(out, { p0: p, n, label: '' });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Cut planes at a panel point                                         */
/* ------------------------------------------------------------------ */

interface Ctx {
  node: Map<string, TrussNode>;
  at: Map<string, TrussMember[]>;
  depthOf: (id: string) => number;
  name: (m: TrussMember) => string;
  maxY: number;
}

/** How far (in member depths) the rectangle is extended past each working point before it is cut. */
const EXTEND = 40;

const other = (m: TrussMember, n: string): string => (m.start === n ? m.end : m.start);

function dirFrom(c: Ctx, m: TrussMember, n: string): V {
  return norm(sub(c.node.get(other(m, n))!, c.node.get(n)!));
}

/** The members that run on through the point: a collinear pair of one role, chords before webs. */
function throughPair(c: Ctx, n: string): [TrussMember, TrussMember] | null {
  const here = c.at.get(n) ?? [];
  const find = (webs: boolean): [TrussMember, TrussMember] | null => {
    for (let i = 0; i < here.length; i++) {
      for (let j = i + 1; j < here.length; j++) {
        const a = here[i]!;
        const b = here[j]!;
        if ((a.role === 'web') !== webs || a.role !== b.role) continue;
        if (dot(dirFrom(c, a, n), dirFrom(c, b, n)) < -0.9995) return [a, b];
      }
    }
    return null;
  };
  return find(false) ?? find(true);
}

/** The cut along the near face of `a` (the side the member `m` lies on), for m ending at node n. */
function facePlane(c: Ctx, n: string, a: TrussMember, m: TrussMember, label?: string): Plane | null {
  const N = c.node.get(n)!;
  const da = dirFrom(c, a, n);
  const nrm = { x: -da.y, y: da.x };
  const side = dot(nrm, dirFrom(c, m, n));
  if (Math.abs(side) < 1e-6) return null;
  const s = side > 0 ? 1 : -1;
  const h = c.depthOf(a.id) / 2;
  return { p0: { x: N.x + s * nrm.x * h, y: N.y + s * nrm.y * h }, n: { x: s * nrm.x, y: s * nrm.y }, label: label ?? `face of ${c.name(a)}` };
}

function bisectorPlane(c: Ctx, n: string, m: TrussMember, o: TrussMember): Plane | null {
  const ua = dirFrom(c, m, n);
  const ub = dirFrom(c, o, n);
  const d = sub(ua, ub);
  if (Math.hypot(d.x, d.y) < 1e-6) return null;
  return { p0: c.node.get(n)!, n: norm(d), label: `miter with ${c.name(o)}` };
}

/** Plumb (vertical) cut through x, keeping the side toward `inward`; square to the member if it is itself vertical. */
function plumbPlane(c: Ctx, n: string, m: TrussMember, x: number | null = null): Plane {
  const N = c.node.get(n)!;
  const d = dirFrom(c, m, n);
  if (Math.abs(d.x) < 1e-9) return { p0: N, n: d, label: 'square' };
  return { p0: { x: x ?? N.x, y: N.y }, n: { x: d.x > 0 ? 1 : -1, y: 0 }, label: 'plumb' };
}

/**
 * The member's rectangle along its axis (model coordinates), reaching well past both working points so
 * that the cut lines, not the rectangle's square ends, decide where the board stops.
 */
function rect(c: Ctx, a: string, b: string, depth: number): V[] {
  const d = norm(sub(c.node.get(b)!, c.node.get(a)!));
  const ext = depth * EXTEND;
  const A = { x: c.node.get(a)!.x - d.x * ext, y: c.node.get(a)!.y - d.y * ext };
  const B = { x: c.node.get(b)!.x + d.x * ext, y: c.node.get(b)!.y + d.y * ext };
  const nv = { x: -d.y * depth / 2, y: d.x * depth / 2 };
  return [
    { x: A.x + nv.x, y: A.y + nv.y },
    { x: B.x + nv.x, y: B.y + nv.y },
    { x: B.x - nv.x, y: B.y - nv.y },
    { x: A.x - nv.x, y: A.y - nv.y },
  ];
}

/** Planes that trim member m at node n, without the web-against-web miters. */
function basePlanes(c: Ctx, m: TrussMember, n: string): Plane[] {
  const here = c.at.get(n) ?? [];
  const others = here.filter((o) => o.id !== m.id);
  const rawPair = throughPair(c, n);
  // A through pair of webs does not carry a chord that ends at the point.
  const pair = rawPair && (rawPair[0].role !== 'web' || m.role === 'web') ? rawPair : null;
  const N = c.node.get(n)!;
  if (pair) {
    if (pair.some((p) => p.id === m.id)) return [{ p0: N, n: dirFrom(c, m, n), label: 'square' }];
    // Everything else butts the face of the member that runs through.
    const f = facePlane(c, n, pair[0], m);
    return f ? [f] : [{ p0: N, n: dirFrom(c, m, n), label: 'square' }];
  }
  const chords = others.filter((o) => o.role !== 'web');
  if (m.role !== 'web') {
    const same = chords.find((o) => o.role === m.role);
    if (same) {
      if (N.y >= c.maxY - 1e-6) return [plumbPlane(c, n, m)];
      const b = bisectorPlane(c, n, m, same);
      return b ? [b] : [plumbPlane(c, n, m)];
    }
    const diff = chords.find((o) => o.role !== m.role);
    if (diff) {
      if (m.role === 'topChord') {
        const f = facePlane(c, n, diff, m, `seat on ${c.name(diff)}`);
        return f ? [f] : [plumbPlane(c, n, m)];
      }
      // Bottom chord under a top chord that ends here: plumb cut flush with the top chord's outer corner.
      const seat = facePlane(c, n, m, diff);
      let poly = rect(c, n, other(diff, n), c.depthOf(diff.id));
      if (seat) poly = clip(poly, seat);
      const dm = dirFrom(c, m, n);
      const outward = dm.x > 0 ? -1 : 1;
      let x = N.x;
      for (const p of poly) x = outward < 0 ? Math.min(x, p.x) : Math.max(x, p.x);
      const pl = plumbPlane(c, n, m, x);
      return [{ ...pl, label: 'plumb, flush with top chord' }];
    }
    return [plumbPlane(c, n, m)];
  }
  // A web.
  const planes: Plane[] = [];
  for (const ch of chords) {
    const f = facePlane(c, n, ch, m);
    if (f) planes.push(f);
  }
  if (planes.length === 0) {
    const d = dirFrom(c, m, n);
    planes.push({ p0: N, n: d, label: 'square' });
  }
  return planes;
}

/** Full trimming of member m at n: base planes plus miters against webs it would overlap. */
function planesAt(c: Ctx, m: TrussMember, n: string): Plane[] {
  const planes = basePlanes(c, m, n);
  if (m.role !== 'web') return planes;
  const pair = throughPair(c, n);
  const webs = (c.at.get(n) ?? []).filter((o) => o.role === 'web' && o.id !== m.id && !(pair && pair.some((p) => p.id === o.id)));
  if (pair && pair.some((p) => p.id === m.id)) return planes;
  const trimmed = (w: TrussMember): V[] => {
    let poly = rect(c, n, other(w, n), c.depthOf(w.id));
    for (const p of basePlanes(c, w, n)) poly = clip(poly, p);
    return poly;
  };
  const mine = trimmed(m);
  for (const w of webs) {
    const theirs = trimmed(w);
    const ov = intersect(mine, theirs);
    if (ov.length < 3 || area(ov) < 1e-3) continue;
    const b = bisectorPlane(c, n, m, w);
    if (b) planes.push(b);
  }
  return planes;
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function faceName(v: V): CutFace {
  if (Math.abs(v.y) > 0.5) return v.y > 0 ? 'upper' : 'lower';
  return v.x < 0 ? 'left' : 'right';
}

/** Extent of a convex polygon along u at cross position v (null when the line misses it). */
function extentAt(poly: Pt[], v: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  const m = poly.length;
  for (let i = 0; i < m; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % m]!;
    if ((a.y - v) * (b.y - v) > 0) continue;
    if (Math.abs(a.y - b.y) < 1e-12) {
      lo = Math.min(lo, a.x, b.x);
      hi = Math.max(hi, a.x, b.x);
    } else {
      const t = (v - a.y) / (b.y - a.y);
      const u = a.x + (b.x - a.x) * t;
      lo = Math.min(lo, u);
      hi = Math.max(hi, u);
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

export interface PieceInput {
  truss: TrussModel;
  /** Actual depth of a member in the plane of the truss, in. */
  depthOf: (memberId: string) => number;
  /** Member groups that form one board each (continuous runs); every member must be in exactly one. */
  groups: TrussMember[][];
}

/** Which members run end to end as one board: collinear chords of one grade, and collinear webs where no chord is at the point. */
export function groupMembers(truss: TrussModel): TrussMember[][] {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const parent = new Map<string, string>(truss.members.map((m) => [m.id, m.id]));
  const find = (x: string): string => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x)!)), parent.get(x)!));
  const dir = (m: TrussMember, at: string): V => norm(sub(node.get(other(m, at))!, node.get(at)!));
  for (const n of truss.nodes) {
    const all = truss.members.filter((m) => m.start === n.id || m.end === n.id);
    const hasChord = all.some((m) => m.role !== 'web');
    const here = all.filter((m) => (hasChord ? m.role !== 'web' : true));
    for (let i = 0; i < here.length; i++) {
      for (let j = i + 1; j < here.length; j++) {
        const a = here[i]!;
        const b = here[j]!;
        if (a.role !== b.role || a.section !== b.section || a.lumber !== b.lumber) continue;
        if (dot(dir(a, n.id), dir(b, n.id)) < -0.9995) parent.set(find(a.id), find(b.id));
      }
    }
  }
  const groups = new Map<string, TrussMember[]>();
  for (const m of truss.members) groups.set(find(m.id), [...(groups.get(find(m.id)) ?? []), m]);
  return [...groups.values()];
}

export function buildCutPieces(input: PieceInput): CutPiece[] {
  const { truss, depthOf, groups } = input;
  const c: Ctx = {
    node: new Map(truss.nodes.map((n) => [n.id, n])),
    at: new Map(),
    depthOf,
    name: (m) => m.name ?? m.id,
    maxY: Math.max(...truss.nodes.map((n) => n.y)),
  };
  for (const m of truss.members) for (const n of [m.start, m.end]) c.at.set(n, [...(c.at.get(n) ?? []), m]);

  const pieces: CutPiece[] = [];
  groups.forEach((g, gi) => {
    const first = g[0]!;
    // End nodes of the run: the extreme projections on the first member's axis, read left to right.
    const ids = [...new Set(g.flatMap((m) => [m.start, m.end]))];
    const a0 = c.node.get(first.start)!;
    let axis = norm(sub(c.node.get(first.end)!, a0));
    if (axis.x < -1e-9 || (Math.abs(axis.x) <= 1e-9 && axis.y < 0)) axis = { x: -axis.x, y: -axis.y };
    const proj = (id: string): number => dot(sub(c.node.get(id)!, a0), axis);
    ids.sort((p, q) => proj(p) - proj(q));
    const sId = ids[0]!;
    const eId = ids[ids.length - 1]!;
    const S = c.node.get(sId)!;
    const E = c.node.get(eId)!;
    const depth = depthOf(first.id);
    const endM = (id: string): TrussMember => g.find((m) => m.start === id || m.end === id)!;
    const sPlanes = planesAt(c, endM(sId), sId);
    const ePlanes = planesAt(c, endM(eId), eId);

    let poly = rect(c, sId, eId, depth);
    for (const p of [...sPlanes, ...ePlanes]) poly = clip(poly, p);

    const left = { x: -axis.y, y: axis.x };
    const toUV = (p: V): Pt => ({ x: dot(sub(p, S), axis), y: dot(sub(p, S), left) });
    const uv = poly.map(toUV);
    const us = uv.map((p) => p.x);
    const minU = Math.min(...us);
    const maxU = Math.max(...us);
    const h = depth / 2 - 1e-7;
    const lo = extentAt(uv, h);
    const hi = extentAt(uv, -h);
    const shortLeft = Math.max(lo?.[0] ?? minU, hi?.[0] ?? minU);
    const shortRight = Math.min(lo?.[1] ?? maxU, hi?.[1] ?? maxU);
    const longExact = maxU - minU;

    const endInfo = (planes: Plane[], atStart: boolean): CutEnd => {
      const angles: number[] = [];
      const against: string[] = [];
      for (const pl of planes) {
        // Is there an edge of the trimmed outline on this line?
        const on = poly.filter((p) => Math.abs(dot(pl.n, sub(p, pl.p0))) < 1e-6);
        let edge = false;
        for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) if (Math.hypot(on[i]!.x - on[j]!.x, on[i]!.y - on[j]!.y) > 1e-4) edge = true;
        if (!edge) continue;
        const t = { x: -pl.n.y, y: pl.n.x };
        const ang = (Math.acos(Math.min(1, Math.abs(dot(t, left)))) * 180) / Math.PI;
        angles.push(Math.abs(ang) < 1e-6 ? 0 : ang);
        against.push(pl.label);
      }
      let longFace: CutFace | null = null;
      if (angles.some((a) => a > 1e-4)) {
        const ext = atStart ? uv.reduce((p, q) => (q.x < p.x ? q : p)) : uv.reduce((p, q) => (q.x > p.x ? q : p));
        longFace = faceName(ext.y >= 0 ? left : { x: -left.x, y: -left.y });
      }
      return { angles, longFace, against };
    };

    const centerline = g.reduce((s, m) => s + Math.hypot(c.node.get(m.end)!.x - c.node.get(m.start)!.x, c.node.get(m.end)!.y - c.node.get(m.start)!.y), 0);
    const longPoint = ceil16(longExact);
    const names = [...g].sort((p, q) => Math.min(proj(p.start), proj(p.end)) - Math.min(proj(q.start), proj(q.end))).map((m) => c.name(m));
    pieces.push({
      id: `P${gi + 1}`,
      role: first.role,
      section: first.section,
      lumber: first.lumber,
      memberIds: g.map((m) => m.id),
      memberNames: names,
      startPoint: S.point ?? S.id,
      endPoint: E.point ?? E.id,
      depth,
      centerline,
      longPoint,
      longPointExact: longExact,
      shortPoint: Math.max(0, Math.min(round16(shortRight - shortLeft), longPoint)),
      start: endInfo(sPlanes, true),
      end: endInfo(ePlanes, false),
      stockFt: stockLengthFt(longPoint),
      outline: poly.map((p) => ({ x: p.x, y: p.y })),
    });
  });
  return pieces;
}
