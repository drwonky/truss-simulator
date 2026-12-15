import { describe, expect, it } from 'vitest';
import { buildLoadCases } from '@/loads';
import { DEFAULT_SNOW_CALC, computeSnow, computeSnowForSlopes, slopeFactor, snowCe, snowCt, snowIs, type SnowCalcInput } from '@/loads/snow';
import { riseToAngle, radToDeg } from '@/units';
import { makeCtx } from './fixtures';

const DEG_5_12 = radToDeg(riseToAngle(5));
const base: SnowCalcInput = { ...DEFAULT_SNOW_CALC, edition: 'asce7-16', start: 'pf', value: 25, thermal: 'cold' };

describe('ASCE 7 snow calculator', () => {
  it('5/12 is 22.62 degrees', () => expect(DEG_5_12).toBeCloseTo(22.62, 2));

  it('table values', () => {
    expect(snowCe('C', 'partially')).toBe(1.0);
    expect(snowCe('B', 'sheltered')).toBe(1.2);
    expect(snowCe('D', 'fully')).toBe(0.8);
    expect(snowIs('III')).toBe(1.1);
    expect(snowCt({ thermal: 'unheated' })).toBe(1.2);
    expect(snowCt({ thermal: 'custom', ct: 1.15 })).toBe(1.15);
  });

  it('user case: Pf 25, Ct 1.1, non-slippery, 5/12 gives ps 25.0', () => {
    for (const edition of ['asce7-22', 'asce7-16', 'asce7-10'] as const) {
      const r = computeSnow({ ...base, edition }, DEG_5_12);
      expect(r.Cs).toBe(1);
      expect(r.ps).toBeCloseTo(25, 6);
    }
  });

  it('user case, slippery: Cs = 1 - (22.62 - 10)/60 = 0.790, ps 19.7', () => {
    const r = computeSnow({ ...base, slippery: true }, DEG_5_12);
    expect(r.Cs).toBeCloseTo(1 - (DEG_5_12 - 10) / 60, 9);
    expect(r.Cs).toBeCloseTo(0.79, 2);
    expect(r.ps).toBeCloseTo(19.74, 1);
    expect(r.steps.join('\n')).toContain('Fig 7.4-1b');
  });

  it('slope factor charts', () => {
    expect(slopeFactor(1.0, false, 30).Cs).toBe(1);
    expect(slopeFactor(1.0, false, 50).Cs).toBeCloseTo(0.5, 9);
    expect(slopeFactor(1.0, true, 5).Cs).toBe(1);
    expect(slopeFactor(1.0, true, 37.5).Cs).toBeCloseTo(1 - 32.5 / 65, 9);
    expect(slopeFactor(1.1, false, 37.5).Cs).toBe(1);
    expect(slopeFactor(1.1, false, 70).Cs).toBe(0);
    expect(slopeFactor(1.2, false, 45).Cs).toBe(1);
    expect(slopeFactor(1.2, true, 45).Cs).toBeCloseTo(1 - 30 / 55, 9);
    expect(slopeFactor(1.3, true, 80).Cs).toBe(0);
    expect(slopeFactor(1.15, false, 41.25).Cs).toBeCloseTo(1, 6); // halfway between 37.5 and 45
  });

  it('from pg: pf = 0.7 Ce Ct Is pg (7-16)', () => {
    const r = computeSnow({ ...base, start: 'pg', value: 40, exposure: 'B', roofExposure: 'sheltered', thermal: 'unheated', riskCategory: 'III' }, 20);
    expect(r.pf).toBeCloseTo(0.7 * 1.2 * 1.2 * 1.1 * 40, 9); // 44.352
    expect(r.Is).toBe(1.1);
    // Ct 1.2 non-slippery: Cs = 1 at 20 degrees
    expect(r.ps).toBeCloseTo(44.352, 3);
  });

  it('7-22 drops Is (risk category is in the map value)', () => {
    const r = computeSnow({ ...base, edition: 'asce7-22', start: 'pg', value: 40, thermal: 'unheated', riskCategory: 'III' }, 20);
    expect(r.Is).toBeUndefined();
    expect(r.pf).toBeCloseTo(0.7 * 1.0 * 1.2 * 40, 9);
  });

  it('low slope minimum (7-16): pg <= 20 gives Is*pg, pg > 20 gives 20*Is; only under 15 degrees', () => {
    const a = computeSnow({ ...base, start: 'pg', value: 15, thermal: 'heated', roofExposure: 'fully', riskCategory: 'II' }, 5);
    expect(a.pf).toBeCloseTo(0.7 * 0.9 * 15, 9); // 9.45
    expect(a.pm).toBeCloseTo(15, 9);
    expect(a.ps).toBeCloseTo(15, 9);
    const b = computeSnow({ ...base, start: 'pg', value: 50, thermal: 'heated', riskCategory: 'IV' }, 10);
    expect(b.pf).toBeCloseTo(42, 9);
    expect(b.pm).toBeCloseTo(24, 9);
    expect(b.ps).toBeCloseTo(42, 9);
    const c = computeSnow({ ...base, start: 'pg', value: 15, thermal: 'heated', riskCategory: 'II' }, 20);
    expect(c.pm).toBeUndefined();
    expect(c.ps).toBeCloseTo(10.5, 9);
  });

  it('rain-on-snow adds 5 psf (not 7-22: 8) when pg <= 20 and slope < W/50', () => {
    const inp = { ...base, start: 'pg' as const, value: 20, thermal: 'heated' as const };
    const r = computeSnow(inp, 0.5, 40);
    expect(r.rainOnSnow).toBe(5);
    expect(r.ps).toBeCloseTo(20 + 5, 9); // pm 20 governs, surcharge on top
    expect(computeSnow(inp, 1, 40).rainOnSnow).toBe(0); // 1 deg >= 40/50
    expect(computeSnow({ ...inp, edition: 'asce7-22' }, 0.5, 40).rainOnSnow).toBe(8);
    expect(computeSnow({ ...inp, value: 30 }, 0.5, 40).rainOnSnow).toBe(0);
  });

  it('multiple slopes give one block per distinct slope', () => {
    const r = computeSnowForSlopes({ ...base, slippery: true }, [10, 10, 30]);
    expect(r.results).toHaveLength(2);
    expect(r.results[0]!.Cs).toBe(1);
    expect(r.results[1]!.Cs).toBeCloseTo(1 - 20 / 60, 9);
  });
});

describe('snow calculator in the load cases', () => {
  const ctx = makeCtx(); // slope 0.5 = 26.565 degrees
  const w = (cases: ReturnType<typeof buildLoadCases>): number[] => {
    const s = cases.find((c) => c.id === 'S')!;
    return s.loads.map((l) => (l.kind === 'distributed' ? l.wStart : 0));
  };
  it('non-slippery Ct 1.1 keeps the entered pf', () => {
    const out = w(buildLoadCases([{ id: 's', type: 'snow', psf: 99, calc: base }], ctx));
    for (const v of out) expect(v).toBeCloseTo((25 * 24) / 144, 9);
    expect(out.length).toBe(6);
  });
  it('slippery reduces by the Cs of the actual chord slope', () => {
    const cs = 1 - (Math.atan(0.5) * (180 / Math.PI) - 10) / 60;
    for (const v of w(buildLoadCases([{ id: 's', type: 'snow', psf: 99, calc: { ...base, slippery: true } }], ctx))) {
      expect(v).toBeCloseTo((25 * cs * 24) / 144, 9);
    }
  });
});
