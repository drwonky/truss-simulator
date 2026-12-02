import { CM_PER_IN, IN_PER_FT, MM_PER_IN, M_PER_IN } from './constants';
import { Cursor, checkFinite, normalizeQuotes, readValue, trimNumber, withThousands } from './number';
import { UnitParseError, tryParse, type ParseResult } from './errors';
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from './types';

export type LengthUnit = 'in' | 'ft' | 'mm' | 'cm' | 'm';

export interface ParseLengthOptions {
  /** Unit assumed for a bare number such as "150.5". Default: inches. */
  defaultUnit?: LengthUnit;
}

const TO_INCHES: Record<LengthUnit, number> = {
  in: 1,
  ft: IN_PER_FT,
  mm: 1 / MM_PER_IN,
  cm: 1 / CM_PER_IN,
  m: 1 / M_PER_IN,
};

const FEET_UNIT = /(?:'|feet\b|foot\b|ft\b)/i;
const INCH_UNIT = /(?:"|inches\b|inch\b|in\b)/i;
const METRIC_UNIT = /(mm|cm|m)\b/i;

/**
 * Parse a length into inches. Accepted forms (case-insensitive units, optional leading sign):
 *
 *   12'-6 1/2"   12' 6"   12'6"   12'   12 ft 6 in   150.5"   150.5 in   6 1/2"   1/2"
 *   3.2m   450mm   45cm   150.5 (bare number, default unit inches)
 *
 * Throws UnitParseError with the character position of the problem.
 */
export function parseLength(input: string, options: ParseLengthOptions = {}): number {
  const text = normalizeQuotes(input).trim();
  if (text === '') throw new UnitParseError('Empty length', input, 0);
  const c: Cursor = new Cursor(text, input);

  let sign = 1;
  if (c.peek() === '-') {
    sign = -1;
    c.pos++;
  } else if (c.peek() === '+') {
    c.pos++;
  }
  c.skipWs();

  const first = readValue(c);
  if (first === null) c.fail(`Expected a number but found "${c.peek() || 'end of text'}"`);
  const firstEnd = c.pos;
  c.skipWs();

  let inches: number;
  if (c.match(FEET_UNIT)) {
    if (!Number.isInteger(first)) {
      // Decimal feet are fine on their own ("12.5'"); combining with inches is ambiguous.
      c.skipWs();
      const rest = c.text.slice(c.pos).trim();
      if (rest !== '') c.fail('Decimal feet cannot be combined with inches; write 12\'-6" or 12.5\'');
    }
    inches = first * IN_PER_FT;
    c.skipWs();
    if (!c.done) {
      c.match(/-/);
      c.skipWs();
      const inchPart = readValue(c);
      if (inchPart === null) c.fail(`Expected inches after feet but found "${c.peek()}"`);
      c.skipWs();
      if (!c.done && !c.match(INCH_UNIT)) c.fail(`Expected inches mark (") but found "${c.peek()}"`);
      inches += inchPart;
    }
  } else if (c.match(INCH_UNIT)) {
    inches = first;
  } else {
    const metric = c.match(METRIC_UNIT);
    if (metric) {
      inches = first * TO_INCHES[(metric[1] as string).toLowerCase() as LengthUnit];
    } else if (c.done) {
      inches = first * TO_INCHES[options.defaultUnit ?? 'in'];
    } else {
      c.pos = firstEnd;
      c.skipWs();
      c.fail(`Unknown length unit "${c.text.slice(c.pos).split(/\s/)[0]}"`);
    }
  }

  c.skipWs();
  if (!c.done) c.fail(`Unexpected "${c.text.slice(c.pos)}" after length`);
  const result = checkFinite(c, sign * inches);
  return result === 0 ? 0 : result;
}

export function tryParseLength(input: string, options?: ParseLengthOptions): ParseResult<number> {
  return tryParse(() => parseLength(input, options));
}

export interface FormatLengthOptions {
  system?: UnitSystem;
  /** Imperial: 'ft-in' (12'-6 1/2") or 'in' (150 1/2"). Default 'ft-in'. */
  style?: 'ft-in' | 'in';
  /** Imperial: round to 1/denominator inch and print as a fraction. Default 16. */
  denominator?: number;
  /** If given, print decimal inches with this many decimals instead of fractions. */
  decimals?: number;
  /** Metric: 'auto' picks mm below 1 m and m above. Default 'auto'. */
  metricUnit?: 'auto' | 'mm' | 'cm' | 'm';
}

/** Format inches for display: imperial ft-in by default, or metric (mm / m). */
export function formatLength(inches: number, options: FormatLengthOptions = {}): string {
  if (!Number.isFinite(inches)) return String(inches);
  const system = options.system ?? DEFAULT_UNIT_SYSTEM;
  return system === 'metric' ? formatMetric(inches, options) : formatImperial(inches, options);
}

function formatMetric(inches: number, options: FormatLengthOptions): string {
  const mm = inches * MM_PER_IN;
  const unit = options.metricUnit ?? 'auto';
  if (unit === 'm' || (unit === 'auto' && Math.abs(mm) >= 1000)) {
    return `${withThousands(trimNumber(mm / 1000, 3))} m`;
  }
  if (unit === 'cm') return `${trimNumber(mm / 10, 2)} cm`;
  return `${trimNumber(mm, 1)} mm`;
}

function formatImperial(inches: number, options: FormatLengthOptions): string {
  const style = options.style ?? 'ft-in';
  const sign = inches < 0 ? '-' : '';
  const abs = Math.abs(inches);

  if (options.decimals !== undefined) {
    const rounded = Number(abs.toFixed(options.decimals));
    if (style === 'in') return `${rounded === 0 ? '' : sign}${trimNumber(rounded, options.decimals)}"`;
    const feet = Math.floor(rounded / IN_PER_FT);
    const rem = Number((rounded - feet * IN_PER_FT).toFixed(options.decimals));
    const s = rounded === 0 ? '' : sign;
    if (feet === 0) return `${s}${trimNumber(rem, options.decimals)}"`;
    return `${s}${feet}'-${trimNumber(rem, options.decimals)}"`;
  }

  const den = options.denominator ?? 16;
  const units = Math.round(abs * den);
  const s = units === 0 ? '' : sign;
  const totalInches = Math.floor(units / den);
  const fracNum = units - totalInches * den;
  const fraction = fracNum === 0 ? '' : reduceFraction(fracNum, den);

  if (style === 'in') {
    return `${s}${inchesText(totalInches, fraction)}"`;
  }
  const feet = Math.floor(totalInches / IN_PER_FT);
  const remInches = totalInches - feet * IN_PER_FT;
  if (feet === 0) return `${s}${inchesText(remInches, fraction)}"`;
  return `${s}${feet}'-${inchesText(remInches, fraction)}"`;
}

function inchesText(whole: number, fraction: string): string {
  if (fraction === '') return String(whole);
  return whole === 0 ? fraction : `${whole} ${fraction}`;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function reduceFraction(num: number, den: number): string {
  const g = gcd(num, den);
  return `${num / g}/${den / g}`;
}
