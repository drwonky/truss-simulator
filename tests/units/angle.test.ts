import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  UnitParseError,
  angleToRise,
  degToRad,
  formatAngle,
  formatPitch,
  parseAngle,
  parsePitch,
  radToDeg,
  riseToAngle,
  tryParseAngle,
  tryParsePitch,
} from '@/units';

describe('parsePitch', () => {
  it.each([
    ['6/12', Math.atan(0.5)],
    ['6:12', Math.atan(0.5)],
    ['6 in 12', Math.atan(0.5)],
    ['12/12', Math.PI / 4],
    ['5/10', Math.atan(0.5)],
    ['4.5/12', Math.atan(4.5 / 12)],
    ['26.57°', degToRad(26.57)],
    ['26.57deg', degToRad(26.57)],
    ['26.57 degrees', degToRad(26.57)],
    ['45 DEG', Math.PI / 4],
    ['0.4636 rad', 0.4636],
    ['0.5', Math.atan(0.5)],
    ['1', Math.PI / 4],
    ['50%', Math.atan(0.5)],
    ['-6/12', -Math.atan(0.5)],
    ['  6 / 12 ', Math.atan(0.5)],
  ])('parses %s', (text, rad) => {
    expect(parsePitch(text)).toBeCloseTo(rad, 12);
  });

  it.each([
    ['', /Empty/],
    ['x', /Expected a pitch/],
    ['6/', /Expected the run/],
    ['6/0', /cannot be zero/],
    ['6 furlongs', /Unknown pitch unit/],
    ['6/12 extra', /Unexpected/],
  ])('rejects %j', (text, message) => {
    expect(() => parsePitch(text)).toThrow(UnitParseError);
    expect(() => parsePitch(text)).toThrow(message);
  });

  it('try variants return results', () => {
    expect(tryParsePitch('6/12')).toEqual({ ok: true, value: Math.atan(0.5) });
    expect(tryParsePitch('?').ok).toBe(false);
    expect(tryParseAngle('?').ok).toBe(false);
    expect(tryParseAngle('90').ok).toBe(true);
  });
});

describe('parseAngle', () => {
  it('treats bare numbers as degrees', () => {
    expect(parseAngle('60')).toBeCloseTo(degToRad(60), 12);
    expect(parseAngle('-90')).toBeCloseTo(-Math.PI / 2, 12);
    expect(parseAngle('270.5')).toBeCloseTo(degToRad(270.5), 12);
    expect(parseAngle('.5')).toBeCloseTo(degToRad(0.5), 12);
  });
  it('accepts units and pitches', () => {
    expect(parseAngle('60°')).toBeCloseTo(degToRad(60), 12);
    expect(parseAngle('6/12')).toBeCloseTo(Math.atan(0.5), 12);
    expect(parseAngle('1 rad')).toBeCloseTo(1, 12);
  });
  it('rejects empty input', () => {
    expect(() => parseAngle(' ')).toThrow(/Empty angle/);
  });
});

describe('formatPitch / formatAngle', () => {
  it('formats rise per 12 by default', () => {
    expect(formatPitch(Math.atan(0.5))).toBe('6/12');
    expect(formatPitch(Math.atan(4.5 / 12))).toBe('4.5/12');
    expect(formatPitch(Math.atan(1 / 12))).toBe('1/12');
  });
  it('formats degrees for metric and when asked', () => {
    expect(formatPitch(degToRad(26.57), { system: 'metric' })).toBe('26.57°');
    expect(formatPitch(Math.PI / 4, { style: 'degrees' })).toBe('45°');
    expect(formatPitch(Math.atan(0.5), { style: 'ratio' })).toBe('0.5');
  });
  it('formats angles', () => {
    expect(formatAngle(degToRad(60))).toBe('60°');
    expect(formatAngle(degToRad(-90))).toBe('-90°');
    expect(formatAngle(degToRad(33.333333333), 2)).toBe('33.33°');
  });
  it('round-trips pitch in every style', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1.5, noNaN: true }), (rad) => {
        expect(Math.abs(parsePitch(formatPitch(rad)) - rad)).toBeLessThan(2e-3);
        expect(Math.abs(parsePitch(formatPitch(rad, { style: 'degrees' })) - rad)).toBeLessThan(2e-4);
        expect(Math.abs(parsePitch(formatPitch(rad, { style: 'ratio' })) - rad)).toBeLessThan(1e-3);
      }),
    );
  });
});

describe('helpers', () => {
  it('converts rise and angle', () => {
    expect(riseToAngle(6)).toBeCloseTo(Math.atan(0.5), 12);
    expect(angleToRise(Math.atan(0.5))).toBeCloseTo(6, 12);
    expect(radToDeg(Math.PI)).toBeCloseTo(180, 12);
  });
});
