/**
 * Frame-element verification against closed-form beam results.
 * Units: in, lb. Properties: E = 1.6e6 psi, I = 5.359375 in⁴ (see helpers.ts).
 * Sign conventions under test: y up; displacement uy < 0 = downward; M > 0 = sagging;
 * reactions are forces exerted BY the supports ON the structure.
 */
import { describe, expect, it } from 'vitest';
import { solve } from '@/solver';
import type { AnalysisLoad } from '@/model/types';
import { EI, beam, disp, elem, expectOk, fixed, pin, reaction, roller, stationAt } from './helpers';

const L = 120;
const w = 10;
const P = 1000;

/** |actual − expected| ≤ rel·max(|expected|, 1). */
function near(actual: number, expected: number, rel = 1e-9): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.max(Math.abs(expected), 1));
}

const uniform = (els: string[], wv = w): AnalysisLoad[] =>
  els.map((element) => ({ kind: 'distributed', element, direction: 'global', wStart: wv, wEnd: wv }));

describe('simply supported beam', () => {
  it('uniform load: δmid = 5wL⁴/384EI, Mmid = wL²/8, R = wL/2', () => {
    // 4 elements, midspan node n2. δ = 5·10·120⁴/(384·1.6e6·5.359375) = 3.1488 in (down).
    const m = beam(L, 4, [pin('n0'), roller('n4')]);
    const r = expectOk(solve(m, uniform(['e0', 'e1', 'e2', 'e3'])));
    near(disp(r, 'n2').uy, (-5 * w * L ** 4) / (384 * EI));
    near(reaction(r, 'n0').ry, (w * L) / 2);
    near(reaction(r, 'n4').ry, (w * L) / 2);
    near(reaction(r, 'n0').rx, 0 + 0, 1);
    // Mmid = 10·120²/8 = 18000 in-lb, at the j end of e1 / i end of e2.
    near(elem(r, 'e1').momentJ, (w * L * L) / 8);
    near(elem(r, 'e2').momentI, (w * L * L) / 8);
    // End rotation θ = wL³/24EI (clockwise at the left end → negative rz).
    near(disp(r, 'n0').rz, (-w * L ** 3) / (24 * EI));
  });

  it('single element: stations give the parabolic moment and the elastic curve', () => {
    const m = beam(L, 1, [pin('n0'), roller('n1')]);
    const r = expectOk(solve(m, uniform(['e0'])));
    const e = elem(r, 'e0');
    expect(e.stations.length).toBeGreaterThanOrEqual(11);
    for (const s of e.stations) {
      // M(x) = w x (L − x)/2;  V(x) = w(L/2 − x);  v(x) = −w x (L³ − 2Lx² + x³)/(24EI).
      near(s.M, (w * s.x * (L - s.x)) / 2, 1e-9);
      expect(s.V).toBeCloseTo(w * (L / 2 - s.x), 8);
      expect(s.dy).toBeCloseTo((-w * s.x * (L ** 3 - 2 * L * s.x ** 2 + s.x ** 3)) / (24 * EI), 12);
      expect(s.N).toBeCloseTo(0, 10);
    }
    near(stationAt(e, L / 2).dy, (-5 * w * L ** 4) / (384 * EI));
  });

  it('midpoint point load: δ = PL³/48EI, M = PL/4', () => {
    // δ = 1000·120³/(48·EI) = 4.198 in; M = 1000·120/4 = 30000 in-lb.
    const m = beam(L, 2, [pin('n0'), roller('n2')]);
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'n1', fx: 0, fy: -P }]));
    near(disp(r, 'n1').uy, (-P * L ** 3) / (48 * EI));
    near(elem(r, 'e0').momentJ, (P * L) / 4);
    near(elem(r, 'e0').shearI, P / 2);
    near(elem(r, 'e1').shearJ, -P / 2);
  });

  it('midpoint element point load gives the same answer with a shear jump in the stations', () => {
    const m = beam(L, 1, [pin('n0'), roller('n1')]);
    const r = expectOk(solve(m, [{ kind: 'elementPoint', element: 'e0', at: L / 2, fx: 0, fy: -P }]));
    const e = elem(r, 'e0');
    const left = stationAt(e, L / 2, 'first');
    const right = stationAt(e, L / 2, 'last');
    near(left.V, P / 2);
    near(right.V, -P / 2);
    near(left.M, (P * L) / 4);
    near(right.M, (P * L) / 4);
    near(left.dy, (-P * L ** 3) / (48 * EI));
  });

  it('eccentric element point load: M = Pab/L, δ = Pa²b²/(3EIL) under the load', () => {
    // a = 40, b = 80: R_A = P·b/L = 666.67, M = 1000·40·80/120 = 26666.7 in-lb.
    const a = 40;
    const b = L - a;
    const m = beam(L, 1, [pin('n0'), roller('n1')]);
    const r = expectOk(solve(m, [{ kind: 'elementPoint', element: 'e0', at: a, fx: 0, fy: -P }]));
    near(reaction(r, 'n0').ry, (P * b) / L);
    near(reaction(r, 'n1').ry, (P * a) / L);
    const s = stationAt(elem(r, 'e0'), a);
    near(s.M, (P * a * b) / L);
    near(s.dy, (-P * a * a * b * b) / (3 * EI * L));
  });

  it('half-span partial uniform load (a..b)', () => {
    // w on [0, 60]: R_A = w·60·(120 − 30)/120 = 450, R_B = 150. M(60) = 450·60 − 10·60·30 = 9000.
    // Mmax at x = R_A/w = 45: 450·45 − 10·45²/2 = 10125.
    // Midspan deflection = half the full-uniform value (symmetry + superposition) = 5wL⁴/768EI.
    const m = beam(L, 1, [pin('n0'), roller('n1')]);
    const r = expectOk(
      solve(m, [{ kind: 'distributed', element: 'e0', direction: 'global', wStart: w, wEnd: w, a: 0, b: 60 }], {
        stations: 9,
      }),
    );
    near(reaction(r, 'n0').ry, 450);
    near(reaction(r, 'n1').ry, 150);
    const e = elem(r, 'e0');
    near(stationAt(e, 60).M, 9000);
    near(stationAt(e, 45).M, 10125);
    near(stationAt(e, 60).dy, (-5 * w * L ** 4) / (768 * EI));
  });

  it('triangular (trapezoidal) load 0 → w0: R = w0L/6, w0L/3, Mmax = w0L²/(9√3)', () => {
    // Triangle + its mirror = uniform, so δmid = 5w0L⁴/768EI.
    const w0 = 12;
    const m = beam(L, 1, [pin('n0'), roller('n1')]);
    const r = expectOk(
      solve(m, [{ kind: 'distributed', element: 'e0', direction: 'global', wStart: 0, wEnd: w0 }], { stations: 31 }),
    );
    near(reaction(r, 'n0').ry, (w0 * L) / 6);
    near(reaction(r, 'n1').ry, (w0 * L) / 3);
    const e = elem(r, 'e0');
    near(stationAt(e, L / 2).dy, (-5 * w0 * L ** 4) / (768 * EI));
    // M(x) = (w0 L/6) x − w0 x³/(6L); max at L/√3.
    const xm = L / Math.sqrt(3);
    for (const s of e.stations) near(s.M, (w0 * L * s.x) / 6 - (w0 * s.x ** 3) / (6 * L), 1e-9);
    const mmax = Math.max(...e.stations.map((s) => s.M));
    expect(mmax).toBeLessThanOrEqual((w0 * L * xm) / 6 - (w0 * xm ** 3) / (6 * L) + 1e-6);
    expect(mmax).toBeGreaterThan(0.99 * ((w0 * L * L) / (9 * Math.sqrt(3))));
  });

  it("'local' load is perpendicular to the member: local −w on a horizontal beam = global w", () => {
    const m = beam(L, 1, [pin('n0'), roller('n1')]);
    const g = expectOk(solve(m, [{ kind: 'distributed', element: 'e0', direction: 'global', wStart: 3, wEnd: 9 }]));
    const l = expectOk(solve(m, [{ kind: 'distributed', element: 'e0', direction: 'local', wStart: -3, wEnd: -9 }]));
    near(l.reactions[0]!.ry, g.reactions[0]!.ry);
    near(elem(l, 'e0').stations[5]!.M, elem(g, 'e0').stations[5]!.M);
  });

  it('settlement of a support of a determinate beam is rigid-body: no forces', () => {
    const m = beam(L, 2, [pin('n0'), { node: 'n2', ux: false, uy: true, rz: false, settlementY: -0.5 }]);
    const r = expectOk(solve(m, []));
    near(disp(r, 'n1').uy, -0.25);
    near(disp(r, 'n2').uy, -0.5);
    for (const e of r.elements) {
      expect(Math.abs(e.momentI) + Math.abs(e.momentJ) + Math.abs(e.axial)).toBeLessThan(1e-8);
    }
  });
});

