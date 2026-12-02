import { beforeEach, describe, expect, it } from 'vitest';
import { comboSetRegistry, loadTypeRegistry } from '@/core/registries';
import {
  ASCE7_ASD_ID,
  buildLoadCases,
  combineLoads,
  defaultLoadInputs,
  expandAsdCombinations,
  getLoadType,
  loadDurationFactor,
  registerComboSets,
  registerLoadTypes,
} from '@/loads';
import type { AnalysisLoad, LoadCase } from '@/model/types';
import type { LoadInput } from '@/analysis/types';
import { makeCtx, totalDown } from './fixtures';

const ctx = makeCtx();
const mk = (...types: LoadCase['type'][]): LoadCase[] =>
  types.map((t) => ({ id: t, type: t, label: t, loads: [] }));
const ids = (cases: LoadCase[]) => expandAsdCombinations(cases).map((c) => c.id);

describe('combination expansion', () => {
  it('standard set with D, L, Lr, S present', () => {
    expect(ids(mk('D', 'L', 'Lr', 'S'))).toEqual([
      'D',
      'D+L',
      'D+Lr',
      'D+S',
      'D+0.75L+0.75Lr',
      'D+0.75L+0.75S',
    ]);
  });

  it('no snow -> no snow combos', () => {
    const r = ids(mk('D', 'Lr'));
    expect(r).toEqual(['D', 'D+Lr']);
    expect(r.some((i) => i.includes('S'))).toBe(false);
  });

  it('no roof loads and no L -> D only; nothing present -> none', () => {
    expect(ids(mk('D'))).toEqual(['D']);
    expect(ids([])).toEqual([]);
  });

  it('L without a roof load: D, D+L only (0.75 combo needs a roof load)', () => {
    expect(ids(mk('D', 'L'))).toEqual(['D', 'D+L']);
  });

  it('Lr and S both present give separate combos, never together', () => {
    const combos = expandAsdCombinations(mk('D', 'Lr', 'S'));
    expect(combos.map((c) => c.id)).toEqual(['D', 'D+Lr', 'D+S']);
    expect(combos.every((c) => !(c.terms.some((t) => t.type === 'Lr') && c.terms.some((t) => t.type === 'S')))).toBe(true);
  });

  it('snow variants produce separate combos with variants set', () => {
    const cases = [
      ...mk('D', 'L', 'S'),
      { id: 'S-unbalL', type: 'S', label: 'x', loads: [] },
      { id: 'S-unbalR', type: 'S', label: 'x', loads: [] },
    ] as LoadCase[];
    const combos = expandAsdCombinations(cases);
    expect(combos.map((c) => c.id)).toEqual([
      'D',
      'D+L',
      'D+S',
      'D+S (unbal. L)',
      'D+S (unbal. R)',
      'D+0.75L+0.75S',
      'D+0.75L+0.75S (unbal. L)',
      'D+0.75L+0.75S (unbal. R)',
    ]);
    const u = combos.find((c) => c.id === 'D+S (unbal. L)')!;
    expect(u.variants).toEqual({ S: 'S-unbalL' });
    expect(u.label).toBe('D + S (unbal. L)');
    expect(combos.find((c) => c.id === 'D+S')!.variants).toBeUndefined();
  });

  it('custom S-type case ids get a generic suffix', () => {
    const combos = expandAsdCombinations([...mk('D'), { id: 'S-x', type: 'S', label: 'x', loads: [] }]);
    expect(combos.map((c) => c.id)).toEqual(['D', 'D+S (S-x)']);
    expect(combos[1]!.variants).toEqual({ S: 'S-x' });
  });

  it('terms carry the right factors', () => {
    const c = expandAsdCombinations(mk('D', 'L', 'Lr')).find((x) => x.id === 'D+0.75L+0.75Lr')!;
    expect(c.terms).toEqual([
      { type: 'D', factor: 1 },
      { type: 'L', factor: 0.75 },
      { type: 'Lr', factor: 0.75 },
    ]);
    expect(c.label).toBe('D + 0.75L + 0.75Lr');
  });

  it('works without D', () => {
    expect(ids(mk('S'))).toEqual(['S']);
    expect(ids(mk('L', 'S'))).toEqual(['L', 'S', '0.75L+0.75S']);
  });
});

