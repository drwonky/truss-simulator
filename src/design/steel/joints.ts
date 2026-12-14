/**
 * Welded HSS truss connections: rectangular HSS branches (webs) welded to a continuous rectangular HSS chord,
 * planar gapped K and N connections and T or Y connections, ANSI/AISC 360-22 Chapter K (Section K3, Table K3.2A for
 * the limits of applicability), ASD (Omega 1.67 plastification, 1.58 for the other limit states). Units here: kips, in, ksi.
 *
 * Gapped K (and N) connections, per branch, with the chord and branch design wall thicknesses:
 *   chord wall plastification (beta_eff <= 0.85)  Pn sin(theta) = Fy t^2 (9.8 beta_eff sqrt(gamma)) Qf
 *   shear yielding (punching), Bb < B - 2t         Pn sin(theta) = 0.6 Fy t B (2 Hb/(B sin theta) + Bb/B + beop/B)
 *   local yielding of the branch (uneven load)     Pn = Fyb tb (2 Hb - 4 tb + Bb + beoi)
 *   chord shear in the gap                         Pn sin(theta) = 0.6 Fy Av, Av = (2H + alpha B) t,
 *                                                  alpha = sqrt(1 / (1 + 4 g^2 / (3 t^2))), with the axial force
 *                                                  interaction Pro <= (A - Av) Fy + Av Fy sqrt(1 - (Vr/Vp)^2)
 *   gamma = B / 2t, beta_eff = [(Bb + Hb)1 + (Bb + Hb)2] / 4B, beoi = 10 / (B/t) (Fy t / Fyb tb) Bb <= Bb,
 *   beop = 10 / (B/t) Bb <= Bb, Qf = 1 for a chord in tension, 1.3 - 0.4 U / beta_eff <= 1 (compression),
 *   U = |Pro / (Fc A) + Mro / (Fc S)|, Fc = 0.6 Fy (ASD), taken on the side of the joint with the higher compression.
 * T and Y connections (a single branch, or branches not paired): plastification (beta <= 0.85)
 *   Pn sin(theta) = Fy t^2 [2 eta / (1 - beta) + 4 / sqrt(1 - beta)] Qf, punching (0.85 < beta <= 1 - 1/gamma)
 *   Pn sin(theta) = 0.6 Fy t B (2 Hb/(B sin theta) + 2 beop/B), local yielding of the branch (beta > 0.85)
 *   Pn = Fyb tb (2 Hb + 2 beoi - 4 tb), and for beta > 0.85 the chord side wall (interpolated to beta = 1).
 * Limits of applicability (Table K3.2A): Fy and Fyb <= 52 ksi, Fy/Fu <= 0.8, chord B/t and H/t <= 35, branch walls
 * <= 35 (and 1.25 sqrt(E/Fyb) in compression), 0.5 <= H/B, Hb/Bb <= 2, theta >= 30 degrees, Bb/B >= 0.25 and 0.1 + gamma/50;
 * gapped K: beta_eff >= 0.35, 0.5 (1 - beta_eff) <= g/B <= 1.5 (1 - beta_eff), g >= tb1 + tb2, -0.55 <= e/H <= 0.25
 * (the working lines meet on the chord centre line here: e = 0). Outside the limits no strength is reported.
 *
 * Reinforcing plate (doubler) on the chord face under the branches, after CIDECT Design Guide 3 (2nd ed., 2009)
 * Section 9.1.1 and AISC Design Guide 24: the plate is credited alone (tp, Fyp in place of t, Fy, gamma = Bp / 2tp), never
 * less than the bare chord; the sidewall and chord shear checks keep the chord wall; the gap range limit is lifted (the gap only
 * has to be wide enough to weld, g >= tb1 + tb2), plate length Lp >= 1.5 (h1/sin(theta1) + g + h2/sin(theta2)) for K
 * (CIDECT 9.3), Lp >= h1/sin(theta) + sqrt(Bp (Bp - b1)) (9.2) and 2 B (compression T/Y), width Bp = B, perimeter fillet weld
 * throat >= the adjacent branch wall (Dutta and Wurker), recommended tp >= 2 tb. See docs/reference/steel-checks.md.
 *
 * Assumptions and what is not implemented: branches are welded all round with a fillet or groove weld that develops
 * the branch wall (required throat reported, weld strength not checked, see Packer et al. 2009); overlapped K connections,
 * KT and cross connections, connections near a chord end, mitred chord corners (peak, heel) and connections with
 * eccentricity outside the limits are flagged, not checked.
 */
import type { AnalysisRun, ComboResult, MemberInfo } from '@/analysis/types';
import type { ElementResult, TrussMember, TrussModel } from '@/model/types';
import { getPlateGrade, STEEL_E, STEEL_UNIT_WEIGHT } from '@/steel/grades';

