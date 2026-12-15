import { describe, expect, it } from 'vitest';
import type { BaseReactionPoint, BaseReactions, FoundationConnector } from '@/building/contract';
import { DEFAULT_FOUNDATION_INPUT, designFoundation } from '@/building/foundation';
import type { FoundationInput, FoundationResult } from '@/building/foundation';
import { TUBE_DIAMETERS, circularColumn, circleArea, compressionDevLength, embedmentConstrained, embedmentNonconstrained, lateralMomentBelowGrade, plainPierCapacity } from '@/building/foundation/codes2';
import { geometry } from './fixture';

const woodGeometry = { ...geometry, wallMaterial: 'wood' as const };
const input = (patch: Partial<FoundationInput> = {}): FoundationInput => ({ ...DEFAULT_FOUNDATION_INPUT, type: 'sonotube', minimums: 'irc', soilBearing: 3000, ...patch });
const one = (loads: BaseReactionPoint['loads'], reversed?: BaseReactionPoint['loads']): BaseReactions => ({ points: [{ id: 'p1', x: 0, y: 0, kind: 'post', loads, ...(reversed ? { loadsReversed: reversed } : {}) }], lines: [] });
const base = (extra: Partial<FoundationConnector> = {}): FoundationConnector[] => [{ id: 'cn', at: 'p1', kind: 'post-base', label: 'post base', embedment: 7, footprint: { width: 6, length: 6 }, ratio: 0.5, ...extra }];
const design = (patch: Partial<FoundationInput>, loads: BaseReactionPoint['loads'], connectors = base(), rev?: BaseReactionPoint['loads'], sdc?: 'B' | 'C' | 'D'): FoundationResult =>
  designFoundation(input(patch), one(loads, rev), connectors, woodGeometry, sdc ? { sdc, SDS: sdc === 'D' ? 1.0 : 0.3 } : undefined);
const D4500 = { D: { fx: 0, fy: 0, fz: -4500 } };

describe('Sonotube pier under 4,500 lb on 3,000 psf soil (a straight pier bears on its own end area)', () => {
  it('a straight 8 in pier fails bearing: 4,500 lb on 50 in2 is about 13,000 psf', () => {
    const r = design({ tubeDiameter: 8, pierFooting: 'none' }, D4500);
    const f = r.footings[0]!;
    const q = f.checks.find((c) => c.id === 'end-bearing')!;
    expect(f.pier!.diameter).toBe(8);
    expect(q.ok).toBe(false);
    expect(q.demand).toBeGreaterThan((4500 / circleArea(8)) * 144);
    expect(q.demand).toBeLessThan(((4500 + 400) / circleArea(8)) * 144);
    expect(r.ok).toBe(false);
  });

  it('straight 10 and 12 in piers also fail; the area needed is 4,500 / 3,000 = 216 in2, a 17 in circle, so 18 in straight passes', () => {
    for (const d of [10, 12]) expect(design({ tubeDiameter: d, pierFooting: 'none' }, D4500).footings[0]!.checks.find((c) => c.id === 'end-bearing')!.ok, `${d} in`).toBe(false);
    const r = design({ tubeDiameter: 18, pierFooting: 'none' }, D4500);
    expect(r.footings[0]!.checks.find((c) => c.id === 'end-bearing')!.ok).toBe(true);
    expect(r.ok).toBe(true);
  });

  it('an 8 in form on a pad has enough bearing but is too small for a 6 in post base and its anchors', () => {
    const f = design({ tubeDiameter: 8, pierFooting: 'pad' }, D4500).footings[0]!;
    expect(f.checks.find((c) => c.id === 'bearing')!.ok).toBe(true);
    expect(f.checks.find((c) => c.id === 'anchor-edge')!.ok).toBe(false);
  });

  it('a 10 or 12 in form on a pad passes, with the pad from the pad solver (plain, 6 in)', () => {
    for (const d of [10, 12]) {
      const r = design({ tubeDiameter: d, pierFooting: 'pad' }, D4500);
      const f = r.footings[0]!;
      expect(f.ok, `${d} in form`).toBe(true);
      expect(f.pier!.footing).toBe('pad');
      expect(f.pier!.footingSize).toBeGreaterThanOrEqual(15);
      expect(f.pier!.footingSize).toBeLessThanOrEqual(20);
      expect(f.dims.thickness).toBe(6);
      expect(f.pier!.plain).toBe(true);
      expect(f.checks.find((c) => c.id === 'bearing')!.demand).toBeLessThanOrEqual(3000);
    }
  });

  it('a round (bell) footing under the form works the same way', () => {
    const f = design({ tubeDiameter: 10, pierFooting: 'bell' }, D4500).footings[0]!;
    expect(f.ok).toBe(true);
    expect(f.pier!.footing).toBe('bell');
    expect(f.kind).toBe('pier');
  });

  it('automatic: the cheapest that passes, with a stated reason for the form diameter and the footing', () => {
    const r = design({}, D4500);
    const f = r.footings[0]!;
    expect(r.ok).toBe(true);
    expect(TUBE_DIAMETERS).toContain(f.pier!.diameter);
    expect(f.sizeSetBy!.text.length).toBeGreaterThan(20);
    expect(f.sizeSetBy!.text).toMatch(/form/);
  });

  it('plain concrete only where the code allows: light gravity load gets no bars, tied together with no confinement ties', () => {
    const f = design({ tubeDiameter: 10, pierFooting: 'pad' }, D4500).footings[0]!;
    expect(f.pier!.plain).toBe(true);
    expect(f.pier!.bars.count).toBe(0);
    expect(f.reinforcement).toMatch(/plain/);
    // the plain pier rule: height not more than 3 times the least dimension, else bars
    const cap = plainPierCapacity(10, 3000, 30);
    expect(cap.phiPn).toBeGreaterThan(4500);
  });
});

