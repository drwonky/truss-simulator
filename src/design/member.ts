/**
 * Member design checks: ANSI/TPI 1-2014 Chapter 7 (member design procedures) with the NDS 2024
 * reference design values, ASD. Every factor below names its section.
 *
 * Adjusted design values (dry service, normal temperature, no incising; CM = Ct = Ci = 1):
 *   Fb* = Fb CD CF Cr Km        Ft' = Ft CD CF Cr        Fv' = Fv CD
 *   Fc* = Fc CD CF Cr           Fc' = Fc* CP (TPI 1 E7.3-3)   E'min = Emin Cr CT
 *   Fc,perp' = Fc,perp Cb       (CD does not apply to Fc,perp, E or Emin; TPI 1 6.4.1.2)
 * CD: the combination's load duration factor (TPI 1 Table 6.4-1, 6.4.1.4: shortest-duration load).
 * CF: size factor from the lumber data (NDS Supplement 4A; TPI 1 Table 6.3-1 notes keep size factors).
 * Cr: repetitive member increase, chords at 24 in or less with sheathing or ceiling attached:
 *     +15% on Fb, +10% on Fc, Ft and Emin (TPI 1 6.4.2.1(a)); webs are not repetitive members.
 * Km: bending capacity modification of compression chords (TPI 1 6.4.3, Table 6.4-2), at least 1.0
 *     (the standard says it is permitted) and at most 1.3.
 * CT: buckling stiffness factor of 2x4-and-smaller top chords with 3/8 in or thicker structural panel
 *     sheathing in combined bending and compression (TPI 1 6.4.5, E6.4-1; NDS 4.4.2):
 *     CT = 1 + 2300 L' / (k E), L' <= 96 in, k = 0.59 visually graded, 0.82 MSR. Top chords are assumed
 *     sheathed; bottom chords (ceiling board) and webs get CT = 1.
 *
 * Effective buckling lengths L' (TPI 1 7.2):
 *   chords in plane: L' = K L with K from E7.2-1 (adjacent chord stiffness), K >= 0.65, or 0.55 for
 *     interior panels of a chord spanning five or more panels; K >= 2.1 for overhang panels (sidesway);
 *   chords out of plane: braced by the sheathing (top) or ceiling (bottom), so only the in-plane
 *     slenderness is checked (7.3.5.2, note to Figure 7.2-1);
 *   webs: L' = 0.8 x web length, in plane (7.2.2.1) and out of plane (7.2.2.2, no lateral restraint).
 *   L'/d <= 50 for compression members (7.3.6).
 *
 * Stresses at every station along a member (axial N, moment M and shear V from the analysis):
 *   tension:      ft/Ft' + fb/Fb* <= 1 (E7.3-5) and fb - ft <= Fb' (E7.3-6)
 *   compression:  fc <= Fc' (E7.3-2) and (fc/Fc')^2 + fb / (Fb' (1 - fc/FcE)) <= 1 (E7.3-7, in plane)
 *                 at a panel point (a member end) Fc' = Fc* and the amplification [1 - fc/FcE] is 1 (7.3.2, 7.3.5.1)
 *   bending:      Fb' = Fb* (CL = 1): chords fully supported by sheathing or ceiling (7.3.3.4, 7.3.3.5)
 *   shear:        fv = 1.5 V / A <= Fv' (E7.3-8)
 * Not applied: the 30% heel panel point increase (7.3.3.6), out-of-plane bending, tapered heel shear.
 *
 * Steel (HSS) members take the same path with the AISC 360-22 ASD checks of ./steel (see steel/check.ts): the
 * context carries the steel strengths, `checkStress` evaluates E3/E7, F7, G4 and H1 instead of the NDS formulas, and
 * the load duration factor does not apply.
 */
import { getLumber, getLumberAdjustments, getLumberSizeFactor, getLumberValues, getSection } from '@/data';
import type { AnalysisRun, ComboResult, MemberInfo } from '@/analysis/types';
import type { ElementResult, MemberId, TrussModel } from '@/model/types';
import { COLLINEAR_DOT } from './bolted';
import { K_CHORD, K_OVERHANG, K_WEB_IN_PLANE, steelAdvisories, steelContext, steelGoverning, steelStress, type SteelContext } from './steel/check';

