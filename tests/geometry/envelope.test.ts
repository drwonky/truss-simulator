import { describe, expect, it } from 'vitest';
import { GeometryError, buildEnvelope, chordLength, isInsideEnvelope, topChordNames, type EnvelopeParams } from '@/geometry';
import { riseToAngle } from '@/units';

const P6 = riseToAngle(6);
const P12 = riseToAngle(12);
const P3 = riseToAngle(3);

const near = (p: { x: number; y: number } | undefined, x: number, y: number, digits = 9) => {
  expect(p).toBeDefined();
  expect(p?.x).toBeCloseTo(x, digits);
  expect(p?.y).toBeCloseTo(y, digits);
};

describe('buildEnvelope: symmetric gable', () => {
  const env = buildEnvelope({ span: 336, leftPitch: P6 });

  it('has heels at the default heel height and the peak at mid-span', () => {
    near(env.points.heelL, 0, 3.5);
    near(env.points.heelR, 336, 3.5);
    near(env.points.peak, 168, 3.5 + 84);
    expect(env.peakX).toBeCloseTo(168, 9);
    expect(env.peakY).toBeCloseTo(87.5, 9);
    expect(env.rightPitch).toBeCloseTo(P6, 12);
    expect(env.heelHeight).toBe(3.5);
  });

  it('has no tails, breaks or bottom apex by default', () => {
    // bearingL/R are the bearing centres: the same points as the heels in this centre-line envelope.
    expect(Object.keys(env.points).sort()).toEqual(['bearingL', 'bearingR', 'heelL', 'heelR', 'peak']);
    expect(env.points.bearingL).toEqual(env.points.heelL);
    expect(env.points.bearingR).toEqual(env.points.heelR);
    expect(Object.keys(env.chords).sort()).toEqual(['bottom', 'topLeft', 'topRight']);
    expect(env.warnings).toEqual([]);
  });

  it('has chord polylines that start at their heel', () => {
    expect(env.chords.bottom).toEqual([env.points.heelL, env.points.heelR]);
    expect(env.chords.topLeft).toEqual([env.points.heelL, env.points.peak]);
    expect(env.chords.topRight).toEqual([env.points.heelR, env.points.peak]);
    expect(chordLength(env, 'topLeft')).toBeCloseTo(Math.hypot(168, 84), 9);
    expect(chordLength(env, 'bottom')).toBe(336);
    expect(() => chordLength(env, 'nope')).toThrow(GeometryError);
  });

  it('heel height 0 puts the heels on the bearing line; a raised heel lifts everything', () => {
    near(buildEnvelope({ span: 240, leftPitch: P6, heelHeight: 0 }).points.heelL, 0, 0);
    const raised = buildEnvelope({ span: 336, leftPitch: P6, heelHeight: 12 });
    near(raised.points.heelR, 336, 12);
    near(raised.points.peak, 168, 96);
  });

  it('closes an outline around the body', () => {
    expect(env.outline).toEqual([env.points.heelL, env.points.peak, env.points.heelR]);
    expect(isInsideEnvelope(env, { x: 168, y: 40 })).toBe(true);
    expect(isInsideEnvelope(env, { x: 168, y: 3.5 })).toBe(true); // on the bottom chord
    expect(isInsideEnvelope(env, { x: 168, y: 88 })).toBe(false); // above the peak
    expect(isInsideEnvelope(env, { x: 168, y: 0 })).toBe(false); // below the bottom chord
    expect(isInsideEnvelope(env, { x: 10, y: 80 })).toBe(false);
  });
});

describe('buildEnvelope: overhang', () => {
  it('extends the top chord along the first pitch, horizontally measured', () => {
    const env = buildEnvelope({ span: 336, leftPitch: P6, leftOverhang: 24, rightOverhang: 12 });
    near(env.points.tailL, -24, 3.5 - 12);
    near(env.points.tailR, 348, 3.5 - 6);
    expect(env.chords.tailLeft).toEqual([env.points.heelL, env.points.tailL]);
    expect(env.chords.tailRight).toEqual([env.points.heelR, env.points.tailR]);
    expect(topChordNames(env)).toEqual(['topLeft', 'topRight', 'tailLeft', 'tailRight']);
    expect(isInsideEnvelope(env, { x: -12, y: 3.5 - 6 })).toBe(true);
    expect(isInsideEnvelope(env, { x: -12, y: 3.5 })).toBe(false);
    // the overhang does not change the body
    near(env.points.peak, 168, 87.5);
  });

  it('uses the pitch of the first segment even when there is a break', () => {
    const env = buildEnvelope({
      span: 336,
      leftPitch: P12,
      rightPitch: P12,
      leftBreaks: [{ at: { fraction: 0.4 }, pitch: P6 }],
      rightBreaks: [{ at: { fraction: 0.4 }, pitch: P6 }],
      leftOverhang: 10,
      rightOverhang: 10,
    });
    near(env.points.tailL, -10, 3.5 - 10);
  });
});

