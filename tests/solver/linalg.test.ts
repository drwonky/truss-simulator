import { describe, expect, it } from 'vitest';
import { condense, frameLocalStiffness, ldlFactor, ldlSolve, nullVector, rotateStiffness, toGlobal, toLocal } from '@/solver';

describe('LDLᵀ', () => {
  it('solves a symmetric positive definite system', () => {
    // A = [[4,1,2],[1,3,0],[2,0,5]], x = [1,−2,3] → b = A·x = [8,−5,17].
    const A = new Float64Array([4, 1, 2, 1, 3, 0, 2, 0, 5]);
    const f = ldlFactor(A, 3);
    expect(f.failed).toEqual([]);
    const x = ldlSolve(f, [8, -5, 17]);
    expect(Array.from(x).map((v) => +v.toFixed(12))).toEqual([1, -2, 3]);
  });

  it('flags singular pivots and returns the null vector', () => {
    // Two springs in series with no ground: K = k[[1,−1],[−1,1]] — rigid-body mode [1, 1].
    const A = new Float64Array([2, -2, -2, 2]);
    const f = ldlFactor(A, 2);
    expect(f.failed).toEqual([1]);
    const z = nullVector(f, 1);
    expect(z[0]! / z[1]!).toBeCloseTo(1, 12);
    // Zero diagonal → failed with zero scale.
    const g = ldlFactor(new Float64Array([1, 0, 0, 0]), 2);
    expect(g.failed).toEqual([1]);
    expect(nullVector(g, 1)[1]).toBe(1);
  });
});

describe('frame element', () => {
  it('condensing both rotations leaves an axial-only bar', () => {
    const k = frameLocalStiffness(1e6, 2, 3, 10);
    const c = condense(k, new Float64Array(6), [2, 5]);
    const ea = (1e6 * 2) / 10;
    for (let r = 0; r < 6; r++) {
      for (let q = 0; q < 6; q++) {
        const expected = (r === 0 || r === 3) && (q === 0 || q === 3) ? (r === q ? ea : -ea) : 0;
        expect(c.k[r * 6 + q]).toBeCloseTo(expected, 6);
      }
    }
  });

  it('one release gives the propped (3EI/L³) stiffness', () => {
    const E = 1e6;
    const I = 3;
    const L = 10;
    const c = condense(frameLocalStiffness(E, 2, I, L), new Float64Array(6), [5]);
    expect(c.k[1 * 6 + 1]).toBeCloseTo((3 * E * I) / L ** 3, 6);
    expect(c.k[2 * 6 + 2]).toBeCloseTo((3 * E * I) / L, 6);
  });

  it('rotation is orthogonal and consistent with toLocal/toGlobal', () => {
    const k = frameLocalStiffness(1e6, 2, 3, 10);
    const c = Math.cos(0.7);
    const s = Math.sin(0.7);
    const kg = rotateStiffness(k, c, s);
    const dg = [0.1, -0.2, 0.03, 0.4, 0.05, -0.06];
    // kg·dg = Tᵀ·k·T·dg
    const viaLocal = toGlobal(
      Array.from({ length: 6 }, (_, r) => {
        const dl = toLocal(dg, c, s);
        let sum = 0;
        for (let q = 0; q < 6; q++) sum += k[r * 6 + q]! * dl[q]!;
        return sum;
      }),
      c,
      s,
    );
    for (let r = 0; r < 6; r++) {
      let sum = 0;
      for (let q = 0; q < 6; q++) sum += kg[r * 6 + q]! * dg[q]!;
      expect(sum).toBeCloseTo(viaLocal[r]!, 6);
    }
    const back = toGlobal(toLocal(dg, c, s), c, s);
    for (let r = 0; r < 6; r++) expect(back[r]).toBeCloseTo(dg[r]!, 14);
  });
});
