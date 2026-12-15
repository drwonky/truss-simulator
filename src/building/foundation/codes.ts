/**
 * Code formulas and tables for the foundation design: ACI 318-19 (the edition IBC 2024 adopts) plain and
 * reinforced concrete, the IBC 2024 Table 1806.2 soil classes, and the reinforcing bar table. Pure functions
 * in inches, pounds and psi. Section numbers are in the comments; docs/reference/foundation-checks.md lists
 * which of them were verified against a published copy and which were not.
 */
import type { SoilClass, SoilClassId } from './types';

export const FY = 60000;
export const CONCRETE_PCF = 150;
/** lambda for normalweight concrete (ACI 318-19 19.2.4). */
export const LAMBDA = 1;
/** Strength reduction factors (ACI 318-19 Table 21.2.1): flexure, shear, bearing, plain concrete. */
export const PHI = { flexure: 0.9, shear: 0.75, bearing: 0.65, plain: 0.6 } as const;
/** Cover to the bars of concrete cast against and permanently in contact with the ground, in (ACI 318-19 20.5.1.3). */
export const COVER = 3;
export const IN3_PER_CUYD = 46656;

/** IBC 2024 Table 1806.2 (as reproduced in the 2025 California Building Code, which adopts it unchanged for these rows). */
export const SOIL_CLASSES: SoilClass[] = [
  { id: 'crystalline-rock', label: 'Crystalline bedrock', bearingPsf: 12000, lateralPsfPerFt: 1200, friction: 0.7, cohesionPsf: 0 },
  { id: 'sedimentary-rock', label: 'Sedimentary and foliated rock', bearingPsf: 4000, lateralPsfPerFt: 400, friction: 0.35, cohesionPsf: 0 },
  { id: 'gravel', label: 'Sandy gravel and gravel (GW, GP)', bearingPsf: 3000, lateralPsfPerFt: 200, friction: 0.35, cohesionPsf: 0 },
  { id: 'sand', label: 'Sand, silty sand, clayey sand, silty gravel, clayey gravel (SW, SP, SM, SC, GM, GC)', bearingPsf: 2000, lateralPsfPerFt: 150, friction: 0.25, cohesionPsf: 0 },
  { id: 'clay', label: 'Clay, sandy clay, silty clay, clayey silt, silt, sandy silt (CL, ML, MH, CH)', bearingPsf: 1500, lateralPsfPerFt: 100, friction: 0, cohesionPsf: 130 },
];

export function soilClass(id: SoilClassId): SoilClass | undefined {
  return SOIL_CLASSES.find((s) => s.id === id);
}

/** Reinforcing bar table (ASTM A615): nominal diameter in, area in2, weight lb/ft. */
export const BARS: Record<number, { db: number; area: number; lbPerFt: number }> = {
  3: { db: 0.375, area: 0.11, lbPerFt: 0.376 },
  4: { db: 0.5, area: 0.2, lbPerFt: 0.668 },
  5: { db: 0.625, area: 0.31, lbPerFt: 1.043 },
  6: { db: 0.75, area: 0.44, lbPerFt: 1.502 },
  7: { db: 0.875, area: 0.6, lbPerFt: 2.044 },
  8: { db: 1.0, area: 0.79, lbPerFt: 2.67 },
};

export const bar = (size: number): { db: number; area: number; lbPerFt: number } => BARS[size] ?? BARS[4]!;

/* ------------------------------ concrete strength formulas ------------------------------ */

/** Punching shear stress capacity vc, psi: the least of ACI 318-19 22.6.5.2 (a), (b), (c). beta = long / short side of the column, alphaS = 40 interior, 30 edge, 20 corner (22.6.5.3). */
export function punchingVc(fc: number, beta: number, alphaS: number, d: number, bo: number): number {
  const r = LAMBDA * Math.sqrt(fc);
  return Math.min(4 * r, (2 + 4 / Math.max(1, beta)) * r, ((alphaS * d) / bo + 2) * r);
}

/** Punching design strength phi * vc * bo * d, lb (phi = 0.75, ACI 318-19 21.2.1). */
export function punchingCapacity(fc: number, beta: number, alphaS: number, d: number, bo: number): number {
  return PHI.shear * punchingVc(fc, beta, alphaS, d, bo) * bo * d;
}

/** One-way shear strength Vc, lb, without shear reinforcement (ACI 318-19 Table 22.5.5.1(b): 8 lambda rho_w^(1/3) sqrt(fc') bw d, size effect taken as 1 for shallow foundations by 13.2.6.2, limited to 5 lambda sqrt(fc') bw d). */
export function oneWayVc(fc: number, rhoW: number, bw: number, d: number): number {
  const r = LAMBDA * Math.sqrt(fc);
  return Math.min(8 * Math.cbrt(Math.max(rhoW, 1e-6)) * r, 5 * r) * bw * d;
}

/** One-way shear strength with the minimum stirrups, Vc = 2 lambda sqrt(fc') bw d (Table 22.5.5.1(a)), the larger of that and the (b) value. */
export function oneWayVcWithStirrups(fc: number, rhoW: number, bw: number, d: number): number {
  return Math.max(2 * LAMBDA * Math.sqrt(fc) * bw * d, oneWayVc(fc, rhoW, bw, d));
}

