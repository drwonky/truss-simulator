/**
 * Truss connector plate checks (MiTek MT20, ESR-1988 values; ANSI/TPI 1 method, simplified).
 *
 * At every plated joint the members that meet there are grouped into "pieces" (a member ending at
 * the joint, or two collinear chord segments forming one continuous chord, as in ./bolted.ts). A
 * pair of identical plates, one on each face, joins them. The joint's utilization is the worst of:
 *
 *  - Lateral resistance (tooth holding), per piece: P / (VLR' x contact area) with
 *      VLR' = 2 x VLR(angles) x CD x CM x Cq x HR       (psi per pair, PLAN.md 4.5; TPI 1 8.3)
 *    P is the force the piece transfers (the vector sum of its end forces). VLR comes from the
 *    AA / EA / AE / EE table by species; angle to plate axis and angle to grain interpolate with a
 *    Hankinson-type curve (see `plateLateral`). Contact area = plate over the member's footprint,
 *    one face, with the end / edge distances of the net-area method taken out, overlaps given to the
 *    higher-priority member (bottom chord, top chords, webs).
 *  - Tension of the steel, per member end in tension: N / (T(angle) x width), width = the part of the
 *    member's depth the plate spans (ESR-1988 Table 2, minimum net section).
 *  - Shear of the steel along the line where a member meets the others (a web on its chord, the bottom
 *    chord on the heel, the two top chords at the peak): V / (S(angle) x line length), plus the
 *    combined shear + tension interaction on that line: T/T' + V/S' <= 1 (linear, conservative).
 *
 * Simplifications, each on the conservative side or stated in the joint's notes:
 *  - CD applies to the tooth holding only; steel values are taken at CD = 1.
 *  - The exact TPI 1 equations E8.3-4/E8.3-5 are not in the data, so the angle interpolation is a
 *    Hankinson curve between the table values (it lies below a straight line between them).
 *  - TPI 1 Figure 8.3-1 distances are assumed (see the plate data file's netArea), and not applied at heels.
 *  - Members are straight strips ending at the joint's centre line; the plate is a rectangle centred
 *    on the joint node, its long side the plate axis, in the orientation (along any member or its
 *    perpendicular) that suits best.
 *  - Heel reduction HR applies to the heel joints (not raised heels). Dry service (CM = 1).
 *  - MSR lumber uses the lowest (SPF) tooth values.
 * If no plate size is given for a joint, the smallest standard size (by area) that passes is chosen.
 */
import { getLumber, getPlate, getPlateFactors, heelReductionFactor } from '@/data';
import type { PlateRecord } from '@/data';
import type { AnalysisRun, ComboResult } from '@/analysis/types';
import type { NodeId, TrussModel } from '@/model/types';
import { endsAtNode, groupPieces, hankinson, type End, type Piece } from './bolted';

const RAD = 180 / Math.PI;

/** A plate: width x length in inches, the long side being the plate axis. */
export interface PlateSize {
  width: number;
  length: number;
}

/* ------------------------------------------------------------------ */
/* Plate values                                                        */
/* ------------------------------------------------------------------ */

export type PlateSpecies = 'sp' | 'dfl' | 'hf' | 'spf';

/** Plate table species for a lumber record id (MSR and unknown species use the lowest, SPF). */
export function plateSpecies(lumber: string): { species: PlateSpecies; assumed: boolean } {
  const name = getLumber(lumber).species;
  if (/southern pine/i.test(name)) return { species: 'sp', assumed: false };
  if (/douglas/i.test(name)) return { species: 'dfl', assumed: false };
  if (/hem/i.test(name)) return { species: 'hf', assumed: false };
  if (/spruce/i.test(name)) return { species: 'spf', assumed: false };
  return { species: 'spf', assumed: true };
}

/**
 * Lateral resistance of one plate (lb/in2, one face) for a force at `alpha` degrees to the plate axis
 * and `theta` degrees to the grain (both 0..90; larger angles are folded). Table values are at 0 and
 * 90 degrees; between them a Hankinson curve is used (conservative stand-in for TPI 1 E8.3-4/E8.3-5).
 */
