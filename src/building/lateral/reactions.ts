/**
 * Base reactions on the foundation (contract BaseReactions) and the bracing members for the 3D view.
 *
 * Reactions are the forces the structure applies to the footing, unfactored per ASCE 7 load type, fz
 * positive up (uplift). For each lateral direction the full set is built for the + sign (load along +x
 * transverse, +y longitudinal):
 *  - gravity D, S, Lr: the truss reactions of the wall design as line loads (stud walls: lines; posts: the
 *    tributary length of each post), plus the stud wall weight (D) on all four walls;
 *  - E: the line forces rho QE of the resisting lines: the sill shear along the line and the overturning
 *    T = V h / b at the segment ends (stud walls: hold-down points; posts: on the end posts of each segment)
 *    or, for knee-braced frames, the frame base reactions (FEM) at every post;
 *  - W: the same for the nominal wind on the diaphragm; the rest of the wind base shear goes into the base of
 *    the two walls facing the wind (half each, along their length); and the nominal MWFRS roof uplift on the
 *    long walls (tributary half span plus overhang). The roof uplift does not reverse with the wind direction.
 * The merged set picks, for each point, the direction that loads it most; `loadsReversed` holds the
 * reactions of the other sign (E and lateral W negated, roof uplift unchanged).
 */
import type { BaseReactionLine, BaseReactionPoint, BaseReactions, BracingElement, BuildingGeometry, LateralDirection, LoadVector, LoadsByType, WallMaterial } from '@/building/contract';
import { cutBrace, endSetback, kneeEnds, knifePlate, sidePlate, squareBrace, type BraceEnd, type P2 } from './connectionGeometry';
import type { WallLineGeometry, WallLineId } from './types';

export interface LineGravity {
  /** Unfactored line loads, plf (downward positive here; fz = minus these). */
  D: number;
  S: number;
  Lr: number;
}

/** A post or wall-end point with its lateral share per lb of line force. */
export interface LateralPoint {
  /** Distance along the line, in. */
  s: number;
  /** Horizontal force on the footing along the line and vertical (up) per lb of line force. */
  h: number;
  v: number;
  kind: BaseReactionPoint['kind'];
}

export interface LineLateral {
  line: WallLineGeometry;
  /** Nominal line forces, lb: E = rho QE, W = wind on the diaphragm share. */
  E: number;
  W: number;
  /** Points carrying the line's share (unit: per lb of line force). Stud walls: hold-down points with h = 0 (the sill shear is a line load). */
  points: LateralPoint[];
  /** Stud walls: the sill shear is a uniform line load along the whole line. */
  sillAsLine: boolean;
}

export interface ReactionInput {
  g: BuildingGeometry;
  lines: WallLineGeometry[];
  /** Gravity per line, plf. */
  gravity: Record<WallLineId, LineGravity>;
  /** Interior bearing lines (x position), gravity only. */
  interior: { x: number; gravity: LineGravity }[];
  /** Nominal roof uplift, plf, on the left and right lines. */
  upliftPlf: Record<WallLineId, number>;
  /** Post positions along each line (in), or null for stud walls (line loads). */
  posts: Record<WallLineId, number[]> | null;
  lateral: Record<LateralDirection, LineLateral[]>;
  /** Wind base shear not delivered by the diaphragm, lb, per direction. */
  windRemainder: Record<LateralDirection, number>;
}

interface PointAcc {
  id: string;
  x: number;
  y: number;
  kind: BaseReactionPoint['kind'];
  D: number;
  S: number;
  Lr: number;
  E: LoadVector;
  Wlat: LoadVector;
  Wup: number;
}

interface LineAcc {
  line: { id: string; x0: number; y0: number; x1: number; y1: number };
  D: number;
  S: number;
  Lr: number;
  E: LoadVector;
  W: LoadVector;
}

const zero = (): LoadVector => ({ fx: 0, fy: 0, fz: 0 });
const add = (a: LoadVector, b: LoadVector, k = 1): void => {
  a.fx += b.fx * k;
  a.fy += b.fy * k;
  a.fz += b.fz * k;
};
const neg = (a: LoadVector): LoadVector => ({ fx: -a.fx || 0, fy: -a.fy || 0, fz: -a.fz || 0 });
const mag = (a: LoadVector): number => Math.abs(a.fx) + Math.abs(a.fy) + Math.abs(a.fz);

function unit(l: WallLineGeometry): { ux: number; uy: number } {
  return { ux: (l.x1 - l.x0) / l.length, uy: (l.y1 - l.y0) / l.length };
}

const keyOf = (x: number, y: number): string => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;

