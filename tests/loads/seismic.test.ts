import { describe, expect, it } from 'vitest';
import type { BuildingGeometry } from '@/building/contract';
import {
  DEFAULT_SEISMIC_INPUT,
  approximatePeriod,
  sdcFromSd1,
  sdcFromSds,
  seismicDemand,
  seismicDesignCategory,
  seismicIe,
  seismicResponseCoefficient,
  seismicWeight,
  verticalSeismicEffect,
  type SeismicInput,
} from '@/loads';

const S: SeismicInput = { SDS: 1.0, SD1: 0.6, TL: 6, riskCategory: 'II', S1: 0 };

describe('seismic response coefficient Cs, 12.8.1.1', () => {
  it('Eq. 12.8-2 governs at short periods: Cs = SDS / (R/Ie) = 1.0 / 6.5', () => {
    // T = 0.2 s: Eq. 12.8-3 would give SD1 / (T R/Ie) = 0.6 / (0.2 x 6.5) = 0.4615 > 0.1538
    expect(seismicResponseCoefficient(S, 6.5, 0.2)).toBeCloseTo(1 / 6.5, 12);
  });
  it('Eq. 12.8-3 governs for TL >= T > Ts: Cs = SD1 / (T R/Ie) = 0.6 / (0.8 x 6.5)', () => {
    expect(seismicResponseCoefficient(S, 6.5, 0.8)).toBeCloseTo(0.6 / (0.8 * 6.5), 12);
  });
  it('Eq. 12.8-4 governs for T > TL: Cs = SD1 TL / (T^2 R/Ie)', () => {
    const s: SeismicInput = { SDS: 0.5, SD1: 0.3, TL: 4, riskCategory: 'II', S1: 0 };
    // R = 1.5, T = 5 s: 0.3 x 4 / (25 x 1.5) = 0.032, above the minimum 0.044 x 0.5 = 0.022 and below the plateau 0.333
    expect(seismicResponseCoefficient(s, 1.5, 5)).toBeCloseTo(0.032, 12);
  });
  it('Eq. 12.8-5 minimum governs: Cs >= 0.044 SDS Ie (and 0.01)', () => {
    // T = 8 s > TL: 0.6 x 6 / (64 x 6.5) = 0.00865 < 0.044 x 1.0 x 1.0
    expect(seismicResponseCoefficient(S, 6.5, 8)).toBeCloseTo(0.044, 12);
    // importance factor 1.25 raises the minimum and divides R: risk category III
    const iii = { ...S, riskCategory: 'III' as const };
    expect(seismicResponseCoefficient(iii, 6.5, 8)).toBeCloseTo(0.044 * 1.0 * 1.25, 12);
    // the 0.01 floor with a tiny SDS
    expect(seismicResponseCoefficient({ ...S, SDS: 0.05, SD1: 0.01 }, 6.5, 8)).toBe(0.01);
  });
  it('Eq. 12.8-6 governs when S1 >= 0.6 g: Cs >= 0.5 S1 / (R/Ie)', () => {
    const s = { ...S, S1: 0.7 };
    expect(seismicResponseCoefficient(s, 6.5, 8)).toBeCloseTo((0.5 * 0.7) / 6.5, 12); // 0.0538 > 0.044
    // not applied below 0.6 g
    expect(seismicResponseCoefficient({ ...S, S1: 0.5 }, 6.5, 8)).toBeCloseTo(0.044, 12);
  });
  it('the importance factor enters R/Ie: risk category IV, R 6.5, T 0.2: Cs = 1.0 / (6.5/1.5)', () => {
    expect(seismicResponseCoefficient({ ...S, riskCategory: 'IV' }, 6.5, 0.2)).toBeCloseTo(1.0 / (6.5 / 1.5), 12);
  });
});

describe('approximate period Ta = Ct hn^x, Table 12.8-2', () => {
  it('wood and other systems: 0.02 hn^0.75', () => {
    // hn = 20 ft: 20^0.75 = e^(0.75 ln 20) = e^2.2468 = 9.4574; x 0.02 = 0.18915
    expect(approximatePeriod('wood', 20)).toBeCloseTo(0.02 * Math.pow(20, 0.75), 12);
    expect(approximatePeriod('wood', 20)).toBeCloseTo(0.189, 3);
    expect(approximatePeriod('other', 20)).toBe(approximatePeriod('wood', 20));
  });
  it('steel moment frames 0.028 hn^0.8 and steel braced frames 0.03 hn^0.75', () => {
    expect(approximatePeriod('steel-moment', 20)).toBeCloseTo(0.028 * Math.pow(20, 0.8), 12);
    expect(approximatePeriod('steel-braced', 20)).toBeCloseTo(0.03 * Math.pow(20, 0.75), 12);
  });
});