describe('load duration factor CD', () => {
  it('per combination: D 0.9, L 1.0, S 1.15, Lr 1.25', () => {
    const cd = Object.fromEntries(expandAsdCombinations(mk('D', 'L', 'Lr', 'S')).map((c) => [c.id, c.CD]));
    expect(cd).toEqual({
      D: 0.9,
      'D+L': 1.0,
      'D+Lr': 1.25,
      'D+S': 1.15,
      'D+0.75L+0.75Lr': 1.25,
      'D+0.75L+0.75S': 1.15,
    });
  });

  it('shortest duration governs', () => {
    expect(loadDurationFactor(['D'])).toBe(0.9);
    expect(loadDurationFactor(['D', 'L'])).toBe(1.0);
    expect(loadDurationFactor(['D', 'L', 'S'])).toBe(1.15);
    expect(loadDurationFactor(['D', 'S', 'Lr'])).toBe(1.25);
  });
});

describe('combineLoads', () => {
  const loads: Record<string, AnalysisLoad[]> = {
    D: [
      { kind: 'nodal', node: 'A', fx: 10, fy: -20, mz: 4 },
      { kind: 'nodal', node: 'B', fx: 1, fy: 2 },
      { kind: 'distributed', element: 'e2', direction: 'global', wStart: 2, wEnd: 4, a: 3, b: 9 },
    ],
    L: [{ kind: 'elementPoint', element: 'b1', at: 5, fx: 8, fy: -40 }],
    S: [{ kind: 'distributed', element: 'e3', direction: 'projected', wStart: 5, wEnd: 5 }],
    'S-unbalL': [{ kind: 'distributed', element: 'e3', direction: 'projected', wStart: 7.5, wEnd: 7.5 }],
    T: [{ kind: 'initialStrain', element: 'e1', strain: 0.001 }],
  };
  const cases: LoadCase[] = [
    { id: 'D', type: 'D', label: 'D', loads: loads.D! },
    { id: 'L', type: 'L', label: 'L', loads: loads.L! },
    { id: 'S', type: 'S', label: 'S', loads: loads.S! },
    { id: 'S-unbalL', type: 'S', label: 'S', loads: loads['S-unbalL']! },
    { id: 'T', type: 'T', label: 'T', loads: loads.T! },
  ];

  it('scales every load kind and preserves everything else', () => {
    const out = combineLoads(
      {
        id: 'x',
        label: 'x',
        CD: 1,
        terms: [
          { type: 'D', factor: 1 },
          { type: 'L', factor: 0.75 },
          { type: 'S', factor: 0.75 },
          { type: 'T', factor: 2 },
        ],
      },
      cases,
    );
    expect(out).toEqual([
      { kind: 'nodal', node: 'A', fx: 10, fy: -20, mz: 4 },
      { kind: 'nodal', node: 'B', fx: 1, fy: 2 },
      { kind: 'distributed', element: 'e2', direction: 'global', wStart: 2, wEnd: 4, a: 3, b: 9 },
      { kind: 'elementPoint', element: 'b1', at: 5, fx: 6, fy: -30 },
      { kind: 'distributed', element: 'e3', direction: 'projected', wStart: 3.75, wEnd: 3.75 },
      { kind: 'initialStrain', element: 'e1', strain: 0.002 },
    ]);
  });

  it('scales nodal moments and distributed ends independently', () => {
    const out = combineLoads({ id: 'h', label: 'h', CD: 1, terms: [{ type: 'D', factor: 0.5 }] }, cases);
    expect(out[0]).toEqual({ kind: 'nodal', node: 'A', fx: 5, fy: -10, mz: 2 });
    expect(out[2]).toMatchObject({ wStart: 1, wEnd: 2, a: 3, b: 9 });
  });

  it('does not mutate the cases', () => {
    const before = JSON.stringify(cases);
    combineLoads({ id: 'h', label: 'h', CD: 1, terms: [{ type: 'D', factor: 3 }] }, cases);
    expect(JSON.stringify(cases)).toBe(before);
  });

  it('honours variants and throws for a missing variant', () => {
    const base = { id: 'v', label: 'v', CD: 1.15, terms: [{ type: 'S' as const, factor: 1 }] };
    expect(combineLoads({ ...base, variants: { S: 'S-unbalL' } }, cases)).toMatchObject([{ wStart: 7.5 }]);
    expect(combineLoads(base, cases)).toMatchObject([{ wStart: 5 }]);
    expect(() => combineLoads({ ...base, variants: { S: 'nope' } }, cases)).toThrow(/not found/);
  });

  it('falls back to the first case of the type, and skips absent types', () => {
    const only: LoadCase[] = [{ id: 'S-unbalR', type: 'S', label: 'x', loads: loads['S-unbalL']! }];
    const c = { id: 'f', label: 'f', CD: 1, terms: [{ type: 'S' as const, factor: 2 }, { type: 'W' as const, factor: 1 }] };
    expect(combineLoads(c, only)).toMatchObject([{ wStart: 15 }]);
  });

  it('end to end: D+0.75L+0.75S total equals the scaled sum of the case totals', () => {
    const inputs: LoadInput[] = [
      { id: 't', type: 'tcdl', psf: 10 },
      { id: 'a', type: 'atticLive', psf: 40, range: { x0: 0, x1: 240 } },
      { id: 's', type: 'snow', psf: 30, unbalanced: true },
    ];
    const built = buildLoadCases(inputs, ctx);
    const combos = expandAsdCombinations(built);
    const total = (id: string) => totalDown(ctx, combineLoads(combos.find((c) => c.id === id)!, built));
    const tot = (cid: string) => totalDown(ctx, built.find((c) => c.id === cid)!.loads);
    expect(total('D+0.75L+0.75S')).toBeCloseTo(tot('D') + 0.75 * tot('L') + 0.75 * tot('S'), 9);
    expect(total('D+S (unbal. L)')).toBeCloseTo(tot('D') + tot('S-unbalL'), 9);
  });
});