describe('buildEnvelope: asymmetric', () => {
  it('different pitches meet where the heights agree', () => {
    const env = buildEnvelope({ span: 360, leftPitch: P6, rightPitch: P12, heelHeight: 0 });
    near(env.points.peak, 240, 120);
    expect(env.rightPitch).toBeCloseTo(Math.PI / 4, 12);
    expect(env.leftPitch).toBeCloseTo(P6, 12);
  });

  it('a given peak (fraction) derives the right pitch', () => {
    const env = buildEnvelope({ span: 336, leftPitch: P6, peak: { fraction: 0.25 } });
    near(env.points.peak, 84, 45.5);
    expect(Math.tan(env.rightPitch)).toBeCloseTo(1 / 6, 12);
    near(env.chords.topRight?.[0], 336, 3.5);
    near(env.chords.topRight?.[1], 84, 45.5);
  });

  it('a given peak (distance) behaves the same', () => {
    const a = buildEnvelope({ span: 336, leftPitch: P6, peak: { x: 84 } });
    const b = buildEnvelope({ span: 336, leftPitch: P6, peak: { fraction: 0.25 } });
    expect(a.points.peak).toEqual(b.points.peak);
  });

  it('a given peak with a right break solves the first right segment', () => {
    // left 6/12 to x=84 -> rise 42. right run 252 with break at 100 from the right bearing and
    // 3/12 after it: 0.25 * 152 = 38 -> first segment slope = (42 - 38) / 100 = 0.04.
    const env = buildEnvelope({
      span: 336,
      leftPitch: P6,
      peak: { x: 84 },
      rightBreaks: [{ at: { distance: 100 }, pitch: P3 }],
    });
    expect(Math.tan(env.rightPitch)).toBeCloseTo(0.04, 12);
    near(env.points.breakR1, 236, 3.5 + 4);
    near(env.points.peak, 84, 45.5);
  });

  it('rejects a fixed peak that right breaks cannot reach', () => {
    expect(() =>
      buildEnvelope({
        span: 336,
        leftPitch: P6,
        peak: { x: 84 },
        rightBreaks: [{ at: { distance: 100 }, pitch: P12 }],
      }),
    ).toThrow(/too steep/);
  });
});

