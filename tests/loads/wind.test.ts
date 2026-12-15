import { describe, expect, it } from 'vitest';
import type { BuildingGeometry } from '@/building/contract';
import {
  DEFAULT_WIND_INPUT,
  GCPF_LONGITUDINAL,
  KD,
  ROOF_GCP,
  WALL_GCP,
  edgeZoneWidth,
  gcpAt,
  gcpfTransverse,
  groundElevationFactor,
  kz,
  kzEnvelope,
  meanRoofHeightFt,
  roofFigure,
  trussWindCases,
  velocityPressure,
  windDemand,
  type WindInput,
} from '@/loads';

/** 30 ft span, 60 ft long, 18 ft eave, 5 ft rise (4:12 gable, 18.43 degrees), 24 in spacing. */
const G: BuildingGeometry = {
  span: 360,
  length: 720,
  eaveHeight: 216,
  ridgeHeight: 276,
  roofAngleDeg: (Math.atan(5 / 15) * 180) / Math.PI,
  overhangLeft: 12,
  overhangRight: 12,
  trussSpacing: 24,
  wallSystem: 'stud-sheathed',
  wallMaterial: 'wood',
  postSpacing: null,
};
const W: WindInput = { ...DEFAULT_WIND_INPUT, V: 115, exposure: 'C' };

describe('velocity pressure, ASCE 7-22 Eq. 26.10-1', () => {
  it('V 115 mph, Exposure C, h = 15 ft, risk category II: qh = 0.00256 Kz Kzt Ke V^2 without Kd', () => {
    // Table 26.11-1 (7-22): Exposure C alpha 9.8, zg 2460 ft. Kz = 2.41 (15/2460)^(2/9.8): ln(15/2460) = -5.0999, x 0.20408 = -1.0408, e^ = 0.35310, x 2.41 = 0.8510.
    const Kz = 2.41 * Math.pow(15 / 2460, 2 / 9.8);
    expect(Kz).toBeCloseTo(0.851, 3);
    expect(kz(15, 'C')).toBeCloseTo(Kz, 12);
    // qh = 0.00256 x 0.851 x 1 x 1 x 115^2 = 0.00256 x 0.851 x 13225 = 28.81 psf
    const qh = 0.00256 * Kz * 1 * 1 * 115 * 115;
    expect(qh).toBeCloseTo(28.81, 1);
    expect(velocityPressure(115, kz(15, 'C'), 1, 1)).toBeCloseTo(qh, 10);
    // And through the demand: a building whose mean roof height is 15 ft (flat roof, eave 15 ft).
    const flat: BuildingGeometry = { ...G, eaveHeight: 180, ridgeHeight: 190, roofAngleDeg: 2 };
    expect(meanRoofHeightFt(flat)).toBe(15);
    expect(windDemand(flat, W).qh).toBeCloseTo(qh, 8);
  });

  it('Kz at 15 ft reproduces the 7-22 table: B 0.57, C 0.85, D 1.04; Exposure B envelope floor 0.70', () => {
    expect(kz(15, 'B')).toBeCloseTo(0.573, 3);
    expect(kz(15, 'C')).toBeCloseTo(0.851, 3);
    expect(kz(15, 'D')).toBeCloseTo(1.035, 3);
    expect(kz(10, 'C')).toBe(kz(15, 'C')); // below 15 ft use 15 ft
    expect(kz(60, 'B')).toBeCloseTo(0.83, 2); // 7-22 Exposure B at 60 ft: 0.83 (Ghosh comparison table)
    expect(kz(100, 'C')).toBeCloseTo(1.25, 2); // 7-22 Exposure C at 100 ft: 1.25
    expect(kzEnvelope(20.5, 'B')).toBe(0.7);
    expect(kzEnvelope(20.5, 'C')).toBe(kz(20.5, 'C'));
  });

  it('Kzt and Ke multiply; Ke = exp(-0.0000362 ze)', () => {
    expect(velocityPressure(100, 1, 1.2, 0.9)).toBeCloseTo(0.00256 * 1.2 * 0.9 * 10000, 10);
    expect(groundElevationFactor(5000)).toBeCloseTo(Math.exp(-0.181), 10);
    expect(groundElevationFactor(0)).toBe(1);
  });
});

