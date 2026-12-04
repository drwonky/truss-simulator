/**
 * Bolted joint design checks (NDS 2024 Chapter 11 and 12): through bolts in double shear with
 * steel side plates on both faces of the lumber.
 *
 * For every truss joint the members meeting there are grouped into "pieces" (a member ending at
 * the node, or two collinear chord segments forming one continuous chord). Each piece carries its
 * own row of bolts and must transfer its net force into the side plates.
 *
 * Assumptions (also noted in the warnings / report): CDelta (geometry factor) = 1, CM = Ct = 1
 * (dry, normal temperature), bolt holes by the plate fabricator (no oversize slip modelled here).
 */
import { getBoltData, getLumber } from '@/data';
import type { AnalysisRun, ComboResult, MemberInfo } from '@/analysis/types';
import type { MemberId, NodeId, TrussMember, TrussModel } from '@/model/types';
import type { BoltSpec, BoltYieldMode, BoltedPiece, JointCheck, JointChecks } from './types';

/** Two chord segments whose directions away from the node have dot product below this are one piece. */
export const COLLINEAR_DOT = -0.985;
/** Spacing of bolts in the row, in bolt diameters. */
export const BOLT_SPACING_FACTOR = 4;
/** G used when a lumber record has no specific gravity (MSR); the warning says so. */
export const FALLBACK_G = 0.42;

const RAD = 180 / Math.PI;

/* ------------------------------------------------------------------ */
/* Single bolt yield limit (NDS 12.3, double shear, steel side plates) */
/* ------------------------------------------------------------------ */

/** Dowel bearing strength of wood parallel to grain, psi (NDS Table 12.3.3). */
export const femParallel = (G: number): number => 11200 * G;
/** Dowel bearing strength perpendicular to grain, psi (NDS Table 12.3.3, D >= 1/4 in). */
export const femPerpendicular = (G: number, D: number): number => (6100 * G ** 1.45) / Math.sqrt(D);

/** Hankinson: bearing strength at angle theta (deg) to the grain. */
export function hankinson(fPar: number, fPerp: number, thetaDeg: number): number {
  const t = thetaDeg / RAD;
  return (fPar * fPerp) / (fPar * Math.sin(t) ** 2 + fPerp * Math.cos(t) ** 2);
}

/** Dowel bearing strength of wood at angle theta (deg) to the grain, psi. */
export const femAtAngle = (G: number, D: number, thetaDeg: number): number =>
  hankinson(femParallel(G), femPerpendicular(G, D), thetaDeg);

/** Reduction term Kθ = 1 + 0.25 (θ / 90) (NDS Table 12.3.1B). */
export const kTheta = (thetaDeg: number): number => 1 + 0.25 * (thetaDeg / 90);

export interface SingleBoltInput {
  /** Bolt diameter, in. */
  D: number;
  /** Main member (wood) thickness, in. */
  lm: number;
  /** Steel side plate thickness (each), in. */
  ls: number;
  /** Specific gravity of the main member. */
  G: number;
  /** Angle of the load to the grain, degrees 0..90. */
  theta: number;
}

export interface SingleBoltResult {
  /** Reference lateral design value, lb per bolt (two shear planes). */
  Z: number;
  mode: Exclude<BoltYieldMode, 'steel'>;
  modes: Record<'Im' | 'Is' | 'IIIs' | 'IV', number>;
  Fem: number;
  Fes: number;
  Re: number;
  Kth: number;
}

export interface DoubleShearInput {
  /** Bolt diameter, in. */
  D: number;
  /** Main member thickness, in. */
  lm: number;
  /** Side member thickness (each side), in. */
  ls: number;
  /** Dowel bearing strengths of the main and side members at their load angles, psi. */
  Fem: number;
  Fes: number;
  /** Bolt bending yield strength, psi. */
  Fyb: number;
  /** Largest angle between the load and the grain of any member in the connection, degrees (Table 12.3.1B). */
  thetaMax: number;
}

/**
 * Reference lateral design value of one bolt in double shear (NDS Table 12.3.1A, equations
 * 12.3-7 to 12.3-10, with Rd from Table 12.3.1B), for any combination of side members: steel
 * plates (Fes = steel bearing strength) or wood (Fes from the side member's grain angle).
 */
