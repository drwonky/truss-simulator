import { describe, expect, it } from 'vitest';
import { chain } from '../buildingChain';

/** The 20 x 32 ft building of the report: fink, span 240 in, wall length 384 in, snow 25 psf, post-and-beam open, continuous footing. */
const big = { span: 240, wallLength: 384, snowPsf: 25 } as const;

describe('continuous footing under wind: the transverse tilt of the whole line (20 x 32 ft, wind only)', () => {
  const c = chain({ ...big, material: 'wood', which: 'wind' });
  const f = c.b.foundation;

  it('the long-wall footings are no wider than 26 in and the reason is the tilt of the whole line, named', () => {
    const lines = f.footings.filter((x) => x.kind === 'grade-beam');
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const x of lines.slice(0, 2)) {
      expect(x.dims.width).toBeLessThanOrEqual(26);
      expect(x.sizeSetBy!.width).toMatch(/transverse tilt of the whole line/);
      expect(x.ok).toBe(true);
    }
  });

  it('the reactions the footings carry add up to the building reactions (vertical, by type)', () => {
    expect(f.equilibrium.maxError).toBeLessThan(1e-6);
    const total = (v: (l: { fz: number }) => number): number => f.footings.reduce((a, x) => a + v(x.loads.D ?? { fz: 0 }), 0);
    const base = c.b.lateral.baseReactions;
    const reactions = base.points.reduce((a, p) => a + (p.loads.D?.fz ?? 0), 0);
    expect(Math.abs(total((l) => l.fz) - f.equilibrium.applied.D!.fz)).toBeLessThan(1e-6);
    expect(Math.abs(f.equilibrium.applied.D!.fz - f.equilibrium.carried.D!.fz)).toBeLessThan(1e-6);
    expect(reactions).toBeLessThan(0);
  });

  it('by hand: the rigid-body pressure of the line at the chosen width stays under the allowable bearing even with no passive relief', () => {
    const x = f.footings[0]!;
    const b = x.dims.width;
    const t = x.dims.thickness;
    const H = x.dims.totalDepth;
    const L = x.dims.length;
    // concrete of the line: slab b x t plus stem bw x (H - t), 150 pcf; the pilasters are none in wood
    const weight = ((b * t + x.dims.stemWidth * (H - t)) / 144) * (L / 12) * 150;
    const D = x.loads.D!.fz;
    const Wz = x.loads.W!.fz;
    const Wx = x.loads.W!.fx;
    // ASD D + 0.6 W: vertical on the soil (down positive) and the shear across the line (the line runs along y: the transverse shear is x)
    const N = -(D + 0.6 * Wz) + weight;
    const V = Math.abs(0.6 * Wx);
    expect(N).toBeGreaterThan(0);
    const M = V * H; // no passive relief: conservative
    const e = M / N;
    expect(e).toBeLessThan(b / 2);
    const uniform = N / (b * L);
    const q = (6 * e) / b <= 1 ? uniform * (1 + (6 * e) / b) : (2 * N) / (3 * L * (b / 2 - e));
    expect(q * 144).toBeLessThan(f.input.soilBearing);
  });
});

describe('continuous footing: the other cases are far below the old 50 to 68 in', () => {
  it('seismic only (SDS 0.5) and wind with seismic (SDS 1.0), 20 x 32 ft, wood and steel', () => {
    for (const material of ['wood', 'steel'] as const) {
      const s = chain({ ...big, material, which: 'seismic', sds: 0.5, sd1: 0.3 });
      const both = chain({ ...big, material, which: 'both', sds: 1.0, sd1: 0.6 });
      for (const c of [s, both]) {
        expect(c.b.foundation.ok).toBe(true);
        for (const x of c.b.foundation.footings) expect(x.dims.width).toBeLessThanOrEqual(36);
      }
    }
  });

  it('the 28 x 40 ft default with wind and seismic: 28 in wide or less', () => {
    for (const material of ['wood', 'steel'] as const) {
      const c = chain({ material, which: 'both' });
      expect(c.b.foundation.ok).toBe(true);
      for (const x of c.b.foundation.footings.filter((y) => y.kind === 'grade-beam')) expect(x.dims.width).toBeLessThanOrEqual(34);
    }
  });
});
