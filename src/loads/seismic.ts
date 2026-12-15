/**
 * ASCE 7-22 seismic loads on a low-rise building, pure functions (ft, lb, psf; the API takes the inches of
 * BuildingGeometry).
 *
 * Input choice. ASCE 7-22 builds the design spectrum from the multi-period hazard data of the ASCE 7
 * Hazard Tool (https://asce7hazardtool.online/), which delivers SDS and SD1 (and S1, TL) for the site class.
 * The 7-16 route, SDS = 2/3 Fa Ss and SD1 = 2/3 Fv S1 from Tables 11.4-1 and 11.4-2, is NOT implemented: those
 * tables changed in 7-16 Supplement 1 and could not be checked against a source, and 7-22 no longer needs them.
 * The user enters SDS and SD1 (and TL; S1 is optional).
 *
 * VERIFICATION STATUS. No source for the seismic tables could be fetched in the session that wrote this file.
 * The values below are those of ASCE 7-16 / 7-22 as remembered and are UNVERIFIED against the standard text:
 *  - Table 1.5-2 seismic importance factor Ie: I 1.0, II 1.0, III 1.25, IV 1.5.
 *  - Tables 11.6-1 and 11.6-2 (SDC by SDS and by SD1 and risk category) and the S1 >= 0.75 rule (E for RC I to III, F for IV).
 *  - Cs, Eq. 12.8-2 to 12.8-6 (7-16 numbering; 7-22 renumbers the equations because it adds a multi-period method;
 *    the two-period expressions are those of 7-22 "Method 2").
 *  - Table 12.8-2 Ct and x: wood and all other systems 0.02 / 0.75, steel moment frames 0.028 / 0.8, steel eccentrically braced and
 *    buckling-restrained braced frames 0.03 / 0.75; Ta = Ct hn^x (7-22 numbers this Eq. 12.8-8).
 *  - 12.7.2 effective seismic weight: dead load, and 20% of the flat roof snow load where it exceeds 30 psf.
 *  - 12.4.2.2 vertical seismic effect Ev = 0.2 SDS D.
 *  - 11.2 structural height: for pitched or sloped roofs hn is measured to the average height of the roof (the average of the eave and the ridge is used here).
 *  Confirmed from sources: SDS and SD1 are 2/3 of the 90% maximum-direction MCER values in 7-22 (ICC Building Safety Journal), and
 *  the two-period spectrum remains allowed in the equivalent lateral force procedure.
 */
import type { BuildingGeometry, PeriodSystem, SeismicDemand, SeismicDesignCategory } from '@/building/contract';
import type { RiskCategory } from './snow';

export const HAZARD_TOOL_URL = 'https://asce7hazardtool.online/';

export interface SeismicInput {
  /** Design spectral response acceleration at short periods SDS (g), from the Hazard Tool for the site class. */
  SDS: number;
  /** Design spectral response acceleration at 1 s SD1 (g). */
  SD1: number;
  /** Long-period transition period TL, s (Hazard Tool; maps are 4 to 16 s). */
  TL: number;
  riskCategory: RiskCategory;
  /** Mapped MCER spectral acceleration at 1 s, S1 (g): enables the S1 >= 0.6 minimum (Eq. 12.8-6) and the S1 >= 0.75 category. 0 = not entered. */
  S1: number;
}

export const DEFAULT_SEISMIC_INPUT: SeismicInput = { SDS: 0.5, SD1: 0.3, TL: 6, riskCategory: 'II', S1: 0 };

/** The weights of the building that feed the seismic weight W (12.7.2), as the loads and walls inputs give them. */
export interface SeismicWeights {
  /** Roof dead load on the plan area, psf (top chord dead load plus bottom chord dead load). */
  roofDeadPsf: number;
  /** Wall weight, psf of wall surface (the walls tab input). */
  wallWeightPsf: number;
  /** Flat roof snow load pf, psf (0 when there is no snow load). 20% of it counts when it is over 30 psf. */
  flatSnowPsf: number;
  /** Weight of the solar array (panels and racking), lb; counts as roof dead load. */
  solarLb?: number;
}

/** Table 1.5-2 seismic importance factor Ie. */
const IE: Record<RiskCategory, number> = { I: 1.0, II: 1.0, III: 1.25, IV: 1.5 };
export const seismicIe = (rc: RiskCategory): number => IE[rc];

