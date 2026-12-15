import { describe, expect, it } from 'vitest';
import { hssSection } from '@/steel';
import { minimumEdgeAndSpacing } from '@/building/connectors/aci';
import {
  anchorHole,
  designHssWeld,
  designSteelBase,
  edgeIncrementJ35,
  edgeJ34,
  minimumPlate,
  nutAcrossCorners,
  plateCompressionHss,
  plateSizeFits,
  rodToEdge,
  rodToTube,
  socketDiameter,
  type BaseCase,
} from '@/building/connectors/steelBase';

const post = { H: 2, B: 2, tNom: 0.1875 };
const light: BaseCase[] = [
  { name: 'D + S', P: 2500, V: 0, M: 0, seismic: false },
  { name: '0.6D + W', P: -400, V: 300, M: 0, seismic: false },
];

describe('rod layout by hand: c = socket clearance + weld leg + 1/8 in, e = AISC 360-22 Table J3.4 + J3.5', () => {
  // 2x2x3/16 tube: design wall 0.93 x 0.1875 = 0.174 in; under 1/4 in the J2.2b maximum leg is the wall thickness, so the largest single-pass leg in 1/16 steps is 1/8 in.
  const t = hssSection(2, 2, 0.1875, 0.93).t;
  const cases: { da: number; af: number; e: number; c: number }[] = [
    // across flats of the heavy hex nut (ASME B18.2.2): 1/2 -> 7/8, 5/8 -> 1-1/16, 3/4 -> 1-1/4, 7/8 -> 1-7/16, 1 -> 1-5/8
    { da: 0.5, af: 0.875, e: 0.75 + 0.0625, c: 0 },
    { da: 0.625, af: 1.0625, e: 0.875 + 0.0625, c: 0 },
    { da: 0.75, af: 1.25, e: 1 + 0.0625, c: 0 },
    { da: 0.875, af: 1.4375, e: 1.125 + 0.0625, c: 0 },
    { da: 1, af: 1.625, e: 1.25 + 0.125, c: 0 },
  ];
  for (const k of cases) {
    it(`${k.da} in rod: nut across corners, socket, c and e`, () => {
      const ac = (k.af * 2) / Math.sqrt(3);
      expect(nutAcrossCorners(k.da)).toBeCloseTo(ac, 9);
      expect(socketDiameter(k.da)).toBeCloseTo(ac + 0.3, 9);
      expect(edgeJ34(k.da) + edgeIncrementJ35(k.da)).toBeCloseTo(k.e, 9);
      expect(rodToEdge(k.da)).toBeCloseTo(k.e, 9);
      const leg = 1 / 8;
      const handC = Math.ceil(((ac + 0.3) / 2 + leg + 0.125) * 16 - 1e-9) / 16;
      expect(rodToTube(k.da, t)).toBeCloseTo(handC, 9);
      expect(anchorHole(k.da)).toBeGreaterThan(k.da);
    });
  }

  it('5/8 in rod on a 2 x 2 post: c is about 1.0 in (1-1/16), e is 15/16 in, the plate is 6 x 6', () => {
    // socket OD = 1.0625 x 2 / sqrt(3) + 0.3 = 1.527; c = 1.527 / 2 + 1/8 + 1/8 = 1.0135 -> 1-1/16
    expect(rodToTube(0.625, t)).toBeCloseTo(1.0625, 9);
    expect(rodToEdge(0.625)).toBeCloseTo(0.9375, 9);
    const m = minimumPlate(post, 0.625, t);
    // 2 + 2 (1.0625 + 0.9375) = 6.0
    expect(m.N).toBe(6);
    expect(m.B).toBe(6);
  });

  it('plate sizes that fit: a 6 in plate holds the 5/8 in rods on a 2 in post, not the 3/4 in rods; a 4 x 4 post needs 8 or more', () => {
    expect(plateSizeFits({ ...post, gradeId: 'a500c' }, 0.625, 6)).toBe(true);
    expect(plateSizeFits({ ...post, gradeId: 'a500c' }, 0.75, 6)).toBe(false);
    expect(plateSizeFits({ H: 4, B: 4, tNom: 0.25, gradeId: 'a500c' }, 0.625, 6)).toBe(false);
    expect(plateSizeFits({ H: 4, B: 4, tNom: 0.25, gradeId: 'a500c' }, 0.625, 8)).toBe(false);
    expect(plateSizeFits({ H: 4, B: 4, tNom: 0.25, gradeId: 'a500c' }, 0.625, 10)).toBe(true);
  });
});

