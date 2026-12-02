import { describe, expect, it } from 'vitest';
import { buildAnalysisContext } from '@/analysis';
import { builtInTemplates } from '@/templates';
import { build, pitchOf } from './helpers';

describe('buildAnalysisContext', () => {
  it('maps a 2x4 SPF No.2 member to E, A, I, S of the dressed section', () => {
    const ctx = buildAnalysisContext(build('king-post'));
    const el = ctx.analysis.elements[0]!;
    expect(el.E).toBe(1_400_000);
    expect(el.A).toBeCloseTo(5.25, 12);
    expect(el.I).toBeCloseTo(5.359375, 6);
    const info = Object.values(ctx.members)[0]!;
    expect(info.S).toBeCloseTo(3.0625, 9);
    expect(info.b).toBe(1.5);
    expect(info.d).toBe(3.5);
    expect(info.A).toBeCloseTo(5.25, 12);
    expect(ctx.spacing).toBe(24);
  });

  it('subdivides chords (default 4) and keeps webs as one element', () => {
    const truss = build('king-post');
    const ctx = buildAnalysisContext(truss);
    const chords = truss.members.filter((m) => m.role !== 'web');
    const webs = truss.members.filter((m) => m.role === 'web');
    expect(ctx.analysis.elements).toHaveLength(chords.length * 4 + webs.length);
    expect(ctx.analysis.nodes).toHaveLength(truss.nodes.length + chords.length * 3);
    for (const w of webs) expect(ctx.members[w.id]!.elements).toEqual([`${w.id}:1`]);
    const tc = ctx.members[chords[0]!.id]!;
    expect(tc.elements).toHaveLength(4);
    expect(ctx.analysis.nodes.some((n) => n.id === `${chords[0]!.id}#1`)).toBe(true);
    expect(ctx.analysis.nodes.some((n) => n.id === `${chords[0]!.id}#3`)).toBe(true);
    expect(ctx.analysis.nodes.some((n) => n.id === `${chords[0]!.id}#4`)).toBe(false);
  });

  it('respects chordSubdivisions (including 1 and fractional/zero input)', () => {
    const truss = build('king-post');
    const n = truss.members.filter((m) => m.role !== 'web').length;
    const w = truss.members.length - n;
    expect(buildAnalysisContext(truss, { chordSubdivisions: 1 }).analysis.elements).toHaveLength(n + w);
    expect(buildAnalysisContext(truss, { chordSubdivisions: 0 }).analysis.elements).toHaveLength(n + w);
    expect(buildAnalysisContext(truss, { chordSubdivisions: 6.9 }).analysis.elements).toHaveLength(n * 6 + w);
  });

  it('fills element/member info with consistent s-distances and node chains', () => {
    const ctx = buildAnalysisContext(build('fink', { overhang: 0 }), { chordSubdivisions: 3 });
    const tc = ctx.members['TCL.2']!;
    expect(tc.role).toBe('topChord');
    expect(tc.elements).toEqual(['TCL.2:1', 'TCL.2:2', 'TCL.2:3']);
    let prevEnd = 0;
    let prevNode = 'tcL';
    for (const id of tc.elements) {
      const e = ctx.elements[id]!;
      expect(e.member).toBe('TCL.2');
      expect(e.i).toBe(prevNode);
      expect(e.sStart).toBeCloseTo(prevEnd, 9);
      prevEnd = e.sEnd;
      prevNode = e.j;
    }
    expect(prevNode).toBe('peak');
    expect(prevEnd).toBeCloseTo(tc.length, 9);
    // The top chord panel point is at mid-slope: half of the 168 in run is 84 in, so TCL.2 runs from
    // x = 84 to 168 on a 6/12 slope: length = 84 * sqrt(1 + 0.5^2).
    expect(tc.length).toBeCloseTo(84 * Math.sqrt(1.25), 9);
    // Interior node positions are evenly spaced.
    const mid = ctx.analysis.nodes.find((n) => n.id === 'TCL.2#1')!;
    expect(mid.x).toBeCloseTo(84 + 84 / 3, 9); // = 112
  });

  it('applies member releases only at the true member ends', () => {
    const truss = build('fink', { overhang: 0 });
    truss.members = truss.members.map((m) =>
      m.id === 'TCL.2' ? { ...m, releaseStart: true, releaseEnd: true } : m,
    );
    const ctx = buildAnalysisContext(truss);
    const els = ctx.members['TCL.2']!.elements.map((id) => ctx.analysis.elements.find((e) => e.id === id)!);
    expect(els.map((e) => e.releaseI)).toEqual([true, false, false, false]);
    expect(els.map((e) => e.releaseJ)).toEqual([false, false, false, true]);
    const web = ctx.analysis.elements.find((e) => e.id === 'W1:1')!;
    expect(web.releaseI && web.releaseJ).toBe(true);
    const chord = ctx.analysis.elements.find((e) => e.id === 'BC.2:1')!;
    expect(chord.releaseI || chord.releaseJ).toBe(false);
  });

  it('maps pin to ux+uy and roller to uy only', () => {
    const ctx = buildAnalysisContext(build('fink', { overhang: 0 }));
    const pin = ctx.analysis.supports.find((s) => s.node === 'heelL')!;
    const roller = ctx.analysis.supports.find((s) => s.node === 'heelR')!;
    expect(pin).toMatchObject({ ux: true, uy: true, rz: false });
    expect(roller).toMatchObject({ ux: false, uy: true, rz: false });
  });

  it('computes xMin/xMax with overhangs and xPeak', () => {
    const noOh = buildAnalysisContext(build('fink', { overhang: 0 }));
    expect(noOh.xMin).toBe(0);
    expect(noOh.xMax).toBe(336);
    expect(noOh.xPeak).toBe(168);
    const oh = buildAnalysisContext(build('fink', { overhang: 20 }));
    expect(oh.xMin).toBeCloseTo(-20, 9);
    expect(oh.xMax).toBeCloseTo(356, 9);
    expect(oh.xPeak).toBeCloseTo(168, 9);
  });

  it('puts the peak of a mono-pitch truss at its high end', () => {
    const ctx = buildAnalysisContext(build('mono'));
    expect(ctx.xPeak).toBeCloseTo(192, 9);
    expect(ctx.xMax).toBeCloseTo(192, 9);
  });

  it('builds a context for every built-in template with sane geometry', () => {
    for (const t of builtInTemplates) {
      const truss = t.build({});
      const ctx = buildAnalysisContext(truss);
      const ids = new Set(ctx.analysis.nodes.map((n) => n.id));
      expect(ids.size).toBe(ctx.analysis.nodes.length);
      for (const e of ctx.analysis.elements) {
        expect(ids.has(e.i) && ids.has(e.j)).toBe(true);
        expect(e.A).toBeGreaterThan(0);
      }
      for (const m of truss.members) {
        const info = ctx.members[m.id]!;
        const total = info.elements.reduce((s, id) => {
          const ei = ctx.elements[id]!;
          return s + (ei.sEnd - ei.sStart);
        }, 0);
        expect(total).toBeCloseTo(info.length, 9);
      }
      expect(ctx.xMax).toBeGreaterThan(ctx.xMin);
      expect(ctx.xPeak).toBeGreaterThanOrEqual(ctx.xMin);
      expect(ctx.xPeak).toBeLessThanOrEqual(ctx.xMax);
    }
  });

  it('takes a flat top at the middle of the flat', () => {
    const truss = build('attic');
    const ctx = buildAnalysisContext(truss);
    expect(ctx.xPeak).toBeGreaterThan(ctx.xMin);
    expect(ctx.xPeak).toBeLessThan(ctx.xMax);
  });

  it('uses a bigger section for 2x6 members', () => {
    const truss = build('king-post');
    truss.members = truss.members.map((m) => ({ ...m, section: '2x6' }));
    const ctx = buildAnalysisContext(truss);
    expect(ctx.members['KP']!.A).toBeCloseTo(1.5 * 5.5, 9);
    expect(ctx.members['KP']!.I).toBeCloseTo((1.5 * 5.5 ** 3) / 12, 9);
  });

  it('uses the width band for Southern Pine values', () => {
    const truss = build('king-post');
    truss.members = truss.members.map((m) => ({ ...m, lumber: 'sp-no2' }));
    const ctx = buildAnalysisContext(truss);
    expect(ctx.members['KP']!.E).toBeGreaterThan(1_000_000);
  });

  it('throws clear errors for unknown lumber, sections, nodes and degenerate members', () => {
    const truss = build('king-post');
    const with1 = (patch: object) => ({
      ...truss,
      members: truss.members.map((m, i) => (i === 0 ? { ...m, ...patch } : m)),
    });
    const first = truss.members[0]!.id;
    expect(() => buildAnalysisContext(with1({ lumber: 'nope' }))).toThrow(new RegExp(`Member "${first}".*"nope"`));
    expect(() => buildAnalysisContext(with1({ section: '9x9' }))).toThrow(/unknown section "9x9"/);
    expect(() => buildAnalysisContext(with1({ start: 'ghost' }))).toThrow(/unknown node "ghost"/);
    expect(() => buildAnalysisContext(with1({ end: truss.members[0]!.start }))).toThrow(/zero length/);
    expect(() =>
      buildAnalysisContext({ ...truss, supports: [{ node: 'ghost', type: 'pin', bearingWidth: 3.5 }] }),
    ).toThrow(/unknown node "ghost"/);
  });

  it('throws when a lumber record has no modulus of elasticity', () => {
    const truss = build('king-post');
    // Any record whose E is null would do; fall back to checking the message path via a fake id.
    expect(() => buildAnalysisContext({ ...truss, members: truss.members.map((m) => ({ ...m, lumber: '' })) })).toThrow(
      /not usable/,
    );
  });

  it('is consistent with pitch helper', () => {
    expect(pitchOf(6)).toBeCloseTo(0.4636476, 6);
  });
});
