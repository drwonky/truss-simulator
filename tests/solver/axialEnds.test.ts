import { describe, expect, it } from 'vitest';
import { solve } from '@/solver';
import type { AnalysisModel } from '@/model/types';

describe('ElementResult axialI / axialJ', () => {
  it('reports the axial force at each end (column carrying its own distributed weight)', () => {
    const model: AnalysisModel = {
      nodes: [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 0, y: 100 },
      ],
      elements: [{ id: 'e', member: 'm', i: 'a', j: 'b', E: 1e6, A: 5, I: 5, releaseI: false, releaseJ: false }],
      supports: [{ node: 'a', ux: true, uy: true, rz: true }],
    };
    const r = solve(model, [{ kind: 'distributed', element: 'e', direction: 'global', wStart: 2, wEnd: 2 }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const e = r.elements[0]!;
    expect(e.axialI).toBeCloseTo(-200, 6); // base carries the full 200 lb, in compression
    expect(e.axialJ).toBeCloseTo(0, 6);
    expect(e.axial).toBeCloseTo(-100, 6);
  });

  it('equals the element axial for end-loaded bars (tension positive)', () => {
    const model: AnalysisModel = {
      nodes: [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 100, y: 0 },
      ],
      elements: [{ id: 'e', member: 'm', i: 'a', j: 'b', E: 1e6, A: 5, I: 5, releaseI: true, releaseJ: true }],
      supports: [{ node: 'a', ux: true, uy: true, rz: false }, { node: 'b', ux: false, uy: true, rz: false }],
    };
    const r = solve(model, [{ kind: 'nodal', node: 'b', fx: 300, fy: 0 }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const e = r.elements[0]!;
    expect(e.axialI).toBeCloseTo(300, 6);
    expect(e.axialJ).toBeCloseTo(300, 6);
  });
});
