import { describe, expect, it } from 'vitest';
import {
  bearingStrength,
  designHssWeld,
  designSteelBase,
  hssWeldLength,
  maxFilletWeld,
  minFilletWeld,
  plateCompressionHss,
  plateCompressionW,
  plateMoment,
  plateTension,
  roundUpThickness,
  weldSectionModulus,
} from '@/building/connectors/steelBase';
import { hssSection } from '@/steel';

describe('DG1 base plate hand calculations', () => {
  it('plate thickness of a 4x4 HSS post with 10 kips compression on an 8 x 8 plate (DG1 3.1.3)', () => {
    // m = n = (8 - 0.95 x 4)/2 = 2.1 in; tp = l sqrt(2 Pu / (0.9 Fy B N)) = 2.1 sqrt(20,000 / (0.9 x 36,000 x 64)) = 0.2063 in
    const r = plateCompressionHss(10000, 8, 8, 4, 4, 36000);
    expect(r.m).toBeCloseTo(2.1, 9);
    expect(r.n).toBeCloseTo(2.1, 9);
    expect(r.l).toBeCloseTo(2.1, 9);
    expect(r.tReq).toBeCloseTo(2.1 * Math.sqrt(20000 / (0.9 * 36000 * 64)), 9);
    expect(r.tReq).toBeCloseTo(0.2063, 3);
    expect(roundUpThickness(r.tReq)).toBe(0.375);
    expect(r.equation).toContain('tp = l sqrt(2 Pu');
  });

  it('J8 bearing: Pp = 0.85 f\'c A1 sqrt(A2/A1) <= 1.7 f\'c A1, phi 0.65, and f\'c matters', () => {
    // A1 = 64, A2 = 256: sqrt = 2 -> Pp = 0.85 x 3000 x 64 x 2 = 326,400 lb
    const b3 = bearingStrength(3000, 64, 256);
    expect(b3.Pp).toBeCloseTo(326400, 6);
    expect(b3.phiPp).toBeCloseTo(0.65 * 326400, 6);
    // A2/A1 = 100: capped by the 1.7 f'c A1 limit (sqrt <= 2)
    expect(bearingStrength(3000, 64, 6400).Pp).toBeCloseTo(1.7 * 3000 * 64, 6);
    expect(bearingStrength(5000, 64, 256).Pp / b3.Pp).toBeCloseTo(5000 / 3000, 9);
  });

  it('W-shape form: X, lambda and n\' (DG1 3.1.2)', () => {
    const r = plateCompressionW(100000, 16, 14, 8, 6.5, 36000, 0.65 * 0.85 * 3000 * 16 * 14);
    expect(r.nPrime).toBeCloseTo(Math.sqrt(8 * 6.5) / 4, 9);
    expect(r.lambda).toBeGreaterThan(0);
    expect(r.lambda).toBeLessThanOrEqual(1);
    expect(r.l).toBeGreaterThanOrEqual(r.m);
  });

  it('plate thickness for tension: tp = sqrt(4 Tu x / (0.9 Fy b_eff))', () => {
    // Tu = 5,000 lb, x = 1.5 in, b_eff = 3 in, Fy 36 ksi: sqrt(4 x 5000 x 1.5 / (0.9 x 36000 x 3)) = sqrt(0.3086) = 0.5556 in
    const t = plateTension(5000, 1.5, 3, 36000);
    expect(t.tReq).toBeCloseTo(0.5556, 3);
    expect(roundUpThickness(t.tReq)).toBe(0.625);
  });

  it('rounds up to standard plate thicknesses', () => {
    expect(roundUpThickness(0.51)).toBe(0.625);
    expect(roundUpThickness(0.76)).toBe(0.875);
    expect(roundUpThickness(1.01)).toBe(1.25);
    expect(roundUpThickness(0.5)).toBe(0.5);
    expect(roundUpThickness(1.26)).toBe(1.5);
  });

  it('small eccentricity: bearing length Y = N - 2e, no rod tension', () => {
    const r = plateMoment(30000, 30000 * 1, 12, 12, 5, 3, 36000, 0.65 * 0.85 * 3000 * 2);
    expect(r.eccentricity).toBe('small');
    expect(r.Y).toBeCloseTo(12 - 2, 9);
    expect(r.Tu).toBe(0);
  });

  it('large eccentricity: moment equilibrium about the rod line holds, Tu = qmax Y - Pu', () => {
    const N = 14;
    const B = 12;
    const f = 6;
    const Pu = 8000;
    const Mu = 8000 * 15; // e = 15 in
    const fcPhi = 0.65 * 0.85 * 3000 * 2;
    const r = plateMoment(Pu, Mu, N, B, f, 3, 36000, fcPhi);
    expect(r.eccentricity).toBe('large');
    const qmax = fcPhi * B;
    expect(r.Tu).toBeCloseTo(qmax * r.Y - Pu, 6);
    // Take moments about the rod: Pu (e + f) = C (f + N/2 - Y/2)
    const C = qmax * r.Y;
    expect(Pu * (15 + f)).toBeCloseTo(C * (f + N / 2 - r.Y / 2), 4);
    expect(r.tBearing).toBeGreaterThan(0);
  });

  it('reports a failure when the plate is too small for the moment', () => {
    const r = plateMoment(50000, 50000 * 40, 8, 8, 3, 2, 36000, 0.65 * 0.85 * 3000 * 2);
    expect(r.ok).toBe(false);
  });
});

