import { describe, expect, it } from 'vitest';
import { resolveLateral, runPipeline, seismicWeightsOf } from '@/app';
import { defaultWallInput, wallLoads } from '@/design/walls';
import { defaultLateralInput, defaultLoadInputs, expandAsdCombinations, lateralDemand, trussWindCases, type LateralInput } from '@/loads';
import { builtInTemplates } from '@/templates';
import type { LoadCase } from '@/model/types';

const loads = defaultLoadInputs();

function lateral(patch: { wind?: Partial<LateralInput['wind']>; seismic?: Partial<LateralInput['seismic']> }): LateralInput {
  const d = defaultLateralInput();
  return { wind: { ...d.wind, ...patch.wind }, seismic: { ...d.seismic, ...patch.seismic } };
}

describe('wind and seismic are off by default', () => {
  it('a design with `lateral` off (or absent) gives exactly the gravity results, for every template', () => {
    for (const t of builtInTemplates) {
      const base = runPipeline({ templateId: t.id, params: {}, loads });
      const off = runPipeline({ templateId: t.id, params: {}, loads, lateral: defaultLateralInput() });
      expect(base.ok && off.ok, t.id).toBe(true);
      if (!base.ok || !off.ok) continue;
      expect(off.run.cases.map((c) => c.id)).toEqual(base.run.cases.map((c) => c.id));
      expect(off.run.combos.map((c) => c.combo.id)).toEqual(base.run.combos.map((c) => c.combo.id));
      expect(JSON.stringify(off.run.envelope)).toBe(JSON.stringify(base.run.envelope));
    }
  });
  it('the combination set has no W or E term without wind or seismic cases', () => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads });
    if (!out.ok) throw new Error(out.error);
    for (const c of out.run.combos) expect(c.combo.terms.some((t) => t.type === 'W' || t.type === 'E')).toBe(false);
  });
});

describe('wind on the truss', () => {
  const on = lateral({ wind: { enabled: true, V: 200 } });
  const out = runPipeline({ templateId: 'fink', params: {}, loads, lateral: on });
  if (!out.ok) throw new Error(out.error);
  const reaction = (label: string): number[] => out.run.combos.find((c) => c.combo.label === label)!.reactions.map((r) => r.ry);

  it('adds the W case and the ASD wind combinations of 2.4.1 with CD 1.6', () => {
    expect(out.run.cases.some((c) => c.type === 'W')).toBe(true);
    const labels = out.run.combos.map((c) => c.combo.label);
    expect(labels).toContain('D + 0.6W');
    expect(labels).toContain('0.6D + 0.6W');
    expect(labels).toContain('D + 0.45W + 0.75S'); // D + 0.75L + 0.75(0.6W) + 0.75S with no L
    expect(labels).toContain('D + 0.45W + 0.75Lr');
    for (const c of out.run.combos.filter((x) => x.combo.terms.some((t) => t.type === 'W'))) expect(c.combo.CD).toBe(1.6);
    for (const c of out.run.combos) expect(c.outcome.ok, c.combo.label).toBe(true);
  });
  it('uplift under 0.6D + 0.6W at a large wind speed: negative reactions, flagged as uplift', () => {
    const c = out.run.combos.find((x) => x.combo.label === '0.6D + 0.6W')!;
    expect(c.reactions.every((r) => r.ry < 0)).toBe(true);
    expect(c.reactions.every((r) => r.uplift)).toBe(true);
    expect(reaction('D + 0.6W').every((ry) => Number.isFinite(ry))).toBe(true);
  });
  it('the wall load now reports the uplift of one truss at each support (a real number)', () => {
    const walls = wallLoads(out.run, out.truss);
    expect(walls.length).toBeGreaterThan(0);
    for (const w of walls) expect(w.uplift).toBeGreaterThan(100);
    const off = runPipeline({ templateId: 'fink', params: {}, loads });
    if (!off.ok) throw new Error(off.error);
    for (const w of wallLoads(off.run, off.truss)) expect(w.uplift).toBe(0);
  });
  it('the vertical resultant of W is the roof pressure times the plan area (p cos(theta) over the sloped length)', () => {
    // 0.6D + 0.6W: the support reactions add up to 0.6 D + 0.6 (vertical part of W); with W upward the sum is below 0.6 D
    const sum = (label: string): number => out.run.combos.find((c) => c.combo.label === label)!.reactions.reduce((a, r) => a + r.ry, 0);
    const wVertical = (sum('0.6D + 0.6W') - 0.6 * sum('D')) / 0.6;
    expect(wVertical).toBeLessThan(0);
    // zone 2 and 3 pressures of the case on the plan area of one truss (28 ft between the bearings, 24 in spacing, 6/12): |p| x 28 ft x 2 ft
    const g = resolveLateral(out.truss, { templateId: 'fink', params: {}, loads, lateral: on })!;
    const cases = trussWindCases(g.geometry, { ...on.wind }, true);
    const plan = (g.geometry.span / 12) * (g.geometry.trussSpacing / 12);
    const expected = ((cases[0]!.windwardPsf + cases[0]!.leewardPsf) / 2) * plan; // negative: up (symmetric halves)
    // the overhang tails carry the same pressure, so the resultant is a little larger than the span part
    expect(Math.abs(wVertical)).toBeGreaterThan(Math.abs(expected) * 0.99);
    expect(Math.abs(wVertical)).toBeLessThan(Math.abs(expected) * 1.25);
  });
});

