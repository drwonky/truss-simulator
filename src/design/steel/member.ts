/**
 * Steel member strengths, ANSI/AISC 360-22 (Specification for Structural Steel Buildings), ASD, for
 * rectangular and square HSS. Section numbers are those of the 2022 Specification. Units here: kips, in, ksi.
 *
 *  D2   tension: yielding Pn = Fy Ag (Omega 1.67), rupture Pn = Fu Ae (Omega 2.00), Ae = Ag (U = 1: the members
 *       are welded all round, no holes, no shear lag)
 *  E3   flexural buckling, Fe = pi^2 E / (KL/r)^2, Fcr = 0.658^(Fy/Fe) Fy for Fy/Fe <= 2.25, else 0.877 Fe
 *  E7   slender walls (b/t over 1.40 sqrt(E/Fy), Table B4.1a case 6): effective width
 *       be = b (1 - c1 sqrt(Fel/Fcr)) sqrt(Fel/Fcr) with Fel = (c2 lambda_r / lambda)^2 Fy, c1 = 0.20, c2 = 1.38
 *       (Table E7.1, walls of rectangular HSS); Pn = Fcr Ae (Omega 1.67)
 *  F7   rectangular HSS in flexure about the major axis: yielding Mp = Fy Zx; flange local buckling (F7.2,
 *       compact 1.12 sqrt(E/Fy), slender 1.40 sqrt(E/Fy), slender flange Mn = Fy Seff with
 *       be = 1.92 t sqrt(E/Fy) [1 - 0.38/(b/t) sqrt(E/Fy)]); web local buckling (F7.3, 2.42 and 5.70 sqrt(E/Fy));
 *       lateral-torsional buckling (F7.4, Cb = 1); Omega 1.67
 *  G4   shear of rectangular HSS: Vn = 0.6 Fy Aw Cv2, Aw = 2 h t, kv = 5 (G2.2), Omega 1.67
 *  H1.1 combined axial and flexure, equations H1-1a and H1-1b
 *  B4.2 design wall thickness 0.93 t (ERW), flat widths b = B - 3t, h = H - 3t (section.ts)
 *
 * Not applied: second-order analysis beyond a B1 amplifier (Cm = 1, the conservative value, alpha = 1.6),
 * out-of-plane bending, torsion, fatigue (the concentrated reaction on the chord walls at a support is in ./bearing.ts).
 */
import { STEEL_E, type SteelGrade } from '@/steel/grades';
import type { HssSection } from '@/steel/section';

export const OMEGA_C = 1.67;
export const OMEGA_T_YIELD = 1.67;
export const OMEGA_T_RUPTURE = 2.0;
export const OMEGA_B = 1.67;
export const OMEGA_V = 1.67;
/** Slenderness advisories (AISC 360 E2 and D1 user notes). */
export const MAX_COMPRESSION_SLENDERNESS = 200;
export const MAX_TENSION_SLENDERNESS = 300;

const E = STEEL_E;

export interface CompressionStrength {
  /** Controlling KL/r and the axis it belongs to. */
  KLr: number;
  axis: 'x' | 'y';
  Fe: number;
  /** Flexural buckling stress with the slender-wall effective area, ksi. */
  Fcr: number;
  /** Gross and effective area, in^2. */
  Ag: number;
  Ae: number;
  /** Wall b/t and h/t and the limit lambda_r. */
  flangeLambda: number;
  webLambda: number;
  lambdaR: number;
  slender: boolean;
  /** Nominal and allowable strength, kips. */
  Pn: number;
  Pc: number;
}

/** E3 flexural buckling stress Fcr. */
export function flexuralBucklingStress(Fy: number, Fe: number): number {
  if (!(Fe > 0)) return 0;
  return Fy / Fe <= 2.25 ? 0.658 ** (Fy / Fe) * Fy : 0.877 * Fe;
}

