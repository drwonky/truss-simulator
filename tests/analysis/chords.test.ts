import { describe, expect, it } from 'vitest';
import { buildAnalysisContext, distanceAlong, elementsOnChord, locateOnChord } from '@/analysis';
import { build } from './helpers';

describe('elementsOnChord', () => {
  it('lists top chord elements sorted by x with horizontal ranges', () => {
    const ctx = buildAnalysisContext(build('fink', { overhang: 0 }));
    const top = elementsOnChord(ctx, 'top');
    expect(top).toHaveLength(16); // 4 chord members x 4 elements
    for (let k = 1; k < top.length; k++) expect(top[k]!.x0).toBeGreaterThanOrEqual(top[k - 1]!.x0);
    expect(top[0]!.x0).toBe(0);
    expect(Math.max(...top.map((e) => e.x1))).toBeCloseTo(336, 9);
    expect(top.every((e) => e.info.role === 'topChord')).toBe(true);
    // Horizontal projections cover the span exactly once.
    expect(top.reduce((s, e) => s + (e.x1 - e.x0), 0)).toBeCloseTo(336, 9);
  });

  it('lists bottom chord elements', () => {
    const ctx = buildAnalysisContext(build('fink', { overhang: 0 }), { chordSubdivisions: 2 });
    const bot = elementsOnChord(ctx, 'bottom');
    expect(bot).toHaveLength(6);
    expect(bot.every((e) => e.yi === e.yj)).toBe(true);
    expect(bot.reduce((s, e) => s + e.length, 0)).toBeCloseTo(336, 9);
  });

  it('includes overhang tails', () => {
    const ctx = buildAnalysisContext(build('fink', { overhang: 20 }));
    const top = elementsOnChord(ctx, 'top');
    expect(top[0]!.x0).toBeCloseTo(-20, 9);
    expect(top[top.length - 1]!.x1).toBeCloseTo(356, 9);
  });
});

