/**
 * Geometry behind the shop drawing: every cut piece laid flat in its own frame (u along the board
 * from the left long point, v across, up), its end cut faces with lengths and angles, the panel
 * layout marks on it, which pieces are identical (or mirror images), plus the truss-level tables
 * (panel point coordinates, member angles, included angles at the joints).
 *
 * Pure. Nothing here recomputes a cut: lengths, depths, saw angles and long faces come from the
 * CutPiece records of buildCutPieces (cuts.ts); this module only measures what the cut list does
 * not carry (where the end faces lie, how long each face is, where the webs land).
 */
import type { TrussMember, TrussModel, TrussNode } from '@/model/types';
import type { Pt } from '@/viz/types';
import type { CutFace, CutPiece } from './cuts';

const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const RAD = 180 / Math.PI;

/** One cut face on the end of a piece. */
export interface CutFaceInfo {
  /** Saw angle from square, degrees, as in the cut list. */
  sawAngle: number;
  /** What the face is cut against ('face of C2-3', 'miter with W4-10', 'plumb'), from the cut list. */
  against: string;
  /** Length of the face on the piece (across the board), in. */
  length: number;
  /** End points of the face in the piece's frame, upper point first. */
  a: Pt;
  b: Pt;
  /** Interior angle of the board at a and at b, degrees (the angle you measure on the piece). */
  angleA: number;
  angleB: number;
  /** Does the end point lie on a long edge of the board (a corner) or inside the end (the point of a double cut)? */
  aCorner: boolean;
  bCorner: boolean;
}

export interface MarkWeb {
  name: string;
  pieceId: string;
  /** Where the member's cut face lands on this piece's edge, from the left long point (null: it does not touch an edge). */
  footLo: number | null;
  footHi: number | null;
}

/** A panel point on a piece: where the working point sits from the left long point and what lands there. */
export interface PieceMark {
  nodeId: string;
  point: number | string;
  /** Working point, from the left long point along the board, in. */
  u: number;
  bearing: boolean;
  /** Members of other pieces that meet at this point. */
  others: MarkWeb[];
}

export interface LocalPiece {
  piece: CutPiece;
  /** The trimmed outline in the piece's frame: x along the board from the left long point, y up from the centerline. */
  outline: Pt[];
  /** Extent along the board (the unrounded long point). */
  length: number;
  /** Short points, from the left long point. */
  shortLeft: number;
  shortRight: number;
  /** Working points of the two ends. */
  workStart: number;
  workEnd: number;
  /** Angle of the board to horizontal, 0 to 90 degrees. */
  slopeDeg: number;
  left: CutFaceInfo[];
  right: CutFaceInfo[];
  marks: PieceMark[];
  frame: Frame;
}

export interface Frame {
  origin: Pt;
  axis: Pt;
  left: Pt;
  minU: number;
}

/** The frame buildCutPieces reads a piece in: axis along the first member, left to right (a vertical piece bottom to top). */
export function pieceFrame(truss: TrussModel, piece: CutPiece): Frame {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const members = piece.memberIds.map((id) => truss.members.find((m) => m.id === id)!);
  const first = members[0]!;
  const a0 = node.get(first.start)!;
  const b0 = node.get(first.end)!;
  const len = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1;
  let axis = { x: (b0.x - a0.x) / len, y: (b0.y - a0.y) / len };
  if (axis.x < -1e-9 || (Math.abs(axis.x) <= 1e-9 && axis.y < 0)) axis = { x: -axis.x, y: -axis.y };
  const ids = [...new Set(members.flatMap((m) => [m.start, m.end]))];
  const proj = (id: string): number => dot(sub(node.get(id)!, a0), axis);
  ids.sort((p, q) => proj(p) - proj(q));
  const origin = node.get(ids[0]!)!;
  const left = { x: -axis.y, y: axis.x };
  const us = piece.outline.map((p) => dot(sub(p, origin), axis));
  return { origin: { x: origin.x, y: origin.y }, axis, left, minU: Math.min(...us) };
}

const toLocal = (f: Frame, p: Pt): Pt => ({ x: dot(sub(p, f.origin), f.axis) - f.minU, y: dot(sub(p, f.origin), f.left) });

