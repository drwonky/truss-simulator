import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  UnitParseError,
  formatForce,
  formatLinearLoad,
  formatPercent,
  formatPressure,
  formatQuantity,
  formatStress,
  parseForce,
  parseLinearLoad,
  parsePercent,
  parsePressure,
  parseQuantity,
  parseStress,
  tryParseForce,
  tryParseLinearLoad,
  tryParsePressure,
  tryParseStress,
  trimNumber,
  withThousands,
} from '@/units';

describe('force', () => {
  it.each([
    ['1200 lb', 1200],
    ['1200lbs', 1200],
    ['1200', 1200],
    ['1,200 lbf', 1200],
    ['1.2 kip', 1200],
    ['2 k', 2000],
    ['100 N', 100 / 4.4482216152605],
    ['5 kN', 5000 / 4.4482216152605],
    ['-3.5 kN', -3500 / 4.4482216152605],
    ['1/2 kip', 500],
  ])('parses %s', (text, lb) => {
    expect(parseForce(text)).toBeCloseTo(lb, 6);
  });

  it('rejects junk with a helpful message', () => {
    expect(() => parseForce('12 parsecs')).toThrow(/Unknown force unit "parsecs"/);
    expect(() => parseForce('')).toThrow(/Empty force/);
    expect(() => parseForce('lb')).toThrow(/Expected a number/);
    expect(tryParseForce('x').ok).toBe(false);
    expect(tryParseForce('5 lb')).toEqual({ ok: true, value: 5 });
  });

  it('formats imperial and metric', () => {
    expect(formatForce(1200)).toBe('1,200 lb');
    expect(formatForce(12500)).toBe('12.5 kip');
    expect(formatForce(0)).toBe('0 lb');
    expect(formatForce(1000, 'metric')).toBe('4.45 kN');
    expect(formatForce(100, 'metric')).toBe('444.8 N');
  });

  it('round-trips', () => {
    fc.assert(
      fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), (lb) => {
        for (const system of ['imperial', 'metric'] as const) {
          const back = parseForce(formatForce(lb, system));
          expect(Math.abs(back - lb)).toBeLessThanOrEqual(Math.max(0.06 * 1, Math.abs(lb) * 1e-3) + 12);
        }
      }),
    );
  });
});

describe('pressure', () => {
  it.each([
    ['30 psf', 30],
    ['30psf', 30],
    ['30', 30],
    ['0.25 psi', 36],
    ['1.44 kPa', 1.44 * 20.88543423315013],
    ['500 Pa', 0.5 * 20.88543423315013],
    ['1 lb/ft2', 1],
    ['1 lb/ft²', 1],
    ['1 kN/m^2', 20.88543423315013],
  ])('parses %s', (text, psf) => {
    expect(parsePressure(text)).toBeCloseTo(psf, 9);
  });

  it('formats and round-trips', () => {
    expect(formatPressure(30)).toBe('30 psf');
    expect(formatPressure(30, 'metric')).toBe('1.44 kPa');
    expect(parsePressure(formatPressure(37.5))).toBe(37.5);
    expect(Math.abs(parsePressure(formatPressure(30, 'metric')) - 30)).toBeLessThan(0.1);
    expect(tryParsePressure('?').ok).toBe(false);
    expect(tryParsePressure('3').ok).toBe(true);
  });
});

describe('line load', () => {
  it.each([
    ['120 plf', 120],
    ['120', 120],
    ['10 lb/in', 120],
    ['5 pli', 60],
    ['1.75 kN/m', 1.75 * 68.52176585679176],
    ['100 N/m', 100 * 0.06852176585679176],
  ])('parses %s', (text, plf) => {
    expect(parseLinearLoad(text)).toBeCloseTo(plf, 9);
  });
  it('formats', () => {
    expect(formatLinearLoad(120)).toBe('120 plf');
    expect(formatLinearLoad(68.52176585679176, 'metric')).toBe('1 kN/m');
    expect(tryParseLinearLoad('q').ok).toBe(false);
    expect(tryParseLinearLoad('1').ok).toBe(true);
  });
});

