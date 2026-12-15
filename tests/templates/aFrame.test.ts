// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runPipeline } from '@/app';
import { runChecks } from '@/design';
import { buildTruss } from '@/geometry';
import { defaultLoadInputs } from '@/loads';
import type { TrussModel } from '@/model/types';
import { TemplateParamError, getTemplate, type TemplateParams } from '@/templates';
import { createWallsPanel } from '@/ui';
import { riseToAngle } from '@/units';

const aFrame = getTemplate('a-frame')!;
const build = (params: Partial<TemplateParams> = {}): TrussModel => aFrame.build(params);
const node = (t: TrussModel, id: string) => t.nodes.find((n) => n.id === id)!;

describe('A-frame geometry', () => {
  it('defaults: 16 ft span, 12/12, 2x8 rafters, no bottom chord, one collar tie', () => {
    const t = build();
    expect(t.members.filter((m) => m.role === 'bottomChord')).toHaveLength(0);
    const collar = t.members.filter((m) => m.role === 'web');
    expect(collar).toHaveLength(1);
    expect(collar[0]).toMatchObject({ start: 'cL', end: 'cR', section: '2x4' });
    for (const m of t.members.filter((x) => x.role === 'topChord')) expect(m.section).toBe('2x8');
    // The heel working point is on the rafter centre line at the bearing centre, 1.75 in inside the wall
    // face (2x4 plate), so it is 1.75 in short of the 96 in rise of a 12/12 rafter from the face.
    expect(node(t, 'peak').y - node(t, 'heelL').y).toBeCloseTo(96 - 1.75, 6);
    expect(aFrame.paramSchema.properties.pitch).toMatchObject({ default: riseToAngle(12) });
    expect(aFrame.paramSchema.properties.bottomChordSection!.visibleWhen).toBeDefined(); // unused, hidden
  });

  it('puts the collar at the chosen percentage of the rafter height above the heel, level', () => {
    for (const pct of [50, 67, 85]) {
      const t = build({ collarHeight: pct });
      const rise = node(t, 'peak').y - node(t, 'heelL').y;
      const cL = node(t, 'cL');
      expect(cL.y - node(t, 'heelL').y).toBeCloseTo((rise * pct) / 100, 6);
      expect(node(t, 'cR').y).toBeCloseTo(cL.y, 9);
      expect(node(t, 'cR').x).toBeCloseTo(192 - cL.x, 6);
    }
  });

  it('keeps each rafter continuous through the collar and releases only the collar ends', () => {
    const t = build();
    const rafters = t.members.filter((m) => m.role === 'topChord');
    expect(rafters.every((m) => !m.releaseStart && !m.releaseEnd)).toBe(true);
    const ct = t.members.find((m) => m.id === 'CT')!;
    expect(ct.releaseStart && ct.releaseEnd).toBe(true);
  });

  it('pins both heels, with overhang tails and no joint at the tail tips', () => {
    const t = build();
    expect(t.supports.map((s) => s.type)).toEqual(['pin', 'pin']);
    expect(node(t, 'tailL').x).toBeCloseTo(-24, 6);
    expect(t.joints.some((j) => j.node === 'tailL')).toBe(false);
    const flush = build({ overhang: 0 });
    expect(flush.nodes.some((n) => n.id === 'tailL')).toBe(false);
  });

  it('has no joints at the heels (continuous rafter) but keeps collar-end and ridge joints', () => {
    const t = build({ overhang: 24 });
    const nodes = t.joints.map((j) => j.node);
    expect(nodes).not.toContain('heelL');
    expect(nodes).not.toContain('heelR');
    expect(nodes).toContain('peak');
    expect(nodes).toContain('cL');
    expect(nodes).toContain('cR');
  });

  it('builds without warnings across spans, pitches and collar heights', () => {
    for (const span of [96, 192, 480]) {
      for (const rise of [6, 12, 24]) {
        for (const collarHeight of [50, 67, 85]) {
          const def = aFrame.definition({ span, pitch: riseToAngle(rise), collarHeight });
          expect(buildTruss(def).warnings).toEqual([]);
        }
      }
    }
  });

  it('rejects an out-of-range collar height', () => {
    expect(() => build({ collarHeight: 30 })).toThrow(TemplateParamError);
    expect(() => build({ collarHeight: 95 })).toThrow(TemplateParamError);
  });
});

