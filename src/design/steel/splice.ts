/**
 * Fabricated weld splice of a steel tube chord that is longer than the stock bar (pure; kips, in, ksi inside, lb and in-lb at the edges).
 *
 * Detail: the two tube segments are butted at a square cut and welded; a plate is lapped over the joint on each side face of the
 * tube (two side plates, depth = the flat of the face, H - 4t for the 2t outside corner radius used by the section properties), and
 * one short bar on the chord edge away from the webs (the bottom face of a bottom chord, the top face of a top chord), width = the
 * flat of that face, B - 4t. All three have the same thickness and length and are fillet welded to the tube on both long edges and
 * on the free end (the edges that lie on the joint line are not welded: the perimeter minus the gap).
 *
 * Checks (AISC 360-22 ASD, the plates carry everything; the butt weld and the tube ends are not credited, conservative):
 *   tension yielding D2(a) Fy Ag / 1.67, tension rupture D2(b) Fu Ae / 2.00 (Ae = Ag: no holes),
 *   compression J4.4 Fy Ag / 1.67 (the plates are short and braced by the tube; bearing of the butted tube ends is not relied on),
 *   bending Fy S / 1.67 on the plate group, combined N / Nallow + M / Mallow <= 1,
 *   fillet welds J2.4: Rn = 0.60 FEXX (0.707 w) l, Omega 2.00, E70XX, l = weld length on one side of the joint (J2.4 minimum size
 *   by the thinner part joined, J2.2b maximum by the plate edge), force on the weld |N| + |M| / (H - t).
 */
import { getPlateGrade } from '@/steel/grades';

export const SPLICE_PLATE_THICKNESSES = [0.125, 0.1875, 0.25, 0.3125, 0.375, 0.5] as const;
export const OMEGA_SPLICE_YIELD = 1.67;
export const OMEGA_SPLICE_RUPTURE = 2.0;
export const OMEGA_SPLICE_WELD = 2.0;
export const FEXX = 70;
const PLATE_PCF = 490;

export interface SpliceSpec {
  enabled: boolean;
  /** Plate thickness, in, or null for automatic (tube nominal wall rounded up to a standard plate, at least 3/16). */
  thickness: number | null;
  /** Plate grade id. */
  grade: string;
}

export const DEFAULT_SPLICE_SPEC: SpliceSpec = { enabled: true, thickness: null, grade: 'a36' };

/** Plate thickness: the requested one, or the tube wall rounded up to a standard plate thickness (3/16 in at least). */
export function splicePlateThickness(tNom: number, requested: number | null): number {
  if (requested !== null && requested > 0) return requested;
  const up = SPLICE_PLATE_THICKNESSES.find((p) => p >= tNom - 1e-9) ?? SPLICE_PLATE_THICKNESSES[SPLICE_PLATE_THICKNESSES.length - 1]!;
  return Math.max(0.1875, up);
}

export interface SplicePlate {
  label: string;
  qty: number;
  thickness: number;
  width: number;
  length: number;
  weightLb: number;
}

export interface SpliceGeometry {
  H: number;
  B: number;
  t: number;
  tp: number;
  /** Side plate depth (flat of the tube side face) and edge bar width, in. */
  dp: number;
  bb: number;
  /** Length of each plate, centred on the joint, in. */
  Lp: number;
  /** Area of the plate group, in2. */
  A: number;
  /** Elastic section modulus of the plate group (smaller extreme fibre), in3. */
  S: number;
  plates: SplicePlate[];
  weightLb: number;
}

export function spliceGeometry(H: number, B: number, t: number, tp: number, Lp: number): SpliceGeometry {
  const dp = Math.max(0.25, H - 4 * t);
  const bb = Math.max(0.25, B - 4 * t);
  const Aside = tp * dp;
  const Abar = tp * bb;
  const A = 2 * Aside + Abar;
  const yb = -(H / 2 + tp / 2);
  const yc = (Abar * yb) / A;
  const I = (2 * tp * dp ** 3) / 12 + 2 * Aside * yc ** 2 + (bb * tp ** 3) / 12 + Abar * (yb - yc) ** 2;
  const c = Math.max(dp / 2 - yc, yc + (H / 2 + tp));
  const w = (width: number): number => (tp * width * Lp * PLATE_PCF) / 1728;
  return {
    H, B, t, tp, dp, bb, Lp, A, S: I / c,
    plates: [
      { label: 'Side plate (each face of the tube)', qty: 2, thickness: tp, width: dp, length: Lp, weightLb: w(dp) },
      { label: 'Edge bar (face away from the webs)', qty: 1, thickness: tp, width: bb, length: Lp, weightLb: w(bb) },
    ],
    weightLb: 2 * w(dp) + w(bb),
  };
}