describe('buildEnvelope: pitch breaks', () => {
  it('fraction of run on a symmetric dual-pitch roof', () => {
    const env = buildEnvelope({
      span: 336,
      leftPitch: P12,
      rightPitch: P12,
      leftBreaks: [{ at: { fraction: 0.4 }, pitch: P6 }],
      rightBreaks: [{ at: { fraction: 0.4 }, pitch: P6 }],
    });
    near(env.points.breakL1, 67.2, 3.5 + 67.2);
    near(env.points.breakR1, 336 - 67.2, 3.5 + 67.2);
    near(env.points.peak, 168, 3.5 + 67.2 + 0.5 * 100.8);
    expect(env.chords.topLeft?.length).toBe(3);
    expect(env.chords.topRight?.length).toBe(3);
  });

  it('distance from the bearing', () => {
    const env = buildEnvelope({
      span: 336,
      leftPitch: P12,
      leftBreaks: [{ at: { distance: 60 }, pitch: P6 }],
      rightPitch: P12,
      rightBreaks: [{ at: { distance: 60 }, pitch: P6 }],
    });
    near(env.points.breakL1, 60, 63.5);
    near(env.points.peak, 168, 3.5 + 60 + 54);
  });

  it('asymmetric breaks: the peak is found by solving', () => {
    // left: 12/12 for 60", then 6/12 -> rise(x) = 30 + x/2. right: 6/12 -> 168 - x/2. x = 138.
    const env = buildEnvelope({
      span: 336,
      leftPitch: P12,
      leftBreaks: [{ at: { distance: 60 }, pitch: P6 }],
      rightPitch: P6,
      heelHeight: 0,
    });
    near(env.points.peak, 138, 99, 6);
    near(env.points.breakL1, 60, 60);
    expect(env.peakX).toBeCloseTo(138, 6);
  });

  it('supports more than one break (mansard-like) and sorts them', () => {
    const env = buildEnvelope({
      span: 480,
      leftPitch: P12,
      leftBreaks: [
        { at: { distance: 120 }, pitch: P3 },
        { at: { distance: 60 }, pitch: P6 },
      ],
      rightPitch: P12,
      rightBreaks: [
        { at: { distance: 60 }, pitch: P6 },
        { at: { distance: 120 }, pitch: P3 },
      ],
      heelHeight: 0,
    });
    // rise on the left: 60*1 + 60*0.5 + (240-120)*0.25 = 60 + 30 + 30
    near(env.points.peak, 240, 120);
    near(env.points.breakL1, 60, 60);
    near(env.points.breakL2, 120, 90);
    near(env.points.breakR1, 420, 60);
    near(env.points.breakR2, 360, 90);
    expect(env.chords.topLeft).toHaveLength(4);
  });

  it('rejects bad breaks', () => {
    const base: EnvelopeParams = { span: 336, leftPitch: P6 };
    expect(() => buildEnvelope({ ...base, leftBreaks: [{ at: { distance: 200 }, pitch: P12 }] })).toThrow(/not inside/);
    expect(() => buildEnvelope({ ...base, leftBreaks: [{ at: { distance: 0 }, pitch: P12 }] })).toThrow(/beyond the bearing/);
    expect(() => buildEnvelope({ ...base, leftBreaks: [{ at: { fraction: 1.2 }, pitch: P12 }] })).toThrow(/between 0 and 1/);
    expect(() => buildEnvelope({ ...base, leftBreaks: [{ at: { distance: NaN }, pitch: P12 }] })).toThrow(/valid position/);
    expect(() =>
      buildEnvelope({
        ...base,
        leftBreaks: [
          { at: { distance: 50 }, pitch: P12 },
          { at: { distance: 50 }, pitch: P3 },
        ],
      }),
    ).toThrow(/same position/);
    expect(() => buildEnvelope({ ...base, leftBreaks: [{ at: { distance: 50 }, pitch: 0 }] })).toThrow(/just above 0/);
  });
});

describe('buildEnvelope: scissor / vaulted', () => {
  it('bottom chord rises to a central apex', () => {
    const env = buildEnvelope({ span: 336, leftPitch: P6, bottomPitch: P3 });
    near(env.points.bottomApex, 168, 3.5 + 42);
    expect(env.chords.bottom).toEqual([env.points.heelL, env.points.bottomApex, env.points.heelR]);
    near(env.points.peak, 168, 87.5);
    expect(env.outline).toEqual([
      env.points.heelL,
      env.points.peak,
      env.points.heelR,
      env.points.bottomApex,
    ]);
    expect(isInsideEnvelope(env, { x: 168, y: 60 })).toBe(true);
    expect(isInsideEnvelope(env, { x: 168, y: 40 })).toBe(false); // below the vault
  });

  it('rejects a bottom chord that hits the top chord', () => {
    expect(() => buildEnvelope({ span: 336, leftPitch: P6, bottomPitch: P6 })).toThrow(/bottom chord is only/);
    expect(() => buildEnvelope({ span: 336, leftPitch: P3, bottomPitch: riseToAngle(2.99) })).toThrow(GeometryError);
  });
});

