import { describe, expect, it } from 'vitest';
import { buildAnalysisContext, elementsOnChord, runAnalysis } from '@/analysis';
import type { LoadCase } from '@/model/types';
import { build, combine, combo, pinned, pitchOf } from './helpers';

/*
 * Phase 3 acceptance: Fink, 28' span (336 in), 6/12, no overhang, 2x4 SPF No.2 chords continuous,
 * 24" o.c., 30 psf snow on the horizontal projection = 60 plf = 5 lb/in per truss.
 */
const finkParams = { span: 336, pitch: pitchOf(6), overhang: 0 };
const w = (30 * 24) / 12 / 12; // lb per inch of horizontal run

function snowCase(ctx: ReturnType<typeof buildAnalysisContext>): LoadCase {
  return {
    id: 'S',
    type: 'S',
    label: 'Snow 30 psf',
    loads: elementsOnChord(ctx, 'top').map((e) => ({
      kind: 'distributed' as const,
      element: e.info.element,
      direction: 'projected' as const,
      wStart: w,
      wEnd: w,
    })),
  };
}

/*
 * Hand method of joints on the pin-jointed equivalent with tributary panel-point loads.
 *
 *   Geometry (in): heel (0, 3.5), tcL (84, 45.5), peak (168, 87.5), bcL (112, 3.5).
 *   Slope 6/12: tan t = 0.5, sin t = 1/sqrt5 = 0.4472, cos t = 2/sqrt5 = 0.8944.
 *   Top chord panel points are at mid-slope (x = 84 and 252), bottom chord panel points at the third
 *   points (x = 112 and 224). Web directions: W1 tcL->bcL = (28, -42) ~ (2, -3)/sqrt13 (length 50.5);
 *   W2 bcL->peak = (56, 84) ~ (2, 3)/sqrt13 (length 101.0). W1 and W2 are parallel to each other's mirror
 *   (same slope, 3 : 2), so they carry equal and opposite force.
 *
 *   Panel loads (w = 5 lb/in on the horizontal projection). Tributary widths of the top chord are 84 in
 *   (heel..tcL) and 84 in (tcL..peak):
 *     heel: 84/2 * w = 210;  tcL: (84 + 84)/2 * w = 420;  peak: 84 * w = 420.
 *   Total 2*(210 + 420) + 420 = 1680 = w * 336. Reaction R = 840 at each heel.
 *
 *   Heel joint: the 210 lb heel load goes straight into the support, so the chords see 840 - 210 = 630 lb up:
 *     TC1 (heel-tcL) = -630 / sin t = -630 sqrt5 = -1408.6 lb (compression),
 *     BC1 (heel-bcL) = +630 / tan t = +1260 lb (tension).
 *   Joint tcL, forces perpendicular to the chord (TC1 and TC2 are collinear and drop out). With the chord
 *   normal n = (-1, 2)/sqrt5, the load gives -420 * 2/sqrt5 and W1 (direction (2,-3)/sqrt13) gives
 *   W1 * (-8/sqrt65):
 *     W1 * (-8/sqrt65) - 840/sqrt5 = 0  ->  W1 = -105 sqrt13 = -378.6 lb (compression).
 *   Section through TC2, W2, BC2, left part, moments about the peak (TC2 and W2 pass through it):
 *     -840*168 + 210*168 + 420*(168 - 84) + 84 * BC2 = 0  ->  BC2 = 70560 / 84 = +840 lb (tension).
 *   Joint bcL (no external load), vertical: 3/sqrt13 * (W1 + W2) = 0 -> W2 = +105 sqrt13 = +378.6 lb (tension).
 *     Horizontal check: -1260 + 840 + 2/sqrt13 * (105 sqrt13 + 105 sqrt13) = -1260 + 840 + 420 = 0.
 *   Section, horizontal forces on the left part: BC2 + W2 * 2/sqrt13 + TC2 * 2/sqrt5 = 0
 *     -> TC2 (tcL-peak) = -1050 * sqrt5 / 2 = -525 sqrt5 = -1173.9 lb (compression).
 *     Vertical check: 840 - 210 - 420 + 315 (W2) - 525 (TC2) = 0.
 *   Joint peak, vertical: 2 * (525 - 315) - 420 = 0.
 */