describe('IBC 2024 1807.3.2 lateral embedment (hand calculation)', () => {
  it('nonconstrained: d = 0.5 A {1 + [1 + 4.36 h / A]^0.5}, A = 2.34 P / (S1 b), S1 at one third of the depth', () => {
    const P = 1000;
    const b = 1;
    const h = 4;
    const passive = 150; // psf per ft of depth
    const d = embedmentNonconstrained(P, b, h, passive);
    const A = (2.34 * P) / (((passive * d) / 3) * b);
    expect(0.5 * A * (1 + Math.sqrt(1 + (4.36 * h) / A))).toBeCloseTo(d, 6);
    // by hand: try d = 8.43 ft, S1 = 150 x 8.43 / 3 = 421 psf, A = 2,340 / 421 = 5.55, d = 0.5 x 5.55 x (1 + sqrt(1 + 4.36 x 4 / 5.55)) = 8.43 ft
    expect(d).toBeCloseTo(8.43, 1);
  });
  it('constrained at grade: d^2 = 4.25 P h / (S3 b), S3 = passive x d', () => {
    const d = embedmentConstrained(1000, 1, 4, 150);
    expect(d ** 2).toBeCloseTo((4.25 * 1000 * 4) / (150 * d * 1), 6);
    expect(d).toBeCloseTo(Math.cbrt((4.25 * 1000 * 4) / 150), 9);
  });
  it('more load, a taller post or a weaker soil need more depth; a wider pier needs less', () => {
    const d0 = embedmentNonconstrained(1000, 1, 4, 150);
    expect(embedmentNonconstrained(2000, 1, 4, 150)).toBeGreaterThan(d0);
    expect(embedmentNonconstrained(1000, 1, 8, 150)).toBeGreaterThan(d0);
    expect(embedmentNonconstrained(1000, 1, 4, 100)).toBeGreaterThan(d0);
    expect(embedmentNonconstrained(1000, 2, 4, 150)).toBeLessThan(d0);
    expect(embedmentNonconstrained(0, 1, 4, 150)).toBe(0);
    expect(embedmentNonconstrained(1000, 1, 4, 0)).toBe(Infinity);
  });
  it('the moment below grade is P (h + 2 z0 / 3) with z0 the depth of zero shear', () => {
    const P = 800;
    const m = lateralMomentBelowGrade(P, 12, 48, 150);
    const z0 = Math.sqrt((2 * P) / (150 * 1)) * 12;
    expect(m).toBeCloseTo(P * (48 + (2 * z0) / 3), 6);
  });
  it('the design applies it: a lateral load on a tall free post lengthens a straight pier', () => {
    const shallow = design({ tubeDiameter: 18, pierFooting: 'none' }, D4500).footings[0]!;
    const loaded = design({ tubeDiameter: 18, pierFooting: 'none' }, { ...D4500, W: { fx: 1500, fy: 0, fz: 0 } }, base(), undefined, 'C').footings[0]!;
    expect(loaded.dims.totalDepth).toBeGreaterThan(shallow.dims.totalDepth);
    expect(loaded.checks.some((c) => c.id === 'pier-lateral')).toBe(true);
    expect(loaded.pier!.lateralEmbedment).toBeGreaterThan(0);
  });
  it('skin friction is off unless entered, and then it helps uplift only below the frost depth', () => {
    const up = { D: { fx: 0, fy: 0, fz: -600 }, W: { fx: 0, fy: 0, fz: 4000 } };
    const without = design({ tubeDiameter: 12, pierFooting: 'none' }, up, base(), undefined, 'C').footings[0]!;
    const withFric = design({ tubeDiameter: 12, pierFooting: 'none', skinFriction: 300 }, up, base(), undefined, 'C').footings[0]!;
    expect(withFric.dims.totalDepth).toBeLessThanOrEqual(without.dims.totalDepth);
  });
});

