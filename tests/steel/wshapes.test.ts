import { describe, expect, it } from 'vitest';
import { W_SHAPES, wShapeDerived } from '@/steel';

describe('W-shape table (typed from AISC Table 1-1, cross-checked against the geometry)', () => {
  it('has the sizes asked for', () => {
    expect(W_SHAPES.map((s) => s.id)).toEqual(['W6x9', 'W6x12', 'W8x10', 'W8x13', 'W8x18', 'W10x12', 'W10x19', 'W12x14', 'W12x19', 'W12x26']);
  });

  for (const s of W_SHAPES) {
    it(`${s.id}: weight = A x 490 pcf, Ix / Sx / Zx agree with the plate geometry within 5%`, () => {
      expect(Math.abs(s.A * (490 / 144) - s.weightPlf) / s.weightPlf).toBeLessThan(0.02);
      // plates: two flanges and a web (fillets ignored: the table values are a little larger)
      const hw = s.d - 2 * s.tf;
      const Ix = (s.tw * hw ** 3) / 12 + 2 * ((s.bf * s.tf ** 3) / 12 + s.bf * s.tf * ((s.d - s.tf) / 2) ** 2);
      const Zx = s.bf * s.tf * (s.d - s.tf) + (s.tw * hw * hw) / 4;
      expect(Math.abs(Ix - s.Ix) / s.Ix).toBeLessThan(0.05);
      expect(Math.abs(Zx - s.Zx) / s.Zx).toBeLessThan(0.05);
      expect(s.Sx).toBeCloseTo(s.Ix / (s.d / 2), 0);
      const Iy = (2 * s.tf * s.bf ** 3) / 12 + (hw * s.tw ** 3) / 12;
      expect(Math.abs(Iy - s.Iy) / s.Iy).toBeLessThan(0.06);
      expect(s.ry).toBeCloseTo(Math.sqrt(s.Iy / s.A), 1);
      expect(s.Zx).toBeGreaterThan(s.Sx);
    });
  }

  it('derived rts is close to the Manual value for W8x18 (1.43 in) and ho = d - tf', () => {
    const d = wShapeDerived(W_SHAPES.find((s) => s.id === 'W8x18')!);
    expect(d.ho).toBeCloseTo(7.81, 2);
    expect(d.rts).toBeGreaterThan(1.3);
    expect(d.rts).toBeLessThan(1.5);
  });
});
