/**
 * ASCE 7 snow load calculator (chapter 7): flat roof snow load pf, slope factor Cs, sloped roof snow
 * load ps = Cs * pf, with the low-slope minimum (7.3.4) and rain-on-snow surcharge (7.10).
 * Pure functions, psf and degrees. The result is a balanced snow load on the horizontal projection.
 *
 * Editions:
 * - ASCE 7-10 and 7-16 (same method and same Figure 7.4-1): pf = 0.7 Ce Ct Is pg (Eq. 7.3-1), Ce from
 *   Table 7.3-1, Ct from Table 7.3-2, Is from Table 1.5-2, Cs from Figure 7.4-1 (7.4), pm from 7.3.4,
 *   rain-on-snow 5 psf (7.10).
 * - ASCE 7-22: pf = 0.7 Ce Ct pg. The importance factor is gone because the ground snow load pg is
 *   read from the map or Hazard Tool for the building's risk category. Ct for heated roofs depends on
 *   the roof R-value and pg (Tables 7.3-2 / 7.3-3), Ct is therefore entered by the user. The 7-22
 *   minimum (Table 7.3-4) is not computed; the rain-on-snow surcharge is 8 psf. Not verified against the
 *   standard text; see `notes` in the result.
 */

export type SnowEdition = 'asce7-22' | 'asce7-16' | 'asce7-10';
export type SnowStart = 'pg' | 'pf';
export type SnowExposureCategory = 'B' | 'C' | 'D';
export type SnowRoofExposure = 'fully' | 'partially' | 'sheltered';
export type SnowThermal = 'heated' | 'cold' | 'unheated' | 'freezer' | 'custom';
export type RiskCategory = 'I' | 'II' | 'III' | 'IV';

export interface SnowCalcInput {
  edition: SnowEdition;
  /** Which value `value` is: ground snow load pg, or flat roof snow load pf (used as is). */
  start: SnowStart;
  /** psf */
  value: number;
  exposure: SnowExposureCategory;
  roofExposure: SnowRoofExposure;
  thermal: SnowThermal;
  /** Ct when thermal = 'custom'. */
  ct?: number;
  riskCategory: RiskCategory;
  slippery: boolean;
}

export const SNOW_EDITIONS: { id: SnowEdition; label: string }[] = [
  { id: 'asce7-22', label: 'ASCE 7-22' },
  { id: 'asce7-16', label: 'ASCE 7-16' },
  { id: 'asce7-10', label: 'ASCE 7-10' },
];

export const DEFAULT_SNOW_CALC: SnowCalcInput = {
  edition: 'asce7-22',
  start: 'pf',
  value: 25,
  exposure: 'C',
  roofExposure: 'partially',
  thermal: 'heated',
  riskCategory: 'II',
  slippery: false,
};

/** Table 7.3-1 exposure factor Ce (same in 7-10, 7-16 and 7-22 for these rows). */
const CE: Record<SnowExposureCategory, Record<SnowRoofExposure, number>> = {
  B: { fully: 0.9, partially: 1.0, sheltered: 1.2 },
  C: { fully: 0.9, partially: 1.0, sheltered: 1.1 },
  D: { fully: 0.8, partially: 0.9, sheltered: 1.0 },
};
export const snowCe = (cat: SnowExposureCategory, roof: SnowRoofExposure): number => CE[cat][roof];

/** Table 1.5-2 snow importance factor Is (7-10, 7-16). */
const IS: Record<RiskCategory, number> = { I: 0.8, II: 1.0, III: 1.1, IV: 1.2 };
export const snowIs = (rc: RiskCategory): number => IS[rc];

