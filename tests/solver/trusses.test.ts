/**
 * Truss verification: pin-jointed trusses vs. the method of joints, continuous chords under
 * projected roof load, and mechanism detection. Units: in, lb. Axial N > 0 = tension.
 */
import { describe, expect, it } from 'vitest';
import { solve } from '@/solver';
import type { AnalysisLoad, AnalysisModel } from '@/model/types';
import { bar, disp, elem, expectOk, model, pin, reaction, roller, type ElemSpec } from './helpers';

const P = 1000;
const within = (actual: number, expected: number, rel = 1e-3) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.abs(expected));

const down = (node: string, fy: number): AnalysisLoad => ({ kind: 'nodal', node, fx: 0, fy: -fy });

describe('king post truss (pin-jointed)', () => {
  // Span 240, rise 60 (6/12 pitch). tan α = 60/120 = 0.5, sin α = 1/√5.
  //   1(0,0) — 2(120,0) — 3(240,0) bottom chord, 4(120,60) peak, king post 2–4.
  // Loads: P = 1000 at the peak, Q = 400 (ceiling) at node 2, P/2 at each heel.
  // Joint 2: king post tension = Q = 400.
  // Joint 4: 2·C·sin α = P + Q → C = 1400·√5/2 = 1565.248 (compression).
  // Joint 1: T = C·cos α = (P + Q)/(2 tan α) = 1400. Reactions R = (P + Q)/2 + P/2 = 1200.
  const Q = 400;
  const m = model(
    [
      ['1', 0, 0],
      ['2', 120, 0],
      ['3', 240, 0],
      ['4', 120, 60],
    ],
    [
      ['bc1', '1', '2', bar],
      ['bc2', '2', '3', bar],
      ['tc1', '1', '4', bar],
      ['tc2', '4', '3', bar],
      ['kp', '2', '4', bar],
    ],
    [pin('1'), roller('3')],
  );
  const loads = [down('4', P), down('2', Q), down('1', P / 2), down('3', P / 2)];

  it('matches the method of joints within 0.1%', () => {
    const r = expectOk(solve(m, loads));
    const C = ((P + Q) * Math.sqrt(5)) / 2;
    within(elem(r, 'tc1').axial, -C);
    within(elem(r, 'tc2').axial, -C);
    within(elem(r, 'bc1').axial, P + Q);
    within(elem(r, 'bc2').axial, P + Q);
    within(elem(r, 'kp').axial, Q);
    within(reaction(r, '1').ry, 1200);
    within(reaction(r, '3').ry, 1200);
    expect(Math.abs(reaction(r, '1').rx)).toBeLessThan(1e-9);
    // Pin-jointed: every node rotation is condensed; no moments anywhere.
    for (const e of r.elements) expect(Math.abs(e.momentI) + Math.abs(e.momentJ)).toBe(0);
  });
});

/**
 * Fink (W) truss, span 240, rise 60:
 *   A(0,0) F(60,30) C(120,60) G(180,30) E(240,0) on the top chords, B(80,0) D(160,0) on the
 *   bottom chord; webs F–B, B–C, C–D, D–G.
 */
function fink(opts: { pinned: boolean; omit?: string }): AnalysisModel {
  const chord = opts.pinned ? bar : {};
  const els: ElemSpec[] = [
    ['AF', 'A', 'F', { ...chord, ...(opts.pinned ? {} : { releaseI: true }) }],
    ['FC', 'F', 'C', { ...chord, ...(opts.pinned ? {} : { releaseJ: true }) }],
    ['CG', 'C', 'G', { ...chord, ...(opts.pinned ? {} : { releaseI: true }) }],
    ['GE', 'G', 'E', { ...chord, ...(opts.pinned ? {} : { releaseJ: true }) }],
    ['AB', 'A', 'B', chord],
    ['BD', 'B', 'D', chord],
    ['DE', 'D', 'E', chord],
    ['FB', 'F', 'B', bar],
    ['BC', 'B', 'C', bar],
    ['CD', 'C', 'D', bar],
    ['DG', 'D', 'G', bar],
  ];
  return model(
    [
      ['A', 0, 0],
      ['F', 60, 30],
      ['C', 120, 60],
      ['G', 180, 30],
      ['E', 240, 0],
      ['B', 80, 0],
      ['D', 160, 0],
    ],
    els.filter((e) => e[0] !== opts.omit),
    [pin('A'), roller('E')],
  );
}