/** Design flexural strength of a plain concrete section, in-lb: phi * 5 lambda sqrt(fc') * Sm, Sm = b h^2 / 6 (ACI 318-19 14.5.2, phi = 0.60). */
export function plainFlexureCapacity(fc: number, b: number, h: number): number {
  return PHI.plain * 5 * LAMBDA * Math.sqrt(fc) * ((b * h * h) / 6);
}

/** Design one-way shear strength of a plain concrete section, lb: phi * (4/3) lambda sqrt(fc') b h (ACI 318-19 14.5.5). */
export function plainShearCapacity(fc: number, b: number, h: number): number {
  return PHI.plain * (4 / 3) * LAMBDA * Math.sqrt(fc) * b * h;
}

/** Steel area required for a factored moment Mu (in-lb) in a section b wide with effective depth d, in2 (rectangular stress block, phi = 0.9): Mu / phi = As fy (d - As fy / (1.7 fc' b)). Infinity when the section is too small. */
export function flexureAs(mu: number, b: number, d: number, fc: number, fy = FY): number {
  if (mu <= 0) return 0;
  const c = fy / (1.7 * fc * b);
  const disc = d * d - (4 * c * mu) / (PHI.flexure * fy);
  if (disc < 0) return Infinity;
  return (d - Math.sqrt(disc)) / (2 * c);
}

/** Design flexural strength of a rectangular section with steel As, in-lb. */
export function flexureCapacity(as: number, b: number, d: number, fc: number, fy = FY): number {
  const a = (as * fy) / (0.85 * fc * b);
  return PHI.flexure * as * fy * (d - a / 2);
}

/** Minimum flexural steel for footings and slabs: 0.0018 b h (ACI 318-19 7.6.1.1 / 24.4.3.2 for Grade 60). */
export function minSteelSlab(b: number, h: number): number {
  return 0.0018 * b * h;
}

/** Minimum flexural steel of a footing in the span direction, 0.0018 Ag (ACI 318-19 7.6.1.1 / 24.4.3.2, Grade 60, as the one-way footing rule of 13.3), in2. */
export function minSteelFooting(ag: number): number {
  return 0.0018 * ag;
}

/** Minimum flexural steel for beams, in2: the larger of 3 sqrt(fc') bw d / fy and 200 bw d / fy (ACI 318-19 9.6.1.2). */
export function minSteelBeam(fc: number, bw: number, d: number, fy = FY): number {
  return Math.max((3 * Math.sqrt(fc)) / fy, 200 / fy) * bw * d;
}

/**
 * Tension development length of a straight deformed bar, in (ACI 318-19 25.4.2.3, not less than 12 in per
 * 25.4.2.1): fy psi_t psi_e / (25 lambda sqrt(fc')) db for #6 and smaller, / (20 ...) for #7 and larger, when the
 * clear spacing is at least 2 db and the cover at least db; 3/50 and 3/40 otherwise. psi_t = 1.0 for bottom
 * bars, psi_e = 1.0 uncoated, psi_g = 1.0 for Grade 60.
 */
export function devLength(size: number, fc: number, clearSpacing: number, cover: number, fy = FY, psiT = 1, psiE = 1): number {
  const { db } = bar(size);
  const roomy = clearSpacing >= 2 * db && cover >= db;
  const base = size <= 6 ? (roomy ? 1 / 25 : 3 / 50) : roomy ? 1 / 20 : 3 / 40;
  return Math.max(12, ((fy * psiT * psiE) / (LAMBDA * Math.sqrt(fc))) * base * db);
}

/** Bearing strength of the concrete under a loaded area A1 on a footing area A2, lb (ACI 318-19 22.8.3.2, phi = 0.65). */
export function bearingCapacity(fc: number, a1: number, a2: number): number {
  return PHI.bearing * Math.min(Math.sqrt(a2 / a1), 2) * 0.85 * fc * a1;
}

/* ------------------------------ footing geometry helpers ------------------------------ */

/** Round up to a multiple of `step`. */
export const ceilTo = (v: number, step: number): number => Math.ceil(v / step - 1e-9) * step;

/** Weight of a rectangular concrete block, lb. */
export const concreteWeight = (w: number, l: number, h: number): number => (w * l * h * CONCRETE_PCF) / 1728;

/** Uplift resistance of a concrete footing at a dead load factor dFac (0.6 in ASCE 7-22 combinations 7 and 8): dFac * weight, lb. */
export function upliftResistance(w: number, l: number, h: number, dFac = 0.6): number {
  return dFac * concreteWeight(w, l, h);
}

/** Maximum soil pressure, psf, under a footing b x l (in) carrying a vertical load p (lb, down) with eccentricities ex, ey (in) about the footing centre. Infinity when the resultant is outside the base. */
export function maxSoilPressure(p: number, b: number, l: number, ex: number, ey: number): number {
  if (p <= 0) return 0;
  const kern = (6 * ex) / b + (6 * ey) / l;
  if (kern <= 1) return ((p / (b * l)) * (1 + kern)) * 144;
  // Outside the kern: partial contact, one-way approximation with the eccentricities combined on the b side.
  const e = ex + (ey * b) / l;
  if (e >= b / 2) return Infinity;
  return ((2 * p) / (3 * l * (b / 2 - e))) * 144;
}
