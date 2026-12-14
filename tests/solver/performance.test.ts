/**
 * Benchmark-style guard: a 61-element truss (15-panel Pratt with continuous chords, pinned webs
 * and projected top-chord load; 32 nodes, 96 DOF) must solve in < 5 ms on average (best of five batches).
 */
import { describe, expect, it } from 'vitest';
import { solve } from '@/solver';
import type { AnalysisLoad } from '@/model/types';
import { bar, expectOk, model, pin, roller, type ElemSpec, type NodeSpec } from './helpers';

function pratt(n: number) {
  const nodes: NodeSpec[] = [];
  const els: ElemSpec[] = [];
  const W = 24;
  const H = 48;
  for (let k = 0; k <= n; k++) {
    nodes.push([`b${k}`, k * W, 0], [`t${k}`, k * W, H]);
  }
  for (let k = 0; k < n; k++) {
    els.push([`bc${k}`, `b${k}`, `b${k + 1}`], [`tc${k}`, `t${k}`, `t${k + 1}`]);
    els.push(k < n / 2 ? [`d${k}`, `t${k}`, `b${k + 1}`, bar] : [`d${k}`, `b${k}`, `t${k + 1}`, bar]);
  }
  for (let k = 0; k <= n; k++) els.push([`v${k}`, `b${k}`, `t${k}`, bar]);
  const m = model(nodes, els, [pin('b0'), roller(`b${n}`)]);
  const loads: AnalysisLoad[] = [];
  for (let k = 0; k < n; k++) {
    loads.push({ kind: 'distributed', element: `tc${k}`, direction: 'projected', wStart: 3, wEnd: 3 });
  }
  return { m, loads };
}

describe('performance', () => {
  it('solves a 60-element model in < 5 ms on average', () => {
    const { m, loads } = pratt(15);
    expect(m.elements.length).toBeGreaterThanOrEqual(60);
    for (let k = 0; k < 50; k++) expectOk(solve(m, loads)); // warm-up (JIT)
    // Best of 5 batches of 40: a real slowdown shows in every batch, a busy machine (coverage, parallel workers) only in some.
    const runs = 40;
    let best = Infinity;
    for (let b = 0; b < 5; b++) {
      const t0 = performance.now();
      for (let k = 0; k < runs; k++) solve(m, loads);
      best = Math.min(best, (performance.now() - t0) / runs);
    }
    // Coverage instrumentation (npm run test:coverage, what CI runs) with every worker busy slows the solve about 2x;
    // 15 ms there still catches a real regression, 5 ms is the target in a plain run.
    const limit = process.env.npm_lifecycle_event === 'test:coverage' ? 15 : 5;
    expect(best).toBeLessThan(limit);
  });
});