describe('buildEnvelope: mono-pitch', () => {
  it('high end on the right: vertical end post', () => {
    const env = buildEnvelope({ span: 192, leftPitch: riseToAngle(4), mono: 'highRight', leftOverhang: 12 });
    near(env.points.heelL, 0, 3.5);
    near(env.points.heelR, 192, 3.5);
    near(env.points.peak, 192, 3.5 + 64);
    near(env.points.tailL, -12, 3.5 - 4);
    expect(env.chords.topRight).toBeUndefined();
    expect(env.chords.topLeft).toEqual([env.points.heelL, env.points.peak]);
    expect(env.chords.post).toEqual([env.points.heelR, env.points.peak]);
    expect(env.peakX).toBe(192);
    expect(env.outline).toEqual([env.points.heelL, env.points.peak, env.points.heelR]);
    expect(isInsideEnvelope(env, { x: 100, y: 20 })).toBe(true);
    expect(isInsideEnvelope(env, { x: 100, y: 100 })).toBe(false);
  });

  it('high end on the left mirrors it (overhang goes on the low, right end)', () => {
    const env = buildEnvelope({ span: 192, leftPitch: riseToAngle(4), mono: 'highLeft', rightOverhang: 12 });
    near(env.points.peak, 0, 3.5 + 64);
    near(env.points.heelL, 0, 3.5);
    near(env.points.heelR, 192, 3.5);
    near(env.points.tailR, 204, 3.5 - 4);
    expect(env.chords.topLeft).toBeUndefined();
    expect(env.chords.topRight).toEqual([env.points.heelR, env.points.peak]);
    expect(env.chords.post).toEqual([env.points.heelL, env.points.peak]);
    expect(env.chords.bottom).toEqual([env.points.heelL, env.points.heelR]);
    expect(env.peakX).toBe(0);
    expect(isInsideEnvelope(env, { x: 100, y: 20 })).toBe(true);
  });

  it('supports a sloped bottom chord, breaks, and warns about ignored parameters', () => {
    const env = buildEnvelope({
      span: 192,
      leftPitch: P12,
      leftBreaks: [{ at: { fraction: 0.5 }, pitch: P6 }],
      bottomPitch: P3,
      mono: 'highRight',
      rightOverhang: 10,
      rightPitch: P6,
    });
    near(env.points.heelR, 192, 3.5 + 48);
    near(env.points.breakL1, 96, 3.5 + 96);
    near(env.points.peak, 192, 3.5 + 96 + 48);
    expect(env.warnings).toHaveLength(2);
    expect(env.warnings[0]).toMatch(/Overhang at the high end/);
    expect(env.warnings[1]).toMatch(/ignored/);
  });

  it('highLeft with a break names the break on the right side', () => {
    const env = buildEnvelope({
      span: 192,
      leftPitch: P12,
      leftBreaks: [{ at: { fraction: 0.5 }, pitch: P6 }],
      mono: 'highLeft',
    });
    near(env.points.breakR1, 96, 3.5 + 96);
    expect(env.chords.topRight).toHaveLength(3);
  });

  it('rejects a sloped bottom chord that is not below the top at the high end', () => {
    expect(() => buildEnvelope({ span: 192, leftPitch: P3, bottomPitch: P6, mono: 'highRight' })).toThrow(/high end/);
  });
});

describe('buildEnvelope: validation', () => {
  it.each([
    [{ span: 0, leftPitch: P6 }, /span/],
    [{ span: -5, leftPitch: P6 }, /span/],
    [{ span: NaN, leftPitch: P6 }, /span/],
    [{ span: 100, leftPitch: 0 }, /leftPitch/],
    [{ span: 100, leftPitch: NaN }, /finite/],
    [{ span: 100, leftPitch: Math.PI / 2 }, /89 degrees/],
    [{ span: 100, leftPitch: P6, rightPitch: -1 }, /rightPitch/],
    [{ span: 100, leftPitch: P6, bottomPitch: -0.1 }, /bottomPitch/],
    [{ span: 100, leftPitch: P6, heelHeight: -1 }, /heelHeight/],
    [{ span: 100, leftPitch: P6, leftOverhang: -1 }, /overhangs/],
    [{ span: 100, leftPitch: P6, rightOverhang: NaN }, /overhangs/],
    [{ span: 100, leftPitch: P6, peak: { x: 0 } }, /peak must lie/],
    [{ span: 100, leftPitch: P6, peak: { fraction: 1 } }, /peak must lie/],
    [{ span: 100, leftPitch: P6, peak: { x: NaN } }, /peak must lie/],
  ] as [EnvelopeParams, RegExp][])('rejects %j', (params, message) => {
    expect(() => buildEnvelope(params)).toThrow(GeometryError);
    expect(() => buildEnvelope(params)).toThrow(message);
  });

  it('rejects pitches so different that the chords meet at the end of the span', () => {
    expect(() => buildEnvelope({ span: 336, leftPitch: 1e-12, rightPitch: 1.5 })).toThrow(/do not meet|just above/);
  });
});