export function doubleShearZ(inp: DoubleShearInput): SingleBoltResult {
  const { D, lm, ls, Fem, Fes, Fyb, thetaMax } = inp;
  const Re = Fem / Fes;
  const Kth = kTheta(thetaMax);
  const RdIm = 4 * Kth;
  const RdIs = 4 * Kth;
  const RdIIIs = 3.2 * Kth;
  const RdIV = 3.2 * Kth;
  const k3 = -1 + Math.sqrt((2 * (1 + Re)) / Re + (2 * Fyb * (2 + Re) * D * D) / (3 * Fem * ls * ls));
  const modes = {
    Im: (D * lm * Fem) / RdIm,
    Is: (2 * D * ls * Fes) / RdIs,
    IIIs: (2 * k3 * D * ls * Fem) / ((2 + Re) * RdIIIs),
    IV: ((2 * D * D) / RdIV) * Math.sqrt((2 * Fem * Fyb) / (3 * (1 + Re))),
  };
  let mode: SingleBoltResult['mode'] = 'Im';
  for (const m of ['Is', 'IIIs', 'IV'] as const) if (modes[m] < modes[mode]) mode = m;
  return { Z: modes[mode], mode, modes, Fem, Fes, Re, Kth };
}

/** Reference lateral design value of one bolt in double shear, steel side plates (NDS Table 12.3.1A, 12.3.1B). */
export function singleBoltZ(inp: SingleBoltInput): SingleBoltResult {
  const { D, lm, ls, G, theta } = inp;
  const { Fyb } = getBoltData().bolts;
  const { Fes } = getBoltData().sidePlates;
  return doubleShearZ({ D, lm, ls, Fem: femAtAngle(G, D, theta), Fes, Fyb, thetaMax: theta });
}

export interface WoodBoltInput {
  D: number;
  /** Main member thickness and side member thickness (each side), in. */
  lm: number;
  ls: number;
  /** Specific gravities of the main and side members. */
  Gm: number;
  Gs: number;
  /** Angles of the load to the grain in the main and in the side members, degrees. */
  thetaM: number;
  thetaS: number;
}

/** Bolt in double shear through a main member and two wood side members (NDS 12.3, wood-to-wood). */
export function woodBoltZ(inp: WoodBoltInput): SingleBoltResult {
  const { D, lm, ls, Gm, Gs, thetaM, thetaS } = inp;
  const { Fyb } = getBoltData().bolts;
  return doubleShearZ({
    D,
    lm,
    ls,
    Fem: femAtAngle(Gm, D, thetaM),
    Fes: femAtAngle(Gs, D, thetaS),
    Fyb,
    thetaMax: Math.max(thetaM, thetaS),
  });
}

/* ------------------------------------------------------------------ */
/* Group action factor (NDS 11.3.6)                                    */
/* ------------------------------------------------------------------ */

export interface GroupActionInput {
  n: number;
  D: number;
  /** Bolt spacing in the row, in. */
  s: number;
  /** Main member modulus, psi. */
  Em: number;
  /** Main member gross area, in^2. */
  Am: number;
  /** Total side member area (both sides), in^2. */
  As: number;
  /** Side member modulus, psi (default: steel). */
  Es?: number;
  /** Load/slip modulus coefficient (gamma = coefficient D^1.5; default: steel side plates). */
  gammaCoefficient?: number;
}

