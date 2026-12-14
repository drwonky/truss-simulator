import { describe, expect, it } from 'vitest';
import {
  FY,
  SOIL_CLASSES,
  bearingCapacity,
  devLength,
  flexureAs,
  flexureCapacity,
  maxSoilPressure,
  minSteelBeam,
  minSteelSlab,
  oneWayVc,
  plainFlexureCapacity,
  plainShearCapacity,
  punchingCapacity,
  punchingVc,
  upliftResistance,
} from '@/building/foundation/codes';
import { slidingResistance } from '@/building/foundation/common';
import { DEFAULT_FOUNDATION_INPUT } from '@/building/foundation/types';

describe('foundation code formulas (hand calculations)', () => {
  it('punching shear vc = 4 sqrt(fc) for a square column, 3000 vs 4000 psi (ACI 318-19 22.6.5.2)', () => {
    // 12 in column, d = 10 in: bo = 4 (12 + 10) = 88 in; (a) governs for beta 1 and alpha_s 40.
    const bo = 88;
    const d = 10;
    expect(punchingVc(3000, 1, 40, d, bo)).toBeCloseTo(4 * Math.sqrt(3000), 6); // 219.09 psi
    expect(punchingVc(4000, 1, 40, d, bo)).toBeCloseTo(4 * Math.sqrt(4000), 6); // 252.98 psi
    expect(punchingCapacity(3000, 1, 40, d, bo)).toBeCloseTo(0.75 * 219.089 * 88 * 10, 0); // 144,599 lb
    expect(punchingCapacity(4000, 1, 40, d, bo) / punchingCapacity(3000, 1, 40, d, bo)).toBeCloseTo(Math.sqrt(4000 / 3000), 6);
  });

  it('punching vc takes the smaller of (b) for a long column and (c) for a slender perimeter', () => {
    // beta = 4: (2 + 4/4) = 3 sqrt(fc) < 4 sqrt(fc)
    expect(punchingVc(3000, 4, 40, 10, 100)).toBeCloseTo(3 * Math.sqrt(3000), 6);
    // alpha_s d / bo + 2 = 30 * 6 / 400 + 2 = 2.45 < 4
    expect(punchingVc(3000, 1, 30, 6, 400)).toBeCloseTo(((30 * 6) / 400 + 2) * Math.sqrt(3000), 6);
  });

  it('flexure As for Mu = 100,000 in-lb, b = 36 in, d = 9 in, fc 3000: As = 0.2073 in2 and the section gives the moment back', () => {
    const as = flexureAs(100000, 36, 9, 3000);
    // c = 60000 / (1.7 * 3000 * 36) = 0.326797; disc = 81 - 4 * 0.326797 * 100000 / (0.9 * 60000) = 78.5791
    expect(as).toBeCloseTo((9 - Math.sqrt(78.5791)) / (2 * 0.326797), 3);
    expect(as).toBeCloseTo(0.2073, 3);
    expect(flexureCapacity(as, 36, 9, 3000)).toBeCloseTo(100000, 0);
    expect(flexureAs(0, 36, 9, 3000)).toBe(0);
    expect(flexureAs(1e9, 36, 9, 3000)).toBe(Infinity);
  });

  it('minimum steel 0.0018 b h and the beam minimum (the larger of 3 sqrt(fc)/fy and 200/fy)', () => {
    expect(minSteelSlab(36, 12)).toBeCloseTo(0.7776, 4);
    // 3000 psi: 3 sqrt(3000) / 60000 = 0.002739 < 200 / 60000 = 0.003333
    expect(minSteelBeam(3000, 12, 17)).toBeCloseTo((200 / FY) * 12 * 17, 6);
    // 5000 psi: 3 sqrt(5000) / 60000 = 0.003536 > 0.003333
    expect(minSteelBeam(5000, 12, 17)).toBeCloseTo(((3 * Math.sqrt(5000)) / FY) * 12 * 17, 6);
  });

  it('development length of a #4 at 3000 psi (ACI 318-19 25.4.2.3, 60 ksi, uncoated bottom bar) is 21.9 in', () => {
    // fy / (25 sqrt(fc)) db = 60000 / (25 * 54.7723) * 0.5 = 21.908 in
    expect(devLength(4, 3000, 6, 3)).toBeCloseTo(21.908, 2);
    // 4000 psi: 18.97 in; 5000 psi: 16.97 in
    expect(devLength(4, 4000, 6, 3)).toBeCloseTo(18.974, 2);
    expect(devLength(4, 5000, 6, 3)).toBeCloseTo(16.971, 2);
    // #7 and larger use 1 / 20: 60000 / (20 * 54.7723) * 0.875 = 47.9 in
    expect(devLength(7, 3000, 8, 3)).toBeCloseTo(47.926, 2);
    // Tight spacing uses 3/50 (#6 and smaller): 1.5 times the roomy value
    expect(devLength(4, 3000, 0.6, 3)).toBeCloseTo(21.908 * 1.5, 2);
    // Never below 12 in
    expect(devLength(3, 5000, 6, 3)).toBeGreaterThanOrEqual(12);
  });

  it('one-way shear: 8 rho^(1/3) sqrt(fc) bw d, limited to 5 sqrt(fc) bw d', () => {
    const vc = oneWayVc(3000, 0.0025, 12, 8);
    expect(vc).toBeCloseTo(8 * Math.cbrt(0.0025) * Math.sqrt(3000) * 12 * 8, 3);
    // Lots of steel: the 5 sqrt(fc) cap governs
    expect(oneWayVc(3000, 0.3, 12, 8)).toBeCloseTo(5 * Math.sqrt(3000) * 12 * 8, 3);
  });

  it('plain concrete (ACI 318-19 Ch. 14): phi 5 sqrt(fc) Sm and phi (4/3) sqrt(fc) b h', () => {
    // 12 in wide, 8 in thick: Sm = 12 * 64 / 6 = 128 in3; 0.6 * 5 * 54.7723 * 128 = 21,032 in-lb
    expect(plainFlexureCapacity(3000, 12, 8)).toBeCloseTo(21032.6, 0);
    expect(plainShearCapacity(3000, 12, 8)).toBeCloseTo(0.6 * (4 / 3) * 54.7723 * 96, 0);
  });

  it('uplift resistance of a 24 x 24 x 12 pad: 600 lb of concrete, 0.6 x 600 = 360 lb', () => {
    expect(upliftResistance(24, 24, 12)).toBeCloseTo(360, 6);
    expect(upliftResistance(24, 24, 12, 1)).toBeCloseTo(600, 6);
  });

  it('sliding: friction 0.35 on 1,000 lb gives 350 lb; clay cohesion is limited to half the dead load; passive adds p z^2 / 2', () => {
    const sand = { ...DEFAULT_FOUNDATION_INPUT, friction: 0.35, cohesion: 0, passivePsfPerFt: 0 };
    expect(slidingResistance(sand, { n: 1000, area: 576, faceWidth: 24, bottomDepth: 12, topDepth: 0 })).toBeCloseTo(350, 6);
    const clay = { ...DEFAULT_FOUNDATION_INPUT, friction: 0, cohesion: 130, passivePsfPerFt: 0 };
    // 24 x 24 in = 4 ft2 -> 520 lb, half of 800 lb = 400 lb governs
    expect(slidingResistance(clay, { n: 800, area: 576, faceWidth: 24, bottomDepth: 12, topDepth: 0 })).toBeCloseTo(400, 6);
    expect(slidingResistance(clay, { n: 2000, area: 576, faceWidth: 24, bottomDepth: 12, topDepth: 0 })).toBeCloseTo(520, 6);
    // Passive: 100 psf/ft, 24 in face, from 0 to 1 ft: 0.5 * 100 * 1 * 2 = 100 lb
    const passive = { ...DEFAULT_FOUNDATION_INPUT, friction: 0, cohesion: 0, passivePsfPerFt: 100 };
    expect(slidingResistance(passive, { n: 0, area: 576, faceWidth: 24, bottomDepth: 12, topDepth: 0 })).toBeCloseTo(100, 6);
    // From 1 ft to 2 ft: 0.5 * 100 * (4 - 1) * 2 = 300 lb
    expect(slidingResistance(passive, { n: 0, area: 576, faceWidth: 24, bottomDepth: 24, topDepth: 12 })).toBeCloseTo(300, 6);
  });

  it('soil pressure: uniform, within the kern, outside the kern, and a resultant outside the base', () => {
    // 10,000 lb on 48 x 48 in = 16 ft2 -> 625 psf
    expect(maxSoilPressure(10000, 48, 48, 0, 0)).toBeCloseTo(625, 6);
    // e = 4 in = B/12: 625 (1 + 0.5) = 937.5
    expect(maxSoilPressure(10000, 48, 48, 4, 0)).toBeCloseTo(937.5, 6);
    // e = 12 in > B/6 = 8: 2 P / (3 L (B/2 - e)) = 20000 / (3 * 48 * 12) psi = 11.574 psi = 1666.7 psf
    expect(maxSoilPressure(10000, 48, 48, 12, 0)).toBeCloseTo((20000 / (3 * 48 * 12)) * 144, 3);
    expect(maxSoilPressure(10000, 48, 48, 24, 0)).toBe(Infinity);
    expect(maxSoilPressure(-5, 48, 48, 0, 0)).toBe(0);
  });

  it('bearing on the concrete: phi 0.85 fc A1 sqrt(A2/A1) with the ratio limited to 2', () => {
    // 36 in2 on a 24 x 24 pedestal: ratio sqrt(576/36) = 4 -> 2: 0.65 * 2 * 0.85 * 3000 * 36 = 119,340 lb
    expect(bearingCapacity(3000, 36, 576)).toBeCloseTo(119340, 0);
  });

  it('soil classes carry the IBC 2024 Table 1806.2 numbers', () => {
    const clay = SOIL_CLASSES.find((s) => s.id === 'clay')!;
    expect(clay.bearingPsf).toBe(1500);
    expect(clay.lateralPsfPerFt).toBe(100);
    expect(clay.friction).toBe(0);
    expect(clay.cohesionPsf).toBe(130);
    expect(SOIL_CLASSES.map((s) => s.bearingPsf)).toEqual([12000, 4000, 3000, 2000, 1500]);
  });
});
