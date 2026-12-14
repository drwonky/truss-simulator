/**
 * The roof covering drawn in the 3D view: pure data, no Three.js. Rendering only: it changes no load
 * (the roof dead load is set on the Loads tab).
 *
 * Profiles (inches), typical commercial figures:
 *  - Corrugated steel: sine wave, 2-2/3 in pitch, 1/2 in deep (the "2-2/3 x 1/2" corrugated panel sold
 *    by Gibraltar, Union Corrugating and Metal Sales; 26 in coverage from a 27-1/2 in sheet).
 *  - Ribbed steel (R-panel / PBR): trapezoidal major ribs 12 in on centre, 1-1/4 in tall, 36 in coverage
 *    (MBCI and Metal Sales data sheets), two shallow minor ribs in each flat.
 *  - Asphalt shingles: 3-tab strip 12 x 36 in, 5 in exposure (the 5-5/8 in of metric/architectural
 *    shingles is drawn the same way), 7/16 in OSB deck.
 */

export type RoofCoveringType = 'shingles' | 'corrugated' | 'ribbed';

export interface RoofCoveringInput {
  type: RoofCoveringType;
  /** Id of a colour of `roofColors(type)`. */
  color: string;
}

export interface RoofColor {
  id: string;
  label: string;
  /** sRGB hex. */
  hex: number;
}

export const ROOF_COVERING_TYPES: { id: RoofCoveringType; label: string }[] = [
  { id: 'shingles', label: 'Asphalt shingles' },
  { id: 'corrugated', label: 'Corrugated galvanized steel' },
  { id: 'ribbed', label: 'Ribbed steel panels (R-panel)' },
];

const SHINGLE_COLORS: RoofColor[] = [
  { id: 'charcoal', label: 'Charcoal', hex: 0x3a3c3f },
  { id: 'weathered-wood', label: 'Weathered wood', hex: 0x6e655a },
  { id: 'brown', label: 'Brown', hex: 0x5b4331 },
];

const STEEL_COLORS: RoofColor[] = [
  { id: 'galvalume', label: 'Galvalume', hex: 0xb7bcc0 },
  { id: 'galvanized', label: 'Galvanized', hex: 0xa2a8ac },
  { id: 'charcoal', label: 'Charcoal', hex: 0x3b3f44 },
  { id: 'barn-red', label: 'Barn red', hex: 0x8c2f27 },
  { id: 'forest-green', label: 'Forest green', hex: 0x2f5a3e },
  { id: 'white', label: 'White', hex: 0xeceeea },
  { id: 'brown', label: 'Brown', hex: 0x5f4634 },
];

export const DEFAULT_ROOF_COVERING: RoofCoveringInput = { type: 'ribbed', color: 'galvalume' };

export const isSteelCovering = (t: RoofCoveringType): boolean => t !== 'shingles';
export const roofColors = (t: RoofCoveringType): RoofColor[] => (t === 'shingles' ? SHINGLE_COLORS : STEEL_COLORS);

/** The colour a type shows when the one chosen does not exist for it (switching from shingles to steel and back). */
export function defaultColorOf(t: RoofCoveringType): string {
  return t === 'shingles' ? 'charcoal' : t === 'corrugated' ? 'galvanized' : 'galvalume';
}

export function roofColorHex(c: RoofCoveringInput): number {
  const list = roofColors(c.type);
  return (list.find((x) => x.id === c.color) ?? list.find((x) => x.id === defaultColorOf(c.type)) ?? list[0]!).hex;
}

/** A saved or untrusted value as a valid covering: the default for what is missing or unknown, with a notice for what was dropped. */
export function normalizeRoofCovering(raw: unknown, notices: string[] = []): RoofCoveringInput {
  if (raw === undefined || raw === null) return { ...DEFAULT_ROOF_COVERING };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    notices.push('The roof covering could not be read; the default is used.');
    return { ...DEFAULT_ROOF_COVERING };
  }
  const r = raw as Record<string, unknown>;
  const type = ROOF_COVERING_TYPES.find((t) => t.id === r.type)?.id;
  if (!type) {
    notices.push(`Ignored "roofCovering.type": ${JSON.stringify(r.type)} is not a roof covering; ${DEFAULT_ROOF_COVERING.type} is used.`);
    return { ...DEFAULT_ROOF_COVERING };
  }
  const color = roofColors(type).some((c) => c.id === r.color) ? (r.color as string) : defaultColorOf(type);
  if (r.color !== undefined && color !== r.color) notices.push(`Ignored "roofCovering.color": ${JSON.stringify(r.color)} is not a colour of that covering.`);
  return { type, color };
}

/** Hint under the selector: where the roof dead load is set, with typical values. */
export const ROOF_DEAD_LOAD_HINT =
  'Drawing only: set the roof dead load on the Loads tab. Typical: shingles 2 to 3 psf plus sheathing 1.5 to 2.5 psf; corrugated or ribbed steel 1 to 1.5 psf (ASCE 7-22 Table C3.1-1 for shingles, the manufacturer for steel).';

/* ------------------------------------------------------------------ */
/* Panel cross sections                                                */
/* ------------------------------------------------------------------ */

export const CORRUGATED = { pitch: 8 / 3, depth: 0.5 };
export const RIBBED = { pitch: 12, ribHeight: 1.25, ribBase: 2, ribTop: 0.75, minorHeight: 0.25, minorWidth: 0.6, coverage: 36 };
/** Shingle course exposure and strip size, in. */
export const SHINGLE = { exposure: 5, tabWidth: 12, strip: 36 };

/** One period of a panel's cross section across the slope: [across, height] points from 0 to the period (the last point repeats the first one). */
export function panelPeriod(shape: 'corrugated' | 'ribbed'): { pitch: number; points: [number, number][] } {
  if (shape === 'corrugated') {
    const n = 12;
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i++) pts.push([(CORRUGATED.pitch * i) / n, (CORRUGATED.depth / 2) * (1 - Math.cos((2 * Math.PI * i) / n))]);
    return { pitch: CORRUGATED.pitch, points: pts };
  }
  const { pitch, ribHeight: h, ribBase: b, ribTop: t, minorHeight: mh, minorWidth: mw } = RIBBED;
  // Major rib centred on the period start (half at each end), flat with two minor ribs between.
  const half = b / 2;
  const topHalf = t / 2;
  const flat0 = half;
  const flat1 = pitch - half;
  const flat = flat1 - flat0;
  const minor = (c: number): [number, number][] => [[c - mw / 2, 0], [c - mw / 4, mh], [c + mw / 4, mh], [c + mw / 2, 0]];
  const pts: [number, number][] = [
    [0, h],
    [topHalf, h],
    [half, 0],
    ...minor(flat0 + flat / 3),
    ...minor(flat0 + (2 * flat) / 3),
    [flat1, 0],
    [pitch - topHalf, h],
    [pitch, h],
  ];
  return { pitch, points: pts };
}

/** Bare (unpainted) steel shines like metal; the painted colours are semi-gloss. */
export const isBareMetal = (hex: number): boolean => STEEL_COLORS.slice(0, 2).some((c) => c.hex === hex);