/** Column stability constant c for sawn lumber (TPI 1 E7.3-3). */
export const COLUMN_C = 0.8;
/** Maximum L'/d of a compression member (TPI 1 7.3.6). */
export const MAX_SLENDERNESS = 50;
/** Euler constant 0.822 (TPI 1 7.3.2). */
export const EULER_K = 0.822;
/** Largest bending capacity modification factor Km (TPI 1 Table 6.4-2). */
export const KM_MAX = 1.3;
/** Station positions this close (in) to a member end count as the panel point. */
const PANEL_TOL = 1e-6;

/** Nominal width (in) of a member's section, e.g. 4 for 2x4. */
export function nominalWidth(info: Pick<MemberInfo, 'section'>): number {
  const sec = getSection(info.section);
  return Number(sec.nominal.split('x')[1] ?? info.section.split('x')[1]);
}

/** Full set of adjusted values of a member under one load duration factor. */
export interface AdjustedValues {
  /** Fb with CD, CF and Cr (Km not yet applied), psi. */
  Fb: number;
  Ft: number;
  /** Fc* (CD, CF, Cr; without CP). */
  FcStar: number;
  Fv: number;
  /** Reference Fc,perp (no CD) before Cb. */
  FcPerp: number;
  /** Emin with Cr (CT not yet applied), psi. */
  Emin: number;
  CD: number;
  CFb: number;
  CFt: number;
  CFc: number;
  /** Cr on Fb and on Fc, Ft, Emin. */
  CrFb: number;
  CrOther: number;
}

function sizeFactor(lumber: string, width: number): ReturnType<typeof getLumberSizeFactor> {
  try {
    return getLumberSizeFactor(lumber, width);
  } catch {
    return null;
  }
}

/** Adjusted design values of a member (psi) for a load duration factor CD and truss spacing (in). */
export function adjustedValues(info: MemberInfo, spacing: number, CD: number): AdjustedValues {
  const width = nominalWidth(info);
  const v = getLumberValues(info.lumber, width);
  const cf = sizeFactor(info.lumber, width);
  const rep = getLumberAdjustments().trussChord.repetitive;
  const repetitive = info.role !== 'web' && spacing <= rep.maxSpacingIn;
  const CrFb = repetitive ? rep.Fb : 1;
  const CrOther = repetitive ? rep.Fc : 1;
  const CFb = cf?.Fb ?? 1;
  const CFt = cf?.Ft ?? 1;
  const CFc = cf?.Fc ?? 1;
  const adj = (base: number | null, factor: number): number => (base !== null && base > 0 ? base * factor : Infinity);
  return {
    Fb: adj(v.Fb, CD * CFb * CrFb),
    Ft: adj(v.Ft, CD * CFt * CrOther),
    FcStar: adj(v.Fc, CD * CFc * CrOther),
    Fv: adj(v.Fv, CD),
    FcPerp: adj(v.Fc_perp, 1),
    // Data without Emin (none today) falls back to 0.5 E, conservative next to the usual 0.52-0.58 E.
    Emin: (v.Emin !== null && v.Emin > 0 ? v.Emin : info.E * 0.5) * CrOther,
    CD,
    CFb,
    CFt,
    CFc,
    CrFb,
    CrOther,
  };
}

/* ------------------------------------------------------------------ */
/* Geometry: effective length factors and continuity                   */
/* ------------------------------------------------------------------ */

/** How a member sits in the truss (what the buckling length and Km depend on). */
export interface MemberGeom {
  /** In-plane effective length factor K of a chord panel (TPI 1 E7.2-1); unused for webs (0.8). Steel: K of AISC (1.0 chords, 0.9 webs, 2.1 overhang tips). */
  K: number;
  /** Steel: unbraced length for out-of-plane buckling, inches (chord: the bracing spacing; web: its length). */
  Lb?: number;
  /** The chord runs on through a panel point (a collinear neighbour): Table 6.4-2 rows 1 and 2 apply. */
  continuous: boolean;
}

/** Geometry used when nothing is known: K = 1, not continuous. */
export const PLAIN_GEOM: MemberGeom = { K: 1, continuous: false };