export function plateLateral(plate: PlateRecord, species: PlateSpecies, alpha: number, theta: number): number {
  const row = plate.lateralResistance.rows.find((r) => r.species === species);
  if (!row) throw new Error(`Plate ${plate.id} has no lateral values for "${species}"`);
  const fold = (a: number): number => {
    const x = ((a % 180) + 180) % 180;
    return x > 90 ? 180 - x : x;
  };
  const a = fold(alpha);
  const t = fold(theta);
  const v0 = hankinson(row.AA, row.EA, a);
  const v90 = hankinson(row.AE, row.EE, a);
  return hankinson(v0, v90, t);
}

/** Plate steel tension allowance (lb per in per pair) for a force at `alpha` degrees to the plate axis (minimum net section). */
export function plateTension(plate: PlateRecord, alpha: number): number {
  const t0 = plate.tension.find((r) => r.orientation === 0 && r.netSection === 'minimum')!.allowableLbPerInPerPair;
  const t90 = plate.tension.find((r) => r.orientation === 90 && r.netSection === 'minimum')!.allowableLbPerInPerPair;
  const x = ((alpha % 180) + 180) % 180;
  const a = x > 90 ? 180 - x : x;
  return t0 + ((t90 - t0) * a) / 90;
}

/** Plate steel shear allowance (lb per in per pair) for a shear line at `beta` degrees to the plate axis (0..180, linear between the listed angles). */
export function plateShear(plate: PlateRecord, beta: number): number {
  const rows = [...plate.shear].sort((p, q) => p.angle - q.angle);
  const x = ((beta % 180) + 180) % 180;
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  if (x <= first.angle) return first.allowableLbPerInPerPair;
  for (let i = 0; i + 1 < rows.length; i++) {
    const p = rows[i]!;
    const q = rows[i + 1]!;
    if (x <= q.angle) return p.allowableLbPerInPerPair + ((q.allowableLbPerInPerPair - p.allowableLbPerInPerPair) * (x - p.angle)) / (q.angle - p.angle);
  }
  // Between the last listed angle (150) and 180, which is the same line as 0.
  const wrap = 180 + first.angle;
  return last.allowableLbPerInPerPair + ((first.allowableLbPerInPerPair - last.allowableLbPerInPerPair) * (x - last.angle)) / (wrap - last.angle);
}

/* ------------------------------------------------------------------ */
/* Geometry: convex polygons                                           */
/* ------------------------------------------------------------------ */

type Pt = { x: number; y: number };
type Poly = Pt[];

/** Area of a polygon (any orientation, absolute). */
export function polygonArea(p: Poly): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length]!;
    a += p[i]!.x * q.y - q.x * p[i]!.y;
  }
  return Math.abs(a) / 2;
}

/** Intersection of a polygon with a convex counter-clockwise polygon (Sutherland-Hodgman). */
export function clipPolygon(subject: Poly, clip: Poly): Poly {
  let out = subject;
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const inside = (p: Pt): boolean => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= -1e-12;
    const cross = (p: Pt, q: Pt): Pt => {
      const dp = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      const dq = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
      const t = dp / (dp - dq);
      return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
    };
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const cur = input[j]!;
      const prev = input[(j + input.length - 1) % input.length]!;
      if (inside(cur)) {
        if (!inside(prev)) out.push(cross(prev, cur));
        out.push(cur);
      } else if (inside(prev)) {
        out.push(cross(prev, cur));
      }
    }
  }
  return out;
}

/** Rectangle centred at c, its long side (2 halfL) along angle `ang` (radians). Counter-clockwise. */
export function rectangle(c: Pt, ang: number, halfL: number, halfW: number): Poly {
  const ax = Math.cos(ang);
  const ay = Math.sin(ang);
  const px = -ay;
  const py = ax;
  const at = (s: number, t: number): Pt => ({ x: c.x + ax * s + px * t, y: c.y + ay * s + py * t });
  return [at(halfL, halfW), at(-halfL, halfW), at(-halfL, -halfW), at(halfL, -halfW)];
}