describe('seismic on the truss', () => {
  it('adds E = 0.2 SDS D and the combinations with Ev, CD 1.6', () => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads, lateral: lateral({ seismic: { enabled: true, SDS: 1.0 } }) });
    if (!out.ok) throw new Error(out.error);
    const labels = out.run.combos.map((c) => c.combo.label);
    expect(labels).toContain('D + 0.7E');
    expect(labels).toContain('0.6D - 0.7E');
    expect(labels).toContain('D + 0.525E + 0.75S'); // D + 0.75L + 0.75(0.7E) + 0.75S with no L
    // D + 0.7E: the reactions are (1 + 0.14 SDS) times dead; 0.6D - 0.7E: (0.6 - 0.14 SDS) D
    const sum = (label: string): number => out.run.combos.find((c) => c.combo.label === label)!.reactions.reduce((a, r) => a + r.ry, 0);
    const dead = sum('D');
    expect(sum('D + 0.7E')).toBeCloseTo((1 + 0.14) * dead, 4);
    expect(sum('0.6D - 0.7E')).toBeCloseTo((0.6 - 0.14) * dead, 4);
    for (const c of out.run.combos.filter((x) => x.combo.terms.some((t) => t.type === 'E'))) expect(c.combo.CD).toBe(1.6);
  });
});

describe('combination expansion with W and E', () => {
  const mk = (...ids: [string, LoadCase['type']][]): LoadCase[] => ids.map(([id, type]) => ({ id, type, label: id, loads: [] }));
  it('adds the wind combinations with each variant and roof alternative', () => {
    const labels = expandAsdCombinations(mk(['D', 'D'], ['S', 'S'], ['W', 'W'], ['W-R', 'W'])).map((c) => c.label);
    expect(labels).toContain('D + 0.6W');
    expect(labels).toContain('D + 0.6W (W from right)');
    expect(labels).toContain('0.6D + 0.6W (W from right)');
    expect(labels).toContain('D + 0.45W + 0.75S (W from right)');
  });
  it('with L present the 0.75 combinations carry 0.75L', () => {
    const labels = expandAsdCombinations(mk(['D', 'D'], ['L', 'L'], ['S', 'S'], ['W', 'W'])).map((c) => c.label);
    expect(labels).toContain('D + 0.75L + 0.45W + 0.75S');
  });
  it('is unchanged without W and E', () => {
    expect(expandAsdCombinations(mk(['D', 'D'], ['S', 'S'])).map((c) => c.label)).toEqual(['D', 'D + S']);
  });
});

describe('lateral demand of a design', () => {
  it('null for a load that is off, filled for one that is on', () => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads });
    if (!out.ok) throw new Error(out.error);
    const input = { templateId: 'fink', params: {}, loads, lateral: lateral({ wind: { enabled: true } }) };
    const r = resolveLateral(out.truss, input)!;
    expect(r.demand.wind).not.toBeNull();
    expect(r.demand.seismic).toBeNull();
    expect(r.demand.wind!.qh).toBeGreaterThan(0);
    const both = resolveLateral(out.truss, { ...input, lateral: lateral({ wind: { enabled: true }, seismic: { enabled: true } }) })!;
    expect(both.demand.seismic!.weight).toBeGreaterThan(0);
    expect(resolveLateral(out.truss, { ...input, lateral: undefined })).toBeNull();
    expect(lateralDemand(r.geometry, undefined, r.weights)).toEqual({ wind: null, seismic: null });
  });
  it('seismic weights come from TCDL + BCDL, the snow load and the wall weight', () => {
    const w = seismicWeightsOf(loads, defaultWallInput());
    expect(w.roofDeadPsf).toBe(20);
    expect(w.flatSnowPsf).toBe(30);
    expect(w.wallWeightPsf).toBe(8);
  });
});