describe('weld of the HSS to the plate', () => {
  it('minimum fillet size by the thicker part (AISC 360-22 Table J2.4)', () => {
    expect(minFilletWeld(0.25)).toBeCloseTo(1 / 8, 9);
    expect(minFilletWeld(0.375)).toBeCloseTo(3 / 16, 9);
    expect(minFilletWeld(0.5)).toBeCloseTo(3 / 16, 9);
    expect(minFilletWeld(0.625)).toBeCloseTo(1 / 4, 9);
    expect(minFilletWeld(0.75)).toBeCloseTo(1 / 4, 9);
    expect(minFilletWeld(1)).toBeCloseTo(5 / 16, 9);
  });

  it('maximum size along an edge (J2.2b)', () => {
    expect(maxFilletWeld(0.2)).toBeCloseTo(0.2, 9);
    expect(maxFilletWeld(0.233)).toBeCloseTo(0.233, 9);
    expect(maxFilletWeld(0.3)).toBeCloseTo(0.3 - 1 / 16, 9);
  });

  it('weld length of a 4x4x1/4 HSS all around and the E70XX capacity per inch', () => {
    const t = hssSection(4, 4, 0.25, 0.93).t; // 0.2325 in design wall
    const L = hssWeldLength(4, 4, t);
    // L = 2 (4 + 4) - (8 - 2 pi) x Ro, Ro = 2 t
    expect(L).toBeCloseTo(16 - (8 - 2 * Math.PI) * 2 * t, 9);
    const w = designHssWeld(4, 4, t, 0.375, 10000, 0, 0);
    // demand = T / L; phi Rn = 0.75 x 0.6 x 70,000 x 0.7071 w = 22,274 w lb/in: required w = demand / 22,274
    expect(w.demandPerIn).toBeCloseTo(10000 / L, 6);
    expect(w.required).toBeCloseTo(10000 / L / 22274, 3);
    expect(w.size).toBeCloseTo(3 / 16, 9); // minimum governs
    expect(w.ok).toBe(true);
  });

  it('a large demand sizes the weld above the minimum and fails when it exceeds the tube wall', () => {
    const t = hssSection(6, 6, 0.375, 0.93).t; // 0.349 in: maximum 1/4 in (J2.2b), minimum 3/16 in (plate 1/2)
    const big = designHssWeld(6, 6, t, 0.5, 100000, 0, 0);
    expect(big.min).toBeCloseTo(3 / 16, 9);
    expect(big.size).toBeCloseTo(1 / 4, 9);
    expect(big.ok).toBe(true);
    const huge = designHssWeld(6, 6, t, 0.5, 200000, 0, 0);
    expect(huge.ok).toBe(false);
    // the 4x4x1/4 tube (0.233 in wall): the weld cannot exceed 3/16 in, so the minimum is held to the wall
    const thin = hssSection(4, 4, 0.25, 0.93).t;
    expect(designHssWeld(4, 4, thin, 0.75, 0, 0, 0).size).toBeCloseTo(3 / 16, 9);
  });

  it('weld group section modulus of the closed rectangle', () => {
    expect(weldSectionModulus(4, 4)).toBeCloseTo(16 / 3 + 16, 9);
  });
});