/** Strip along unit direction u from distance t0 to t1 from `from`, half width hw. Counter-clockwise. */
function strip(from: Pt, u: Pt, t0: number, t1: number, hw: number): Poly {
  const px = -u.y;
  const py = u.x;
  const at = (s: number, t: number): Pt => ({ x: from.x + u.x * s + px * t, y: from.y + u.y * s + py * t });
  return [at(t0, -hw), at(t1, -hw), at(t1, hw), at(t0, hw)];
}

/** Area of `poly` clipped by every polygon in `clips`. */
function areaWithin(poly: Poly, clips: Poly[]): number {
  let p = poly;
  for (const c of clips) {
    p = clipPolygon(p, c);
    if (p.length === 0) return 0;
  }
  return polygonArea(p);
}

/** Area of `poly` covered by the union of `earlier` (inclusion-exclusion over the polygons). */
function areaCovered(poly: Poly, earlier: Poly[]): number {
  let total = 0;
  const walk = (start: number, chosen: Poly[], sign: number): void => {
    for (let i = start; i < earlier.length; i++) {
      const next = [...chosen, earlier[i]!];
      total += sign * areaWithin(poly, next);
      walk(i + 1, next, -sign);
    }
  };
  walk(0, [], 1);
  return total;
}

/** Length of the chord of a rectangle (centre c, long axis angle ang, half sizes) along a line through c at angle gamma (radians). */
function rectangleChord(ang: number, halfL: number, halfW: number, gamma: number): number {
  const d = gamma - ang;
  const c = Math.abs(Math.cos(d));
  const s = Math.abs(Math.sin(d));
  const a = c > 1e-9 ? halfL / c : Infinity;
  const b = s > 1e-9 ? halfW / s : Infinity;
  return 2 * Math.min(a, b);
}

/* ------------------------------------------------------------------ */
/* Joint model                                                         */
/* ------------------------------------------------------------------ */

const ROLE_PRIORITY = { bottomChord: 0, topChord: 1, web: 2 } as const;

interface JointEnd {
  end: End;
  /** Index of the piece the end belongs to. */
  piece: number;
  depth: number;
  length: number;
  lumber: string;
  /** Footprint start (inches from the joint centre line): end distance, or 0. */
  t0: number;
}

interface JointModel {
  node: NodeId;
  at: Pt;
  ends: JointEnd[];
  pieces: Piece[];
  isHeel: boolean;
  /** Rise per 12 of the top chord at a heel (for HR). */
  riseOver12: number;
  raisedHeel: boolean;
}

function buildJoint(run: AnalysisRun, truss: TrussModel, combo: ComboResult, node: NodeId, plate: PlateRecord): JointModel | null {
  const ends = endsAtNode(run, truss, combo, node);
  const pieces = groupPieces(ends);
  if (pieces.length < 2) return null;
  const joint = truss.joints.find((j) => j.node === node);
  const isHeel = joint?.isHeel === true;
  const at = truss.nodes.find((n) => n.id === node)!;
  const net = plate.netArea ?? { endDistanceIn: 0, edgeDistanceIn: 0 };
  const list: JointEnd[] = [];
  pieces.forEach((p, i) => {
    for (const e of p.ends) {
      const info = run.ctx.members[e.member.id]!;
      const continuous = p.ends.length > 1;
      list.push({ end: e, piece: i, depth: info.d, length: info.length + stubExtension(run, truss, e.member), lumber: info.lumber, t0: continuous || isHeel ? 0 : net.endDistanceIn });
    }
  });
  let rise = 0;
  for (const e of ends) {
    if (e.member.role === 'topChord' && e.u.y > 1e-9 && Math.abs(e.u.x) > 1e-9) rise = Math.max(rise, (12 * e.u.y) / Math.abs(e.u.x));
  }
  const raisedHeel = isHeel && isRaisedHeel(run, truss, at, ends);
  return { node, at: { x: at.x, y: at.y }, ends: list, pieces, isHeel, riseOver12: rise, raisedHeel };
}

/**
 * A heel stub is a model segment of one bottom chord board that runs on past the bearing: the plate sees
 * the whole board, so the footprint of its end is limited by the stub plus the next piece, not the stub alone.
 */