/** Tributary length of each post along a line, in. */
function tributaries(pos: number[]): number[] {
  return pos.map((s, i) => ((pos[i + 1] ?? s) - (pos[i - 1] ?? s)) / 2);
}

function buildDirection(inp: ReactionInput, dir: LateralDirection): { points: Map<string, PointAcc>; lines: Map<string, LineAcc> } {
  const points = new Map<string, PointAcc>();
  const lines = new Map<string, LineAcc>();
  const point = (x: number, y: number, kind: BaseReactionPoint['kind']): PointAcc => {
    const k = keyOf(x, y);
    let p = points.get(k);
    if (!p) {
      p = { id: `${kind === 'holddown' ? 'hd' : 'post'}-${Math.round(x)}-${Math.round(y)}`, x, y, kind, D: 0, S: 0, Lr: 0, E: zero(), Wlat: zero(), Wup: 0 };
      points.set(k, p);
    }
    return p;
  };
  const lineAcc = (id: string, x0: number, y0: number, x1: number, y1: number): LineAcc => {
    let l = lines.get(id);
    if (!l) {
      l = { line: { id, x0, y0, x1, y1 }, D: 0, S: 0, Lr: 0, E: zero(), W: zero() };
      lines.set(id, l);
    }
    return l;
  };
  // Gravity and roof uplift.
  for (const l of inp.lines) {
    const gr = inp.gravity[l.id];
    const up = inp.upliftPlf[l.id] ?? 0;
    const pos = inp.posts?.[l.id];
    if (pos) {
      const trib = tributaries(pos);
      const u = unit(l);
      pos.forEach((s, i) => {
        const p = point(l.x0 + u.ux * s, l.y0 + u.uy * s, 'post');
        const ft = trib[i]! / 12;
        p.D += gr.D * ft;
        p.S += gr.S * ft;
        p.Lr += gr.Lr * ft;
        p.Wup += up * ft;
      });
    } else {
      const a = lineAcc(`wall-${l.id}`, l.x0, l.y0, l.x1, l.y1);
      a.D += gr.D;
      a.S += gr.S;
      a.Lr += gr.Lr;
      a.W.fz += up;
    }
  }
  inp.interior.forEach((w, i) => {
    const a = lineAcc(`interior-${i}`, w.x, 0, w.x, inp.g.length);
    a.D += w.gravity.D;
    a.S += w.gravity.S;
    a.Lr += w.gravity.Lr;
  });
  // Lateral: the resisting lines of this direction.
  const axis = (v: number): LoadVector => (dir === 'transverse' ? { fx: v, fy: 0, fz: 0 } : { fx: 0, fy: v, fz: 0 });
  for (const ll of inp.lateral[dir]) {
    const l = ll.line;
    const u = unit(l);
    if (ll.sillAsLine) {
      const a = lineAcc(`wall-${l.id}`, l.x0, l.y0, l.x1, l.y1);
      const lenFt = l.length / 12;
      add(a.E, axis(ll.E / lenFt));
      add(a.W, axis(ll.W / lenFt));
    }
    for (const q of ll.points) {
      const p = point(l.x0 + u.ux * q.s, l.y0 + u.uy * q.s, q.kind);
      add(p.E, { ...axis(q.h * ll.E), fz: q.v * ll.E });
      add(p.Wlat, { ...axis(q.h * ll.W), fz: q.v * ll.W });
    }
  }
  // Wind straight into the base of the walls facing the wind.
  const rem = inp.windRemainder[dir];
  if (rem > 0) {
    const facing = inp.lines.filter((l) => l.direction !== dir);
    for (const l of facing) {
      const share = rem / facing.length;
      const pos = inp.posts?.[l.id];
      if (pos) {
        const trib = tributaries(pos);
        const u = unit(l);
        pos.forEach((s, i) => {
          const p = point(l.x0 + u.ux * s, l.y0 + u.uy * s, 'post');
          add(p.Wlat, axis((share * trib[i]!) / l.length));
        });
      } else {
        const a = lineAcc(`wall-${l.id}`, l.x0, l.y0, l.x1, l.y1);
        add(a.W, axis(share / (l.length / 12)));
      }
    }
  }
  return { points, lines };
}

const gravityLoads = (D: number, S: number, Lr: number): LoadsByType => {
  const out: LoadsByType = { D: { fx: 0, fy: 0, fz: -D || 0 } };
  if (S) out.S = { fx: 0, fy: 0, fz: -S };
  if (Lr) out.Lr = { fx: 0, fy: 0, fz: -Lr };
  return out;
};