describe('locateOnChord', () => {
  const ctx = buildAnalysisContext(build('fink', { overhang: 0 }), { chordSubdivisions: 4 });

  it('locates points on the left slope (6/12): at = dx * sqrt(1.25) from the element start', () => {
    // Fink top chord panel points sit at mid-slope: tcL = heel + 50% of the 168 in run = (84, 3.5 + 84/2 = 45.5).
    // TCL.1 runs heelL (0,3.5) -> tcL (84,45.5) in 4 elements of dx = 84/4 = 21.
    const loc = locateOnChord(ctx, 'top', 7);
    expect(loc.element.element).toBe('TCL.1:1');
    expect(loc.at).toBeCloseTo(7 * Math.sqrt(1.25), 9);
    expect(loc.x).toBeCloseTo(7, 9);
    expect(loc.y).toBeCloseTo(3.5 + 3.5, 9);
    const loc2 = locateOnChord(ctx, 'top', 30); // 1st element spans x in [0, 21]; 2nd [21, 42]
    expect(loc2.element.element).toBe('TCL.1:2');
    expect(loc2.at).toBeCloseTo((30 - 21) * Math.sqrt(1.25), 9);
  });

  it('measures from end i on the right slope, where members run peak -> eave', () => {
    // TCR.1 runs peak (168) -> tcR (280): elements of dx = 28. x = 175 is 7 in past the peak.
    const loc = locateOnChord(ctx, 'top', 175);
    expect(loc.element.element).toBe('TCR.1:1');
    expect(loc.at).toBeCloseTo(7 * Math.sqrt(1.25), 9);
    expect(loc.y).toBeCloseTo(87.5 - 3.5, 9);
    // Heel end of TCR.2 (tcR -> heelR): x = 336 is the end j of its last element.
    const end = locateOnChord(ctx, 'top', 336);
    expect(end.element.member).toBe('TCR.2');
    expect(end.at).toBeCloseTo(end.element.sEnd - end.element.sStart, 9);
  });

  it('puts the peak on a chord element at distance 0 or full length', () => {
    const loc = locateOnChord(ctx, 'top', 168);
    expect(loc.y).toBeCloseTo(87.5, 9);
    const len = loc.element.sEnd - loc.element.sStart;
    expect([0, len].some((v) => Math.abs(loc.at - v) < 1e-9)).toBe(true);
  });

  it('handles overhang tails (x < 0 and x > span)', () => {
    const oh = buildAnalysisContext(build('fink', { overhang: 20 }), { chordSubdivisions: 2 });
    const left = locateOnChord(oh, 'top', -5);
    expect(left.element.member).toBe('TCL.1');
    expect(left.y).toBeCloseTo(3.5 - 2.5, 9);
    // TCL.1 runs tailL (-20) -> heelL (0): 2 elements of dx=10; x=-5 is the middle of the second.
    expect(left.element.element).toBe('TCL.1:2');
    expect(left.at).toBeCloseTo(5 * Math.sqrt(1.25), 9);
    const right = locateOnChord(oh, 'top', 346);
    expect(right.element.member).toBe('TCR.3');
    expect(right.x).toBeCloseTo(346, 9);
    // TCR.3 runs heelR (336) -> tailR (356): x = 346 is its middle.
    expect(right.at).toBeCloseTo(10 * Math.sqrt(1.25), 9);
  });

  it('clamps x outside the chord extent', () => {
    expect(locateOnChord(ctx, 'top', -50).x).toBe(0);
    expect(locateOnChord(ctx, 'top', 1000).x).toBeCloseTo(336, 9);
  });

  it('locates on the bottom chord', () => {
    const loc = locateOnChord(ctx, 'bottom', 100);
    expect(loc.element.role).toBe('bottomChord');
    expect(loc.y).toBeCloseTo(3.5, 9);
    expect(loc.at).toBeGreaterThanOrEqual(0);
  });

  it('picks the upper-most top chord element where two overlap in x', () => {
    // Fake a second, lower "top chord" element under the first by retagging a bottom chord member.
    const truss = build('fink', { overhang: 0 });
    truss.members = truss.members.map((m) => (m.id === 'BC.1' ? { ...m, role: 'topChord' as const } : m));
    const c = buildAnalysisContext(truss, { chordSubdivisions: 1 });
    const loc = locateOnChord(c, 'top', 30);
    expect(loc.element.member).toBe('TCL.1'); // y on slope is above the bottom chord line
    // And the bottom chord picks the lowest.
    const truss2 = build('fink', { overhang: 0 });
    truss2.members = truss2.members.map((m) => (m.id === 'TCL.1' ? { ...m, role: 'bottomChord' as const } : m));
    const c2 = buildAnalysisContext(truss2, { chordSubdivisions: 1 });
    expect(locateOnChord(c2, 'bottom', 30).element.member).toBe('BC.1');
  });

  it('ignores vertical chord elements and falls back to the nearest element across gaps', () => {
    const truss = build('mono');
    const c = buildAnalysisContext(truss, { chordSubdivisions: 1 });
    // The mono top chord is sloped throughout; x just under the high end still resolves.
    expect(locateOnChord(c, 'top', 191.9).element.role).toBe('topChord');
    // Remove the middle of a chord to make a gap, then locate inside it.
    const gap = build('fink', { overhang: 0 });
    gap.members = gap.members.filter((m) => m.id !== 'TCL.2');
    const g = buildAnalysisContext(gap, { chordSubdivisions: 1 });
    const loc = locateOnChord(g, 'top', 100);
    expect(['TCL.1', 'TCR.1']).toContain(loc.element.member);
  });

  it('throws when the chord has no elements', () => {
    const truss = build('king-post');
    truss.members = truss.members.filter((m) => m.role !== 'bottomChord');
    const c = buildAnalysisContext(truss);
    expect(() => locateOnChord(c, 'bottom', 10)).toThrow(/bottom chord/);
  });

  it('distanceAlong clamps and tolerates vertical elements', () => {
    const el = elementsOnChord(ctx, 'top')[0]!;
    expect(distanceAlong(el, -100)).toBe(0);
    expect(distanceAlong(el, 1e6)).toBeCloseTo(el.length, 9);
    expect(distanceAlong({ ...el, xj: el.xi }, 5)).toBe(0);
  });
});
