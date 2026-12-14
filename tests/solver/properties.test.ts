/**
 * Property-based tests (fast-check) on random small Pratt/Howe-style trusses and frames:
 *   - every successful solve satisfies global equilibrium (|error| < 1e-6 × load),
 *   - results scale linearly with the load,
 *   - a rigid-body rotation + translation of geometry (and loads) leaves axial forces unchanged.
 *
 * Geometry: bottom nodes b0..bn on y = 0, top nodes t0..tn above them (heights > 0), chords,
 * verticals and one diagonal per panel → statically determinate truss with a pin and a roller;
 * here both ends are pinned (1× indeterminate) so the supports are rotation invariant.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { solve } from '@/solver';
import type { AnalysisLoad, AnalysisModel } from '@/model/types';
import { bar, expectOk, model, pin, type ElemSpec, type NodeSpec } from './helpers';

interface Spec {
  widths: number[];
  heights: number[];
  diag: boolean[];
  frame: boolean;
  nodal: { node: number; fx: number; fy: number }[];
  local: { el: number; w1: number; w2: number }[];
}

const val = (min: number, max: number) => fc.double({ min, max, noNaN: true, noDefaultInfinity: true });

const specArb: fc.Arbitrary<Spec> = fc.integer({ min: 2, max: 6 }).chain((n) =>
  fc.record({
    widths: fc.array(val(24, 96), { minLength: n, maxLength: n }),
    heights: fc.array(val(12, 80), { minLength: n + 1, maxLength: n + 1 }),
    diag: fc.array(fc.boolean(), { minLength: n, maxLength: n }),
    frame: fc.boolean(),
    nodal: fc.array(
      fc.record({ node: fc.integer({ min: 0, max: 2 * n + 1 }), fx: val(-1000, 1000), fy: val(-1000, 1000) }),
      { minLength: 1, maxLength: 5 },
    ),
    local: fc.array(fc.record({ el: fc.integer({ min: 0, max: n - 1 }), w1: val(-20, 20), w2: val(-20, 20) }), {
      maxLength: 3,
    }),
  }),
);

function build(spec: Spec, rot = 0, tx = 0, ty = 0): { m: AnalysisModel; loads: AnalysisLoad[] } {
  const n = spec.widths.length;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const place = (x: number, y: number): [number, number] => [c * x - s * y + tx, s * x + c * y + ty];
  const nodes: NodeSpec[] = [];
  let x = 0;
  for (let k = 0; k <= n; k++) {
    nodes.push([`b${k}`, ...place(x, 0)]);
    nodes.push([`t${k}`, ...place(x, spec.heights[k]!)]);
    x += spec.widths[k] ?? 0;
  }
  const chord = spec.frame ? {} : bar;
  const els: ElemSpec[] = [];
  for (let k = 0; k < n; k++) {
    els.push([`bc${k}`, `b${k}`, `b${k + 1}`, chord]);
    els.push([`tc${k}`, `t${k}`, `t${k + 1}`, chord]);
    els.push(spec.diag[k] ? [`d${k}`, `b${k}`, `t${k + 1}`, bar] : [`d${k}`, `t${k}`, `b${k + 1}`, bar]);
  }
  for (let k = 0; k <= n; k++) els.push([`v${k}`, `b${k}`, `t${k}`, bar]);
  const m = model(nodes, els, [pin('b0'), pin(`b${n}`)]);
  const loads: AnalysisLoad[] = spec.nodal.map((l) => ({
    kind: 'nodal',
    node: nodes[l.node]![0],
    fx: c * l.fx - s * l.fy,
    fy: s * l.fx + c * l.fy,
  }));
  if (spec.frame) {
    for (const l of spec.local) {
      loads.push({ kind: 'distributed', element: `tc${l.el}`, direction: 'local', wStart: l.w1, wEnd: l.w2 });
    }
  }
  return { m, loads };
}

function loadMagnitude(spec: Spec): number {
  let t = 0;
  for (const l of spec.nodal) t += Math.abs(l.fx) + Math.abs(l.fy);
  if (spec.frame) for (const l of spec.local) t += (Math.abs(l.w1) + Math.abs(l.w2)) * 100;
  return Math.max(t, 1);
}

const maxAbs = (xs: number[]) => Math.max(1e-9, ...xs.map(Math.abs));

describe('solver properties', () => {
  it('random trusses/frames solve and satisfy equilibrium', () => {
    fc.assert(
      fc.property(specArb, (spec) => {
        const { m, loads } = build(spec);
        const r = expectOk(solve(m, loads));
        const tol = 1e-6 * loadMagnitude(spec);
        const extent = spec.widths.reduce((a, b) => a + b, 0) + 100;
        expect(Math.abs(r.equilibriumError.fx)).toBeLessThan(tol);
        expect(Math.abs(r.equilibriumError.fy)).toBeLessThan(tol);
        expect(Math.abs(r.equilibriumError.mz)).toBeLessThan(tol * extent);
      }),
      { numRuns: 150 },
    );
  });

  it('results scale linearly with load', () => {
    fc.assert(
      fc.property(specArb, val(-10, 10), (spec, lambda) => {
        const { m, loads } = build(spec);
        const scaled: AnalysisLoad[] = loads.map((l) =>
          l.kind === 'nodal'
            ? { ...l, fx: l.fx * lambda, fy: l.fy * lambda }
            : l.kind === 'distributed'
              ? { ...l, wStart: l.wStart * lambda, wEnd: l.wEnd * lambda }
              : l,
        );
        const r1 = expectOk(solve(m, loads));
        const r2 = expectOk(solve(m, scaled));
        const nScale = maxAbs(r1.elements.map((e) => e.axial)) * Math.max(1, Math.abs(lambda));
        const mScale = maxAbs(r1.elements.map((e) => e.momentI)) * Math.max(1, Math.abs(lambda));
        const dScale = maxAbs(r1.displacements.map((d) => d.uy)) * Math.max(1, Math.abs(lambda));
        r1.elements.forEach((e, k) => {
          expect(Math.abs(r2.elements[k]!.axial - lambda * e.axial)).toBeLessThan(1e-8 * nScale);
          expect(Math.abs(r2.elements[k]!.momentI - lambda * e.momentI)).toBeLessThan(1e-8 * mScale + 1e-9);
        });
        r1.displacements.forEach((d, k) => {
          expect(Math.abs(r2.displacements[k]!.uy - lambda * d.uy)).toBeLessThan(1e-8 * dScale);
        });
      }),
      { numRuns: 100 },
    );
  });

  it('rigid-body rotation and translation leave member forces unchanged', () => {
    fc.assert(
      fc.property(specArb, val(0, 2 * Math.PI), val(-1000, 1000), val(-1000, 1000), (spec, rot, tx, ty) => {
        const a = build(spec);
        const b = build(spec, rot, tx, ty);
        const r1 = expectOk(solve(a.m, a.loads));
        const r2 = expectOk(solve(b.m, b.loads));
        const nScale = maxAbs(r1.elements.map((e) => e.axial));
        const mScale = maxAbs(r1.elements.flatMap((e) => [e.momentI, e.momentJ]));
        r1.elements.forEach((e, k) => {
          const f = r2.elements[k]!;
          expect(Math.abs(f.axial - e.axial)).toBeLessThan(1e-6 * nScale + 1e-9); // absolute floor: a case whose axial forces are all ~0 leaves only roundoff
          expect(Math.abs(f.momentI - e.momentI)).toBeLessThan(1e-6 * mScale + 1e-6);
          expect(Math.abs(f.momentJ - e.momentJ)).toBeLessThan(1e-6 * mScale + 1e-6);
        });
      }),
      { numRuns: 100 },
    );
  });

  it('removing any diagonal of a pin-jointed truss is reported as a mechanism, never NaN', () => {
    fc.assert(
      fc.property(specArb, fc.nat(), (spec0, pick) => {
        const spec = { ...spec0, frame: false };
        const { m, loads } = build(spec);
        // Use a pin + roller so the truss is exactly determinate, then drop one diagonal.
        m.supports[1] = { ...m.supports[1]!, ux: false };
        const k = pick % spec.widths.length;
        m.elements = m.elements.filter((e) => e.id !== `d${k}`);
        const r = solve(m, loads);
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.reason).toBe('mechanism');
          expect(r.nodes!.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: Number(process.env.PROP_RUNS ?? 60) },
    );
  });

  it('regression: mechanism behind a weak (but legitimate) pivot is still detected', () => {
    // seed 1193084959 counterexample: near-level top chord, drop d1 -> pivots 2.6e-7 then 3.5e-10.
    const H = [12, 12.000000000000004, 18.266560409211348];
    const X = [0, 45.7269480675114, 69.7269480675114];
    const nodes: NodeSpec[] = [];
    H.forEach((h, k) => nodes.push([`b${k}`, X[k]!, 0], [`t${k}`, X[k]!, h]));
    const els: ElemSpec[] = [['d0', 'b0', 't1', bar]];
    for (let k = 0; k < 2; k++) els.push([`bc${k}`, `b${k}`, `b${k + 1}`, bar], [`tc${k}`, `t${k}`, `t${k + 1}`, bar]);
    for (let k = 0; k < 3; k++) els.push([`v${k}`, `b${k}`, `t${k}`, bar]);
    const r = solve(model(nodes, els, [pin('b0'), { ...pin('b2'), ux: false }]), [
      { kind: 'nodal', node: 't1', fx: 100, fy: -100 },
    ]);
    expect(r.ok).toBe(false);
  });
});
