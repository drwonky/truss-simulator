import { describe, expect, it } from 'vitest';
import {
  buildLoadCases,
  psfToLbPerIn,
  resolveSnowPsf,
  SNOW_UNBAL_LEFT,
  SNOW_UNBAL_RIGHT,
  UNBALANCED_LEEWARD_FACTOR,
  UNBALANCED_WINDWARD_FACTOR,
} from '@/loads';
import type { AnalysisLoad } from '@/model/types';
import type { LoadInput } from '@/analysis/types';
import { elementGeom, makeCtx, totalDown } from './fixtures';

const ctx = makeCtx();
const SLOPED_TOP = 2 * (Math.hypot(12, 6) + 2 * Math.hypot(60, 30)); // 295.16 in
const HORIZ_TOP = 264;

const caseOf = (inputs: LoadInput[], id: string, c = ctx) => buildLoadCases(inputs, c).find((x) => x.id === id);
const distributed = (loads: AnalysisLoad[]) =>
  loads.filter((l): l is Extract<AnalysisLoad, { kind: 'distributed' }> => l.kind === 'distributed');

describe('psf to plf conversion', () => {
  it('30 psf at 24 in o.c. is 60 plf = 5 lb/in', () => {
    expect(psfToLbPerIn(30, 24)).toBeCloseTo(5, 12);
    const s = caseOf([{ id: 's', type: 'snow', psf: 30 }], 'S')!;
    for (const l of distributed(s.loads)) {
      expect(l.wStart).toBeCloseTo(5, 12);
      expect(l.wEnd).toBeCloseTo(5, 12);
    }
  });

  it('scales with spacing', () => {
    const c = makeCtx({ spacing: 16 });
    const d = caseOf([{ id: 't', type: 'tcdl', psf: 10 }], 'D', c)!;
    expect(distributed(d.loads)[0]!.wStart).toBeCloseTo((10 * 16) / 144, 12);
  });
});