describe('GCpf, Figure 28.3-1', () => {
  it('Load Case A at 0 degrees (0-5 column) and 20 degrees', () => {
    const a0 = gcpfTransverse(0);
    expect(a0).toMatchObject({ '1': 0.4, '2': -0.69, '3': -0.37, '4': -0.29, '1E': 0.61, '2E': -1.07, '3E': -0.53, '4E': -0.43 });
    const a20 = gcpfTransverse(20);
    expect(a20).toMatchObject({ '1': 0.53, '2': -0.69, '3': -0.48, '4': -0.43, '1E': 0.8, '2E': -1.07, '3E': -0.69, '4E': -0.64 });
  });
  it('interpolates between the columns: 10 degrees is a third of the way from 5 to 20', () => {
    const a = gcpfTransverse(10);
    expect(a['1']).toBeCloseTo(0.4 + 0.13 / 3, 10);
    expect(a['3']).toBeCloseTo(-0.37 - 0.11 / 3, 10);
    // the worked example of a 4:12 roof (18.43 degrees): zone 1 = 0.40 + 0.13 (13.43/15) = 0.516
    expect(gcpfTransverse(18.43)['1']).toBeCloseTo(0.516, 3);
  });
  it('Load Case B is one row for all roof angles', () => {
    expect(GCPF_LONGITUDINAL).toMatchObject({ '5': 0.4, '6': -0.29, '5E': 0.61, '6E': -0.43, '2': -0.69, '2E': -1.07 });
  });
  it('edge strip a: 10% of the least dimension or 0.4 h, not under 4% or 3 ft', () => {
    expect(edgeZoneWidth(30, 20.5)).toBe(3);
    expect(edgeZoneWidth(100, 20)).toBe(8); // min(10, 8) = 8
    expect(edgeZoneWidth(20, 8)).toBe(3); // min(2, 3.2) = 2, floored at 3 ft
  });
});

describe('MWFRS horizontal force and uplift (4:12, 30 x 60 ft, eave 18 ft, V 115 C)', () => {
  const d = windDemand(G, W);
  // h = (18 + 23)/2 = 20.5 ft (slope over 10 degrees). Kh = 2.41 (20.5/2460)^(2/9.8) = 0.9072, qh = 0.00256 x 0.9072 x 13225 = 30.72 psf.
  const qh = 0.00256 * (2.41 * Math.pow(20.5 / 2460, 2 / 9.8)) * 115 * 115;
  it('qh and a', () => {
    expect(d.h).toBeCloseTo(20.5, 10);
    expect(d.qh).toBeCloseTo(qh, 8);
    expect(d.a).toBe(3);
  });
  it('transverse base shear: walls with the end strips, roof neglected when it reduces the load', () => {
    const A = gcpfTransverse(G.roofAngleDeg);
    // end strips 2a = 6 ft at each end: 12 ft of the 60 ft wall
    const avg = (body: number, end: number): number => (body * 48 + end * 12) / 60;
    const pw = qh * KD * avg(A['1'], A['1E']);
    const pl = qh * KD * avg(A['4'], A['4E']);
    const walls = (pw - pl) * 18 * 60;
    expect(d.computed.transverse.baseShear).toBeCloseTo(walls, 4); // roof horizontal part is negative (-0.69 against -0.48 on the slopes) and is neglected
    expect(d.baseShear.transverse).toBeCloseTo(Math.max(walls, 16 * 1080 + 8 * 300), 4);
    // the roof diaphragm gets the upper half of the walls
    expect(d.computed.transverse.diaphragm).toBeCloseTo((pw - pl) * 9 * 60, 4);
  });
  it('longitudinal base shear: the end walls including the gable triangle (5 and 6 with the 5E / 6E strips)', () => {
    const p5 = qh * KD * ((0.4 * 18 + 0.61 * 12) / 30);
    const p6 = qh * KD * ((-0.29 * 18 + -0.43 * 12) / 30);
    const endArea = 30 * 18 + 0.5 * 30 * 5; // 615 ft2
    expect(d.computed.longitudinal.baseShear).toBeCloseTo((p5 - p6) * endArea, 4);
    expect(d.minimum.longitudinal.baseShear).toBe(16 * 615);
    expect(d.baseShear.longitudinal).toBeGreaterThanOrEqual(16 * 615);
  });
  it('the minimum design wind load governs a low-speed case', () => {
    const low = windDemand(G, { ...W, V: 60 });
    expect(low.baseShear.transverse).toBe(16 * 1080 + 8 * 300);
    expect(low.baseShear.longitudinal).toBe(16 * 615);
  });
  it('net roof uplift: the worst zone 2E with +GCpi, p = qh Kd (|GCpf| + GCpi)', () => {
    expect(d.roofUpliftPsf).toBeCloseTo(qh * KD * (1.07 + 0.18), 6);
    const partial = windDemand(G, { ...W, enclosure: 'partially-enclosed' });
    expect(partial.roofUpliftPsf).toBeCloseTo(qh * KD * (1.07 + 0.55), 6);
    const open = windDemand(G, { ...W, enclosure: 'open' });
    expect(open.roofUpliftPsf).toBeCloseTo(qh * KD * 1.07, 6);
    expect(d.roofUpliftAvgPsf.transverse).toBeLessThan(d.roofUpliftPsf);
    expect(d.roofUpliftAvgPsf.transverse).toBeGreaterThan(0);
  });
  it('Exposure B uses Kz 0.70 in the envelope procedure and the tabulated Kz for components and cladding', () => {
    const b = windDemand(G, { ...W, exposure: 'B' });
    expect(b.Kh).toBe(0.7);
    expect(b.qh).toBeCloseTo(0.00256 * 0.7 * 13225, 8);
    expect(b.KhCC).toBeCloseTo(2.41 * Math.pow(20.5 / 3280, 2 / 7.5), 8);
  });
});