describe('seismic design category, Tables 11.6-1 and 11.6-2', () => {
  it('by SDS and risk category', () => {
    expect(sdcFromSds(0.1, 'II')).toBe('A');
    expect(sdcFromSds(0.167, 'II')).toBe('B');
    expect(sdcFromSds(0.25, 'III')).toBe('B');
    expect(sdcFromSds(0.25, 'IV')).toBe('C');
    expect(sdcFromSds(0.4, 'II')).toBe('C');
    expect(sdcFromSds(0.4, 'IV')).toBe('D');
    expect(sdcFromSds(0.5, 'I')).toBe('D');
  });
  it('by SD1 and risk category', () => {
    expect(sdcFromSd1(0.05, 'II')).toBe('A');
    expect(sdcFromSd1(0.1, 'II')).toBe('B');
    expect(sdcFromSd1(0.1, 'IV')).toBe('C');
    expect(sdcFromSd1(0.15, 'III')).toBe('C');
    expect(sdcFromSd1(0.15, 'IV')).toBe('D');
    expect(sdcFromSd1(0.2, 'I')).toBe('D');
  });
  it('the more severe of the two; S1 >= 0.75 g gives E (F for risk category IV)', () => {
    expect(seismicDesignCategory(0.2, 0.15, 'II')).toBe('C'); // B by SDS, C by SD1
    expect(seismicDesignCategory(0.6, 0.05, 'II')).toBe('D');
    expect(seismicDesignCategory(0.2, 0.1, 'II', 0.8)).toBe('E');
    expect(seismicDesignCategory(0.2, 0.1, 'IV', 0.8)).toBe('F');
    expect(seismicDesignCategory(0.2, 0.1, 'II', 0.74)).toBe('B');
  });
  it('importance factors, Table 1.5-2', () => {
    expect(['I', 'II', 'III', 'IV'].map((r) => seismicIe(r as 'I'))).toEqual([1.0, 1.0, 1.25, 1.5]);
  });
});

describe('seismic weight, 12.7.2', () => {
  const g: BuildingGeometry = {
    span: 360, length: 720, eaveHeight: 216, ridgeHeight: 276, roofAngleDeg: 18.43,
    overhangLeft: 12, overhangRight: 12, trussSpacing: 24, wallSystem: 'stud-sheathed', wallMaterial: 'wood', postSpacing: null,
  };
  it('roof dead load on the plan, half the walls, the gable triangles, no snow at or under 30 psf', () => {
    const w = seismicWeight(g, { roofDeadPsf: 20, wallWeightPsf: 8, flatSnowPsf: 30 });
    const plan = 32 * 60; // 30 ft span + 2 ft of overhang, 60 ft long
    expect(w.planAreaFt2).toBe(plan);
    expect(w.roofLb).toBe(20 * plan);
    // four walls 2 x (30 + 60) x 18 = 3240 ft2, half of it = 1620; gable triangles 2 x 0.5 x 30 x 5 = 150 ft2
    expect(w.wallsLb).toBeCloseTo(8 * (1620 + 150), 8);
    expect(w.snowLb).toBe(0);
  });
  it('20% of the flat roof snow load where it exceeds 30 psf', () => {
    const w = seismicWeight(g, { roofDeadPsf: 20, wallWeightPsf: 8, flatSnowPsf: 50 });
    expect(w.snowLb).toBeCloseTo(0.2 * 50 * 32 * 60, 8);
    const d = seismicDemand(g, S, { roofDeadPsf: 20, wallWeightPsf: 8, flatSnowPsf: 50 });
    expect(d.weight).toBeCloseTo(w.roofLb + w.wallsLb + w.snowLb, 8);
  });
});

describe('seismicDemand', () => {
  const g: BuildingGeometry = {
    span: 360, length: 720, eaveHeight: 216, ridgeHeight: 276, roofAngleDeg: 18.43,
    overhangLeft: 12, overhangRight: 12, trussSpacing: 24, wallSystem: 'stud-sheathed', wallMaterial: 'wood', postSpacing: null,
  };
  const d = seismicDemand(g, { ...DEFAULT_SEISMIC_INPUT, SDS: 0.6, SD1: 0.3, TL: 6, S1: 0.3 }, { roofDeadPsf: 15, wallWeightPsf: 8, flatSnowPsf: 0 });
  it('carries the contract fields', () => {
    expect(d.SDS).toBe(0.6);
    expect(d.SD1).toBe(0.3);
    expect(d.Ie).toBe(1);
    expect(d.TL).toBe(6);
    expect(d.sdc).toBe('D');
    expect(d.weight).toBeGreaterThan(0);
    expect(d.Cs(6.5, 0.2)).toBeCloseTo(0.6 / 6.5, 12);
  });
  it('Ta uses the average roof height (20.5 ft)', () => {
    expect(d.hn).toBeCloseTo(20.5, 10);
    expect(d.Ta('wood')).toBeCloseTo(0.02 * Math.pow(20.5, 0.75), 12);
  });
  it('vertical seismic effect Ev = 0.2 SDS D', () => {
    expect(verticalSeismicEffect(0.6, 1000)).toBeCloseTo(120, 12);
  });
});