/** TPI 1 equation E7.2-1. Na and Nb are the stiffness ratios of the adjacent chords (0 when there is none). */
export function effectiveLengthFactor(Na: number, Nb: number): number {
  const p2 = Math.PI ** 2;
  return Math.sqrt(((p2 + 2 * Na) * (p2 + 2 * Nb)) / ((p2 + 4 * Na) * (p2 + 4 * Nb)));
}

/** In-plane geometry of every member of a truss (chords: K by E7.2-1, overhang panels, continuity). */
export function memberGeometry(run: AnalysisRun, truss: TrussModel): Record<MemberId, MemberGeom> {
  const f = getLumberAdjustments().trussChord.chordEffectiveLength;
  const nodes = new Map(truss.nodes.map((n) => [n.id, n]));
  const supports = new Set(truss.supports.map((s) => s.node));
  const dir = (m: { start: string; end: string }, from: string): { x: number; y: number } => {
    const a = nodes.get(from)!;
    const b = nodes.get(from === m.start ? m.end : m.start)!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  };
  const touching = (node: string): typeof truss.members => truss.members.filter((m) => m.start === node || m.end === node);
  /** The same-role chord neighbour of `m` at `node`, preferring the most collinear one. */
  const adjacent = (m: (typeof truss.members)[number], node: string): { member: (typeof truss.members)[number]; dot: number } | null => {
    const u = dir(m, node);
    let best: { member: (typeof truss.members)[number]; dot: number } | null = null;
    for (const o of touching(node)) {
      if (o.id === m.id || o.role !== m.role) continue;
      const v = dir(o, node);
      const dot = u.x * v.x + u.y * v.y;
      if (!best || dot < best.dot) best = { member: o, dot };
    }
    return best;
  };
  const stiffness = (m: { id: string }): number => {
    const i = run.ctx.members[m.id]!;
    return (i.E * i.I) / i.length;
  };
  /** Number of panels of the chord chain through `m` (both directions). */
  const chainLength = (m: (typeof truss.members)[number]): number => {
    const seen = new Set<string>([m.id]);
    const walk = (cur: (typeof truss.members)[number], node: string): void => {
      const a = adjacent(cur, node);
      if (!a || seen.has(a.member.id)) return;
      seen.add(a.member.id);
      walk(a.member, a.member.start === node ? a.member.end : a.member.start);
    };
    walk(m, m.start);
    walk(m, m.end);
    return seen.size;
  };
  const out: Record<MemberId, MemberGeom> = {};
  const steelBrace = { braceTop: truss.steel?.braceTop ?? 24, braceBottom: truss.steel?.braceBottom ?? 120 };
  for (const m of truss.members) {
    const mi = run.ctx.members[m.id]!;
    if (mi.steel) {
      const free = [m.start, m.end].some((n) => touching(n).length === 1 && !supports.has(n));
      const sides = [m.start, m.end].map((n) => adjacent(m, n));
      const brace = m.role === 'topChord' ? steelBrace.braceTop : steelBrace.braceBottom;
      out[m.id] = {
        K: m.role === 'web' ? K_WEB_IN_PLANE : free ? K_OVERHANG : K_CHORD,
        Lb: m.role === 'web' ? mi.length : brace,
        continuous: sides.some((s) => s !== null && s.dot < COLLINEAR_DOT),
      };
      continue;
    }
    if (m.role === 'web') {
      out[m.id] = { K: f.webFactor, continuous: false };
      continue;
    }
    const sides = [m.start, m.end].map((n) => adjacent(m, n));
    const Nt = stiffness(m);
    const [a, b] = sides.map((s) => (s ? (4 * stiffness(s.member)) / Nt : 0)) as [number, number];
    let K = effectiveLengthFactor(a, b);
    const interior = sides[0] !== null && sides[1] !== null && chainLength(m) >= f.interiorPanels;
    K = Math.max(K, interior ? f.minKInteriorContinuous : f.minK);
    // An overhang tip (a free end that is not a support) is subject to sidesway (7.2.1.2).
    const free = [m.start, m.end].some((n) => touching(n).length === 1 && !supports.has(n));
    if (free) K = Math.max(K, f.overhangK);
    out[m.id] = { K, continuous: sides.some((s) => s !== null && s.dot < COLLINEAR_DOT) };
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Stability, CT, Km                                                   */
/* ------------------------------------------------------------------ */

/** Column stability factor CP from FcE and Fc* (TPI 1 E7.3-3, c = 0.8). */
export function columnStabilityFactor(FcE: number, FcStar: number, c: number = COLUMN_C): number {
  if (!Number.isFinite(FcStar) || !Number.isFinite(FcE)) return 1;
  const a = FcE / FcStar;
  const t = (1 + a) / (2 * c);
  return t - Math.sqrt(Math.max(0, t * t - a / c));
}

/** FcE = 0.822 E'min / (L'/d)^2. */
export const criticalBucklingStress = (Emin: number, slenderness: number): number =>
  slenderness > 0 ? (EULER_K * Emin) / slenderness ** 2 : Infinity;

/** Buckling stiffness factor CT (TPI 1 E6.4-1) for a sheathed 2x4-or-smaller top chord; 1 otherwise. */
export function bucklingStiffnessFactor(info: MemberInfo, effectiveLength: number, applies: boolean): number {
  const f = getLumberAdjustments().trussChord.bucklingStiffness;
  if (!applies || info.role !== 'topChord' || nominalWidth(info) > f.maxNominalWidthIn) return 1;
  const machine = /machine stress rated/i.test(getLumber(info.lumber).species);
  const k = machine ? f.kMachine : f.kVisual;
  return 1 + (f.KM * Math.min(effectiveLength, f.maxEffectiveLengthIn)) / (k * info.E);
}

/** Bending capacity modification factor Km (TPI 1 Table 6.4-2), between 1 and 1.3. */
export function bendingModification(Lp: number, d: number, M1: number, M2: number, continuous: boolean): number {
  const slender = (Lp / d) ** (-1 / 6);
  const r = Math.abs(M2) > 1e-9 ? M1 / M2 : Number.NaN;
  let km: number;
  if (continuous && r >= 1 && r <= 3) km = (1.31 + 0.12 * r) * slender;
  else if (continuous && r >= -1 && r < 1) km = (2.2 - 0.53 * r - 0.64 * r * r + 0.41 * r ** 3) * slender;
  else km = 1.67 * slender;
  return Math.max(1, Math.min(KM_MAX, km));
}

/** Everything a stress check needs about one member under one combination. */
export interface MemberContext {
  /** Steel member: the AISC strengths (the wood fields below then hold the allowable stresses for display). */
  steel?: SteelContext;
  vals: AdjustedValues;
  /** L' (in) and L'/d (the larger axis for webs). */
  effectiveLength: number;
  slenderness: number;
  CT: number;
  /** E'min = Emin Cr CT, psi. */
  Emin: number;
  /** Critical stress of the controlling axis and of the in-plane axis (bending), psi. */
  FcE: number;
  FcE1: number;
  CP: number;
  /** Fb* with Km, psi. */
  Fb: number;
  Km: number;
}

/** A station of a member: position along it, axial force (+ tension), moment (+ sagging) and shear. */
export interface Station {
  s: number;
  N: number;
  M: number;
  V: number;
}

/** What the stations of a member say about the check conditions: compression + bending (CT) and Km. */
export function demand(info: MemberInfo, geom: MemberGeom, stations: Station[]): { ct: boolean; Km: number } {
  if (info.steel) return { ct: false, Km: 1 };
  const compressed = stations.some((p) => p.N < -1e-9);
  const bent = stations.some((p) => Math.abs(p.M) > 1e-9);
  let Km = 1;
  if (info.role !== 'web' && stations.length > 0) {
    const meanN = stations.reduce((a, p) => a + p.N, 0) / stations.length;
    if (meanN < 0) {
      const ends = stations.filter((p) => isPanelPoint(info, p.s));
      const big = (l: Station[]): Station | undefined => l.reduce<Station | undefined>((a, p) => (!a || Math.abs(p.M) > Math.abs(a.M) ? p : a), undefined);
      const m2 = big(ends);
      const m1 = betweenPanelPointsMoment(info, stations);
      if (m1 !== undefined) Km = bendingModification(info.length, info.d, m1, m2?.M ?? 0, geom.continuous);
    }
  }
  return { ct: compressed && bent, Km };
}

/**
 * M1 of Table 6.4-2: the largest moment between the panel points, not counting the panel points
 * themselves: the largest local extremum of M(x) inside the member (where the shear is zero). A panel
 * whose moment only runs monotonically from one end to the other takes the moment at mid-length.
 */
export function betweenPanelPointsMoment(info: Pick<MemberInfo, 'length'>, stations: Station[]): number | undefined {
  const sorted = [...stations].sort((a, b) => a.s - b.s);
  const inner = sorted.filter((p) => !isPanelPoint(info, p.s));
  if (inner.length === 0) return undefined;
  let best: Station | undefined;
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i]!;
    if (isPanelPoint(info, p.s)) continue;
    const a = sorted[i - 1];
    const b = sorted[i + 1];
    if (!a || !b) continue;
    const peak = (p.M >= a.M && p.M >= b.M) || (p.M <= a.M && p.M <= b.M);
    if (peak && (!best || Math.abs(p.M) > Math.abs(best.M))) best = p;
  }
  if (best) return best.M;
  const mid = info.length / 2;
  return inner.reduce((a, p) => (Math.abs(p.s - mid) < Math.abs(a.s - mid) ? p : a)).M;
}