describe('reinforcement practice for a pier in a cardboard form', () => {
  const heavyUplift = { D: { fx: 0, fy: 0, fz: -2000 }, W: { fx: 800, fy: 0, fz: 6000 } };
  const bars = (patch: Partial<FoundationInput>, sdc: 'B' | 'C' | 'D') => design({ pierFooting: 'pad', ...patch }, heavyUplift, base(), undefined, sdc).footings[0]!;

  it('a reinforced pier has at least 4 longitudinal bars (ACI 318-19 10.7.3.1) and at least 0.5% of the area, with 1.5 in cover in the form', () => {
    const f = bars({ tubeDiameter: 16 }, 'C');
    expect(f.pier!.plain).toBe(false);
    expect(f.pier!.bars.count).toBeGreaterThanOrEqual(4);
    expect(f.pier!.coverIn).toBe(1.5);
    const as = f.pier!.bars.count * { 3: 0.11, 4: 0.2, 5: 0.31, 6: 0.44 }[f.pier!.bars.size as 3 | 4 | 5 | 6]!;
    // 1% of half the area (10.6.1.1 with the reduced area of 10.3.1.2) is 0.5% of the area
    expect(as).toBeGreaterThanOrEqual(0.005 * circleArea(16) - 1e-9);
    expect(f.checks.find((c) => c.id === 'pier-min-bars')).toBeDefined();
    expect(f.checks.find((c) => c.id === 'pier-min-steel')!.ok).toBe(true);
  });

  it('ties: #3 up to 20 in forms (#4 above in SDC D), spacing at most 16 bar diameters, 48 tie diameters and the least dimension', () => {
    const f = bars({ tubeDiameter: 16 }, 'B');
    expect(f.pier!.ties.size).toBe(3);
    const db = f.pier!.bars.size / 8;
    expect(f.pier!.ties.spacingBelow).toBeLessThanOrEqual(Math.min(16 * db, 48 * (3 / 8), 16));
    const big = bars({ tubeDiameter: 24 }, 'D');
    expect(big.pier!.ties.size).toBe(4);
  });

  it('SDC D: confinement ties closer together over 3 times the least dimension at the top, IBC 1810.3.9.4.2', () => {
    const f = bars({ tubeDiameter: 16 }, 'D');
    expect(f.pier!.bars.count).toBeGreaterThanOrEqual(4);
    expect(f.pier!.ties.spacingTop).toBeLessThanOrEqual(Math.min(6, 8 * (f.pier!.bars.size / 8)));
    expect(f.pier!.ties.spacingTop).toBeLessThanOrEqual(f.pier!.ties.spacingBelow);
    expect(f.pier!.ties.zone).toBeLessThanOrEqual(3 * 16);
    expect(f.pier!.ties.zone).toBeGreaterThan(0);
    expect(f.pier!.ties.size).toBeGreaterThanOrEqual(3);
    expect(f.checks.find((c) => c.id === 'pier-tie-spacing')!.ok).toBe(true);
  });

  it('a pier on a footing has a dowel into the footing: hooks for the bars (a dowel length is reported)', () => {
    const f = bars({ tubeDiameter: 16 }, 'C');
    expect(f.pier!.footing).toBe('pad');
    expect(f.pier!.dowel).toBeGreaterThan(0);
    expect(compressionDevLength(f.pier!.bars.size, 3000)).toBeGreaterThanOrEqual(8);
  });

  it('the short column interaction: pure axial equals 0.80 phi P0, no moment above it; pure bending is positive, uplift reduces it', () => {
    const col = circularColumn(16, 3000, { size: 5, count: 6, radius: 5.5 });
    const ag = circleArea(16);
    const ast = 6 * 0.31;
    expect(col.phiPnMax).toBeCloseTo(0.8 * 0.65 * (0.85 * 3000 * (ag - ast) + 60000 * ast), 0);
    expect(col.phiMn(0)).toBeGreaterThan(0);
    expect(col.phiMn(col.phiPnMax + 1)).toBe(0);
    expect(col.phiMn(-col.phiTn - 1)).toBe(0);
    expect(col.phiMn(-0.5 * col.phiTn)).toBeLessThan(col.phiMn(0));
    expect(col.phiMn(0.5 * col.phiPnMax)).toBeGreaterThan(col.phiMn(0));
  });
});