const RC_INDEX: Record<RiskCategory, number> = { I: 0, II: 1, III: 2, IV: 3 };

/** Table 11.6-1 (by SDS) and 11.6-2 (by SD1): the category by risk category I, II, III, IV for each band. */
const BAND_SDS: { below: number; cats: SeismicDesignCategory[] }[] = [
  { below: 0.167, cats: ['A', 'A', 'A', 'A'] },
  { below: 0.33, cats: ['B', 'B', 'B', 'C'] },
  { below: 0.5, cats: ['C', 'C', 'C', 'D'] },
  { below: Infinity, cats: ['D', 'D', 'D', 'D'] },
];
const BAND_SD1: { below: number; cats: SeismicDesignCategory[] }[] = [
  { below: 0.067, cats: ['A', 'A', 'A', 'A'] },
  { below: 0.133, cats: ['B', 'B', 'B', 'C'] },
  { below: 0.2, cats: ['C', 'C', 'C', 'D'] },
  { below: Infinity, cats: ['D', 'D', 'D', 'D'] },
];

export function sdcFromSds(SDS: number, rc: RiskCategory): SeismicDesignCategory {
  return (BAND_SDS.find((b) => SDS < b.below) ?? BAND_SDS[BAND_SDS.length - 1]!).cats[RC_INDEX[rc]]!;
}
export function sdcFromSd1(SD1: number, rc: RiskCategory): SeismicDesignCategory {
  return (BAND_SD1.find((b) => SD1 < b.below) ?? BAND_SD1[BAND_SD1.length - 1]!).cats[RC_INDEX[rc]]!;
}

/** Seismic design category (11.6): the more severe of Tables 11.6-1 and 11.6-2; E or F where S1 is 0.75 or more (E for risk category I to III, F for IV). */
export function seismicDesignCategory(SDS: number, SD1: number, rc: RiskCategory, S1 = 0): SeismicDesignCategory {
  if (S1 >= 0.75) return rc === 'IV' ? 'F' : 'E';
  const a = sdcFromSds(SDS, rc);
  const b = sdcFromSd1(SD1, rc);
  return a > b ? a : b; // letters A..F compare in order
}

/**
 * Seismic response coefficient Cs (12.8.1.1, two-period spectrum), R the response modification coefficient and T the period (s):
 *   Cs = SDS / (R/Ie)                       (12.8-2), the plateau value
 *   Cs = SD1 / (T (R/Ie))   for T <= TL    (12.8-3)
 *   Cs = SD1 TL / (T^2 (R/Ie)) for T > TL  (12.8-4)
 *   Cs >= 0.044 SDS Ie and >= 0.01          (12.8-5)
 *   Cs >= 0.5 S1 / (R/Ie) where S1 >= 0.6 g (12.8-6)
 */
export function seismicResponseCoefficient(input: SeismicInput, R: number, T: number): number {
  const Ie = seismicIe(input.riskCategory);
  const RIe = R / Ie;
  const plateau = input.SDS / RIe;
  const long = T <= input.TL ? input.SD1 / (T * RIe) : (input.SD1 * input.TL) / (T * T * RIe);
  let Cs = Math.min(plateau, T > 0 ? long : plateau);
  Cs = Math.max(Cs, 0.044 * input.SDS * Ie, 0.01);
  if (input.S1 >= 0.6) Cs = Math.max(Cs, (0.5 * input.S1) / RIe);
  return Cs;
}

/** Table 12.8-2 approximate period parameters Ct and x (hn in ft): Ta = Ct hn^x. */
export const PERIOD_PARAMS: Record<PeriodSystem, { Ct: number; x: number }> = {
  wood: { Ct: 0.02, x: 0.75 },
  other: { Ct: 0.02, x: 0.75 },
  'steel-moment': { Ct: 0.028, x: 0.8 },
  'steel-braced': { Ct: 0.03, x: 0.75 },
};
export function approximatePeriod(system: PeriodSystem, hnFt: number): number {
  const p = PERIOD_PARAMS[system];
  return p.Ct * hnFt ** p.x;
}

/** Vertical seismic effect Ev = 0.2 SDS D (12.4.2.2); D in any force or stress unit. */
export function verticalSeismicEffect(SDS: number, D: number): number {
  return 0.2 * SDS * D;
}
/** Factors of the ASD combinations with Ev substituted for E (12.4.2.3 / 2.4.5): (1 + 0.14 SDS) D, (1 + 0.105 SDS) D with the 0.75 combination, (0.6 - 0.14 SDS) D. */
export function ev07(SDS: number): number {
  return 0.7 * 0.2 * SDS;
}

