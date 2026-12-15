import { describe, expect, it } from 'vitest';
import type { BaseReactionLine, BaseReactionPoint, BaseReactions } from '@/building/contract';
import { DEFAULT_FOUNDATION_INPUT, designFoundation, normalizeFoundationInput, postLines, withSoilClass } from '@/building/foundation';
import type { FoundationInput, FoundationResult } from '@/building/foundation';
import { geometry, postConnectors, postReactions, studConnectors, studReactions } from './fixture';

const clayInput = (patch: Partial<FoundationInput> = {}): FoundationInput => ({ ...withSoilClass(DEFAULT_FOUNDATION_INPUT, 'clay'), type: 'strip-and-spread', minimums: 'aci', ...patch });
const input = (patch: Partial<FoundationInput> = {}): FoundationInput => ({ ...DEFAULT_FOUNDATION_INPUT, type: 'strip-and-spread', minimums: 'aci', ...patch });
const check = (r: FoundationResult, footing: number, id: string) => r.footings[footing]!.checks.find((c) => c.id === id)!;

function singleLine(plf: number, extra: Partial<BaseReactionLine> = {}): BaseReactions {
  return { points: [], lines: [{ id: 'w', x0: 0, y0: 0, x1: 0, y1: 480, loadsPlf: { D: { fx: 0, fy: 0, fz: -plf } }, ...extra }] };
}

function singlePost(loads: BaseReactionPoint['loads'], loadsReversed?: BaseReactionPoint['loadsReversed']): BaseReactions {
  return { points: [{ id: 'p1', x: 0, y: 0, kind: 'post', loads, loadsReversed }], lines: [] };
}

describe('strip footing', () => {
  it('width for 1,500 plf on 1,500 psf soil, footing, stem and soil weight included (hand calculation)', () => {
    const r = designFoundation(clayInput(), singleLine(1500), [], geometry);
    const f = r.footings[0]!;
    // Slab 8 in, bottom 12 in below grade, stem 8 in wide x 12 in (8 in reveal): per ft
    // b = 14 in: concrete (14 * 8 + 8 * 12) * 150 / 144 = 216.67 plf, soil (14 - 8) * 4 * 110 / 144 = 18.33 plf
    // P = 1500 + 216.67 + 18.33 = 1735 plf -> q = 1735 / (14 / 12) = 1487 psf <= 1500 (13 in gives 1591)
    expect(f.kind).toBe('strip');
    expect(f.dims.width).toBe(14);
    expect(f.dims.thickness).toBe(8);
    expect(f.plain).toBe(true);
    const b = check(r, 0, 'bearing');
    expect(b.demand).toBeCloseTo((1500 + (14 * 8 + 96) * (150 / 144) + 6 * 4 * (110 / 144)) * (12 / 14), 3);
    expect(b.demand).toBeCloseTo(1487.1, 0);
    expect(b.ok).toBe(true);
    expect(b.capacity).toBe(1500);
    expect(b.combo).toBe('D');
    expect(r.ok).toBe(true);
  });

  it('light walls get the IRC 12 in minimum width and 8 in thickness with 2 #4 continuous', () => {
    const r = designFoundation(input({ soilBearing: 3000 }), singleLine(1000), [], geometry);
    const f = r.footings[0]!;
    expect(f.dims.width).toBe(12);
    expect(f.dims.thickness).toBe(8);
    expect(f.bars[0]!.count).toBe(2);
    expect(f.bars[0]!.size).toBe(4);
    expect(f.reinforcement).toContain('2 #4 continuous');
    expect(f.dims.bottomBelowGrade).toBe(12);
  });

  it('weaker soil makes a wider footing and a heavy wall needs reinforcement across', () => {
    const light = designFoundation(clayInput(), singleLine(1500), [], geometry).footings[0]!;
    const weak = designFoundation(clayInput({ soilBearing: 1000 }), singleLine(1500), [], geometry).footings[0]!;
    expect(weak.dims.width).toBeGreaterThan(light.dims.width);
    const heavy = designFoundation(clayInput(), singleLine(9000), [], geometry);
    const h = heavy.footings[0]!;
    expect(h.plain).toBe(false);
    expect(h.bars.some((g) => g.role.startsWith('Transverse'))).toBe(true);
    expect(h.ok).toBe(true);
    expect(h.dims.thickness).toBeGreaterThanOrEqual(10);
  });

  it('the bottom goes below the frost depth and below the anchor embedment plus 3 in cover', () => {
    const deep = designFoundation(input({ frostDepth: 36 }), singleLine(1500), [], geometry).footings[0]!;
    expect(deep.dims.bottomBelowGrade).toBe(36);
    expect(deep.dims.stemHeight).toBe(36 - 8 + 8);
    const anchor = { id: 'a', at: 'w', kind: 'anchor-bolt' as const, label: 'long anchor', embedment: 30, footprint: { width: 6, length: 6 }, ratio: 0.4 };
    const e = designFoundation(input(), singleLine(1500), [anchor], geometry).footings[0]!;
    expect(e.dims.totalDepth).toBeGreaterThanOrEqual(33);
    expect(e.checks.find((c) => c.id === 'embed')!.ok).toBe(true);
    expect(e.embedment).toBe(30);
  });

  it('hold-down uplift: the strip carries it where it can, otherwise a pad is added at the point', () => {
    const base = studReactions();
    const strong = { ...base, points: base.points.map((p) => ({ ...p, loads: { ...p.loads, W: { fx: 0, fy: 0, fz: 800 }, E: { fx: 0, fy: 0, fz: 800 } }, loadsReversed: undefined })) };
    const rs = designFoundation(input(), strong, studConnectors(strong), geometry, { sdc: 'D', SDS: 0.8 });
    expect(rs.footings.filter((f) => f.kind === 'spread')).toHaveLength(0);
    expect(rs.footings[0]!.checks.some((c) => c.id.startsWith('uplift-'))).toBe(true);
    const r = designFoundation(input(), base, studConnectors(base), geometry, { sdc: 'D', SDS: 0.8 });
    const pads = r.footings.filter((f) => f.kind === 'spread');
    expect(pads.length).toBe(4);
    for (const p of pads) {
      const up = p.checks.find((c) => c.id === 'uplift')!;
      expect(up.demand).toBeGreaterThan(0);
      expect(up.ok).toBe(true);
    }
    expect(r.ok).toBe(true);
    // a pad's loads are the point's, so the strip does not count them twice
    expect(r.footings[0]!.carries).toEqual(['wall-L']);
    expect(pads[0]!.carries.length).toBe(1);
  });
});

