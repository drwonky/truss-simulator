/**
 * More code formulas for the foundation design: the footing minimums of the two settings, plain concrete footing
 * helpers, hooks, the cardboard form (Sonotube) pier formulas (IBC 2024 1807.3.2 lateral embedment, round column
 * interaction, plain pedestals). Pure functions in inches, pounds and psi, like codes.ts; docs/reference/foundation-checks.md
 * lists which sections were verified against a published copy.
 */
import { FY, LAMBDA, PHI, bar } from './codes';
import type { MinimumsId } from './types';

/* ------------------------------ footing minimums ------------------------------ */

/**
 * The footing minimums a setting selects. IRC (R403.1.1, R404): 6 in thick footing, 12 in wide, projection 2 in to the
 * thickness, 6 in stem wall. ACI 318 plain concrete: 8 in thick footing (the plain concrete minimum), 8 in stem wall.
 */
export interface FootingMinimums {
  id: MinimumsId;
  label: string;
  /** Minimum thickness of a footing, in. */
  thickness: number;
  /** Minimum width of a strip or continuous footing, in. */
  width: number;
  /** Stem wall thickness, in. */
  stem: number;
  /** Projection of the footing beyond the stem or pedestal, in (minimum). */
  projection: number;
  /** Where the thickness minimum comes from, for the explanation text. */
  source: string;
  /** Where the stem minimum comes from. */
  stemSource: string;
}

export const FOOTING_MINIMUMS: Record<MinimumsId, FootingMinimums> = {
  irc: {
    id: 'irc',
    label: 'IRC prescriptive (R403.1: 6 in thick footing, 12 in wide; stem wall 6 in)',
    thickness: 6,
    width: 12,
    stem: 6,
    projection: 2,
    source: 'IRC 2024 R403.1.1',
    stemSource: 'IRC 2024 R404.1',
  },
  aci: {
    id: 'aci',
    label: 'ACI 318 plain concrete (8 in thick footing, 8 in stem wall)',
    thickness: 8,
    width: 12,
    stem: 8,
    projection: 2,
    source: 'ACI 318-19 plain concrete minimum',
    stemSource: 'plain concrete stem wall minimum',
  },
};

/** Effective thickness of a plain concrete footing cast against soil: 2 in less than the actual thickness (ACI 318-19 14.5.1.7 as read; the numbering is not confirmed). */
export const plainEffectiveThickness = (h: number): number => Math.max(0, h - 2);

/** Design two-way shear strength of a plain concrete footing, lb: phi (4/3) lambda sqrt(fc') bo h at h/2 from the loaded area (conservative: the code value for a square loaded area is larger). */
export function plainPunchingCapacity(fc: number, bo: number, h: number): number {
  return PHI.plain * (4 / 3) * LAMBDA * Math.sqrt(fc) * bo * h;
}

/** Cover to the ties of a pier cast in a cardboard form: concrete in contact with the ground but not cast against it (ACI 318-19 20.5.1.3.1, #5 and smaller), in. */
export const COVER_TUBE = 1.5;

/**
 * Development length of a deformed bar with a standard 90 degree hook, in: fy psi_e psi_c psi_r / (50 lambda sqrt(fc')) db
 * (ACI 318-14 25.4.3.1 form, without the 0.7 cover factor, so conservative against ACI 318-19), not less than 8 db and 6 in.
 */
export function hookDevLength(size: number, fc: number, fy = FY): number {
  const { db } = bar(size);
  return Math.max(8 * db, 6, (fy / (50 * LAMBDA * Math.sqrt(fc))) * db);
}

/** Extension of a 90 degree standard hook, 12 db (ACI 318-19 25.3.1). */
export const hookTail = (size: number): number => 12 * bar(size).db;

/** Compression development length of a deformed bar, in (ACI 318-19 25.4.9.2: the larger of 0.02 fy db / (lambda sqrt(fc')) and 0.0003 fy db, at least 8 in). */
export function compressionDevLength(size: number, fc: number, fy = FY): number {
  const { db } = bar(size);
  return Math.max(8, (0.02 * fy * db) / (LAMBDA * Math.sqrt(fc)), 0.0003 * fy * db);
}