describe('cantilever', () => {
  it('tip load: δ = PL³/3EI, θ = PL²/2EI, M_fixed = −PL', () => {
    // δ = 1000·120³/(3·EI) = 67.17 in (a big but linear number).
    const m = beam(L, 3, [fixed('n0')]);
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'n3', fx: 0, fy: -P }]));
    near(disp(r, 'n3').uy, (-P * L ** 3) / (3 * EI));
    near(disp(r, 'n3').rz, (-P * L ** 2) / (2 * EI));
    near(elem(r, 'e0').momentI, -P * L);
    // Support moment on the beam: counter-clockwise +PL balances the clockwise load moment.
    near(reaction(r, 'n0').mz, P * L);
    near(reaction(r, 'n0').ry, P);
    // Stations end exactly at the node displacements.
    const last = elem(r, 'e2').stations.at(-1)!;
    near(last.dy, disp(r, 'n3').uy);
  });

  it('axial tip load gives tension N = P and δ = PL/EA', () => {
    const m = beam(L, 2, [fixed('n0')]);
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'n2', fx: P, fy: 0 }]));
    near(elem(r, 'e0').axial, P);
    near(disp(r, 'n2').ux, (P * L) / (1.6e6 * 5.25));
    near(elem(r, 'e1').stations.at(-1)!.dx, disp(r, 'n2').ux);
  });
});