/** Extent of a convex polygon along x at height y (null when the line misses it). */
function extentAt(poly: Pt[], y: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if ((a.y - y) * (b.y - y) > 0) continue;
    if (Math.abs(a.y - b.y) < 1e-12) {
      lo = Math.min(lo, a.x, b.x);
      hi = Math.max(hi, a.x, b.x);
    } else {
      const t = (y - a.y) / (b.y - a.y);
      const x = a.x + (b.x - a.x) * t;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Interior angle at vertex k of a convex polygon, degrees. */
function interiorAngle(poly: Pt[], k: number): number {
  const p = poly[k]!;
  const a = sub(poly[(k + poly.length - 1) % poly.length]!, p);
  const b = sub(poly[(k + 1) % poly.length]!, p);
  const c = dot(a, b) / ((Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) || 1);
  return Math.acos(Math.max(-1, Math.min(1, c))) * RAD;
}

function cutFaces(poly: Pt[], depth: number, length: number, angles: number[], against: string[], side: 'left' | 'right'): CutFaceInfo[] {
  const h = depth / 2;
  const onEdge = (p: Pt): boolean => Math.abs(Math.abs(p.y) - h) < 1e-6;
  const faces: CutFaceInfo[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    // A long edge runs along the board on the top or bottom line.
    if (onEdge(p) && onEdge(q) && Math.abs(p.y - q.y) < 1e-6) continue;
    const mid = (p.x + q.x) / 2;
    if ((mid < length / 2) !== (side === 'left')) continue;
    const upper = p.y >= q.y ? i : (i + 1) % poly.length;
    const lower = upper === i ? (i + 1) % poly.length : i;
    const a = poly[upper]!;
    const b = poly[lower]!;
    const len = Math.hypot(a.x - b.x, a.y - b.y);
    if (len < 1e-4) continue;
    faces.push({
      sawAngle: Math.atan2(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * RAD,
      against: '',
      length: len,
      a,
      b,
      angleA: interiorAngle(poly, upper),
      angleB: interiorAngle(poly, lower),
      aCorner: onEdge(a),
      bCorner: onEdge(b),
    });
  }
  // Take the saw angle and what it is cut against from the cut list: pair each listed angle with the face closest to it.
  const free = [...faces];
  angles.forEach((ang, i) => {
    let best = -1;
    let bestD = Infinity;
    free.forEach((f, j) => {
      const d = Math.abs(f.sawAngle - ang);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    });
    if (best < 0) return;
    const f = free.splice(best, 1)[0]!;
    f.sawAngle = ang;
    f.against = against[i] ?? '';
  });
  return faces.sort((p, q) => q.a.y - p.a.y);
}

/** Every piece in its own frame. `pieceOf` maps member ids to pieces (for the layout marks). */
export function localPieces(truss: TrussModel, pieces: readonly CutPiece[]): LocalPiece[] {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const pieceOfMember = new Map<string, CutPiece>();
  for (const p of pieces) for (const id of p.memberIds) pieceOfMember.set(id, p);
  const frames = new Map(pieces.map((p) => [p.id, pieceFrame(truss, p)]));
  const bearings = new Set(truss.supports.map((s) => s.node));

  return pieces.map((piece): LocalPiece => {
    const f = frames.get(piece.id)!;
    const outline = piece.outline.map((p) => toLocal(f, p));
    const h = piece.depth / 2 - 1e-7;
    const length = Math.max(...outline.map((p) => p.x));
    const lo = extentAt(outline, h);
    const hi = extentAt(outline, -h);
    const shortLeft = Math.max(lo?.[0] ?? 0, hi?.[0] ?? 0);
    const shortRight = Math.min(lo?.[1] ?? length, hi?.[1] ?? length);
    const members = piece.memberIds.map((id) => truss.members.find((m) => m.id === id)!);
    const nodeIds = [...new Set(members.flatMap((m) => [m.start, m.end]))];
    const us = nodeIds.map((id) => ({ id, u: toLocal(f, node.get(id)!).x })).sort((p, q) => p.u - q.u);
    const marks: PieceMark[] = us.map(({ id, u }): PieceMark => {
      const n = node.get(id) as TrussNode;
      const seen = new Set<string>();
      const others: MarkWeb[] = [];
      for (const m of truss.members) {
        if ((m.start !== id && m.end !== id) || piece.memberIds.includes(m.id)) continue;
        const op = pieceOfMember.get(m.id);
        if (!op || seen.has(op.id)) continue;
        seen.add(op.id);
        // Where that piece's outline touches this piece's edges.
        const ofr = op.outline.map((p) => toLocal(f, p));
        const ons = ofr.filter((p) => Math.abs(Math.abs(p.y) - piece.depth / 2) < 0.02 && p.x > -1e-6 && p.x < length + 1e-6);
        // Only the edge nearest to the working point (the face the member lands on).
        const side = ons.filter((p) => Math.abs(p.x - u) < piece.depth * 6 + 1);
        const foot = side.length >= 2 ? side.map((p) => p.x) : null;
        others.push({ name: m.name ?? m.id, pieceId: op.id, footLo: foot ? Math.min(...foot) : null, footHi: foot ? Math.max(...foot) : null });
      }
      return { nodeId: id, point: n.point ?? n.id, u, bearing: bearings.has(id), others };
    });
    const s = us[0]!.u;
    const e = us[us.length - 1]!.u;
    return {
      piece,
      outline,
      length,
      shortLeft,
      shortRight,
      workStart: s,
      workEnd: e,
      slopeDeg: Math.atan2(Math.abs(f.axis.y), Math.abs(f.axis.x)) * RAD,
      left: cutFaces(outline, piece.depth, length, piece.start.angles, piece.start.against, 'left'),
      right: cutFaces(outline, piece.depth, length, piece.end.angles, piece.end.against, 'right'),
      marks,
      frame: f,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Identical and mirror-image pieces                                    */
/* ------------------------------------------------------------------ */

export type PieceRelation = 'same' | 'turned' | 'mirror' | 'flipped';

export interface PieceGroup {
  rep: LocalPiece;
  /** Every piece of the group, the representative first. `relation` is how it relates to the representative. */
  members: { local: LocalPiece; relation: PieceRelation }[];
}

const TOL = 0.03;

type Transform = (p: Pt, length: number) => Pt;
const TRANSFORMS: [PieceRelation, Transform][] = [
  ['same', (p) => p],
  ['turned', (p, l) => ({ x: l - p.x, y: -p.y })],
  ['mirror', (p, l) => ({ x: l - p.x, y: p.y })],
  ['flipped', (p) => ({ x: p.x, y: -p.y })],
];

function sameShape(a: LocalPiece, b: LocalPiece, tf: Transform): boolean {
  if (Math.abs(a.length - b.length) > TOL || a.outline.length !== b.outline.length) return false;
  const pts = a.outline.map((p) => tf(p, a.length));
  const free = [...b.outline];
  for (const p of pts) {
    const j = free.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < TOL);
    if (j < 0) return false;
    free.splice(j, 1);
  }
  const ma = a.marks.map((m) => tf({ x: m.u, y: 0 }, a.length).x).sort((p, q) => p - q);
  const mb = b.marks.map((m) => m.u).sort((p, q) => p - q);
  return ma.length === mb.length && ma.every((u, i) => Math.abs(u - mb[i]!) < 0.07);
}

/** Combine identical pieces and mirror images (same material and role, same trimmed outline and layout marks). */
export function groupPieces(locals: readonly LocalPiece[], compatible: (rep: LocalPiece, other: LocalPiece, relation: PieceRelation) => boolean = () => true): PieceGroup[] {
  const groups: PieceGroup[] = [];
  for (const lp of locals) {
    let placed = false;
    for (const g of groups) {
      const a = g.rep.piece;
      const b = lp.piece;
      if (a.role !== b.role || a.section !== b.section || a.lumber !== b.lumber || Math.abs(a.depth - b.depth) > 1e-6) continue;
      const hit = TRANSFORMS.find(([, tf]) => sameShape(g.rep, lp, tf));
      if (hit && compatible(g.rep, lp, hit[0])) {
        g.members.push({ local: lp, relation: hit[0] });
        placed = true;
        break;
      }
    }
    if (!placed) groups.push({ rep: lp, members: [{ local: lp, relation: 'same' }] });
  }
  const order = { topChord: 0, bottomChord: 1, web: 2 } as const;
  return groups.sort((p, q) => order[p.rep.piece.role] - order[q.rep.piece.role]);
}

/* ------------------------------------------------------------------ */
/* Truss-level tables                                                   */
/* ------------------------------------------------------------------ */

export interface PanelPointRow {
  point: number | string;
  nodeId: string;
  /** Horizontal distance from the left outside wall face, in. */
  x: number;
  /** Height above the bearing level (the bottom of the bottom chord at the heel), in. */
  y: number;
  role: string;
}

/** Outside face of the left wall: half a bearing width outside the left support (the origin of the panel point table). */
export function leftWallFace(truss: TrussModel): number {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const sup = truss.supports.map((s) => ({ x: node.get(s.node)?.x, bw: s.bearingWidth })).filter((s): s is { x: number; bw: number } => s.x !== undefined).sort((a, b) => a.x - b.x);
  if (sup.length >= 2) return sup[0]!.x - sup[0]!.bw / 2;
  return Math.min(...truss.nodes.map((n) => n.x));
}

export function panelPoints(truss: TrussModel): PanelPointRow[] {
  const face = leftWallFace(truss);
  const peakY = Math.max(...truss.nodes.map((n) => n.y));
  const top = new Set(truss.members.filter((m) => m.role === 'topChord').flatMap((m) => [m.start, m.end]));
  const bottom = new Set(truss.members.filter((m) => m.role === 'bottomChord').flatMap((m) => [m.start, m.end]));
  const heels = new Set(truss.joints.filter((j) => j.isHeel).map((j) => j.node));
  const bearings = new Set(truss.supports.map((s) => s.node));
  const rows = truss.nodes.map((n): PanelPointRow => {
    const tags: string[] = [];
    if (heels.has(n.id)) tags.push('heel');
    if (bearings.has(n.id)) tags.push('bearing');
    if (Math.abs(n.y - peakY) < 1e-6 && top.has(n.id)) tags.push('peak');
    if (tags.length === 0) {
      const ends = truss.members.filter((m) => m.start === n.id || m.end === n.id);
      if (ends.length === 1 && ends[0]!.role === 'topChord') tags.push('tail tip');
      else if (top.has(n.id) && !bottom.has(n.id)) tags.push('top chord');
      else if (bottom.has(n.id) && !top.has(n.id)) tags.push('bottom chord');
      else tags.push('joint');
    }
    return { point: n.point ?? n.id, nodeId: n.id, x: n.x - face, y: n.y, role: tags.join(', ') };
  });
  return rows.sort((a, b) => (typeof a.point === 'number' && typeof b.point === 'number' ? a.point - b.point : String(a.point).localeCompare(String(b.point))));
}

export interface MemberAngleRow {
  name: string;
  role: TrussMember['role'];
  /** Angle to horizontal, 0 to 90 degrees. */
  degrees: number;
  /** Rise over 12 of run, in (null for a vertical member). */
  riseOver12: number | null;
  /** Centerline length, in. */
  length: number;
}

export function memberAngles(truss: TrussModel): MemberAngleRow[] {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  return truss.members.map((m): MemberAngleRow => {
    const a = node.get(m.start)!;
    const b = node.get(m.end)!;
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    return { name: m.name ?? m.id, role: m.role, degrees: Math.atan2(dy, dx) * RAD, riseOver12: dx < 1e-6 ? null : (dy / dx) * 12, length: Math.hypot(dx, dy) };
  });
}

export interface JointAngleRow {
  point: number | string;
  nodeId: string;
  /** The two members the angle is between (names), the first met going counterclockwise. */
  between: [string, string];
  /** Included angle between their centerlines, degrees. */
  degrees: number;
  role: string;
}

function segmentsMeet(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) <= 0 && o(c, d, a) * o(c, d, b) <= 0;
}

/** Included angles between neighbouring members at every panel point (straight-through pairs and the outside reflex angle are left out). */
export function jointAngles(truss: TrussModel): JointAngleRow[] {
  const node = new Map(truss.nodes.map((n) => [n.id, n]));
  const roles = new Map(panelPoints(truss).map((r) => [r.nodeId, r.role]));
  const rows: JointAngleRow[] = [];
  for (const n of truss.nodes) {
    const here = truss.members
      .filter((m) => m.start === n.id || m.end === n.id)
      .map((m) => {
        const o = node.get(m.start === n.id ? m.end : m.start)!;
        return { name: m.name ?? m.id, dir: Math.atan2(o.y - n.y, o.x - n.x) * RAD };
      })
      .sort((a, b) => a.dir - b.dir);
    if (here.length < 2) continue;
    const push = (a: { name: string }, b: { name: string }, gap: number): void => {
      if (gap >= 179.95 || gap < 0.05) return;
      rows.push({ point: n.point ?? n.id, nodeId: n.id, between: [a.name, b.name], degrees: gap, role: roles.get(n.id) ?? '' });
    };
    if (here.length === 2) {
      const g = here[1]!.dir - here[0]!.dir;
      push(here[0]!, here[1]!, Math.min(g, 360 - g));
      continue;
    }
    for (let i = 0; i < here.length; i++) {
      const a = here[i]!;
      const b = here[(i + 1) % here.length]!;
      let gap = b.dir - a.dir;
      if (gap <= 0) gap += 360;
      // The angle outside the truss (a ray along its bisector leaves it without meeting a member) is not a joint angle.
      const bis = ((a.dir + gap / 2) / RAD);
      const far = { x: n.x + Math.cos(bis) * 1e6, y: n.y + Math.sin(bis) * 1e6 };
      const inside = truss.members.some((m) => m.start !== n.id && m.end !== n.id && segmentsMeet(n, far, node.get(m.start)!, node.get(m.end)!));
      if (inside) push(a, b, gap);
    }
  }
  return rows.sort((a, b) => (typeof a.point === 'number' && typeof b.point === 'number' ? a.point - b.point : 0));
}

/** Words for the edge that holds the long point. */
export const FACE_WORD: Record<CutFace, string> = { upper: 'upper edge', lower: 'lower edge', left: 'left edge', right: 'right edge' };
