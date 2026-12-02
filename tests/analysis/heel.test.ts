import { describe, expect, it } from 'vitest';
import { buildAnalysisContext, DEFAULT_HEEL_ROTATIONAL_STIFFNESS, runAnalysis } from '@/analysis';
import { buildLoadCases, combineLoads } from '@/loads';
import type { HeelFixity, TrussModel } from '@/model/types';
import { build, combo, pitchOf } from './helpers';

/** Fink 28 ft 6/12 with 24" overhangs, 30 psf snow, with every heel joint set to `fixity`. */
function runWith(fixity: HeelFixity | undefined, kr?: number) {
  const base = build('fink', { span: 336, pitch: pitchOf(6), overhang: 24 });
  const truss: TrussModel = {
    ...base,
    joints: base.joints.map((j) =>
      j.isHeel ? { ...j, ...(fixity ? { heelFixity: fixity } : {}), ...(kr !== undefined ? { rotationalStiffness: kr } : {}) } : j,
    ),
  };
  const ctx = buildAnalysisContext(truss);
  const cases = buildLoadCases([{ id: 's', type: 'snow', psf: 30 }], ctx);
  const run = runAnalysis(ctx, cases, [combo('S', ['S', 1])], combineLoads);
  const c = run.combos[0]!;
  expect(c.outcome.ok).toBe(true);
  const m = (id: string) => c.members.find((r) => r.member === id)!;
  return { ctx, c, m };
}

describe('heel joint fixity', () => {
  it('defaults to pinned: the bottom chord end at each heel is released', () => {
    const { ctx } = runWith(undefined);
    const heels = ctx.truss.joints.filter((j) => j.isHeel).map((j) => j.node);
    expect(heels).toHaveLength(2);
    for (const node of heels) {
      const bc = ctx.analysis.elements.filter(
        (e) => ctx.elements[e.id]!.role === 'bottomChord' && (e.i === node || e.j === node),
      );
      expect(bc.length).toBe(1);
      for (const e of bc) expect(e.i === node ? e.releaseI : e.releaseJ).toBe(true);
      // The top chord (and overhang tail) stays continuous through the heel.
      const tc = ctx.analysis.elements.filter(
        (e) => ctx.elements[e.id]!.role === 'topChord' && (e.i === node || e.j === node),
      );
      expect(tc.length).toBe(2);
      for (const e of tc) expect(e.i === node ? e.releaseI : e.releaseJ).toBe(false);
    }
  });

  it('pinned heel: no moment enters the bottom chord end at the heel', () => {
    const pinned = runWith('pinned');
    const rigid = runWith('rigid');
    const bcEndMoment = (r: typeof pinned) => {
      const heel = r.ctx.truss.joints.find((j) => j.isHeel)!.node;
      const res = r.c.outcome.ok ? r.c.outcome.elements : [];
      const e = res.find((x) => r.ctx.elements[x.element]!.role === 'bottomChord' && (r.ctx.elements[x.element]!.i === heel || r.ctx.elements[x.element]!.j === heel))!;
      return r.ctx.elements[e.element]!.i === heel ? e.momentI : e.momentJ;
    };
    expect(Math.abs(bcEndMoment(pinned))).toBeLessThan(1e-6);
    expect(Math.abs(bcEndMoment(rigid))).toBeGreaterThan(100);
    expect(Math.abs(pinned.m('BC.1').moment)).toBeLessThan(Math.abs(rigid.m('BC.1').moment));
  });

  it('semi-rigid heel lies between pinned and rigid, and tends to them as kr -> 0 / infinity', () => {
    const p = Math.abs(runWith('pinned').m('BC.1').moment);
    const r = Math.abs(runWith('rigid').m('BC.1').moment);
    const s = Math.abs(runWith('semiRigid').m('BC.1').moment);
    expect(s).toBeGreaterThan(p);
    expect(s).toBeLessThan(r);
    expect(Math.abs(runWith('semiRigid', 1e-3).m('BC.1').moment)).toBeCloseTo(p, 0);
    expect(Math.abs(runWith('semiRigid', 1e12).m('BC.1').moment)).toBeCloseTo(r, 0);
  });

  it('semi-rigid heel adds a split node and spring, but reports only real truss nodes', () => {
    const { ctx, c } = runWith('semiRigid');
    expect(ctx.analysis.springs?.length).toBe(2);
    expect(ctx.analysis.springs?.[0]?.kr).toBe(DEFAULT_HEEL_ROTATIONAL_STIFFNESS);
    expect(c.nodes.some((n) => n.node.includes('~'))).toBe(false);
    const total = c.reactions.reduce((a, x) => a + x.ry, 0);
    expect(total).toBeCloseTo(5 * (336 + 48), 3);
  });
});