describe('stress', () => {
  it.each([
    ['1,350 psi', 1350],
    ['1350', 1350],
    ['1.35 ksi', 1350],
    ['9.3 MPa', 9.3 * 145.03773773020922],
    ['9300 kPa', 9.3 * 145.03773773020922],
    ['144 psf', 1],
    ['9.3 N/mm2', 9.3 * 145.03773773020922],
  ])('parses %s', (text, psi) => {
    expect(parseStress(text)).toBeCloseTo(psi, 6);
  });
  it('formats', () => {
    expect(formatStress(1400000)).toBe('1,400,000 psi');
    expect(formatStress(1450.3773773, 'metric')).toBe('10 MPa');
    expect(parseStress(formatStress(875.5))).toBe(875.5);
    expect(tryParseStress('x').ok).toBe(false);
    expect(tryParseStress('2 ksi').ok).toBe(true);
  });
});

describe('percent and quantity dispatch', () => {
  it('parses and formats percent', () => {
    expect(parsePercent('33.3%')).toBe(33.3);
    expect(parsePercent(' 50 % ')).toBe(50);
    expect(parsePercent('-5')).toBe(-5);
    expect(parsePercent('+5%')).toBe(5);
    expect(formatPercent(33.3333333)).toBe('33.33%');
    expect(() => parsePercent('')).toThrow(/Empty/);
    expect(() => parsePercent('x')).toThrow(/Expected a number/);
    expect(() => parsePercent('5% x')).toThrow(/Unexpected/);
  });

  it('dispatches by kind', () => {
    expect(parseQuantity('length', "1'")).toBe(12);
    expect(parseQuantity('pitch', '12/12')).toBeCloseTo(Math.PI / 4, 12);
    expect(parseQuantity('angle', '90')).toBeCloseTo(Math.PI / 2, 12);
    expect(parseQuantity('force', '1 kip')).toBe(1000);
    expect(parseQuantity('pressure', '1 psi')).toBe(144);
    expect(parseQuantity('linearLoad', '1 pli')).toBe(12);
    expect(parseQuantity('stress', '1 ksi')).toBe(1000);
    expect(parseQuantity('percent', '50%')).toBe(50);
    expect(parseQuantity('count', '4')).toBe(4);
    expect(parseQuantity('none', '4.5')).toBe(4.5);
    expect(() => parseQuantity('count', '')).toThrow(UnitParseError);
    expect(() => parseQuantity('count', 'abc')).toThrow(/Expected a number/);

    expect(formatQuantity('length', 336)).toBe("28'-0\"");
    expect(formatQuantity('length', 336, 'metric')).toBe('8.534 m');
    expect(formatQuantity('pitch', Math.atan(0.5))).toBe('6/12');
    expect(formatQuantity('angle', Math.PI / 2)).toBe('90°');
    expect(formatQuantity('force', 100)).toBe('100 lb');
    expect(formatQuantity('pressure', 30)).toBe('30 psf');
    expect(formatQuantity('linearLoad', 60)).toBe('60 plf');
    expect(formatQuantity('stress', 100)).toBe('100 psi');
    expect(formatQuantity('percent', 50)).toBe('50%');
    expect(formatQuantity('count', 4)).toBe('4');
    expect(formatQuantity('none', 4.5)).toBe('4.5');
  });
});

describe('number helpers', () => {
  it('trims and groups', () => {
    expect(trimNumber(1.5, 3)).toBe('1.5');
    expect(trimNumber(-0.0001, 2)).toBe('0');
    expect(trimNumber(10, 2)).toBe('10');
    expect(withThousands('1234567.5')).toBe('1,234,567.5');
    expect(withThousands('-1234')).toBe('-1,234');
    expect(withThousands('abc')).toBe('abc');
  });
});