function toReactions(acc: { points: Map<string, PointAcc>; lines: Map<string, LineAcc> }): BaseReactions {
  const points: BaseReactionPoint[] = [];
  for (const p of acc.points.values()) {
    const W = { ...p.Wlat, fz: p.Wlat.fz + p.Wup };
    const Wr = { ...neg(p.Wlat), fz: -p.Wlat.fz + p.Wup || 0 };
    points.push({
      id: p.id,
      x: p.x,
      y: p.y,
      kind: p.kind,
      loads: { ...gravityLoads(p.D, p.S, p.Lr), W, E: { ...p.E } },
      loadsReversed: { ...gravityLoads(p.D, p.S, p.Lr), W: Wr, E: neg(p.E) },
    });
  }
  const lines: BaseReactionLine[] = [];
  for (const l of acc.lines.values()) {
    lines.push({ ...l.line, loadsPlf: { ...gravityLoads(l.D, l.S, l.Lr), W: { ...l.W }, E: { ...l.E } } });
  }
  return { points, lines };
}

export interface ReactionsOutput {
  merged: BaseReactions;
  byDirection: Record<LateralDirection, BaseReactions>;
}

export function baseReactions(inp: ReactionInput): ReactionsOutput {
  const t = buildDirection(inp, 'transverse');
  const lo = buildDirection(inp, 'longitudinal');
  const byDirection = { transverse: toReactions(t), longitudinal: toReactions(lo) };
  // Merge: per point and line, the direction with the larger lateral effect.
  const keys = new Set([...t.points.keys(), ...lo.points.keys()]);
  const merged: Map<string, PointAcc> = new Map();
  for (const k of keys) {
    const a = t.points.get(k);
    const b = lo.points.get(k);
    const ma = a ? mag(a.E) + mag(a.Wlat) : -1;
    const mb = b ? mag(b.E) + mag(b.Wlat) : -1;
    merged.set(k, (a && (!b || ma >= mb) ? a : b)!);
  }
  const lineKeys = new Set([...t.lines.keys(), ...lo.lines.keys()]);
  const mergedLines: Map<string, LineAcc> = new Map();
  for (const k of lineKeys) {
    const a = t.lines.get(k);
    const b = lo.lines.get(k);
    const ma = a ? mag(a.E) + mag({ ...a.W, fz: 0 }) : -1;
    const mb = b ? mag(b.E) + mag({ ...b.W, fz: 0 }) : -1;
    mergedLines.set(k, (a && (!b || ma >= mb) ? a : b)!);
  }
  return { merged: toReactions({ points: merged, lines: mergedLines }), byDirection };
}

/** Sum of a reaction set for one load type (points plus line loads times their lengths), lb. */
export function sumReactions(r: BaseReactions, type: keyof LoadsByType): LoadVector {
  const s = zero();
  for (const p of r.points) {
    const v = p.loads[type];
    if (v) add(s, v);
  }
  for (const l of r.lines) {
    const v = l.loadsPlf[type];
    if (v) add(s, v, Math.hypot(l.x1 - l.x0, l.y1 - l.y0) / 12);
  }
  return s;
}

/* ------------------------------------------------------------------ */
/* Bracing for the 3D view                                             */
/* ------------------------------------------------------------------ */

/** Inward normal of a wall line (into the building). The line is the OUTSIDE FACE of the wall (contract.ts). */
function inward(l: WallLineGeometry): { nx: number; ny: number } {
  const u = unit(l);
  // The building lies on the left of the front line (+y), the right of the back line, and so on: the normal that points to the plan side of the line.
  const side = l.id === 'front' || l.id === 'left' ? 1 : -1;
  return l.direction === 'transverse' ? { nx: 0, ny: side * Math.sign(u.ux || 1) } : { nx: side * Math.sign(u.uy || 1), ny: 0 };
}

/** A point at distance s along the line, height z, and `off` from the outside face toward the inside of the building (negative: outside). */
const at = (l: WallLineGeometry, s: number, z: number, off = 0): { x: number; y: number; z: number } => {
  const u = unit(l);
  const n = inward(l);
  return { x: l.x0 + u.ux * s + n.nx * off, y: l.y0 + u.uy * s + n.ny * off, z };
};

/** A sheathing panel over a segment of a line, full height, on the outside face of the wall (its inner surface on the face). */
export function sheathingPanel(l: WallLineGeometry, s0: number, s1: number, h: number, thickness: number, idx: number): BracingElement {
  const o = -thickness / 2;
  return { id: `sheathing-${l.id}-${idx}`, kind: 'sheathing', points: [at(l, s0, 0, o), at(l, s1, 0, o), at(l, s1, h, o), at(l, s0, h, o)], thickness, width: s1 - s0, material: 'wood' };
}