/** Group action factor Cg for a row of n bolts (NDS eq. 11.3-1); steel side plates unless Es and gammaCoefficient are given. */
export function groupActionFactor(inp: GroupActionInput): number {
  const { n, D, s, Em, Am, As } = inp;
  if (n <= 1) return 1;
  const Es = inp.Es ?? getBoltData().sidePlates.Es;
  const gamma = (inp.gammaCoefficient ?? getBoltData().groupAction.gammaCoefficient) * D ** 1.5;
  const EmAm = Em * Am;
  const EsAs = Es * As;
  const u = 1 + gamma * (s / 2) * (1 / EmAm + 1 / EsAs);
  const m = u - Math.sqrt(u * u - 1);
  const REA = Math.min(EsAs / EmAm, EmAm / EsAs);
  const mn = m ** n;
  const m2n = m ** (2 * n);
  const cg = ((m * (1 - m2n)) / (n * ((1 + REA * mn) * (1 + m) - 1 + m2n))) * ((1 + REA) / (1 - m));
  return Math.min(1, cg);
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

export interface End {
  member: TrussMember;
  /** Unit vector from the node along the member. */
  u: { x: number; y: number };
  /** Force the member exerts on the node, lb (axial x u; tension pulls toward the member). */
  fx: number;
  fy: number;
  /** Axial force at this end (+ tension). */
  N: number;
}

export interface Piece {
  ends: End[];
}

export function endsAtNode(run: AnalysisRun, truss: TrussModel, combo: ComboResult, node: NodeId): End[] {
  if (!combo.outcome.ok) return [];
  const byId = new Map(truss.nodes.map((n) => [n.id, n]));
  const elems = new Map(combo.outcome.elements.map((e) => [e.element, e]));
  const here = byId.get(node)!;
  const out: End[] = [];
  for (const m of truss.members) {
    const atStart = m.start === node;
    const atEnd = m.end === node;
    if (!atStart && !atEnd) continue;
    const info = run.ctx.members[m.id]!;
    const other = byId.get(atStart ? m.end : m.start)!;
    const len = Math.hypot(other.x - here.x, other.y - here.y);
    const u = { x: (other.x - here.x) / len, y: (other.y - here.y) / len };
    const first = elems.get(info.elements[0]!);
    const last = elems.get(info.elements[info.elements.length - 1]!);
    const N = atStart ? (first?.axialI ?? 0) : (last?.axialJ ?? 0);
    out.push({ member: m, u, fx: N * u.x, fy: N * u.y, N });
  }
  return out;
}

/** Group member ends into pieces: collinear chord segments pair up, everything else is alone. */
export function groupPieces(ends: End[]): Piece[] {
  const used = new Set<End>();
  const pieces: Piece[] = [];
  for (const a of ends) {
    if (used.has(a)) continue;
    used.add(a);
    let partner: End | undefined;
    if (a.member.role !== 'web') {
      let best = COLLINEAR_DOT;
      for (const b of ends) {
        if (used.has(b) || b.member.role !== a.member.role) continue;
        const dot = a.u.x * b.u.x + a.u.y * b.u.y;
        if (dot < best) {
          best = dot;
          partner = b;
        }
      }
    }
    if (partner) {
      used.add(partner);
      pieces.push({ ends: [a, partner] });
    } else {
      pieces.push({ ends: [a] });
    }
  }
  return pieces;
}

/* ------------------------------------------------------------------ */
/* Check                                                               */
/* ------------------------------------------------------------------ */

interface MemberCapacity {
  /** Group capacity of the wood / bolt bearing, lb (n Z' with CD, Cg). */
  wood: number;
  steel: number;
  mode: BoltYieldMode;
}

function memberCapacity(info: MemberInfo, spec: BoltSpec, theta: number, CD: number): { cap: MemberCapacity; fallbackG: boolean } {
  const { allowableShear } = getBoltData().bolts;
  const rec = getLumber(info.lumber);
  const fallbackG = rec.G === null;
  const G = rec.G ?? FALLBACK_G;
  const D = spec.diameter;
  const n = spec.perPiece;
  const single = singleBoltZ({ D, lm: info.b, ls: spec.plateThickness, G, theta });
  const Cg = groupActionFactor({
    n,
    D,
    s: BOLT_SPACING_FACTOR * D,
    Em: info.E,
    Am: info.b * info.d,
    As: 2 * spec.plateThickness * info.d,
  });
  const CDelta = 1;
  const wood = n * single.Z * CD * Cg * CDelta;
  const steel = n * 2 * allowableShear * ((Math.PI * D * D) / 4);
  return { cap: { wood, steel, mode: steel < wood ? 'steel' : single.mode }, fallbackG };
}

function pieceWarnings(piece: Piece, infos: MemberInfo[], spec: BoltSpec, fallbackG: boolean): string[] {
  const D = spec.diameter;
  const n = spec.perPiece;
  const out: string[] = [];
  if (fallbackG) out.push(`No specific gravity for the lumber; G = ${FALLBACK_G} assumed`);
  for (const info of infos) {
    if (info.d < 3 * D - 1e-9) {
      out.push(
        `${info.member}: ${info.section} is ${info.d} in deep; edge distance 1.5D needs at least ${(3 * D).toFixed(2)} in for one row of ${D} in bolts`,
      );
    }
  }
  const rowLen = (n - 1) * BOLT_SPACING_FACTOR * D;
  if (piece.ends.length === 1) {
    const e = piece.ends[0]!;
    const info = infos[0]!;
    const endDist = (e.N >= 0 ? 7 : 4) * D;
    const need = endDist + rowLen;
    if (need > info.length / 2 + 1e-9) {
      out.push(
        `${info.member}: ${n} bolts need ${need.toFixed(1)} in from the end (${e.N >= 0 ? '7D tension' : '4D compression'} end distance + ${n - 1} x 4D spacing); half the member is ${(info.length / 2).toFixed(1)} in`,
      );
    }
  } else {
    // Continuous chord: the row runs along the chord on both sides of the node.
    for (const info of infos) {
      if (rowLen / 2 > info.length / 2 + 1e-9) {
        out.push(`${info.member}: bolt row of ${rowLen.toFixed(1)} in does not fit within the chord segment`);
      }
    }
  }
  return out;
}

export function checkPiece(run: AnalysisRun, piece: Piece, spec: BoltSpec, CD: number): BoltedPiece {
  const fx = piece.ends.reduce((s, e) => s + e.fx, 0);
  const fy = piece.ends.reduce((s, e) => s + e.fy, 0);
  const force = Math.hypot(fx, fy);
  const first = piece.ends[0]!;
  // Axis of the piece: the first member's direction (the two chord segments are collinear).
  let theta = 0;
  if (force > 1e-9) {
    const c = Math.abs(fx * first.u.x + fy * first.u.y) / force;
    theta = Math.acos(Math.min(1, c)) * RAD;
  }
  const infos = piece.ends.map((e) => run.ctx.members[e.member.id]!);
  let worst: MemberCapacity | undefined;
  let anyFallback = false;
  for (const info of infos) {
    const { cap, fallbackG } = memberCapacity(info, spec, theta, CD);
    anyFallback ||= fallbackG;
    if (!worst || Math.min(cap.wood, cap.steel) < Math.min(worst.wood, worst.steel)) worst = cap;
  }
  const w = worst!;
  const capacity = Math.min(w.wood, w.steel);
  const n = spec.perPiece;
  const area = (Math.PI * spec.diameter * spec.diameter) / 4;
  return {
    members: piece.ends.map((e) => e.member.id as MemberId),
    force,
    angleToGrain: theta,
    bolts: n,
    boltShearStress: force / (n * 2 * area),
    capacity,
    ratio: force / capacity,
    mode: w.mode,
    warnings: pieceWarnings(piece, infos, spec, anyFallback),
  };
}

/** Joint checks of one combination. Failed (unsolved) combinations give no joints. */
export function checkCombo(run: AnalysisRun, truss: TrussModel, combo: ComboResult, spec: BoltSpec): JointCheck[] {
  if (!combo.outcome.ok) return [];
  const checks: JointCheck[] = [];
  for (const joint of truss.joints) {
    const pieces = groupPieces(endsAtNode(run, truss, combo, joint.node));
    // A node where only one piece ends (e.g. the tail of an overhang) has nothing to connect.
    if (pieces.length < 2) continue;
    const checked = pieces.map((p) => checkPiece(run, p, spec, combo.combo.CD));
    checks.push({ node: joint.node, pieces: checked, ratio: Math.max(...checked.map((p) => p.ratio)) });
  }
  return checks;
}

/**
 * Bolted joint checks for every solved combination, plus the per-joint envelope (the combination
 * with the highest joint ratio).
 */
export function checkBoltedJoints(run: AnalysisRun, truss: TrussModel, spec: BoltSpec): JointChecks {
  const byCombo: JointChecks['byCombo'] = {};
  const envelope: JointChecks['envelope'] = [];
  const worstByNode = new Map<NodeId, JointCheck & { combo: string }>();
  for (const combo of run.combos) {
    if (!combo.outcome.ok) continue;
    const checks = checkCombo(run, truss, combo, spec);
    byCombo[combo.combo.id] = checks;
    for (const c of checks) {
      const cur = worstByNode.get(c.node);
      if (!cur || c.ratio > cur.ratio) worstByNode.set(c.node, { ...c, combo: combo.combo.id });
    }
  }
  // Keep the truss joint order.
  for (const j of truss.joints) {
    const w = worstByNode.get(j.node);
    if (w) envelope.push(w);
  }
  return { spec, byCombo, envelope };
}