describe('Fink truss (pin-jointed)', () => {
  // Loads P at F, C, G and P/2 at A, E → R_A = R_E = 2P.
  // Joint A: 1.5P + T_AF/√5 = 0 → T_AF = −1.5√5·P = −3354.10; T_AB = −2T_AF/√5 = 3P = 3000.
  // Joint F (directions FA (−2,−1)/√5, FC (2,1)/√5, FB (2,−3)/√13):
  //   x: (2/√5)(T_FC − T_FA) + 2T_FB/√13 = 0;  y: (T_FC − T_FA)/√5 − 3T_FB/√13 = P
  //   → T_FB = −√13·P/4 = −901.388;  T_FC = T_FA + √5·P/4 = −1.25√5·P = −2795.08.
  // Joint B: y: 3(T_BF + T_BC)/√13 = 0 → T_BC = +√13·P/4 = 901.388;
  //   x: −T_BA + T_BD − 2T_BF/√13 + 2T_BC/√13 = 0 → T_BD = 3P − P = 2P = 2000.
  // Check at C: 2·(1.25P) − 2·(0.75P) − P = 0 ✓. Symmetric on the right.
  const loads = [down('F', P), down('C', P), down('G', P), down('A', P / 2), down('E', P / 2)];
  const expected: Record<string, number> = {
    AF: -1.5 * Math.sqrt(5) * P,
    GE: -1.5 * Math.sqrt(5) * P,
    FC: -1.25 * Math.sqrt(5) * P,
    CG: -1.25 * Math.sqrt(5) * P,
    AB: 3 * P,
    DE: 3 * P,
    BD: 2 * P,
    FB: (-Math.sqrt(13) * P) / 4,
    DG: (-Math.sqrt(13) * P) / 4,
    BC: (Math.sqrt(13) * P) / 4,
    CD: (Math.sqrt(13) * P) / 4,
  };

  it('matches the method of joints within 0.1%', () => {
    const r = expectOk(solve(fink({ pinned: true }), loads));
    for (const [id, N] of Object.entries(expected)) within(elem(r, id).axial, N);
    within(reaction(r, 'A').ry, 2 * P);
    within(reaction(r, 'E').ry, 2 * P);
    expect(Math.abs(r.equilibriumError.fx) + Math.abs(r.equilibriumError.fy)).toBeLessThan(1e-8);
    expect(Math.abs(r.equilibriumError.mz)).toBeLessThan(1e-6);
    // Constant axial force along each bar.
    for (const e of r.elements) for (const s of e.stations) expect(s.N).toBeCloseTo(e.axial, 8);
  });

  it('removing a web makes a mechanism, reported with nodes and no NaNs', () => {
    for (const omit of ['BC', 'FB', 'CD']) {
      const r = solve(fink({ pinned: true, omit }), loads);
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.reason).toBe('mechanism');
      expect(r.nodes!.length).toBeGreaterThan(0);
      for (const n of r.nodes!) expect(['A', 'B', 'C', 'D', 'E', 'F', 'G']).toContain(n);
      expect(r.message).toMatch(/mechanism/);
    }
  });

  it('an unsupported structure is a mechanism', () => {
    const m = fink({ pinned: true });
    m.supports = [];
    const r = solve(m, loads);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('mechanism');
  });
});

describe('Fink with continuous chords under projected roof load', () => {
  // Top chords continuous through F and G (pinned at heels and peak), bottom chord continuous,
  // webs pinned. 'projected' w = 2 lb/in on every top-chord element → total vertical load
  // = w × horizontal span = 2 × 240 = 480 lb, i.e. 240 lb per bearing by symmetry.
  const w = 2;
  const tc = ['AF', 'FC', 'CG', 'GE'];
  const loads: AnalysisLoad[] = tc.map((element) => ({
    kind: 'distributed',
    element,
    direction: 'projected',
    wStart: w,
    wEnd: w,
  }));

  it('total vertical reaction equals w × horizontal span, and results are symmetric', () => {
    const r = expectOk(solve(fink({ pinned: false }), loads));
    const ry = reaction(r, 'A').ry + reaction(r, 'E').ry;
    within(ry, w * 240, 1e-12);
    within(reaction(r, 'A').ry, 240, 1e-9);
    within(reaction(r, 'E').ry, 240, 1e-9);
    expect(Math.abs(reaction(r, 'A').rx)).toBeLessThan(1e-9);
    const pairs: [string, string][] = [
      ['AF', 'GE'],
      ['FC', 'CG'],
      ['AB', 'DE'],
      ['FB', 'DG'],
      ['BC', 'CD'],
    ];
    for (const [l, rr] of pairs) {
      within(elem(r, l).axial, elem(r, rr).axial, 1e-9);
      // Mirror image: moment at i of the left member = moment at j of the right member.
      expect(elem(r, l).momentI).toBeCloseTo(elem(r, rr).momentJ, 6);
      expect(elem(r, l).momentJ).toBeCloseTo(elem(r, rr).momentI, 6);
    }
    within(disp(r, 'F').uy, disp(r, 'G').uy, 1e-9);
    within(disp(r, 'B').uy, disp(r, 'D').uy, 1e-9);
    expect(Math.abs(disp(r, 'C').ux - (disp(r, 'A').ux + disp(r, 'E').ux) / 2)).toBeLessThan(1e-12);
    // The continuous top chord hogs over F: negative moment at F.
    expect(elem(r, 'AF').momentJ).toBeLessThan(0);
    // Top chords are in compression, bottom chord in tension.
    for (const id of tc) expect(elem(r, id).axial).toBeLessThan(0);
    expect(elem(r, 'BD').axial).toBeGreaterThan(0);
    // Pinned heel / peak ends of the top chords carry no moment.
    expect(elem(r, 'AF').momentI).toBe(0);
    expect(elem(r, 'FC').momentJ).toBe(0);
  });

  it("'projected' equals 'global' scaled by cos α (per unit length along the member)", () => {
    const cos = 2 / Math.sqrt(5);
    const g = expectOk(
      solve(
        fink({ pinned: false }),
        tc.map((element) => ({ kind: 'distributed', element, direction: 'global', wStart: w * cos, wEnd: w * cos })),
      ),
    );
    const p = expectOk(solve(fink({ pinned: false }), loads));
    for (const e of p.elements) within(e.axial, elem(g, e.element).axial, 1e-9);
  });
});