describe('spread footings at posts (28 x 40 ft, posts at 8 ft)', () => {
  const pr = postReactions();
  const r = designFoundation(input(), pr, postConnectors(pr.points), geometry, { sdc: 'C', SDS: 0.4 });

  it('one pad per post at the post, every check passing', () => {
    expect(r.footings).toHaveLength(12);
    expect(r.ok).toBe(true);
    for (const f of r.footings) {
      expect(f.kind).toBe('spread');
      expect(f.checks.every((c) => c.ok)).toBe(true);
      const p = pr.points.find((q) => q.id === f.carries[0])!;
      expect(f.shape.x0).toBe(p.x);
      expect(f.shape.y0).toBe(p.y);
      expect(f.shape.width).toBe(f.shape.length);
    }
    expect(r.shapes).toHaveLength(12);
  });

  it('bearing: the pad is large enough for the post reaction plus the footing and soil weight', () => {
    const f = r.footings[0]!;
    const q = check(r, 0, 'bearing');
    expect(q.demand).toBeLessThanOrEqual(3000);
    // D + S governs: 2016 + 3360 = 5376 lb on at least 5376 / 3000 = 1.8 ft2 (the pad weight adds to it)
    expect(f.dims.width * f.dims.length).toBeGreaterThanOrEqual((5376 / 3000) * 144);
    expect(f.dims.bottomBelowGrade).toBeGreaterThanOrEqual(12);
    // ACI 318 plain concrete minimums (the settings of this group): 8 in
    expect(f.dims.thickness).toBeGreaterThanOrEqual(8);
  });

  it('punching shear is checked at d/2 around the pedestal and development length from the pedestal face', () => {
    const punch = check(r, 0, 'punching');
    // plain pad: Chapter 14 two-way shear; reinforced pad: 22.6.5.2
    expect(punch.section).toMatch(/22\.6\.5\.2|Ch\. 14/);
    expect(punch.capacity).toBeGreaterThan(0);
    expect(r.footings.every((f) => f.checks.find((c) => c.id === 'devlen')?.ok ?? true)).toBe(true);
    // a heavy post needs bars: development is checked, with a hook where a straight bar does not fit
    const heavy = designFoundation(input(), singlePost({ D: { fx: 0, fy: 0, fz: -20000 }, S: { fx: 0, fy: 0, fz: -30000 } }), [], geometry).footings[0]!;
    expect(heavy.plain).toBe(false);
    expect(heavy.checks.find((c) => c.id === 'punching')!.section).toContain('22.6.5.2');
    expect(heavy.checks.find((c) => c.id === 'devlen')!.ok).toBe(true);
    expect(heavy.checks.find((c) => c.id === 'min-steel')!.ok).toBe(true);
    expect(heavy.bars[0]!.count).toBeGreaterThanOrEqual(4);
  });

  it('global equilibrium: the sum of the footing reactions equals the applied loads', () => {
    expect(r.equilibrium.maxError).toBeLessThan(1e-6);
    const sumD = pr.points.reduce((a, p) => a + p.loads.D!.fz, 0);
    expect(r.equilibrium.applied.D!.fz).toBeCloseTo(sumD, 6);
    expect(r.equilibrium.carried.D!.fz).toBeCloseTo(sumD, 6);
    expect(r.equilibrium.carried.W!.fx).toBeCloseTo(12 * 450, 6);
  });

  it('every footing quantity is counted: concrete and bars add up', () => {
    expect(r.totals.footings).toBe(12);
    expect(r.totals.pads).toBe(12);
    expect(r.totals.concreteCuYd).toBeCloseTo(r.footings.reduce((a, f) => a + f.concreteCuYd, 0), 9);
    expect(r.totals.rebarLb).toBeGreaterThanOrEqual(0);
    for (const f of r.footings) expect(f.rebarLb).toBeCloseTo(f.bars.reduce((a, b) => a + b.weightLb, 0), 9);
    // volume of a pad is the slab plus the pedestal
    const f = r.footings[0]!;
    const d = f.dims;
    expect(f.concreteCuYd).toBeCloseTo((d.width * d.length * d.thickness + d.stemWidth ** 2 * d.stemHeight) / 46656, 9);
  });

  it('the concrete strength option changes the results', () => {
    const r3 = designFoundation(input({ fc: 3000 }), pr, postConnectors(pr.points), geometry, { sdc: 'C', SDS: 0.4 });
    const r4 = designFoundation(input({ fc: 4000 }), pr, postConnectors(pr.points), geometry, { sdc: 'C', SDS: 0.4 });
    const r5 = designFoundation(input({ fc: 5000 }), pr, postConnectors(pr.points), geometry, { sdc: 'C', SDS: 0.4 });
    const cap = (x: FoundationResult, id: string): number => x.footings[0]!.checks.find((c) => c.id === id)!.capacity;
    expect(r4.input.fc).toBe(4000);
    // shear and flexure capacities rise with fc (same footing size if the bearing governs)
    if (r3.footings[0]!.dims.thickness === r5.footings[0]!.dims.thickness) {
      expect(cap(r5, 'shear')).toBeGreaterThan(cap(r3, 'shear'));
      expect(cap(r4, 'shear')).toBeGreaterThan(cap(r3, 'shear'));
      expect(cap(r5, 'punching')).toBeCloseTo(cap(r3, 'punching') * Math.sqrt(5000 / 3000), 6);
    }
    // development length shortens with higher fc, so a smaller pad can do
    const dev = (x: FoundationResult): number | undefined => x.footings[0]!.checks.find((c) => c.id === 'devlen')?.demand;
    if (dev(r3) !== undefined && dev(r5) !== undefined) expect(dev(r5)!).toBeLessThanOrEqual(dev(r3)!);
    expect(r3.footings[0]!.dims.width).toBeGreaterThanOrEqual(r5.footings[0]!.dims.width);
    expect(r5.footings[0]!.dims.width).toBeLessThan(r3.footings[0]!.dims.width + 1);
    expect(JSON.stringify(r3.footings.map((f) => f.checks))).not.toBe(JSON.stringify(r5.footings.map((f) => f.checks)));
  });

  it('weaker or stronger soil changes the pad size', () => {
    const weak = designFoundation(input({ soilBearing: 1000 }), singlePost(pr.points[0]!.loads, pr.points[0]!.loadsReversed), [], geometry).footings[0]!;
    const strong = designFoundation(input({ soilBearing: 4000 }), singlePost(pr.points[0]!.loads, pr.points[0]!.loadsReversed), [], geometry).footings[0]!;
    expect(weak.dims.width).toBeGreaterThanOrEqual(strong.dims.width);
  });
});

