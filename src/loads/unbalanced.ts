/**
 * ASCE 7 unbalanced snow loads for hip and gable roofs (7-10 / 7-16 section 7.6.1, 7-22 section 7.6.1).
 * Pure functions, psf, feet and degrees.
 *
 * Procedure implemented:
 * - Applicability: required only for roof slopes from 1/2 on 12 (2.38 deg) to 7 on 12 (30.26 deg).
 *   Outside that range 7.6.1 does not require an unbalanced case and none is generated. (Whether the
 *   end slopes themselves are included is read as inclusive; not verified against the printed text.)
 * - W is the horizontal distance from the eave to the ridge. The slope used is that of the roof side
 *   (eave to ridge), so a gambrel or dual pitch side is treated as one straight slope.
 * - Rafter rule (7.6.1): W <= 20 ft AND simply supported PRISMATIC members spanning from ridge to eave:
 *   windward 0, leeward Is.pg uniform (7-10/7-16; the importance factor is dropped in 7-22: pg). This is
 *   written for prismatic rafters. A truss is not a prismatic member, so it is NOT used for trusses
 *   unless the user opts in explicitly (`rafterRule`), which is meant for A-frame rafter pairs.
 * - General case (trusses, and any W > 20 ft): windward 0.3 ps, leeward ps, plus a rectangular
 *   surcharge of hd.gamma/sqrt(S) on the leeward side next to the ridge, 8.hd.sqrt(S)/3 wide (horizontal).
 *   hd is the leeward drift height of Eq. 7.7-1 / Fig 7.7-1 (Fig 7.9-1 in 7-10) with lu = W:
 *   hd = 0.43 (lu)^(1/3) (pg+10)^(1/4) - 1.5; gamma = 0.13 pg + 14 <= 30 pcf; S = run/rise (roof slope as
 *   horizontal over vertical). The same drift equation is used for 7-22 (not verified: the 7-22 text may
 *   have changed the drift coefficients); the result flags this.
 */
import { snowCe, snowCt, snowIs, type SnowCalcInput, type SnowEdition } from './snow';

/** tan of the slope limits: 1/2 on 12 and 7 on 12. */
export const UNBAL_MIN_TAN = 0.5 / 12;
export const UNBAL_MAX_TAN = 7 / 12;
/** 7.6.1 eave-to-ridge distance below which the rafter rule may be used, ft. */
export const UNBAL_RAFTER_W_MAX = 20;

export type UnbalancedRule = 'rafter' | 'general';

export interface UnbalancedInput {
  edition: SnowEdition;
  pg: number;
  /** Importance factor (1 when none applies, e.g. 7-22). */
  Is: number;
  /** Eave-to-ridge horizontal distance, ft. */
  W: number;
  thetaDeg: number;
  /** The user states the members are simply supported prismatic rafters spanning ridge to eave. */
  rafterRule: boolean;
}

export interface UnbalancedResult {
  edition: SnowEdition;
  required: boolean;
  rule?: UnbalancedRule;
  W: number;
  thetaDeg: number;
  pg: number;
  Is: number;
  /** Rafter rule: leeward uniform load, psf. */
  leewardUniform?: number;
  /** General case. */
  windwardFactor?: number;
  gamma?: number;
  hd?: number;
  S?: number;
  /** Surcharge psf (horizontal projection) and its horizontal width from the ridge, ft. */
  surchargePsf?: number;
  surchargeWidthFt?: number;
  steps: string[];
}

const r1 = (n: number): string => String(Math.round(n * 10) / 10);
const r2 = (n: number): string => String(Math.round(n * 100) / 100);