describe('uniform chord loads', () => {
  it('tcdl is projected (MiTek convention: psf on the horizontal projection) on every top chord element including overhangs', () => {
    const d = caseOf([{ id: 't', type: 'tcdl', psf: 10 }], 'D')!;
    const ds = distributed(d.loads);
    expect(ds.map((l) => l.element).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(ds.every((l) => l.direction === 'projected' && l.a === undefined && l.b === undefined)).toBe(true);
    expect(totalDown(ctx, d.loads)).toBeCloseTo(psfToLbPerIn(10, 24) * HORIZ_TOP, 9);
  });

  it('tcdl with alongSlope applies per unit length along the slope (conservative)', () => {
    const d = caseOf([{ id: 't', type: 'tcdl', psf: 10, alongSlope: true }], 'D')!;
    expect(distributed(d.loads).every((l) => l.direction === 'global')).toBe(true);
    expect(totalDown(ctx, d.loads)).toBeCloseTo(psfToLbPerIn(10, 24) * SLOPED_TOP, 9);
  });

  it('snow and roof live are projected: total = w * horizontal extent', () => {
    const cases = buildLoadCases(
      [
        { id: 's', type: 'snow', psf: 30 },
        { id: 'r', type: 'roofLive', psf: 20 },
      ],
      ctx,
    );
    const S = cases.find((c) => c.id === 'S')!;
    const Lr = cases.find((c) => c.id === 'Lr')!;
    expect(distributed(S.loads).every((l) => l.direction === 'projected')).toBe(true);
    expect(totalDown(ctx, S.loads)).toBeCloseTo(5 * HORIZ_TOP, 9);
    expect(totalDown(ctx, Lr.loads)).toBeCloseTo(psfToLbPerIn(20, 24) * HORIZ_TOP, 9);
    expect(S.type).toBe('S');
    expect(Lr.type).toBe('Lr');
  });

  it('bcdl is global on the bottom chord only', () => {
    const d = caseOf([{ id: 'b', type: 'bcdl', psf: 10 }], 'D')!;
    expect(distributed(d.loads).map((l) => l.element)).toEqual(['b1', 'b2']);
    expect(totalDown(ctx, d.loads)).toBeCloseTo(psfToLbPerIn(10, 24) * 240, 9);
  });

  it('merges tcdl, bcdl and solar into one D case', () => {
    const cases = buildLoadCases(
      [
        { id: 't', type: 'tcdl', psf: 10 },
        { id: 'b', type: 'bcdl', psf: 10 },
        { id: 'sa', type: 'solarArea', psf: 3, range: { x0: 0, x1: 120 } },
      ],
      ctx,
    );
    expect(cases.map((c) => c.id)).toEqual(['D']);
    const expected =
      psfToLbPerIn(10, 24) * HORIZ_TOP + psfToLbPerIn(10, 24) * 240 + psfToLbPerIn(3, 24) * 120;
    expect(totalDown(ctx, cases[0]!.loads)).toBeCloseTo(expected, 9);
  });

  it('orders cases D, L, Lr, S and omits empty cases', () => {
    const cases = buildLoadCases(
      [
        { id: 's', type: 'snow', psf: 30 },
        { id: 'z', type: 'snow', psf: 0 },
        { id: 'r', type: 'roofLive', psf: 20 },
        { id: 't', type: 'tcdl', psf: 10 },
        { id: 'a', type: 'atticLive', psf: 0, range: { x0: 0, x1: 10 } },
      ],
      ctx,
    );
    expect(cases.map((c) => c.id)).toEqual(['D', 'Lr', 'S']);
    expect(buildLoadCases([{ id: 's', type: 'snow', psf: 0 }], ctx)).toEqual([]);
  });
});

describe('partial ranges', () => {
  it('attic live is clipped exactly, in distance from end i of each element', () => {
    const L = caseOf([{ id: 'a', type: 'atticLive', psf: 40, range: { x0: 50, x1: 150 } }], 'L')!;
    const ds = distributed(L.loads);
    expect(ds).toHaveLength(2);
    const b1 = ds.find((l) => l.element === 'b1')!;
    const b2 = ds.find((l) => l.element === 'b2')!;
    expect([b1.a, b1.b]).toEqual([50, 120]);
    expect([b2.a, b2.b]).toEqual([0, 30]);
    expect(b1.direction).toBe('global');
    expect(b1.wStart).toBeCloseTo(psfToLbPerIn(40, 24), 12);
    expect(totalDown(ctx, L.loads)).toBeCloseTo(psfToLbPerIn(40, 24) * 100, 9);
  });

  it('omits a/b when a range covers a whole element and skips elements outside', () => {
    const L = caseOf([{ id: 'a', type: 'atticLive', psf: 10, range: { x0: 0, x1: 120 } }], 'L')!;
    const ds = distributed(L.loads);
    expect(ds).toHaveLength(1);
    expect(ds[0]!.element).toBe('b1');
    expect('a' in ds[0]!).toBe(false);
  });

  it('accepts a reversed range (x0 > x1)', () => {
    const L = caseOf([{ id: 'a', type: 'atticLive', psf: 10, range: { x0: 90, x1: 30 } }], 'L')!;
    expect([distributed(L.loads)[0]!.a, distributed(L.loads)[0]!.b]).toEqual([30, 90]);
  });

  it('solar area is projected on sloped elements: a/b along the slope, total on the horizontal range', () => {
    const D = caseOf([{ id: 'sa', type: 'solarArea', psf: 4, range: { x0: 30, x1: 90 } }], 'D')!;
    const ds = distributed(D.loads);
    expect(ds.map((l) => l.element)).toEqual(['e2', 'e3']);
    const k = Math.hypot(60, 30) / 60; // slope factor
    const e2 = ds[0]!;
    expect(e2.direction).toBe('projected');
    expect(e2.a).toBeCloseTo(30 * k, 9);
    expect(e2.b).toBeCloseTo(60 * k, 9);
    const e3 = ds[1]!;
    expect(e3.a).toBeCloseTo(0, 9);
    expect(e3.b).toBeCloseTo(30 * k, 9);
    expect(totalDown(ctx, D.loads)).toBeCloseTo(psfToLbPerIn(4, 24) * 60, 9);
  });

  it('clips correctly on an element oriented right-to-left (end i at the right)', () => {
    const D = caseOf([{ id: 'sa', type: 'solarArea', psf: 5, range: { x0: 245, x1: 250 } }], 'D')!;
    const e6 = distributed(D.loads).find((l) => l.element === 'e6')!;
    const k = Math.hypot(12, 6) / 12;
    // end i is at x = 252, so x = 250 is 2*k from i and x = 245 is 7*k from i
    expect(e6.a).toBeCloseTo(2 * k, 9);
    expect(e6.b).toBeCloseTo(7 * k, 9);
    expect(totalDown(ctx, D.loads)).toBeCloseTo(psfToLbPerIn(5, 24) * 5, 9);
  });
});

describe('point loads', () => {
  const pt = (loads: AnalysisLoad[]) => loads.filter((l) => l.kind === 'elementPoint');

  it('person lands at the right x on a slope (top chord, case Lr)', () => {
    const cases = buildLoadCases([{ id: 'p', type: 'person', lb: 250, x: 30 }], ctx);
    expect(cases.map((c) => c.id)).toEqual(['Lr']);
    const [l] = pt(cases[0]!.loads);
    expect(l).toMatchObject({ kind: 'elementPoint', element: 'e2', fx: 0, fy: -250 });
    expect((l as { at: number }).at).toBeCloseTo(30 * (Math.hypot(60, 30) / 60), 9);
  });

  it('person on the right slope and on the overhangs', () => {
    const at = (x: number) => {
      const c = caseOf([{ id: 'p', type: 'person', lb: 250, x }], 'Lr')!;
      const l = pt(c.loads)[0] as { element: string; at: number };
      return l;
    };
    const right = at(150);
    expect(right.element).toBe('e4');
    expect(right.at).toBeCloseTo(30 * Math.hypot(60, 30) / 60, 9);
    const left = at(-6);
    expect(left.element).toBe('e1');
    expect(left.at).toBeCloseTo(Math.hypot(12, 6) / 2, 9);
    const rightOver = at(246); // e6 is oriented right-to-left: i at x = 252
    expect(rightOver.element).toBe('e6');
    expect(rightOver.at).toBeCloseTo(6 * (Math.hypot(12, 6) / 12), 9);
  });

  it('a person beyond the chord is clamped to the chord end', () => {
    const l = pt(caseOf([{ id: 'p', type: 'person', lb: 250, x: -100 }], 'Lr')!.loads)[0] as {
      element: string;
      at: number;
    };
    expect(l.element).toBe('e1');
    expect(l.at).toBeCloseTo(0, 12);
    const r = pt(caseOf([{ id: 'p', type: 'person', lb: 250, x: 999 }], 'Lr')!.loads)[0] as {
      element: string;
      at: number;
    };
    expect(r.element).toBe('e6');
    expect(r.at).toBeCloseTo(0, 12);
  });

  it('at a shared node a single element carries the load', () => {
    const c = caseOf([{ id: 'p', type: 'person', lb: 100, x: 60 }], 'Lr')!;
    expect(pt(c.loads)).toHaveLength(1);
  });

  it('person on the bottom chord defaults to case L; caseType overrides', () => {
    const cases = buildLoadCases([{ id: 'p', type: 'person', lb: 250, x: 150, chord: 'bottom' }], ctx);
    expect(cases.map((c) => c.id)).toEqual(['L']);
    expect(pt(cases[0]!.loads)[0]).toMatchObject({ element: 'b2', at: 30 });
    const o = buildLoadCases([{ id: 'p', type: 'person', lb: 250, x: 10, chord: 'bottom', caseType: 'Lr' }], ctx);
    expect(o.map((c) => c.id)).toEqual(['Lr']);
    const t = buildLoadCases([{ id: 'p', type: 'person', lb: 250, x: 10, caseType: 'L' }], ctx);
    expect(t.map((c) => c.id)).toEqual(['L']);
  });

  it('solar points: one point load per x on the top chord, case D', () => {
    const D = caseOf([{ id: 'sp', type: 'solarPoints', lbEach: 15, xs: [30, 90, 200] }], 'D')!;
    const ps = pt(D.loads) as { element: string; fy: number }[];
    expect(ps.map((p) => p.element)).toEqual(['e2', 'e3', 'e5']);
    expect(ps.every((p) => p.fy === -15)).toBe(true);
    expect(totalDown(ctx, D.loads)).toBe(45);
  });

  it('custom point load keeps fx/fy as given (+y up) and goes to its case type', () => {
    const W = caseOf(
      [{ id: 'c', type: 'custom', caseType: 'W', point: { x: 30, chord: 'top', fx: 100, fy: 40 } }],
      'W',
    )!;
    expect(W.type).toBe('W');
    expect(W.loads[0]).toMatchObject({ kind: 'elementPoint', element: 'e2', fx: 100, fy: 40 });
  });

  it('a zero point load adds nothing', () => {
    expect(buildLoadCases([{ id: 'p', type: 'person', lb: 0, x: 10 }], ctx)).toEqual([]);
  });
});

describe('custom line loads', () => {
  it('projected and along-length lines convert plf to lb/in and honour the range', () => {
    const a = caseOf(
      [{ id: 'c', type: 'custom', caseType: 'L', line: { plf: 60, range: { x0: 0, x1: 120 }, chord: 'top', projected: true } }],
      'L',
    )!;
    expect(distributed(a.loads).every((l) => l.direction === 'projected' && Math.abs(l.wStart - 5) < 1e-12)).toBe(true);
    expect(totalDown(ctx, a.loads)).toBeCloseTo(5 * 120, 9);

    const b = caseOf(
      [{ id: 'c', type: 'custom', caseType: 'T', line: { plf: 12, range: { x0: 0, x1: 240 }, chord: 'bottom', projected: false } }],
      'T',
    )!;
    expect(distributed(b.loads).every((l) => l.direction === 'global' && l.wStart === 1)).toBe(true);
    expect(totalDown(ctx, b.loads)).toBeCloseTo(240, 9);
  });

  it('a custom with both point and line contributes both', () => {
    const c = caseOf(
      [
        {
          id: 'c',
          type: 'custom',
          caseType: 'D',
          point: { x: 100, chord: 'bottom', fx: 0, fy: -10 },
          line: { plf: 12, range: { x0: 0, x1: 120 }, chord: 'bottom', projected: false },
        },
      ],
      'D',
    )!;
    expect(c.loads).toHaveLength(2);
  });
});

describe('unbalanced snow', () => {
  const inputs: LoadInput[] = [{ id: 's', type: 'snow', psf: 30, unbalanced: true }];

  it('produces balanced plus left and right cases, all of type S', () => {
    const cases = buildLoadCases(inputs, ctx);
    expect(cases.map((c) => c.id)).toEqual(['S', SNOW_UNBAL_LEFT, SNOW_UNBAL_RIGHT]);
    expect(cases.every((c) => c.type === 'S')).toBe(true);
  });

  it('leeward side 1.5x, windward 0.3x of the balanced load, split at the peak', () => {
    const w = 5;
    const L = caseOf(inputs, SNOW_UNBAL_LEFT)!;
    const R = caseOf(inputs, SNOW_UNBAL_RIGHT)!;
    const byEl = (c: typeof L) => Object.fromEntries(distributed(c.loads).map((l) => [l.element, l.wStart]));
    expect(byEl(L)).toMatchObject({ e1: w * UNBALANCED_LEEWARD_FACTOR, e3: w * 1.5, e4: w * 0.3, e6: w * 0.3 });
    expect(byEl(R)).toMatchObject({ e1: w * UNBALANCED_WINDWARD_FACTOR, e3: w * 0.3, e4: w * 1.5, e6: w * 1.5 });
    const half = 132; // horizontal extent each side of the peak (-12..120, 120..252)
    expect(totalDown(ctx, L.loads)).toBeCloseTo(w * half * (1.5 + 0.3), 9);
    expect(totalDown(ctx, R.loads)).toBeCloseTo(w * half * (1.5 + 0.3), 9);
  });

  it('splits an element that straddles the peak', () => {
    const c = makeCtx({ xPeak: 100 }); // inside e3? no: e3 spans 60..120
    const L = caseOf(inputs, SNOW_UNBAL_LEFT, c)!;
    const e3 = distributed(L.loads).filter((l) => l.element === 'e3');
    expect(e3).toHaveLength(2);
    const k = Math.hypot(60, 30) / 60;
    const first = e3.find((l) => l.wStart === 7.5)!;
    const second = e3.find((l) => Math.abs(l.wStart - 1.5) < 1e-12)!;
    expect(first.a).toBeCloseTo(0, 9);
    expect(first.b).toBeCloseTo(40 * k, 9);
    expect(second.a).toBeCloseTo(40 * k, 9);
    expect(second.b).toBeCloseTo(60 * k, 9);
    expect(totalDown(c, L.loads)).toBeCloseTo(5 * (1.5 * 112 + 0.3 * 152), 9);
  });

  it('keeps non-unbalanced snow-type loads unchanged in the variants', () => {
    const cases = buildLoadCases(
      [...inputs, { id: 'drift', type: 'custom', caseType: 'S', point: { x: 30, chord: 'top', fx: 0, fy: -50 } }],
      ctx,
    );
    for (const id of ['S', SNOW_UNBAL_LEFT, SNOW_UNBAL_RIGHT]) {
      const c = cases.find((x) => x.id === id)!;
      expect(c.loads.filter((l) => l.kind === 'elementPoint')).toHaveLength(1);
    }
  });

  it('an unbalanced snow flag with no ridge (xPeak at the end) adds no variants', () => {
    const c = makeCtx({ xPeak: 252 });
    expect(buildLoadCases(inputs, c).map((x) => x.id)).toEqual(['S']);
  });

  it('a snow input without the flag adds no variants', () => {
    expect(buildLoadCases([{ id: 's', type: 'snow', psf: 30 }], ctx).map((c) => c.id)).toEqual(['S']);
  });

  it('zero snow psf with the flag produces no snow cases', () => {
    expect(buildLoadCases([{ id: 's', type: 'snow', psf: 0, unbalanced: true }], ctx)).toEqual([]);
  });
});

describe('snow region presets and validation', () => {
  it('uses the region psf when psf is omitted or NaN', () => {
    const a = { id: 's', type: 'snow', regionId: 'mid-atlantic-pacific-nw-lowlands' } as unknown as Extract<LoadInput, { type: 'snow' }>;
    expect(resolveSnowPsf(a)).toBe(20);
    expect(resolveSnowPsf({ ...a, psf: NaN })).toBe(20);
    const S = caseOf([{ ...a, psf: NaN }], 'S')!;
    expect(totalDown(ctx, S.loads)).toBeCloseTo(psfToLbPerIn(20, 24) * HORIZ_TOP, 9);
  });

  it('an explicit psf overrides the region', () => {
    expect(resolveSnowPsf({ id: 's', type: 'snow', psf: 42, regionId: 'no-snow' })).toBe(42);
  });

  it('throws for unknown regions, custom without a value, and missing psf', () => {
    const base = { id: 's', type: 'snow', psf: NaN } as const;
    expect(() => resolveSnowPsf({ ...base, regionId: 'atlantis' })).toThrow(/unknown snow region/);
    expect(() => resolveSnowPsf({ ...base, regionId: 'custom' })).toThrow(/enter psf/);
    expect(() => resolveSnowPsf({ ...base })).toThrow(/needs psf/);
  });

  it('throws on non-finite inputs, naming the load id', () => {
    expect(() => buildLoadCases([{ id: 'bad', type: 'tcdl', psf: Infinity }], ctx)).toThrow(/"bad"/);
    expect(() =>
      buildLoadCases([{ id: 'bad2', type: 'atticLive', psf: 1, range: { x0: NaN, x1: 1 } }], ctx),
    ).toThrow(/"bad2"/);
  });
});

describe('contexts without chords', () => {
  it('produces no loads when the chord is absent', () => {
    const c = makeCtx();
    c.elements = Object.fromEntries(Object.entries(c.elements).filter(([, e]) => e.role === 'web'));
    expect(buildLoadCases([{ id: 't', type: 'tcdl', psf: 10 }, { id: 'p', type: 'person', lb: 1, x: 0 }], c)).toEqual([]);
  });

  it('ignores near-vertical chord elements and elements with unknown nodes', () => {
    const c = makeCtx();
    c.analysis.nodes.push({ id: 'V', x: 0, y: 40 });
    c.elements['v1'] = { element: 'v1', member: 'mv', role: 'topChord', i: 'A', j: 'V', sStart: 0, sEnd: 0 };
    c.elements['v2'] = { element: 'v2', member: 'mv', role: 'topChord', i: 'A', j: 'nope', sStart: 0, sEnd: 0 };
    const d = caseOf([{ id: 't', type: 'tcdl', psf: 10 }], 'D', c)!;
    expect(distributed(d.loads).map((l) => l.element).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
  });
});

describe('fixture sanity', () => {
  it('sloped top chord length', () => {
    const sum = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'].reduce((s, id) => s + elementGeom(ctx, id).L, 0);
    expect(sum).toBeCloseTo(SLOPED_TOP, 9);
  });
});