describe('spread footing: uplift, sliding, moment', () => {
  const light = { D: { fx: 0, fy: 0, fz: -500 }, W: { fx: 0, fy: 0, fz: 2500 } };

  it('uplift: the footing and pedestal weight times 0.6 holds the net uplift of 0.6D + 0.6W', () => {
    const r = designFoundation(input(), singlePost(light), [], geometry);
    const f = r.footings[0]!;
    const up = f.checks.find((c) => c.id === 'uplift')!;
    // net up = 0.6 * 2500 - 0.6 * 500 = 1200 lb
    expect(up.demand).toBeCloseTo(1200, 6);
    expect(up.combo).toBe('0.6D + 0.6W');
    expect(up.capacity).toBeGreaterThanOrEqual(1200);
    const d = f.dims;
    const w = (d.width * d.length * d.thickness * 150) / 1728 + (d.stemWidth ** 2 * d.stemHeight * 150) / 1728;
    expect(up.capacity).toBeCloseTo(0.6 * w, 3);
    expect(f.ok).toBe(true);
  });

  it('the soil wedge (off by default) counts the soil over the footing and makes the pad smaller', () => {
    const off = designFoundation(input(), singlePost(light), [], geometry).footings[0]!;
    const on = designFoundation(input({ soilWedge: true }), singlePost(light), [], geometry).footings[0]!;
    expect(on.dims.width * on.dims.length * on.dims.thickness).toBeLessThanOrEqual(off.dims.width * off.dims.length * off.dims.thickness);
    expect(on.checks.find((c) => c.id === 'uplift')!.name).toContain('soil wedge');
  });

  it('sliding: friction on sand, cohesion limited to half the dead load on clay, passive on the face', () => {
    const loads = { D: { fx: 0, fy: 0, fz: -4000 }, W: { fx: 1500, fy: 0, fz: 0 } };
    const clay = designFoundation(input(), singlePost(loads), [], geometry).footings[0]!;
    const s = clay.checks.find((c) => c.id === 'sliding')!;
    expect(s.demand).toBeCloseTo(0.6 * 1500, 6);
    expect(s.ok).toBe(true);
    const none = designFoundation(input({ cohesion: 0, passivePsfPerFt: 0, friction: 0 }), singlePost(loads), [], geometry);
    expect(none.footings[0]!.checks.find((c) => c.id === 'sliding')!.ratio).toBeGreaterThan(1);
    expect(none.ok).toBe(false);
    const sand = designFoundation(withSoilClass(input(), 'sand'), singlePost(loads), [], geometry).footings[0]!;
    expect(sand.checks.find((c) => c.id === 'sliding')!.ok).toBe(true);
  });

  it('a fixed base moment makes a larger pad than a pinned base', () => {
    const loads = { D: { fx: 0, fy: 0, fz: -4000 }, S: { fx: 0, fy: 0, fz: -4000 }, W: { fx: 400, fy: 0, fz: 0 } };
    const pinned = designFoundation(clayInput(), singlePost(loads), [], geometry).footings[0]!;
    const fixed = designFoundation(clayInput(), singlePost(loads), [], geometry, { moments: { p1: { loads: { W: { mx: 0, my: 90000 } } } } }).footings[0]!;
    expect(fixed.dims.width).toBeGreaterThan(pinned.dims.width);
    expect(fixed.ok).toBe(true);
  });

  it('a hopeless load fails every size and says so', () => {
    const r = designFoundation(input(), singlePost({ D: { fx: 0, fy: 0, fz: -3_000_000 } }), [], geometry);
    expect(r.ok).toBe(false);
    expect(r.footings[0]!.ok).toBe(false);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(r.ratio).toBeGreaterThan(1);
  });
});

