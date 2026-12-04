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

describe('runPipeline connection type', () => {
  it('returns no joint checks for the default (plate) connection and leaves plates in place', () => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads: snow30 });
    if (!out.ok) throw new Error(out.error);
    expect(out.joints).toBeUndefined();
    expect(out.truss.joints.every((j) => j.connection === 'plate')).toBe(true);
    const explicit = runPipeline({ templateId: 'fink', params: {}, loads: snow30, connection: 'plate' });
    expect(explicit.ok && explicit.joints).toBeUndefined();
  });

  it('bolted: every joint becomes bolted, heel fixity is kept, and joint checks are returned', () => {
    const out = runPipeline({
      templateId: 'fink',
      params: {},
      loads: snow30,
      connection: 'bolted',
      heelFixity: 'semiRigid',
      heelStiffness: 1e6,
    });
    if (!out.ok) throw new Error(out.error);
    expect(out.truss.joints.every((j) => j.connection === 'bolted' && j.plate === undefined)).toBe(true);
    const heels = out.truss.joints.filter((j) => j.isHeel);
    expect(heels.length).toBe(2);
    for (const h of heels) expect(h.heelFixity).toBe('semiRigid');
    expect(out.joints).toBeDefined();
    expect(out.joints!.spec).toEqual({ diameter: 0.625, perPiece: 3, plateThickness: 0.25 });
    expect(out.joints!.envelope.length).toBeGreaterThan(0);
  });

  it('bolted: uses the given bolt spec', () => {
    const bolt = { diameter: 0.75, perPiece: 2, plateThickness: 0.1875 };
    const out = runPipeline({ templateId: 'fink', params: {}, loads: snow30, connection: 'bolted', bolt });
    if (!out.ok) throw new Error(out.error);
    expect(out.joints!.spec).toEqual(bolt);
    for (const j of out.joints!.envelope) for (const p of j.pieces) expect(p.bolts).toBe(2);
  });
});

describe('runPipeline progressive failure analysis', () => {
  it('returns it for plated and bolted trusses', () => {
    const plated = runPipeline({ templateId: 'fink', params: {}, loads: snow30 });
    expect(plated.ok && plated.progressive.envelope).toEqual({ events: [], status: 'stable', combo: null });
    const bolted = runPipeline({
      templateId: 'fink',
      params: {},
      loads: snow30,
      connection: 'bolted',
      bolt: { diameter: 0.5, perPiece: 1, plateThickness: 0.25 },
    });
    expect(bolted.ok).toBe(true);
    if (!bolted.ok) return;
    expect(bolted.progressive.envelope.events[0]!.kind).toBe('joint');
    expect(bolted.progressive.envelope.status).toBe('collapse');
  });
});
