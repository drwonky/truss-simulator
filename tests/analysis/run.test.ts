import { describe, expect, it } from 'vitest';
import { buildAnalysisContext, runAnalysis } from '@/analysis';
import type { LoadCase } from '@/model/types';
import { build, combine, combo, pinned, pitchOf } from './helpers';

/*
 * Pin-jointed king post, span 192 in, 6/12 (sin t = 0.4472, tan t = 0.5), 100% pinned members.
 * Loads: P at the peak, Q at the bottom chord midpoint. Method of joints:
 *   R = (P + Q) / 2 each side
 *   heel joint:   chord = -R / sin t (compression),  bottom chord = +R / tan t (tension)
 *   peak joint:   2 * chord * sin t = P + post       -> post (king post) = +Q (tension, hangs the load)
 */
const kp = pinned(build('king-post', { span: 192, pitch: pitchOf(6), overhang: 0 }));
const sinT = 0.5 / Math.sqrt(1.25);

const nodalCase = (id: string, type: LoadCase['type'], node: string, fy: number): LoadCase => ({
  id,
  type,
  label: id,
  loads: [{ kind: 'nodal', node, fx: 0, fy }],
});

describe('runAnalysis: pin-jointed king post vs method of joints', () => {
  const ctx = buildAnalysisContext(kp);
  const P = 1000;
  const Q = 600;
  const cases = [nodalCase('Pk', 'D', 'peak', -P), nodalCase('Qk', 'S', 'bcMid', -Q)];
  const run = runAnalysis(ctx, cases, [combo('all', ['D', 1], ['S', 1])], combine);
  const res = run.combos[0]!;
  const m = (id: string) => res.members.find((x) => x.member === id)!;

  it('matches member forces and reactions', () => {
    expect(res.outcome.ok).toBe(true);
    const R = (P + Q) / 2;
    expect(m('TCL').axial).toBeCloseTo(-R / sinT, 6);
    expect(m('TCR').axial).toBeCloseTo(-R / sinT, 6);
    expect(m('BC.1').axial).toBeCloseTo(R / 0.5, 6);
    expect(m('BC.2').axial).toBeCloseTo(R / 0.5, 6);
    expect(m('KP').axial).toBeCloseTo(Q, 6);
    expect(res.reactions.map((r) => r.ry)).toEqual([expect.closeTo(R, 6), expect.closeTo(R, 6)]);
    expect(res.reactions[0]!.rx).toBeCloseTo(0, 6);
  });

  it('reports no bending, stress fa = N/A and fb ~ 0, axial limits consistent', () => {
    for (const r of res.members) {
      expect(Math.abs(r.moment)).toBeLessThan(1e-6);
      expect(Math.abs(r.shear)).toBeLessThan(1e-6);
      expect(r.fa).toBeCloseTo(r.axial / 5.25, 9);
      expect(r.fb).toBeLessThan(1e-6);
      expect(r.axialMax).toBeGreaterThanOrEqual(r.axialMin);
      expect(Math.abs(r.axial)).toBeCloseTo(Math.max(Math.abs(r.axialMax), Math.abs(r.axialMin)), 9);
    }
    expect(m('KP')).toMatchObject({ role: 'web', section: '2x4', lumber: 'spf-no2' });
    expect(m('KP').length).toBeCloseTo(48, 9);
  });

  it('returns results for real truss nodes only (no subdivision nodes) and per user member', () => {
    expect(res.nodes.map((n) => n.node)).toEqual(kp.nodes.map((n) => n.id));
    expect(res.members.map((x) => x.member)).toEqual(kp.members.map((x) => x.id));
    expect(res.nodes.find((n) => n.node === 'peak')!.uy).toBeLessThan(0);
    expect(res.nodes.find((n) => n.node === 'heelL')!).toMatchObject({ ux: 0, uy: 0 });
  });

  it('maxDeflection is the largest downward uy, positive', () => {
    const peakDown = -res.nodes.find((n) => n.node === 'peak')!.uy;
    expect(res.maxDeflection).toBeGreaterThanOrEqual(peakDown - 1e-12);
    expect(res.maxDeflection).toBeGreaterThan(0);
    // The bottom chord mid sags too; the largest of all nodes (incl. chord subdivision nodes).
    if (res.outcome.ok) {
      expect(res.maxDeflection).toBeCloseTo(Math.max(...res.outcome.displacements.map((d) => -d.uy)), 12);
    }
  });
});