export const OMEGA_PLASTIFICATION = 1.67;
export const OMEGA_OTHER = 1.58;
export const OMEGA_SIDEWALL = 2.0;
export const OMEGA_WELD = 2.0;
/** ASD stress Fc = 0.6 Fy in the chord stress ratio U (AISC 360 K1.1). */
export const FC_FACTOR = 0.6;
const COLLINEAR = -0.985;

export type DoublerMode = 'off' | 'all' | 'auto';

/** The doubler (chord face reinforcing plate) option of the steel truss. */
export interface DoublerSpec {
  mode: DoublerMode;
  /** Plate thickness, in. */
  thickness: number;
  /** Plate grade id ('a36', 'a572-50'). */
  grade: string;
}

export interface SteelJointSpec {
  doubler: DoublerSpec;
}

export const DEFAULT_STEEL_JOINT_SPEC: SteelJointSpec = { doubler: { mode: 'off', thickness: 0.1875, grade: 'a36' } };

export interface JointLimitState {
  name: string;
  /** AISC (or CIDECT) reference, e.g. 'K3.2A chord wall plastification'. */
  ref: string;
  /** Branch force, kips, and allowable strength Pn / Omega along the branch, kips. */
  demand: number;
  capacity: number;
  ratio: number;
  /** Which branch (member name), when the limit state is per branch. */
  member?: string;
}

export interface DoublerResult {
  thickness: number;
  grade: string;
  Fy: number;
  /** Plate size along the chord and across it, in. */
  length: number;
  width: number;
  /** Centre of the plate along the chord from the joint, in (0: centred on the working point). */
  weightLb: number;
  /** Fillet leg of the plate perimeter weld, in. */
  weldLeg: number;
  /** The plate is added by the 'auto' rule because the bare chord fails or is outside the limits. */
  auto: boolean;
  notes: string[];
}

export type JointStatus = 'ok' | 'fail' | 'outside' | 'na';

export interface SteelJointCheck {
  node: string;
  point: number | null;
  /** 'K gap', 'T/Y', 'N/A: ...'. */
  kind: string;
  /** Display names of the branches (webs) and the chord. */
  branches: string[];
  chord: string | null;
  status: JointStatus;
  /** Highest use of any limit state (0 when none was computed). */
  ratio: number;
  /** The limit state that gives `ratio`. */
  governing: string;
  limitStates: JointLimitState[];
  /** Why no strength is reported (limits of applicability), and notes (assumptions, advisories). */
  outside: string[];
  notes: string[];
  /** True when a doubler would lift the limit that is violated (the gap range). */
  doublerCures?: boolean;
  doubler?: DoublerResult;
  /** Required branch weld throat / fillet leg (in), the same for every branch of the joint. */
  weldThroat: number;
  weldLeg: number;
}

export interface SteelJointChecks {
  spec: SteelJointSpec;
  byCombo: Record<string, SteelJointCheck[]>;
  /** Per joint: the check under the combination with the highest use (outside / n/a joints as they are). */
  envelope: (SteelJointCheck & { combo: string })[];
}

/* ------------------------------------------------------------------ */
/* Geometry of a joint                                                 */
/* ------------------------------------------------------------------ */

/** A branch (web, brace) of a connection, kips and inches. The geometry part is all the strength functions use. */
export interface BranchGeom {
  name: string;
  /** Angle to the chord (acute, radians) and its sine. */
  theta: number;
  sin: number;
  /** Position of the branch centre line on the chord face, along the chord from the joint (signed), and half footprint. */
  xc: number;
  half: number;
  /** Axial force, kips (+ tension). */
  P: number;
  Bb: number;
  Hb: number;
  tb: number;
  Fyb: number;
  Fub: number;
}

interface Branch extends BranchGeom {
  member: TrussMember;
  info: MemberInfo;
}

/** The chord (connecting member) of a connection: wall, yield and strength, section properties. */
export interface ChordGeom {
  B: number;
  H: number;
  t: number;
  Fy: number;
  Fu: number;
  A: number;
  S: number;
}

interface Chord extends ChordGeom {
  members: TrussMember[];
  info: MemberInfo;
}

const unit = (dx: number, dy: number): { x: number; y: number } => {
  const l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
};

/** Force at the node end of a member (kips, + tension) and the moment there (kip-in). */
function endForces(run: AnalysisRun, combo: ComboResult, m: TrussMember, node: string): { N: number; M: number } {
  const info = run.ctx.members[m.id]!;
  const atStart = m.start === node;
  const el = atStart ? info.elements[0] : info.elements[info.elements.length - 1];
  const r: ElementResult | undefined = combo.outcome.ok ? combo.outcome.elements.find((e) => e.element === el) : undefined;
  if (!r) return { N: 0, M: 0 };
  return atStart ? { N: r.axialI / 1000, M: r.momentI / 1000 } : { N: r.axialJ / 1000, M: r.momentJ / 1000 };
}