function stubExtension(run: AnalysisRun, truss: TrussModel, m: TrussModel['members'][number]): number {
  if (!m.heelStub) return 0;
  const bearing = truss.supports.find((q) => q.node === m.start || q.node === m.end)?.node;
  const next = truss.members.find((o) => o.id !== m.id && o.role === 'bottomChord' && (o.start === bearing || o.end === bearing));
  return next ? (run.ctx.members[next.id]?.length ?? 0) : 0;
}

/**
 * A raised (energy) heel: at the outside face of the wall the top chord's lower edge is still above
 * the bottom chord's upper edge, so a vertical heel stands between them. A standard heel is cut so
 * the two edges meet at or inside the wall face. The edges of the two chords (the member centre
 * lines offset by half their depth) meet `(db/2cos(phi) + dt/2cos(theta)) / (tan(theta) - tan(phi))`
 * inward of the heel working point; the face is half the bearing width outside the support node.
 */
function isRaisedHeel(run: AnalysisRun, truss: TrussModel, at: Pt, ends: End[]): boolean {
  const top = ends.find((e) => e.member.role === 'topChord' && Math.abs(e.u.x) > 1e-9 && e.u.y > 1e-9);
  const bottom = ends.find((e) => e.member.role === 'bottomChord' && Math.abs(e.u.x) > 1e-9);
  const supports = truss.supports
    .map((s) => ({ s, n: truss.nodes.find((n) => n.id === s.node) }))
    .filter((x): x is { s: (typeof truss.supports)[number]; n: (typeof truss.nodes)[number] } => x.n !== undefined);
  if (!top || !bottom || supports.length === 0) return false;
  const near = supports.reduce((a, b) => (Math.abs(b.n.x - at.x) < Math.abs(a.n.x - at.x) ? b : a));
  const inward = Math.sign(bottom.u.x);
  const tanT = top.u.y / Math.abs(top.u.x);
  const tanB = bottom.u.y / Math.abs(bottom.u.x);
  if (!(tanT > tanB + 1e-9)) return false;
  const dt = run.ctx.members[top.member.id]!.d;
  const db = run.ctx.members[bottom.member.id]!.d;
  const toEdges = (db / (2 * Math.abs(bottom.u.x)) + dt / (2 * Math.abs(top.u.x))) / (tanT - tanB);
  // Heel working point's inward distance from the outside face of the wall.
  const faceX = near.n.x - inward * (near.s.bearingWidth / 2);
  const heelInside = inward * (at.x - faceX);
  return heelInside + toEdges < -1e-6;
}

interface Layout {
  /** Contact area per piece (one face), in2. */
  area: number[];
  /** Plate axis angle, radians. */
  angle: number;
  size: PlateSize;
}

/** Contact area of every piece for a plate of `size` with its axis at `angle`. */
function layoutPlate(j: JointModel, plate: PlateRecord, size: PlateSize, angle: number): Layout {
  const edge = plate.netArea?.edgeDistanceIn ?? 0;
  const P = rectangle(j.at, angle, size.length / 2, size.width / 2);
  const order = j.ends
    .map((e, i) => ({ e, i }))
    .sort((a, b) => ROLE_PRIORITY[a.e.end.member.role] - ROLE_PRIORITY[b.e.end.member.role] || a.i - b.i);
  const strips = new Map<number, Poly>();
  const area = j.pieces.map(() => 0);
  const earlier: Poly[] = [];
  for (const { e, i } of order) {
    const hw = Math.max(0.05, e.depth / 2 - edge);
    const s = strip(j.at, e.end.u, e.t0, Math.max(e.length, e.t0 + 0.01), hw);
    strips.set(i, s);
    const inPlate = clipPolygon(P, s);
    const own = inPlate.length ? polygonArea(inPlate) - areaCovered(inPlate, earlier) : 0;
    area[e.piece] = area[e.piece]! + Math.max(0, own);
    earlier.push(s);
  }
  return { area, angle, size };
}

/* ------------------------------------------------------------------ */
/* Checks of one joint under one combination                           */
/* ------------------------------------------------------------------ */

export type PlateMode = 'tooth holding' | 'tension' | 'shear' | 'shear + tension';

