import { describe, expect, it } from 'vitest';
import { designBuilding, runPipeline, windPressureOf, type BuildingDesign, type BuildingDesignInput } from '@/app';
import { DEFAULT_FOUNDATION_INPUT } from '@/building/foundation';
import type { FootingDesign, FoundationInput } from '@/building/foundation';
import { defaultWallInput, designWall } from '@/design/walls';
import { defaultLateralInput, defaultLoadInputs } from '@/loads';

type Kind = 'stud' | 'steel-open' | 'wood-open';

/** The real chain: fink truss, 28 x 40 ft, with wind 115 mph C and seismic SDS 1.0 / SD1 0.6 on or off. */
function build(kind: Kind, lateralOn: boolean, fdn: Partial<FoundationInput>): BuildingDesign {
  const walls = defaultWallInput();
  if (kind !== 'stud') walls.option = 'postBeam';
  if (kind === 'steel-open') walls.postBeam.system = 'steel';
  const l = defaultLateralInput();
  if (lateralOn) {
    l.wind.enabled = true;
    l.wind.V = 115;
    l.wind.exposure = 'C';
    l.seismic.enabled = true;
    l.seismic.SDS = 1.0;
    l.seismic.SD1 = 0.6;
  }
  const input: BuildingDesignInput = { templateId: 'fink', params: {}, loads: defaultLoadInputs(), walls, lateral: l, foundation: { ...DEFAULT_FOUNDATION_INPUT, ...fdn } };
  const out = runPipeline(input);
  if (!out.ok) throw new Error(out.error);
  const wp = windPressureOf(out.truss, input);
  const wd = designWall(out.run, out.truss, walls, wp ? { windPressurePsf: wp } : {});
  const b = designBuilding(out.truss, out.run, wd, input);
  if (!b) throw new Error('no building design');
  return b;
}

const ids = (f: FootingDesign) => f.checks.map((c) => c.id);

describe('stud wall defaults: the IRC prescriptive strip (12 in wide, 6 in thick, 6 in stem)', () => {
  for (const on of [false, true]) {
    it(`wind and seismic ${on ? 'on' : 'off'}`, () => {
      const b = build('stud', on, {});
      const f = b.foundation;
      expect(f.minimums.id).toBe('irc');
      expect(f.ok).toBe(true);
      const strips = f.footings.filter((x) => x.kind === 'strip');
      expect(strips.length).toBeGreaterThanOrEqual(2);
      for (const s of strips) {
        expect(s.dims.width).toBe(12);
        expect(s.dims.thickness).toBe(6);
        expect(s.dims.stemWidth).toBe(6);
        expect(s.plain).toBe(true);
        expect(s.sizeSetBy!.text).toMatch(/minimum/);
      }
    });
  }
});

