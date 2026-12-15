import { describe, expect, it } from 'vitest';
import { buildLoadCases, computeUnbalanced, resolveGroundSnow, roofSides, SNOW_UNBAL_LEFT, SNOW_UNBAL_RIGHT, DEFAULT_SNOW_CALC } from '@/loads';
import type { AnalysisLoad } from '@/model/types';
import type { LoadInput } from '@/analysis/types';
import { makeCtx, totalDown } from './fixtures';

const ctx = makeCtx();
const dist = (loads: AnalysisLoad[]) => loads.filter((l): l is Extract<AnalysisLoad, { kind: 'distributed' }> => l.kind === 'distributed');
const caseOf = (inputs: LoadInput[], id: string, c = ctx) => buildLoadCases(inputs, c).find((x) => x.id === id);

describe('ASCE 7 7.6.1 unbalanced snow, user truss (36 ft, 5/12, pf 25, Ce 1.0, Ct 1.1, Is 1.0)', () => {
  const calc = { ...DEFAULT_SNOW_CALC, edition: 'asce7-16' as const, start: 'pf' as const, value: 25, thermal: 'cold' as const };
  const g = resolveGroundSnow({ psf: 25, calc })!;
  const theta = (Math.atan(5 / 12) * 180) / Math.PI;

  it('back-computes pg from pf', () => {
    expect(g.pg).toBeCloseTo(32.4675, 3);
    expect(g.Is).toBe(1);
  });

  it('general case (trusses): hd, gamma, S, surcharge', () => {
    const r = computeUnbalanced({ edition: 'asce7-16', pg: g.pg, Is: g.Is, W: 18, thetaDeg: theta, rafterRule: false });
    expect(r.rule).toBe('general');
    expect(r.hd).toBeCloseTo(1.3768, 3);
    expect(r.gamma).toBeCloseTo(18.2208, 3);
    expect(r.S).toBeCloseTo(2.4, 9);
    expect(r.surchargePsf).toBeCloseTo(16.193, 2);
    expect(r.surchargeWidthFt).toBeCloseTo(5.6877, 3);
    expect(r.windwardFactor).toBe(0.3);
  });

  it('rafter rule: windward 0, leeward Is*pg', () => {
    const r = computeUnbalanced({ edition: 'asce7-16', pg: g.pg, Is: g.Is, W: 18, thetaDeg: theta, rafterRule: true });
    expect(r.rule).toBe('rafter');
    expect(r.leewardUniform).toBeCloseTo(32.4675, 3);
    expect(r.windwardFactor).toBe(0);
  });

  it('rafter rule is ignored above W = 20 ft; gamma is capped at 30 pcf', () => {
    const r = computeUnbalanced({ edition: 'asce7-16', pg: 150, Is: 1, W: 24, thetaDeg: theta, rafterRule: true });
    expect(r.rule).toBe('general');
    expect(r.gamma).toBe(30);
  });

  it('7-22 has no importance factor in the pg back-calculation', () => {
    const g22 = resolveGroundSnow({ psf: 25, calc: { ...calc, edition: 'asce7-22', riskCategory: 'III' } })!;
    expect(g22.Is).toBe(1);
    expect(g22.pg).toBeCloseTo(32.4675, 3);
    const g16 = resolveGroundSnow({ psf: 25, calc: { ...calc, riskCategory: 'III' } })!;
    expect(g16.pg).toBeCloseTo(25 / (0.7 * 1.1 * 1.1), 6);
  });
});

describe('slope limits', () => {
  const at = (rise: number) => computeUnbalanced({ edition: 'asce7-16', pg: 40, Is: 1, W: 15, thetaDeg: (Math.atan(rise / 12) * 180) / Math.PI, rafterRule: false });
  it('not required below 1/2 on 12 and above 7 on 12; required at the limits', () => {
    expect(at(0.4).required).toBe(false);
    expect(at(0.5).required).toBe(true);
    expect(at(7).required).toBe(true);
    expect(at(7.1).required).toBe(false);
    expect(at(0).required).toBe(false);
  });
});

describe('unbalanced load cases', () => {
  // fixture: W = 11 ft each side (overhangs included), slope 0.5 (6 on 12), spacing 24 in
  it('roofSides reads W and slope of each side', () => {
    const s = roofSides(ctx);
    expect(s.left.W).toBeCloseTo(11, 9);
    expect(s.right.W).toBeCloseTo(11, 9);
    expect(s.left.thetaDeg).toBeCloseTo((Math.atan(0.5) * 180) / Math.PI, 6);
  });

  it('rafter rule: leeward Is*pg uniform, windward zero', () => {
    const inputs: LoadInput[] = [{ id: 's', type: 'snow', psf: 30, pg: 40, unbalanced: true, rafterRule: true }];
    const L = caseOf(inputs, SNOW_UNBAL_LEFT)!;
    const R = caseOf(inputs, SNOW_UNBAL_RIGHT)!;
    expect(totalDown(ctx, L.loads)).toBeCloseTo((40 * 24 * 132) / 144, 6);
    expect(totalDown(ctx, R.loads)).toBeCloseTo((40 * 24 * 132) / 144, 6);
    expect(dist(L.loads).every((l) => l.wStart === (l.element === 'e1' || l.element === 'e2' || l.element === 'e3' ? 40 * 24 / 144 : 0))).toBe(true);
  });

  it('general case: windward 0.3 ps, leeward ps plus the surcharge near the ridge', () => {
    const inputs: LoadInput[] = [{ id: 's', type: 'snow', psf: 30, pg: 40, unbalanced: true }];
    const L = caseOf(inputs, SNOW_UNBAL_LEFT)!;
    const r = computeUnbalanced({ edition: 'asce7-16', pg: 40, Is: 1, W: 11, thetaDeg: (Math.atan(0.5) * 180) / Math.PI, rafterRule: false });
    expect(r.hd).toBeCloseTo(1.043, 3);
    expect(r.surchargeWidthFt).toBeCloseTo(8 * r.hd! * Math.SQRT2 / 3, 9);
    const base = (30 * 24 * 132) / 144 * (1 + 0.3);
    const sur = (r.surchargePsf! * 24 / 144) * r.surchargeWidthFt! * 12;
    expect(totalDown(ctx, L.loads)).toBeCloseTo(base + sur, 6);
    // surcharge sits on the left of the peak
    const surLoads = dist(L.loads).filter((l) => l.a !== undefined);
    expect(surLoads.length).toBeGreaterThan(0);
  });

  it('without pg the legacy simplified rule is kept', () => {
    const L = caseOf([{ id: 's', type: 'snow', psf: 30, unbalanced: true }], SNOW_UNBAL_LEFT)!;
    expect(totalDown(ctx, L.loads)).toBeCloseTo(5 * 132 * 1.8, 9);
  });

  it('steep roofs (over 7 on 12) get no unbalanced cases', () => {
    const steep = makeCtx();
    steep.analysis.nodes = steep.analysis.nodes.map((n) => ({ ...n, y: n.y * 2 }));
    const ids = buildLoadCases([{ id: 's', type: 'snow', psf: 30, pg: 40, unbalanced: true }], steep).map((c) => c.id);
    expect(ids).toEqual(['S']);
  });

  it('a roof without a ridge (mono) gets no unbalanced cases', () => {
    const mono = makeCtx({ xPeak: 252 });
    expect(buildLoadCases([{ id: 's', type: 'snow', psf: 30, pg: 40, unbalanced: true, rafterRule: true }], mono).map((c) => c.id)).toEqual(['S']);
  });
});
