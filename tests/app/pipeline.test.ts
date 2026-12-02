import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { builtInTemplates } from '@/templates';

const snow30 = [{ id: 's', type: 'snow' as const, psf: 30 }];

describe('runPipeline', () => {
  it('Fink 28 ft 6/12, 30 psf snow at 24" o.c.: reactions 840 lb each', () => {
    const out = runPipeline({ templateId: 'fink', params: { overhang: 0 }, loads: snow30 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const combo = out.run.combos.find((c) => c.combo.id.includes('S'));
    expect(combo).toBeDefined();
    const ry = combo!.reactions.map((r) => r.ry);
    expect(ry.reduce((a, b) => a + b, 0)).toBeCloseTo(1680, 3);
    for (const r of ry) expect(r).toBeCloseTo(840, 3);
    expect(out.run.envelope.length).toBeGreaterThan(0);
  });

  it('every built-in template runs with default loads', () => {
    const loads = [
      { id: 'd1', type: 'tcdl' as const, psf: 10 },
      { id: 'd2', type: 'bcdl' as const, psf: 10 },
      { id: 's', type: 'snow' as const, psf: 30, unbalanced: true },
      { id: 'lr', type: 'roofLive' as const, psf: 20 },
    ];
    for (const t of builtInTemplates) {
      const out = runPipeline({ templateId: t.id, params: {}, loads });
      expect(out.ok, `${t.id}: ${out.ok ? '' : out.error}`).toBe(true);
      if (!out.ok) continue;
      for (const c of out.run.combos) expect(c.outcome.ok, `${t.id} ${c.combo.id}`).toBe(true);
    }
  });

  it('reports unknown templates and bad params', () => {
    expect(runPipeline({ templateId: 'nope', params: {}, loads: [] }).ok).toBe(false);
    expect(runPipeline({ templateId: 'fink', params: { span: -5 }, loads: [] }).ok).toBe(false);
  });
});

describe('runPipeline heel fixity', () => {
  const moment = (fixity: 'pinned' | 'semiRigid' | 'rigid') => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads: snow30, heelFixity: fixity });
    if (!out.ok) throw new Error(out.error);
    return Math.abs(out.run.envelope.find((r) => r.member === 'BC.1')!.moment);
  };
  it('applies the chosen heel fixity to every heel joint', () => {
    const p = moment('pinned');
    const s = moment('semiRigid');
    const r = moment('rigid');
    expect(p).toBeLessThan(s);
    expect(s).toBeLessThan(r);
  });
});