describe('anchors drive the form diameter (connector edge distance, ca,min and rod circle)', () => {
  it('a connector that needs 9 in from its centre to the edge asks for an 18 in form or more; an 8 in form fails the anchor edge check', () => {
    const connectors = base({ edge: 9, caMin: 4, rodRadius: 3 });
    const auto = design({}, D4500, connectors).footings[0]!;
    expect(auto.pier!.diameter).toBeGreaterThanOrEqual(18);
    expect(auto.sizeSetBy!.text).toMatch(/anchor|edge/i);
    const small = design({ tubeDiameter: 12, pierFooting: 'pad' }, D4500, connectors).footings[0]!;
    expect(small.checks.find((c) => c.id === 'anchor-edge')!.ok).toBe(false);
  });
  it('the anchor rods on a circle of radius 6 with ca,min 6 need a 24 in form', () => {
    const f = design({}, D4500, base({ edge: 6, caMin: 6, rodRadius: 6 })).footings[0]!;
    expect(f.pier!.diameter).toBe(24);
  });
  it('a post base with no anchor data gets the post footprint diagonal in the smallest standard form', () => {
    const f = design({ pierFooting: 'pad' }, D4500).footings[0]!;
    // 6 x 6 in base: diagonal 8.5 in, so 10 in is the smallest standard form that holds it
    expect(f.pier!.diameter).toBe(10);
  });
});

describe('takeoff: concrete, forms in 12 ft stock lengths, bars', () => {
  it('tube pieces and lengths are listed by diameter and the totals add up', () => {
    const pts: BaseReactionPoint[] = [0, 96, 192, 288].map((x, i) => ({ id: `p${i}`, x, y: 0, kind: 'post', loads: D4500 }));
    const r = designFoundation(input({ tubeDiameter: 10, pierFooting: 'pad' }), { points: pts, lines: [] }, pts.map(() => base()[0]!).map((c, i) => ({ ...c, id: `c${i}`, at: `p${i}` })), woodGeometry);
    expect(r.totals.piers).toBe(4);
    expect(r.tubes).toHaveLength(1);
    const t = r.tubes[0]!;
    expect(t.diameter).toBe(10);
    expect(t.pieces).toBe(4);
    expect(t.totalLengthIn).toBeGreaterThan(0);
    expect(t.stockLengths).toBe(Math.ceil(t.totalLengthIn / 144));
    const sum = r.footings.reduce((a, f) => a + f.concreteCuYd, 0);
    expect(r.totals.concreteCuYd).toBeCloseTo(sum, 9);
  });
});