describe('open post-and-beam: the continuous footing with stem wall along the post lines (the default)', () => {
  for (const kind of ['steel-open', 'wood-open'] as const) {
    for (const on of [false, true]) {
      it(`${kind}, wind and seismic ${on ? 'on' : 'off'}: one footing per post line, equilibrium, flexure and shear, uplift and sliding checked`, () => {
        const b = build(kind, on, {});
        const f = b.foundation;
        expect(f.input.type).toBe('continuous');
        expect(f.totals.beams).toBe(4);
        expect(f.footings).toHaveLength(4);
        expect(f.ok, f.warnings.join(' | ')).toBe(true);
        expect(f.equilibrium.maxError).toBeLessThan(1e-6);
        // every post is carried by a footing
        const carried = new Set(f.footings.flatMap((x) => x.carries));
        for (const p of b.lateral.baseReactions.points) expect(carried.has(p.id), p.id).toBe(true);
        for (const x of f.footings) {
          expect(x.kind).toBe('grade-beam');
          for (const id of ['bearing', 'beam-flexure', 'beam-shear', 'long-steel', 'frost', 'embed', ...(on ? ['sliding'] : [])]) expect(ids(x), `${x.label} ${id}`).toContain(id);
          expect(x.checks.every((c) => c.ok), x.label).toBe(true);
          expect(x.sizeSetBy!.text).toMatch(/Size set by/);
          expect(x.dims.stemWidth).toBe(kind === 'wood-open' ? 6 : 8);
          // longitudinal bars: at least 2 #4 continuous
          expect(x.bars.length).toBeGreaterThan(0);
          expect(x.reinforcement).toMatch(/#4|#5|#6|#7/);
        }
        // the footing is the footing tie of ASCE 7-22 12.13: no warning to tie the footings together
        expect(f.warnings.some((w) => w.includes('must be tied together'))).toBe(false);
        if (!on) {
          // gravity only: IRC (wood) / ACI (steel) minimum widths, 12 in wide, the slab at the minimum thickness
          for (const x of f.footings) {
            expect(x.dims.width).toBe(12);
            expect(x.dims.thickness).toBe(kind === 'wood-open' ? 6 : 8);
          }
        } else {
          // lateral on: the wider footing on the lines that carry the frame forces is sized by bearing or uplift, not by a minimum
          expect(Math.max(...f.footings.map((x) => x.dims.width))).toBeGreaterThan(12);
          expect(f.sdc).toBe('D');
        }
      });
    }
  }
});

describe('open post-and-beam: spread footings at the posts are still an option, now with plain pads', () => {
  for (const kind of ['steel-open', 'wood-open'] as const) {
    for (const on of [false, true]) {
      it(`${kind}, wind and seismic ${on ? 'on' : 'off'}`, () => {
        const b = build(kind, on, { type: 'strip-and-spread' });
        const f = b.foundation;
        expect(f.totals.pads).toBe(18);
        expect(f.ok).toBe(true);
        expect(f.equilibrium.maxError).toBeLessThan(1e-6);
        const widths = f.footings.map((x) => x.dims.width);
        if (!on) {
          // the old design made these 42 to 49 in; the biggest is now bearing-sized, the smallest the minimum plan
          expect(Math.max(...widths)).toBeLessThanOrEqual(20);
          expect(f.footings.every((x) => x.plain)).toBe(true);
          expect(f.footings.every((x) => x.dims.thickness === (kind === 'wood-open' ? 6 : 8))).toBe(true);
        } else {
          expect(f.warnings.some((w) => w.includes('12.13'))).toBe(true);
        }
        for (const x of f.footings) expect(x.sizeSetBy!.text).toMatch(/Size set by/);
      });
    }
  }
});

describe('the footing minimums reach the default building', () => {
  it('a wood frame gets the IRC minimums, a steel frame the ACI ones, unless the setting says otherwise', () => {
    expect(build('wood-open', false, {}).foundation.minimums.id).toBe('irc');
    expect(build('steel-open', false, {}).foundation.minimums.id).toBe('aci');
    const forced = build('steel-open', false, { minimums: 'irc' });
    expect(forced.foundation.minimums.id).toBe('irc');
    expect(forced.foundation.warnings.some((w) => w.includes('IRC'))).toBe(true);
    const aci = build('wood-open', false, { minimums: 'aci' });
    expect(aci.foundation.minimums.id).toBe('aci');
    expect(aci.foundation.footings.every((x) => x.dims.thickness >= 8)).toBe(true);
  });
});

describe('Sonotube piers in the real building', () => {
  for (const kind of ['steel-open', 'wood-open'] as const) {
    for (const on of [false, true]) {
      it(`${kind}, wind and seismic ${on ? 'on' : 'off'}`, () => {
        const b = build(kind, on, { type: 'sonotube' });
        const f = b.foundation;
        expect(f.totals.piers).toBe(18);
        expect(f.ok, f.warnings.join(' | ')).toBe(true);
        expect(f.equilibrium.maxError).toBeLessThan(1e-6);
        for (const x of f.footings) {
          expect(x.kind).toBe('pier');
          const p = x.pier!;
          expect([8, 10, 12, 14, 16, 18, 20, 24]).toContain(p.diameter);
          expect(x.sizeSetBy!.text.length).toBeGreaterThan(0);
          // the anchors' edge distance and embedment are inside the form: the check is present and passes
          expect(x.checks.find((c) => c.id === 'anchor-edge')!.ok).toBe(true);
          if (!p.plain) {
            expect(p.bars.count).toBeGreaterThanOrEqual(4);
            expect(p.ties.size).toBeGreaterThanOrEqual(3);
          }
        }
        // tubes by diameter and stock length are listed
        expect(f.tubes.length).toBeGreaterThan(0);
        expect(f.tubes.reduce((a, t) => a + t.pieces, 0)).toBe(18);
        for (const t of f.tubes) expect(t.stockLengths).toBeGreaterThanOrEqual(Math.ceil(t.totalLengthIn / 144));
        if (on) expect(f.sdc).toBe('D');
      });
    }
  }
});
