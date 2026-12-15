import { describe, expect, it } from 'vitest';
import type { BaseReactionLine, BaseReactionPoint, BaseReactions } from '@/building/contract';
import { DEFAULT_FOUNDATION_INPUT, designFoundation, normalizeFoundationInput } from '@/building/foundation';
import type { FoundationInput, FoundationResult } from '@/building/foundation';
import { FOOTING_MINIMUMS, hookDevLength, plainEffectiveThickness } from '@/building/foundation/codes2';
import { geometry, postConnectors, postReactions } from './fixture';

const input = (patch: Partial<FoundationInput> = {}): FoundationInput => ({ ...DEFAULT_FOUNDATION_INPUT, type: 'strip-and-spread', soilBearing: 3000, ...patch });
const one = (loads: BaseReactionPoint['loads'], reversed?: BaseReactionPoint['loads']): BaseReactions => ({ points: [{ id: 'p1', x: 0, y: 0, kind: 'post', loads, ...(reversed ? { loadsReversed: reversed } : {}) }], lines: [] });
const wall = (plf: number): BaseReactions => ({ points: [], lines: [{ id: 'w', x0: 0, y0: 0, x1: 0, y1: 480, loadsPlf: { D: { fx: 0, fy: 0, fz: -plf } } } as BaseReactionLine] });
const check = (r: FoundationResult, id: string) => r.footings[0]!.checks.find((c) => c.id === id)!;
const woodGeometry = { ...geometry, wallMaterial: 'wood' as const };
const steelGeometry = { ...geometry, wallMaterial: 'steel' as const };

describe('plain concrete pad under a light post (the old 42 in pad was a detailing artifact)', () => {
  const r = designFoundation(input({ minimums: 'irc' }), one({ D: { fx: 0, fy: 0, fz: -4500 } }), postConnectors([{ id: 'p1', x: 0, y: 0, kind: 'post', loads: {} }]), woodGeometry);
  const f = r.footings[0]!;

  it('4,500 lb on 3,000 psf soil: about a 16 in plain pad, 6 in thick, no bars', () => {
    // 4,500 lb / 3,000 psf = 1.5 ft2 = 216 in2 (a 14.7 in square) before the pad and pedestal weight is added: 15 to 18 in
    expect(f.kind).toBe('spread');
    expect(f.dims.width).toBeGreaterThanOrEqual(15);
    expect(f.dims.width).toBeLessThanOrEqual(18);
    expect(f.dims.width).toBe(f.dims.length);
    expect(f.dims.thickness).toBe(6);
    expect(f.plain).toBe(true);
    expect(f.rebarLb).toBe(0);
    expect(f.reinforcement).toContain('plain');
    expect(r.ok).toBe(true);
  });

  it('bearing: the pressure includes the pad and pedestal weight, and a pad 2 in smaller would be over the allowable', () => {
    const q = check(r, 'bearing');
    const area = (f.dims.width * f.dims.length) / 144;
    const total = q.demand * area; // lb on the soil
    expect(total).toBeGreaterThan(4500);
    expect(total).toBeLessThan(4500 + 600);
    expect(q.demand).toBeLessThanOrEqual(3000);
    expect(total / (((f.dims.width - 2) * (f.dims.length - 2)) / 144)).toBeGreaterThan(3000);
  });

  it('flexure uses the plain concrete strength phi 0.60 x 5 lambda sqrt(fc) Sm on the thickness less 2 in (cast against soil)', () => {
    expect(plainEffectiveThickness(6)).toBe(4);
    const sm = (f.dims.width * 4 ** 2) / 6;
    expect(check(r, 'flexure').capacity).toBeCloseTo(0.6 * 5 * Math.sqrt(3000) * sm, 0);
    expect(check(r, 'shear').section).toMatch(/Ch\. 14|14\./);
  });

  it('says what set the size and the thickness, and states the pedestal rule', () => {
    expect(f.sizeSetBy!.width).toMatch(/set by|minimum|bearing/);
    expect(f.sizeSetBy!.text).toContain('Size set by');
    expect(f.sizeSetBy!.text).toMatch(/minimum thickness \(IRC 2024 R403\.1\.1, 6 in\)/);
    // pedestal rule: height not over 3 times the least dimension (demand is the height / 3, capacity the width)
    const ped = check(r, 'pedestal-ratio');
    expect(ped.ok).toBe(true);
    expect(ped.capacity).toBe(check(r, 'pedestal').capacity);
    expect(ped.section).toContain('Ch. 14');
  });

  it('with the ACI plain concrete setting the thickness is the old 8 in', () => {
    const a = designFoundation(input({ minimums: 'aci' }), one({ D: { fx: 0, fy: 0, fz: -4500 } }), [], woodGeometry);
    expect(a.footings[0]!.dims.thickness).toBe(8);
    expect(a.minimums.id).toBe('aci');
    expect(a.footings[0]!.sizeSetBy!.text).toContain('ACI 318-19 plain concrete minimum, 8 in');
  });
});