describe('continuous footing (the former grade beam)', () => {
  const pr = postReactions();

  it('continuous type: one footing under each post line, with flexure, shear, the continuous bars and the footing tie force in SDC D', () => {
    const r = designFoundation(input({ type: 'continuous' }), pr, postConnectors(pr.points), geometry, { sdc: 'D', SDS: 0.8 });
    expect(r.footings).toHaveLength(2);
    expect(r.totals.beams).toBe(2);
    const b = r.footings[0]!;
    expect(b.kind).toBe('grade-beam');
    expect(b.shape.kind).toBe('grade-beam');
    expect(b.shape.length).toBeCloseTo(480 + 24, 6);
    expect(b.carries).toHaveLength(6);
    const ids = b.checks.map((c) => c.id);
    for (const id of ['bearing', 'beam-flexure', 'beam-flexure-top', 'beam-shear', 'footing-tie', 'frost', 'embed', 'long-steel']) expect(ids).toContain(id);
    expect(b.checks.every((c) => c.ok)).toBe(true);
    expect(b.dims.bottomBelowGrade).toBeGreaterThanOrEqual(12);
    // light loads: shear is within phi Vc everywhere, so a footing has no stirrups (ACI 318-19 9.6.3.1)
    expect(b.bars.some((g) => g.role.includes('stirrups'))).toBe(false);
    expect(b.bars.every((g) => (g.why ?? '').length > 0)).toBe(true);
    expect(r.equilibrium.maxError).toBeLessThan(1e-6);
    // the footing is the footing tie of ASCE 7-22 12.13: no warning to tie the footings, a note instead
    expect(r.warnings.some((w) => w.includes('12.13'))).toBe(false);
    expect(r.notes.some((w) => w.includes('12.13') && w.includes('18.13.3'))).toBe(true);
  });

  it('SDC B has no seismic tie checks', () => {
    const r = designFoundation(input({ type: 'continuous' }), pr, postConnectors(pr.points), geometry, { sdc: 'B' });
    expect(r.footings[0]!.checks.some((c) => c.id.startsWith('seismic'))).toBe(false);
  });

  it('the concrete strength changes the beam results', () => {
    const a = designFoundation(input({ type: 'continuous', fc: 3000 }), pr, [], geometry).footings[0]!;
    const b = designFoundation(input({ type: 'continuous', fc: 5000 }), pr, [], geometry).footings[0]!;
    expect(a.checks.find((c) => c.id === 'beam-shear')!.capacity).not.toBe(b.checks.find((c) => c.id === 'beam-shear')!.capacity);
  });

  it('pads that would touch are replaced by a continuous footing', () => {
    const tight: BaseReactions = {
      lines: [],
      points: [0, 1, 2, 3].map((i) => ({
        id: `t${i}`,
        x: 0,
        y: i * 30,
        kind: 'post' as const,
        loads: { D: { fx: 0, fy: 0, fz: -6000 }, S: { fx: 0, fy: 0, fz: -8000 } },
      })),
    };
    const r = designFoundation(input(), tight, [], geometry);
    expect(r.totals.beams).toBe(1);
    expect(r.totals.pads).toBe(0);
    expect(r.warnings.some((w) => w.includes('continuous footing'))).toBe(true);
    expect(r.equilibrium.maxError).toBeLessThan(1e-6);
  });

  it('groups posts into lines by their x or y', () => {
    const lines = postLines(pr.points);
    expect(lines).toHaveLength(2);
    expect(lines.every((g) => g.length === 6)).toBe(true);
    expect(postLines([pr.points[0]!])).toHaveLength(0);
  });

  it('a single post line of two posts uses the single-span coefficient and still passes', () => {
    const two: BaseReactions = { lines: [], points: pr.points.slice(0, 2) };
    const r = designFoundation(input({ type: 'continuous' }), two, [], geometry);
    expect(r.footings[0]!.kind).toBe('grade-beam');
    expect(r.ok).toBe(true);
  });
});