/** Table 7.3-2 thermal factor Ct (7-10, 7-16 values; 7-22 users enter Ct). */
const CT: Record<Exclude<SnowThermal, 'custom'>, number> = { heated: 1.0, cold: 1.1, unheated: 1.2, freezer: 1.3 };
export const THERMAL_LABELS: Record<SnowThermal, string> = {
  heated: 'Heated, all other structures (Ct 1.0)',
  cold: 'Just above freezing, or cold ventilated roof R > 25 (Ct 1.1)',
  unheated: 'Unheated or open air (Ct 1.2)',
  freezer: 'Freezer building (Ct 1.3)',
  custom: 'Enter Ct',
};
export function snowCt(input: Pick<SnowCalcInput, 'thermal' | 'ct'>): number {
  if (input.thermal === 'custom') return input.ct ?? 1.0;
  return CT[input.thermal];
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Figure 7.4-1 slope factor Cs. Cs = 1 up to a break angle, then falls linearly to 0 at 70 degrees.
 * Break angles: warm roofs (a, Ct <= 1.0) 30 non-slippery / 5 slippery; (b, Ct = 1.1) 37.5 / 10;
 * (c, Ct >= 1.2) 45 / 15. Ct between the charts interpolates the break angle.
 */
export function slopeFactor(ct: number, slippery: boolean, thetaDeg: number): { Cs: number; chart: string; breakDeg: number } {
  const A = slippery ? 5 : 30;
  const B = slippery ? 10 : 37.5;
  const C = slippery ? 15 : 45;
  let breakDeg: number;
  let chart: string;
  if (ct <= 1.0) {
    breakDeg = A;
    chart = 'a';
  } else if (ct < 1.1) {
    breakDeg = lerp(A, B, (ct - 1.0) / 0.1);
    chart = 'a/b';
  } else if (ct === 1.1) {
    breakDeg = B;
    chart = 'b';
  } else if (ct < 1.2) {
    breakDeg = lerp(B, C, (ct - 1.1) / 0.1);
    chart = 'b/c';
  } else {
    breakDeg = C;
    chart = 'c';
  }
  const Cs = thetaDeg <= breakDeg ? 1 : thetaDeg >= 70 ? 0 : 1 - (thetaDeg - breakDeg) / (70 - breakDeg);
  return { Cs, chart, breakDeg };
}

export interface SnowResult {
  edition: SnowEdition;
  pg?: number;
  Ce?: number;
  Ct: number;
  Is?: number;
  pf: number;
  thetaDeg: number;
  Cs: number;
  /** Cs * pf */
  psSlope: number;
  /** Low-slope minimum (7.3.4) when it applies. */
  pm?: number;
  /** Rain-on-snow surcharge added (7.10), psf. */
  rainOnSnow: number;
  /** Design balanced snow load, psf on horizontal projection. */
  ps: number;
  steps: string[];
  notes: string[];
}

const f1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);
const f2 = (n: number): string => String(Math.round(n * 100) / 100);
const f3 = (n: number): string => (Math.round(n * 1000) / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');

/**
 * Sloped roof snow load for one roof slope.
 * @param thetaDeg roof slope in degrees
 * @param widthFt  horizontal eave-to-ridge distance W in feet (for the 7.10 rain-on-snow test), optional
 */
export function computeSnow(input: SnowCalcInput, thetaDeg: number, widthFt?: number): SnowResult {
  const ed = input.edition;
  const edName = SNOW_EDITIONS.find((e) => e.id === ed)?.label ?? ed;
  const is22 = ed === 'asce7-22';
  const steps: string[] = [];
  const notes: string[] = [];
  const Ct = snowCt(input);
  let pf: number;
  let pg: number | undefined;
  let Ce: number | undefined;
  let Is: number | undefined;

  if (input.start === 'pf') {
    pf = input.value;
    steps.push(`pf = ${f1(pf)} psf (flat roof snow load entered; Ce, Ct, Is not applied again)`);
    notes.push('Starting from pf: the low-slope minimum (7.3.4) and rain-on-snow surcharge (7.10) need pg and are not applied.');
  } else {
    pg = input.value;
    Ce = snowCe(input.exposure, input.roofExposure);
    if (is22) {
      pf = 0.7 * Ce * Ct * pg;
      steps.push(`pf = 0.7·Ce·Ct·pg = 0.7 × ${f2(Ce)} × ${f2(Ct)} × ${f1(pg)} = ${f1(pf)} psf (${edName} Eq. 7.3-1; Ce Table 7.3-1)`);
    } else {
      Is = snowIs(input.riskCategory);
      pf = 0.7 * Ce * Ct * Is * pg;
      steps.push(
        `pf = 0.7·Ce·Ct·Is·pg = 0.7 × ${f2(Ce)} × ${f2(Ct)} × ${f2(Is)} × ${f1(pg)} = ${f1(pf)} psf (${edName} Eq. 7.3-1; Ce Table 7.3-1, Is Table 1.5-2, risk category ${input.riskCategory})`,
      );
    }
  }

  const { Cs, chart, breakDeg } = slopeFactor(Ct, input.slippery, thetaDeg);
  const surf = input.slippery ? 'slippery' : 'non-slippery';
  steps.push(
    `θ = ${f1(thetaDeg)}°; Cs = ${f3(Cs)} (Ct ${f2(Ct)}, ${surf}, Fig 7.4-1${chart}: 1.0 to ${f1(breakDeg)}°, then linear to 0 at 70°)`,
  );
  const psSlope = Cs * pf;
  steps.push(`ps = Cs·pf = ${f3(Cs)} × ${f1(pf)} = ${f1(psSlope)} psf`);

  let ps = psSlope;
  let pm: number | undefined;
  if (pg !== undefined && thetaDeg < 15) {
    if (is22) {
      notes.push('ASCE 7-22: the low-slope minimum (7.3.4, Table 7.3-4, by risk category) is not computed here; check it for roofs under 15 degrees.');
    } else {
      pm = (pg <= 20 ? pg : 20) * (Is ?? 1);
      steps.push(`Slope < 15°: minimum pm = ${pg <= 20 ? 'Is·pg' : '20·Is'} = ${f1(pm)} psf (7.3.4)${pm > psSlope ? '; governs' : ''}`);
      ps = Math.max(ps, pm);
    }
  }
  let rainOnSnow = 0;
  if (pg !== undefined && pg > 0 && pg <= 20 && widthFt !== undefined && thetaDeg < widthFt / 50) {
    rainOnSnow = is22 ? 8 : 5;
    ps += rainOnSnow;
    steps.push(
      `Rain-on-snow: pg ≤ 20 psf and θ < W/50 = ${f2(widthFt / 50)}° (W = ${f1(widthFt)} ft): + ${rainOnSnow} psf (7.10${is22 ? ', 8 psf in 7-22, not verified' : ''}); not part of pm`,
    );
  }
  steps.push(`Balanced roof snow load ps = ${f1(ps)} psf on the horizontal projection`);

  if (input.slippery) {
    notes.push(
      'Slippery means a smooth surface (metal, slate, glass, bituminous, rubber or plastic membranes) that is unobstructed with space below the eaves for sliding snow (7.4). Asphalt shingles are non-slippery.',
    );
  }
  if (is22 && input.thermal !== 'custom') {
    notes.push('ASCE 7-22: Ct for heated roofs depends on the roof R-value and pg (Tables 7.3-2 and 7.3-3); the preset Ct is the 7-16 value. Choose "Enter Ct" to use the 7-22 table value.');
  }
  return { edition: ed, ...(pg !== undefined ? { pg } : {}), ...(Ce !== undefined ? { Ce } : {}), Ct, ...(Is !== undefined ? { Is } : {}), pf, thetaDeg, Cs, psSlope, ...(pm !== undefined ? { pm } : {}), rainOnSnow, ps, steps, notes };
}

/** Steps for several top chord slopes: one block per distinct slope (distinct to 0.1 degree). */
export function computeSnowForSlopes(input: SnowCalcInput, slopesDeg: number[], widthFt?: number): { results: SnowResult[]; steps: string[]; notes: string[] } {
  const distinct: number[] = [];
  for (const s of slopesDeg) if (!distinct.some((d) => Math.abs(d - s) < 0.05)) distinct.push(s);
  if (distinct.length === 0) distinct.push(0);
  const results = distinct.map((s) => computeSnow(input, s, widthFt));
  const steps: string[] = [];
  results.forEach((r, i) => {
    if (results.length > 1) steps.push(`Roof slope ${i + 1} of ${results.length}:`);
    steps.push(...(results.length > 1 && i > 0 ? r.steps.slice(1) : r.steps));
  });
  const notes = [...new Set(results.flatMap((r) => r.notes))];
  if (results.length > 1) notes.push('Each top chord segment gets the Cs of its own slope.');
  return { results, steps, notes };
}