export function isPanelPoint(info: Pick<MemberInfo, 'length'>, s: number): boolean {
  return s <= PANEL_TOL || s >= info.length - PANEL_TOL;
}

/** Adjusted values, buckling and bending capacities of a member for one combination. */
export function memberContext(
  info: MemberInfo,
  spacing: number,
  CD: number,
  geom: MemberGeom,
  cond: { ct: boolean; Km: number },
): MemberContext {
  if (info.steel) return steelMemberContext(info, geom);
  const vals = adjustedValues(info, spacing, CD);
  const web = info.role === 'web';
  const effectiveLength = geom.K * info.length;
  const inPlane = effectiveLength / info.d;
  const outOfPlane = web ? effectiveLength / info.b : 0;
  const slenderness = Math.max(inPlane, outOfPlane);
  const CT = bucklingStiffnessFactor(info, effectiveLength, cond.ct);
  const Emin = vals.Emin * CT;
  const FcE = criticalBucklingStress(Emin, slenderness);
  return {
    vals,
    effectiveLength,
    slenderness,
    CT,
    Emin,
    FcE,
    FcE1: criticalBucklingStress(Emin, inPlane),
    CP: columnStabilityFactor(FcE, vals.FcStar),
    Fb: vals.Fb * cond.Km,
    Km: cond.Km,
  };
}