describe('registries', () => {
  beforeEach(() => {
    registerLoadTypes();
    registerComboSets();
  });

  it('are idempotent', () => {
    const n = loadTypeRegistry.list().length;
    const m = comboSetRegistry.list().length;
    expect(() => {
      registerLoadTypes();
      registerLoadTypes();
      registerComboSets();
      registerComboSets();
    }).not.toThrow();
    expect(loadTypeRegistry.list().length).toBe(n);
    expect(comboSetRegistry.list().length).toBe(m);
  });

  it('registers the ASD set, whose expand matches expandAsdCombinations', () => {
    const set = comboSetRegistry.get(ASCE7_ASD_ID) as unknown as { expand(c: LoadCase[]): unknown };
    expect(set).toBeDefined();
    expect(set.expand(mk('D', 'S'))).toEqual(expandAsdCombinations(mk('D', 'S')));
  });

  it('registers an entry for every LoadInput type with schema defaults', () => {
    const types = ['tcdl', 'bcdl', 'snow', 'roofLive', 'person', 'atticLive', 'solarArea', 'solarPoints', 'custom'];
    for (const t of types) {
      const e = getLoadType(t);
      expect(e, t).toBeDefined();
      expect(e!.id).toBe(t);
      expect(e!.label.length).toBeGreaterThan(0);
      expect(e!.paramSchema.type).toBe('object');
    }
    const def = (t: string, k: string) => getLoadType(t)!.paramSchema.properties[k]!.default;
    expect(def('tcdl', 'psf')).toBe(10);
    expect(def('bcdl', 'psf')).toBe(10);
    expect(def('snow', 'psf')).toBe(30);
    expect(def('roofLive', 'psf')).toBe(20);
    expect(def('person', 'lb')).toBe(250);
    expect(getLoadType('snow')!.paramSchema.properties.psf!.unit).toBe('psf');
    expect(getLoadType('snow')!.caseType).toBe('S');
    expect(getLoadType('atticLive')!.caseType).toBe('L');
    expect(getLoadType('nope')).toBeUndefined();
  });

  it('describe() gives readable text and rejects mismatched inputs', () => {
    const d = (i: LoadInput) => getLoadType(i.type)!.describe(i);
    expect(d({ id: 'a', type: 'tcdl', psf: 10 })).toMatch(/TCDL 10 psf/);
    expect(d({ id: 'a', type: 'bcdl', psf: 7.5 })).toMatch(/BCDL 7.5 psf/);
    expect(d({ id: 'a', type: 'snow', psf: 30, unbalanced: true })).toMatch(/Snow 30 psf.*unbalanced/);
    expect(d({ id: 'a', type: 'snow', psf: NaN, regionId: 'south-southwest-lowlands' })).toMatch(/Snow 10 psf/);
    expect(d({ id: 'a', type: 'snow', psf: NaN, regionId: 'custom' })).toMatch(/unset/);
    expect(d({ id: 'a', type: 'roofLive', psf: 20 })).toMatch(/Roof live 20 psf/);
    expect(d({ id: 'a', type: 'person', lb: 250, x: 30 })).toMatch(/Person 250 lb at x = 30 in on top chord/);
    expect(d({ id: 'a', type: 'person', lb: 250, x: 30, chord: 'bottom' })).toMatch(/bottom chord/);
    expect(d({ id: 'a', type: 'atticLive', psf: 20, range: { x0: 0, x1: 96 } })).toMatch(/Attic live 20 psf, x = 0 to 96 in/);
    expect(d({ id: 'a', type: 'solarArea', psf: 3, range: { x0: 0, x1: 96 } })).toMatch(/Solar 3 psf/);
    expect(d({ id: 'a', type: 'solarPoints', lbEach: 20, xs: [1, 2] })).toMatch(/2 point\(s\) of 20 lb/);
    expect(
      d({
        id: 'a',
        type: 'custom',
        caseType: 'W',
        point: { x: 1, chord: 'top', fx: 2, fy: 3 },
        line: { plf: 5, range: { x0: 0, x1: 9 }, chord: 'top', projected: true },
      }),
    ).toMatch(/Custom W: point \(2, 3\) lb at x = 1 in; 5 plf projected/);
    expect(d({ id: 'a', type: 'custom', caseType: 'L', line: { plf: 5, range: { x0: 0, x1: 9 }, chord: 'top', projected: false } })).toMatch(/along length/);
    expect(d({ id: 'a', type: 'custom', caseType: 'D' })).toMatch(/empty/);
    expect(() => getLoadType('tcdl')!.describe({ id: 'a', type: 'bcdl', psf: 1 })).toThrow(/expected "tcdl"/);
    for (const t of ['bcdl', 'snow', 'roofLive', 'person', 'atticLive', 'solarArea', 'solarPoints', 'custom']) {
      expect(() => getLoadType(t)!.describe({ id: 'a', type: 'tcdl', psf: 1 })).toThrow();
    }
  });
});

describe('defaultLoadInputs', () => {
  it('is the standard set TCDL 10, BCDL 10, snow 30, roof live 20', () => {
    const inputs = defaultLoadInputs(ctx);
    expect(inputs.map((i) => i.type)).toEqual(['tcdl', 'bcdl', 'snow', 'roofLive']);
    expect(inputs.map((i) => (i as { psf: number }).psf)).toEqual([10, 10, 30, 20]);
    const cases = buildLoadCases(inputs, ctx);
    expect(cases.map((c) => c.id)).toEqual(['D', 'Lr', 'S']);
    expect(expandAsdCombinations(cases).map((c) => c.id)).toEqual(['D', 'D+Lr', 'D+S']);
  });
});
