import { describe, expect, it } from 'vitest';
import { buildAnalysisContext, runAnalysis } from '@/analysis';
import { checkBearing } from '@/design/service';
import { buildLoadCases, combineLoads } from '@/loads';
import type { TrussModel } from '@/model/types';
import { build, buildEdge, combo } from './helpers';

/**
 * The heel in the truss-industry convention: the reaction acts at the bearing centre, the heel joint (where
 * the chord centre lines meet) is a little outside it, and the bottom chord stub between them carries the
 * heel shear. Fink 28 ft, 6/12, 2x4 chords, 3.5 in plate: the heel working point is XW = 1.75 sqrt(5) - 3.5
 * = 0.4131 in inside the wall face, the bearing centre 1.75 in, so the stub is 1.3369 in long.
 */
const XW = 1.75 * Math.sqrt(5) - 3.5;
const STUB = 1.75 - XW;

function run(truss: TrussModel = buildEdge('fink', { overhang: 0 })) {
  const ctx = buildAnalysisContext(truss);
  const cases = buildLoadCases([{ id: 's', type: 'snow', psf: 30 }], ctx);
  const r = runAnalysis(ctx, cases, [combo('S', ['S', 1])], combineLoads);
  const c = r.combos[0]!;
  expect(c.outcome.ok).toBe(true);
  return { ctx, c, m: (id: string) => c.members.find((x) => x.member === id)! };
}

describe('heel bearing', () => {
  it('the bearing check at a heel has no bearing area factor: the heel stub is the end of the board, not a run-on', () => {
    const { ctx, c } = run();
    const b = checkBearing({ ctx, combos: [c] } as unknown as Parameters<typeof checkBearing>[0], ctx.truss);
    expect(b.map((x) => x.Cb)).toEqual([1, 1]);
    expect(b.map((x) => x.length)).toEqual([3.5, 3.5]);
  });

  it('reactions act at the bearing centres, 1.75 in inside the outside faces', () => {
    const { ctx, c } = run();
    expect(ctx.truss.supports.map((s) => s.node)).toEqual(['bearingL', 'bearingR']);
    const x = (id: string) => ctx.truss.nodes.find((n) => n.id === id)!.x;
    expect(x('bearingL')).toBeCloseTo(1.75, 9);
    expect(x('bearingR')).toBeCloseTo(336 - 1.75, 9);
    expect(c.reactions.map((q) => q.node)).toEqual(['bearingL', 'bearingR']);
    // 5 lb/in of snow (30 psf, 24 in o.c.) on the projection between the heel working points:
    // the TC runs heel to heel (the roof load is carried to the heel joint, then to the bearing).
    const total = c.reactions.reduce((a, q) => a + q.ry, 0);
    expect(total).toBeCloseTo(5 * (336 - 2 * XW), 2);
  });

  it('the heel stub carries the whole heel shear, and the bending moment it makes at the bearing is V x e', () => {
    const { ctx, c, m } = run();
    const stub = ctx.truss.members.find((q) => q.id === 'BC.1')!;
    expect(stub).toMatchObject({ start: 'heelL', end: 'bearingL', role: 'bottomChord', heelStub: true });
    expect(ctx.members['BC.1']!.length).toBeCloseTo(STUB, 9);
    // Pinned heel: the stub is a cantilever from the bearing carrying the heel force. It has no load on it,
    // so its moment at the bearing is shear x length. The shear is almost all of the reaction: the rest
    // (about 1.5%) goes straight into the bottom chord proper, which is continuous over the bearing.
    const R = c.reactions.find((q) => q.node === 'bearingL')!.ry;
    expect(m('BC.1').shear / R).toBeGreaterThan(0.97);
    expect(m('BC.1').shear).toBeLessThan(R);
    expect(Math.abs(m('BC.1').moment)).toBeCloseTo(m('BC.1').shear * STUB, 3);
    // and that moment continues into the bottom chord proper (no moment is applied at the bearing)
    expect(Math.abs(m('BC.2').moment)).toBeCloseTo(Math.abs(m('BC.1').moment), 1);
  });

  it('exactly two stubs (one per heel), both bottom chord; a legacy centre-line truss has none', () => {
    const t = buildEdge('fink', { overhang: 0 });
    const stubs = t.members.filter((q) => q.heelStub);
    expect(stubs.map((q) => q.id)).toEqual(['BC.1', 'BC.5']);
    expect(stubs.every((q) => q.role === 'bottomChord')).toBe(true);
    const legacy = build('fink', { overhang: 0 });
    expect(legacy.members.some((q) => q.heelStub)).toBe(false);
    expect(legacy.supports.map((q) => q.node)).toEqual(['heelL', 'heelR']);
  });

  it('a wider plate moves the reaction inwards and lengthens the stub; the load the truss carries is unchanged', () => {
    const narrow = run(buildEdge('fink', { overhang: 0, bearingWidth: 3.5 }));
    const wide = run(buildEdge('fink', { overhang: 0, bearingWidth: 5.5 }));
    expect(wide.ctx.members['BC.1']!.length).toBeGreaterThan(narrow.ctx.members['BC.1']!.length);
    expect(wide.ctx.members['BC.1']!.length).toBeCloseTo(2.75 - XW, 9);
    // the stub moment grows with e = bearing - heel
    expect(Math.abs(wide.m('BC.1').moment)).toBeGreaterThan(Math.abs(narrow.m('BC.1').moment));
    // the wider bearing is shorter: a little less snow lands between the supports
    expect(wide.c.reactions[0]!.ry).toBeLessThan(narrow.c.reactions[0]!.ry);
  });
});