export interface SeismicWeightBreakdown {
  roofLb: number;
  wallsLb: number;
  snowLb: number;
  /** Solar array weight, lb (0 without solar). */
  solarLb: number;
  planAreaFt2: number;
}

/** Effective seismic weight W of the roof level (12.7.2): roof dead load, half the wall weight, 20% of the flat snow load over 30 psf. */
export function seismicWeight(g: BuildingGeometry, w: SeismicWeights): SeismicWeightBreakdown {
  const span = g.span / 12;
  const length = g.length / 12;
  const eave = g.eaveHeight / 12;
  const rise = (g.ridgeHeight - g.eaveHeight) / 12;
  const plan = ((g.span + g.overhangLeft + g.overhangRight) / 12) * length;
  const solarLb = w.solarLb ?? 0;
  const roofLb = w.roofDeadPsf * plan + solarLb;
  // All four walls to the eave, half of that goes to the roof level; the gable triangles above the eave belong wholly to it.
  const wallsLb = w.wallWeightPsf * (0.5 * 2 * (span + length) * eave + 2 * 0.5 * span * rise);
  const snowLb = w.flatSnowPsf > 30 ? 0.2 * w.flatSnowPsf * plan : 0;
  return { roofLb, wallsLb, snowLb, solarLb, planAreaFt2: plan };
}

export interface SeismicDemandDetail extends SeismicDemand {
  input: SeismicInput;
  breakdown: SeismicWeightBreakdown;
  /** Structural height hn used for Ta, ft: the average height of the roof (average of eave and ridge). */
  hn: number;
}

export function seismicDemand(g: BuildingGeometry, input: SeismicInput, weights: SeismicWeights): SeismicDemandDetail {
  const Ie = seismicIe(input.riskCategory);
  const sdc = seismicDesignCategory(input.SDS, input.SD1, input.riskCategory, input.S1);
  const breakdown = seismicWeight(g, weights);
  const weight = breakdown.roofLb + breakdown.wallsLb + breakdown.snowLb;
  const hn = (g.eaveHeight + g.ridgeHeight) / 2 / 12;
  const notes = [
    `ASCE 7-22 equivalent lateral force procedure, two-period spectrum: SDS = ${input.SDS} g and SD1 = ${input.SD1} g are entered (ASCE 7 Hazard Tool, ${HAZARD_TOOL_URL}). Ie ${Ie} (risk category ${input.riskCategory}), seismic design category ${sdc}.`,
    `W = roof dead load ${Math.round(breakdown.roofLb)} lb${breakdown.solarLb > 0 ? ` (including ${Math.round(breakdown.solarLb)} lb of solar panels and racking)` : ''} + half the wall weight ${Math.round(breakdown.wallsLb)} lb${breakdown.snowLb > 0 ? ` + 20% of the flat roof snow load ${Math.round(breakdown.snowLb)} lb` : ' (no snow: the flat roof snow load is not over 30 psf)'} = ${Math.round(weight)} lb (12.7.2).`,
    `Ta = Ct hn^x uses hn = ${hn.toFixed(1)} ft, the average height of the roof (Section 11.2: for sloped roofs the structural height is measured to the average roof height).`,
    'The redundancy factor rho, the overstrength factor Omega0 and the response modification coefficient R belong to the lateral force-resisting system. Vertical seismic effect Ev = 0.2 SDS D acts on the trusses; the horizontal seismic force is in the plane of the walls, not of the truss, and is not applied to the truss analysis.',
  ];
  if (input.S1 >= 0.75) notes.push('S1 >= 0.75 g: seismic design category E (F for risk category IV) regardless of SDS and SD1 (Section 11.6).');
  if (input.S1 <= 0) notes.push('S1 was not entered: the Eq. 12.8-6 minimum (S1 >= 0.6 g) and the S1 >= 0.75 g category cannot be checked.');
  return {
    SDS: input.SDS,
    SD1: input.SD1,
    Ie,
    TL: input.TL,
    sdc,
    weight,
    Cs: (R, T) => seismicResponseCoefficient(input, R, T),
    Ta: (system) => approximatePeriod(system, hn),
    notes,
    input,
    breakdown,
    hn,
  };
}
