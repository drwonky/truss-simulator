import { Cursor, normalizeQuotes, trimNumber } from './number';
import { UnitParseError, tryParse, type ParseResult } from './errors';
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from './types';

const DEG = Math.PI / 180;

/** Pitch (roof slope) as rise per 12 units of run, e.g. 6 for "6/12". */
export function riseToAngle(riseIn12: number): number {
  return Math.atan(riseIn12 / 12);
}

/** Rise per 12 of run for an angle in radians. */
export function angleToRise(angle: number): number {
  return Math.tan(angle) * 12;
}

export const degToRad = (deg: number): number => deg * DEG;
export const radToDeg = (rad: number): number => rad / DEG;

function readSignedNumber(c: Cursor, what: string): number {
  c.skipWs();
  let sign = 1;
  if (c.peek() === '-') {
    sign = -1;
    c.pos++;
  } else if (c.peek() === '+') {
    c.pos++;
  }
  c.skipWs();
  const m = c.match(/(?:\d+(?:\.\d*)?|\.\d+)/);
  if (!m) c.fail(`Expected ${what} but found "${c.peek() || 'end of text'}"`);
  return sign * Number(m[0]);
}

/**
 * Parse a pitch into radians. Accepted forms:
 *   "6/12", "6:12", "6 in 12"  rise per run (any run, not only 12)
 *   "26.57°", "26.57deg", "26.57 degrees"   angle
 *   "0.4636 rad"    radians
 *   "0.5", "50%"    slope = rise/run (a bare number is a slope, NOT degrees)
 */
export function parsePitch(input: string): number {
  const text = normalizeQuotes(input).trim().toLowerCase();
  if (text === '') throw new UnitParseError('Empty pitch', input, 0);
  const c: Cursor = new Cursor(text, input);
  const value = readSignedNumber(c, 'a pitch');
  c.skipWs();

  let angle: number;
  if (c.match(/(?:°|deg(?:rees?)?\b)/)) {
    angle = value * DEG;
  } else if (c.match(/rad(?:ians?)?\b/)) {
    angle = value;
  } else if (c.match(/%/)) {
    angle = Math.atan(value / 100);
  } else if (c.match(/(?:\/|:|in\b[ \t]*)/)) {
    const run = readSignedNumber(c, 'the run after "/"');
    if (run === 0) c.fail('Run of a pitch cannot be zero');
    angle = Math.atan2(value, run);
  } else if (c.done) {
    angle = Math.atan(value);
  } else {
    c.fail(`Unknown pitch unit "${c.text.slice(c.pos).split(/\s/)[0]}"`);
  }
  c.skipWs();
  if (!c.done) c.fail(`Unexpected "${c.text.slice(c.pos)}" after pitch`);
  return angle;
}

export function tryParsePitch(input: string): ParseResult<number> {
  return tryParse(() => parsePitch(input));
}

/**
 * Parse a direction angle into radians (used by ray(...) in the node language).
 * Like parsePitch but a bare number is DEGREES. "60°", "60deg", "-90", "270", "1 rad", "6/12".
 */
export function parseAngle(input: string): number {
  const text = normalizeQuotes(input).trim().toLowerCase();
  if (text === '') throw new UnitParseError('Empty angle', input, 0);
  if (/^[+-]?\d+(?:\.\d*)?$|^[+-]?\.\d+$/.test(text)) return Number(text) * DEG;
  return parsePitch(input);
}

export function tryParseAngle(input: string): ParseResult<number> {
  return tryParse(() => parseAngle(input));
}

export interface FormatPitchOptions {
  system?: UnitSystem;
  /** 'rise12' = "6/12", 'degrees' = "26.57°", 'ratio' = "0.5". Default: rise12 (imperial), degrees (metric). */
  style?: 'rise12' | 'degrees' | 'ratio';
}

export function formatPitch(angle: number, options: FormatPitchOptions = {}): string {
  const system = options.system ?? DEFAULT_UNIT_SYSTEM;
  const style = options.style ?? (system === 'metric' ? 'degrees' : 'rise12');
  if (style === 'degrees') return `${trimNumber(angle / DEG, 2)}°`;
  if (style === 'ratio') return trimNumber(Math.tan(angle), 4);
  return `${trimNumber(Math.tan(angle) * 12, 2)}/12`;
}

/** Format an angle in degrees with up to `decimals` decimals (default 4), e.g. "60°". */
export function formatAngle(angle: number, decimals = 4): string {
  return `${trimNumber(angle / DEG, decimals)}°`;
}