export interface PlatePieceCheck {
  /** Members of the piece, as display names. */
  members: string[];
  /** Force the piece transfers, lb. */
  force: number;
  /** Contact area (one face), in2. */
  area: number;
  /** Area the force would need, in2 (force / VLR'). */
  requiredArea: number;
  /** Utilizations: tooth holding, steel tension, steel shear (with tension interaction). */
  tooth: number;
  tension: number;
  shear: number;
  ratio: number;
  mode: PlateMode;
}

interface PieceContext {
  plate: PlateRecord;
  CD: number;
  Cq: number;
  HR: number;
}

function checkPiece(j: JointModel, lay: Layout, k: number, pc: PieceContext, names: (id: string) => string): PlatePieceCheck {
  const piece = j.pieces[k]!;
  const fx = piece.ends.reduce((s, e) => s + e.fx, 0);
  const fy = piece.ends.reduce((s, e) => s + e.fy, 0);
  const P = Math.hypot(fx, fy);
  const area = lay.area[k]!;
  const members = piece.ends.map((e) => names(e.member.id));
  if (P < 1e-9) return { members, force: 0, area, requiredArea: 0, tooth: 0, tension: 0, shear: 0, ratio: 0, mode: 'tooth holding' };
  const dir = Math.atan2(fy, fx);
  const grain = Math.atan2(piece.ends[0]!.u.y, piece.ends[0]!.u.x);
  const alpha = Math.abs(dir - lay.angle) * RAD;
  const theta = Math.abs(dir - grain) * RAD;
  // Species of the weakest member of the piece.
  const sp = j.ends.filter((x) => x.piece === k).map((x) => plateSpecies(x.lumber).species);
  let vlr = Infinity;
  for (const s of sp) vlr = Math.min(vlr, plateLateral(pc.plate, s, alpha, theta));
  const vlrAdj = 2 * vlr * pc.CD * pc.Cq * pc.HR;
  const requiredArea = P / vlrAdj;
  const tooth = area > 1e-9 ? requiredArea / area : Infinity;

  let tension = 0;
  let shear = 0;
  // Steel checks of a single member end meeting the others.
  if (piece.ends.length === 1) {
    const je = j.ends.find((x) => x.end === piece.ends[0])!;
    const e = je.end;
    const halfL = lay.size.length / 2;
    const halfW = lay.size.width / 2;
    const uAng = Math.atan2(e.u.y, e.u.x);
    if (e.N > 0) {
      const across = rectangleChord(lay.angle, halfL, halfW, uAng + Math.PI / 2);
      const width = Math.min(je.depth, across);
      const t = plateTension(pc.plate, Math.abs(uAng - lay.angle) * RAD);
      tension = e.N / (t * Math.max(width, 1e-9));
    }
    // The line where the member meets the rest of the joint.
    const line = interfaceDirection(j, k);
    if (line) {
      const lAng = Math.atan2(line.y, line.x);
      const sinA = Math.abs(e.u.x * line.y - e.u.y * line.x);
      const lineLen = Math.min(sinA > 1e-6 ? je.depth / sinA : Infinity, rectangleChord(lay.angle, halfL, halfW, lAng));
      const V = Math.abs(e.N * (e.u.x * line.x + e.u.y * line.y));
      const Sall = plateShear(pc.plate, Math.abs(lAng - lay.angle) * RAD) * lineLen;
      const normal = Math.abs(e.N) * sinA;
      const Tall = plateTension(pc.plate, Math.abs(lAng + Math.PI / 2 - lay.angle) * RAD) * lineLen;
      shear = V / Sall + (e.N > 0 ? normal / Tall : 0);
    }
  }
  const ratios: [number, PlateMode][] = [[tooth, 'tooth holding'], [tension, 'tension'], [shear, shear > 0 && piece.ends.length === 1 && piece.ends[0]!.N > 0 ? 'shear + tension' : 'shear']];
  let best = ratios[0]!;
  for (const r of ratios) if (r[0] > best[0]) best = r;
  return { members, force: P, area, requiredArea, tooth, tension, shear, ratio: best[0], mode: best[1] };
}

