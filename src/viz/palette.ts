/**
 * Color scales for the FEA visualisation modes. Every scale is quantized (cel bands) and ordered
 * light -> dark, so magnitude also reads in greyscale and under colour-vision deficiencies.
 */

/** Paper-like neutral used for ~zero force, failed combinations and the 'none' mode. */
export const NEUTRAL_COLOR = '#d9d4c7';

/**
 * Tension vs. compression: blue vs. orange (safe for the common red-green deficiencies). Within a
 * hue, strength = darker; between hues, the blues are darker than the oranges at every strength
 * (relative luminance ratio >= 1.3), so the two stay apart in greyscale as well.
 * Index 0 = weakest band.
 */
export const TENSION_BLUES: readonly string[] = ['#8fb4dc', '#3f7cc0', '#16407a'];
export const COMPRESSION_ORANGES: readonly string[] = ['#f7cf9b', '#e8903a', '#c4561a'];

/** Number of cel bands per hue in the tension/compression scale. */
export const TC_BANDS_PER_HUE = 3;

/** 5-band sequential scales (ColorBrewer Purples / Greens / Reds, lightest tone dropped). */
export const SEQ_PURPLES: readonly string[] = ['#dadaeb', '#bcbddc', '#9e9ac8', '#756bb1', '#54278f'];
export const SEQ_GREENS: readonly string[] = ['#c7e9c0', '#a1d99b', '#74c476', '#31a354', '#006d2c'];
export const SEQ_REDS: readonly string[] = ['#fcbba1', '#fc9272', '#fb6a4a', '#de2d26', '#a50f15'];

/** WCAG relative luminance of a '#rrggbb' colour, 0 (black) .. 1 (white). */
export function relativeLuminance(hex: string): number {
  const v = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!v) throw new Error(`Bad colour "${hex}"`);
  const n = parseInt(v[1]!, 16);
  const lin = (c: number): number => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