describe('components and cladding, Chapter 30 Part 1', () => {
  it('log-linear in the effective wind area and flat outside the curve', () => {
    const c = ROOF_GCP['30.3-2C'].z3; // -3.0 at 10 ft2 to -1.4 at 100 ft2
    expect(gcpAt(c, 5)).toBe(-3.0);
    expect(gcpAt(c, 10)).toBe(-3.0);
    expect(gcpAt(c, 100)).toBe(-1.4);
    expect(gcpAt(c, 1000)).toBe(-1.4);
    expect(gcpAt(c, Math.sqrt(1000))).toBeCloseTo(-2.2, 10);
    // the 7-22 minimum-area zone 3 values quoted in the FEMA fact sheet
    expect(ROOF_GCP['30.3-2C'].z3.v1).toBe(-3.0);
    expect(ROOF_GCP['30.3-2D'].z3.v1).toBe(-2.5);
  });
  it('figure by slope range', () => {
    expect(roofFigure(5)).toBe('30.3-2A');
    expect(roofFigure(7)).toBe('30.3-2A');
    expect(roofFigure(18.43)).toBe('30.3-2B');
    expect(roofFigure(25)).toBe('30.3-2C');
    expect(roofFigure(30)).toBe('30.3-2D');
  });
  it('truss ties: 18.43 degrees, A = 30 ft x 2 ft = 60 ft2, end truss zone 3, interior zone 2', () => {
    const d = windDemand(G, W);
    const qhCC = 0.00256 * (2.41 * Math.pow(20.5 / 2460, 2 / 9.8)) * 115 * 115;
    expect(d.cc.figure).toBe('30.3-2B');
    expect(d.cc.areaFt2).toBe(60);
    // zone 3 of 30.3-2B: -3.6 at 10 ft2 to -1.8 at 100 ft2: GCp(60) = -3.6 + 1.8 log(6) = -3.6 + 1.8 x 0.77815 = -2.1993
    expect(d.cc.end.zone).toBe('3');
    expect(d.cc.end.gcp).toBeCloseTo(-3.6 + 1.8 * Math.log10(6), 8);
    expect(d.cc.end.upliftPsf).toBeCloseTo(qhCC * KD * (2.1993 + 0.18), 2);
    // zone 2: -2.7 at 10 to -1.0 at 200: GCp(60) = -2.7 + 1.7 log(6)/log(20)
    expect(d.cc.interior.zone).toBe('2');
    expect(d.cc.interior.gcp).toBeCloseTo(-2.7 + (1.7 * Math.log10(6)) / Math.log10(20), 8);
    expect(d.ccUpliftPsf).toBe(d.cc.end.upliftPsf);
    expect(d.cc.end.upliftPsf).toBeGreaterThan(d.cc.interior.upliftPsf);
  });
  it('wall zone 4 at the stud effective area: 18 ft x 16 in = 24 ft2', () => {
    const d = windDemand(G, W);
    const A = 18 * (16 / 12);
    const neg = -1.1 + (0.3 * Math.log10(A / 10)) / Math.log10(50); // -1.1 at 10 ft2 to -0.8 at 500 ft2
    const qhCC = 0.00256 * (2.41 * Math.pow(20.5 / 2460, 2 / 9.8)) * 115 * 115;
    expect(d.wall.areaFt2).toBe(24);
    expect(d.wall.gcpNegative).toBeCloseTo(neg, 8); // roof slope over 10 degrees: no 10% reduction
    expect(d.wallPressurePsf).toBeCloseTo(Math.max(qhCC * KD * (-neg + 0.18), qhCC * KD * (gcpAt(WALL_GCP.positive, A) + 0.18)), 6);
  });
  it('a gentle slope takes the 10% wall reduction and the low-slope figure', () => {
    const flat: BuildingGeometry = { ...G, ridgeHeight: 226, roofAngleDeg: 5 };
    const d = windDemand(flat, W);
    expect(d.cc.figure).toBe('30.3-2A');
    expect(d.wall.gcpNegative).toBeCloseTo(0.9 * gcpAt(WALL_GCP.z4, 24), 10);
    expect(d.cc.end.zone).toBe('3');
    expect(d.cc.interior.zone).toBe('2');
  });
});

