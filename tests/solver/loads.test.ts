/**
 * Initial strain, springs, sloped-member loads and station details.
 */
import { describe, expect, it } from 'vitest';
import { solve } from '@/solver';
import type { AnalysisModel } from '@/model/types';
import { EA, EI, bar, beam, disp, elem, expectOk, fixed, model, pin, reaction, roller } from './helpers';

const near = (a: number, b: number, rel = 1e-9) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(Math.abs(b), 1));

describe('initial strain', () => {
  it('restrained bar: N = −EAε, reactions push inward', () => {
    // ε = 1e-3, EA = 1.6e6·5.25 = 8.4e6 lb → N = −8400 lb (compression). The bar pushes the
    // supports outward, so the left support pushes back in +x and the right in −x.
    const m = beam(100, 2, [pin('n0'), pin('n2')], bar);
    m.supports.push({ node: 'n1', ux: false, uy: true, rz: false });
    const eps = 1e-3;
    const r = expectOk(
      solve(m, [
        { kind: 'initialStrain', element: 'e0', strain: eps },
        { kind: 'initialStrain', element: 'e1', strain: eps },
      ]),
    );
    near(elem(r, 'e0').axial, -EA * eps);
    near(elem(r, 'e1').axial, -EA * eps);
    near(reaction(r, 'n0').rx, EA * eps);
    near(reaction(r, 'n2').rx, -EA * eps);
    expect(Math.abs(disp(r, 'n1').ux)).toBeLessThan(1e-15);
    for (const s of elem(r, 'e0').stations) expect(Math.abs(s.dx)).toBeLessThan(1e-15);
  });

  it('free bar: no force, elongation εL, linear dx along the element', () => {
    const L = 100;
    const eps = 2e-4;
    const m = beam(L, 1, [pin('n0'), roller('n1')]);
    const r = expectOk(solve(m, [{ kind: 'initialStrain', element: 'e0', strain: eps }]));
    expect(Math.abs(elem(r, 'e0').axial)).toBeLessThan(1e-9);
    near(disp(r, 'n1').ux, eps * L);
    for (const s of elem(r, 'e0').stations) near(s.dx, eps * s.x, 1e-9);
  });
});