/** Fillet throat required to develop a branch wall of the grade (Packer et al. 2009: 1.07 tb at 50 ksi, 1.04 at 46 ksi, at least 0.92 tb). */
export function weldThroatFactor(Fyb: number): number {
  return Math.max(0.92, Math.min(1.1, 0.96 + ((Fyb - 39.9) / (51.5 - 39.9)) * (1.1 - 0.96)));
}

export const ceil16 = (v: number): number => Math.ceil(v * 16 - 1e-9) / 16;
const ceil2 = (v: number): number => Math.ceil(v * 2 - 1e-9) / 2;

/* ------------------------------------------------------------------ */
/* Limit-state strengths                                               */
/* ------------------------------------------------------------------ */

export interface Face {
  /** The chord face: wall thickness and yield stress (the plate's when reinforced), width. */
  t: number;
  Fy: number;
  B: number;
}

export const beop = (face: Face, Bb: number): number => Math.min(Bb, (10 / (face.B / face.t)) * Bb);
/** Effective width Be of a branch on a chord face (K1-1 / K3.2 beoi): 10 / (B / t) (Fy t / Fyb tb) Bb <= Bb. */
export const beoi = (face: Face, br: BranchGeom): number => Math.min(br.Bb, (10 / (face.B / face.t)) * ((face.Fy * face.t) / (br.Fyb * br.tb)) * br.Bb);

/**
 * AISC 360-22 Table K3.2A, T and Y connections, chord wall plastification (beta <= 0.85), nominal strength along the branch, kips:
 * Pn sin(theta) = Fy t^2 [2 eta / (1 - beta) + 4 / sqrt(1 - beta)] Qf, with eta = Hb / B and beta = Bb / B.
 */
export function plastificationTY(face: { Fy: number; t: number; B: number }, Bb: number, Hb: number, sinTheta: number, Qf = 1): number {
  const beta = Bb / face.B;
  const eta = Hb / face.B;
  return (face.Fy * face.t * face.t * ((2 * eta) / (1 - beta) + 4 / Math.sqrt(1 - beta)) * Qf) / sinTheta;
}

/**
 * AISC 360-22 Table K3.2A, gapped K and N connections, chord wall plastification (beta_eff <= 0.85), nominal strength along the branch, kips:
 * Pn sin(theta) = Fy t^2 (9.8 beta_eff sqrt(gamma)) Qf, with beta_eff = (sum of Bb + Hb) / (4 B) and gamma = B / (2 t).
 */
export function plastificationKGap(face: { Fy: number; t: number; B: number }, betaEff: number, sinTheta: number, Qf = 1): number {
  const gamma = face.B / (2 * face.t);
  return (face.Fy * face.t * face.t * 9.8 * betaEff * Math.sqrt(gamma) * Qf) / sinTheta;
}

export function qfOf(U: number, beta: number): number {
  return Math.min(1, 1.3 - (0.4 * U) / beta);
}

export interface Setup {
  chord: ChordGeom;
  branches: BranchGeom[];
  /** U: chord stress ratio of the compressed side, 0 when the chord is in tension at the joint. */
  U: number;
  /** Chord axial force for the shear interaction, kips (the larger side). */
  Pro: number;
}