describe('automatic plate: a 2x2x3/16 post on 5/8 in rods', () => {
  it('is about 6 x 6 and no thicker than 1/2 in, and passes under gravity and under wind and seismic cases', () => {
    const d = designSteelBase({ post, fc: 3000, cases: light });
    expect(d.ok).toBe(true);
    expect(d.plate.N).toBe(6);
    expect(d.plate.B).toBe(6);
    expect(d.plate.t).toBeLessThanOrEqual(0.5);
    expect(d.rods.count).toBe(4);
    expect(d.rods.diameter).toBeCloseTo(0.625, 9);
    const big = designSteelBase({ post, fc: 3000, sdcCtoF: true, cases: [{ name: '1.2D + E', P: 6000, V: 1500, M: 6000, seismic: true }, { name: '0.9D + W', P: -1500, V: 1200, M: 3000, seismic: false }, ...light] });
    expect(big.ok).toBe(true);
    expect(big.plate.N).toBeLessThanOrEqual(8);
    expect(big.plate.t).toBeLessThanOrEqual(0.75);
  });

  it('thickness by DG1 for the 6 x 6 plate under the governing compression: tp = l sqrt(2 Pu / (0.9 Fy B N))', () => {
    const Pu = 12000;
    const d = designSteelBase({ post, fc: 3000, cases: [{ name: '1.4D', P: Pu, V: 0, M: 0, seismic: false }] });
    const sec = hssSection(2, 2, 0.1875, 0.93);
    // l = max(m, n); m = (N - 0.95 d) / 2, n = (B - 0.95 b) / 2 with d, b the outside dimensions of the tube
    const l = (6 - 0.95 * 2) / 2;
    const hand = l * Math.sqrt((2 * Pu) / (0.9 * 36000 * 6 * 6));
    expect(plateCompressionHss(Pu, 6, 6, 2, 2, 36000).tReq).toBeCloseTo(hand, 6);
    expect(d.plate.tRequired).toBeCloseTo(Math.max(hand, 0), 2);
    expect(d.plate.t).toBeGreaterThanOrEqual(d.plate.tRequired);
    expect(sec.t).toBeCloseTo(0.1744, 3);
  });

  it('a fixed 6 x 6 x 1/2 plate is used exactly and passes', () => {
    const d = designSteelBase({ post, fc: 3000, fixedPlate: 6, fixedThickness: 0.5, cases: light });
    expect(d.ok).toBe(true);
    expect([d.plate.N, d.plate.B, d.plate.t]).toEqual([6, 6, 0.5]);
    expect(d.label).toMatch(/PL 1\/2 x 6 x 6/);
    expect(d.fixed.map((f) => f.what).sort()).toEqual(['plate size', 'plate thickness']);
    expect(d.fixed.every((f) => f.ok)).toBe(true);
    expect(d.fixed[0]!.note).toMatch(/passes/);
  });

  it('a fixed plate too small for the rods fails with a note and is not enlarged', () => {
    const d = designSteelBase({ post, fc: 3000, fixedPlate: 6, fixedRod: 0.75, cases: light });
    expect(d.ok).toBe(false);
    expect(d.plate.N).toBe(6);
    expect(d.fixed.find((f) => f.what === 'plate size')!.ok).toBe(false);
    expect(d.fixed.find((f) => f.what === 'plate size')!.note).toMatch(/too small for four 3\/4 in rods/);
    // the concrete the foundation is asked for stays moderate: a wider footing does not help a plate that is too small
    expect(d.footing.edge).toBeLessThan(12);
  });

  it('a fixed thickness below the requirement fails with a note and is not thickened', () => {
    const d = designSteelBase({ post: { H: 4, B: 4, tNom: 0.25 }, fc: 3000, fixedThickness: 0.375, cases: [{ name: '1.4D', P: 200000, V: 0, M: 0, seismic: false }] });
    expect(d.plate.t).toBe(0.375);
    const f = d.fixed.find((x) => x.what === 'plate thickness')!;
    expect(f.ok).toBe(false);
    expect(f.note).toMatch(/fails/);
  });

  it('a fixed 3/4 in rod is used and the plate grows to hold it; 5/8 in is the automatic choice for the light post', () => {
    const d = designSteelBase({ post, fc: 3000, fixedRod: 0.75, cases: light });
    expect(d.rods.diameter).toBeCloseTo(0.75, 9);
    expect(d.plate.N).toBeGreaterThanOrEqual(6.5);
    expect(d.ok).toBe(true);
  });
});

describe('snug tight or torqued anchors (ACI 318-19 17.9.2 with 20.5.1.3)', () => {
  it('snug: ca,min is the specified cover; torqued: 6 da, and the footing edge follows', () => {
    const snug = minimumEdgeAndSpacing(0.625, 'snug');
    const torq = minimumEdgeAndSpacing(0.625, 'torqued');
    expect(snug.caMin).toBeCloseTo(1.5 + 0.625 / 2, 9);
    expect(torq.caMin).toBeCloseTo(6 * 0.625, 9);
    expect(torq.caMin).toBeGreaterThan(snug.caMin);
    // 3/4 in rods and larger: 2 in cover
    expect(minimumEdgeAndSpacing(0.75, 'snug').caMin).toBeCloseTo(2 + 0.375, 9);
    const a = designSteelBase({ post, fc: 3000, cases: light });
    const b = designSteelBase({ post, fc: 3000, install: 'torqued', cases: light });
    expect(a.footing.caMin).toBeCloseTo(snug.caMin, 9);
    expect(b.footing.caMin).toBeCloseTo(torq.caMin, 9);
    expect(b.footing.edge).toBeGreaterThan(a.footing.edge);
    expect(a.rods.install).toBe('snug');
    expect(b.rods.install).toBe('torqued');
  });
});

describe('fillet weld passes', () => {
  it('a small weld is single pass; above 5/16 in it is multi-pass, and more passes do not raise the capacity above the tube wall', () => {
    const small = designHssWeld(2, 2, 0.174, 0.375, 2000, 0, 0);
    expect(small.passes).toBe('single');
    expect(small.legText).toMatch(/single pass/);
    const t = hssSection(6, 6, 0.5, 0.93).t;
    const big = designHssWeld(6, 6, t, 0.75, 250000, 0, 0);
    expect(big.size).toBeGreaterThan(5 / 16);
    expect(big.passes).toBe('multi');
    expect(big.legText).toMatch(/multi-pass/);
    expect(big.ratio).toBeCloseTo(big.demandPerIn / Math.min(big.phiRnPerIn, big.baseMetalPerIn), 9);
    expect(big.baseMetalPerIn).toBeCloseTo(Math.min(0.9 * 50000, 0.75 * 0.6 * 62000) * t, 6);
  });
});