/** The context of a steel member: the AISC strengths, and the allowable stresses (psi) in the wood-shaped fields for display. */
function steelMemberContext(info: MemberInfo, geom: MemberGeom): MemberContext {
  const sc = steelContext(info.steel!, info.length, geom.K, geom.Lb ?? info.length);
  const sec = info.steel!.sec;
  return {
    steel: sc,
    vals: {
      Fb: sc.Mc / sec.Sx,
      Ft: sc.Pt / sec.A,
      FcStar: sc.Pc / sec.A,
      Fv: sc.Vc / sc.shear.Aw,
      FcPerp: Infinity,
      Emin: info.E,
      CD: 1,
      CFb: 1,
      CFt: 1,
      CFc: 1,
      CrFb: 1,
      CrOther: 1,
    },
    effectiveLength: Math.max(sc.KLx, sc.KLy),
    slenderness: sc.compression.KLr,
    CT: 1,
    Emin: info.E,
    FcE: sc.compression.Fe * 1000,
    FcE1: ((Math.PI ** 2 * info.E) / (sc.KLx / sec.rx) ** 2),
    CP: sc.compression.Fcr / info.steel!.grade.Fy,
    Fb: sc.Mc / sec.Sx,
    Km: 1,
  };
}

/* ------------------------------------------------------------------ */
/* Check of one stress state                                           */
/* ------------------------------------------------------------------ */