/** E7 effective width of one wall of rectangular HSS (Table E7.1 case b, Eq. E7-2/E7-3). */
export function effectiveWidth(b: number, t: number, Fy: number, Fcr: number): number {
  const lambda = b / t;
  const lambdaR = 1.4 * Math.sqrt(E / Fy);
  if (lambda <= lambdaR * Math.sqrt(Fy / Fcr)) return b;
  const Fel = ((1.38 * lambdaR) / lambda) ** 2 * Fy;
  const r = Math.sqrt(Fel / Fcr);
  return Math.min(b, b * (1 - 0.2 * r) * r);
}

/** Compression strength Pn / Omega with slenderness KL/r about each axis (in) and slender wall effective areas. */
export function compressionStrength(sec: HssSection, grade: SteelGrade, KLx: number, KLy: number): CompressionStrength {
  const { Fy } = grade;
  const rx = KLx / sec.rx;
  const ry = KLy / sec.ry;
  const axis = ry >= rx ? 'y' : 'x';
  const KLr = Math.max(rx, ry);
  const Fe = KLr > 0 ? (Math.PI ** 2 * E) / KLr ** 2 : Infinity;
  const Fcr = Number.isFinite(Fe) ? flexuralBucklingStress(Fy, Fe) : Fy;
  const bt = sec.b / sec.t;
  const ht = sec.h / sec.t;
  const be = effectiveWidth(sec.b, sec.t, Fy, Fcr);
  const he = effectiveWidth(sec.h, sec.t, Fy, Fcr);
  const Ae = sec.A - 2 * (sec.b - be) * sec.t - 2 * (sec.h - he) * sec.t;
  const Pn = Fcr * Ae;
  return {
    KLr,
    axis,
    Fe,
    Fcr,
    Ag: sec.A,
    Ae,
    flangeLambda: bt,
    webLambda: ht,
    lambdaR: 1.4 * Math.sqrt(E / Fy),
    slender: Ae < sec.A - 1e-12,
    Pn,
    Pc: Pn / OMEGA_C,
  };
}

export interface TensionStrength {
  Pny: number;
  Pnr: number;
  /** Allowable tension: the smaller of Pny / 1.67 and Pnr / 2.00, kips. */
  Pc: number;
  governs: 'yielding' | 'rupture';
}

export function tensionStrength(sec: HssSection, grade: SteelGrade): TensionStrength {
  const Pny = grade.Fy * sec.A;
  const Pnr = grade.Fu * sec.A; // Ae = Ag, see the header
  const a = Pny / OMEGA_T_YIELD;
  const b = Pnr / OMEGA_T_RUPTURE;
  return { Pny, Pnr, Pc: Math.min(a, b), governs: a <= b ? 'yielding' : 'rupture' };
}

export type FlexureLimit = 'yielding' | 'flange local buckling' | 'web local buckling' | 'lateral-torsional buckling';

export interface FlexureStrength {
  Mp: number;
  Mn: number;
  /** Allowable moment Mn / 1.67, kip-in. */
  Mc: number;
  limit: FlexureLimit;
  flangeClass: 'compact' | 'noncompact' | 'slender';
  webClass: 'compact' | 'noncompact' | 'slender';
  /** LTB: Lp and Lr in inches, and Lb used. */
  Lp: number;
  Lr: number;
  Lb: number;
}

/** Effective section modulus (about the major axis) with the compression flange reduced to be (F7.2c). */
function effectiveSectionModulus(sec: HssSection, be: number): number {
  const lost = (sec.b - be) * sec.t;
  const yTop = sec.H / 2 - sec.t / 2;
  const A2 = sec.A - lost;
  const yc = (-lost * yTop) / A2;
  const I0 = sec.Ix - lost * (yTop * yTop + (sec.t * sec.t) / 12);
  const Ie = I0 - A2 * yc * yc;
  const cMax = sec.H / 2 + Math.abs(yc);
  return Ie / cMax;
}