/* ------------------------------ tube piers ------------------------------ */

/** Cardboard form (Sonotube) diameters offered, in. Sonoco lists round forms from 6 in; 14, 18 and 20 in were not confirmed on the maker's pages. */
export const TUBE_DIAMETERS = [8, 10, 12, 14, 16, 18, 20, 24];
/** Stock length of a form, in (12 ft; Sonotube Commercial is also made 20 ft, Builder's Tube 4 and 8 ft). */
export const TUBE_STOCK_LENGTH = 144;

/** beta_1 of the stress block (ACI 318-19 22.2.2.4.3). */
export const beta1 = (fc: number): number => (fc <= 4000 ? 0.85 : Math.max(0.65, 0.85 - (0.05 * (fc - 4000)) / 1000));

/**
 * Required embedment depth of a post or pier by IBC 2024 1807.3.2.1 (nonconstrained), ft: A = 2.34 P / (S1 b),
 * d = 0.5 A {1 + [1 + 4.36 h / A]^0.5}, S1 the lateral bearing at one-third of the depth (passive psf per ft x d / 3),
 * P lateral load lb, b diameter ft, h height of the load above grade ft. Solved for d (S1 depends on d).
 */
export function embedmentNonconstrained(P: number, b: number, h: number, passivePsfPerFt: number): number {
  if (P <= 0) return 0;
  if (passivePsfPerFt <= 0) return Infinity;
  const f = (d: number): number => {
    const s1 = (passivePsfPerFt * d) / 3;
    const A = (2.34 * P) / (s1 * b);
    return 0.5 * A * (1 + Math.sqrt(1 + (4.36 * h) / A)) - d;
  };
  let lo = 0.05;
  let hi = 200;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Required embedment by IBC 2024 1807.3.2.2 (constrained at grade), ft: d^2 = 4.25 P h / (S3 b), S3 = passive x d, so d = (4.25 P h / (passive b))^(1/3). */
export function embedmentConstrained(P: number, b: number, h: number, passivePsfPerFt: number): number {
  if (P <= 0) return 0;
  if (passivePsfPerFt <= 0) return Infinity;
  return Math.cbrt((4.25 * P * Math.max(h, 0.01)) / (passivePsfPerFt * b));
}

/** Maximum moment, in-lb, in a pier below grade from the lateral load P (lb) at height h (in) above grade, with a lateral bearing of passive psf per ft on diameter b (in): P (h + 2 z0 / 3), z0 = sqrt(2 P / (p b)) the depth of zero shear. */
export function lateralMomentBelowGrade(P: number, b: number, h: number, passivePsfPerFt: number): number {
  if (P <= 0) return 0;
  const z0 = passivePsfPerFt > 0 ? Math.sqrt((2 * P) / (passivePsfPerFt * (b / 12))) * 12 : 0;
  return P * (h + (2 * z0) / 3);
}

/** Section modulus and area of a circle, in3 and in2. */
export const circleSection = (D: number): number => (Math.PI * D ** 3) / 32;
export const circleArea = (D: number): number => (Math.PI * D * D) / 4;
/** Side of the square of the same area as a circle of diameter D (ACI 318-19 13.2.7.1 treats a round column as that square). */
export const equivalentSquare = (D: number): number => (D * Math.sqrt(Math.PI)) / 2;

export interface PierBars {
  /** Bar size number and count, evenly spaced on a circle. */
  size: number;
  count: number;
  /** Radius of the circle through the bar centres, in. */
  radius: number;
}

/** One point of the axial force - moment interaction of a round tied column: P (compression positive), M about a diameter, strain in the extreme tension bar. */
function circularPoint(D: number, fc: number, fy: number, bars: PierBars, c: number): { P: number; M: number; epsT: number } {
  const R = D / 2;
  const b1 = beta1(fc);
  const a = Math.min(D, b1 * c);
  const alpha = Math.acos(Math.max(-1, Math.min(1, (R - a) / R)));
  const seg = R * R * (alpha - Math.sin(alpha) * Math.cos(alpha));
  const cc = 0.85 * fc * seg;
  const yc = seg > 1e-9 ? (2 * R * Math.sin(alpha) ** 3) / (3 * (alpha - Math.sin(alpha) * Math.cos(alpha))) : 0;
  let P = cc;
  let M = cc * yc;
  let epsT = -Infinity;
  const area = bar(bars.size).area;
  for (let i = 0; i < bars.count; i++) {
    const y = bars.radius * Math.cos((2 * Math.PI * i) / bars.count);
    const eps = (0.003 * (y - (R - c))) / c;
    epsT = Math.max(epsT, -eps);
    let fs = Math.max(-fy, Math.min(fy, 29000000 * eps));
    if (y >= R - a) fs -= 0.85 * fc;
    P += fs * area;
    M += fs * area * y;
  }
  return { P, M, epsT };
}

/** phi for a tied column from the net tensile strain in the extreme bar (ACI 318-19 21.2.2). */
export const phiColumn = (epsT: number): number => (epsT <= 0.002 ? 0.65 : epsT >= 0.005 ? 0.9 : 0.65 + (0.25 * (epsT - 0.002)) / 0.003);

/** The design interaction curve of a round tied column: a function of the factored axial force Pu (lb, compression positive; negative = uplift) giving phi Mn (in-lb, 0 outside the axial limits). */
export function circularColumn(D: number, fc: number, bars: PierBars, fy = FY): { phiMn: (pu: number) => number; phiPnMax: number; phiTn: number } {
  const ast = bars.count * bar(bars.size).area;
  const ag = circleArea(D);
  const p0 = 0.85 * fc * (ag - ast) + fy * ast;
  const phiPnMax = 0.8 * 0.65 * p0;
  const phiTn = 0.9 * fy * ast;
  const pts: { p: number; m: number }[] = [{ p: -phiTn, m: 0 }];
  for (let i = 0; i < 60; i++) {
    const c = D * (0.04 + (3.2 * i) / 59);
    const q = circularPoint(D, fc, fy, bars, c);
    const phi = phiColumn(q.epsT);
    pts.push({ p: phi * q.P, m: phi * Math.max(0, q.M) });
  }
  pts.sort((x, y) => x.p - y.p);
  const phiMn = (pu: number): number => {
    if (pu > phiPnMax || pu < -phiTn) return 0;
    let best = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      if (pu >= a.p && pu <= b.p && b.p > a.p) best = Math.max(best, a.m + ((b.m - a.m) * (pu - a.p)) / (b.p - a.p));
    }
    return best;
  };
  return { phiMn, phiPnMax, phiTn };
}

/** Design strength of a round tied column at one axial force: the phi Mn (in-lb) and the axial limits. */
export function circularColumnCapacity(D: number, fc: number, bars: PierBars, pu: number, fy = FY): { phiMn: number; phiPnMax: number; phiTn: number } {
  const c = circularColumn(D, fc, bars, fy);
  return { phiMn: c.phiMn(pu), phiPnMax: c.phiPnMax, phiTn: c.phiTn };
}

/** Design strength of a plain concrete round pier (pedestal), phi Pn = 0.60 x 0.60 fc' Ag [1 - (lc / 32 h)^2] and phi Mn = 0.60 x 5 lambda sqrt(fc') Sm (ACI 318-19 Chapter 14 as read, numbering not confirmed). */
export function plainPierCapacity(D: number, fc: number, lc: number): { phiPn: number; phiMn: number; sm: number; ag: number } {
  const ag = circleArea(D);
  const sm = circleSection(D);
  const slender = Math.max(0, 1 - (lc / (32 * D)) ** 2);
  return { phiPn: PHI.plain * 0.6 * fc * ag * slender, phiMn: PHI.plain * 5 * LAMBDA * Math.sqrt(fc) * sm, sm, ag };
}