describe('truss wind cases', () => {
  it('uplift case +GCpi: windward zone 2 and leeward zone 3 pressures are suction', () => {
    const d = windDemand(G, W);
    const cases = trussWindCases(G, W, true);
    expect(cases.map((c) => c.id)).toEqual(['W']); // symmetric: no mirror; enclosed at 18 degrees: no downward case
    const A = gcpfTransverse(G.roofAngleDeg);
    expect(cases[0]!.windwardPsf).toBeCloseTo(d.qh * KD * (A['2'] - 0.18), 8);
    expect(cases[0]!.leewardPsf).toBeCloseTo(d.qh * KD * (A['3'] - 0.18), 8);
    expect(cases[0]!.windwardPsf).toBeLessThan(0);
  });
  it('asymmetric trusses also get the wind from the right; partially enclosed adds the downward case', () => {
    expect(trussWindCases(G, W, false).map((c) => c.id)).toEqual(['W', 'W-R']);
    const p = trussWindCases(G, { ...W, enclosure: 'partially-enclosed' }, false);
    expect(p.map((c) => c.id)).toEqual(['W', 'W-R', 'W-dn', 'W-dnR']);
    expect(p.find((c) => c.id === 'W-dn')!.leewardPsf).toBeGreaterThan(0);
  });
  it('a steep roof has a positive windward pressure with -GCpi', () => {
    const steep: BuildingGeometry = { ...G, ridgeHeight: 216 + 15 * 12, roofAngleDeg: 45 };
    const cases = trussWindCases(steep, W, true);
    expect(cases.map((c) => c.id)).toEqual(['W', 'W-dn']);
    expect(cases[1]!.windwardPsf).toBeGreaterThan(0);
  });
  it('the end zones are used when asked', () => {
    const e = trussWindCases(G, { ...W, endZoneTruss: true }, true)[0]!;
    const i = trussWindCases(G, W, true)[0]!;
    expect(e.windwardPsf).toBeLessThan(i.windwardPsf); // 2E -1.07 against 2 -0.69
  });
});