function kGapStrengths(s: Setup, br: BranchGeom, others: BranchGeom[], face: Face, g: number): JointLimitState[] {
  const { chord } = s;
  const all = [br, ...others];
  const betaEff = all.reduce((a, b) => a + b.Bb + b.Hb, 0) / (4 * chord.B);
  const U = s.U;
  const Qf = U > 0 ? qfOf(U, betaEff) : 1;
  const out: JointLimitState[] = [];
  const add = (name: string, ref: string, Pn: number, omega: number): void => {
    const cap = Pn / omega;
    out.push({ name, ref, demand: Math.abs(br.P), capacity: cap, ratio: cap > 0 ? Math.abs(br.P) / cap : Infinity, member: br.name });
  };
  if (betaEff <= 0.85) {
    add('chord wall plastification', 'Table K3.2A (gapped K)', plastificationKGap(face, betaEff, br.sin, Qf), OMEGA_PLASTIFICATION);
  }
  if (br.Bb < face.B - 2 * face.t) {
    add('shear yielding (punching)', 'Table K3.2A (gapped K)', (0.6 * face.Fy * face.t * (2 * br.Hb / br.sin + br.Bb + beop(face, br.Bb))) / br.sin, OMEGA_OTHER);
  }
  add('local yielding of the branch', 'Table K3.2A (gapped K)', br.Fyb * br.tb * (2 * br.Hb - 4 * br.tb + br.Bb + beoi(face, br)), OMEGA_OTHER);
  // Chord shear in the gap (chord wall, not the plate).
  const alpha = Math.sqrt(1 / (1 + (4 * g * g) / (3 * chord.t * chord.t)));
  const Av = (2 * chord.H + alpha * chord.B) * chord.t;
  const Vp = 0.6 * chord.Fy * Av;
  const Vr = Math.max(...all.map((b) => Math.abs(b.P) * b.sin));
  add('chord shear in the gap', 'Table K3.2A (gapped K)', Vp / br.sin, OMEGA_OTHER);
  // Shear and axial force interaction in the gap: the chord axial capacity left after the shear.
  const Vn = Vr * OMEGA_OTHER;
  const axialCap = (chord.A - Av) * chord.Fy + Av * chord.Fy * Math.sqrt(Math.max(0, 1 - Math.min(1, (Vn / Vp) ** 2)));
  if (s.Pro > 0) {
    const cap = axialCap / OMEGA_PLASTIFICATION;
    out.push({ name: 'chord axial force with shear in the gap', ref: 'Table K3.2A (gapped K)', demand: s.Pro, capacity: cap, ratio: s.Pro / cap, member: br.name });
  }
  return out;
}