/** What limits a member, in plain words. */
export type MemberMode =
  | 'tension'
  | 'tension + bending'
  | 'compression'
  | 'compression + bending'
  | 'bending'
  | 'shear'
  | 'slenderness';

export interface StressRatios {
  /** Tension ratio ft/Ft' (0 when in compression). */
  tension: number;
  /** Compression ratio fc/Fc' (0 when in tension). */
  compression: number;
  /** Bending ratio fb/Fb*. */
  bending: number;
  /** Combined axial + bending (the CSI at this station). */
  combined: number;
  /** Shear ratio fv/Fv'. */
  shear: number;
}

/** Stress ratios of one stress state: N (lb, + tension), M (in-lb), V (lb); `panelPoint`: at a member end. */
export function checkStress(
  info: MemberInfo,
  ctx: MemberContext,
  N: number,
  M: number,
  V: number,
  panelPoint = false,
): StressRatios & { mode: MemberMode } {
  if (ctx.steel) {
    const r = steelStress(ctx.steel, N, M, V, panelPoint);
    const mode: MemberMode = r.shear > r.combined ? 'shear' : N > 0 ? (r.bending > 0.25 * r.combined ? 'tension + bending' : 'tension') : N < 0 ? (r.bending > 0.25 * r.combined ? 'compression + bending' : 'compression') : 'bending';
    return { tension: r.tension, compression: r.compression, bending: r.bending, combined: r.combined, shear: r.shear, mode };
  }
  const { vals } = ctx;
  const fa = N / info.A;
  const fb = Math.abs(M) / info.S;
  const fv = (1.5 * Math.abs(V)) / info.A;
  const bending = fb / ctx.Fb;
  const shear = fv / vals.Fv;
  let tension = 0;
  let compression = 0;
  let combined = bending;
  let mode: MemberMode = 'bending';
  if (fa > 0) {
    tension = fa / vals.Ft;
    // E7.3-5 and E7.3-6.
    combined = Math.max(tension + bending, (fb - fa) / ctx.Fb);
    mode = bending > 1e-9 && bending >= tension * 0.25 ? 'tension + bending' : 'tension';
  } else if (fa < 0) {
    const fc = -fa;
    compression = fc / (vals.FcStar * ctx.CP);
    let bendTerm: number;
    let axialTerm: number;
    if (panelPoint) {
      // At a panel point Fc' = Fc* and the amplification is 1 (TPI 1 7.3.2, 7.3.5.1).
      axialTerm = (fc / vals.FcStar) ** 2;
      bendTerm = bending;
    } else {
      axialTerm = compression ** 2;
      const amp = 1 - fc / ctx.FcE1;
      bendTerm = amp > 0 ? bending / amp : bending > 0 ? Infinity : 0;
    }
    // E7.3-2 (fc <= Fc') and E7.3-7 (in plane).
    combined = Math.max(compression, axialTerm + bendTerm);
    mode = bendTerm >= axialTerm * 0.25 && bendTerm > 0 ? 'compression + bending' : 'compression';
  }
  return { tension, compression, bending, combined, shear, mode };
}

/** Largest of the axial + bending ratio and the shear ratio of a state scaled by the load factor `lambda`. */
function scaledRatio(info: MemberInfo, ctx: MemberContext, st: Station, lambda: number): number {
  const r = checkStress(info, ctx, st.N * lambda, st.M * lambda, st.V * lambda, isPanelPoint(info, st.s));
  return Math.max(r.combined, r.shear);
}