describe('springs', () => {
  const L = 120;
  const P = 500;

  it('ground ky spring at a cantilever tip: δ = P/(k + 3EI/L³), spring force reported as reaction', () => {
    const k = 50;
    const m: AnalysisModel = { ...beam(L, 2, [fixed('n0')]), springs: [{ id: 's', i: 'n2', ky: k }] };
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'n2', fx: 0, fy: -P }]));
    const d = -P / (k + (3 * EI) / L ** 3);
    near(disp(r, 'n2').uy, d);
    near(reaction(r, 'n2').ry, -k * d);
    near(reaction(r, 'n0').ry + reaction(r, 'n2').ry, P);
    expect(Math.abs(r.equilibriumError.mz)).toBeLessThan(1e-6);
  });

  it('axial spring between two nodes: δ = F/k', () => {
    // n0 fixed; spring n0→n1 along x; n1 is held in y and rotation by a support.
    const k = 2e4;
    const m: AnalysisModel = {
      nodes: [
        { id: 'n0', x: 0, y: 0 },
        { id: 'n1', x: 10, y: 0 },
      ],
      elements: [],
      supports: [fixed('n0'), { node: 'n1', ux: false, uy: true, rz: true }],
      springs: [{ id: 's', i: 'n0', j: 'n1', k }],
    };
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'n1', fx: 300, fy: 0 }]));
    near(disp(r, 'n1').ux, 300 / k);
    near(reaction(r, 'n0').rx, -300);
  });

  it('sloped axial spring only acts along its axis', () => {
    // Spring a→b along n = (0.6, 0.8) plus an isotropic ground spring k2 at b:
    // stiffness at b = k·n·nᵀ + k2·I. A load F along n moves b by F/(k + k2) along n;
    // a load perpendicular to n moves b by F/k2 only.
    const k = 1000;
    const k2 = 250;
    const m: AnalysisModel = {
      nodes: [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 3, y: 4 },
      ],
      elements: [],
      supports: [fixed('a'), { node: 'b', ux: false, uy: false, rz: true }],
      springs: [
        { id: 's', i: 'a', j: 'b', k },
        { id: 'g', i: 'b', kx: k2, ky: k2 },
      ],
    };
    const along = expectOk(solve(m, [{ kind: 'nodal', node: 'b', fx: 60, fy: 80 }]));
    near(disp(along, 'b').ux, (0.6 * 100) / (k + k2));
    near(disp(along, 'b').uy, (0.8 * 100) / (k + k2));
    near(reaction(along, 'a').rx, -0.6 * 100 * (k / (k + k2)));
    const perp = expectOk(solve(m, [{ kind: 'nodal', node: 'b', fx: -80, fy: 60 }]));
    near(disp(perp, 'b').ux, -80 / k2);
    near(disp(perp, 'b').uy, 60 / k2);
    expect(Math.abs(perp.equilibriumError.fx) + Math.abs(perp.equilibriumError.fy)).toBeLessThan(1e-9);
  });

  it('semi-rigid joint: coincident nodes joined by kx, ky, kr springs', () => {
    // Cantilever of length L = L1 + L2 split at x = L1 into coincident nodes m1/m2 connected by
    // translational springs kt and a rotational spring kr. Tip deflection under P:
    //   PL³/3EI (flexure) + P/kt (joint shear slip) + P·L2²/kr (joint rotation × lever arm).
    const L1 = 70;
    const L2 = 50;
    const kt = 1e4;
    const kr = 2e6;
    const m = model(
      [
        ['a', 0, 0],
        ['m1', L1, 0],
        ['m2', L1, 0],
        ['tip', L1 + L2, 0],
      ],
      [
        ['e1', 'a', 'm1'],
        ['e2', 'm2', 'tip'],
      ],
      [fixed('a')],
    );
    m.springs = [{ id: 'j', i: 'm1', j: 'm2', kx: kt, ky: kt, kr }];
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 'tip', fx: 0, fy: -P }]));
    const Lt = L1 + L2;
    near(disp(r, 'tip').uy, -(P * Lt ** 3) / (3 * EI) - P / kt - (P * L2 * L2) / kr);
    // Ground reactions: only the fixed support (relative springs are internal).
    expect(r.reactions.map((x) => x.node)).toEqual(['a']);
  });

  it('rotational ground spring kr at a pinned node gives rotational stiffness', () => {
    // A pin-ended bar on a pin support with kr at the base, horizontal load at the top of a
    // vertical post: the post is a mechanism without kr. With a frame post (no release at the
    // base) and kr at the base: δ = PH³/3EI + P·H²/kr.
    const H = 96;
    const kr = 5e5;
    const m = model(
      [
        ['b', 0, 0],
        ['t', 0, H],
      ],
      [['post', 'b', 't']],
      [pin('b')],
    );
    m.springs = [{ id: 'r', i: 'b', kr }];
    const r = expectOk(solve(m, [{ kind: 'nodal', node: 't', fx: P, fy: 0 }]));
    near(disp(r, 't').ux, (P * H ** 3) / (3 * EI) + (P * H * H) / kr);
    // The load's moment about b is clockwise (−PH), so the base reaction moment is +PH.
    near(reaction(r, 'b').mz, P * H);
  });
});