export function tyStrengths(s: Setup, br: BranchGeom, face: Face): JointLimitState[] {
  const { chord } = s;
  const beta = br.Bb / face.B;
  const gamma = face.B / (2 * face.t);
  const out: JointLimitState[] = [];
  const add = (name: string, ref: string, Pn: number, omega: number): void => {
    const cap = Pn / omega;
    out.push({ name, ref, demand: Math.abs(br.P), capacity: cap, ratio: cap > 0 ? Math.abs(br.P) / cap : Infinity, member: br.name });
  };
  const Qf = s.U > 0 ? qfOf(s.U, beta) : 1;
  const plast = (b: number): number => plastificationTY(face, b * face.B, br.Hb, br.sin, Qf);
  if (beta <= 0.85) {
    add('chord wall plastification', 'Table K3.2A (T, Y)', plast(beta), OMEGA_PLASTIFICATION);
  } else {
    if (beta <= 1 - 1 / gamma) {
      add('shear yielding (punching)', 'Table K3.2A (T, Y)', (0.6 * face.Fy * face.t * (2 * br.Hb / br.sin + 2 * beop(face, br.Bb))) / br.sin, OMEGA_OTHER);
    }
    add('local yielding of the branch', 'Table K3.2A (T, Y)', br.Fyb * br.tb * (2 * br.Hb + 2 * beoi(face, br) - 4 * br.tb), OMEGA_OTHER);
    // Side wall of the chord at beta = 1: yielding (tension) or buckling (compression), interpolated from beta = 0.85.
    const bw = 2 * br.Hb / br.sin + 10 * chord.t;
    let fk = chord.Fy;
    if (br.P < 0) {
      // Slenderness of the side wall as a column, lambda = 3.46 (H/t - 2) sqrt(1 / sin(theta)) (CIDECT DG3 Table 4.1).
      const lam = 3.46 * (chord.H / chord.t - 2) * Math.sqrt(1 / br.sin);
      const Fe = (Math.PI ** 2 * STEEL_E) / (lam * lam);
      fk = chord.Fy / Fe <= 2.25 ? 0.658 ** (chord.Fy / Fe) * chord.Fy : 0.877 * Fe;
    }
    const sw = (fk * chord.t * bw * Qf) / br.sin;
    const p85 = plast(0.85);
    const interp = p85 + ((beta - 0.85) / 0.15) * (sw - p85);
    add('chord side wall (interpolated to beta = 1)', 'Table K3.2A (T, Y), side wall: CIDECT DG3 Table 4.1 form', interp, OMEGA_SIDEWALL);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Limits of applicability                                             */
/* ------------------------------------------------------------------ */

export function limits(s: Setup, kind: 'K gap' | 'T/Y', gap: number | null, doubler: boolean): { reasons: string[]; doublerCures: boolean } {
  const { chord, branches } = s;
  const out: string[] = [];
  let cures = false;
  const ratioFyFu = chord.Fy / chord.Fu;
  if (chord.Fy > 52) out.push(`chord Fy ${chord.Fy} ksi is over 52 ksi`);
  if (ratioFyFu > 0.81) out.push(`chord Fy/Fu = ${ratioFyFu.toFixed(2)} is over 0.8`);
  if (chord.B / chord.t > 35) out.push(`chord B/t = ${(chord.B / chord.t).toFixed(1)} is over 35`);
  if (chord.H / chord.t > 35) out.push(`chord H/t = ${(chord.H / chord.t).toFixed(1)} is over 35`);
  const ha = chord.H / chord.B;
  if (ha < 0.5 || ha > 2) out.push(`chord H/B = ${ha.toFixed(2)} is outside 0.5 to 2.0`);
  const gamma = chord.B / (2 * chord.t);
  for (const b of branches) {
    const tag = b.name;
    if (b.Fyb > 52) out.push(`${tag}: branch Fy ${b.Fyb} ksi is over 52 ksi`);
    if (b.Fyb / b.Fub > 0.81) out.push(`${tag}: branch Fy/Fu = ${(b.Fyb / b.Fub).toFixed(2)} is over 0.8`);
    const lim = b.P < 0 ? Math.min(35, 1.25 * Math.sqrt(STEEL_E / b.Fyb)) : 35;
    if (b.Bb / b.tb > lim) out.push(`${tag}: branch width/t = ${(b.Bb / b.tb).toFixed(1)} is over ${lim.toFixed(0)}`);
    if (b.Hb / b.tb > lim) out.push(`${tag}: branch depth/t = ${(b.Hb / b.tb).toFixed(1)} is over ${lim.toFixed(0)}`);
    const asp = b.Hb / b.Bb;
    if (asp < 0.5 || asp > 2) out.push(`${tag}: branch Hb/Bb = ${asp.toFixed(2)} is outside 0.5 to 2.0`);
    if (b.theta < (30 * Math.PI) / 180 - 1e-9) out.push(`${tag}: angle to the chord ${((b.theta * 180) / Math.PI).toFixed(0)} degrees is under 30`);
    const betaMin = Math.max(0.25, 0.1 + gamma / 50);
    if (b.Bb / chord.B < betaMin - 1e-9) out.push(`${tag}: Bb/B = ${(b.Bb / chord.B).toFixed(2)} is under ${betaMin.toFixed(2)}`);
  }
  if (kind === 'K gap' && gap !== null) {
    const betaEff = branches.reduce((a, b) => a + b.Bb + b.Hb, 0) / (4 * chord.B);
    if (betaEff < 0.35) out.push(`beta_eff = ${betaEff.toFixed(2)} is under 0.35`);
    const sumT = branches.reduce((a, b) => a + b.tb, 0);
    if (gap < sumT - 1e-9) out.push(`gap g = ${gap.toFixed(2)} in is under the sum of the branch walls ${sumT.toFixed(2)} in`);
    const lo = 0.5 * (1 - betaEff) * chord.B;
    const hi = 1.5 * (1 - betaEff) * chord.B;
    if (gap < lo - 1e-9 && !doubler) {
      out.push(`gap g = ${gap.toFixed(2)} in is under 0.5 (1 - beta_eff) B = ${lo.toFixed(2)} in`);
      cures = true;
    }
    void hi; // Above the range the connection is checked as two separate T or Y connections (handled by the caller).
    const smaller = Math.min(...branches.map((b) => b.Bb));
    const larger = Math.max(...branches.map((b) => b.Bb));
    if (larger > 0 && smaller / larger < 0.63 && branches.every((b) => Math.abs(b.Hb - b.Bb) < 1e-6)) out.push('square branches of different width: the smaller is under 63% of the larger');
  }
  return { reasons: out, doublerCures: cures };
}

/* ------------------------------------------------------------------ */
/* One joint under one combination                                     */
/* ------------------------------------------------------------------ */

function chordInfo(run: AnalysisRun, members: TrussMember[]): Chord | null {
  const first = members[0];
  const info = first ? run.ctx.members[first.id] : undefined;
  if (!info?.steel) return null;
  const { sec, grade } = info.steel;
  return { members, info, B: sec.B, H: sec.H, t: sec.t, Fy: grade.Fy, Fu: grade.Fu, A: sec.A, S: sec.Sx };
}

/** The doubler's geometry for a joint (length by the CIDECT rules above), or null when it cannot be sized. */
export function doublerFor(spec: DoublerSpec, s: Setup, kind: 'K gap' | 'T/Y', gap: number | null): DoublerResult {
  const { chord, branches } = s;
  const grade = getPlateGrade(spec.grade);
  const tp = spec.thickness;
  const Bp = chord.B;
  const notes: string[] = [];
  let Lp: number;
  if (kind === 'K gap' && gap !== null && branches.length >= 2) {
    Lp = 1.5 * (branches[0]!.Hb / branches[0]!.sin + Math.max(0, gap) + branches[1]!.Hb / branches[1]!.sin);
  } else {
    const b = branches[0]!;
    Lp = Math.max(b.Hb / b.sin + Math.sqrt(Math.max(0, Bp * (Bp - b.Bb))), 2 * chord.B);
  }
  Lp = ceil2(Lp);
  const tbMax = Math.max(...branches.map((b) => b.tb));
  if (tp < 2 * tbMax - 1e-9) notes.push(`plate ${tp.toFixed(3)} in is under 2 x the branch wall (${(2 * tbMax).toFixed(3)} in): CIDECT recommends tp >= 2 tb`);
  const throat = weldThroatFactor(Math.max(...branches.map((b) => b.Fyb))) * tbMax;
  const weldLeg = ceil16(throat / 0.707);
  notes.push(`plate welded all round to the chord with a fillet of at least ${weldLeg.toFixed(4)} in leg (throat at least the branch wall)`);
  return { thickness: tp, grade: spec.grade, Fy: grade.Fy, length: Lp, width: Bp, weightLb: (tp * Lp * Bp * STEEL_UNIT_WEIGHT) / 1728, weldLeg, auto: false, notes };
}

function checkJoint(run: AnalysisRun, truss: TrussModel, combo: ComboResult, node: string, doublerSpec: DoublerSpec | null): SteelJointCheck {
  const nodes = new Map(truss.nodes.map((n) => [n.id, n]));
  const at = nodes.get(node)!;
  const point = at.point ?? null;
  const touching = truss.members.filter((m) => m.start === node || m.end === node);
  const nameOf = (m: TrussMember): string => m.name ?? m.id;
  const chordMembers = touching.filter((m) => m.role !== 'web' && !m.heelStub);
  const webs = touching.filter((m) => m.role === 'web');
  const base = { node, point, branches: webs.map(nameOf), chord: null as string | null, ratio: 0, governing: '', limitStates: [] as JointLimitState[], outside: [] as string[], notes: [] as string[], weldThroat: 0, weldLeg: 0 };
  const dirAway = (m: TrussMember): { x: number; y: number } => {
    const other = nodes.get(m.start === node ? m.end : m.start)!;
    return unit(other.x - at.x, other.y - at.y);
  };
  if (webs.length === 0) {
    return { ...base, kind: 'n/a: no web here', status: 'na', notes: ['Chords meet or continue here with no web: a mitred or spliced chord weld, sized to develop the chord (assumed, not a Chapter K connection).'] };
  }
  const steelWebs = webs.filter((w) => run.ctx.members[w.id]?.steel);
  if (steelWebs.length !== webs.length) return { ...base, kind: 'n/a: not steel', status: 'na' };

  // The chord through the joint: two collinear chord pieces of the same role.
  let through: TrussMember[] | null = null;
  const chordDirs = chordMembers.map(dirAway);
  for (let i = 0; i < chordMembers.length && !through; i++) {
    for (let j = i + 1; j < chordMembers.length; j++) {
      if (chordMembers[i]!.role === chordMembers[j]!.role && chordDirs[i]!.x * chordDirs[j]!.x + chordDirs[i]!.y * chordDirs[j]!.y < COLLINEAR) {
        through = [chordMembers[i]!, chordMembers[j]!];
        break;
      }
    }
  }
  if (!through) {
    return {
      ...base,
      kind: 'n/a: chord does not run through',
      status: 'na',
      notes: ['The chord ends or bends here (heel, peak, tail): a mitred chord weld with the webs welded to it, not a Chapter K connection. The member strengths govern; the weld is assumed to develop the members.'],
    };
  }
  const chord = chordInfo(run, through);
  if (!chord) return { ...base, kind: 'n/a: not steel', status: 'na' };
  const chordLabel = nameOf(through[0]!).replace(/-.*/, '') + ' chord';
  const uc = chordDirs[chordMembers.indexOf(through[1]!)]!; // along the chord, from the joint toward the second piece
  let nc = { x: -uc.y, y: uc.x };
  const side = webs.reduce((a, w) => a + dirAway(w).x * nc.x + dirAway(w).y * nc.y, 0);
  if (side < 0) nc = { x: -nc.x, y: -nc.y };

  const branches: Branch[] = webs.map((w) => {
    const info = run.ctx.members[w.id]!;
    const sec = info.steel!.sec;
    const d = dirAway(w);
    const a = d.x * uc.x + d.y * uc.y;
    const n = d.x * nc.x + d.y * nc.y;
    const sin = Math.abs(n);
    const f = endForces(run, combo, w, node);
    return {
      member: w,
      info,
      name: nameOf(w),
      theta: Math.atan2(sin, Math.abs(a)),
      sin: Math.max(sin, 1e-9),
      xc: n > 1e-9 ? ((chord.H / 2) * a) / n : 0,
      half: sec.H / (2 * Math.max(sin, 1e-9)),
      P: f.N,
      Bb: sec.B,
      Hb: sec.H,
      tb: sec.t,
      Fyb: info.steel!.grade.Fy,
      Fub: info.steel!.grade.Fu,
    };
  });

  // Chord stress ratio U on the more compressed side, and the chord axial force for the shear interaction.
  let U = 0;
  let Pro = 0;
  for (const m of through) {
    const f = endForces(run, combo, m, node);
    Pro = Math.max(Pro, Math.abs(f.N));
    if (f.N < 0) {
      const Fc = FC_FACTOR * chord.Fy;
      U = Math.max(U, Math.abs(-f.N / (Fc * chord.A) + Math.abs(f.M) / (Fc * chord.S)) );
    }
  }
  const setup: Setup = { chord, branches, U, Pro };
  const weldThroat = Math.max(...branches.map((b) => weldThroatFactor(b.Fyb) * b.tb));
  const common = { ...base, chord: chordLabel, weldThroat, weldLeg: ceil16(weldThroat / 0.707) };

  // Pair opposite-sense branches into gapped K (N) connections; the rest are T or Y.
  const ordered = [...branches].sort((p, q) => p.xc - q.xc);
  const pairs: [Branch, Branch][] = [];
  const used = new Set<Branch>();
  for (let i = 0; i + 1 < ordered.length; i++) {
    const a = ordered[i]!;
    const b = ordered[i + 1]!;
    if (used.has(a) || used.has(b)) continue;
    // Neighbouring branches with opposite axial sense (one pulls, one pushes) form a K or N connection.
    if (Math.abs(a.P) > 1e-6 && Math.abs(b.P) > 1e-6 && Math.sign(a.P) !== Math.sign(b.P)) {
      pairs.push([a, b]);
      used.add(a);
      used.add(b);
    }
  }
  const single = ordered.filter((b) => !used.has(b));

  const all: JointLimitState[] = [];
  const outside: string[] = [];
  const notes: string[] = [];
  let doublerCures = false;
  let doubler: DoublerResult | undefined;
  let kind = pairs.length > 0 ? 'K gap' : 'T/Y';
  if (pairs.length > 0 && single.length > 0) kind = 'K gap + T/Y';

  const withDoubler = doublerSpec !== null;
  const faceFor = (): Face => (withDoubler ? { t: doublerSpec!.thickness, Fy: getPlateGrade(doublerSpec!.grade).Fy, B: chord.B } : { t: chord.t, Fy: chord.Fy, B: chord.B });
  const keep = (list: JointLimitState[], face: Face, bare: JointLimitState[]): JointLimitState[] => {
    // The plate is never worse than the bare chord (the plate-dependent limit states take the larger strength).
    void face;
    return list.map((ls) => {
      const b = bare.find((x) => x.name === ls.name && x.member === ls.member);
      return b && b.capacity > ls.capacity ? b : ls;
    });
  };
  const bareFace: Face = { t: chord.t, Fy: chord.Fy, B: chord.B };

  for (const [a, b] of pairs) {
    // Footprints on the chord face: the gap between the toes (negative = overlap).
    const left = a.xc < b.xc ? a : b;
    const right = left === a ? b : a;
    const gap = right.xc - right.half - (left.xc + left.half);
    const sub: Setup = { chord, branches: [a, b], U, Pro };
    if (gap < -1e-9) {
      outside.push(`${a.name} and ${b.name} overlap on the chord face (gap ${gap.toFixed(2)} in): an overlapped K connection, not implemented (Table K3.2A overlapped rows); choose smaller webs or space the web ends apart`);
      continue;
    }
    const betaEff = (a.Bb + a.Hb + b.Bb + b.Hb) / (4 * chord.B);
    const lim = limits(sub, 'K gap', gap, withDoubler);
    if (lim.doublerCures) doublerCures = true;
    // Above the gap range the connection is checked as two separate T or Y connections.
    const tooWide = gap > 1.5 * (1 - betaEff) * chord.B + 1e-9;
    if (lim.reasons.length > 0) {
      outside.push(...lim.reasons.map((r) => `${a.name}/${b.name}: ${r}`));
      continue;
    }
    if (tooWide) {
      notes.push(`${a.name} and ${b.name}: gap over 1.5 (1 - beta_eff) B, checked as two separate T/Y connections`);
      single.push(a, b);
      continue;
    }
    if (withDoubler && !doubler) doubler = doublerFor(doublerSpec!, setup, 'K gap', gap);
    const face = faceFor();
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const bare = kGapStrengths(sub, x, [y], bareFace, gap);
      const list = withDoubler ? keep(kGapStrengths(sub, x, [y], face, gap), face, bare) : bare;
      all.push(...list);
    }
    notes.push(`${a.name} and ${b.name}: gap ${gap.toFixed(2)} in, beta_eff ${betaEff.toFixed(2)}`);
  }
  // Branches that are not paired (alone, or several of the same sense) are each checked as a Y connection.
  for (const b of single) {
    const sub: Setup = { chord, branches: [b], U, Pro };
    const lim = limits(sub, 'T/Y', null, withDoubler);
    if (lim.reasons.length > 0) {
      outside.push(...lim.reasons);
      continue;
    }
    if (withDoubler && !doubler) doubler = doublerFor(doublerSpec!, setup, 'T/Y', null);
    const face = faceFor();
    const bare = tyStrengths(sub, b, bareFace);
    all.push(...(withDoubler ? keep(tyStrengths(sub, b, face), face, bare) : bare));
  }

  if (doubler) {
    // Weld of the plate to the chord: perimeter fillet, 0.6 FEXX (70 ksi), throat 0.707 w, Omega 2.0; carrying the branch forces.
    const w = doubler.weldLeg;
    const Lw = 2 * (doubler.length + doubler.width) - 4 * w;
    const Rn = 0.6 * 70 * 0.707 * w * Lw;
    const demand = branches.reduce((a, b) => a + Math.abs(b.P), 0);
    all.push({ name: 'plate-to-chord weld', ref: 'AISC 360 J2.4 (perimeter fillet, E70)', demand, capacity: Rn / OMEGA_WELD, ratio: demand / (Rn / OMEGA_WELD) });
    notes.push(...doubler.notes);
  }
  const worst = all.reduce<JointLimitState | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
  let status: JointStatus = 'ok';
  if (outside.length > 0 && all.length === 0) status = 'outside';
  else if (worst && worst.ratio > 1 + 1e-9) status = 'fail';
  if (outside.length > 0 && status === 'ok') status = 'outside';
  return {
    ...common,
    kind,
    status,
    ratio: worst?.ratio ?? 0,
    governing: worst ? `${worst.name}${worst.member ? ` (${worst.member})` : ''}` : '',
    limitStates: all,
    outside,
    notes,
    ...(doublerCures ? { doublerCures: true } : {}),
    ...(doubler ? { doubler } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Whole truss                                                         */
/* ------------------------------------------------------------------ */

/** True when the truss has welded steel joints. */
export function hasWeldedJoints(truss: TrussModel): boolean {
  return truss.joints.some((j) => j.connection === 'welded');
}

/** Checks of every welded joint of a steel truss under every combination. */
export function checkSteelJoints(run: AnalysisRun, truss: TrussModel, spec: SteelJointSpec = DEFAULT_STEEL_JOINT_SPEC): SteelJointChecks {
  const welded = truss.joints.filter((j) => j.connection === 'welded');
  const combos = run.combos.filter((c) => c.outcome.ok);
  const mode = spec.doubler.mode;
  // Per joint: does it get a doubler? 'all': yes; 'auto': when the bare joint fails (or is outside only for the gap range) under any combination.
  const wanted = new Map<string, boolean>();
  for (const j of welded) {
    if (mode === 'all') wanted.set(j.node, true);
    else if (mode === 'auto') {
      wanted.set(
        j.node,
        combos.some((c) => {
          const r = checkJoint(run, truss, c, j.node, null);
          return r.status === 'fail' || (r.status === 'outside' && r.doublerCures === true);
        }),
      );
    } else wanted.set(j.node, false);
  }
  const byCombo: Record<string, SteelJointCheck[]> = {};
  for (const c of combos) {
    byCombo[c.combo.id] = welded.map((j) => {
      const use = wanted.get(j.node) === true;
      const r = checkJoint(run, truss, c, j.node, use ? spec.doubler : null);
      if (use && r.doubler && mode === 'auto') r.doubler = { ...r.doubler, auto: true };
      return r;
    });
  }
  const envelope: (SteelJointCheck & { combo: string })[] = [];
  welded.forEach((_j, i) => {
    let worst: (SteelJointCheck & { combo: string }) | null = null;
    for (const c of combos) {
      const r = byCombo[c.combo.id]![i]!;
      const rank = (x: SteelJointCheck): number => (x.status === 'outside' ? 1e6 : x.ratio);
      if (!worst || rank(r) > rank(worst) + 1e-12) worst = { ...r, combo: c.combo.label };
    }
    if (worst) envelope.push(worst);
  });
  return { spec, byCombo, envelope };
}
