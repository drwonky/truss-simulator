import { describe, expect, it } from 'vitest';
import { hssSection } from '@/steel';

const within = (v: number, ref: number, tol = 0.01): void => expect(Math.abs(v - ref) / ref).toBeLessThanOrEqual(tol);

describe('HSS section properties against the AISC Steel Construction Manual (Table 1-11)', () => {
  it('HSS4x4x1/4: A 3.37, I 7.80, S 3.90, r 1.52, J 12.8, 12.21 plf', () => {
    const s = hssSection(4, 4, 0.25);
    expect(s.t).toBeCloseTo(0.93 * 0.25, 9); // design wall 0.93 t (AISC lists 0.233)
    within(s.A, 3.37);
    within(s.Ix, 7.8);
    within(s.Sx, 3.9);
    within(s.rx, 1.52);
    within(s.J, 12.8, 0.02);
    within(s.weightPlf, 12.21);
    within(s.Zx, 4.69, 0.01);
  });

  it('HSS6x6x3/8: A 7.58, I 39.5, S 13.2', () => {
    const s = hssSection(6, 6, 0.375);
    within(s.A, 7.58);
    within(s.Ix, 39.5);
    within(s.Sx, 13.2, 0.01);
  });

  it('HSS2x2x1/8: A 0.840, I 0.486, r 0.760, 3.05 plf', () => {
    const s = hssSection(2, 2, 0.125);
    within(s.A, 0.84);
    within(s.Ix, 0.486);
    within(s.rx, 0.76);
    within(s.weightPlf, 3.05);
  });

  it('HSS4x2x1/4: A 2.43, Ix 4.5, Iy 1.5 (long side in plane gives the larger Ix)', () => {
    const s = hssSection(4, 2, 0.25);
    within(s.A, 2.44, 0.01);
    within(s.Ix, 4.5, 0.02);
    within(s.Iy, 1.48, 0.02);
    expect(s.Ix).toBeGreaterThan(s.Iy);
    // turned flat: the properties swap
    const f = hssSection(2, 4, 0.25);
    within(f.Iy, s.Ix, 1e-6);
    within(f.Ix, s.Iy, 1e-6);
  });

  it('A1085 uses the nominal wall, A500 the 0.93 design wall', () => {
    const a500 = hssSection(4, 4, 0.25, 0.93);
    const a1085 = hssSection(4, 4, 0.25, 1);
    expect(a1085.t).toBeCloseTo(0.25, 6);
    expect(a1085.A).toBeGreaterThan(a500.A);
    // weight is always from the nominal wall
    expect(a1085.weightPlf).toBeCloseTo(a500.weightPlf, 9);
  });

  it('properties grow with the wall and stay consistent', () => {
    let prev = 0;
    for (const t of [0.065, 0.083, 0.12, 0.1875, 0.25]) {
      const s = hssSection(3, 3, t);
      expect(s.A).toBeGreaterThan(prev);
      prev = s.A;
      expect(s.Sx).toBeCloseTo(s.Ix / (s.H / 2), 9);
      expect(s.rx).toBeCloseTo(Math.sqrt(s.Ix / s.A), 9);
      expect(s.Zx).toBeGreaterThan(s.Sx);
    }
  });
});
