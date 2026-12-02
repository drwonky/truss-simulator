import { describe, expect, it } from 'vitest';
import { darken, fromOklab, hexToInt, lighten, lightness, mix, parseHex, toHex, toOklab } from '@/render/sketch/color';

describe('colour helpers', () => {
  it('parses and formats hex', () => {
    expect(parseHex('#ff8000')).toEqual([255, 128, 0]);
    expect(parseHex('#f80')).toEqual([255, 136, 0]);
    expect(parseHex('nonsense')).toEqual([0, 0, 0]);
    expect(toHex([255, 128.4, -5])).toBe('#ff8000');
    expect(hexToInt('#102030')).toBe(0x102030);
  });

  it('round-trips through OKLab', () => {
    for (const c of ['#000000', '#ffffff', '#6fa3d8', '#d9593f', '#e6d27a']) {
      const back = parseHex(fromOklab(toOklab(c)));
      const orig = parseHex(c);
      for (let i = 0; i < 3; i++) expect(Math.abs(back[i]! - orig[i]!)).toBeLessThanOrEqual(1);
    }
  });

  it('orders lightness: black < colour < white', () => {
    expect(lightness('#000000')).toBeCloseTo(0, 3);
    expect(lightness('#ffffff')).toBeCloseTo(1, 3);
    expect(lightness('#6fa3d8')).toBeGreaterThan(lightness('#000000'));
  });

  it('mix, darken and lighten move lightness the right way', () => {
    const c = '#6fa3d8';
    expect(lightness(darken(c, 0.3))).toBeLessThan(lightness(c));
    expect(lightness(lighten(c, 0.3))).toBeGreaterThan(lightness(c));
    expect(mix(c, '#000000', 0)).toBe(c);
    expect(mix(c, '#ffffff', 1)).toBe('#ffffff');
    expect(lightness(mix(c, '#2b2723', 0.5))).toBeLessThan(lightness(c));
  });
});