describe('stud walls: lines and hold-downs (28 x 40 ft)', () => {
  const sr = studReactions();
  const r = designFoundation(input(), sr, studConnectors(sr), geometry, { sdc: 'D', SDS: 0.8 });

  it('a strip footing under each wall line, centred on the line', () => {
    const strips = r.footings.filter((f) => f.kind === 'strip');
    expect(strips).toHaveLength(2);
    expect(strips[0]!.shape).toMatchObject({ kind: 'strip', x0: 0, y0: 0, x1: 0, y1: 480, length: 480 });
    expect(strips[1]!.shape.x0).toBe(336);
    expect(r.ok).toBe(true);
  });

  it('equilibrium: wall line loads times length plus the hold-down point loads are all carried', () => {
    expect(r.equilibrium.maxError).toBeLessThan(1e-6);
    const walls = 2 * 480 / 12 * (14 * 15 + 9 * 10);
    const holds = 4 * 400;
    expect(-r.equilibrium.applied.D!.fz).toBeCloseTo(walls + holds, 6);
    expect(-r.equilibrium.carried.D!.fz).toBeCloseTo(walls + holds, 6);
  });

  it('the anchor embedment is taken from the hold-down connectors', () => {
    expect(r.footings[0]!.embedment).toBe(12);
    expect(r.footings[0]!.footprint.length).toBeGreaterThan(0);
  });
});