describe('runAnalysis: several combinations, uplift and envelope', () => {
  const ctx = buildAnalysisContext(kp);
  const cases = [
    nodalCase('D', 'D', 'peak', -500),
    nodalCase('S', 'S', 'peak', -800),
    nodalCase('W', 'W', 'peak', 2000),
  ];
  const combos = [
    combo('D', ['D', 1]),
    combo('D+S', ['D', 1], ['S', 1]),
    combo('0.6D+W', ['D', 0.6], ['W', 1]),
  ];
  const run = runAnalysis(ctx, cases, combos, combine);

  it('keeps every combination in order and flags uplift only where ry < 0', () => {
    expect(run.combos.map((c) => c.combo.id)).toEqual(['D', 'D+S', '0.6D+W']);
    expect(run.cases).toBe(cases);
    expect(run.ctx).toBe(ctx);
    expect(run.combos[1]!.reactions.every((r) => !r.uplift)).toBe(true);
    const wind = run.combos[2]!;
    expect(wind.reactions.map((r) => r.ry)).toEqual([expect.closeTo(-850, 6), expect.closeTo(-850, 6)]);
    expect(wind.reactions.every((r) => r.uplift)).toBe(true);
  });

  it('envelopes governing tension, compression and the combination ids', () => {
    const row = (id: string) => run.envelope.find((r) => r.member === id)!;
    // Chords: compression under D+S (1300 down at the peak), tension under 0.6D+W (1700 up).
    expect(row('TCL').axialMin).toBeCloseTo(-650 / sinT, 6);
    expect(row('TCL').governsCompression).toBe('D+S');
    expect(row('TCL').axialMax).toBeCloseTo(850 / sinT, 6);
    expect(row('TCL').governsTension).toBe('0.6D+W');
    // Bottom chord is the mirror image.
    expect(row('BC.1').axialMax).toBeCloseTo(1300, 6);
    expect(row('BC.1').governsTension).toBe('D+S');
    expect(row('BC.1').axialMin).toBeCloseTo(-1700, 6);
    expect(row('BC.1').governsCompression).toBe('0.6D+W');
    // Governing axial is the largest magnitude with its sign.
    expect(row('BC.1').axial).toBeCloseTo(-1700, 6);
    expect(row('TCL').axial).toBeCloseTo(850 / sinT, 6);
    expect(row('BC.1').fa).toBeCloseTo(-1700 / 5.25, 6);
    // The unloaded king post is a zero-force member: no governing combination reported.
    expect(Math.abs(row('KP').axial)).toBeLessThan(1e-6);
    expect(row('KP').governsTension).toBeUndefined();
    expect(row('KP').governsCompression).toBeUndefined();
    expect(row('KP').governsMoment).toBeUndefined();
  });

  it('reports a moment-governing combination for members in bending', () => {
    const fk = build('fink', { overhang: 0 });
    const fctx = buildAnalysisContext(fk);
    const wCase = (id: string, w: number): LoadCase => ({
      id,
      type: id === 'D' ? 'D' : 'S',
      label: id,
      loads: [
        {
          kind: 'distributed',
          element: 'TCL.2:1',
          direction: 'local',
          wStart: w,
          wEnd: w,
        },
      ],
    });
    const r = runAnalysis(fctx, [wCase('D', 1), wCase('S', 3)], [combo('D', ['D', 1]), combo('D+S', ['D', 1], ['S', 1])], combine);
    const tc = r.envelope.find((x) => x.member === 'TCL.2')!;
    expect(tc.governsMoment).toBe('D+S');
    expect(Math.abs(tc.moment)).toBeGreaterThan(Math.abs(r.combos[0]!.members.find((x) => x.member === 'TCL.2')!.moment));
    expect(tc.fb).toBeCloseTo(Math.abs(tc.moment) / 3.0625, 9);
    expect(tc.shear).toBeGreaterThan(0);
  });
});

describe('runAnalysis: failed solves', () => {
  it('keeps a mechanism in ComboResult with empty arrays and excludes it from the envelope', () => {
    const base = build('king-post', { overhang: 0 });
    const ctx = buildAnalysisContext({ ...base, supports: [base.supports[1]!] }); // a lone roller
    const run = runAnalysis(ctx, [nodalCase('D', 'D', 'peak', -100)], [combo('D', ['D', 1])], combine);
    const c = run.combos[0]!;
    expect(c.outcome.ok).toBe(false);
    if (!c.outcome.ok) expect(c.outcome.reason).toBe('mechanism');
    expect(c.members).toEqual([]);
    expect(c.nodes).toEqual([]);
    expect(c.reactions).toEqual([]);
    expect(c.maxDeflection).toBe(0);
    expect(run.envelope).toEqual([]);
  });

  it('ignores a failed combination when others solved', () => {
    const ctx = buildAnalysisContext(kp);
    const good = nodalCase('D', 'D', 'peak', -1000);
    const bad: LoadCase = {
      id: 'bad',
      type: 'S',
      label: 'bad',
      loads: [{ kind: 'distributed', element: 'ghost', direction: 'global', wStart: 1, wEnd: 1 }],
    };
    const run = runAnalysis(ctx, [good, bad], [combo('ok', ['D', 1]), combo('broken', ['D', 1], ['S', 1])], combine);
    expect(run.combos[0]!.outcome.ok).toBe(true);
    expect(run.combos[1]!.outcome.ok).toBe(false);
    if (!run.combos[1]!.outcome.ok) expect(run.combos[1]!.outcome.reason).toBe('invalid-model');
    expect(run.envelope).toHaveLength(kp.members.length);
    expect(run.envelope.find((r) => r.member === 'BC.1')!.governsTension).toBe('ok');
  });

  it('handles no combinations', () => {
    const run = runAnalysis(buildAnalysisContext(kp), [], [], combine);
    expect(run.combos).toEqual([]);
    expect(run.envelope).toEqual([]);
  });

  it('combination variants pick a specific load case', () => {
    const ctx = buildAnalysisContext(kp);
    const cases: LoadCase[] = [nodalCase('S', 'S', 'peak', -100), nodalCase('S-unbalL', 'S', 'peak', -400)];
    const c = { ...combo('v', ['S', 1]), variants: { S: 'S-unbalL' } };
    const run = runAnalysis(ctx, cases, [c], combine);
    expect(run.combos[0]!.reactions[0]!.ry).toBeCloseTo(200, 6);
  });
});