/** Unit direction of the line along which piece k meets the rest of the joint, or null. */
function interfaceDirection(j: JointModel, k: number): Pt | null {
  const piece = j.pieces[k]!;
  const e = piece.ends[0]!;
  const others = j.pieces.filter((_, i) => i !== k);
  const chordPieces = others.filter((p) => p.ends[0]!.member.role !== 'web');
  if (e.member.role === 'web') {
    // A web seats on a chord: the line runs along the chord that is most nearly across it.
    let best: End | null = null;
    let bestCross = -1;
    for (const p of chordPieces) {
      const c = p.ends[0]!;
      const cross = Math.abs(e.u.x * c.u.y - e.u.y * c.u.x);
      if (cross > bestCross) {
        bestCross = cross;
        best = c;
      }
    }
    return best ? { x: best.u.x, y: best.u.y } : null;
  }
  // A chord end meets another chord: along a continuous chord, or along the bisector of two chord ends.
  const continuous = chordPieces.find((p) => p.ends.length > 1);
  if (continuous) {
    const c = continuous.ends[0]!;
    return { x: c.u.x, y: c.u.y };
  }
  const other = chordPieces[0]?.ends[0];
  if (!other) return null;
  const sx = e.u.x + other.u.x;
  const sy = e.u.y + other.u.y;
  const len = Math.hypot(sx, sy);
  return len > 1e-9 ? { x: sx / len, y: sy / len } : null;
}

/* ------------------------------------------------------------------ */
/* Sizing and the joint envelope                                       */
/* ------------------------------------------------------------------ */

export interface PlateJointCheck {
  node: NodeId;
  /** Panel point number. */
  point: number | null;
  plate: string;
  size: PlateSize;
  /** The size was chosen by the automatic sizing (not given). */
  auto: boolean;
  /** Plate axis angle from horizontal, degrees (0..180). */
  angle: number;
  isHeel: boolean;
  /** Heel reduction HR used (1 for non-heel joints). */
  HR: number;
  /** Worst utilization over the combinations; > 1 fails. */
  ratio: number;
  mode: PlateMode;
  /** Combination (label) with the worst utilization. */
  combo: string;
  /** Pieces under that combination, worst first. */
  pieces: PlatePieceCheck[];
  notes: string[];
  ok: boolean;
}

export interface PlateChecks {
  /** One entry per plated joint with something to connect, in joint order. */
  joints: PlateJointCheck[];
  /** Worst joint (highest utilization), if any. */
  worst: PlateJointCheck | null;
}

export interface PlateOptions {
  /** Quality control factor Cq (default from the data, 0.80). */
  Cq?: number;
  /** Plate sizes by joint node; joints not listed are sized automatically. */
  plateSizes?: Record<NodeId, PlateSize>;
}

function orientationCandidates(j: JointModel): number[] {
  const out: number[] = [0, Math.PI / 2];
  for (const e of j.ends) {
    const a = ((Math.atan2(e.end.u.y, e.end.u.x) % Math.PI) + Math.PI) % Math.PI;
    out.push(a, (a + Math.PI / 2) % Math.PI);
  }
  const uniq: number[] = [];
  for (const a of out) {
    const x = ((a % Math.PI) + Math.PI) % Math.PI;
    if (!uniq.some((u) => Math.abs(u - x) < 0.01 || Math.abs(Math.abs(u - x) - Math.PI) < 0.01)) uniq.push(x);
  }
  return uniq;
}

interface JointState {
  /** The joint as seen by each combination (forces differ, geometry does not). */
  perCombo: { combo: ComboResult; joint: JointModel }[];
}

/** Worst utilization of a plate layout over all combinations. */
function evaluate(
  state: JointState,
  plate: PlateRecord,
  size: PlateSize,
  angle: number,
  base: { Cq: number; HR: number },
  names: (id: string) => string,
): { ratio: number; combo: ComboResult; pieces: PlatePieceCheck[]; mode: PlateMode; angle: number } {
  const first = state.perCombo[0]!;
  const lay = layoutPlate(first.joint, plate, size, angle);
  let worst: { ratio: number; combo: ComboResult; pieces: PlatePieceCheck[]; mode: PlateMode; angle: number } | null = null;
  for (const { combo, joint } of state.perCombo) {
    const pieces = joint.pieces.map((_, k) => checkPiece(joint, lay, k, { plate, CD: combo.combo.CD, Cq: base.Cq, HR: base.HR }, names));
    pieces.sort((a, b) => b.ratio - a.ratio);
    const top = pieces[0]!;
    const ratio = top.ratio;
    if (!worst || ratio > worst.ratio) worst = { ratio, combo, pieces, mode: top.mode, angle };
  }
  return worst!;
}