export function computeUnbalanced(i: UnbalancedInput): UnbalancedResult {
  const base = { edition: i.edition, W: i.W, thetaDeg: i.thetaDeg, pg: i.pg, Is: i.Is };
  const tan = Math.tan((i.thetaDeg * Math.PI) / 180);
  const sec = i.edition === 'asce7-22' ? '7-22' : i.edition === 'asce7-16' ? '7-16' : '7-10';
  const steps: string[] = [`ASCE ${sec} section 7.6.1, hip and gable roofs: W = ${r1(i.W)} ft (eave to ridge), θ = ${r1(i.thetaDeg)}° (${r1(tan * 12)} on 12), pg = ${r2(i.pg)} psf`];
  if (tan < UNBAL_MIN_TAN - 1e-9 || tan > UNBAL_MAX_TAN + 1e-9) {
    steps.push(`Slope outside 1/2 on 12 (2.38°) to 7 on 12 (30.26°): unbalanced snow load is not required`);
    return { ...base, required: false, steps };
  }
  if (i.rafterRule && i.W <= UNBAL_RAFTER_W_MAX) {
    const leewardUniform = i.Is * i.pg;
    steps.push(
      `Rule applied: W ≤ 20 ft with simply supported prismatic rafters ridge to eave (7.6.1): windward 0, leeward ${i.edition === 'asce7-22' ? 'pg' : 'Is·pg'} = ${r2(leewardUniform)} psf uniform`,
    );
    return { ...base, required: true, rule: 'rafter', leewardUniform, windwardFactor: 0, steps };
  }
  if (i.rafterRule) steps.push(`Rafter rule requested but W = ${r1(i.W)} ft exceeds 20 ft: general case used`);
  const S = 1 / tan;
  const hd = Math.max(0, 0.43 * Math.cbrt(i.W) * Math.pow(i.pg + 10, 0.25) - 1.5);
  const gamma = Math.min(30, 0.13 * i.pg + 14);
  const surchargePsf = (hd * gamma) / Math.sqrt(S);
  const surchargeWidthFt = (8 * hd * Math.sqrt(S)) / 3;
  steps.push(
    `Rule applied: general case (trusses, or W > 20 ft): windward 0.3·ps, leeward ps plus a rectangular surcharge next to the ridge`,
    `hd = 0.43·W^(1/3)·(pg+10)^(1/4) − 1.5 = ${r2(hd)} ft (Eq. 7.7-1 with lu = W${i.edition === 'asce7-22' ? '; 7-22 drift equation not verified' : ''}); γ = 0.13·pg + 14 = ${r2(gamma)} pcf (≤ 30); S = run/rise = ${r2(S)}`,
    `Surcharge = hd·γ/√S = ${r2(surchargePsf)} psf over ${r2(surchargeWidthFt)} ft horizontal from the ridge on the leeward side (8·hd·√S/3)`,
  );
  return { ...base, required: true, rule: 'general', windwardFactor: 0.3, gamma, hd, S, surchargePsf, surchargeWidthFt, steps };
}

export interface GroundSnow {
  edition: SnowEdition;
  pg: number;
  Is: number;
  /** How pg was obtained, for the report. */
  source: string;
}

/**
 * Ground snow load for the unbalanced procedure. Calculator from pg: as entered. Calculator from pf:
 * pg = pf / (0.7·Ce·Ct·Is) (Eq. 7.3-1 inverted; no Is in 7-22). Direct entry: the optional `pg` field
 * (7-16 form, Is = 1). Undefined when pg is unknown (direct entry without pg).
 */
export function resolveGroundSnow(input: { psf: number; pg?: number; calc?: SnowCalcInput }): GroundSnow | undefined {
  const c = input.calc;
  if (c) {
    const Is = c.edition === 'asce7-22' ? 1 : snowIs(c.riskCategory);
    if (c.start === 'pg') return { edition: c.edition, pg: c.value, Is, source: 'ground snow load entered' };
    const Ce = snowCe(c.exposure, c.roofExposure);
    const Ct = snowCt(c);
    const pg = c.value / (0.7 * Ce * Ct * Is);
    return {
      edition: c.edition,
      pg,
      Is,
      source: `back-calculated from pf = ${r2(c.value)} psf: pg = pf/(0.7·Ce·Ct${c.edition === 'asce7-22' ? '' : '·Is'}) = ${r2(c.value)}/(0.7 × ${r2(Ce)} × ${r2(Ct)}${c.edition === 'asce7-22' ? '' : ` × ${r2(Is)}`}) = ${r2(pg)} psf`,
    };
  }
  if (typeof input.pg === 'number' && Number.isFinite(input.pg) && input.pg > 0) {
    return { edition: 'asce7-16', pg: input.pg, Is: 1, source: 'ground snow load entered (Is taken as 1.0)' };
  }
  return undefined;
}
