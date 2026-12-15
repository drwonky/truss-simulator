import { describe, expect, it } from 'vitest';
import { DEFAULT_FOUNDATION_INPUT, designFoundation } from '@/building/foundation';
import type { FoundationInput, FoundationResult } from '@/building/foundation';
import { meshNodes, solveWinkler } from '@/building/foundation/winkler';
import { geometry, postConnectors, postReactions } from './fixture';

const input = (patch: Partial<FoundationInput> = {}): FoundationInput => ({ ...DEFAULT_FOUNDATION_INPUT, type: 'continuous', minimums: 'irc', soilBearing: 3000, ...patch });
const woodGeometry = { ...geometry, wallMaterial: 'wood' as const };
const find = (r: FoundationResult, id: string, f = 0) => r.footings[f]!.checks.find((c) => c.id === id)!;

describe('beam on elastic foundation (Winkler), tension-free springs', () => {
  const nodes = (L: number, n: number) => meshNodes([0, L], L / n);
  it('uniform load on uniform springs: uniform settlement w / k, no bending, reaction equals the load', () => {
    const { xs } = nodes(240, 24);
    const r = solveWinkler({ xs, ei: 1e9, kb: 50, point: [], w: 10 })!;
    // lumped springs and consistent beam loads agree to a fraction of a percent
    for (const y of r.y) expect(y).toBeCloseTo(10 / 50, 2);
    expect(Math.max(...r.m.map(Math.abs))).toBeLessThan(0.01 * ((10 * 240 * 240) / 8));
    expect(r.reaction).toBeCloseTo(2400, 3);
  });
  it('a point load at the middle: the reaction equals the load and the moment is positive (sagging) at the load', () => {
    const { xs, index } = meshNodes([0, 120, 240], 10);
    const r = solveWinkler({ xs, ei: 4e9, kb: 80, point: [{ node: index.get(120)!, p: 6000 }], w: 0 })!;
    expect(r.reaction).toBeCloseTo(6000, 1);
    expect(r.m[index.get(120)!]!).toBeGreaterThan(0);
    // symmetric about the load
    expect(r.y[index.get(120)! - 3]!).toBeCloseTo(r.y[index.get(120)! + 3]!, 6);
    expect(r.contact).toBe(xs.length);
  });
  it('a load at the end of a flexible beam lifts the far end off the soil: contact drops, equilibrium still holds', () => {
    const { xs, index } = meshNodes([0, 480], 10);
    const r = solveWinkler({ xs, ei: 1e8, kb: 200, point: [{ node: index.get(0)!, p: 20000 }], w: 0 })!;
    expect(r.contact).toBeLessThan(xs.length);
    expect(r.q.every((q) => q >= 0)).toBe(true);
    expect(r.reaction).toBeCloseTo(20000, 0);
  });
});

describe('continuous footing with stem wall along the post lines', () => {
  const pr = postReactions();
  // gravity only: the fixture posts carry wind and earthquake loads whatever the switch, so the first case drops them
  const grav: typeof pr = { lines: [], points: pr.points.map((p) => ({ ...p, loads: { D: p.loads.D!, S: p.loads.S!, Lr: p.loads.Lr! }, loadsReversed: undefined })) };
  const off = designFoundation(input(), grav, postConnectors(pr.points), woodGeometry);
  const on = designFoundation(input(), pr, postConnectors(pr.points), woodGeometry, { sdc: 'D', SDS: 1.0 });

  it('one footing per post line: both lines of six posts, with the post loads in equilibrium with the soil', () => {
    expect(off.totals.beams).toBe(2);
    expect(off.footings.map((f) => f.carries.length)).toEqual([6, 6]);
    expect(off.equilibrium.maxError).toBeLessThan(1e-6);
    expect(on.equilibrium.maxError).toBeLessThan(1e-6);
    expect(off.ok).toBe(true);
    expect(on.ok).toBe(true);
  });

  it('gravity only: 12 in wide with a 6 in slab and 6 in stem (the IRC minimums), bearing is the post loads plus footing weight spread along the line', () => {
    const f = off.footings[0]!;
    expect(f.dims.width).toBe(12);
    expect(f.dims.thickness).toBe(6);
    expect(f.dims.stemWidth).toBe(6);
    // D + S governs: 2016 + 3360 = 5376 lb per post at 8 ft = 672 plf, plus the footing weight, on 12 in: well under 3,000 psf
    const q = find(off, 'bearing');
    expect(q.demand).toBeGreaterThan((672 / 1) * 0.95);
    expect(q.demand).toBeLessThanOrEqual(3000);
    expect(f.sizeSetBy!.text).toMatch(/minimum/);
  });

  it('flexure, shear, bearing, uplift and sliding are checked; the continuous bars are the IRC one #4 top and one #4 bottom, no stirrups (the footing tie force is checked)', () => {
    const f = on.footings[0]!;
    const ids = f.checks.map((c) => c.id);
    for (const id of ['bearing', 'sliding', 'beam-flexure', 'beam-shear', 'long-steel', 'footing-tie']) expect(ids, id).toContain(id);
    // a footing needs no minimum stirrups, and the ACI 318-19 18.13.3 grade beam ties are not applied to a continuous footing
    for (const id of ['min-stirrups', 'seismic-ties', 'seismic-dimension', 'min-steel']) expect(ids, id).not.toContain(id);
    expect(f.checks.every((c) => c.ok)).toBe(true);
    expect(f.bars.filter((b) => b.mark === 'B1' || b.mark === 'B2').map((b) => `${b.count} #${b.size}`)).toEqual(['1 #4', '1 #4']);
    expect(f.bars.some((b) => b.mark === 'S1')).toBe(false);
    expect(f.reinforcement).toMatch(/1 #4 bottom, 1 #4 top continuous, no stirrups/);
  });

  it('in SDC D the continuous footing is the footing tie of ASCE 7-22 12.13: the old warning to tie the footings is gone, a note says so', () => {
    expect(on.warnings.some((w) => w.includes('must be tied together'))).toBe(false);
    expect(on.notes.some((n) => n.includes('12.13'))).toBe(true);
    const spread = designFoundation(input({ type: 'strip-and-spread' }), pr, postConnectors(pr.points), woodGeometry, { sdc: 'D', SDS: 1.0 });
    expect(spread.warnings.some((w) => w.includes('12.13'))).toBe(true);
  });

  it('a stiffer subgrade or a weaker soil changes the bearing the footing sees; the subgrade modulus setting is used', () => {
    const soft = designFoundation(input({ subgradeModulus: 20 }), pr, postConnectors(pr.points), woodGeometry, { sdc: 'D', SDS: 1.0 });
    const stiff = designFoundation(input({ subgradeModulus: 400 }), pr, postConnectors(pr.points), woodGeometry, { sdc: 'D', SDS: 1.0 });
    expect(find(soft, 'bearing').demand).not.toBeCloseTo(find(stiff, 'bearing').demand, 1);
    expect(soft.equilibrium.maxError).toBeLessThan(1e-6);
    expect(stiff.equilibrium.maxError).toBeLessThan(1e-6);
  });

  it('weak soil makes the footing wider: bearing governs and the explanation says so', () => {
    const weak = designFoundation(input({ soilBearing: 1000 }), grav, postConnectors(pr.points), woodGeometry);
    expect(weak.footings[0]!.dims.width).toBeGreaterThan(off.footings[0]!.dims.width);
    expect(weak.footings[0]!.sizeSetBy!.width.length).toBeGreaterThan(0);
    expect(find(weak, 'bearing').demand).toBeLessThanOrEqual(1000);
  });
});
