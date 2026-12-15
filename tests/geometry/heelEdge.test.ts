import { describe, expect, it } from 'vitest';
import { GeometryError, buildEnvelope, type EnvelopeParams } from '@/geometry';
import { offsetPolyline } from '@/geometry/vec';
import { getTemplate } from '@/templates';
import { riseToAngle } from '@/units';

/**
 * The heel in the truss-industry (MiTek / TPI) convention, selected by giving the chord depths:
 *  - the span is out to out of the bearing walls at the bottom edge of the bottom chord (x = 0 is the
 *    outside face of the left wall, y = 0 the bottom edge of the bottom chord);
 *  - the heel height is the vertical distance at the outside face from the bottom of the bottom chord to the
 *    top of the top chord;
 *  - the chord working lines (centre lines) are the edges moved in by half the depths;
 *  - the heel working point is where the two centre lines meet; the reaction acts at the bearing centre,
 *    bearingWidth / 2 inside the outside face, on the bottom chord centre line.
 */
const P6 = riseToAngle(6);
const SQRT5 = Math.sqrt(5);
const base: EnvelopeParams = { span: 336, leftPitch: P6, topChordDepth: 3.5, bottomChordDepth: 3.5, bearingWidth: 3.5, heelHeight: 3.5 };

describe('offsetPolyline', () => {
  it('moves a straight line sideways by the distance (left of the direction of travel is up)', () => {
    const up = offsetPolyline([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2, 'left');
    expect(up).toEqual([{ x: 0, y: 2 }, { x: 10, y: 2 }]);
    const down = offsetPolyline([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2, 'right');
    expect(down[0]!.y).toBeCloseTo(-2, 12);
  });

  it('mitres a bend: the offset lines meet, each at the distance from its own segment', () => {
    // a 6/12 slope up to a break, then 3/12 (a convex top edge), offset to the right (down) by 1.75
    const poly = [{ x: 0, y: 0 }, { x: 100, y: 50 }, { x: 200, y: 75 }];
    const off = offsetPolyline(poly, 1.75, 'right');
    const v1 = 1.75 * Math.sqrt(1 + 0.25);
    const v2 = 1.75 * Math.sqrt(1 + 0.0625);
    // the end points are the perpendicular offsets; the bend is where the two offset lines meet
    expect(off[0]!.y - off[0]!.x * 0.5).toBeCloseTo(-v1, 9);
    expect(off[2]!.y - (75 + (off[2]!.x - 200) * 0.25)).toBeCloseTo(-v2, 9);
    // on both offset lines
    expect(off[1]!.y).toBeCloseTo(0.5 * off[1]!.x - v1, 9);
    expect(off[1]!.y).toBeCloseTo(50 + 0.25 * (off[1]!.x - 100) - v2, 9);
  });
});

describe('edge-convention gable envelope', () => {
  const env = buildEnvelope(base);

  it('the span is out to out of the walls at the bottom edge: the bearings are 1.75 in inside the outside faces', () => {
    expect(env.edge).toBe(true);
    expect(env.span).toBe(336);
    expect(env.points.bearingL).toMatchObject({ x: 1.75, y: 1.75 });
    expect(env.points.bearingR!.x).toBeCloseTo(336 - 1.75, 12);
    expect(env.points.bearingR!.y).toBeCloseTo(1.75, 12);
  });

  it('the heel working point is where the chord centre lines meet: 0.413 in inside the face, on the bottom centre line', () => {
    // Top centre line: the top edge (3.5 at the face, 6/12) moved down by 1.75 sqrt(1 + 1/4) = 1.75 sqrt(5) / 2.
    // It meets the bottom centre line y = 1.75 where 3.5 - 1.7500 * SQRT5 / 2 + x / 2 = 1.75.
    const xw = 1.75 * SQRT5 - 3.5;
    expect(env.points.heelL!.x).toBeCloseTo(xw, 9);
    expect(env.points.heelL!.y).toBeCloseTo(1.75, 9);
    expect(env.points.heelR!.x).toBeCloseTo(336 - xw, 9);
    // the heel is inside the bearing centre, so the reaction is 1.34 in from the heel joint
    expect(env.points.bearingL!.x - env.points.heelL!.x).toBeCloseTo(1.75 - xw, 9);
  });

  it('the top chord centre line is half the depth from the top edge, the bottom one half the depth from the bottom edge', () => {
    const heel = env.points.heelL!;
    const peak = env.points.peak!;
    // the top edge line through (0, 3.5) at 6/12; perpendicular distance of the working line points
    const dist = (p: { x: number; y: number }) => Math.abs(p.y - (3.5 + 0.5 * p.x)) / Math.sqrt(1.25);
    expect(dist(heel)).toBeCloseTo(1.75, 9);
    expect(dist(peak)).toBeCloseTo(1.75, 9);
    expect(peak.x).toBeCloseTo(168, 9);
    expect(peak.y).toBeCloseTo(3.5 + 84 - (1.75 * SQRT5) / 2, 9);
    // the bottom centre line is 1.75 above the bottom edge y = 0
    expect(env.chords.bottom!.every((p) => Math.abs(p.y - 1.75) < 1e-9)).toBe(true);
  });

  it('the heel height is at the outside face: the top edge is 3.5 above the bottom edge there', () => {
    expect(env.heelHeight).toBe(3.5);
    // the top edge (3.5 at the face, 6/12) reaches 3.5 + 84 over the half span; the working line is 1.75 sqrt(5) / 2 below it
    expect(env.peakY).toBeCloseTo(3.5 + 84 - (1.75 * SQRT5) / 2, 9);
  });

  it('a heel height under the bottom chord depth is raised to it (the truss cannot be shallower than its bottom chord)', () => {
    const e = buildEnvelope({ ...base, heelHeight: 1 });
    expect(e.heelHeight).toBe(3.5);
    expect(e.points.heelL).toEqual(env.points.heelL);
  });

  it('a raised heel moves the heel working point out past the wall face; the support stays at the bearing centre', () => {
    const e = buildEnvelope({ ...base, heelHeight: 12, leftOverhang: 24, rightOverhang: 24 });
    // 12 + x/2 - 1.7500 * SQRT5 / 2 = 1.75 at x = -(12 - 1.75 - 1.75 * SQRT5 / 2) * 2
    expect(e.points.heelL!.x).toBeCloseTo(-2 * (12 - 1.75 - (1.75 * SQRT5) / 2), 9);
    expect(e.points.heelL!.x).toBeLessThan(0);
    expect(e.points.bearingL!.x).toBeCloseTo(1.75, 12);
    expect(e.points.tailL!.x).toBeCloseTo(-24, 12);
  });

  it('an overhang shorter than the distance the heel lies outside the wall (plus a 1 in tail) is an error', () => {
    expect(() => buildEnvelope({ ...base, heelHeight: 12, leftOverhang: 10, rightOverhang: 10 })).toThrow(GeometryError);
    expect(() => buildEnvelope({ ...base, heelHeight: 12, leftOverhang: 10, rightOverhang: 10 })).toThrow(/must be longer than/);
  });

  it('a deeper top chord than the bottom one cannot put the heel inside the bearing: the heel height rises to meet it', () => {
    // 2x6 over 2x4: at the minimum heel height the heel working point would be inside the bearing centre
    const e = buildEnvelope({ ...base, topChordDepth: 5.5 });
    expect(e.heelHeight).toBeGreaterThan(3.5);
    expect(e.points.heelL!.x).toBeLessThanOrEqual(e.points.bearingL!.x + 1e-6);
    // merged with the bearing: no stub, the support is the heel
    expect(e.points.heelL!.x).toBeCloseTo(e.points.bearingL!.x, 6);
  });

  it('left and right overhangs are independent', () => {
    const e = buildEnvelope({ ...base, leftOverhang: 16, rightOverhang: 0 });
    expect(e.points.tailL!.x).toBeCloseTo(-16, 12);
    expect(e.points.tailR).toBeUndefined();
  });

  it('mono: the end post is centred over the high bearing (the bearing centre is the high heel)', () => {
    const e = buildEnvelope({ ...base, mono: 'highRight' });
    expect(e.points.heelR).toEqual(e.points.bearingR);
    expect(e.points.bearingR!.x).toBeCloseTo(336 - 1.75, 12);
    expect(e.points.peak!.x).toBeCloseTo(336 - 1.75, 12);
  });

  it('no bottom chord (A-frame): the heel sits on the rafter centre line at the bearing centre', () => {
    const e = buildEnvelope({ ...base, bottomChordDepth: 0, topChordDepth: 7.25, leftPitch: riseToAngle(12), span: 192, heelHeight: 0 });
    expect(e.points.heelL).toEqual(e.points.bearingL);
    expect(e.points.heelL!.x).toBeCloseTo(1.75, 12);
  });
});

describe('edge convention in the templates', () => {
  const x = (t: ReturnType<NonNullable<ReturnType<typeof getTemplate>>['build']>, id: string) => t.nodes.find((n) => n.id === id)!;

  it('every template that has a bottom chord supports the truss at the bearing centre, and the model is the same width as its span', () => {
    for (const id of ['fink', 'king-post', 'queen-post', 'fan', 'scissor', 'howe', 'pratt']) {
      const t = getTemplate(id);
      if (!t) continue;
      const m = t.build({ overhang: 0 });
      const span = (t.paramSchema.properties.span as { default: number }).default;
      const supports = m.supports.map((s) => x(m, s.node).x);
      expect(supports[0], id).toBeCloseTo(1.75, 1);
      expect(supports[1], id).toBeCloseTo(span - 1.75, 1);
    }
  });

  it('the template Bearing (wall plate) width is the support bearing width and sets the reaction location', () => {
    const t = getTemplate('fink')!.build({ overhang: 0, bearingWidth: 5.5 });
    expect(t.supports.every((s) => s.bearingWidth === 5.5)).toBe(true);
    expect(x(t, t.supports[0]!.node).x).toBeCloseTo(2.75, 6);
    expect(x(t, t.supports[1]!.node).x).toBeCloseTo(336 - 2.75, 6);
  });

  it('separate left and right overhangs: left 16, right none', () => {
    const t = getTemplate('scissor')!.build({ separateOverhangs: true, overhang: 16, overhangRight: 0 });
    expect(x(t, 'tailL').x).toBeCloseTo(-16, 9);
    expect(t.nodes.some((n) => n.id === 'tailR')).toBe(false);
    // backward compatible: without the switch the overhang applies to both sides
    const both = getTemplate('scissor')!.build({ overhang: 16, overhangRight: 0 });
    expect(x(both, 'tailR').x).toBeCloseTo(336 + 16, 9);
  });

  it('the A-frame heel is the support, on the rafter centre line 1.75 in inside the face', () => {
    const t = getTemplate('a-frame')!.build();
    expect(x(t, t.supports[0]!.node).x).toBeCloseTo(1.75, 9);
    expect(t.members.some((m) => m.heelStub)).toBe(false);
  });
});