/** Where the posts and the beam of a frame line stand, in the plane of the wall (inches). */
export interface FramePlane {
  /** Distance from the outside face to the plane the braces and their plates are drawn in: the centre plane of the beam (held within the post face). */
  offset: number;
  /** Distance from the outside face to the centre of the post (outside faces of the post and the beam are flush); the brace foot is off the post centre by |offset - postCentre|. */
  postCentre?: number;
  /** Half the post size along the line; the end posts are `endInset` from the ends of the line (centre). */
  postHalf: number;
  endInset: number;
  /** Post and beam across the wall (their faces are half of this either side of the centre line plane), and the beam depth. */
  postAcross: number;
  beamAcross: number;
  beamDepth: number;
}

export type BraceDrawing = 'direct' | 'knife' | 'side-plates';

export interface BraceGeometry {
  material: WallMaterial;
  /** Steel: 'direct' (the tube welded to the member face) or 'knife' (slotted over a plate); wood: 'side-plates'. */
  detail: BraceDrawing;
  /** Brace section: thickness across the wall and width in the plane, in. */
  brace: { t: number; d: number };
  /** Knife plate: thickness, slot weld length Lw (plate past the brace end) and width; side plates: thickness, length along the brace from the face, and width. */
  gusset: { thickness: number; length: number; width: number };
  /** Gap along the axis from the nearer corner of the square brace end to the member face (knife plate), in. */
  clearance: number;
  plane: FramePlane;
}

const toPts = (l: WallLineGeometry, off: number, poly: P2[]): { x: number; y: number; z: number }[] => poly.map((p) => at(l, p.u, p.z, off));

/** Knee braces and their end plates for every post of a frame line (posts at `pos`, beam underside at height h, leg a), in the plane through the centre lines of the members. */
export function frameBracing(l: WallLineGeometry, pos: number[], h: number, a: number, geo: BraceGeometry): BracingElement[] {
  const out: BracingElement[] = [];
  const { plane, brace, gusset } = geo;
  const c = plane.offset;
  pos.forEach((s, i) => {
    const sPost = Math.min(Math.max(s, plane.endInset), l.length - plane.endInset);
    for (const side of [-1, 1] as const) {
      if ((side < 0 && i === 0) || (side > 0 && i === pos.length - 1)) continue;
      const id = `${l.id}-${i}-${side < 0 ? 'L' : 'R'}`;
      const ends = kneeEnds(sPost, side, h, a, plane.postHalf);
      const knife = geo.detail === 'knife';
      const body = knife ? squareBrace(ends, brace.d / 2, endSetback(brace.d, geo.clearance)) : cutBrace(ends, brace.d / 2);
      out.push({ id: `knee-${id}`, kind: 'knee-brace', points: toPts(l, c, body), thickness: brace.t, width: brace.d, material: geo.material });
      if (geo.detail === 'direct') continue;
      if (knife) {
        // One plate per end, its thickness centred on the member centre line plane.
        const reach = endSetback(brace.d, geo.clearance) + gusset.length;
        out.push({ id: `gusset-${id}-post`, kind: 'gusset', points: toPts(l, c, knifePlate(ends.post, gusset.width, reach)), thickness: gusset.thickness, width: gusset.width, material: 'steel' });
        out.push({ id: `gusset-${id}-beam`, kind: 'gusset', points: toPts(l, c, knifePlate(ends.beam, gusset.width, reach)), thickness: gusset.thickness, width: gusset.width, material: 'steel' });
      } else {
        // Two side plates per end, one on each face of the members, through-bolted.
        const ends2: [string, BraceEnd, number, number][] = [
          ['post', ends.post, plane.postAcross, 2 * plane.postHalf],
          ['beam', ends.beam, plane.beamAcross, plane.beamDepth],
        ];
        for (const [name, end, , depth] of ends2) {
          const poly = sidePlate(end, gusset.width, gusset.length, Math.min(depth, gusset.length));
          const off = Math.max(plane.beamAcross, brace.t) / 2 + gusset.thickness / 2; // symmetric about the beam centre plane, on each face of the beam and of the brace
          [-1, 1].forEach((sign, k) => out.push({ id: `gusset-${id}-${name}-${k === 0 ? 'a' : 'b'}`, kind: 'gusset', points: toPts(l, c + sign * off, poly), thickness: gusset.thickness, width: gusset.width, material: 'steel' }));
        }
      }
    }
  });
  return out;
}