describe('sloped members', () => {
  it("'global' load on a sloped bar: transverse part bends, axial part varies linearly", () => {
    // Inclined simply supported bar (pin at bottom, roller at top) at 6/12 slope; L = √(120²+60²).
    // Total load W = w·L acts down. Vertical reactions: W/2 each (load centroid at mid-span x).
    const w = 5;
    const m = model(
      [
        ['a', 0, 0],
        ['b', 120, 60],
      ],
      [['e', 'a', 'b']],
      [pin('a'), roller('b')],
    );
    const r = expectOk(solve(m, [{ kind: 'distributed', element: 'e', direction: 'global', wStart: w, wEnd: w }]));
    const L = Math.hypot(120, 60);
    near(reaction(r, 'a').ry + reaction(r, 'b').ry, w * L);
    near(reaction(r, 'b').ry, (w * L) / 2);
    const e = elem(r, 'e');
    // Transverse component q = w·cos α → M_mid = q L²/8.
    const cos = 120 / L;
    const mid = e.stations.find((s) => Math.abs(s.x - L / 2) < 1e-9)!;
    near(mid.M, (w * cos * L * L) / 8);
    // Axial: the top roller pushes straight up with R_b = W/2; its component along the bar,
    // R_b·sin α, points up-slope (outward at j) → tension N(L) = +R_b sin α. Moving down the
    // bar the axial load component −w sin α per unit length accumulates:
    // N(0) = R_b sin α − W sin α = −(W/2) sin α (compression at the pinned foot).
    const sin = 60 / L;
    near(e.stations.at(-1)!.N, ((w * L) / 2) * sin);
    near(e.stations[0]!.N, ((w * L) / 2) * sin - w * sin * L);
    near(e.axial, (e.stations[0]!.N + e.stations.at(-1)!.N) / 2);
  });
});

describe('stations', () => {
  it('include load discontinuities and honour the stations option', () => {
    const m = beam(100, 1, [pin('n0'), roller('n1')]);
    const r = expectOk(
      solve(
        m,
        [
          { kind: 'distributed', element: 'e0', direction: 'global', wStart: 1, wEnd: 2, a: 13, b: 77 },
          { kind: 'elementPoint', element: 'e0', at: 33, fx: 10, fy: -50 },
        ],
        { stations: 21 },
      ),
    );
    const xs = elem(r, 'e0').stations.map((s) => s.x);
    expect(xs).toContain(13);
    expect(xs).toContain(77);
    expect(xs.filter((x) => x === 33).length).toBe(2);
    expect(xs.length).toBe(21 + 2 + 2);
    for (let k = 1; k < xs.length; k++) expect(xs[k]!).toBeGreaterThanOrEqual(xs[k - 1]!);
    // Axial component of the point load (fx = 10 along +x) makes N jump by −10 at x = 33.
    const at33 = elem(r, 'e0').stations.filter((s) => s.x === 33);
    near(at33[1]!.N - at33[0]!.N, -10);
    near(at33[1]!.V - at33[0]!.V, -50);
  });

  it('end stations reproduce the node displacements in local axes', () => {
    const m = model(
      [
        ['a', 0, 0],
        ['b', 80, 40],
        ['c', 160, 0],
      ],
      [
        ['ab', 'a', 'b'],
        ['bc', 'b', 'c'],
      ],
      [pin('a'), roller('c')],
    );
    const r = expectOk(
      solve(m, [
        { kind: 'distributed', element: 'ab', direction: 'projected', wStart: 3, wEnd: 1 },
        { kind: 'elementPoint', element: 'bc', at: 20, fx: 0, fy: -200 },
        { kind: 'nodal', node: 'b', fx: 50, fy: 0, mz: 1000 },
      ]),
    );
    for (const e of r.elements) {
      const el = m.elements.find((x) => x.id === e.element)!;
      const ni = m.nodes.find((n) => n.id === el.i)!;
      const nj = m.nodes.find((n) => n.id === el.j)!;
      const c = (nj.x - ni.x) / e.length;
      const s = (nj.y - ni.y) / e.length;
      const di = disp(r, el.i);
      const dj = disp(r, el.j);
      const first = e.stations[0]!;
      const last = e.stations.at(-1)!;
      near(first.dx, c * di.ux + s * di.uy, 1e-9);
      near(first.dy, -s * di.ux + c * di.uy, 1e-9);
      near(last.dx, c * dj.ux + s * dj.uy, 1e-9);
      near(last.dy, -s * dj.ux + c * dj.uy, 1e-9);
      // End moments match the stations.
      near(first.M, e.momentI, 1e-9);
      near(last.M, e.momentJ, 1e-9);
    }
    // Rigid joint at b: a counter-clockwise nodal couple M0 makes the (sagging-positive) moment
    // drop by M0 across the joint: M_left − M_right = M0 = 1000.
    near(elem(r, 'ab').momentJ - elem(r, 'bc').momentI, 1000, 1e-9);
  });
});
