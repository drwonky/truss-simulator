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
 *   Geometry (in): heel (0, 3.5), tcL (56, 31.5), peak (168, 87.5), bcL (112, 3.5); slope 6/12 so
 *   sin t = 0.4472, cos t = 0.8944, tan t = 0.5. Panel points sit 1/3 along each chord, so the
 *   horizontal tributary widths of the top chord are 56 (heel panel) and 112 (tcL..peak).
 *
 *   Panel loads (w = 5 lb/in): heel 56/2*w = 140; tcL (56+112)/2*w = 420; peak 112*w = 560.
 *   Total 2*(140+420)+560 = 1680 = w*336. Reaction R = 840 each side.
 *
 *   Heel joint: net upward 840 - 140 = 700 lb carried by the top chord:
 *     TC1 (heel-tcL) = -700 / sin t = -1565 lb (compression),
 *     BC1 (heel-bcL) = +700 / tan t = +1400 lb (tension).
 *   Joint tcL, perpendicular to the chord: W1 * (-2 sin t cos t) - 420 cos t = 0
 *     -> W1 (tcL-bcL) = -420 / (2 sin t) = -469.6 lb (compression).
 *   Section through TC2, W2, BC2, moments about the peak for the left part:
 *     840*168 - 140*168 - 420*(168-56) = BC2 * (87.5 - 3.5) -> BC2 = +840 lb (tension).
 *   Joint bcL, horizontal: -BC1 + BC2 + (-W1) * (56/62.6) + W2 * (56/101.0) = 0 -> W2 = +252.4 lb.
 *   Section, horizontal forces on the left part: BC2 + W2 * (56/101.0) - TC2 * cos t = 0
 *     -> TC2 (tcL-peak) = -1095.6 lb (compression).
 */
const s = Math.sqrt(1.25);
const sinT = 0.5 / s;
const cosT = 1 / s;
const hand = (() => {
  const R = (w * 336) / 2;
  const heel = (56 / 2) * w;
  const tc = ((56 + 112) / 2) * w;
  const peak = 112 * w;
  const TC1 = -(R - heel) / sinT;
  const BC1 = (R - heel) / (sinT / cosT);
  const W1 = -tc / (2 * sinT);
  const BC2 = (R * 168 - heel * 168 - tc * (168 - 56)) / (87.5 - 3.5);
  const w1h = 56 / Math.hypot(56, 28);
  const w2 = Math.hypot(56, 84);
  const W2 = (BC1 - BC2 + W1 * w1h) / (56 / w2); // from joint bcL: -BC1 + BC2 - W1*w1h... (W1 compressive)
  const TC2 = (BC2 + W2 * (56 / w2)) / cosT;
  return { R, heel, tc, peak, TC1, BC1, W1, BC2, W2, TC2: -TC2 };
})();

describe('Fink 28 ft, 6/12, 30 psf snow @ 24" o.c. (Phase 3 acceptance)', () => {
  const truss = build('fink', finkParams);
  const ctx = buildAnalysisContext(truss);
  const snow = snowCase(ctx);
  const sOnly = combo('S', ['S', 1]);

  it('hand panel loads add up', () => {
    expect(2 * (hand.heel + hand.tc) + hand.peak).toBeCloseTo(1680, 9);
    expect(hand.R).toBeCloseTo(840, 9);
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
    // axial force matches within 12%, and the governing (peak along the member, at the heel end
    // of a top chord where the slope component of the load accumulates) within 20%.
    const rows: [string, number][] = [
      ['TCL.1', hand.TC1],
      ['TCL.2', hand.TC2],
      ['BC.1', hand.BC1],
      ['BC.2', hand.BC2],
      ['W1', hand.W1],
      ['W2', hand.W2],
    ];
    for (const [id, h] of rows) {
      const els = res.outcome.ok ? res.outcome.elements.filter((e) => e.member === id) : [];
      const mean = els.reduce((a, e) => a + e.axial, 0) / els.length;
      expect(Math.sign(mean)).toBe(Math.sign(h));
      expect(Math.abs(mean / h - 1), `${id} mean`).toBeLessThan(0.12);
      const gov = mem(id).axial;
      expect(Math.abs(gov)).toBeGreaterThanOrEqual(Math.abs(mean) - 1e-9);
      expect(Math.abs(gov / h - 1), `${id} governing`).toBeLessThan(0.2);
    }
    // Tension/compression split is right: chords and webs by sign.
    expect(mem('BC.1').axialMin).toBeGreaterThan(-1);
    expect(mem('TCL.1').axialMax).toBeLessThan(1);
  });

  it('top chords carry bending from the distributed load; webs and the bottom chord barely any', () => {
    expect(Math.abs(mem('TCL.2').moment)).toBeGreaterThan(2000);
    expect(Math.abs(mem('W1').moment)).toBeLessThan(1e-6);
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