/** F7 flexural strength about the major axis (in-plane bending of the truss) with the unbraced length Lb (in), Cb = 1. */
export function flexureStrength(sec: HssSection, grade: SteelGrade, Lb: number): FlexureStrength {
  const { Fy } = grade;
  const sq = Math.sqrt(E / Fy);
  const Mp = Fy * sec.Zx;
  const My = Fy * sec.Sx;
  let Mn = Mp;
  let limit: FlexureLimit = 'yielding';
  const bt = sec.b / sec.t;
  const ht = sec.h / sec.t;

  // F7.2 flange local buckling
  let flangeClass: FlexureStrength['flangeClass'] = 'compact';
  let Mf = Mp;
  if (bt > 1.4 * sq) {
    flangeClass = 'slender';
    const be = Math.min(sec.b, 1.92 * sec.t * sq * (1 - (0.38 / bt) * sq));
    Mf = Fy * effectiveSectionModulus(sec, be);
  } else if (bt > 1.12 * sq) {
    flangeClass = 'noncompact';
    Mf = Math.min(Mp, Mp - (Mp - My) * (3.57 * bt * Math.sqrt(Fy / E) - 4.0));
  }
  if (Mf < Mn) {
    Mn = Mf;
    limit = 'flange local buckling';
  }

  // F7.3 web local buckling (slender webs are outside F7; the yield moment is used and the class reported)
  let webClass: FlexureStrength['webClass'] = 'compact';
  let Mw = Mp;
  if (ht > 5.7 * sq) {
    webClass = 'slender';
    Mw = My;
  } else if (ht > 2.42 * sq) {
    webClass = 'noncompact';
    Mw = Math.min(Mp, Mp - (Mp - My) * (0.305 * ht * Math.sqrt(Fy / E) - 0.738));
  }
  if (Mw < Mn) {
    Mn = Mw;
    limit = 'web local buckling';
  }

  // F7.4 lateral-torsional buckling, Cb = 1 (Eq. F7-10 to F7-13)
  const JA = Math.sqrt(sec.J * sec.A);
  const Lp = (0.13 * E * sec.ry * JA) / Mp;
  const Lr = (2 * E * sec.ry * JA) / (Fy * sec.Sx);
  let Mltb = Mp;
  if (Lb > Lp) {
    Mltb = Lb <= Lr ? Math.min(Mp, Mp - (Mp - My) * ((Lb - Lp) / (Lr - Lp))) : Math.min(Mp, (2 * E * JA) / (Lb / sec.ry));
  }
  if (Mltb < Mn) {
    Mn = Mltb;
    limit = 'lateral-torsional buckling';
  }
  return { Mp, Mn, Mc: Mn / OMEGA_B, limit, flangeClass, webClass, Lp, Lr, Lb };
}

export interface ShearStrength {
  Aw: number;
  Cv2: number;
  Vn: number;
  /** Allowable shear Vn / 1.67, kips. */
  Vc: number;
}

/** G4 shear strength of rectangular HSS in the plane of the truss (two walls of depth h). */
export function shearStrength(sec: HssSection, grade: SteelGrade): ShearStrength {
  const { Fy } = grade;
  const kv = 5;
  const ht = sec.h / sec.t;
  const lim1 = 1.1 * Math.sqrt((kv * E) / Fy);
  const lim2 = 1.37 * Math.sqrt((kv * E) / Fy);
  const Cv2 = ht <= lim1 ? 1 : ht <= lim2 ? lim1 / ht : (1.51 * kv * E) / (ht * ht * Fy);
  const Aw = 2 * sec.h * sec.t;
  const Vn = 0.6 * Fy * Aw * Cv2;
  return { Aw, Cv2, Vn, Vc: Vn / OMEGA_V };
}

/** H1-1a / H1-1b interaction value for the axial force and bending moment ratios. */
export function interaction(Pr: number, Pc: number, Mr: number, Mc: number): { value: number; equation: 'H1-1a' | 'H1-1b' } {
  const p = Pc > 0 ? Pr / Pc : Infinity;
  const m = Mc > 0 ? Mr / Mc : Infinity;
  if (p >= 0.2) return { value: p + (8 / 9) * m, equation: 'H1-1a' };
  return { value: p / 2 + m, equation: 'H1-1b' };
}

/** B1 amplifier of Appendix 8 for ASD: B1 = Cm / (1 - 1.6 Pr / Pe1) >= 1, Cm = 1 (conservative). */
export function amplifier(Pr: number, Pe1: number): number {
  const d = 1 - (1.6 * Pr) / Pe1;
  return d > 0.01 ? Math.max(1, 1 / d) : Infinity;
}