/** Plate checks of every plated joint of a run; sizes the plates that have no given size. */
export function checkPlates(run: AnalysisRun, truss: TrussModel, opts: PlateOptions = {}): PlateChecks {
  const factors = getPlateFactors();
  const Cq = Math.min(1, opts.Cq ?? factors.Cq.default);
  const solved = run.combos.filter((c) => c.outcome.ok);
  const names = (id: string): string => truss.members.find((m) => m.id === id)?.name ?? id;
  const joints: PlateJointCheck[] = [];
  if (solved.length === 0) return { joints, worst: null };
  for (const tj of truss.joints) {
    if (tj.connection !== 'plate') continue;
    const plate = getPlate(tj.plate ?? 'mitek-mt20');
    const perCombo: JointState['perCombo'] = [];
    for (const combo of solved) {
      const joint = buildJoint(run, truss, combo, tj.node, plate);
      if (!joint) break;
      perCombo.push({ combo, joint });
    }
    if (perCombo.length === 0) continue;
    const j0 = perCombo[0]!.joint;
    const HR = heelReductionFactor(j0.riseOver12, j0.isHeel, j0.raisedHeel);
    const state: JointState = { perCombo };
    const notes: string[] = [];
    const angles = orientationCandidates(j0);
    const given = opts.plateSizes?.[tj.node];
    let chosen: { size: PlateSize; res: ReturnType<typeof evaluate> } | null = null;
    const tryAll = (size: PlateSize): ReturnType<typeof evaluate> => {
      let best: ReturnType<typeof evaluate> | null = null;
      for (const a of angles) {
        const r = evaluate(state, plate, size, a, { Cq, HR }, names);
        if (!best || r.ratio < best.ratio - 1e-9) best = r;
      }
      return best!;
    };
    if (given) {
      chosen = { size: given, res: tryAll(given) };
    } else {
      const std = plate.standardSizes;
      const sizes: PlateSize[] = [];
      for (const w of std?.widthsIn ?? [4]) for (const l of std?.lengthsIn ?? [6]) if (l >= w) sizes.push({ width: w, length: l });
      sizes.sort((a, b) => a.width * a.length - b.width * b.length || a.width - b.width);
      for (const size of sizes) {
        const res = tryAll(size);
        if (!chosen || res.ratio < chosen.res.ratio) chosen = { size, res };
        if (res.ratio <= 1) {
          chosen = { size, res };
          break;
        }
      }
      if (chosen && chosen.res.ratio > 1) notes.push('Even the largest standard plate does not carry this joint.');
      // keep the best (lowest) result when nothing passes: that is the largest plate in practice
    }
    if (!chosen) continue;
    if (j0.isHeel) {
      notes.push(
        j0.raisedHeel
          ? 'Raised (energy) heel: the heel reduction HR does not apply (1.0).'
          : `Heel joint: lateral resistance reduced by HR = ${HR.toFixed(2)} for a ${j0.riseOver12.toFixed(1)}/12 top chord.`,
      );
    }
    if (j0.ends.some((x) => plateSpecies(x.lumber).assumed)) {
      notes.push('Lumber is not one of the four plate-table species: SPF (lowest) tooth values used.');
    }
    const res = chosen.res;
    joints.push({
      node: tj.node,
      point: truss.nodes.find((n) => n.id === tj.node)?.point ?? null,
      plate: plate.id,
      size: chosen.size,
      auto: !given,
      angle: Math.round(((res.angle * RAD) % 180 + 180) % 180),
      isHeel: j0.isHeel,
      HR,
      ratio: res.ratio,
      mode: res.mode,
      combo: res.combo.combo.label,
      pieces: res.pieces,
      notes,
      ok: res.ratio <= 1 + 1e-9,
    });
  }
  const worst = joints.reduce<PlateJointCheck | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
  return { joints, worst };
}