describe('input handling', () => {
  it('normalizes saved or partial input', () => {
    expect(normalizeFoundationInput(undefined)).toEqual(DEFAULT_FOUNDATION_INPUT);
    const n = normalizeFoundationInput({ fc: 4000, soilBearing: 99999, type: 'grade-beam' as never, frostDepth: -5, soilClass: 'weird' as never });
    expect(n.fc).toBe(4000);
    expect(n.soilBearing).toBe(20000);
    expect(n.frostDepth).toBe(0);
    expect(n.type).toBe('continuous');
    expect(n.soilClass).toBe('gravel');
    expect(normalizeFoundationInput({ fc: 3500 as never }).fc).toBe(3000);
  });

  it('the default soil is the IBC gravel row and the dropdown classes fill the numbers', () => {
    expect(DEFAULT_FOUNDATION_INPUT).toMatchObject({ fc: 3000, rebarGrade: 60, soilBearing: 3000, frostDepth: 12, soilUnitWeight: 110, soilClass: 'gravel', friction: 0.35, cohesion: 0, passivePsfPerFt: 200 });
    const clay = withSoilClass(DEFAULT_FOUNDATION_INPUT, 'clay');
    expect(clay).toMatchObject({ soilBearing: 1500, friction: 0, cohesion: 130, passivePsfPerFt: 100 });
    const gravel = withSoilClass(clay, 'gravel');
    expect(gravel).toMatchObject({ soilBearing: 3000, friction: 0.35, cohesion: 0, passivePsfPerFt: 200 });
    const custom = withSoilClass({ ...gravel, soilBearing: 2500 }, 'custom');
    expect(custom.soilBearing).toBe(2500);
    expect(custom.soilClass).toBe('custom');
  });

  it('warns about a bearing value above the presumptive value or below 1,500 psf', () => {
    const above = designFoundation(clayInput({ soilBearing: 2500 }), singleLine(1500), [], geometry);
    expect(above.warnings.some((w) => w.includes('geotechnical'))).toBe(true);
    const below = designFoundation(input({ soilBearing: 1000, soilClass: 'custom' }), singleLine(1500), [], geometry);
    expect(below.warnings.some((w) => w.includes('R401.4.1'))).toBe(true);
  });

  it('a brace or wall-end point away from any wall line gets a pad', () => {
    const r = designFoundation(
      input(),
      { lines: [], points: [{ id: 'b1', x: 100, y: 100, kind: 'brace', loads: { D: { fx: 0, fy: 0, fz: -3000 } } }] },
      [],
      geometry,
    );
    expect(r.footings[0]!.kind).toBe('spread');
    expect(r.footings[0]!.id).toBe('pad-b1');
  });
});