describe('designSteelBase', () => {
  const post = { H: 4, B: 4, tNom: 0.25 };
  it('compression only: minimum 3/8 plate, 4 rods, a labelled result and the footing requirement', () => {
    const d = designSteelBase({ post, fc: 3000, cases: [{ name: 'D + S', P: 10000, V: 0, M: 0, seismic: false }] });
    expect(d.ok).toBe(true);
    expect(d.plate.t).toBe(0.375);
    expect(d.rods.count).toBe(4);
    expect(d.weld.size).toBeCloseTo(3 / 16, 9);
    expect(d.label).toMatch(/^PL 3\/8 x [\d.]+ x [\d.]+ A36, 4 F1554 Gr 36 5\/8 in rods$/);
    expect(d.footing.minDepth).toBeCloseTo(d.rods.hef + 3, 9);
    // Snug tight (the default): the specified cover (1.5 in for a 5/8 in rod) plus half the rod, ACI 318-19 17.9.2 with 20.5.1.3.
    expect(d.footing.caMin).toBeCloseTo(1.5 + d.rods.diameter / 2, 9);
    const t = designSteelBase({ post, fc: 3000, install: 'torqued', cases: [{ name: 'D + S', P: 10000, V: 0, M: 0, seismic: false }] });
    expect(t.footing.caMin).toBeCloseTo(6 * t.rods.diameter, 9);
    expect(d.calcs.join('\n')).toContain('Pp = 0.85');
  });

  it('uplift thickens the plate (bending about the bolt line) and deepens the embedment', () => {
    const dn = designSteelBase({ post, fc: 3000, cases: [{ name: 'D', P: 5000, V: 0, M: 0, seismic: false }] });
    const up = designSteelBase({ post, fc: 3000, cases: [{ name: '0.9D + W', P: -24000, V: 2000, M: 0, seismic: false }] });
    expect(up.ok).toBe(true);
    expect(up.plate.tRequired).toBeGreaterThan(dn.plate.tRequired);
    expect(up.plate.t).toBeGreaterThanOrEqual(0.5);
    expect(up.rods.hef).toBeGreaterThan(dn.rods.hef - 1e-9);
  });

  it('f\'c 3000 / 4000 / 5000 changes the embedment and the footing edge of the same uplift', () => {
    const run = (P: number): { edge: number; hef: number }[] =>
      ([3000, 4000, 5000] as const).map((fc) => {
        const d = designSteelBase({ post, fc, cases: [{ name: '0.9D + W', P, V: 0, M: 0, seismic: false }] });
        expect(d.ok).toBe(true);
        return { edge: d.footing.edge, hef: d.rods.hef };
      });
    const a = run(-60000);
    expect(a[0]!.hef).toBeGreaterThan(a[1]!.hef);
    expect(a[1]!.hef).toBeGreaterThan(a[2]!.hef);
    const b = run(-26000);
    expect(b[0]!.edge).toBeGreaterThan(b[2]!.edge);
  });

  it('a fixed base (moment) is designed with the eccentricity method', () => {
    const d = designSteelBase({ post: { H: 6, B: 6, tNom: 0.25 }, fc: 4000, cases: [{ name: '1.2D + E', P: 8000, V: 3000, M: 8000 * 14, seismic: true }] , sdcCtoF: true, footingEdge: 18 });
    expect(d.calcs.join('\n')).toMatch(/eccentricity/);
    expect(d.ok).toBe(true);
  });

  it('SDC C-F earthquake cases need at least as much embedment as the same case in SDC A', () => {
    const cases = [{ name: '0.9D + E', P: -20000, V: 3000, M: 0, seismic: true }];
    const a = designSteelBase({ post, fc: 3000, cases, footingEdge: 18, sdcCtoF: false });
    const d = designSteelBase({ post, fc: 3000, cases, footingEdge: 18, sdcCtoF: true });
    expect(d.rods.hef).toBeGreaterThanOrEqual(a.rods.hef);
  });

  it('reports a failure when no rod size works', () => {
    const d = designSteelBase({ post, fc: 3000, cases: [{ name: 'x', P: -900000, V: 0, M: 0, seismic: false }] });
    expect(d.ok).toBe(false);
    expect(d.failures.length).toBeGreaterThan(0);
  });
});