const floor16 = (v: number): number => Math.floor(v * 16 + 1e-9) / 16;

/** Fillet weld size, in: J2.4 minimum for the thinner part; J2.2b maximum on the plate edge; not more than the tube wall (no burn through), at least the minimum. */
export function spliceWeldSize(tp: number, tTube: number): { w: number; min: number; max: number } {
  const thin = Math.min(tp, tTube);
  const min = thin <= 0.25 ? 0.125 : thin <= 0.5 ? 0.1875 : thin <= 0.75 ? 0.25 : 0.3125;
  const max = tp < 0.25 ? tp : tp - 0.0625;
  const w = Math.max(min, Math.min(floor16(max), floor16(tTube)));
  return { w, min, max };
}

/** Length of fillet weld on one side of the joint, in: two long edges (Lp / 2) and the free end of each of the three plates. */
export function spliceWeldLength(g: SpliceGeometry): number {
  return 3 * g.Lp + 2 * g.dp + g.bb;
}

export interface SpliceDemand {
  combo: string;
  /** Axial force, lb (+ tension). */
  N: number;
  /** Bending moment, in-lb (sign irrelevant). */
  M: number;
  /** Load duration factor of the combination (wood splices). */
  CD?: number;
}

export interface SpliceRatios {
  combo: string;
  N: number;
  M: number;
  tensionYield: number;
  tensionRupture: number;
  compression: number;
  bending: number;
  interaction: number;
  weld: number;
  /** The largest of the ratios. */
  ratio: number;
  governing: string;
}

export interface SpliceCapacities {
  /** lb, in-lb */
  tensionYield: number;
  tensionRupture: number;
  compression: number;
  moment: number;
  weld: number;
  weldSize: number;
  weldMin: number;
  weldMax: number;
  weldLength: number;
}

export function spliceCapacities(g: SpliceGeometry, gradeId: string): SpliceCapacities {
  const gr = getPlateGrade(gradeId);
  const ws = spliceWeldSize(g.tp, g.t);
  const lw = spliceWeldLength(g);
  return {
    tensionYield: (gr.Fy * g.A * 1000) / OMEGA_SPLICE_YIELD,
    tensionRupture: (gr.Fu * g.A * 1000) / OMEGA_SPLICE_RUPTURE,
    compression: (gr.Fy * g.A * 1000) / OMEGA_SPLICE_YIELD,
    moment: (gr.Fy * g.S * 1000) / OMEGA_SPLICE_YIELD,
    weld: (0.6 * FEXX * 0.707 * ws.w * lw * 1000) / OMEGA_SPLICE_WELD,
    weldSize: ws.w,
    weldMin: ws.min,
    weldMax: ws.max,
    weldLength: lw,
  };
}

export function spliceRatios(g: SpliceGeometry, cap: SpliceCapacities, d: SpliceDemand): SpliceRatios {
  const N = d.N;
  const M = Math.abs(d.M);
  const tensionYield = N > 0 ? N / cap.tensionYield : 0;
  const tensionRupture = N > 0 ? N / cap.tensionRupture : 0;
  const compression = N < 0 ? -N / cap.compression : 0;
  const bending = M / cap.moment;
  const interaction = (Math.abs(N) / (N >= 0 ? Math.min(cap.tensionYield, cap.tensionRupture) : cap.compression)) + bending;
  const weld = (Math.abs(N) + M / Math.max(0.1, g.H - g.t)) / cap.weld;
  const all: [string, number][] = [
    [N > 0 ? 'plate tension yielding (D2)' : 'plate compression (J4.4)', Math.max(tensionYield, compression)],
    ['plate tension rupture (D2)', tensionRupture],
    ['plate bending', bending],
    ['axial + bending on the plates', interaction],
    ['fillet welds (J2.4)', weld],
  ];
  const worst = all.reduce((a, b) => (b[1] > a[1] ? b : a));
  return { combo: d.combo, N, M, tensionYield, tensionRupture, compression, bending, interaction, weld, ratio: worst[1], governing: worst[0] };
}

/** The worst combination (largest ratio). */
export function worstSplice(g: SpliceGeometry, cap: SpliceCapacities, demands: readonly SpliceDemand[]): SpliceRatios {
  let w: SpliceRatios | null = null;
  for (const d of demands) {
    const r = spliceRatios(g, cap, d);
    if (!w || r.ratio > w.ratio + 1e-12) w = r;
  }
  return w ?? spliceRatios(g, cap, { combo: '', N: 0, M: 0 });
}