describe('A-frame analysis', () => {
  const out = runPipeline({ templateId: 'a-frame', params: {}, loads: defaultLoadInputs() });
  if (!out.ok) throw new Error(out.error);

  it('solves every combination (not a mechanism)', () => {
    expect(out.run.combos.length).toBeGreaterThan(0);
    for (const c of out.run.combos) expect(c.outcome.ok, c.combo.label).toBe(true);
  });

  it('has equal and opposite horizontal thrust under symmetric load', () => {
    for (const c of out.run.combos) {
      const [a, b] = c.reactions;
      expect(Math.abs(a!.rx), c.combo.label).toBeGreaterThan(10);
      expect(a!.rx + b!.rx).toBeCloseTo(0, 6);
      expect(a!.ry).toBeCloseTo(b!.ry, 6);
      // the heels are pushed apart, so the supports push back inward
      const left = a!.node === 'heelL' ? a! : b!;
      expect(left.rx).toBeGreaterThan(0);
    }
  });

  it('is a stiff arch: with the heels held, the collar tie is a strut (compression), not a tie', () => {
    const ct = out.run.envelope.find((r) => r.member === 'CT')!;
    expect(ct.axialMin).toBeLessThan(-50);
    // the rafters carry real bending as well as thrust
    const rafter = out.run.envelope.find((r) => r.role === 'topChord' && r.member !== 'TCL.1')!;
    expect(Math.abs(rafter.moment)).toBeGreaterThan(100);
  });

  it('checks run and the default passes with margin', () => {
    const c = runChecks(out.run, out.truss);
    expect(c.summary.ok).toBe(true);
    const worst = c.summary.worstMember!;
    expect(worst.ratio).toBeGreaterThan(0.05);
    expect(worst.ratio).toBeLessThan(0.6);
    // the rafter combined-stress check runs (bending + axial) and is finite
    const rafter = c.members.envelope.find((m) => m.role === 'topChord' && m.name !== 'C1-2');
    expect(rafter).toBeDefined();
    expect(Number.isFinite(rafter!.ratio)).toBe(true);
    expect(rafter!.fb).toBeGreaterThan(0);
  });

  it('a long span with a 2x4 collar fails the check rather than crashing', () => {
    const big = runPipeline({ templateId: 'a-frame', params: { span: 336 }, loads: defaultLoadInputs() });
    expect(big.ok).toBe(true);
    if (!big.ok) return;
    expect(runChecks(big.run, big.truss).summary.ok).toBe(false);
  });

  it('progressive failure runs', () => {
    expect(Object.keys(out.progressive.byCombo).length).toBeGreaterThan(0);
  });

  it('the Walls tab shows the vertical load and a thrust note', () => {
    document.body.innerHTML = '';
    const host = document.createElement('div');
    document.body.append(host);
    const p = createWallsPanel(host);
    p.update(out.run, out.truss);
    expect(host.querySelectorAll('table[aria-label="Wall loads"] tbody tr')).toHaveLength(2);
    expect(host.querySelector('.ui-walls-thrust')!.textContent).toMatch(/Rafter thrust: \d+ lb per rafter outward/);
    const fink = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!fink.ok) throw new Error(fink.error);
    p.update(fink.run, fink.truss);
    expect(host.querySelector('.ui-walls-thrust')).toBeNull();
  });
});

describe('A-frame with one heel free to slide', () => {
  const sl = runPipeline({ templateId: 'a-frame', params: { slidingHeel: true }, loads: defaultLoadInputs() });
  const held = runPipeline({ templateId: 'a-frame', params: {}, loads: defaultLoadInputs() });
  if (!sl.ok || !held.ok) throw new Error('pipeline failed');

  it('is a checkbox, off by default; left heel pinned, right heel roller', () => {
    expect(aFrame.paramSchema.properties.slidingHeel).toMatchObject({ type: 'boolean', default: false });
    expect(build({ slidingHeel: true }).supports.map((s) => s.type)).toEqual(['pin', 'roller']);
    expect(build().supports.map((s) => s.type)).toEqual(['pin', 'pin']);
  });

  it('is stable: every combination solves', () => {
    for (const c of sl.run.combos) expect(c.outcome.ok, c.combo.label).toBe(true);
  });

  it('has no horizontal reaction and the collar tie is in tension', () => {
    for (const c of sl.run.combos) for (const r of c.reactions) expect(Math.abs(r.rx), c.combo.label).toBeLessThan(1e-3);
    const ct = sl.run.envelope.find((r) => r.member === 'CT')!;
    expect(ct.axialMin).toBeGreaterThan(100);
    // much more rafter bending than with held heels
    const rafter = (o: typeof held) => Math.max(...o.run.envelope.filter((r) => r.role === 'topChord').map((r) => Math.abs(r.moment)));
    expect(rafter(sl)).toBeGreaterThan(5 * rafter(held));
  });

  it('checks, progressive failure and the Walls tab run; no thrust note', () => {
    const c = runChecks(sl.run, sl.truss);
    expect(Number.isFinite(c.summary.worstMember!.ratio)).toBe(true);
    expect(Object.keys(sl.progressive.byCombo).length).toBeGreaterThan(0);
    document.body.innerHTML = '';
    const host = document.createElement('div');
    document.body.append(host);
    createWallsPanel(host).update(sl.run, sl.truss);
    expect(host.querySelector('.ui-walls-thrust')).toBeNull();
  });
});