describe('statically indeterminate beams', () => {
  it('propped cantilever, uniform load: R_B = 3wL/8, R_A = 5wL/8, M_A = −wL²/8, Mmax = 9wL²/128', () => {
    // Compatibility at B: wL⁴/8EI = R_B·L³/3EI → R_B = 3wL/8 = 450; R_A = 750; M_A = wL²/8 = 18000
    // (hogging). Max sagging at x = 5L/8 = 75: 9wL²/128 = 10125.
    const m = beam(L, 8, [fixed('n0'), roller('n8')]);
    const r = expectOk(solve(m, uniform(['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7'])));
    near(reaction(r, 'n8').ry, (3 * w * L) / 8);
    near(reaction(r, 'n0').ry, (5 * w * L) / 8);
    near(reaction(r, 'n0').mz, (w * L * L) / 8);
    near(elem(r, 'e0').momentI, (-w * L * L) / 8);
    near(elem(r, 'e4').momentJ, (9 * w * L * L) / 128); // node n5 at x = 75
  });

  it('two-span continuous beam, uniform load: R = 3wL/8, 10wL/8, 3wL/8; M_support = −wL²/8', () => {
    // Each span L = 120 (total 240). Standard result from the three-moment equation.
    const m = beam(2 * L, 4, [pin('n0'), roller('n2'), roller('n4')]);
    const r = expectOk(solve(m, uniform(['e0', 'e1', 'e2', 'e3'])));
    near(reaction(r, 'n0').ry, (3 * w * L) / 8);
    near(reaction(r, 'n2').ry, (10 * w * L) / 8);
    near(reaction(r, 'n4').ry, (3 * w * L) / 8);
    near(elem(r, 'e1').momentJ, (-w * L * L) / 8);
    near(disp(r, 'n2').rz, 0, 1); // symmetry
    expect(Math.abs(disp(r, 'n2').rz)).toBeLessThan(1e-12);
  });

  it('propped cantilever with support settlement Δ: R_B = −3EIΔ/L³, M_A = 3EIΔ/L²', () => {
    // Prop settles Δ = 0.25 in downward; the support must pull the tip down: R_B = −3EIΔ/L³.
    const D = 0.25;
    const m = beam(L, 2, [fixed('n0'), { node: 'n2', ux: false, uy: true, rz: false, settlementY: -D }]);
    const r = expectOk(solve(m, []));
    near(disp(r, 'n2').uy, -D);
    near(reaction(r, 'n2').ry, (-3 * EI * D) / L ** 3);
    near(reaction(r, 'n0').ry, (3 * EI * D) / L ** 3);
    near(reaction(r, 'n0').mz, (3 * EI * D) / L ** 2);
    expect(Math.abs(r.equilibriumError.fy)).toBeLessThan(1e-8);
    expect(Math.abs(r.equilibriumError.mz)).toBeLessThan(1e-6);
  });
});

