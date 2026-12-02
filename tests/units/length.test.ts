import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { UnitParseError, formatLength, parseLength, tryParseLength } from '@/units';

describe('parseLength', () => {
  it.each([
    ["12'-6 1/2\"", 150.5],
    ["12' 6\"", 150],
    ["12'6\"", 150],
    ["12'-6\"", 150],
    ["12'", 144],
    ['12 ft 6 in', 150],
    ['12ft 6in', 150],
    ['12.5ft', 150],
    ['150.5"', 150.5],
    ['150.5 in', 150.5],
    ['150.5', 150.5],
    ['6 1/2"', 6.5],
    ['1/2"', 0.5],
    ['3/4 in', 0.75],
    ["8'-0\"", 96],
    ["0'-3 1/4\"", 3.25],
    ['3.2m', 3.2 / 0.0254],
    ['3.2 m', 3.2 / 0.0254],
    ['450mm', 450 / 25.4],
    ['450 MM', 450 / 25.4],
    ['45cm', 45 / 2.54],
    ["-12'-6\"", -150],
    ['-6"', -6],
    ['+6"', 6],
    ['  6"  ', 6],
    ['6″', 6],
    ['12′-6″', 150],
  ])('parses %s', (text, inches) => {
    expect(parseLength(text)).toBeCloseTo(inches, 9);
  });

  it('honours the default unit for bare numbers', () => {
    expect(parseLength('10', { defaultUnit: 'ft' })).toBe(120);
    expect(parseLength('10', { defaultUnit: 'mm' })).toBeCloseTo(10 / 25.4);
    expect(parseLength('10', { defaultUnit: 'm' })).toBeCloseTo(10 / 0.0254);
    expect(parseLength('10', { defaultUnit: 'cm' })).toBeCloseTo(10 / 2.54);
  });

  it('returns 0 (not -0) for "-0"', () => {
    expect(Object.is(parseLength('-0"'), 0)).toBe(true);
  });

  it.each([
    ['', /Empty/],
    ['abc', /Expected a number/],
    ['12 furlongs', /Unknown length unit "furlongs"/],
    ["12.5'-6\"", /Decimal feet/],
    ["12'-x\"", /Expected inches/],
    ["12'-6 q", /Expected inches mark/],
    ['1/0"', /Denominator/],
    ['6" extra', /Unexpected/],
    ['9'.repeat(400) + '"', /too large/],
  ])('rejects %j', (text, message) => {
    expect(() => parseLength(text)).toThrow(UnitParseError);
    expect(() => parseLength(text)).toThrow(message);
  });

  it('reports the position of the error', () => {
    try {
      parseLength("12'-x\"");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(UnitParseError);
      expect((e as UnitParseError).input).toBe("12'-x\"");
      expect((e as UnitParseError).position).toBe(4);
    }
  });

  it('tryParseLength returns a result', () => {
    expect(tryParseLength("6'")).toEqual({ ok: true, value: 72 });
    const bad = tryParseLength('zzz');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toMatch(/Expected a number/);
  });
});

describe('formatLength', () => {
  it.each([
    [150.5, "12'-6 1/2\""],
    [150, "12'-6\""],
    [144, "12'-0\""],
    [96, "8'-0\""],
    [6.5, '6 1/2"'],
    [0, '0"'],
    [0.0001, '0"'],
    [3.25, '3 1/4"'],
    [0.0625, '1/16"'],
    [-150.5, "-12'-6 1/2\""],
    [11.99, "1'-0\""],
    [335.9999, "28'-0\""],
  ])('formats %s in ft-in', (inches, text) => {
    expect(formatLength(inches)).toBe(text);
  });

  it('supports inch-only style and other denominators', () => {
    expect(formatLength(150.5, { style: 'in' })).toBe('150 1/2"');
    expect(formatLength(0, { style: 'in' })).toBe('0"');
    expect(formatLength(0.5, { style: 'in' })).toBe('1/2"');
    expect(formatLength(3.126, { denominator: 8 })).toBe('3 1/8"');
    expect(formatLength(3.3, { denominator: 4 })).toBe('3 1/4"');
  });

  it('supports decimal output', () => {
    expect(formatLength(150.5, { decimals: 3 })).toBe("12'-6.5\"");
    expect(formatLength(150.5, { decimals: 3, style: 'in' })).toBe('150.5"');
    expect(formatLength(6.25, { decimals: 2 })).toBe('6.25"');
    expect(formatLength(144, { decimals: 2 })).toBe("12'-0\"");
    expect(formatLength(-3.5, { decimals: 2 })).toBe('-3.5"');
    expect(formatLength(-0.0001, { decimals: 2, style: 'in' })).toBe('0"');
    expect(formatLength(-0.0001, { decimals: 2 })).toBe('0"');
  });

  it('formats metric', () => {
    expect(formatLength(450 / 25.4, { system: 'metric' })).toBe('450 mm');
    expect(formatLength(3.2 / 0.0254, { system: 'metric' })).toBe('3.2 m');
    expect(formatLength(336, { system: 'metric' })).toBe('8.534 m');
    expect(formatLength(10 / 2.54, { system: 'metric', metricUnit: 'cm' })).toBe('10 cm');
    expect(formatLength(2, { system: 'metric', metricUnit: 'm' })).toBe('0.051 m');
    expect(formatLength(2, { system: 'metric', metricUnit: 'mm' })).toBe('50.8 mm');
  });

  it('passes through non-finite numbers', () => {
    expect(formatLength(Infinity)).toBe('Infinity');
  });
});

describe('length round trips', () => {
  it('imperial: parse(format(x)) is within half a denominator', () => {
    fc.assert(
      fc.property(fc.double({ min: -2000, max: 2000, noNaN: true }), (x) => {
        expect(Math.abs(parseLength(formatLength(x)) - x)).toBeLessThanOrEqual(1 / 32 + 1e-9);
        expect(Math.abs(parseLength(formatLength(x, { style: 'in' })) - x)).toBeLessThanOrEqual(1 / 32 + 1e-9);
      }),
    );
  });

  it('imperial decimals: parse(format(x)) is within the rounding', () => {
    fc.assert(
      fc.property(fc.double({ min: -2000, max: 2000, noNaN: true }), (x) => {
        expect(Math.abs(parseLength(formatLength(x, { decimals: 4 })) - x)).toBeLessThanOrEqual(5e-5 + 1e-9);
      }),
    );
  });

  it('metric: parse(format(x)) is within the printed precision', () => {
    fc.assert(
      fc.property(fc.double({ min: -2000, max: 2000, noNaN: true }), (x) => {
        const mm = Math.abs(parseLength(formatLength(x, { system: 'metric' })) - x) * 25.4;
        expect(mm).toBeLessThanOrEqual(0.5 + 1e-9);
      }),
    );
  });

  it('exact fractions round-trip exactly', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 20000 }), (sixteenths) => {
        const x = sixteenths / 16;
        expect(parseLength(formatLength(x))).toBeCloseTo(x, 12);
      }),
    );
  });
});