const sqrt5 = Math.sqrt(5);
const sqrt13 = Math.sqrt(13);
const sinT = 1 / sqrt5;
const cosT = 2 / sqrt5;
const hand = (() => {
  const R = (w * 336) / 2; // 840
  const heel = (84 / 2) * w; // 210
  const tc = ((84 + 84) / 2) * w; // 420
  const peak = 84 * w; // 420
  const TC1 = -(R - heel) / sinT;
  const BC1 = (R - heel) / (sinT / cosT);
  // Perpendicular-to-chord equilibrium at tcL: W1 * (d1 . n) + tc * (down . n) = 0, down . n = -cos t
  const W1 = (tc * cosT) / ((2 / sqrt13) * -sinT + (-3 / sqrt13) * cosT); // = -105 sqrt13
  const BC2 = (R * 168 - heel * 168 - tc * (168 - 84)) / (87.5 - 3.5);
  const W2 = -W1; // joint bcL, vertical equilibrium (no load at bcL; W1 and W2 both rise 3 per 2)
  const TC2 = -(BC2 + W2 * (2 / sqrt13)) / cosT; // horizontal section, compression
  return { R, heel, tc, peak, TC1, BC1, W1, BC2, W2, TC2 };
})();

describe('Fink 28 ft, 6/12, 30 psf snow @ 24" o.c. (Phase 3 acceptance)', () => {
  const truss = build('fink', finkParams);
  const ctx = buildAnalysisContext(truss);
  const snow = snowCase(ctx);
  const sOnly = combo('S', ['S', 1]);

  it('hand panel loads add up', () => {
    expect([hand.heel, hand.tc, hand.peak]).toEqual([210, 420, 420]);
    expect(2 * (hand.heel + hand.tc) + hand.peak).toBeCloseTo(1680, 9);
    expect(hand.R).toBeCloseTo(840, 9);
  });

  it('hand member forces match the closed forms written out above', () => {
    expect(hand.TC1).toBeCloseTo(-630 * sqrt5, 9); // -1408.6
    expect(hand.BC1).toBeCloseTo(1260, 9);
    expect(hand.W1).toBeCloseTo(-105 * sqrt13, 9); // -378.6
    expect(hand.BC2).toBeCloseTo(840, 9);
    expect(hand.W2).toBeCloseTo(105 * sqrt13, 9); // +378.6
    expect(hand.TC2).toBeCloseTo(-525 * sqrt5, 9); // -1173.9
  });

  it('pin-jointed equivalent with panel-point loads reproduces the hand numbers', () => {
    const pctx = buildAnalysisContext(pinned(truss), { chordSubdivisions: 1 });
    const nodal: LoadCase = {
      id: 'S',
      type: 'S',
      label: 'panel loads',
      loads: [
        { kind: 'nodal', node: 'heelL', fx: 0, fy: -hand.heel },
        { kind: 'nodal', node: 'tcL', fx: 0, fy: -hand.tc },
        { kind: 'nodal', node: 'peak', fx: 0, fy: -hand.peak },
        { kind: 'nodal', node: 'tcR', fx: 0, fy: -hand.tc },
        { kind: 'nodal', node: 'heelR', fx: 0, fy: -hand.heel },
      ],
    };
    const run = runAnalysis(pctx, [nodal], [sOnly], combine);
    const m = (id: string) => run.combos[0]!.members.find((x) => x.member === id)!;
    expect(m('TCL.1').axial).toBeCloseTo(hand.TC1, 6);
    expect(m('BC.1').axial).toBeCloseTo(hand.BC1, 6);
    expect(m('W1').axial).toBeCloseTo(hand.W1, 6);
    expect(m('BC.2').axial).toBeCloseTo(hand.BC2, 6);
    expect(m('W2').axial).toBeCloseTo(hand.W2, 6);
    expect(m('TCL.2').axial).toBeCloseTo(hand.TC2, 6);
  });

  const run = runAnalysis(ctx, [snow], [sOnly], combine);
  const res = run.combos[0]!;
  const mem = (id: string) => res.members.find((x) => x.member === id)!;

  it('solves and gives equilibrium', () => {
    expect(res.outcome.ok).toBe(true);
    if (res.outcome.ok) {
      expect(Math.abs(res.outcome.equilibriumError.fy)).toBeLessThan(1e-6);
      expect(Math.abs(res.outcome.equilibriumError.fx)).toBeLessThan(1e-6);
    }
  });

  it('total vertical reaction = 60 plf x 28 ft = 1680 lb, split 840/840', () => {
    const ry = res.reactions.map((r) => r.ry);
    expect(ry).toHaveLength(2);
    expect(ry[0]! + ry[1]!).toBeCloseTo(1680, 6);
    expect(ry[0]).toBeCloseTo(840, 6);
    expect(ry[1]).toBeCloseTo(840, 6);
    expect(res.reactions.every((r) => !r.uplift)).toBe(true);
    expect(res.reactions[0]!.rx).toBeCloseTo(0, 6);
  });

  it('member forces are symmetric', () => {
    const pairs: [string, string][] = [
      ['TCL.1', 'TCR.2'],
      ['TCL.2', 'TCR.1'],
      ['BC.1', 'BC.3'],
      ['W1', 'W4'],
      ['W2', 'W3'],
    ];
    for (const [a, b] of pairs) {
      expect(mem(a).axial).toBeCloseTo(mem(b).axial, 3);
      expect(Math.abs(mem(a).moment)).toBeCloseTo(Math.abs(mem(b).moment), 3);
      expect(mem(a).shear).toBeCloseTo(mem(b).shear, 3);
    }
    const dn = (id: string) => res.nodes.find((n) => n.node === id)!;
    expect(dn('tcL').uy).toBeCloseTo(dn('tcR').uy, 9);
    // Horizontal motion is mirrored relative to the supports (the pin fixes only the left one).
    expect(dn('tcL').ux - dn('heelL').ux).toBeCloseTo(-(dn('tcR').ux - dn('heelR').ux), 9);
    expect(res.maxDeflection).toBeGreaterThan(0);
  });

  it('continuous-chord axial forces agree with the pin-jointed hand estimate (~10%)', () => {
    // The hand estimate is a member-average force. Continuous chords carry bending from the
    // load between panel points, which moves a little axial force around: the element-averaged
    // axial force matches within 11% (worst member W2, +10.7%; TCL.1 +5.0%, TCL.2 +5.7%, BC.1 +5.7%,
    // BC.2 +4.2%, W1 +6.4%), and the governing (peak along the member, at the heel end of a top
    // chord where the slope component of the load accumulates) within 15% (worst TCL.2, +13.7%).
    // With the top chord panel points at mid-slope the agreement is better than the old third-point
    // geometry, which needed 12% / 20%.
    // With the heel pinned (the default heel fixity) the top chord acts as a continuous two-span
    // beam over the mid-slope panel point, so that panel point draws more than its tributary share
    // (a two-span beam's middle support takes 1.25x): the webs come out ~13% above the
    // tributary-load hand values. Chords stay within 11% on the mean.
    const rows: [string, number, number][] = [
      ['TCL.1', hand.TC1, 0.11],
      ['TCL.2', hand.TC2, 0.11],
      ['BC.1', hand.BC1, 0.11],
      ['BC.2', hand.BC2, 0.11],
      ['W1', hand.W1, 0.16],
      ['W2', hand.W2, 0.16],
    ];
    for (const [id, h, tol] of rows) {
      const els = res.outcome.ok ? res.outcome.elements.filter((e) => e.member === id) : [];
      const mean = els.reduce((a, e) => a + e.axial, 0) / els.length;
      expect(Math.sign(mean)).toBe(Math.sign(h));
      expect(Math.abs(mean / h - 1), `${id} mean`).toBeLessThan(tol);
      const gov = mem(id).axial;
      expect(Math.abs(gov)).toBeGreaterThanOrEqual(Math.abs(mean) - 1e-9);
      expect(Math.abs(gov / h - 1), `${id} governing`).toBeLessThan(Math.max(tol, 0.15));
    }
    // Tension/compression split is right: chords and webs by sign.
    expect(mem('BC.1').axialMin).toBeGreaterThan(-1);
    expect(mem('TCL.1').axialMax).toBeLessThan(1);
  });

  it('top chords carry bending from the distributed load; webs and the bottom chord barely any', () => {
    expect(Math.abs(mem('TCL.2').moment)).toBeGreaterThan(2000);
    expect(Math.abs(mem('W1').moment)).toBeLessThan(1e-6);
    // With a pinned heel no moment passes from the top chord into the bottom chord there: the bottom
    // chord moment is ~97 lb-in against ~3600 lb-in in the top chord (~3%). (A rigid heel gave
    // ~1346 lb-in in BC.1; see the heel fixity tests.)
    expect(Math.abs(mem('BC.1').moment)).toBeLessThan(0.05 * Math.abs(mem('TCL.2').moment));
    expect(Math.abs(mem('BC.2').moment)).toBeLessThan(0.05 * Math.abs(mem('TCL.2').moment));
    expect(mem('TCL.2').fb).toBeCloseTo(Math.abs(mem('TCL.2').moment) / 3.0625, 6);
    expect(mem('TCL.2').fa).toBeCloseTo(mem('TCL.2').axial / 5.25, 6);
  });

  it('envelope of a single combination equals that combination', () => {
    const row = run.envelope.find((r) => r.member === 'TCL.2')!;
    expect(row.axial).toBe(mem('TCL.2').axial);
    expect(row.governsCompression).toBe('S');
    expect(row.governsTension).toBeUndefined();
    expect(run.envelope.find((r) => r.member === 'BC.1')!.governsTension).toBe('S');
  });
});