describe('a heavy post needs bars, with hooks or #3 bars so the pad is not made big for development length', () => {
  const heavy = designFoundation(input({ minimums: 'irc', soilBearing: 3000 }), one({ D: { fx: 0, fy: 0, fz: -20000 }, S: { fx: 0, fy: 0, fz: -30000 } }), [], woodGeometry);
  const f = heavy.footings[0]!;
  it('is reinforced, passes every check including development, and the governing check is named', () => {
    expect(f.plain).toBe(false);
    expect(f.ok).toBe(true);
    expect(f.rebarLb).toBeGreaterThan(0);
    expect(f.checks.find((c) => c.id === 'devlen')!.ok).toBe(true);
    expect(f.sizeSetBy!.text).toMatch(/soil bearing|punching|shear|flexure/);
    // bearing needs 50,000 / 3,000 = 16.7 ft2 = 4.1 ft: not the 6 ft the full straight development length would have forced
    expect(f.dims.width).toBeLessThan(72);
  });
  it('the hook development length is shorter than a straight bar (fy / (50 lambda sqrt(fc)) db, at least 8 db and 6 in)', () => {
    expect(hookDevLength(4, 3000)).toBeCloseTo((60000 / (50 * Math.sqrt(3000))) * 0.5, 6);
    expect(hookDevLength(3, 3000)).toBeGreaterThanOrEqual(6);
  });
});

describe('footing minimums setting', () => {
  it('IRC: a light stud wall gets a 12 in wide, 6 in thick strip with a 6 in stem (R403.1.1, R404.1)', () => {
    const r = designFoundation(input({ type: 'continuous', minimums: 'irc' }), wall(800), [], woodGeometry);
    const f = r.footings[0]!;
    expect(f.kind).toBe('strip');
    expect(f.dims.width).toBe(12);
    expect(f.dims.thickness).toBe(6);
    expect(f.dims.stemWidth).toBe(6);
    expect(f.plain).toBe(true);
    expect(f.reinforcement).toContain('2 #4');
    expect(f.sizeSetBy!.text).toMatch(/minimum width/);
    expect(f.sizeSetBy!.text).toMatch(/IRC 2024 R403\.1\.1/);
    expect(r.ok).toBe(true);
  });

  it('ACI 318 plain concrete: the old 8 in slab and 8 in stem', () => {
    const r = designFoundation(input({ type: 'continuous', minimums: 'aci' }), wall(800), [], woodGeometry);
    const f = r.footings[0]!;
    expect(f.dims.thickness).toBe(8);
    expect(f.dims.stemWidth).toBe(8);
    expect(f.dims.width).toBe(12);
    expect(FOOTING_MINIMUMS.aci.thickness).toBe(8);
    expect(FOOTING_MINIMUMS.irc.thickness).toBe(6);
  });

  it('automatic: IRC for wood framing, ACI for steel; the reason is given', () => {
    const w = designFoundation(input({ minimums: 'auto' }), wall(800), [], woodGeometry);
    const s = designFoundation(input({ minimums: 'auto' }), wall(800), [], steelGeometry);
    expect(w.minimums.id).toBe('irc');
    expect(w.minimums.reason).toMatch(/wood|light-frame/i);
    expect(s.minimums.id).toBe('aci');
    expect(s.minimums.reason).toMatch(/steel|engineered/i);
    expect(w.footings[0]!.dims.stemWidth).toBe(6);
    expect(s.footings[0]!.dims.stemWidth).toBe(8);
  });

  it('IRC chosen by hand for a steel frame, or in SDC E, comes with a warning that it is out of scope', () => {
    const steel = designFoundation(input({ minimums: 'irc' }), wall(800), [], steelGeometry);
    expect(steel.warnings.some((w) => /IRC/.test(w))).toBe(true);
    const e = designFoundation(input({ minimums: 'irc' }), wall(800), [], woodGeometry, { sdc: 'E', SDS: 1.2 });
    expect(e.warnings.some((w) => /IRC/.test(w))).toBe(true);
    const ok = designFoundation(input({ minimums: 'irc' }), wall(800), [], woodGeometry, { sdc: 'D', SDS: 0.8 });
    expect(ok.warnings.some((w) => /IRC/.test(w))).toBe(false);
  });

  it('the setting changes the pads under the fixture posts: 6 in against 8 in', () => {
    const pr = postReactions();
    const irc = designFoundation(input({ minimums: 'irc' }), pr, postConnectors(pr.points), woodGeometry);
    const aci = designFoundation(input({ minimums: 'aci' }), pr, postConnectors(pr.points), woodGeometry);
    expect(Math.min(...irc.footings.map((f) => f.dims.thickness))).toBeLessThan(Math.min(...aci.footings.map((f) => f.dims.thickness)) + 0.001);
    expect(aci.footings.every((f) => f.dims.thickness >= 8)).toBe(true);
    expect(irc.totals.concreteCuYd).toBeLessThanOrEqual(aci.totals.concreteCuYd);
  });
});

describe('saved designs', () => {
  it('an old grade-beam type becomes the continuous footing, new fields get defaults', () => {
    const n = normalizeFoundationInput({ type: 'grade-beam' as never, fc: 4000 });
    expect(n.type).toBe('continuous');
    expect(n.minimums).toBe('auto');
    expect(n.tubeDiameter).toBe(0);
    expect(n.pierFooting).toBe('auto');
    expect(n.skinFriction).toBe(0);
    expect(n.pierConstrained).toBe(false);
    expect(n.subgradeModulus).toBe(0);
    expect(n.fc).toBe(4000);
  });
  it('a saved spread type stays, junk new fields are replaced', () => {
    const n = normalizeFoundationInput({ type: 'strip-and-spread', minimums: 'aci', tubeDiameter: 13 as never, pierFooting: 'bogus' as never, skinFriction: -5 });
    expect(n.type).toBe('strip-and-spread');
    expect(n.minimums).toBe('aci');
    expect(n.tubeDiameter).toBe(0);
    expect(n.pierFooting).toBe('auto');
    expect(n.skinFriction).toBe(0);
  });
  it('the default type is the continuous footing and the default minimums are automatic', () => {
    expect(DEFAULT_FOUNDATION_INPUT.type).toBe('continuous');
    expect(DEFAULT_FOUNDATION_INPUT.minimums).toBe('auto');
  });
});