/** Load factor at which a stress state (at full load) reaches use = 1; stresses scale with the load. */
export function failureLoadFactor(info: MemberInfo, ctx: MemberContext, st: Station): number {
  if (Math.abs(st.N) < 1e-12 && Math.abs(st.M) < 1e-12 && Math.abs(st.V) < 1e-12) return Infinity;
  let lo = 0;
  let hi = 1;
  while (scaledRatio(info, ctx, st, hi) < 1) {
    lo = hi;
    hi *= 2;
    if (hi > 1e9) return Infinity;
  }
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (scaledRatio(info, ctx, st, mid) < 1) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/* ------------------------------------------------------------------ */
/* Member checks of a whole run                                        */
/* ------------------------------------------------------------------ */

/** The check of one member under one load combination. */
export interface MemberComboCheck {
  member: MemberId;
  combo: string;
  comboLabel: string;
  CD: number;
  /** Largest stresses along the member, psi. */
  fc: number;
  ft: number;
  fb: number;
  fv: number;
  /** Adjusted allowables used, psi (Fc is Fc' with CP; Fb is Fb* with Km). */
  Ft: number;
  Fc: number;
  Fb: number;
  Fv: number;
  FcE: number;
  CP: number;
  /** L' (in), L'/d (larger axis), and the factors K, CT and Km used. */
  effectiveLength: number;
  slenderness: number;
  K: number;
  CT: number;
  Km: number;
  /** Combined stress index: the largest of the axial + bending interactions along the member. */
  csi: number;
  /** Where along the member (inches from its start) the combined index is largest. */
  at: number;
  /** Shear ratio fv/Fv'. */
  shearRatio: number;
  /** Largest of csi, shear ratio and (for compression members) the slenderness check (L'/d over 50 gives > 1). */
  ratio: number;
  /** Which check gives `ratio`. */
  mode: MemberMode;
  ok: boolean;
  /** The member is in compression somewhere (the slenderness limit applies). */
  compressed: boolean;
  /** Steel members: the AISC check that governs, its section, and slenderness advisories. */
  steel?: { governing: string; section: string; advisories: string[]; KLr: number };
}

/** The governing check of a member over all combinations. */
export interface MemberCheck extends MemberComboCheck {
  /** Name shown to the user (C2-3, W1-7). */
  name: string;
  role: MemberInfo['role'];
  section: string;
  /** Lumber record id of this member. */
  lumber: string;
  length: number;
}

/** Stations of a member from its element results (positions along the whole member). */
export function memberStations(els: { el: ElementResult; s0: number }[]): Station[] {
  const out: Station[] = [];
  for (const { el, s0 } of els) {
    for (const p of el.stations) out.push({ s: s0 + p.x, N: p.N, M: p.M, V: p.V });
  }
  return out;
}

/** Check one member under one combination from its element results. */
export function checkMemberCombo(
  info: MemberInfo,
  spacing: number,
  combo: ComboResult,
  els: { el: ElementResult; s0: number }[],
  geom: MemberGeom = PLAIN_GEOM,
): MemberComboCheck {
  const stations = memberStations(els);
  // Element end values count too (stations may not sit exactly at the ends).
  const all: Station[] = [...stations];
  for (const { el, s0 } of els) {
    all.push({ s: s0, N: el.axialI, M: el.momentI, V: el.shearI }, { s: s0 + el.length, N: el.axialJ, M: el.momentJ, V: el.shearJ });
  }
  const ctx = memberContext(info, spacing, combo.combo.CD, geom, demand(info, geom, stations));
  let best: (StressRatios & { mode: MemberMode }) | null = null;
  let at = 0;
  let fc = 0;
  let ft = 0;
  let fb = 0;
  let fv = 0;
  let shearRatio = 0;
  let compressed = false;
  let tensioned = false;
  let bestN = 0;
  for (const p of all) {
    const r = checkStress(info, ctx, p.N, p.M, p.V, isPanelPoint(info, p.s));
    fc = Math.max(fc, p.N < 0 ? -p.N / info.A : 0);
    ft = Math.max(ft, p.N > 0 ? p.N / info.A : 0);
    fb = Math.max(fb, Math.abs(p.M) / info.S);
    fv = Math.max(fv, ctx.steel ? Math.abs(p.V) / ctx.steel.shear.Aw : (1.5 * Math.abs(p.V)) / info.A);
    shearRatio = Math.max(shearRatio, r.shear);
    if (p.N < -1e-9) compressed = true;
    if (p.N > 1e-9) tensioned = true;
    if (!best || r.combined > best.combined + 1e-12) {
      best = r;
      at = p.s;
      bestN = p.N;
    }
  }
  const b: StressRatios & { mode: MemberMode } = best ?? { tension: 0, compression: 0, bending: 0, combined: 0, shear: 0, mode: 'bending' };
  // Steel: the slenderness limits are advisory (AISC 360 E2, D1 user notes), not a strength check.
  const slendernessRatio = !ctx.steel && compressed && ctx.slenderness > MAX_SLENDERNESS ? ctx.slenderness / MAX_SLENDERNESS : 0;
  let ratio = b.combined;
  let mode: MemberMode = b.mode;
  if (shearRatio > ratio) {
    ratio = shearRatio;
    mode = 'shear';
  }
  if (slendernessRatio > ratio) {
    ratio = slendernessRatio;
    mode = 'slenderness';
  }
  return {
    member: info.member,
    combo: combo.combo.id,
    comboLabel: combo.combo.label,
    CD: combo.combo.CD,
    fc,
    ft,
    fb,
    fv,
    Ft: ctx.vals.Ft,
    Fc: ctx.vals.FcStar * ctx.CP,
    Fb: ctx.Fb,
    Fv: ctx.vals.Fv,
    FcE: ctx.FcE,
    CP: ctx.CP,
    effectiveLength: ctx.effectiveLength,
    slenderness: ctx.slenderness,
    K: geom.K,
    CT: ctx.CT,
    Km: ctx.Km,
    csi: b.combined,
    at,
    shearRatio,
    ratio,
    mode,
    ok: ratio <= 1 + 1e-9,
    compressed,
    ...(ctx.steel ? { steel: steelDetail(ctx.steel, b, bestN, shearRatio > b.combined, compressed, tensioned) } : {}),
  };
}

function steelDetail(sc: SteelContext, b: StressRatios, N: number, shearGoverns: boolean, compressed: boolean, tensioned: boolean): NonNullable<MemberComboCheck['steel']> {
  const r = { tension: b.tension, compression: b.compression, bending: b.bending, combined: shearGoverns ? 0 : b.combined, shear: b.shear, equation: (b.combined > 0 ? interactionName(sc, N) : '') as '' | 'H1-1a' | 'H1-1b' };
  const g = steelGoverning(sc, r, N);
  return { governing: g.label, section: g.section, advisories: steelAdvisories(sc, compressed, tensioned), KLr: sc.compression.KLr };
}

/** H1-1a or H1-1b: which interaction equation applies to the demand-to-capacity ratio of the governing station. */
function interactionName(sc: SteelContext, N: number): 'H1-1a' | 'H1-1b' {
  const ratio = N < 0 ? -N / sc.Pc : N / sc.Pt;
  return ratio >= 0.2 ? 'H1-1a' : 'H1-1b';
}

export interface MemberChecks {
  /** Governing check per member (the combination with the highest use), in truss member order. */
  envelope: MemberCheck[];
  /** All combination checks per combination id. */
  byCombo: Record<string, MemberComboCheck[]>;
}

/** Member checks for every solved combination, and per member the governing one. */
export function checkMembers(run: AnalysisRun, truss: TrussModel = run.ctx.truss): MemberChecks {
  const geom = memberGeometry(run, truss);
  const byCombo: Record<string, MemberComboCheck[]> = {};
  for (const combo of run.combos) {
    if (!combo.outcome.ok) continue;
    const groups: Record<string, { el: ElementResult; s0: number }[]> = {};
    for (const e of combo.outcome.elements) {
      (groups[e.member] ??= []).push({ el: e, s0: run.ctx.elements[e.element]?.sStart ?? 0 });
    }
    byCombo[combo.combo.id] = truss.members.map((m) =>
      checkMemberCombo(run.ctx.members[m.id]!, truss.spacing, combo, groups[m.id] ?? [], geom[m.id] ?? PLAIN_GEOM),
    );
  }
  const envelope: MemberCheck[] = [];
  for (const [i, m] of truss.members.entries()) {
    // The heel stub is part of the heel joint (see TrussMember.heelStub): analysed, not checked as a member.
    if (m.heelStub) continue;
    let worst: MemberComboCheck | null = null;
    for (const list of Object.values(byCombo)) {
      const c = list[i]!;
      if (!worst || c.ratio > worst.ratio + 1e-12) worst = c;
    }
    if (!worst) continue;
    const info = run.ctx.members[m.id]!;
    envelope.push({ ...worst, name: m.name ?? m.id, role: info.role, section: info.section, lumber: info.lumber, length: info.length });
  }
  return { envelope, byCombo };
}