describe('moment releases', () => {
  // Fixed–fixed beam of span 2a with an internal hinge at midspan and P at the hinge:
  // each half is a cantilever carrying P/2 → δ = (P/2)a³/3EI, M_fixed = −(P/2)a.
  const a = 60;
  const expectHinge = (releaseLeftJ: boolean, releaseRightI: boolean) => {
    const m = beam(2 * a, 2, [fixed('n0'), fixed('n2')]);
    m.elements[0]!.releaseJ = releaseLeftJ;
    m.elements[1]!.releaseI = releaseRightI;
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'n1', fx: 0, fy: -P }]));
    near(disp(r, 'n1').uy, (-(P / 2) * a ** 3) / (3 * EI));
    near(elem(r, 'e0').momentI, (-P / 2) * a);
    near(elem(r, 'e1').momentJ, (-P / 2) * a);
    expect(Math.abs(elem(r, 'e0').momentJ)).toBeLessThan(1e-9);
    expect(Math.abs(elem(r, 'e1').momentI)).toBeLessThan(1e-9);
    // The hinge is a kink: left and right element end rotations differ (±(P/2)a²/2EI).
    const thL = (-(P / 2) * a * a) / (2 * EI);
    const lastL = elem(r, 'e0').stations;
    // Slope of the elastic curve just left of the hinge, by finite difference of dy.
    const s1 = lastL.at(-2)!;
    const s2 = lastL.at(-1)!;
    expect((s2.dy - s1.dy) / (s2.x - s1.x)).toBeCloseTo(thL, 3);
    return r;
  };

  it('internal hinge as a release on one element only', () => {
    const r = expectHinge(true, false);
    near(disp(r, 'n1').rz, ((P / 2) * a * a) / (2 * EI)); // node rotation follows the right element
  });

  it('internal hinge with both elements released: node rotation is condensed automatically', () => {
    const r = expectHinge(true, true);
    expect(Number.isFinite(disp(r, 'n1').rz)).toBe(true);
    near(disp(r, 'n1').rz, 0, 1); // mean of ±(P/2)a²/2EI
    expect(Math.abs(disp(r, 'n1').rz)).toBeLessThan(1e-12);
  });

  it('a moment applied at a node with no rotational stiffness is a mechanism', () => {
    const m = beam(2 * a, 2, [fixed('n0'), fixed('n2')], { releaseI: true, releaseJ: true });
    const r = solve(m, [{ kind: 'nodal', node: 'n1', fx: 0, fy: 0, mz: 100 }]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('mechanism');
      expect(r.nodes).toContain('n1');
    }
  });

  it('fully released element under transverse load acts as a simply supported beam', () => {
    // A pin-ended bar between two pins with a uniform load: M = wL²/8 in its stations.
    const m = beam(L, 1, [pin('n0'), pin('n1')], { releaseI: true, releaseJ: true });
    const r = expectOk(solve(m, uniform(['e0'])));
    const e = elem(r, 'e0');
    near(stationAt(e, L / 2).M, (w * L * L) / 8);
    near(stationAt(e, L / 2).dy, (-5 * w * L ** 4) / (384 * EI));
    expect(e.momentI).toBe(0);
    expect(e.momentJ).toBe(0);
  });
});
